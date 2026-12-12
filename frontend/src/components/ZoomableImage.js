import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Image,
  StyleSheet,
  ScrollView,
  Platform,
  TouchableOpacity,
  Text,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.35;

/**
 * Image viewer with zoom.
 * Native: ScrollView pinch zoom. Web: buttons, wheel, and drag-to-pan.
 */
export default function ZoomableImage({
  uri,
  theme,
  height = 420,
  style,
}) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [box, setBox] = useState({ w: 0, h: height });
  const dragRef = useRef(null);
  const zoomRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });
  zoomRef.current = zoom;
  panRef.current = pan;

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [uri]);

  const clampZoom = useCallback((z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)), []);

  const clampPan = useCallback(
    (next, z) => {
      if (!box.w || !box.h || z <= 1.01) return { x: 0, y: 0 };
      const maxX = ((box.w * z) - box.w) / 2;
      const maxY = ((box.h * z) - box.h) / 2;
      return {
        x: Math.min(maxX, Math.max(-maxX, next.x)),
        y: Math.min(maxY, Math.max(-maxY, next.y)),
      };
    },
    [box],
  );

  const applyZoom = useCallback(
    (nextZoom) => {
      const z = clampZoom(nextZoom);
      setZoom(z);
      setPan((prev) => clampPan(prev, z));
    },
    [clampZoom, clampPan],
  );

  if (Platform.OS !== 'web') {
    return (
      <ScrollView
        maximumZoomScale={MAX_ZOOM}
        minimumZoomScale={MIN_ZOOM}
        contentContainerStyle={styles.nativeScroll}
        style={[{ height }, style]}
        centerContent
      >
        <Image source={{ uri }} style={[styles.nativeImg, { height }]} resizeMode="contain" />
      </ScrollView>
    );
  }

  const onWheel = (e) => {
    const ne = e.nativeEvent;
    if (typeof ne.preventDefault === 'function') ne.preventDefault();
    const delta = ne.deltaY ?? 0;
    const factor = delta > 0 ? 0.9 : 1.1;
    applyZoom(zoomRef.current * factor);
  };

  const onPointerDown = (e) => {
    if (zoomRef.current <= 1.01) return;
    const pe = e.nativeEvent;
    dragRef.current = {
      startX: pe.pageX ?? pe.clientX ?? 0,
      startY: pe.pageY ?? pe.clientY ?? 0,
      origX: panRef.current.x,
      origY: panRef.current.y,
    };
  };

  const onPointerMove = (e) => {
    if (!dragRef.current) return;
    const pe = e.nativeEvent;
    const pageX = pe.pageX ?? pe.clientX ?? 0;
    const pageY = pe.pageY ?? pe.clientY ?? 0;
    setPan(
      clampPan(
        {
          x: dragRef.current.origX + (pageX - dragRef.current.startX),
          y: dragRef.current.origY + (pageY - dragRef.current.startY),
        },
        zoomRef.current,
      ),
    );
  };

  const onPointerUp = () => {
    dragRef.current = null;
  };

  const canZoomOut = zoom > MIN_ZOOM + 0.01;
  const canZoomIn = zoom < MAX_ZOOM - 0.01;

  return (
    <View style={[{ height }, style]}>
      <View
        style={[styles.webViewport, { height: height - 52 }]}
        onLayout={(e) => {
          const { width, height: h } = e.nativeEvent.layout;
          if (width && h) setBox({ w: width, h });
        }}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <Image
          source={{ uri }}
          style={{
            width: box.w || '100%',
            height: box.h || height - 52,
            transform: [{ translateX: pan.x }, { translateY: pan.y }, { scale: zoom }],
            cursor: zoom > 1.01 ? 'grab' : 'default',
          }}
          resizeMode="contain"
          draggable={false}
        />
      </View>

      <View style={[styles.controls, { borderTopColor: theme?.border || '#e5e7eb' }]}>
        <TouchableOpacity
          style={[styles.ctrlBtn, { borderColor: theme?.border || '#d1d5db', opacity: canZoomOut ? 1 : 0.4 }]}
          onPress={() => applyZoom(zoom - ZOOM_STEP)}
          disabled={!canZoomOut}
          accessibilityLabel="Alejar"
        >
          <Ionicons name="remove" size={18} color={theme?.text || '#111'} />
        </TouchableOpacity>
        <Text style={[styles.zoomLabel, { color: theme?.textMuted || '#6b7280' }]}>
          {Math.round(zoom * 100)}%
        </Text>
        <TouchableOpacity
          style={[styles.ctrlBtn, { borderColor: theme?.border || '#d1d5db', opacity: canZoomIn ? 1 : 0.4 }]}
          onPress={() => applyZoom(zoom + ZOOM_STEP)}
          disabled={!canZoomIn}
          accessibilityLabel="Acercar"
        >
          <Ionicons name="add" size={18} color={theme?.text || '#111'} />
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.resetBtn, { borderColor: theme?.border || '#d1d5db', opacity: canZoomOut ? 1 : 0.4 }]}
          onPress={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
          disabled={!canZoomOut}
          accessibilityLabel="Restablecer zoom"
        >
          <Text style={{ color: theme?.text || '#111', fontWeight: '700', fontSize: 13 }}>Restablecer</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  nativeScroll: { alignItems: 'center', justifyContent: 'center', flexGrow: 1 },
  nativeImg: { width: '100%' },
  webViewport: {
    width: '100%',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  controls: {
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
  },
  ctrlBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resetBtn: {
    marginLeft: 6,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomLabel: { minWidth: 48, textAlign: 'center', fontSize: 13, fontWeight: '600' },
});
