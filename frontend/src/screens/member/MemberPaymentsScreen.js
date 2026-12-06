import React, { useCallback, useContext, useState, useMemo, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  StatusBar,
  SectionList,
  AppState,
  ScrollView,
  Modal,
  Pressable,
  Platform,
} from 'react-native';
import { useRoute } from '@react-navigation/native';
import ClubSpinLoader from '../../components/ClubSpinLoader';
import ButtonDotsLoader from '../../components/ButtonDotsLoader';
import { runAfterIosModalDismiss } from '../../utils/iosModalChain';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ClubContext } from '../../context/ClubContext';
import { ThemeContext } from '../../context/ThemeContext';
import { useMember } from '../../context/MemberContext';
import { clubApi } from '../../utils/api';
import { downloadPaymentReceipt } from '../../utils/paymentReceipt';
import { clubHeaders } from '../athlete/athleteApi';
import { readScreenCache, useCachedFocusLoad } from '../../hooks/useCachedFocusLoad';
import CustomAlert from '../../components/CustomAlert';
import CoachScreenHeader from '../../components/CoachScreenHeader';
import { MIN_AGE_SELF_PAY } from '../../utils/ageHelper';
import { useBadgesOptional } from '../../context/BadgeContext';
import SelectPaymentsModal from '../../components/SelectPaymentsModal';
import { subscribeMercadoPagoDeepLinks } from '../../utils/mpDeepLinks';
import DesignCard from '../../components/DesignCard';
import { formatUserName } from '../../utils/listSort';

const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];
const MESES_CORTO = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

const PERIOD_MODES = [
  { value: 'all', label: 'Todas las cuotas' },
  { value: 'month', label: 'Un mes' },
  { value: 'range', label: 'Desde / hasta' },
];

function shiftMonth(mes, anio, delta) {
  const idx = anio * 12 + (mes - 1) + delta;
  const wrapped = ((idx % 12) + 12) % 12;
  return { mes: wrapped + 1, anio: Math.floor((idx - wrapped) / 12) };
}

function periodIndex(mes, anio) {
  return Number(anio) * 12 + (Number(mes) - 1);
}

function currentPeriod() {
  const now = new Date();
  return { mes: now.getMonth() + 1, anio: now.getFullYear() };
}

const EC = { pendiente: '#f59e0b', pagado: '#10b981', vencido: '#ef4444', en_revision: '#6366f1' };
const ESTADO_LABEL = {
  pendiente: 'pendiente',
  pagado: 'pagado',
  vencido: 'vencido',
  en_revision: 'en revisión del club',
};

