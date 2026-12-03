import React, { useContext, useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ClubContext } from '../../context/ClubContext';
import { ThemeContext } from '../../context/ThemeContext';
import ClubSpinLoader from '../../components/ClubSpinLoader';
import ButtonDotsLoader from '../../components/ButtonDotsLoader';
import { pickComprobanteAsset, waitAfterSystemPicker } from '../../utils/uploadMedia';
import { resolveTransferProofPick } from '../../utils/transferProofPickBridge';

/**
 * Full-screen (non-Modal) photo pick for transfer proofs.
 * User taps once here — gallery is never opened from an RN Modal.
 * Result goes back through the bridge + goBack(); upload happens on payments.
 */
export default function TransferProofPickScreen({ navigation }) {
  const { clubData } = useContext(ClubContext);
  const { theme } = useContext(ThemeContext);
  const colorMarca = clubData?.primaryColor || '#3b82f6';
  const finishedRef = useRef(false);
  const [busy, setBusy] = useState(false);

  const finish = (result) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    resolveTransferProofPick(result);
    if (navigation.canGoBack()) navigation.goBack();
  };

  const onCancel = () => {
    if (busy) return;
    finish({ canceled: true });
  };

  const onPick = async () => {
    if (busy || finishedRef.current) return;
    setBusy(true);
    try {
      const picked = await pickComprobanteAsset();
      await waitAfterSystemPicker();
      if (!picked) {
        // User dismissed the gallery — stay on this screen so they can retry or cancel.
        setBusy(false);
        return;
      }
      finish({
        uri: picked.uri,
        filename: picked.filename,
        mime: picked.mime,
        webFile: picked.webFile,
      });
    } catch (e) {
      finish({
        canceled: false,
        error: e.message || 'No se pudo seleccionar la imagen.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.background }]} edges={['top', 'bottom']}>
      <View style={styles.center}>
        <Ionicons name="image-outline" size={42} color={colorMarca} />
        <Text style={[styles.title, { color: theme.text }]}>Comprobante</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          Elegí una foto clara de la transferencia. Después volvés al pago para enviarla.
        </Text>

        <TouchableOpacity
          style={[styles.pickBtn, { backgroundColor: colorMarca, opacity: busy ? 0.75 : 1 }]}
          onPress={onPick}
          disabled={busy}
        >
          {busy ? (
            <ButtonDotsLoader color="#fff" />
          ) : (
            <>
              <Ionicons name="images-outline" size={20} color="#fff" />
              <Text style={styles.pickTxt}>Elegir foto</Text>
            </>
          )}
        </TouchableOpacity>

        <TouchableOpacity style={styles.cancelBtn} onPress={onCancel} disabled={busy} hitSlop={12}>
          <Text style={[styles.cancelTxt, { color: theme.textMuted }]}>Cancelar</Text>
        </TouchableOpacity>

        {busy ? (
          <View style={styles.busyRow}>
            <ClubSpinLoader size={36} />
            <Text style={[styles.busyTxt, { color: theme.textMuted }]}>Abrí la galería…</Text>
          </View>
        ) : null}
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
    gap: 12,
  },
  title: { fontSize: 20, fontWeight: '800', textAlign: 'center', marginTop: 4 },
  hint: { fontSize: 14, lineHeight: 20, textAlign: 'center', marginBottom: 8 },
  pickBtn: {
    marginTop: 8,
    minWidth: 220,
    height: 50,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 20,
  },
  pickTxt: { color: '#fff', fontWeight: '800', fontSize: 16 },
  cancelBtn: { paddingVertical: 12, paddingHorizontal: 16 },
  cancelTxt: { fontSize: 15, fontWeight: '600' },
  busyRow: { alignItems: 'center', gap: 8, marginTop: 16 },
  busyTxt: { fontSize: 13 },
});
