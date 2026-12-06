import React, { useEffect, useState, useCallback, useContext, useMemo } from 'react';
import {
  View,
  Text,
  Modal,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  Platform,
  Pressable,
  ScrollView,
} from 'react-native';
import ClubSpinLoader from '../../../components/ClubSpinLoader';
import ButtonDotsLoader from '../../../components/ButtonDotsLoader';
import { Ionicons } from '@expo/vector-icons';
import { clubApi } from '../../../utils/api';
import { downloadPaymentReceipt, downloadBulkPaymentReceipt } from '../../../utils/paymentReceipt';
import { MN, EST_COLOR, fmtMoney, metodoPagoLabel, metodoPagoIcon, contrastOutlineBtn } from './finanzasConstants';
import DesignCard from '../../../components/DesignCard';
import CustomAlert from '../../../components/CustomAlert';
import SelectPaymentsModal from '../../../components/SelectPaymentsModal';
import { ThemeContext } from '../../../context/ThemeContext';
import { formatUserName } from '../../../utils/listSort';

const HISTORY_PAGE_SIZE = 30;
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

function canPayPayment(p) {
  return p?.estado === 'pendiente' || p?.estado === 'vencido';
}

export default function PaymentHistoryModal({
  visible,
  onClose,
  atleta,
  getHeaders,
  theme,
  primaryColor,
  onPay,
  onSelectPayments,
  onDeletePayment,
  canDelete = true,
  refreshKey = 0,
  onDismiss,
}) {
  const { isDarkMode } = useContext(ThemeContext);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [payments, setPayments] = useState([]);
  const [stats, setStats] = useState({});
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [downloadingId, setDownloadingId] = useState(null);
  const [bulkReciboBusy, setBulkReciboBusy] = useState(false);
  const [selectReciboOpen, setSelectReciboOpen] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [periodMode, setPeriodMode] = useState('all');
  const [periodMonth, setPeriodMonth] = useState(currentPeriod);
  const [periodDesde, setPeriodDesde] = useState(() =>
    shiftMonth(currentPeriod().mes, currentPeriod().anio, -2),
  );
  const [periodHasta, setPeriodHasta] = useState(currentPeriod);
  const [periodFilterOpen, setPeriodFilterOpen] = useState(false);
  const [draftPeriodMode, setDraftPeriodMode] = useState('all');
  const [draftMonth, setDraftMonth] = useState(currentPeriod);
  const [draftDesde, setDraftDesde] = useState(() =>
    shiftMonth(currentPeriod().mes, currentPeriod().anio, -2),
  );
  const [draftHasta, setDraftHasta] = useState(currentPeriod);
  const [periodFieldPicker, setPeriodFieldPicker] = useState(null);
  const [alertConfig, setAlertConfig] = useState({
    visible: false,
    title: '',
    message: '',
    showCancel: false,
    isDanger: false,
    confirmText: 'Aceptar',
    cancelText: 'Cancelar',
    onConfirm: () => {},
    onCancel: () => {},
  });

  const closeAlert = useCallback(() => {
    setAlertConfig((p) => ({ ...p, visible: false }));
  }, []);

  const showAlert = useCallback((title, message, options = {}) => {
    setAlertConfig({
      visible: true,
      title,
      message,
      showCancel: options.showCancel || false,
      isDanger: options.isDanger || false,
      confirmText: options.confirmText || 'Aceptar',
      cancelText: options.cancelText || 'Cancelar',
      onConfirm: options.onConfirm || (() => setAlertConfig((p) => ({ ...p, visible: false }))),
      onCancel: options.onCancel || (() => setAlertConfig((p) => ({ ...p, visible: false }))),
    });
  }, []);

  const periodParams = useMemo(() => {
    if (periodMode === 'month') {
      return { period: 'month', mes: periodMonth.mes, anio: periodMonth.anio };
    }
    if (periodMode === 'range') {
      return {
        period: 'range',
        desdeMes: periodDesde.mes,
        desdeAnio: periodDesde.anio,
        hastaMes: periodHasta.mes,
        hastaAnio: periodHasta.anio,
      };
    }
    return { period: 'all' };
  }, [periodMode, periodMonth, periodDesde, periodHasta]);

  const fetchPage = useCallback(
    async (pageNum, { append = false } = {}) => {
      if (!atleta?._id) return;
      if (append) setLoadingMore(true);
      else setLoading(true);
      try {
        const h = await getHeaders();
        const r = await clubApi.get(`/financial/payments/atleta/${atleta._id}`, {
          headers: h,
          params: { page: pageNum, limit: HISTORY_PAGE_SIZE, ...periodParams },
        });
        const rows = r.data.payments || [];
        setPayments((prev) => (append ? [...prev, ...rows] : rows));
        if (!append) setStats(r.data.stats || {});
        setPage(r.data.page || pageNum);
        setHasMore(r.data.hasMore ?? false);
      } catch {
        if (!append) {
          setPayments([]);
          setStats({});
        }
      } finally {
        if (append) setLoadingMore(false);
        else setLoading(false);
      }
    },
    [atleta?._id, getHeaders, periodParams],
  );

  useEffect(() => {
    if (!visible || !atleta?._id) return;
    fetchPage(1, { append: false });
  }, [visible, atleta?._id, refreshKey, fetchPage]);

  useEffect(() => {
    if (!visible) {
      closeAlert();
      setPeriodFilterOpen(false);
      setPeriodFieldPicker(null);
      setPeriodMode('all');
      setPeriodMonth(currentPeriod());
      setPeriodDesde(shiftMonth(currentPeriod().mes, currentPeriod().anio, -2));
      setPeriodHasta(currentPeriod());
    }
  }, [visible, closeAlert]);

  const loadMore = () => {
    if (loading || loadingMore || !hasMore) return;
    fetchPage(page + 1, { append: true });
  };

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
    for (const p of payments || []) {
      const y = Number(p?.anio);
      if (Number.isFinite(y) && y > 2000 && y < 2100) years.add(y);
    }
    years.add(draftMonth.anio);
    years.add(draftDesde.anio);
    years.add(draftHasta.anio);
    return [...years].sort((a, b) => b - a);
  }, [payments, draftMonth.anio, draftDesde.anio, draftHasta.anio]);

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
      return `${MN[periodMonth.mes - 1]} ${periodMonth.anio}`;
    }
    const a = `${MESES_CORTO[periodDesde.mes - 1]} ${periodDesde.anio}`;
    const b = `${MESES_CORTO[periodHasta.mes - 1]} ${periodHasta.anio}`;
    return `${a} – ${b}`;
  }, [periodMode, periodMonth, periodDesde, periodHasta]);

  const periodActive = periodMode !== 'all';

  const emptyPeriodLabel = useMemo(() => {
    if (periodMode === 'all') return 'Sin movimientos registrados.';
    if (periodMode === 'month') {
      return `No hay cuotas en ${MN[periodMonth.mes - 1]} ${periodMonth.anio}.`;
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
            { borderColor: theme.border, backgroundColor: theme.background },
          ]}
          onPress={() => setPeriodFieldPicker({ key, field: 'mes' })}
          accessibilityRole="button"
          accessibilityLabel={`Elegir mes${label ? ` (${label})` : ''}`}
        >
          <Text style={[styles.monthYearFieldTxt, { color: theme.text }]} numberOfLines={1}>
            {MN[value.mes - 1]}
          </Text>
          <Ionicons name="chevron-down" size={16} color={theme.textMuted} />
        </TouchableOpacity>
        <TouchableOpacity
          style={[
            styles.monthYearField,
            styles.yearField,
            { borderColor: theme.border, backgroundColor: theme.background },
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

  const downloadRecibo = async (payment) => {
    if (!payment?._id || downloadingId || bulkReciboBusy) return;
    setDownloadingId(payment._id);
    try {
      const h = await getHeaders();
      await downloadPaymentReceipt({ paymentId: payment._id, headers: h });
    } catch (e) {
      showAlert('Error', e?.response?.data?.message || e.message || 'No se pudo generar el comprobante.');
    } finally {
      setDownloadingId(null);
    }
  };

  const paidPayments = useMemo(
    () => (payments || []).filter((p) => p.estado === 'pagado'),
    [payments],
  );
  const payablePayments = useMemo(
    () => (payments || []).filter((p) => canPayPayment(p)),
    [payments],
  );

  const openMultiPay = () => {
    if (!payablePayments.length || !onSelectPayments) return;
    const nombre = atleta ? formatUserName(atleta) : '';
    const list = payablePayments;
    const athletes = atleta ? [atleta] : [];
    onClose();
    setTimeout(
      () => onSelectPayments(list, nombre, athletes),
      Platform.OS === 'ios' ? 380 : 80,
    );
  };

  const confirmBulkRecibo = async (selected) => {
    if (!selected?.length || bulkReciboBusy) return;
    setSelectReciboOpen(false);
    setBulkReciboBusy(true);
    try {
      const h = await getHeaders();
      await downloadBulkPaymentReceipt({
        paymentIds: selected.map((p) => p._id),
        headers: h,
      });
    } catch (e) {
      showAlert('Error', e?.response?.data?.message || e.message || 'No se pudo generar el comprobante.');
    } finally {
      setBulkReciboBusy(false);
    }
  };

  const removePaymentFromList = (payment) => {
    setPayments((prev) => prev.filter((p) => String(p._id) !== String(payment._id)));
    setStats((prev) => {
      const monto = Number(payment.montoFinal) || 0;
      if (payment.estado === 'pagado') {
        return { ...prev, totalPagado: Math.max(0, (Number(prev.totalPagado) || 0) - monto) };
      }
      if (payment.estado === 'pendiente' || payment.estado === 'vencido' || payment.estado === 'en_revision') {
        return { ...prev, totalPendiente: Math.max(0, (Number(prev.totalPendiente) || 0) - monto) };
      }
      return prev;
    });
  };

  const performDelete = async (payment) => {
    if (!payment?._id || deletingId || !onDeletePayment) return;
    setDeletingId(payment._id);
    try {
      await onDeletePayment(payment);
      removePaymentFromList(payment);
      showAlert('Listo', 'Cuota eliminada.');
    } catch (e) {
      showAlert('Error', e?.response?.data?.message || e?.message || 'No se pudo eliminar la cuota.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleDelete = (payment) => {
    if (!payment?._id || deletingId || !onDeletePayment) return;
    const periodo = `${MN[(payment.mes || 1) - 1] || payment.mes} ${payment.anio}`;
    const plan =
      payment.tipo === 'social'
        ? payment.cuotaSocial?.nombre || 'Cuota social'
        : payment.plan?.nombre || 'Cuota deportiva';
    const paidNote =
      payment.estado === 'pagado'
        ? '\n\nEsta cuota ya figura como pagada. Se borrará del historial igual.'
        : '';
    showAlert('Eliminar cuota', `¿Eliminar ${plan} de ${periodo} (${payment.estado})?${paidNote}`, {
      showCancel: true,
      isDanger: true,
      confirmText: 'Eliminar',
      onConfirm: () => {
        closeAlert();
        performDelete(payment);
      },
    });
  };

  const nombre = atleta ? formatUserName(atleta) : '';

  const renderPayment = ({ item: p }) => {
    const ec = EST_COLOR[p.estado] || '#999';
    const showPay = canPayPayment(p) && onPay;
    const showRecibo = p.estado === 'pagado';
    const showDelete = canDelete && onDeletePayment;
    const metodoLabel = metodoPagoLabel(p.metodoPago);
    const showMetodo = metodoLabel && (p.estado === 'pagado' || p.estado === 'en_revision');
    const busyRecibo = downloadingId === p._id;
    const busyDelete = deletingId === p._id;
    const planLabel =
      p.tipo === 'social'
        ? p.cuotaSocial?.nombre || 'Cuota social'
        : p.plan?.nombre || 'Cuota deportiva';

    return (
      <DesignCard
        theme={theme}
        isDarkMode={isDarkMode}
        accent={ec}
        contentStyle={styles.rowInner}
        style={{ marginBottom: 8 }}
      >
        <View style={styles.rowMain}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: theme.text, fontWeight: '700' }}>
              {MN[(p.mes || 1) - 1]} {p.anio}
            </Text>
            <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 2 }}>
              {planLabel}
              {p.categoria?.nombre ? ` · ${p.categoria.nombre}` : ''}
            </Text>
            {p.fechaPago ? (
              <Text style={{ color: theme.textMuted, fontSize: 11, marginTop: 4 }}>
                Pagado: {new Date(p.fechaPago).toLocaleDateString('es-AR')}
              </Text>
            ) : null}
            {(() => {
              if (p.estado !== 'pagado') return null;
              let audit = null;
              if (p.origenPago === 'mercado_pago') audit = 'Registrado: Mercado Pago';
              else if (p.origenPago === 'sistema') audit = 'Registrado: sistema';
              else if (p.registradoPor) {
                audit = `Registrado por ${[p.registradoPor.nombre, p.registradoPor.apellido].filter(Boolean).join(' ')}`;
              } else if (p.origenPago === 'admin') audit = 'Registrado por admin';
              return audit ? (
                <Text style={{ color: theme.textMuted, fontSize: 11, marginTop: 2 }}>{audit}</Text>
              ) : null;
            })()}
            {showMetodo ? (
              <View style={styles.metodoRow}>
                <Ionicons name={metodoPagoIcon(p.metodoPago)} size={12} color={theme.textMuted} />
                <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                  {p.estado === 'en_revision' ? `${metodoLabel} · en revisión` : metodoLabel}
                </Text>
              </View>
            ) : null}
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={{ color: theme.text, fontWeight: '700' }}>{fmtMoney(p.montoFinal)}</Text>
            <View style={[styles.badge, { backgroundColor: ec + '22' }]}>
              <Text style={{ color: ec, fontSize: 10, fontWeight: '700', textTransform: 'capitalize' }}>
                {p.estado}
              </Text>
            </View>
          </View>
        </View>
        {(showPay || showRecibo || showDelete) && (
          <View style={styles.actionsRow}>
            {showRecibo ? (
              <TouchableOpacity
                style={[styles.reciboBtn, contrastOutlineBtn(theme, isDarkMode)]}
                onPress={() => downloadRecibo(p)}
                disabled={busyRecibo || busyDelete}
                accessibilityRole="button"
                accessibilityLabel="Descargar comprobante"
              >
                {busyRecibo ? (
                  <ClubSpinLoader size={26} />
                ) : (
                  <>
                    <Ionicons name="download-outline" size={16} color={theme.text} />
                    <Text style={[styles.reciboBtnTxt, { color: theme.text }]}>Comprobante</Text>
                  </>
                )}
              </TouchableOpacity>
            ) : null}
            {showPay ? (
              <TouchableOpacity
                style={styles.payBtn}
                onPress={() => {
                  if (Platform.OS === 'ios') {
                    onClose();
                    setTimeout(() => onPay(p), 380);
                  } else {
                    onPay(p);
                  }
                }}
                activeOpacity={0.75}
                disabled={busyDelete}
                accessibilityRole="button"
                accessibilityLabel="Pagar cuota"
              >
                <Ionicons name="cash-outline" size={16} color="#fff" />
                <Text style={styles.payBtnTxt}>Pagar</Text>
              </TouchableOpacity>
            ) : null}
            {showDelete ? (
              <TouchableOpacity
                style={[styles.deleteBtn, { borderColor: '#ef4444', backgroundColor: '#ef4444' }]}
                onPress={() => handleDelete(p)}
                disabled={busyDelete}
                accessibilityRole="button"
                accessibilityLabel="Eliminar cuota"
              >
                {busyDelete ? (
                  <ButtonDotsLoader color={'#fff'} />
                ) : (
                  <>
                    <Ionicons name="trash-outline" size={16} color="#fff" />
                    <Text style={[styles.deleteBtnTxt, { color: '#fff' }]}>Eliminar</Text>
                  </>
                )}
              </TouchableOpacity>
            ) : null}
          </View>
        )}
      </DesignCard>
    );
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      presentationStyle={Platform.OS === 'ios' ? 'overFullScreen' : undefined}
      onRequestClose={onClose}
      onDismiss={onDismiss}
    >
      <View style={styles.overlay}>
        <View style={[styles.sheet, { backgroundColor: theme.surface }]}>
          <View style={styles.headerActions}>
            <Text style={[styles.title, { color: theme.text, flex: 1 }]}>Historial de pagos</Text>
            <TouchableOpacity onPress={onClose} hitSlop={8} accessibilityLabel="Cerrar">
              <Ionicons name="close" size={28} color={theme.icon} />
            </TouchableOpacity>
          </View>
          {nombre ? <Text style={[styles.sub, { color: theme.textMuted }]}>{nombre}</Text> : null}

          <View style={styles.periodFilterBar}>
            <TouchableOpacity
              style={[
                styles.filterChip,
                {
                  borderColor: periodActive ? primaryColor : theme.border,
                  backgroundColor: periodActive ? `${primaryColor}14` : theme.background,
                },
              ]}
              onPress={openPeriodFilter}
              accessibilityRole="button"
              accessibilityLabel="Filtrar por período"
            >
              <Ionicons
                name="funnel-outline"
                size={15}
                color={periodActive ? primaryColor : theme.text}
              />
              <Text
                style={[styles.filterChipTxt, { color: periodActive ? primaryColor : theme.text }]}
                numberOfLines={1}
              >
                {periodChipLabel}
              </Text>
            </TouchableOpacity>
          </View>

          {(payablePayments.length > 1 && onSelectPayments) || paidPayments.length > 1 ? (
            <View style={styles.bulkActions}>
              {payablePayments.length > 1 && onSelectPayments ? (
                <TouchableOpacity
                  style={[styles.bulkBtn, { borderColor: '#10b981', backgroundColor: '#10b98114' }]}
                  onPress={openMultiPay}
                  accessibilityRole="button"
                  accessibilityLabel="Pagar varias cuotas"
                >
                  <Ionicons name="cash-outline" size={16} color="#10b981" />
                  <Text style={[styles.bulkBtnTxt, { color: '#10b981' }]} numberOfLines={1}>
                    Pagar varias ({payablePayments.length})
                  </Text>
                </TouchableOpacity>
              ) : null}
              {paidPayments.length > 1 ? (
                <TouchableOpacity
                  style={[
                    styles.bulkBtn,
                    contrastOutlineBtn(theme, isDarkMode),
                    { opacity: bulkReciboBusy ? 0.6 : 1 },
                  ]}
                  onPress={() => setSelectReciboOpen(true)}
                  disabled={bulkReciboBusy}
                  accessibilityRole="button"
                  accessibilityLabel="Comprobantes de varias cuotas"
                >
                  {bulkReciboBusy ? (
                    <ClubSpinLoader size={22} />
                  ) : (
                    <>
                      <Ionicons name="document-text-outline" size={16} color={theme.text} />
                      <Text style={[styles.bulkBtnTxt, { color: theme.text }]} numberOfLines={1}>
                        Comprobantes
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}

          {loading && payments.length === 0 ? (
            <ClubSpinLoader size={40} style={{ marginVertical: 24 }} />
          ) : (
            <>
              <View style={styles.statsRow}>
                <DesignCard
                  theme={theme}
                  isDarkMode={isDarkMode}
                  accent="#10b981"
                  style={styles.statCard}
                  contentStyle={styles.statInner}
                >
                  <Text style={{ color: '#10b981', fontWeight: '800' }}>{fmtMoney(stats.totalPagado)}</Text>
                  <Text style={{ color: theme.textMuted, fontSize: 11 }}>Pagado</Text>
                </DesignCard>
                <DesignCard
                  theme={theme}
                  isDarkMode={isDarkMode}
                  accent="#f59e0b"
                  style={styles.statCard}
                  contentStyle={styles.statInner}
                >
                  <Text style={{ color: '#f59e0b', fontWeight: '800' }}>{fmtMoney(stats.totalPendiente)}</Text>
                  <Text style={{ color: theme.textMuted, fontSize: 11 }}>Pendiente</Text>
                </DesignCard>
              </View>

              <FlatList
                style={styles.list}
                data={payments}
                keyExtractor={(p) => String(p._id)}
                renderItem={renderPayment}
                onEndReached={loadMore}
                onEndReachedThreshold={0.35}
                ListEmptyComponent={
                  <Text style={[styles.empty, { color: theme.textMuted }]}>{emptyPeriodLabel}</Text>
                }
                ListFooterComponent={
                  loadingMore ? <ClubSpinLoader size={40} style={{ marginVertical: 16 }} /> : null
                }
              />
            </>
          )}
        </View>
        <SelectPaymentsModal
          visible={selectReciboOpen}
          onClose={() => setSelectReciboOpen(false)}
          title="Comprobantes"
          subtitle="Elegí las cuotas pagadas para un solo PDF"
          payments={paidPayments}
          allowedEstados={['pagado']}
          confirmLabel="Generar PDF"
          emptyText="No hay cuotas pagadas."
          summaryLabel="total"
          theme={theme}
          primaryColor={primaryColor}
          onConfirm={confirmBulkRecibo}
        />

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
                      ? MN.map((label, idx) => ({ value: idx + 1, label }))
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
                          style={[
                            styles.menuItem,
                            active && { backgroundColor: `${primaryColor}14` },
                          ]}
                          onPress={() =>
                            pickPeriodField(
                              periodFieldPicker.key,
                              periodFieldPicker.field,
                              opt.value,
                            )
                          }
                        >
                          <Ionicons
                            name={active ? 'checkmark-circle' : 'ellipse-outline'}
                            size={20}
                            color={active ? primaryColor : theme.textMuted}
                          />
                          <Text
                            style={[
                              styles.menuItemText,
                              { color: active ? primaryColor : theme.text },
                            ]}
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
                        style={[
                          styles.menuItem,
                          active && { backgroundColor: `${primaryColor}14` },
                        ]}
                        onPress={() => setDraftPeriodMode(opt.value)}
                      >
                        <Ionicons
                          name={active ? 'checkmark-circle' : 'ellipse-outline'}
                          size={20}
                          color={active ? primaryColor : theme.textMuted}
                        />
                        <Text
                          style={[
                            styles.menuItemText,
                            { color: active ? primaryColor : theme.text },
                          ]}
                        >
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
                    style={[styles.applyBtn, { backgroundColor: primaryColor }]}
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

        <CustomAlert
          embedded
          visible={alertConfig.visible}
          title={alertConfig.title}
          message={alertConfig.message}
          showCancel={alertConfig.showCancel}
          isDanger={alertConfig.isDanger}
          confirmText={alertConfig.confirmText}
          cancelText={alertConfig.cancelText}
          onConfirm={alertConfig.onConfirm}
          onCancel={alertConfig.onCancel || closeAlert}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
    position: 'relative',
  },
  sheet: {
    height: '85%',
    borderTopLeftRadius: 5,
    borderTopRightRadius: 5,
    padding: 20,
    paddingBottom: 16,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 4,
  },
  title: { fontSize: 18, fontWeight: '800' },
  sub: { fontSize: 14, marginTop: 4, marginBottom: 4 },
  periodFilterBar: {
    marginBottom: 10,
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
  bulkActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  bulkBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  bulkBtnTxt: { fontSize: 12, fontWeight: '700' },
  statsRow: { flexDirection: 'row', gap: 10, marginBottom: 12 },
  statCard: { flex: 1, marginBottom: 0 },
  statInner: { alignItems: 'center', paddingHorizontal: 12, paddingTop: 12, paddingBottom: 12 },
  list: { flex: 1 },
  rowInner: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 12 },
  rowMain: { flexDirection: 'row', alignItems: 'center' },
  metodoRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 5, marginTop: 4 },
  actionsRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  reciboBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 5,
    borderWidth: 1,
    backgroundColor: 'transparent',
  },
  reciboBtnTxt: { fontWeight: '700', fontSize: 13 },
  payBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 5,
    backgroundColor: '#10b981',
  },
  payBtnTxt: { color: '#fff', fontWeight: '700', fontSize: 13 },
  deleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 5,
    borderWidth: 1,
    backgroundColor: 'transparent',
  },
  deleteBtnTxt: { color: '#ef4444', fontWeight: '700', fontSize: 13 },
  empty: { textAlign: 'center', marginTop: 24, fontSize: 14 },
});