export default function MemberPaymentsScreen({ navigation }) {
  const route = useRoute();
  const { clubData } = useContext(ClubContext);
  const { theme, isDarkMode } = useContext(ThemeContext);
  const {
    isTutor,
    isSocio,
    memberId,
    puedePagar,
    cuotasEnApp,
    showCuotasEntry,
    loading: memberLoading,
    profile,
  } = useMember();
  const badges = useBadgesOptional();
  const colorMarca = clubData?.primaryColor || '#3b82f6';
  const paymentsOwnerId = profile?._id || memberId;
  const paymentsCacheKey =
    clubData?.urlIdentifier && (isTutor || paymentsOwnerId)
      ? `member-payments:${clubData.urlIdentifier}:${isTutor ? `tutor:${paymentsOwnerId || 'self'}` : paymentsOwnerId}`
      : '';

  const [list, setList] = useState(() => readScreenCache(paymentsCacheKey)?.list ?? []);
  const [familyData, setFamilyData] = useState(() => readScreenCache(paymentsCacheKey)?.familyData ?? null);
  const [stats, setStats] = useState(() => readScreenCache(paymentsCacheKey)?.stats ?? {});
  const [mercadoPagoReady, setMercadoPagoReady] = useState(
    () => readScreenCache(paymentsCacheKey)?.mercadoPagoReady ?? false,
  );
  const [datosTransferencia, setDatosTransferencia] = useState(
    () => readScreenCache(paymentsCacheKey)?.datosTransferencia ?? null,
  );
  /** Tutor: 'all' | atletaId */
  const [cuotasFilterId, setCuotasFilterId] = useState('all');
  /** Periodo: all | month | range (modal estilo filtros de Finanzas). */
  const [periodMode, setPeriodMode] = useState('all');
  const [periodMonth, setPeriodMonth] = useState(currentPeriod);
  const [periodDesde, setPeriodDesde] = useState(() => shiftMonth(currentPeriod().mes, currentPeriod().anio, -2));
  const [periodHasta, setPeriodHasta] = useState(currentPeriod);
  const [periodFilterOpen, setPeriodFilterOpen] = useState(false);
  const [draftPeriodMode, setDraftPeriodMode] = useState('all');
  const [draftMonth, setDraftMonth] = useState(currentPeriod);
  const [draftDesde, setDraftDesde] = useState(() => shiftMonth(currentPeriod().mes, currentPeriod().anio, -2));
  const [draftHasta, setDraftHasta] = useState(currentPeriod);
  /** Nested Mes/Año picker: { key: 'month'|'desde'|'hasta', field: 'mes'|'anio' } */
  const [periodFieldPicker, setPeriodFieldPicker] = useState(null);
  const [payingId, setPayingId] = useState(null);
  const [payingSelected, setPayingSelected] = useState(false);
  const [downloadingReciboId, setDownloadingReciboId] = useState(null);
  const [selectModalOpen, setSelectModalOpen] = useState(false);
  const [alertConfig, setAlertConfig] = useState({
    visible: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  const showAlert = (title, message) => {
    setAlertConfig({
      visible: true,
      title,
      message,
      onConfirm: () => setAlertConfig((p) => ({ ...p, visible: false })),
    });
  };

  const showCuotas = showCuotasEntry || isTutor || cuotasEnApp;
  const selfPaymentId = profile?._id || memberId;

  const applyPayments = useCallback((data) => {
    setList(data.list);
    setFamilyData(data.familyData);
    setStats(data.stats);
    setMercadoPagoReady(!!data.mercadoPagoReady);
    setDatosTransferencia(data.datosTransferencia ?? null);
  }, []);

  const fetchPayments = useCallback(async () => {
    if (!showCuotas) {
      return { list: [], familyData: null, stats: {}, mercadoPagoReady: false, datosTransferencia: null };
    }
    if (!clubData?.urlIdentifier) {
      return { list: [], familyData: null, stats: {}, mercadoPagoReady: false, datosTransferencia: null };
    }
    const h = await clubHeaders(clubData);
    if (isTutor) {
      const res = await clubApi.get('/financial/payments/tutor-family', { headers: h });
      return {
        list: [],
        familyData: res.data,
        stats: res.data.stats || {},
        mercadoPagoReady: !!res.data.mercadoPagoReady,
        datosTransferencia: res.data.datosTransferencia ?? null,
      };
    }
    if (selfPaymentId) {
      const res = await clubApi.get(`/financial/payments/atleta/${selfPaymentId}`, {
        headers: h,
        params: { page: 1, limit: 100 },
      });
      return {
        list: res.data.payments || [],
        familyData: null,
        stats: res.data.stats || {},
        mercadoPagoReady: !!res.data.mercadoPagoReady,
        datosTransferencia: res.data.datosTransferencia ?? null,
      };
    }
    return { list: [], familyData: null, stats: {}, mercadoPagoReady: false, datosTransferencia: null };
  }, [clubData?.urlIdentifier, selfPaymentId, isTutor, showCuotas]);

  const onPaymentsFocus = useCallback(() => {
    badges?.refresh?.();
  }, [badges]);

  const { loading, refreshing, onRefresh, reload } = useCachedFocusLoad({
    cacheKey: paymentsCacheKey,
    enabled: !!paymentsCacheKey && showCuotas,
    fetchData: fetchPayments,
    onFetched: applyPayments,
    onFetchError: (e) => {
      showAlert('Error', e.response?.data?.message || 'No se pudieron cargar las cuotas.');
    },
    onFocus: onPaymentsFocus,
  });

  const pendingMpPaymentIdsRef = useRef([]);
  const syncingMpRef = useRef(false);

  const syncMercadoPagoPayments = useCallback(
    async ({ mpPaymentId, silent } = {}) => {
      const paymentIds = pendingMpPaymentIdsRef.current;
      if ((!paymentIds.length && !mpPaymentId) || !clubData?.urlIdentifier) return false;
      if (syncingMpRef.current) return false;
      syncingMpRef.current = true;
      try {
        const h = await clubHeaders(clubData);
        const { data } = await clubApi.post(
          '/mercadopago/sync-member-payments',
          {
            paymentIds: paymentIds.length ? paymentIds : undefined,
            mpPaymentId: mpPaymentId || undefined,
          },
          { headers: h },
        );
        if (data?.synced) {
          pendingMpPaymentIdsRef.current = [];
          await reload();
          badges?.refresh?.();
          if (!silent) {
            showAlert('Pago registrado', 'Tus cuotas ya figuran como pagadas.');
          }
          return true;
        }
        await reload();
        badges?.refresh?.();
        return false;
      } catch (e) {
        if (!silent) {
          showAlert(
            'Pago en proceso',
            e.response?.data?.message ||
              'Si ya pagaste, tirá hacia abajo para actualizar. Puede demorar unos segundos.',
          );
        } else {
          await reload();
        }
        return false;
      } finally {
        syncingMpRef.current = false;
      }
    },
    [clubData, reload, badges],
  );

  useEffect(() => {
    const unsub = subscribeMercadoPagoDeepLinks((event) => {
      if (event?.type !== 'payment') return;
      if (event.status === 'ok' || event.status === 'pending') {
        syncMercadoPagoPayments({ mpPaymentId: event.mpPaymentId, silent: false });
      }
    });
    return unsub;
  }, [syncMercadoPagoPayments]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && pendingMpPaymentIdsRef.current.length) {
        syncMercadoPagoPayments({ silent: true });
      }
    });
    return () => sub.remove();
  }, [syncMercadoPagoPayments]);

  const showInitialLoader =
    (memberLoading || loading) &&
    list.length === 0 &&
    !(familyData?.hijos?.length);

  const fmt = (n) => `$${(n || 0).toLocaleString('es-AR')}`;

  /** Push a real stack screen so Photos opens from a user tap (no RN Modal). */
  const openPayFlow = (paymentsToPay) => {
    const payable = (paymentsToPay || []).filter((p) => ['pendiente', 'vencido'].includes(p.estado));
    if (!payable.length) return;
    if (!isTutor && !puedePagar) {
      showAlert(
        'Pago en la app',
        `Solo atletas de ${MIN_AGE_SELF_PAY} años o más pueden pagar desde su cuenta. Un tutor puede abonar por vos.`,
      );
      return;
    }
    navigation.navigate('MemberPayFlow', {
      payments: payable,
      mercadoPagoReady,
      datosTransferencia,
      returnRoute: route.name,
    });
  };

  // Results coming back from MemberPayFlowScreen.
  useEffect(() => {
    const at = route.params?.payFlowResultAt;
    if (!at) return;
    const result = route.params?.payFlowResult;
    const mpIds = route.params?.pendingMpPaymentIds;
    navigation.setParams({
      payFlowResultAt: undefined,
      payFlowResult: undefined,
      pendingMpPaymentIds: undefined,
    });
    if (result === 'transfer_sent') {
      showAlert(
        'Enviado',
        'El comprobante quedó en revisión. Te avisaremos cuando el club confirme el pago.',
      );
      reload({ background: true });
      badges?.refresh?.();
    } else if (result === 'mp_started' && Array.isArray(mpIds) && mpIds.length) {
      pendingMpPaymentIdsRef.current = mpIds.map(String);
    }
  }, [route.params?.payFlowResultAt, navigation, reload, badges]);

  const hijoNameMap = useMemo(() => {
    const map = {};
    (familyData?.hijos || []).forEach((h) => {
      map[String(h._id)] = formatUserName(h);
    });
    return map;
  }, [familyData?.hijos]);

  const mpPaymentLabel = (p) => {
    const aid = String(p.atleta?._id || p.atleta || '');
    const nombre = hijoNameMap[aid];
    const periodo = `${MESES[(p.mes || 1) - 1]} ${p.anio}`;
    const plan = p.plan?.nombre || 'Cuota';
    return nombre ? `${nombre} · ${periodo} · ${plan}` : `${periodo} · ${plan}`;
  };

  const confirmMpPayments = (selected) => {
    setSelectModalOpen(false);
    runAfterIosModalDismiss(() => openPayFlow(selected));
  };

  const downloadRecibo = async (payment) => {
    if (!payment?._id || downloadingReciboId) return;
    setDownloadingReciboId(payment._id);
    try {
      const h = await clubHeaders(clubData);
      await downloadPaymentReceipt({ paymentId: payment._id, headers: h });
    } catch (e) {
      showAlert('Error', e.response?.data?.message || e.message || 'No se pudo abrir el comprobante.');
    } finally {
      setDownloadingReciboId(null);
    }
  };

  const renderPaymentRow = (item, atletaNombre) => {
    const ec = EC[item.estado] || '#999';
    const canPay =
      (isTutor || (cuotasEnApp && puedePagar)) && ['pendiente', 'vencido'].includes(item.estado);
    const canDownloadRecibo = item.estado === 'pagado';
    const busy = payingId === item._id;
    const busyRecibo = downloadingReciboId === item._id;
    const inReview = item.estado === 'en_revision';

    return (
      <DesignCard theme={theme} isDarkMode={isDarkMode} accent={ec} contentStyle={styles.cardInner}>
        <View style={styles.cardTop}>
          <View style={{ flex: 1 }}>
            {atletaNombre ? (
              <Text style={[styles.athleteLbl, { color: colorMarca }]}>{atletaNombre}</Text>
            ) : null}
            <Text style={[styles.cardTitle, { color: theme.text }]}>
              {MESES[item.mes - 1]} {item.anio}
            </Text>
          </View>
          <Text style={[styles.amount, { color: ec }]}>{fmt(item.montoFinal)}</Text>
        </View>
        <Text style={[styles.sub, { color: theme.textMuted }]}>
          {item.tipo === 'social'
            ? item.cuotaSocial?.nombre || 'Cuota social'
            : item.plan?.nombre || 'Cuota deportiva'}
          {item.categoria?.nombre ? ` · ${item.categoria.nombre}` : ''}
        </Text>
        {item.motivoRechazo && ['pendiente', 'vencido'].includes(item.estado) ? (
          <Text style={[styles.rejectNote, { color: '#ef4444' }]}>
            Rechazado: {item.motivoRechazo}
          </Text>
        ) : null}
        {inReview ? (
          <Text style={[styles.reviewNote, { color: '#6366f1' }]}>
            Comprobante en revisión por el club. Te avisamos cuando lo confirmen.
          </Text>
        ) : null}
        <View style={styles.cardFooter}>
          <View style={[styles.badge, { backgroundColor: ec + '22' }]}>
            <Text style={[styles.badgeTxt, { color: ec }]}>{ESTADO_LABEL[item.estado] || item.estado}</Text>
          </View>
          <View style={styles.footerActions}>
            {canDownloadRecibo ? (
              <TouchableOpacity
                style={[styles.reciboBtn, { borderColor: colorMarca }]}
                onPress={() => downloadRecibo(item)}
                disabled={busyRecibo}
              >
                {busyRecibo ? (
                  <ClubSpinLoader size={26} />
                ) : (
                  <>
                    <Ionicons name="download-outline" size={16} color={colorMarca} />
                    <Text style={[styles.reciboBtnTxt, { color: colorMarca }]}>Comprobante</Text>
                  </>
                )}
              </TouchableOpacity>
            ) : null}
            {canPay ? (
              <TouchableOpacity
                style={[styles.payBtn, { backgroundColor: colorMarca, opacity: busy ? 0.7 : 1 }]}
                onPress={() => openPayFlow([item])}
                disabled={busy || payingSelected}
              >
                {busy ? (
                  <ButtonDotsLoader color={'#fff'} />
                ) : (
                  <>
                    <Ionicons name="wallet-outline" size={16} color="#fff" />
                    <Text style={styles.payBtnTxt}>Pagar</Text>
                  </>
                )}
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      </DesignCard>
    );
  };

  const tutorHijos = familyData?.hijos || [];
  const tutorSelf = useMemo(() => {
    if (!isTutor) return null;
    if (familyData?.titular?._id) {
      return { ...familyData.titular, isSelf: true };
    }
    if (profile?._id) {
      return {
        _id: profile._id,
        nombre: profile.nombre || 'Vos',
        apellido: profile.apellido || '',
        isSelf: true,
      };
    }
    return null;
  }, [isTutor, familyData?.titular, profile]);

  /** Tutor + atletas vinculados: incluye la cuota social propia del tutor/socio. */
  const tutorPayees = useMemo(() => {
    if (!isTutor) return [];
    const list = [];
    if (tutorSelf?._id) list.push(tutorSelf);
    for (const h of tutorHijos) {
      if (tutorSelf && String(h._id) === String(tutorSelf._id)) continue;
      list.push(h);
    }
    return list;
  }, [isTutor, tutorSelf, tutorHijos]);

  const filterIsAll = !isTutor || cuotasFilterId === 'all';
  const filteredPayee = useMemo(() => {
    if (filterIsAll) return null;
    return tutorPayees.find((h) => String(h._id) === String(cuotasFilterId)) || null;
  }, [filterIsAll, tutorPayees, cuotasFilterId]);

  const openPeriodFilter = () => {
    setDraftPeriodMode(periodMode);
    setDraftMonth(periodMonth);
    setDraftDesde(periodDesde);
    setDraftHasta(periodHasta);
    setPeriodFieldPicker(null);
    setPeriodFilterOpen(true);
  };

  const closePeriodFilter = () => {
    setPeriodFieldPicker(null);
    setPeriodFilterOpen(false);
  };

  const applyPeriodFilter = () => {
    let desde = draftDesde;
    let hasta = draftHasta;
    if (periodIndex(desde.mes, desde.anio) > periodIndex(hasta.mes, hasta.anio)) {
      desde = draftHasta;
      hasta = draftDesde;
    }
    setPeriodMode(draftPeriodMode);
    setPeriodMonth(draftMonth);
    setPeriodDesde(desde);
    setPeriodHasta(hasta);
    setPeriodFieldPicker(null);
    setPeriodFilterOpen(false);
  };

  const yearOptions = useMemo(() => {
    const nowY = new Date().getFullYear();
    const years = new Set();
    for (let y = nowY - 6; y <= nowY + 2; y += 1) years.add(y);
    const payments = isTutor ? familyData?.payments || [] : list || [];
    for (const p of payments) {
      const y = Number(p?.anio);
      if (Number.isFinite(y) && y > 2000 && y < 2100) years.add(y);
    }
    years.add(draftMonth.anio);
    years.add(draftDesde.anio);
    years.add(draftHasta.anio);
    return [...years].sort((a, b) => b - a);
  }, [isTutor, familyData?.payments, list, draftMonth.anio, draftDesde.anio, draftHasta.anio]);

  const getDraftPeriodValue = (key) => {
    if (key === 'desde') return draftDesde;
    if (key === 'hasta') return draftHasta;
    return draftMonth;
  };

  const setDraftPeriodValue = (key, next) => {
    if (key === 'desde') setDraftDesde(next);
    else if (key === 'hasta') setDraftHasta(next);
    else setDraftMonth(next);
  };

  const pickPeriodField = (key, field, raw) => {
    const current = getDraftPeriodValue(key);
    const next =
      field === 'mes'
        ? { ...current, mes: Number(raw) }
        : { ...current, anio: Number(raw) };
    setDraftPeriodValue(key, next);
    setPeriodFieldPicker(null);
  };

  const periodChipLabel = useMemo(() => {
    if (periodMode === 'all') return 'Todas las cuotas';
    if (periodMode === 'month') {
      return `${MESES[periodMonth.mes - 1]} ${periodMonth.anio}`;
    }
    const a = `${MESES_CORTO[periodDesde.mes - 1]} ${periodDesde.anio}`;
    const b = `${MESES_CORTO[periodHasta.mes - 1]} ${periodHasta.anio}`;
    return `${a} – ${b}`;
  }, [periodMode, periodMonth, periodDesde, periodHasta]);

  const periodActive = periodMode !== 'all';

  const matchesPeriod = useCallback(
    (p) => {
      if (periodMode === 'all') return true;
      const idx = periodIndex(p.mes, p.anio);
      if (periodMode === 'month') {
        return idx === periodIndex(periodMonth.mes, periodMonth.anio);
      }
      const a = periodIndex(periodDesde.mes, periodDesde.anio);
      const b = periodIndex(periodHasta.mes, periodHasta.anio);
      return idx >= Math.min(a, b) && idx <= Math.max(a, b);
    },
    [periodMode, periodMonth, periodDesde, periodHasta],
  );

  const emptyPeriodLabel = useMemo(() => {
    if (periodMode === 'all') return 'No hay cuotas registradas.';
    if (periodMode === 'month') {
      return `No hay cuotas en ${MESES[periodMonth.mes - 1]} ${periodMonth.anio}.`;
    }
    return `No hay cuotas entre ${MESES_CORTO[periodDesde.mes - 1]} ${periodDesde.anio} y ${MESES_CORTO[periodHasta.mes - 1]} ${periodHasta.anio}.`;
  }, [periodMode, periodMonth, periodDesde, periodHasta]);

  const monthYearFields = (label, key, value) => (
    <View style={styles.monthBlock}>
      {label ? <Text style={[styles.monthLabel, { color: theme.textMuted }]}>{label}</Text> : null}
      <View style={styles.monthYearRow}>
        <TouchableOpacity
          style={[
            styles.monthYearField,
            {
              borderColor: theme.border,
              backgroundColor: theme.background,
            },
          ]}
          onPress={() => setPeriodFieldPicker({ key, field: 'mes' })}
          accessibilityRole="button"
          accessibilityLabel={`Elegir mes${label ? ` (${label})` : ''}`}
        >
          <Text style={[styles.monthYearFieldTxt, { color: theme.text }]} numberOfLines={1}>
            {MESES[value.mes - 1]}
          </Text>
          <Ionicons name="chevron-down" size={16} color={theme.textMuted} />
        </TouchableOpacity>
        <TouchableOpacity
          style={[
            styles.monthYearField,
            styles.yearField,
            {
              borderColor: theme.border,
              backgroundColor: theme.background,
            },
          ]}
          onPress={() => setPeriodFieldPicker({ key, field: 'anio' })}
          accessibilityRole="button"
          accessibilityLabel={`Elegir año${label ? ` (${label})` : ''}`}
        >
          <Text style={[styles.monthYearFieldTxt, { color: theme.text }]}>{value.anio}</Text>
          <Ionicons name="chevron-down" size={16} color={theme.textMuted} />
        </TouchableOpacity>
      </View>
    </View>
  );

  const filteredMemberList = useMemo(
    () => (list || []).filter(matchesPeriod),
    [list, matchesPeriod],
  );

  const tutorSections = useMemo(() => {
    if (!isTutor || !tutorPayees.length) return [];
    const byAtleta = {};
    for (const p of familyData?.payments || []) {
      if (!matchesPeriod(p)) continue;
      const aid = String(p.atleta?._id || p.atleta);
      if (!byAtleta[aid]) byAtleta[aid] = [];
      byAtleta[aid].push(p);
    }
    const payees = filterIsAll
      ? tutorPayees
      : tutorPayees.filter((h) => String(h._id) === String(cuotasFilterId));
    return payees
      .map((h) => ({
        title: h.isSelf ? 'Vos · cuota social' : formatUserName(h),
        data: byAtleta[String(h._id)] || [],
        isSelf: !!h.isSelf,
      }))
      .filter((section) => !filterIsAll || section.data.length > 0 || tutorPayees.length === 1);
  }, [isTutor, familyData?.payments, tutorPayees, filterIsAll, cuotasFilterId, matchesPeriod]);

  const scopedImpagas = useMemo(() => {
    const all = (familyData?.impagas || []).filter(matchesPeriod);
    if (filterIsAll) return all;
    return all.filter((p) => String(p.atleta?._id || p.atleta) === String(cuotasFilterId));
  }, [familyData?.impagas, filterIsAll, cuotasFilterId, matchesPeriod]);

  const visibleStats = useMemo(() => {
    if (periodMode === 'all' && (!isTutor || filterIsAll)) return stats;

    const rows = isTutor
      ? (familyData?.payments || []).filter((p) => {
          if (!matchesPeriod(p)) return false;
          if (filterIsAll) return true;
          return String(p.atleta?._id || p.atleta) === String(cuotasFilterId);
        })
      : (list || []).filter(matchesPeriod);

    let totalPagado = 0;
    let totalPendiente = 0;
    let cuotasVencidas = 0;
    for (const p of rows) {
      const m = Number(p.montoFinal) || 0;
      if (p.estado === 'pagado') totalPagado += m;
      if (['pendiente', 'vencido', 'en_revision'].includes(p.estado)) totalPendiente += m;
      if (p.estado === 'vencido') cuotasVencidas += 1;
    }
    return { totalPagado, totalPendiente, cuotasVencidas };
  }, [
    periodMode,
    isTutor,
    filterIsAll,
    cuotasFilterId,
    familyData?.payments,
    list,
    matchesPeriod,
    stats,
  ]);

  const payCtaLabel = useMemo(() => {
    const n = scopedImpagas.length;
    if (!n) return '';
    const total = scopedImpagas.reduce((s, p) => s + (Number(p.montoFinal) || 0), 0);
    if (filterIsAll) {
      if (n === 1) return `Pagar la cuota · ${fmt(total)}`;
      return `Pagar todas · ${n} · ${fmt(total)}`;
    }
    if (n === 1) return `Pagar · ${fmt(total)}`;
    return `Pagar pendientes · ${n} · ${fmt(total)}`;
  }, [scopedImpagas, filterIsAll]);

  const filteredPayeeLabel = filteredPayee?.isSelf
    ? 'tu cuota social'
    : filteredPayee
      ? formatUserName(filteredPayee)
      : 'atleta';
  const subtitle = isTutor
    ? filterIsAll
      ? mercadoPagoReady
        ? 'Familia y tu cuota · Mercado Pago o transferencia'
        : 'Familia y tu cuota · transferencia'
      : mercadoPagoReady
        ? `Cuotas de ${filteredPayeeLabel} · Mercado Pago o transferencia`
        : `Cuotas de ${filteredPayeeLabel} · transferencia`
    : mercadoPagoReady
      ? puedePagar
        ? 'Mercado Pago o transferencia'
        : `Menores de ${MIN_AGE_SELF_PAY} años pagan por tutor`
      : puedePagar
        ? 'Transferencia con comprobante'
        : `Menores de ${MIN_AGE_SELF_PAY} años pagan por tutor`;

  const listHeader = showCuotas ? (
    <>
      {!isTutor ? (
        <Text style={[styles.sectionHdr, styles.cuotasSectionHdr, { color: theme.text }]}>
          {isSocio ? 'Cuota social' : 'Cuotas'}
        </Text>
      ) : null}
      <View style={styles.statsRow}>
        <View style={[styles.stat, { backgroundColor: theme.surface }]}>
          <Text style={[styles.statVal, { color: '#10b981' }]}>{fmt(visibleStats.totalPagado)}</Text>
          <Text style={[styles.statLbl, { color: theme.textMuted }]}>Pagado</Text>
        </View>
        <View style={[styles.stat, { backgroundColor: theme.surface }]}>
          <Text style={[styles.statVal, { color: '#ef4444' }]}>{fmt(visibleStats.totalPendiente)}</Text>
          <Text style={[styles.statLbl, { color: theme.textMuted }]}>Debe</Text>
        </View>
        <View style={[styles.stat, { backgroundColor: theme.surface }]}>
          <Text style={[styles.statVal, { color: '#f59e0b' }]}>{visibleStats.cuotasVencidas || 0}</Text>
          <Text style={[styles.statLbl, { color: theme.textMuted }]}>Vencidas</Text>
        </View>
      </View>

      {isTutor && scopedImpagas.length > 0 ? (
        <View style={styles.payActions}>
          <TouchableOpacity
            style={[styles.payAllBtn, { backgroundColor: colorMarca, opacity: payingSelected ? 0.7 : 1 }]}
            onPress={() => openPayFlow(scopedImpagas)}
            disabled={payingSelected}
          >
            {payingSelected ? (
              <ButtonDotsLoader color={'#fff'} />
            ) : (
              <>
                <Ionicons name="wallet-outline" size={20} color="#fff" />
                <Text style={styles.payAllTxt}>{payCtaLabel}</Text>
              </>
            )}
          </TouchableOpacity>
          {scopedImpagas.length > 1 ? (
            <TouchableOpacity
              style={[styles.payChooseBtn, { borderColor: colorMarca }]}
              onPress={() => setSelectModalOpen(true)}
              disabled={payingSelected}
            >
              <Ionicons name="checkbox-outline" size={18} color={colorMarca} />
              <Text style={[styles.payChooseTxt, { color: colorMarca }]}>Elegir cuáles pagar</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
    </>
  ) : null;

  if (!showCuotas) {
    return null;
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.background }]} edges={['top']}>
      <StatusBar barStyle={isDarkMode ? 'light-content' : 'dark-content'} />
      <CustomAlert
        visible={alertConfig.visible}
        title={alertConfig.title}
        message={alertConfig.message}
        onConfirm={alertConfig.onConfirm}
      />

      <CoachScreenHeader
        colorMarca={colorMarca}
        theme={theme}
        kicker="Finanzas"
        title={isSocio ? 'Cuota social' : 'Cuotas'}
        subtitle={subtitle}
        onBack={() => {
          // Prefer stack history inside Perfil. If Cuotas is the nested root
          // (cross-tab navigate without initial:false), goBack() would leave the
          // tab and leave Perfil stuck on Cuotas — navigate to ProfileMain instead.
          const stackIndex = navigation.getState?.()?.index ?? 0;
          if (stackIndex > 0) {
            navigation.goBack();
            return;
          }
          const names = navigation.getState?.()?.routeNames || [];
          if (names.includes('ProfileMain')) {
            navigation.navigate('ProfileMain');
            return;
          }
          if (navigation.canGoBack()) navigation.goBack();
        }}
      />

      <View style={styles.periodFilterBar}>
        <TouchableOpacity
          style={[
            styles.filterChip,
            {
              borderColor: periodActive ? colorMarca : theme.border,
              backgroundColor: periodActive ? `${colorMarca}14` : theme.surface,
            },
          ]}
          onPress={openPeriodFilter}
          accessibilityRole="button"
          accessibilityLabel="Filtrar por período"
        >
          <Ionicons name="funnel-outline" size={15} color={periodActive ? colorMarca : theme.text} />
          <Text
            style={[styles.filterChipTxt, { color: periodActive ? colorMarca : theme.text }]}
            numberOfLines={1}
          >
            {periodChipLabel}
          </Text>
        </TouchableOpacity>
      </View>

      {isTutor && tutorPayees.length > 0 ? (
        <View style={[styles.filterWrap, { borderBottomColor: theme.border }]}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterRow}
          >
            <TouchableOpacity
              style={[
                styles.filterPill,
                {
                  borderColor: filterIsAll ? colorMarca : theme.border,
                  backgroundColor: filterIsAll ? colorMarca + '22' : theme.surface,
                },
              ]}
              onPress={() => setCuotasFilterId('all')}
              accessibilityRole="button"
              accessibilityState={{ selected: filterIsAll }}
            >
              <Text style={[styles.filterPillTxt, { color: filterIsAll ? colorMarca : theme.text }]}>
                Todas
              </Text>
            </TouchableOpacity>
            {tutorPayees.map((h) => {
              const on = String(cuotasFilterId) === String(h._id);
              const label = h.isSelf ? 'Vos' : h.nombre;
              return (
                <TouchableOpacity
                  key={String(h._id)}
                  style={[
                    styles.filterPill,
                    {
                      borderColor: on ? colorMarca : theme.border,
                      backgroundColor: on ? colorMarca + '22' : theme.surface,
                    },
                  ]}
                  onPress={() => setCuotasFilterId(String(h._id))}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                >
                  <Text style={[styles.filterPillTxt, { color: on ? colorMarca : theme.text }]} numberOfLines={1}>
                    {label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      {!isTutor && !puedePagar && profile && (
        <View style={[styles.infoBox, { backgroundColor: colorMarca + '15', borderColor: colorMarca }]}>
          <Ionicons name="information-circle-outline" size={22} color={colorMarca} />
          <Text style={[styles.infoTxt, { color: theme.text }]}>
            Tenés {profile.edad != null ? `${profile.edad} años` : 'edad no registrada'}. Los pagos en la app están
            habilitados desde los {MIN_AGE_SELF_PAY} años. Tu tutor puede pagar por vos.
          </Text>
        </View>
      )}

      {showInitialLoader && showCuotas ? (
        <View style={styles.centered}>
          <ClubSpinLoader size={64} />
        </View>
      ) : isTutor && !tutorPayees.length ? (
        <Text style={[styles.empty, { color: theme.textMuted }]}>No hay atletas vinculados a tu cuenta.</Text>
      ) : !isTutor && !memberId ? (
        <Text style={[styles.empty, { color: theme.textMuted }]}>No se pudo cargar tu perfil.</Text>
      ) : (
        <>
          {isTutor ? (
            <SectionList
              sections={tutorSections}
              keyExtractor={(item) => String(item._id)}
              renderSectionHeader={({ section: { title } }) =>
                filterIsAll && tutorPayees.length > 1 ? (
                  <Text style={[styles.sectionHdr, { color: theme.text }]}>{title}</Text>
                ) : null
              }
              renderItem={({ item }) => renderPaymentRow(item, null)}
              contentContainerStyle={styles.list}
              ListHeaderComponent={listHeader}
              refreshControl={
                <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colorMarca} />
              }
              ListEmptyComponent={
                <Text style={[styles.empty, { color: theme.textMuted }]}>{emptyPeriodLabel}</Text>
              }
            />
          ) : (
            <FlatList
              data={filteredMemberList}
              keyExtractor={(item) => String(item._id)}
              renderItem={({ item }) => renderPaymentRow(item)}
              contentContainerStyle={styles.list}
              ListHeaderComponent={listHeader}
              refreshControl={
                <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colorMarca} />
              }
              ListEmptyComponent={
                showCuotas ? (
                  <Text style={[styles.empty, { color: theme.textMuted }]}>{emptyPeriodLabel}</Text>
                ) : null
              }
            />
          )}
        </>
      )}

      {isTutor ? (
        <SelectPaymentsModal
          visible={selectModalOpen}
          onClose={() => setSelectModalOpen(false)}
          title="Elegir cuotas a pagar"
          subtitle={
            filterIsAll
              ? 'Marcá solo las que querés abonar ahora'
              : `Pendientes de ${
                  filteredPayee?.isSelf
                    ? 'tu cuota social'
                    : formatUserName(filteredPayee) || 'este usuario'
                }`
          }
          payments={scopedImpagas}
          getPaymentLabel={mpPaymentLabel}
          theme={theme}
          primaryColor={colorMarca}
          onConfirm={confirmMpPayments}
        />
      ) : null}

      <Modal
        visible={periodFilterOpen}
        transparent
        animationType="fade"
        presentationStyle={Platform.OS === 'ios' ? 'overFullScreen' : undefined}
        onRequestClose={() => {
          if (periodFieldPicker) setPeriodFieldPicker(null);
          else closePeriodFilter();
        }}
      >
        <View style={styles.menuOverlay}>
          <Pressable
            style={styles.menuBackdrop}
            onPress={() => {
              if (periodFieldPicker) setPeriodFieldPicker(null);
              else closePeriodFilter();
            }}
          />
          <View style={[styles.menuSheet, { backgroundColor: theme.surface }]}>
            {periodFieldPicker ? (
              <>
                <TouchableOpacity
                  style={styles.fieldPickerBack}
                  onPress={() => setPeriodFieldPicker(null)}
                  hitSlop={8}
                >
                  <Ionicons name="chevron-back" size={20} color={theme.text} />
                  <Text style={[styles.menuTitle, { color: theme.text, marginBottom: 0 }]}>
                    {periodFieldPicker.field === 'mes' ? 'Elegir mes' : 'Elegir año'}
                  </Text>
                </TouchableOpacity>
                <ScrollView style={styles.fieldPickerList} bounces={false}>
                  {(periodFieldPicker.field === 'mes'
                    ? MESES.map((label, idx) => ({ value: idx + 1, label }))
                    : yearOptions.map((y) => ({ value: y, label: String(y) }))
                  ).map((opt) => {
                    const current = getDraftPeriodValue(periodFieldPicker.key);
                    const active =
                      periodFieldPicker.field === 'mes'
                        ? Number(current.mes) === Number(opt.value)
                        : Number(current.anio) === Number(opt.value);
                    return (
                      <TouchableOpacity
                        key={String(opt.value)}
                        style={[styles.menuItem, active && { backgroundColor: `${colorMarca}14` }]}
                        onPress={() =>
                          pickPeriodField(periodFieldPicker.key, periodFieldPicker.field, opt.value)
                        }
                      >
                        <Ionicons
                          name={active ? 'checkmark-circle' : 'ellipse-outline'}
                          size={20}
                          color={active ? colorMarca : theme.textMuted}
                        />
                        <Text
                          style={[styles.menuItemText, { color: active ? colorMarca : theme.text }]}
                        >
                          {opt.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </>
            ) : (
              <>
                <Text style={[styles.menuTitle, { color: theme.text }]}>Filtrar por período</Text>
                {PERIOD_MODES.map((opt) => {
                  const active = draftPeriodMode === opt.value;
                  return (
                    <TouchableOpacity
                      key={opt.value}
                      style={[styles.menuItem, active && { backgroundColor: `${colorMarca}14` }]}
                      onPress={() => setDraftPeriodMode(opt.value)}
                    >
                      <Ionicons
                        name={active ? 'checkmark-circle' : 'ellipse-outline'}
                        size={20}
                        color={active ? colorMarca : theme.textMuted}
                      />
                      <Text style={[styles.menuItemText, { color: active ? colorMarca : theme.text }]}>
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}

                {draftPeriodMode === 'month' ? (
                  <View style={styles.periodPickers}>
                    {monthYearFields(null, 'month', draftMonth)}
                  </View>
                ) : null}

                {draftPeriodMode === 'range' ? (
                  <View style={styles.periodPickers}>
                    {monthYearFields('Desde', 'desde', draftDesde)}
                    {monthYearFields('Hasta', 'hasta', draftHasta)}
                  </View>
                ) : null}

                <TouchableOpacity
                  style={[styles.applyBtn, { backgroundColor: colorMarca }]}
                  onPress={applyPeriodFilter}
                >
                  <Text style={styles.applyBtnTxt}>Aplicar</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.menuCancel, { borderTopColor: theme.border }]}
                  onPress={closePeriodFilter}
                >
                  <Text style={{ color: theme.textMuted, fontWeight: '600' }}>Cancelar</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </Modal>

    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  list: { padding: 16, paddingBottom: 32 },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  statsRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, marginBottom: 8 },
  stat: { flex: 1, borderRadius: 5, padding: 12, alignItems: 'center' },
  statVal: { fontSize: 15, fontWeight: '800' },
  statLbl: { fontSize: 10, marginTop: 4 },
  payActions: { marginHorizontal: 16, marginBottom: 12, gap: 8 },
  payAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 5,
  },
  payAllTxt: { color: '#fff', fontWeight: '800', fontSize: 14 },
  payChooseBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 5,
    borderWidth: 1.5,
  },
  payChooseTxt: { fontWeight: '700', fontSize: 14 },
  sectionHdr: { fontSize: 16, fontWeight: '800', marginBottom: 8, marginTop: 4 },
  cuotasSectionHdr: { marginHorizontal: 16, marginTop: 4 },
  cardInner: { paddingHorizontal: 14, paddingTop: 14, paddingBottom: 14 },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  athleteLbl: { fontSize: 12, fontWeight: '700', marginBottom: 2 },
  cardTitle: { fontSize: 16, fontWeight: '700' },
  amount: { fontSize: 16, fontWeight: '800' },
  sub: { fontSize: 13, marginTop: 6 },
  rejectNote: { fontSize: 12, lineHeight: 17, marginTop: 8 },
  reviewNote: { fontSize: 12, lineHeight: 17, marginTop: 8 },
  cardFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, gap: 8 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 5 },
  badgeTxt: { fontSize: 12, fontWeight: '700' },
  footerActions: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  reciboBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 5,
    borderWidth: 1,
  },
  reciboBtnTxt: { fontWeight: '700', fontSize: 13 },
  payBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 5,
  },
  payBtnTxt: { color: '#fff', fontWeight: '700', fontSize: 14 },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 12,
    borderRadius: 5,
    borderWidth: 1,
  },
  infoTxt: { flex: 1, fontSize: 13, lineHeight: 20 },
  empty: { textAlign: 'center', marginTop: 40, fontSize: 15, paddingHorizontal: 24 },
  filterWrap: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 10,
  },
  filterRow: { paddingHorizontal: 16, gap: 8, alignItems: 'center' },
  filterPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    maxWidth: 140,
  },
  filterPillTxt: { fontSize: 13, fontWeight: '700' },
  periodFilterBar: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 4,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    maxWidth: '100%',
  },
  filterChipTxt: {
    fontSize: 13,
    fontWeight: '600',
    marginLeft: 6,
    flexShrink: 1,
  },
  menuOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  menuBackdrop: { flex: 1 },
  menuSheet: {
    borderTopLeftRadius: 12,
    borderTopRightRadius: 12,
    paddingTop: 16,
    paddingBottom: Platform.OS === 'ios' ? 28 : 16,
    paddingHorizontal: 16,
  },
  menuTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 4,
    borderRadius: 8,
  },
  menuItemText: { fontSize: 16, fontWeight: '600' },
  periodPickers: { marginTop: 8, gap: 12, paddingHorizontal: 4 },
  monthBlock: { gap: 6 },
  monthLabel: { fontSize: 12, fontWeight: '600' },
  monthYearRow: { flexDirection: 'row', gap: 8 },
  monthYearField: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 12,
    paddingHorizontal: 12,
  },
  yearField: { flex: 0.55 },
  monthYearFieldTxt: { fontSize: 15, fontWeight: '700', flexShrink: 1 },
  fieldPickerBack: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginBottom: 8,
    paddingHorizontal: 0,
  },
  fieldPickerList: { maxHeight: 360 },
  applyBtn: {
    marginTop: 16,
    borderRadius: 8,
    paddingVertical: 14,
    alignItems: 'center',
  },
  applyBtnTxt: { color: '#fff', fontWeight: '800', fontSize: 15 },
  menuCancel: {
    alignItems: 'center',
    paddingVertical: 14,
    marginTop: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
