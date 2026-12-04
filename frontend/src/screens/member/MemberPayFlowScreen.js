import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Image,
  ScrollView,
  StatusBar,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ClubContext } from '../../context/ClubContext';
import { ThemeContext } from '../../context/ThemeContext';
import { clubApi } from '../../utils/api';
import { clubHeaders } from '../athlete/athleteApi';
import ButtonDotsLoader from '../../components/ButtonDotsLoader';
import PaymentPaySummary from '../../components/PaymentPaySummary';
import TransferBankInfo from '../../components/TransferBankInfo';
import CustomAlert from '../../components/CustomAlert';
import { formatUserName } from '../../utils/listSort';
import {
  pickComprobanteAsset,
  uploadFileToClub,
  waitAfterSystemPicker,
} from '../../utils/uploadMedia';

const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

function hasBankData(data) {
  if (!data) return false;
  return !!(data.titular?.trim() || data.banco?.trim() || data.cbu?.trim() || data.alias?.trim());
}

function lineLabel(p) {
  const periodo = `${MESES[(p.mes || 1) - 1]} ${p.anio}`;
  const plan =
    p.tipo === 'social'
      ? p.cuotaSocial?.nombre || 'Cuota social'
      : p.plan?.nombre || 'Cuota';
  const nombre = formatUserName(p.atleta);
  return nombre ? `${nombre} · ${periodo} · ${plan}` : `${periodo} · ${plan}`;
}

/**
 * Full-screen pay flow (not an RN Modal). ImagePicker is safe here because the
 * gallery opens from a real stack screen on a user tap — the TestFlight crash
 * came from UIImagePicker under/after React Native Modal.
 */
