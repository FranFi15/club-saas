import React, { useContext, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ThemeContext } from '../../context/ThemeContext';
import ClubSpinLoader from '../../components/ClubSpinLoader';
import {
  pickComprobanteAsset,
  waitAfterSystemPicker,
  waitForUiIdle,
} from '../../utils/uploadMedia';
import { resolveTransferProofPick } from '../../utils/transferProofPickBridge';

/**
 * Transient screen: opens the gallery once (never from an RN Modal), then goBack().
 * No second "Elegir foto" tap — the payments modal button already did that.
 */
export default function TransferProofPickScreen({ navigation }) {
  const { theme } = useContext(ThemeContext);
  const finishedRef = useRef(false);
  const [phase, setPhase] = useState('prepare'); // prepare | gallery

  const finish = (result) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    resolveTransferProofPick(result);
    if (navigation.canGoBack()) navigation.goBack();
  };

  // If the user leaves this screen without a result, unblock payments.
  useEffect(() => {
    const unsub = navigation.addListener('beforeRemove', () => {
      if (!finishedRef.current) {
        finishedRef.current = true;
        resolveTransferProofPick({ canceled: true });
      }
    });
    return unsub;
  }, [navigation]);

  useEffect(() => {
    let alive = true;

    (async () => {
      // Wait for the pay Modal + this transition to settle. If Strict Mode
      // remounts, the first run aborts here and only the live mount opens Photos.
      await waitForUiIdle(Platform.OS === 'ios' ? 700 : 350);
      if (!alive || finishedRef.current) return;

      setPhase('gallery');
      try {
        const picked = await pickComprobanteAsset();
        await waitAfterSystemPicker();
        if (finishedRef.current) return;

        if (!picked) {
          finish({ canceled: true });
          return;
        }

        finish({
          uri: picked.uri,
          filename: picked.filename,
          mime: picked.mime,
          webFile: picked.webFile,
        });
      } catch (e) {
        if (finishedRef.current) return;
        finish({
          canceled: false,
          error: e.message || 'No se pudo seleccionar la imagen.',
        });
      }
    })();

    return () => {
      alive = false;
    };
  }, [navigation]);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.background }]} edges={['top', 'bottom']}>
      <View style={styles.center}>
        <ClubSpinLoader size={56} />
        <Text style={[styles.label, { color: theme.text }]}>
          {phase === 'gallery' ? 'Seleccioná el comprobante…' : 'Abrí la galería…'}
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 14,
  },
  label: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
});
