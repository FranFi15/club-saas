import { createWorker, PSM } from 'tesseract.js';
import { normalizeDniDigits } from '../utils/dniPhotos.js';

function normalizeNameToken(s) {
    return String(s || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/[^A-Z]/g, '');
}

function textHasDocumentoKeyword(text) {
    const t = String(text || '').toUpperCase();
    return (
        t.includes('DOCUMENTO') ||
        t.includes('IDENTIDAD') ||
        t.includes('ARGENTINA') ||
        t.includes('REPUBLICA') ||
        t.includes('REPÚBLICA') ||
        t.includes('REGISTRO') ||
        t.includes('NACIONAL')
    );
}

/** Common OCR letter/digit mix-ups in ID numbers. */
function fixOcrDigitConfusions(s) {
    return String(s || '')
        .replace(/[OoD]/g, '0')
        .replace(/[Il|]/g, '1')
        .replace(/[Zz]/g, '2')
        .replace(/[Ss]/g, '5')
        .replace(/[Bb]/g, '8')
        .replace(/[Gg]/g, '6');
}

function extractCandidateDnis(text) {
    const raw = String(text || '');
    const fixed = fixOcrDigitConfusions(raw);
    const matches = fixed.match(/\b\d{7,9}\b/g) || [];
    const fromGrouped = (fixed.match(/\b\d{1,2}[\.\s\-]?\d{3}[\.\s\-]?\d{3}\b/g) || []).map((m) =>
        normalizeDniDigits(m),
    );
    const candidates = new Set(
        [...matches.map(normalizeDniDigits), ...fromGrouped].filter(
            (d) => d.length >= 7 && d.length <= 9,
        ),
    );

    // OCR often inserts spaces/dots; slide over the pure digit stream.
    const stream = normalizeDniDigits(fixed);
    for (const len of [7, 8, 9]) {
        for (let i = 0; i + len <= stream.length; i += 1) {
            candidates.add(stream.slice(i, i + len));
        }
    }
    return [...candidates];
}

function textContainsDni(text, expected) {
    if (!expected) return false;
    if (extractCandidateDnis(text).includes(expected)) return true;
    return normalizeDniDigits(fixOcrDigitConfusions(text)).includes(expected);
}

/**
 * Inject Cloudinary transforms so OCR gets a sharper, larger JPEG.
 * Non-Cloudinary URLs are returned unchanged.
 */
function withOcrTransforms(url, transform) {
    const u = String(url || '').trim();
    const marker = '/upload/';
    const idx = u.indexOf(marker);
    if (idx === -1 || !transform) return u;
    return `${u.slice(0, idx + marker.length)}${transform}/${u.slice(idx + marker.length)}`;
}

const OCR_VARIANTS = [
    // Larger + lightly sharpened color JPEG
    'w_2000,c_limit,e_sharpen:80,q_auto:best,f_jpg',
    // Grayscale + contrast — helps phone photos with glare/color cast
    'w_2200,c_limit,e_grayscale,e_contrast:40,e_sharpen:100,q_auto:best,f_jpg',
    // Brighter pass for underexposed phone shots
    'w_2000,c_limit,e_grayscale,e_brightness:15,e_contrast:50,e_sharpen:80,q_90,f_jpg',
];

const OCR_PSMS = [PSM.SINGLE_BLOCK, PSM.SPARSE_TEXT, PSM.SINGLE_LINE];

async function fetchImageBuffer(url) {
    const res = await fetch(url, { redirect: 'follow' });
    if (!res.ok) {
        throw new Error(`No se pudo descargar la imagen (${res.status}).`);
    }
    return Buffer.from(await res.arrayBuffer());
}

async function ocrBuffer(worker, buffer, { psm, digitsOnly = false } = {}) {
    const params = {
        tessedit_pageseg_mode: String(psm ?? PSM.SINGLE_BLOCK),
    };
    if (digitsOnly) {
        params.tessedit_char_whitelist = '0123456789 .-\n';
    } else {
        // Reset whitelist when switching modes on the same worker.
        params.tessedit_char_whitelist = '';
    }
    await worker.setParameters(params);
    const { data } = await worker.recognize(buffer);
    return String(data?.text || '');
}

/**
 * Run several preprocess + PSM passes until the expected DNI appears.
 * Returns combined OCR text from all useful passes (for name/keyword meta).
 */
