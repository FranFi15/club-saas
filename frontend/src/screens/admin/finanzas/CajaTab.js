import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  Pressable,
} from 'react-native';
import ClubSpinLoader from '../../../components/ClubSpinLoader';
import { Ionicons } from '@expo/vector-icons';
import { clubApi } from '../../../utils/api';
import { readScreenCache, useCachedFocusLoad } from '../../../hooks/useCachedFocusLoad';
import DesignCard from '../../../components/DesignCard';
import FormSheet from '../../../components/FormSheet';
import CalendarDateField from '../../../components/CalendarDateField';
import { isoCalendarDateToDisplay, displayDateToIsoCalendar } from '../../../utils/dateDisplay';
import { todayYmd, calendarPartsToYmd } from '../../../utils/timeSlots';
import { MN, fmtMoney, metodoPagoLabel, metodoPagoIcon } from './finanzasConstants';
import { finanzasStyles as s } from './finanzasStyles';

const EMPTY = {
  ingresos: {
    cuotas: {
      facturado: 0,
      cobrado: 0,
      pendiente: 0,
      porTipo: {
        entrenamiento: { facturado: 0, cobrado: 0, pendiente: 0 },
        social: { facturado: 0, cobrado: 0, pendiente: 0 },
      },
      porCategoria: [],
    },
    sponsors: { esperado: 0, cobrado: 0 },
    alquileres: { facturado: 0, cobrado: 0 },
    eventos: { cobrado: 0, ordenes: 0 },
    porMetodo: [],
    porVendedor: [],
    totalCobrado: 0,
    totalFacturado: 0,
  },
  egresos: {
    nomina: { total: 0 },
    gastos: { total: 0, pagado: 0, pendiente: 0 },
    total: 0,
  },
  resultado: 0,
};

function normalizeCaja(res) {
  return {
    ingresos: {
      ...EMPTY.ingresos,
      ...(res?.ingresos || {}),
      cuotas: {
        ...EMPTY.ingresos.cuotas,
        ...(res?.ingresos?.cuotas || {}),
        porTipo: {
          ...EMPTY.ingresos.cuotas.porTipo,
          ...(res?.ingresos?.cuotas?.porTipo || {}),
          entrenamiento: {
            ...EMPTY.ingresos.cuotas.porTipo.entrenamiento,
            ...(res?.ingresos?.cuotas?.porTipo?.entrenamiento || {}),
          },
          social: {
            ...EMPTY.ingresos.cuotas.porTipo.social,
            ...(res?.ingresos?.cuotas?.porTipo?.social || {}),
          },
        },
        porCategoria: Array.isArray(res?.ingresos?.cuotas?.porCategoria)
          ? res.ingresos.cuotas.porCategoria
          : [],
      },
      sponsors: { ...EMPTY.ingresos.sponsors, ...(res?.ingresos?.sponsors || {}) },
      alquileres: { ...EMPTY.ingresos.alquileres, ...(res?.ingresos?.alquileres || {}) },
      eventos: { ...EMPTY.ingresos.eventos, ...(res?.ingresos?.eventos || {}) },
      porMetodo: Array.isArray(res?.ingresos?.porMetodo) ? res.ingresos.porMetodo : [],
      porVendedor: Array.isArray(res?.ingresos?.porVendedor) ? res.ingresos.porVendedor : [],
    },
    egresos: {
      nomina: { ...EMPTY.egresos.nomina, ...(res?.egresos?.nomina || {}) },
      gastos: { ...EMPTY.egresos.gastos, ...(res?.egresos?.gastos || {}) },
      total: res?.egresos?.total ?? 0,
    },
    resultado: res?.resultado ?? 0,
  };
}

const EMPTY_DIA = {
  fecha: '',
  movimientos: [],
  ingresos: { total: 0, porOrigen: [], porMetodo: [] },
  egresos: { total: 0, porOrigen: [] },
  resultado: 0,
  cantidad: 0,
};

