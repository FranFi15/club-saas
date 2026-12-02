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

  const { ingresos, egresos, resultado } = data;
  const resultadoPositive = (resultado || 0) >= 0;
  const periodLabel = `${MN[(mes || 1) - 1]} ${anio}`;
  const metodosVisibles = (ingresos.porMetodo || []).filter(
    (row) => row.metodo !== 'otro' || (Number(row.total) || 0) > 0
  );
  const vendedores = ingresos.porVendedor || [];

  if (loading && !readScreenCache(cacheKey)) {
    return <ClubSpinLoader size={56} style={{ marginTop: 48 }} />;
  }

  return (
    <>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={cc} />}
      >
        <View style={styles.topRow}>
          <View style={{ flex: 1, paddingRight: 10 }}>
            <Text style={[s.sectionTitle, { color: theme.text, marginBottom: 2 }]}>Caja</Text>
            <Text style={[s.sectionSub, { color: theme.textMuted, marginBottom: 0 }]}>
              Panorama del período · {periodLabel}
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => setVendedoresOpen(true)}
            style={[styles.topBtn, { borderColor: theme.border, backgroundColor: `${cc}14` }]}
            accessibilityRole="button"
            accessibilityLabel="Ver vendedores"
          >
            <Ionicons name="people-outline" size={18} color={cc} />
            <Text style={[styles.topBtnText, { color: theme.text }]}>Vendedores</Text>
          </TouchableOpacity>
        </View>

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
});
