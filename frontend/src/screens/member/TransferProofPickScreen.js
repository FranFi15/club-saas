import React, { useContext, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ClubContext } from '../../context/ClubContext';
import { ThemeContext } from '../../context/ThemeContext';
import ClubSpinLoader from '../../components/ClubSpinLoader';
import {
  pickComprobanteAsset,
  uploadFileToClub,
  waitAfterSystemPicker,
  waitForUiIdle,
} from '../../utils/uploadMedia';

/**
 * Full-screen (non-Modal) photo pick + upload for transfer proofs.
 * Opening ImagePicker from an RN Modal on iOS causes a second gallery + crash;
 * this screen exists so the system picker never shares a presentation stack with a Modal.
 */
export default function TransferProofPickScreen({ navigation, route }) {
  const { clubData } = useContext(ClubContext);
  const { theme } = useContext(ThemeContext);
  const returnRoute = route.params?.returnRoute || 'MemberPayments';
  const startedRef = useRef(false);
  const [status, setStatus] = useState('prepare'); // prepare | pick | upload | done

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    let cancelled = false;

    const finish = (params) => {
      if (cancelled) return;
      setStatus('done');
      navigation.navigate({
        name: returnRoute,
        params: {
          transferProofAt: Date.now(),
          ...params,
        },
        merge: true,
      });
    };

    (async () => {
      try {
        // Let the pay Modal finish dismissing and this screen finish mounting.
        await waitForUiIdle(Platform.OS === 'ios' ? 700 : 350);
        if (cancelled) return;

        setStatus('pick');
        const picked = await pickComprobanteAsset();
        await waitAfterSystemPicker();
        if (cancelled) return;

        if (!picked) {
          finish({ transferProofCanceled: true });
          return;
        }

        setStatus('upload');
        try {
          const { url } = await uploadFileToClub(clubData, picked.uri, picked.filename, picked.mime, {
            webFile: picked.webFile,
          });
          finish({
            transferProofUrl: url,
            transferProofLocalUri: picked.uri,
          });
        } catch (uploadErr) {
          // Keep the chosen photo so the user can retry send without opening the gallery again.
          finish({
            transferProofLocalUri: picked.uri,
            transferProofError: uploadErr.message || 'No se pudo subir la imagen.',
          });
        }
      } catch (e) {
        finish({
          transferProofError: e.message || 'No se pudo subir la imagen.',
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [clubData, navigation, returnRoute]);

  const label =
    status === 'upload'
      ? 'Subiendo comprobante…'
      : status === 'pick'
        ? 'Elegí la foto del comprobante'
        : 'Preparando…';

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.background }]} edges={['top', 'bottom']}>
      <View style={styles.center}>
        <ClubSpinLoader size={56} />
        <Text style={[styles.label, { color: theme.text }]}>{label}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          No cierres la app mientras se adjunta el comprobante.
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
  hint: { fontSize: 13, lineHeight: 18, textAlign: 'center' },
});