const ORIGEN_META = {
  cuota: { label: 'Cuota', icon: 'card-outline' },
  sponsor: { label: 'Sponsor', icon: 'ribbon-outline' },
  alquiler: { label: 'Alquiler', icon: 'calendar-outline' },
  evento: { label: 'Evento', icon: 'ticket-outline' },
  nomina: { label: 'Nómina', icon: 'wallet-outline' },
  gasto: { label: 'Gasto', icon: 'receipt-outline' },
};

function normalizeCajaDia(res) {
  return {
    fecha: res?.fecha || '',
    movimientos: Array.isArray(res?.movimientos) ? res.movimientos : [],
    ingresos: {
      total: res?.ingresos?.total ?? 0,
      porOrigen: Array.isArray(res?.ingresos?.porOrigen) ? res.ingresos.porOrigen : [],
      porMetodo: Array.isArray(res?.ingresos?.porMetodo) ? res.ingresos.porMetodo : [],
    },
    egresos: {
      total: res?.egresos?.total ?? 0,
      porOrigen: Array.isArray(res?.egresos?.porOrigen) ? res.egresos.porOrigen : [],
    },
    resultado: res?.resultado ?? 0,
    cantidad: res?.cantidad ?? (Array.isArray(res?.movimientos) ? res.movimientos.length : 0),
  };
}

function shiftYmd(ymd, delta) {
  const [y, m, d] = String(ymd || '').split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + delta);
  return calendarPartsToYmd(dt.getFullYear(), dt.getMonth(), dt.getDate());
}

