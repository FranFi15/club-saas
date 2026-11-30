import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './DniImageCropModal.css';

/** Argentine ID-1 card ≈ 85.6 × 53.98 mm */
export const DNI_ASPECT = [86, 54];

function dist(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Pan + pinch/slider zoom crop for DNI photos (web). Exports a JPEG File.
 */
export default function DniImageCropModal({
  open,
  imageUrl,
  aspect = DNI_ASPECT,
  title = 'Ajustá el DNI',
  onCancel,
  onConfirm,
}) {
  const [imgSize, setImgSize] = useState({ w: 0, h: 0 });
  const [frameW, setFrameW] = useState(280);
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [exporting, setExporting] = useState(false);
  const frameHostRef = useRef(null);
  const pointersRef = useRef(new Map());
  const gestureRef = useRef(null);
  const scaleRef = useRef(scale);
  const offsetRef = useRef(offset);
  scaleRef.current = scale;
  offsetRef.current = offset;

  const frame = useMemo(() => {
    const [aw, ah] = aspect;
    const ratio = (aw > 0 && ah > 0 ? aw : 86) / (ah > 0 ? ah : 54);
    const w = frameW;
    const h = Math.round(w / ratio);
    return { w, h, ratio };
  }, [aspect, frameW]);

  const coverScale = useMemo(() => {
    if (!imgSize.w || !imgSize.h) return 1;
    return Math.max(frame.w / imgSize.w, frame.h / imgSize.h);
  }, [imgSize, frame]);

  const minScale = coverScale;
  const maxScale = coverScale * 5;

  useEffect(() => {
    if (!open) return undefined;
    const measure = () => {
      const host = frameHostRef.current;
      const pad = 8;
      const available = host?.clientWidth || Math.min(360, window.innerWidth - 40);
      setFrameW(Math.max(220, Math.min(400, available - pad)));
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    const ro = typeof ResizeObserver !== 'undefined' && frameHostRef.current
      ? new ResizeObserver(measure)
      : null;
    if (ro && frameHostRef.current) ro.observe(frameHostRef.current);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
      ro?.disconnect();
    };
  }, [open]);

  useEffect(() => {
    if (!open || !imageUrl) return;
    setImgSize({ w: 0, h: 0 });
    setOffset({ x: 0, y: 0 });
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      setImgSize({ w, h });
      const cover = Math.max(frame.w / w, frame.h / h);
      setScale(cover);
      setOffset({ x: 0, y: 0 });
    };
    img.onerror = () => setImgSize({ w: 0, h: 0 });
    img.src = imageUrl;
  }, [open, imageUrl, frame.w, frame.h]);

  const clampOffset = useCallback(
    (x, y, s) => {
      const dispW = imgSize.w * s;
      const dispH = imgSize.h * s;
      const maxX = Math.max(0, (dispW - frame.w) / 2);
      const maxY = Math.max(0, (dispH - frame.h) / 2);
      return {
        x: Math.min(maxX, Math.max(-maxX, x)),
        y: Math.min(maxY, Math.max(-maxY, y)),
      };
    },
    [imgSize, frame],
  );

  const applyScale = useCallback(
    (next, pivot) => {
      const prev = scaleRef.current;
      const s = Math.min(maxScale, Math.max(minScale, next));
      const o = offsetRef.current;
      let nx = o.x;
      let ny = o.y;
      if (pivot && prev > 0) {
        // Keep the point under the fingers stable while zooming.
        const factor = s / prev;
        nx = pivot.x + (o.x - pivot.x) * factor;
        ny = pivot.y + (o.y - pivot.y) * factor;
      }
      const clamped = clampOffset(nx, ny, s);
      setScale(s);
      setOffset(clamped);
    },
    [clampOffset, maxScale, minScale],
  );

  const onScaleChange = (next) => {
    applyScale(Number(next), { x: 0, y: 0 });
  };

  const syncPointers = (e) => {
    const map = pointersRef.current;
    map.set(e.pointerId, { x: e.clientX, y: e.clientY });
    return map;
  };

  const onPointerDown = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const map = syncPointers(e);
    const pts = [...map.values()];
    if (pts.length >= 2) {
      gestureRef.current = {
        mode: 'pinch',
        startDist: dist(pts[0], pts[1]),
        startScale: scaleRef.current,
        startOffset: { ...offsetRef.current },
        startMid: midpoint(pts[0], pts[1]),
      };
    } else {
      gestureRef.current = {
        mode: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        origX: offsetRef.current.x,
        origY: offsetRef.current.y,
      };
    }
  };

  const onPointerMove = (e) => {
    const map = syncPointers(e);
    const g = gestureRef.current;
    if (!g) return;

    const pts = [...map.values()];
    if (pts.length >= 2) {
      const d = dist(pts[0], pts[1]);
      const mid = midpoint(pts[0], pts[1]);
      if (g.mode !== 'pinch') {
        gestureRef.current = {
          mode: 'pinch',
          startDist: d,
          startScale: scaleRef.current,
          startOffset: { ...offsetRef.current },
          startMid: mid,
        };
        return;
      }
      if (!g.startDist) return;
      const frameEl = e.currentTarget.getBoundingClientRect();
      const pivot = {
        x: mid.x - (frameEl.left + frameEl.width / 2),
        y: mid.y - (frameEl.top + frameEl.height / 2),
      };
      applyScale(g.startScale * (d / g.startDist), pivot);
      return;
    }

    if (g.mode === 'pan') {
      const dx = e.clientX - g.startX;
      const dy = e.clientY - g.startY;
      setOffset(clampOffset(g.origX + dx, g.origY + dy, scaleRef.current));
    }
  };

  const onPointerUp = (e) => {
    pointersRef.current.delete(e.pointerId);
    const pts = [...pointersRef.current.values()];
    if (pts.length === 1) {
      const p = pts[0];
      gestureRef.current = {
        mode: 'pan',
        startX: p.x,
        startY: p.y,
        origX: offsetRef.current.x,
        origY: offsetRef.current.y,
      };
    } else if (pts.length === 0) {
      gestureRef.current = null;
    }
  };

  const cropRectInImageSpace = () => {
    const dispW = imgSize.w * scale;
    const dispH = imgSize.h * scale;
    const imgLeft = (frame.w - dispW) / 2 + offset.x;
    const imgTop = (frame.h - dispH) / 2 + offset.y;
    let sx = -imgLeft / scale;
    let sy = -imgTop / scale;
    let sw = frame.w / scale;
    let sh = frame.h / scale;
    sx = Math.max(0, Math.min(imgSize.w - 1, sx));
    sy = Math.max(0, Math.min(imgSize.h - 1, sy));
    sw = Math.max(1, Math.min(imgSize.w - sx, sw));
    sh = Math.max(1, Math.min(imgSize.h - sy, sh));
    return { sx, sy, sw, sh };
  };

  const exportCrop = async () => {
    if (!imgSize.w || !imageUrl) return;
    setExporting(true);
    try {
      const { sx, sy, sw, sh } = cropRectInImageSpace();
      // Higher res helps OCR on phone crops (glare / small digits).
      const outW = 2000;
      const outH = Math.max(1, Math.round(outW / frame.ratio));
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('No se pudo cargar la imagen.'));
        el.src = imageUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, outW, outH);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('No se pudo recortar.'))),
          'image/jpeg',
          0.95,
        );
      });
      const file = new File([blob], `dni-${Date.now()}.jpg`, { type: 'image/jpeg' });
      await onConfirm?.(file);
    } finally {
      setExporting(false);
    }
  };

  if (!open) return null;

  const ready = imgSize.w > 0;

  return (
    <div className="dni-crop-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className="dni-crop-sheet">
        <h2 className="dni-crop-title">{title}</h2>
        <p className="dni-crop-hint">
          Encuadrá todo el documento. Arrastrá para mover · pellizcá o usá el zoom. Así el sistema
          puede leer mejor tus datos.
        </p>

        <div className="dni-crop-frame-host" ref={frameHostRef}>
          <div
            className="dni-crop-frame"
            style={{ width: frame.w, height: frame.h }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            {ready ? (
              <img
                src={imageUrl}
                alt=""
                draggable={false}
                style={{
                  position: 'absolute',
                  width: imgSize.w * scale,
                  height: imgSize.h * scale,
                  left: (frame.w - imgSize.w * scale) / 2 + offset.x,
                  top: (frame.h - imgSize.h * scale) / 2 + offset.y,
                  maxWidth: 'none',
                  userSelect: 'none',
                  pointerEvents: 'none',
                }}
              />
            ) : (
              <span className="dni-crop-loading">Cargando…</span>
            )}
          </div>
        </div>

        <div className="dni-crop-zoom">
          <span aria-hidden>−</span>
          <input
            type="range"
            min={minScale}
            max={maxScale}
            step={(maxScale - minScale) / 100 || 0.01}
            value={scale}
            disabled={!ready}
            onChange={(e) => onScaleChange(e.target.value)}
          />
          <span aria-hidden>+</span>
        </div>

        <div className="dni-crop-actions">
          <button type="button" className="dni-crop-btn dni-crop-btn--ghost" onClick={onCancel} disabled={exporting}>
            Cancelar
          </button>
          <button
            type="button"
            className="dni-crop-btn dni-crop-btn--primary"
            onClick={exportCrop}
            disabled={!ready || exporting}
          >
            {exporting ? 'Procesando…' : 'Usar esta foto'}
          </button>
        </div>
      </div>
    </div>
  );
}