async function ocrImageForDni(worker, url, expected) {
    const texts = [];
    let matched = false;

    for (const transform of OCR_VARIANTS) {
        const src = withOcrTransforms(url, transform);
        let buffer;
        try {
            buffer = await fetchImageBuffer(src);
        } catch (e) {
            console.warn('[dni-ocr] fetch failed', src, e.message);
            continue;
        }

        for (const psm of OCR_PSMS) {
            try {
                const text = await ocrBuffer(worker, buffer, { psm, digitsOnly: false });
                if (text.trim()) texts.push(text);
                if (textContainsDni(text, expected)) {
                    matched = true;
                    return { matched, texts };
                }
            } catch (e) {
                console.warn('[dni-ocr] recognize failed', e.message);
            }
        }

        // Digits-only pass — often recovers noisy phone crops.
        try {
            const digitsText = await ocrBuffer(worker, buffer, {
                psm: PSM.SPARSE_TEXT,
                digitsOnly: true,
            });
            if (digitsText.trim()) texts.push(digitsText);
            if (textContainsDni(digitsText, expected)) {
                matched = true;
                return { matched, texts };
            }
        } catch (e) {
            console.warn('[dni-ocr] digits pass failed', e.message);
        }

        if (matched) break;
    }

    // Last resort: original URL with no transforms.
    try {
        const buffer = await fetchImageBuffer(url);
        const text = await ocrBuffer(worker, buffer, { psm: PSM.SINGLE_BLOCK });
        if (text.trim()) texts.push(text);
        if (textContainsDni(text, expected)) matched = true;
    } catch (e) {
        console.warn('[dni-ocr] original url failed', e.message);
    }

    return { matched, texts };
}

/**
 * Light DNI check: OCR frente (+ dorso) and require extracted digits match form DNI.
 * Soft extras: documento keywords + fuzzy nombre/apellido when present.
 */
export async function checkDniPhotosMatchForm({
    dniFotoFrente,
    dniFotoDorso,
    dni,
    nombre,
    apellido,
}) {
    const expected = normalizeDniDigits(dni);
    if (!expected || expected.length < 7) {
        return { ok: false, reason: 'Ingresá un DNI válido (7 a 9 dígitos).' };
    }
    if (!dniFotoFrente || !dniFotoDorso) {
        return { ok: false, reason: 'Subí las fotos del frente y dorso del DNI.' };
    }

    let worker;
    try {
        worker = await createWorker('eng', 1, {
            logger: () => {},
        });

        const frente = await ocrImageForDni(worker, dniFotoFrente, expected);
        let dorso = { matched: false, texts: [] };
        // Only OCR dorso if frente didn't already yield the number (faster + cheaper).
        if (!frente.matched && dniFotoDorso) {
            dorso = await ocrImageForDni(worker, dniFotoDorso, expected);
        } else if (dniFotoDorso) {
            // Still take a quick single pass on dorso for keywords/name meta.
            try {
                const buf = await fetchImageBuffer(
                    withOcrTransforms(dniFotoDorso, OCR_VARIANTS[0]),
                );
                const text = await ocrBuffer(worker, buf, { psm: PSM.SINGLE_BLOCK });
                if (text.trim()) dorso.texts.push(text);
                if (textContainsDni(text, expected)) dorso.matched = true;
            } catch {
                /* ignore soft dorso meta failures */
            }
        }

        const combined = [...frente.texts, ...dorso.texts].join('\n');
        const matchedDni = frente.matched || dorso.matched || textContainsDni(combined, expected);

        if (!matchedDni) {
            return {
                ok: false,
                reason:
                    'No pudimos leer tu DNI en las fotos o no coincide con el número ingresado. Probá de nuevo con más luz, sin reflejos, y asegurate de que el número se vea completo.',
                meta: {
                    matchedDni: false,
                    matchedName: false,
                    hadDocumentoKeyword: textHasDocumentoKeyword(combined),
                },
            };
        }

        const nameTokens = [normalizeNameToken(apellido), normalizeNameToken(nombre)].filter(
            (t) => t.length >= 3,
        );
        const upperText = normalizeNameToken(combined);
        const matchedName =
            nameTokens.length === 0 ? false : nameTokens.every((t) => upperText.includes(t));

        return {
            ok: true,
            reason: null,
            meta: {
                matchedDni: true,
                matchedName,
                hadDocumentoKeyword: textHasDocumentoKeyword(combined),
            },
        };
    } catch (e) {
        console.error('[dni-ocr]', e.message);
        return {
            ok: false,
            reason:
                'No pudimos verificar las fotos del DNI. Probá de nuevo con imágenes más claras (JPG/PNG).',
            meta: { matchedDni: false, matchedName: false, hadDocumentoKeyword: false },
        };
    } finally {
        if (worker) {
            try {
                await worker.terminate();
            } catch {
                /* ignore */
            }
        }
    }
}
