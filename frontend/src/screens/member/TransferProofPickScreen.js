import React, { useCallback, useContext, useRef, useState } from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { ThemeContext } from '../../context/ThemeContext';
import ClubSpinLoader from '../../components/ClubSpinLoader';
import {
  pickComprobanteAsset,
  waitAfterSystemPicker,
  waitForUiIdle,
} from '../../utils/uploadMedia';
import { resolveTransferProofPick } from '../../utils/transferProofPickBridge';

/**
 * Transient screen: opens the gallery once after focus settles, then goBack().
 * Critical for TestFlight: resolve the bridge ONLY after goBack has settled,
 * otherwise the pay Modal remounts while UIImagePicker is still tearing down (native crash).
 */
export default function TransferProofPickScreen({ navigation }) {
  const { theme } = useContext(ThemeContext);
  const finishedRef = useRef(false);
  const [phase, setPhase] = useState('prepare'); // prepare | gallery

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      finishedRef.current = false;
      setPhase('prepare');

      const finish = async (result) => {
        if (finishedRef.current) return;
        finishedRef.current = true;

        // Leave this screen before waking MemberPayments — opening an RN Modal while
        // the system picker is still dismissing crashes release iOS builds.
        if (navigation.canGoBack()) {
          navigation.goBack();
        }
        await waitForUiIdle(Platform.OS === 'ios' ? 700 : 280);
        resolveTransferProofPick(result);
      };

      const unsubRemove = navigation.addListener('beforeRemove', () => {
        if (!finishedRef.current) {
          finishedRef.current = true;
          resolveTransferProofPick({ canceled: true });
        }
      });

      (async () => {
        // Release builds need a longer settle than Expo Go after Modal dismiss + push.
        await waitForUiIdle(Platform.OS === 'ios' ? 1100 : 450);
        if (!alive || finishedRef.current) return;

        setPhase('gallery');
        try {
          const picked = await pickComprobanteAsset();
          await waitAfterSystemPicker();
          if (!alive || finishedRef.current) return;

          if (!picked) {
            await finish({ canceled: true });
            return;
          }

          await finish({
            uri: picked.uri,
            filename: picked.filename,
            mime: picked.mime,
            webFile: picked.webFile,
          });
        } catch (e) {
          if (!alive || finishedRef.current) return;
          await finish({
            canceled: false,
            error: e.message || 'No se pudo seleccionar la imagen.',
          });
        }
      })();

      return () => {
        alive = false;
        unsubRemove();
      };
    }, [navigation]),
  );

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