function formatDayLabel(ymd) {
  const [y, m, d] = String(ymd || '').split('-').map(Number);
  if (!y || !m || !d) return '';
  const dt = new Date(y, m - 1, d);
  const label = dt.toLocaleDateString('es-AR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function Row({ label, theme, primary, secondary, icon, colorMarca, last }) {
  return (
    <View
      style={[
        styles.row,
        { borderBottomColor: theme.border },
        last ? { borderBottomWidth: 0 } : null,
      ]}
    >
      <View style={styles.rowLeft}>
        <View style={[styles.rowIcon, { backgroundColor: `${colorMarca}18` }]}>
          <Ionicons name={icon} size={18} color={colorMarca} />
        </View>
        <Text style={[styles.rowLabel, { color: theme.text }]}>{label}</Text>
      </View>
      <View style={styles.rowRight}>
        <Text style={[styles.rowPrimary, { color: theme.text }]}>{primary}</Text>
        {secondary ? (
          <Text style={[styles.rowSecondary, { color: theme.textMuted }]}>{secondary}</Text>
        ) : null}
      </View>
    </View>
  );
}

export default function CajaTab({
  clubData,
  theme,
  isDarkMode,
  primaryColor,
  getHeaders,
  showAlert,
  mes,
  anio,
}) {
  const cc = primaryColor || '#3b82f6';
  const cacheKey =
    clubData?.urlIdentifier && mes && anio
      ? `finanzas-caja:${clubData.urlIdentifier}:${mes}:${anio}`
      : '';

  const [data, setData] = useState(() => normalizeCaja(readScreenCache(cacheKey)));
  const [cuotasView, setCuotasView] = useState('tipo'); // 'tipo' | 'categoria'
  const [mediosOpen, setMediosOpen] = useState(false);
  const [vendedoresOpen, setVendedoresOpen] = useState(false);
  const [vista, setVista] = useState('mes'); // 'mes' | 'dia'
  const [fechaDia, setFechaDia] = useState(() => todayYmd());
  const [mediosDiaOpen, setMediosDiaOpen] = useState(false);

  const diaCacheKey =
    clubData?.urlIdentifier && fechaDia
      ? `finanzas-caja-dia:${clubData.urlIdentifier}:${fechaDia}`
      : '';
  const [diaData, setDiaData] = useState(() => normalizeCajaDia(readScreenCache(diaCacheKey)));

  const fetchData = useCallback(async () => {
    const h = await getHeaders();
    const { data: res } = await clubApi.get('/financial/caja', {
      headers: h,
      params: { mes, anio },
    });
    return normalizeCaja(res);
  }, [getHeaders, mes, anio]);

  const { loading, refreshing, onRefresh } = useCachedFocusLoad({
    cacheKey,
    enabled: !!cacheKey,
    fetchData,
    onFetched: setData,
    onFetchError: (e) =>
      showAlert?.(
        'Caja',
        e.response?.data?.message || e.message || 'No se pudo cargar la caja.'
      ),
  });

  const fetchDia = useCallback(async () => {
    const h = await getHeaders();
    const { data: res } = await clubApi.get('/financial/caja/dia', {
      headers: h,
      params: { fecha: fechaDia },
    });
    return normalizeCajaDia(res);
  }, [getHeaders, fechaDia]);

  const {
    loading: loadingDia,
    refreshing: refreshingDia,
    onRefresh: onRefreshDia,
  } = useCachedFocusLoad({
    cacheKey: diaCacheKey,
    enabled: vista === 'dia' && !!diaCacheKey,
    fetchData: fetchDia,
    onFetched: setDiaData,
    onFetchError: (e) =>
      showAlert?.(
        'Caja del día',
        e.response?.data?.message || e.message || 'No se pudieron cargar los movimientos del día.'
      ),
  });

  const hoy = todayYmd();
  const canGoNext = fechaDia < hoy;

  const goPrevDay = () => setFechaDia((prev) => shiftYmd(prev, -1));
  const goNextDay = () => {
    setFechaDia((prev) => {
      const next = shiftYmd(prev, 1);
      return next > todayYmd() ? prev : next;
    });
  };

  const { ingresos, egresos, resultado } = data;
  const resultadoPositive = (resultado || 0) >= 0;
  const periodLabel = `${MN[(mes || 1) - 1]} ${anio}`;
  const metodosVisibles = (ingresos.porMetodo || []).filter(
    (row) => row.metodo !== 'otro' || (Number(row.total) || 0) > 0
  );
  const vendedores = ingresos.porVendedor || [];

  if (vista === 'mes' && loading && !readScreenCache(cacheKey)) {
    return <ClubSpinLoader size={56} style={{ marginTop: 48 }} />;
  }

  const diaMatches = diaData.fecha === fechaDia;
  const diaView = diaMatches ? diaData : EMPTY_DIA;
  const diaIngresos = diaView.ingresos || EMPTY_DIA.ingresos;
  const diaEgresos = diaView.egresos || EMPTY_DIA.egresos;
  const diaResultado = diaView.resultado ?? 0;
  const diaResultadoPositive = diaResultado >= 0;
  const diaMetodos = (diaIngresos.porMetodo || []).filter(
    (row) => row.metodo !== 'otro' || (Number(row.total) || 0) > 0
  );
  const movimientosDia = diaView.movimientos || [];
  const showDiaLoader = vista === 'dia' && !diaMatches && loadingDia;

  return (
    <>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 40 }}
        refreshControl={
          <RefreshControl
            refreshing={vista === 'dia' ? refreshingDia : refreshing}
            onRefresh={vista === 'dia' ? onRefreshDia : onRefresh}
            tintColor={cc}
          />
        }
      >
        <View style={styles.topRow}>
          <View style={{ flex: 1, paddingRight: 10 }}>
            <Text style={[s.sectionTitle, { color: theme.text, marginBottom: 0 }]}>Caja</Text>
          </View>
          {vista === 'mes' ? (
            <TouchableOpacity
              onPress={() => setVendedoresOpen(true)}
              style={[styles.topBtn, { borderColor: theme.border, backgroundColor: `${cc}14` }]}
              accessibilityRole="button"
              accessibilityLabel="Ver vendedores"
            >
              <Ionicons name="people-outline" size={18} color={cc} />
              <Text style={[styles.topBtnText, { color: theme.text }]}>Vendedores</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={[styles.vistaToggle, { borderColor: theme.border, backgroundColor: theme.surface }]}>
          <TouchableOpacity
            onPress={() => setVista('mes')}
            style={[styles.vistaBtn, vista === 'mes' ? { backgroundColor: `${cc}22` } : null]}
            accessibilityRole="button"
            accessibilityState={{ selected: vista === 'mes' }}
          >
            <Text style={{ color: theme.text, fontSize: 13, fontWeight: '700' }}>Mes</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setVista('dia')}
            style={[styles.vistaBtn, vista === 'dia' ? { backgroundColor: `${cc}22` } : null]}
            accessibilityRole="button"
            accessibilityState={{ selected: vista === 'dia' }}
          >
            <Text style={{ color: theme.text, fontSize: 13, fontWeight: '700' }}>Caja del día</Text>
          </TouchableOpacity>
        </View>

        {vista === 'dia' ? (
          <>
            <View style={styles.dayNav}>
              <TouchableOpacity
                onPress={goPrevDay}
                style={[styles.dayNavBtn, { borderColor: theme.border }]}
                accessibilityRole="button"
                accessibilityLabel="Día anterior"
              >
                <Ionicons name="chevron-back" size={20} color={theme.text} />
              </TouchableOpacity>
              <View style={{ flex: 1 }}>
                <CalendarDateField
                  theme={theme}
                  colorMarca={cc}
                  value={isoCalendarDateToDisplay(fechaDia)}
                  maxYmd={hoy}
                  onChange={(display) => {
                    const ymd = displayDateToIsoCalendar(display);
                    if (!ymd) return;
                    setFechaDia(ymd > todayYmd() ? todayYmd() : ymd);
                  }}
                  style={{ marginBottom: 0 }}
                />
              </View>
              <TouchableOpacity
                onPress={goNextDay}
                disabled={!canGoNext}
                style={[
                  styles.dayNavBtn,
                  { borderColor: theme.border, opacity: canGoNext ? 1 : 0.35 },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Día siguiente"
              >
                <Ionicons name="chevron-forward" size={20} color={theme.text} />
              </TouchableOpacity>
            </View>
            <View style={styles.dayMetaRow}>
              <Text style={[styles.dayLabel, { color: theme.textMuted }]} numberOfLines={2}>
                {formatDayLabel(fechaDia)}
              </Text>
              {fechaDia !== hoy ? (
                <TouchableOpacity onPress={() => setFechaDia(todayYmd())} hitSlop={8}>
                  <Text style={{ color: cc, fontWeight: '700', fontSize: 13 }}>Hoy</Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {showDiaLoader ? (
              <ClubSpinLoader size={48} style={{ marginTop: 28 }} />
            ) : (
              <>
                <View style={styles.summaryRow}>
                  <Pressable style={{ flex: 1 }} onPress={() => setMediosDiaOpen(true)}>
                    <DesignCard style={styles.summaryCard} theme={theme} isDarkMode={isDarkMode} accent={cc}>
                      <View style={styles.summaryInner}>
                        <View style={styles.summaryTitleRow}>
                          <Text style={[styles.summaryLabel, { color: theme.textMuted }]}>Ingresos</Text>
                          <Ionicons name="chevron-forward" size={14} color={theme.textMuted} />
                        </View>
                        <Text style={[styles.summaryValue, { color: '#10b981' }]}>
                          {fmtMoney(diaIngresos.total)}
                        </Text>
                        <Text style={[styles.summaryHint, { color: theme.textMuted }]}>
                          Tocá para ver medios
                        </Text>
                      </View>
                    </DesignCard>
                  </Pressable>
                  <DesignCard style={styles.summaryCard} theme={theme} isDarkMode={isDarkMode} accent={cc}>
                    <View style={styles.summaryInner}>
                      <Text style={[styles.summaryLabel, { color: theme.textMuted }]}>Egresos</Text>
                      <Text style={[styles.summaryValue, { color: '#ef4444' }]}>
                        {fmtMoney(diaEgresos.total)}
                      </Text>
                      <Text style={[styles.summaryHint, { color: theme.textMuted }]}>del día</Text>
                    </View>
                  </DesignCard>
                </View>

                <DesignCard style={{ marginBottom: 14 }} theme={theme} isDarkMode={isDarkMode} accent={cc}>
                  <View style={styles.resultadoInner}>
                    <Text style={[styles.summaryLabel, { color: theme.textMuted }]}>Resultado</Text>
                    <Text
                      style={[
                        styles.resultadoValue,
                        { color: diaResultadoPositive ? '#10b981' : '#ef4444' },
                      ]}
                    >
                      {fmtMoney(diaResultado)}
                    </Text>
                    <Text style={[styles.summaryHint, { color: theme.textMuted }]}>
                      {diaData.cantidad || 0} movimiento{(diaData.cantidad || 0) === 1 ? '' : 's'}
                    </Text>
                  </View>
                </DesignCard>

                <Text style={[styles.sectionHead, { color: theme.text }]}>Movimientos</Text>
                <DesignCard theme={theme} isDarkMode={isDarkMode} accent={cc}>
                  <View style={styles.sectionBody}>
                    {movimientosDia.length === 0 ? (
                      <Text style={{ color: theme.textMuted, paddingVertical: 16, paddingHorizontal: 10, fontSize: 14, lineHeight: 20 }}>
                        No hay cobros ni pagos registrados en este día.
                      </Text>
                    ) : (
                      movimientosDia.map((mov, idx) => {
                        const meta = ORIGEN_META[mov.origen] || { label: mov.concepto || 'Movimiento', icon: 'swap-horizontal-outline' };
                        const ingreso = mov.flujo === 'ingreso';
                        const metodo = metodoPagoLabel(mov.metodo);
                        return (
                          <View
                            key={mov.id || `${mov.origen}-${idx}`}
                            style={[
                              styles.movRow,
                              { borderBottomColor: theme.border },
                              idx === movimientosDia.length - 1 ? { borderBottomWidth: 0 } : null,
                            ]}
                          >
                            <View style={[styles.rowIcon, { backgroundColor: `${ingreso ? '#10b981' : '#ef4444'}18` }]}>
                              <Ionicons
                                name={meta.icon}
                                size={18}
                                color={ingreso ? '#10b981' : '#ef4444'}
                              />
                            </View>
                            <View style={{ flex: 1, paddingRight: 8 }}>
                              <Text style={[styles.movTitle, { color: theme.text }]} numberOfLines={1}>
                                {mov.concepto || meta.label}
                              </Text>
                              <Text style={[styles.movDetail, { color: theme.textMuted }]} numberOfLines={2}>
                                {[mov.hora, mov.detalle, metodo].filter(Boolean).join(' · ')}
                              </Text>
                              {mov.registradoPor ? (
                                <Text style={[styles.movDetail, { color: theme.textMuted }]} numberOfLines={1}>
                                  Registró {mov.registradoPor}
                                </Text>
                              ) : null}
                            </View>
                            <Text style={[styles.movAmount, { color: ingreso ? '#10b981' : '#ef4444' }]}>
                              {ingreso ? '+' : '−'}{fmtMoney(mov.monto)}
                            </Text>
                          </View>
                        );
                      })
                    )}
                  </View>
                </DesignCard>
              </>
            )}
          </>
        ) : (
          <>
        <View style={styles.summaryRow}>
          <Pressable style={{ flex: 1 }} onPress={() => setMediosOpen(true)}>
            <DesignCard style={styles.summaryCard} theme={theme} isDarkMode={isDarkMode} accent={cc}>
              <View style={styles.summaryInner}>
                <View style={styles.summaryTitleRow}>
                  <Text style={[styles.summaryLabel, { color: theme.textMuted }]}>Ingresos</Text>
                  <Ionicons name="chevron-forward" size={14} color={theme.textMuted} />
                </View>
                <Text style={[styles.summaryValue, { color: '#10b981' }]}>
                  {fmtMoney(ingresos.totalCobrado)}
                </Text>
                <Text style={[styles.summaryHint, { color: theme.textMuted }]}>
                  Tocá para ver medios
                </Text>
              </View>
            </DesignCard>
          </Pressable>
          <DesignCard style={styles.summaryCard} theme={theme} isDarkMode={isDarkMode} accent={cc}>
            <View style={styles.summaryInner}>
              <Text style={[styles.summaryLabel, { color: theme.textMuted }]}>Egresos</Text>
              <Text style={[styles.summaryValue, { color: '#ef4444' }]}>
                {fmtMoney(egresos.total)}
              </Text>
              <Text style={[styles.summaryHint, { color: theme.textMuted }]}>del período</Text>
            </View>
          </DesignCard>
        </View>

        <DesignCard style={{ marginBottom: 14 }} theme={theme} isDarkMode={isDarkMode} accent={cc}>
          <View style={styles.resultadoInner}>
            <Text style={[styles.summaryLabel, { color: theme.textMuted }]}>Resultado</Text>
            <Text
              style={[
                styles.resultadoValue,
                { color: resultadoPositive ? '#10b981' : '#ef4444' },
              ]}
            >
              {fmtMoney(resultado)}
            </Text>
            <Text style={[styles.summaryHint, { color: theme.textMuted }]}>
              Ingresos cobrados − egresos
            </Text>
          </View>
        </DesignCard>

        <Text style={[styles.sectionHead, { color: theme.text }]}>Ingresos</Text>
        <DesignCard style={{ marginBottom: 16 }} theme={theme} isDarkMode={isDarkMode} accent={cc}>
          <View style={styles.sectionBody}>
            <Row
              label="Cuotas (total)"
              icon="card-outline"
              colorMarca={cc}
              theme={theme}
              primary={fmtMoney(ingresos.cuotas?.cobrado)}
              secondary={`Facturado ${fmtMoney(ingresos.cuotas?.facturado)} · Pend. ${fmtMoney(ingresos.cuotas?.pendiente)}`}
            />
            <View style={styles.cuotasToggleRow}>
              <TouchableOpacity
                onPress={() => setCuotasView('tipo')}
                style={[
                  styles.cuotasToggle,
                  { borderColor: theme.border },
                  cuotasView === 'tipo' ? { backgroundColor: `${cc}22` } : null,
                ]}
              >
                <Text style={{ color: theme.text, fontSize: 12, fontWeight: '600' }}>Por tipo</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setCuotasView('categoria')}
                style={[
                  styles.cuotasToggle,
                  { borderColor: theme.border },
                  cuotasView === 'categoria' ? { backgroundColor: `${cc}22` } : null,
                ]}
              >
                <Text style={{ color: theme.text, fontSize: 12, fontWeight: '600' }}>Por categoría</Text>
              </TouchableOpacity>
            </View>
            {cuotasView === 'tipo' ? (
              <>
                <Row
                  label="Cuota deportiva"
                  icon="fitness-outline"
                  colorMarca={cc}
                  theme={theme}
                  primary={fmtMoney(ingresos.cuotas?.porTipo?.entrenamiento?.cobrado)}
                  secondary={`Fact. ${fmtMoney(ingresos.cuotas?.porTipo?.entrenamiento?.facturado)} · Pend. ${fmtMoney(ingresos.cuotas?.porTipo?.entrenamiento?.pendiente)}`}
                />
                <Row
                  label="Cuota social"
                  icon="people-outline"
                  colorMarca={cc}
                  theme={theme}
                  primary={fmtMoney(ingresos.cuotas?.porTipo?.social?.cobrado)}
                  secondary={`Fact. ${fmtMoney(ingresos.cuotas?.porTipo?.social?.facturado)} · Pend. ${fmtMoney(ingresos.cuotas?.porTipo?.social?.pendiente)}`}
                />
              </>
            ) : (ingresos.cuotas?.porCategoria || []).length === 0 ? (
              <Text style={{ color: theme.textMuted, paddingVertical: 10, fontSize: 13 }}>
                Sin desglose por categoría en este período.
              </Text>
            ) : (
              (ingresos.cuotas?.porCategoria || []).map((row) => (
                <Row
                  key={row.categoriaId || row.categoriaNombre}
                  label={row.categoriaNombre || 'Sin categoría'}
                  icon="pricetag-outline"
                  colorMarca={cc}
                  theme={theme}
                  primary={fmtMoney(row.cobrado)}
                  secondary={`Fact. ${fmtMoney(row.facturado)} · Pend. ${fmtMoney(row.pendiente)}`}
                />
              ))
            )}
            <Row
              label="Sponsors"
              icon="ribbon-outline"
              colorMarca={cc}
              theme={theme}
              primary={fmtMoney(ingresos.sponsors?.cobrado)}
              secondary={`Esperado ${fmtMoney(ingresos.sponsors?.esperado)}`}
            />
            <Row
              label="Alquileres"
              icon="calendar-outline"
              colorMarca={cc}
              theme={theme}
              primary={fmtMoney(ingresos.alquileres?.cobrado)}
              secondary={`Facturado ${fmtMoney(ingresos.alquileres?.facturado)}`}
            />
            <Row
              label="Eventos"
              icon="ticket-outline"
              colorMarca={cc}
              theme={theme}
              primary={fmtMoney(ingresos.eventos?.cobrado)}
              secondary={`${ingresos.eventos?.ordenes || 0} órdenes`}
            />
            <View style={[styles.totalRow, { borderTopColor: theme.border }]}>
              <Text style={[styles.totalLabel, { color: theme.textMuted }]}>Total cobrado</Text>
              <Text style={[styles.totalValue, { color: theme.text }]}>
                {fmtMoney(ingresos.totalCobrado)}
              </Text>
            </View>
          </View>
        </DesignCard>

        <Text style={[styles.sectionHead, { color: theme.text }]}>Egresos</Text>
        <DesignCard theme={theme} isDarkMode={isDarkMode} accent={cc}>
          <View style={styles.sectionBody}>
            <Row
              label="Nómina"
              icon="wallet-outline"
              colorMarca={cc}
              theme={theme}
              primary={fmtMoney(egresos.nomina?.total)}
            />
            <Row
              label="Gastos"
              icon="receipt-outline"
              colorMarca={cc}
              theme={theme}
              primary={fmtMoney(egresos.gastos?.total)}
              secondary={`Pagado ${fmtMoney(egresos.gastos?.pagado)} · Pend. ${fmtMoney(egresos.gastos?.pendiente)}`}
            />
            <View style={[styles.totalRow, { borderTopColor: theme.border }]}>
              <Text style={[styles.totalLabel, { color: theme.textMuted }]}>Total egresos</Text>
              <Text style={[styles.totalValue, { color: theme.text }]}>
                {fmtMoney(egresos.total)}
              </Text>
            </View>
          </View>
        </DesignCard>
          </>
        )}
      </ScrollView>

      <FormSheet
        visible={mediosOpen}
        onClose={() => setMediosOpen(false)}
        title="Por medio de pago"
        subtitle={`Ingresos cobrados · ${periodLabel}`}
        theme={theme}
        isDarkMode={isDarkMode}
      >
        <View style={styles.sheetBody}>
          {metodosVisibles.map((row, idx) => (
            <Row
              key={row.metodo}
              label={metodoPagoLabel(row.metodo) || row.metodo}
              icon={metodoPagoIcon(row.metodo)}
              colorMarca={cc}
              theme={theme}
              primary={fmtMoney(row.total)}
              secondary={[
                row.cuotas ? `Cuotas ${fmtMoney(row.cuotas)}` : null,
                row.eventos ? `Tickets ${fmtMoney(row.eventos)}` : null,
                row.alquileres ? `Alquileres ${fmtMoney(row.alquileres)}` : null,
                row.sponsors ? `Sponsors ${fmtMoney(row.sponsors)}` : null,
              ]
                .filter(Boolean)
                .join(' · ') || 'Sin movimientos'}
              last={idx === metodosVisibles.length - 1}
            />
          ))}
        </View>
      </FormSheet>

      <FormSheet
        visible={mediosDiaOpen}
        onClose={() => setMediosDiaOpen(false)}
        title="Por medio de pago"
        subtitle={`Ingresos del día · ${isoCalendarDateToDisplay(fechaDia)}`}
        theme={theme}
        isDarkMode={isDarkMode}
      >
        <View style={styles.sheetBody}>
          {diaMetodos.every((row) => !(Number(row.total) || 0)) ? (
            <Text style={{ color: theme.textMuted, paddingVertical: 16, fontSize: 14, lineHeight: 20 }}>
              No hay ingresos cobrados en este día.
            </Text>
          ) : (
            diaMetodos.map((row, idx) => (
              <Row
                key={row.metodo}
                label={metodoPagoLabel(row.metodo) || row.metodo}
                icon={metodoPagoIcon(row.metodo)}
                colorMarca={cc}
                theme={theme}
                primary={fmtMoney(row.total)}
                last={idx === diaMetodos.length - 1}
              />
            ))
          )}
        </View>
      </FormSheet>

      <FormSheet
        visible={vendedoresOpen}
        onClose={() => setVendedoresOpen(false)}
        title="Vendedores"
        subtitle={`Cobros de mesa · ${periodLabel}`}
        theme={theme}
        isDarkMode={isDarkMode}
      >
        <View style={styles.sheetBody}>
          {vendedores.length === 0 ? (
            <Text style={{ color: theme.textMuted, paddingVertical: 16, fontSize: 14, lineHeight: 20 }}>
              Nadie registró cobros de mesa en este período (cuotas, tickets o alquileres).
            </Text>
          ) : (
            vendedores.map((row, idx) => (
              <Row
                key={row.userId}
                label={row.nombre || 'Usuario'}
                icon="person-outline"
                colorMarca={cc}
                theme={theme}
                primary={fmtMoney(row.total)}
                secondary={[
                  row.cuotas ? `Cuotas ${fmtMoney(row.cuotas)}` : null,
                  row.eventos ? `Tickets ${fmtMoney(row.eventos)}` : null,
                  row.alquileres ? `Alquileres ${fmtMoney(row.alquileres)}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                last={idx === vendedores.length - 1}
              />
            ))
          )}
        </View>
      </FormSheet>
    </>
  );
}

const styles = StyleSheet.create({
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  topBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  topBtnText: { fontSize: 13, fontWeight: '700' },
  summaryRow: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  summaryCard: { flex: 1, marginBottom: 0 },
  summaryInner: {
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingTop: 14,
    paddingBottom: 14,
  },
  summaryTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginBottom: 4,
  },
  summaryLabel: { fontSize: 12, fontWeight: '600' },
  summaryValue: { fontSize: 18, fontWeight: '800' },
  summaryHint: { fontSize: 11, marginTop: 2, textAlign: 'center' },
  resultadoInner: {
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingTop: 16,
    paddingBottom: 16,
  },
  resultadoValue: { fontSize: 26, fontWeight: '800', marginTop: 2 },
  sectionHead: { fontSize: 15, fontWeight: '800', marginBottom: 8, marginTop: 4 },
  sectionBody: { paddingHorizontal: 4, paddingTop: 4, paddingBottom: 4 },
  sheetBody: { paddingTop: 4, paddingBottom: 12 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowLeft: { flexDirection: 'row', alignItems: 'center', flex: 1, paddingRight: 8 },
  rowIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  rowLabel: { fontSize: 15, fontWeight: '600', flexShrink: 1 },
  rowRight: { alignItems: 'flex-end', maxWidth: '52%' },
  rowPrimary: { fontSize: 15, fontWeight: '800' },
  rowSecondary: { fontSize: 11, marginTop: 2, textAlign: 'right' },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingTop: 12,
    paddingBottom: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: 2,
  },
  totalLabel: { fontSize: 13, fontWeight: '600' },
  totalValue: { fontSize: 16, fontWeight: '800' },
  cuotasToggleRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 10, paddingVertical: 8 },
  cuotasToggle: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  vistaToggle: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 12,
    padding: 4,
    marginBottom: 14,
    gap: 4,
  },
  vistaBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 9,
    borderRadius: 9,
  },
  dayNav: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  dayNavBtn: {
    width: 42,
    height: 46,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 12,
    paddingHorizontal: 2,
  },
  dayLabel: { flex: 1, fontSize: 13, fontWeight: '600' },
  movRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  movTitle: { fontSize: 15, fontWeight: '700' },
  movDetail: { fontSize: 12, marginTop: 2, lineHeight: 16 },
  movAmount: { fontSize: 14, fontWeight: '800' },
});