export default function MemberPayFlowScreen({ navigation, route }) {
  const { clubData } = useContext(ClubContext);
  const { theme, isDarkMode } = useContext(ThemeContext);
  const primaryColor = clubData?.primaryColor || '#3b82f6';

  const payments = route.params?.payments || [];
  const mercadoPagoReady = !!route.params?.mercadoPagoReady;
  const datosTransferencia = route.params?.datosTransferencia ?? null;
  const returnRoute = route.params?.returnRoute || 'MemberPayments';

  const onlyTransfer = !mercadoPagoReady;
  const bankReady = hasBankData(datosTransferencia);
  const [step, setStep] = useState(onlyTransfer ? 'transfer' : 'method');
  const [proofUrl, setProofUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [mpBusy, setMpBusy] = useState(false);
  const [alertConfig, setAlertConfig] = useState({
    visible: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });
  const pickingRef = useRef(false);
  const paymentsRef = useRef(payments);

  useEffect(() => {
    if (payments?.length) paymentsRef.current = payments;
  }, [payments]);

  const showAlert = useCallback((title, message) => {
    setAlertConfig({
      visible: true,
      title,
      message,
      onConfirm: () => setAlertConfig((p) => ({ ...p, visible: false })),
    });
  }, []);

  const goBackToPayments = useCallback(
    (extraParams = {}) => {
      navigation.navigate({
        name: returnRoute,
        params: extraParams,
        merge: true,
      });
    },
    [navigation, returnRoute],
  );

  const pickProof = async () => {
    if (pickingRef.current || uploading || submitting || !bankReady) return;
    pickingRef.current = true;
    setUploadError('');
    try {
      // User gesture on a stack screen — safe to open Photos on TestFlight.
      const picked = await pickComprobanteAsset();
      await waitAfterSystemPicker();
      if (!picked?.uri) return;

      setProofUrl(picked.uri);
      setUploading(true);
      const { url } = await uploadFileToClub(clubData, picked.uri, picked.filename, picked.mime, {
        webFile: picked.webFile,
      });
      setProofUrl(url);
    } catch (e) {
      const message = e.message || 'No se pudo subir la imagen.';
      setUploadError(message);
      showAlert('Error', message);
    } finally {
      setUploading(false);
      pickingRef.current = false;
    }
  };

  const submitProof = async () => {
    const active = paymentsRef.current?.length ? paymentsRef.current : payments;
    if (!bankReady) {
      showAlert(
        'Faltan datos bancarios',
        'El club todavía no cargó CBU o alias. Consultá en administración antes de transferir.',
      );
      return;
    }
    if (!proofUrl) {
      showAlert('Falta el comprobante', 'Subí una foto de la transferencia antes de enviar.');
      return;
    }
    if (!active.length) {
      showAlert('Error', 'No se encontraron las cuotas a pagar. Volvé e intentá de nuevo.');
      return;
    }

    setSubmitting(true);
    try {
      const h = await clubHeaders(clubData);
      if (active.length === 1) {
        await clubApi.post(
          `/financial/payments/${active[0]._id}/submit-transfer`,
          { comprobante: proofUrl },
          { headers: h },
        );
      } else {
        await clubApi.post(
          '/financial/payments/submit-transfer-bulk',
          { paymentIds: active.map((p) => p._id), comprobante: proofUrl },
          { headers: h },
        );
      }
      goBackToPayments({
        payFlowResultAt: Date.now(),
        payFlowResult: 'transfer_sent',
      });
    } catch (e) {
      showAlert('Error', e.response?.data?.message || e.message || 'No se pudo enviar el comprobante.');
    } finally {
      setSubmitting(false);
    }
  };

  const startMercadoPago = async () => {
    const active = paymentsRef.current?.length ? paymentsRef.current : payments;
    if (!active.length || mpBusy) return;
    setMpBusy(true);
    try {
      const h = await clubHeaders(clubData);
      const single = active.length === 1;
      const endpoint = single
        ? '/mercadopago/create-preference-member'
        : '/mercadopago/create-preference-family';
      const body = single
        ? { paymentId: active[0]._id }
        : { paymentIds: active.map((p) => p._id) };
      const res = await clubApi.post(endpoint, body, { headers: h });
      const url = res.data.linkDePago;
      if (!url) {
        showAlert('Error', 'No pudimos armar el link de pago. Probá de nuevo.');
        return;
      }
      goBackToPayments({
        payFlowResultAt: Date.now(),
        payFlowResult: 'mp_started',
        pendingMpPaymentIds: active.map((p) => String(p._id)),
      });
      await Linking.openURL(url);
    } catch (e) {
      showAlert('Error', e.response?.data?.message || 'No se pudo iniciar el pago.');
    } finally {
      setMpBusy(false);
    }
  };

  const busy = uploading || submitting || mpBusy;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.background }]} edges={['top', 'bottom']}>
      <StatusBar barStyle={isDarkMode ? 'light-content' : 'dark-content'} />
      <CustomAlert
        visible={alertConfig.visible}
        title={alertConfig.title}
        message={alertConfig.message}
        onConfirm={alertConfig.onConfirm}
      />

      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <TouchableOpacity
          onPress={() => goBackToPayments()}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Volver"
          disabled={busy}
          style={[
            styles.backBtn,
            { backgroundColor: isDarkMode ? 'rgba(255,255,255,0.08)' : '#f1f5f9' },
          ]}
        >
          <Ionicons name="arrow-back" size={22} color={theme.text} />
        </TouchableOpacity>
        <Text style={[styles.title, { color: theme.text }]} numberOfLines={1}>
          {step === 'method' && mercadoPagoReady
            ? 'Elegir forma de pago'
            : onlyTransfer
              ? 'Pagar por transferencia'
              : 'Comprobante de transferencia'}
        </Text>
      </View>

      {step === 'method' && mercadoPagoReady ? (
        <View style={styles.body}>
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            Podés pagar con Mercado Pago o enviar el comprobante de transferencia.
          </Text>

          <TouchableOpacity
            style={[styles.option, { borderColor: theme.border, backgroundColor: theme.surface }]}
            onPress={startMercadoPago}
            disabled={busy}
          >
            <Ionicons name="card-outline" size={24} color={primaryColor} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.optionTitle, { color: theme.text }]}>Mercado Pago</Text>
              <Text style={[styles.optionSub, { color: theme.textMuted }]}>Pago online inmediato</Text>
            </View>
            {mpBusy ? (
              <ButtonDotsLoader color={primaryColor} />
            ) : (
              <Ionicons name="chevron-forward" size={20} color={theme.icon} />
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.option, { borderColor: theme.border, backgroundColor: theme.surface }]}
            onPress={() => setStep('transfer')}
            disabled={busy}
          >
            <Ionicons name="swap-horizontal-outline" size={24} color="#059669" />
            <View style={{ flex: 1 }}>
              <Text style={[styles.optionTitle, { color: theme.text }]}>Transferencia</Text>
              <Text style={[styles.optionSub, { color: theme.textMuted }]}>
                Subir foto del comprobante para revisión
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={theme.icon} />
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView
          style={styles.body}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {mercadoPagoReady ? (
            <TouchableOpacity
              onPress={() => setStep('method')}
              hitSlop={8}
              style={styles.inlineBack}
              disabled={busy}
            >
              <Ionicons name="arrow-back" size={18} color={theme.icon} />
              <Text style={[styles.inlineBackTxt, { color: theme.icon }]}>Cambiar forma de pago</Text>
            </TouchableOpacity>
          ) : null}

          <PaymentPaySummary
            subtitle="Cuotas incluidas en el comprobante"
            payments={payments}
            getLineLabel={lineLabel}
            theme={theme}
            primaryColor={primaryColor}
            maxListHeight={payments.length > 3 ? 200 : 120}
          />

          <TransferBankInfo
            datosTransferencia={datosTransferencia}
            theme={theme}
            primaryColor={primaryColor}
          />

          <Text style={[styles.hint, { color: theme.textMuted }]}>
            En el concepto de la transferencia podés poner «Cuotas» y el mes o el nombre del atleta.
            Después subí una foto clara del comprobante; el club lo revisa y te avisa.
          </Text>

          {uploadError ? (
            <Text style={[styles.uploadError, { color: '#ef4444' }]}>{uploadError}</Text>
          ) : null}

          {proofUrl ? (
            <View style={[styles.previewWrap, { borderColor: theme.border }]}>
              <Image source={{ uri: proofUrl }} style={styles.preview} resizeMode="contain" />
              <TouchableOpacity
                style={[styles.changeBtn, { borderColor: theme.border }]}
                onPress={pickProof}
                disabled={busy || !bankReady}
              >
                <Text style={[styles.changeBtnTxt, { color: theme.text }]}>Cambiar foto</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity
              style={[
                styles.pickBtn,
                {
                  borderColor: primaryColor,
                  backgroundColor: primaryColor + '12',
                  opacity: bankReady ? 1 : 0.55,
                },
              ]}
              onPress={pickProof}
              disabled={busy || !bankReady}
            >
              {uploading ? (
                <ButtonDotsLoader color="#64748b" />
              ) : (
                <>
                  <Ionicons name="image-outline" size={28} color={primaryColor} />
                  <Text style={[styles.pickBtnTxt, { color: primaryColor }]}>
                    Elegir foto del comprobante
                  </Text>
                </>
              )}
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={[
              styles.submitBtn,
              {
                backgroundColor: primaryColor,
                opacity: busy || !proofUrl || !bankReady ? 0.7 : 1,
              },
            ]}
            onPress={submitProof}
            disabled={busy || !proofUrl || !bankReady}
          >
            {submitting ? (
              <ButtonDotsLoader color={'#fff'} />
            ) : (
              <Text style={styles.submitTxt}>Enviar a revisión</Text>
            )}
          </TouchableOpacity>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { flex: 1, fontSize: 18, fontWeight: '800', minWidth: 0 },
  body: { flex: 1, paddingHorizontal: 20, paddingTop: 16 },
  scrollContent: { paddingBottom: 40 },
  hint: { fontSize: 14, lineHeight: 20, marginBottom: 16 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 10,
  },
  optionTitle: { fontSize: 16, fontWeight: '700' },
  optionSub: { fontSize: 13, marginTop: 2, lineHeight: 18 },
  inlineBack: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 12,
    alignSelf: 'flex-start',
  },
  inlineBackTxt: { fontSize: 14, fontWeight: '600' },
  uploadError: { fontSize: 13, lineHeight: 18, marginBottom: 12 },
  pickBtn: {
    borderWidth: 1.5,
    borderRadius: 12,
    borderStyle: 'dashed',
    paddingVertical: 28,
    alignItems: 'center',
    gap: 10,
    marginBottom: 16,
  },
  pickBtnTxt: { fontSize: 15, fontWeight: '700' },
  previewWrap: { borderWidth: 1, borderRadius: 12, overflow: 'hidden', marginBottom: 16 },
  preview: { width: '100%', height: 220, backgroundColor: '#f3f4f6' },
  changeBtn: { paddingVertical: 10, alignItems: 'center', borderTopWidth: 1 },
  changeBtnTxt: { fontWeight: '600', fontSize: 14 },
  submitBtn: {
    height: 50,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  submitTxt: { color: '#fff', fontWeight: '800', fontSize: 16 },
});
