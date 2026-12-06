import { Platform, Linking } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { isYouTubeUrl, normalizeYouTubeWatchUrl } from './youtubeUrl';

/**
 * Detecta tipo de medio según URL de Cloudinary, YouTube o extensión.
 * @returns {'image'|'video'|'pdf'|'youtube'|'link'|'unknown'}
 */
export function detectMediaKind(url) {
  if (!url || typeof url !== 'string') return 'unknown';
  if (isYouTubeUrl(url)) return 'youtube';
  const u = url.toLowerCase();

  if (u.includes('/raw/upload') || /\.pdf(\?|$)/.test(u)) return 'pdf';
  if (u.includes('/video/upload') || /\.(mp4|mov|webm|m4v|avi)(\?|$)/.test(u)) return 'video';
  if (u.includes('/image/upload') || /\.(jpe?g|png|gif|webp|bmp|heic|heif)(\?|$)/.test(u)) return 'image';

  try {
    const parsed = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    if (['http:', 'https:'].includes(parsed.protocol)) return 'link';
  } catch {
    /* ignore */
  }

  return 'unknown';
}

export function mediaKindLabel(kind) {
  const map = {
    image: 'Imagen',
    video: 'Video',
    pdf: 'PDF',
    youtube: 'YouTube',
    link: 'Enlace',
    unknown: 'Archivo',
  };
  return map[kind] || 'Archivo';
}

export function mediaKindIcon(kind) {
  const map = {
    image: 'image-outline',
    video: 'videocam-outline',
    pdf: 'document-text-outline',
    youtube: 'logo-youtube',
    link: 'link-outline',
    unknown: 'document-outline',
  };
  return map[kind] || 'document-outline';
}

export function mediaFilenameFromUrl(url, fallback = 'archivo') {
  try {
    const path = new URL(url).pathname;
    const last = decodeURIComponent(path.split('/').pop() || '');
    if (last && last.includes('.')) return last;
  } catch (_) {
    /* ignore */
  }
  const base = (fallback || 'archivo').trim() || 'archivo';
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

function sanitizeFilename(name) {
  return String(name || 'archivo.pdf')
    .replace(/[^\w.\-áéíóúñÁÉÍÓÚÑ ]/gi, '_')
    .slice(0, 120);
}

/**
 * Descarga un archivo (PDF o imagen) y abre el menú compartir / guardar.
 */
export async function downloadMediaFile(url, title = 'archivo') {
  if (!url) throw new Error('No hay URL del archivo.');

  const kind = detectMediaKind(url);
  let filename = sanitizeFilename(mediaFilenameFromUrl(url, title));
  if (kind === 'image' && !/\.(jpe?g|png|gif|webp|heic|heif)$/i.test(filename)) {
    filename = `${filename.replace(/\.[^.]+$/, '') || 'imagen'}.jpg`;
  }
  if (kind === 'pdf' && !/\.pdf$/i.test(filename)) {
    filename = `${filename.replace(/\.[^.]+$/, '') || 'archivo'}.pdf`;
  }

  const mimeType =
    kind === 'image'
      ? filename.toLowerCase().endsWith('.png')
        ? 'image/png'
        : filename.toLowerCase().endsWith('.webp')
          ? 'image/webp'
          : 'image/jpeg'
      : kind === 'pdf'
        ? 'application/pdf'
        : 'application/octet-stream';

  if (Platform.OS === 'web') {
    const res = await fetch(url);
    if (!res.ok) throw new Error('No se pudo descargar el archivo.');
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = blobUrl;
    anchor.download = filename;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(blobUrl);
    return { uri: url, filename };
  }

  const cacheDir = FileSystem.cacheDirectory;
  if (!cacheDir) throw new Error('Almacenamiento no disponible en este dispositivo.');

  const localUri = `${cacheDir}${Date.now()}_${filename}`;
  // Avoid FileSystem.downloadAsync — default background URLSession crashes iOS
  // on first transfer (expo-file-system 58.0.15). Fetch → base64 write is safe.
  const res = await fetch(url);
  if (!res.ok) throw new Error('No se pudo descargar el archivo.');
  const blob = await res.blob();
  const base64 = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer el archivo descargado.'));
    reader.onloadend = () => {
      const dataUrl = String(reader.result || '');
      const comma = dataUrl.indexOf(',');
      if (comma < 0) {
        reject(new Error('No se pudo preparar el archivo.'));
        return;
      }
      resolve(dataUrl.slice(comma + 1));
    };
    reader.readAsDataURL(blob);
  });
  await FileSystem.writeAsStringAsync(localUri, base64, {
    encoding: FileSystem.EncodingType?.Base64 || 'base64',
  });

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(localUri, {
      mimeType,
      dialogTitle: title || 'Archivo',
      UTI: kind === 'pdf' ? 'com.adobe.pdf' : undefined,
    });
  } else {
    const canOpen = await Linking.canOpenURL(localUri);
    if (canOpen) await Linking.openURL(localUri);
    else await Linking.openURL(url);
  }

  return { uri: localUri, filename };
}

/** Abre el video en la app de YouTube o en el navegador. */
export async function openYouTubeExternal(url) {
  const watchUrl = normalizeYouTubeWatchUrl(url);
  if (!watchUrl) throw new Error('Enlace de YouTube inválido.');
  await Linking.openURL(watchUrl);
}

/** Abre un enlace http(s) en el navegador / app externa. */
export async function openExternalLink(url) {
  if (!url) throw new Error('No hay enlace.');
  const withProto = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  await Linking.openURL(withProto);
}

/** Navega al visor in-app (imagen o video). YouTube / enlaces se abren fuera de la app. */
export async function openMediaViewer(navigation, { url, title, viewerRoute = 'MemberMediaViewer' }) {
  if (!url) return;
  const kind = detectMediaKind(url);
  if (kind === 'pdf') return;
  if (kind === 'youtube') {
    await openYouTubeExternal(url);
    return { kind: 'youtube', external: true };
  }
  if (kind === 'link' || kind === 'unknown') {
    await openExternalLink(url);
    return { kind, external: true };
  }
  navigation.navigate(viewerRoute, {
    url,
    title: title || 'Archivo',
    kind,
  });
  return { kind, external: false };
}

/** Imagen/video → visor; PDF → descarga; YouTube / enlace → externo. */
export async function openOrDownloadMedia(navigation, { url, title, viewerRoute = 'MemberMediaViewer' }) {
  if (!url) throw new Error('No hay URL del archivo.');
  const kind = detectMediaKind(url);
  if (kind === 'pdf') {
    await downloadMediaFile(url, title);
    return { kind: 'pdf', downloaded: true };
  }
  if (kind === 'youtube') {
    await openYouTubeExternal(url);
    return { kind: 'youtube', downloaded: false, external: true };
  }
  if (kind === 'link' || kind === 'unknown') {
    await openExternalLink(url);
    return { kind, downloaded: false, external: true };
  }
  await openMediaViewer(navigation, { url, title, viewerRoute });
  return { kind, downloaded: false, external: false };
}
