import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  Modal,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AlertHost } from './CustomAlert';

const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

const DEFAULT_ALLOWED_ESTADOS = ['pendiente', 'vencido'];

const EST_COLOR = {
  pendiente: '#f59e0b',
  pagado: '#10b981',
  vencido: '#ef4444',
  en_revision: '#6366f1',
};

function fmtMoney(n) {
  return `$${(n || 0).toLocaleString('es-AR')}`;
}

/**
 * Lista de cuotas con checkboxes.
 * onConfirm(selected) al pulsar Continuar / etiqueta custom.
 */
export default function SelectPaymentsModal({
  visible,
  onClose,
  title = 'Elegir cuotas a pagar',
  subtitle,
  payments = [],
  getPaymentLabel,
  theme,
  primaryColor,
  onConfirm,
  onDismiss,
  allowedEstados = DEFAULT_ALLOWED_ESTADOS,
  confirmLabel = 'Continuar',
  emptyText = 'No hay cuotas pendientes o vencidas.',
  summaryLabel = 'a cobrar',
  initiallyAllSelected = true,
}) {
  const [selected, setSelected] = useState({});
  const estados = allowedEstados?.length != null ? allowedEstados : DEFAULT_ALLOWED_ESTADOS;
  const allowedKey = (estados || []).join('|');
  const paymentsKey = (payments || []).map((p) => String(p._id)).join('|');

  useEffect(() => {
    if (!visible) return;
    const map = {};
    if (initiallyAllSelected) {
      payments.forEach((p) => {
        if (!estados.length || estados.includes(p.estado)) {
          map[String(p._id)] = true;
        }
      });
    }
    setSelected(map);
    // Only reset when opening or when the set of cuotas changes — not on every parent re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, paymentsKey, allowedKey, initiallyAllSelected]);

  const filtered = useMemo(
    () =>
      payments.filter((p) =>
        estados.length ? estados.includes(p.estado) : true,
      ),
    [payments, estados],
  );

  const selectedList = useMemo(
    () => filtered.filter((p) => selected[String(p._id)]),
    [filtered, selected],
  );

  const total = selectedList.reduce((s, p) => s + (p.montoFinal || 0), 0);
  const totalDto = selectedList.reduce((s, p) => s + (p.descuentoAplicado || 0), 0);
  const totalOriginal = selectedList.reduce(
    (s, p) => s + (p.montoOriginal ?? p.montoFinal ?? 0),
    0,
  );

  const toggle = (id) => {
    const key = String(id);
    setSelected((prev) => {
      const next = { ...prev };
      if (next[key]) delete next[key];
      else next[key] = true;
      return next;
    });
  };

  const selectAll = () => {
    const map = {};
    filtered.forEach((p) => {
      map[String(p._id)] = true;
    });
    setSelected(map);
  };

  const defaultLabel = (p) => {
    const mes = MESES[(p.mes || 1) - 1];
    const plan = p.plan?.nombre || 'Cuota';
    const cat = p.categoria?.nombre ? ` · ${p.categoria.nombre}` : '';
    return `${mes} ${p.anio} · ${plan}${cat}`;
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
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.text }]}>{title}</Text>
            <TouchableOpacity onPress={onClose}>
              <Ionicons name="close" size={28} color={theme.icon} />
            </TouchableOpacity>
          </View>
          {subtitle ? (
            <Text style={[styles.sub, { color: theme.textMuted }]}>{subtitle}</Text>
          ) : null}

          {filtered.length === 0 ? (
            <Text style={[styles.empty, { color: theme.textMuted }]}>{emptyText}</Text>
          ) : (
            <>
              <TouchableOpacity onPress={selectAll} style={{ alignSelf: 'flex-start', marginBottom: 10 }}>
                <Text style={{ color: primaryColor, fontWeight: '700', fontSize: 13 }}>Seleccionar todas</Text>
              </TouchableOpacity>

              <ScrollView style={styles.list} nestedScrollEnabled>
                {filtered.map((p) => {
                  const id = String(p._id);
                  const on = !!selected[id];
                  const ec = EST_COLOR[p.estado] || '#999';
                  const line2 = getPaymentLabel ? getPaymentLabel(p) : defaultLabel(p);
                  return (
                    <TouchableOpacity
                      key={id}
                      style={[
                        styles.row,
                        {
                          borderColor: theme.border,
                          backgroundColor: on ? primaryColor + '12' : theme.background,
                        },
                      ]}
                      onPress={() => toggle(id)}
                    >
                      <Ionicons
                        name={on ? 'checkbox' : 'square-outline'}
                        size={22}
                        color={on ? primaryColor : theme.icon}
                      />
                      <View style={{ flex: 1, marginLeft: 10 }}>
                        <Text style={{ color: theme.text, fontWeight: '600' }}>{line2}</Text>
                        <View style={[styles.badge, { backgroundColor: ec + '22', alignSelf: 'flex-start', marginTop: 4 }]}>
                          <Text style={{ color: ec, fontSize: 10, fontWeight: '700', textTransform: 'capitalize' }}>
                            {p.estado}
                          </Text>
                        </View>
                      </View>
                      <View style={{ alignItems: 'flex-end' }}>
                        {(p.descuentoAplicado || 0) > 0 &&
                        (p.montoOriginal || 0) > (p.montoFinal || 0) ? (
                          <Text
                            style={{
                              color: theme.textMuted,
                              fontSize: 11,
                              textDecorationLine: 'line-through',
                            }}
                          >
                            {fmtMoney(p.montoOriginal)}
                          </Text>
                        ) : null}
                        <Text style={{ color: theme.text, fontWeight: '800' }}>
                          {fmtMoney(p.montoFinal)}
                        </Text>
                        {(p.descuentoAplicado || 0) > 0 ? (
                          <Text style={{ color: '#f59e0b', fontSize: 10, fontWeight: '700' }}>
                            −{fmtMoney(p.descuentoAplicado)}
                          </Text>
                        ) : null}
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              <Text style={[styles.count, { color: theme.textMuted }]}>
                {selectedList.length} seleccionada{selectedList.length === 1 ? '' : 's'} · {summaryLabel}{' '}
                {fmtMoney(total)}
                {totalDto > 0
                  ? ` (−${fmtMoney(totalDto)} dto${
                      totalOriginal > total ? ` de ${fmtMoney(totalOriginal)}` : ''
                    })`
                  : ''}
              </Text>

              <TouchableOpacity
                style={[styles.primary, { backgroundColor: primaryColor, opacity: !selectedList.length ? 0.5 : 1 }]}
                onPress={() => selectedList.length && onConfirm(selectedList)}
                disabled={!selectedList.length}
              >
                <Text style={styles.primaryTxt}>{confirmLabel}</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>
      <AlertHost active={visible} />
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: {
    height: '85%',
    borderTopLeftRadius: 5,
    borderTopRightRadius: 5,
    padding: 20,
    paddingBottom: 16,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  title: { fontSize: 18, fontWeight: '800', flex: 1 },
  sub: { fontSize: 14, marginBottom: 12 },
  list: { flex: 1, marginBottom: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 5,
    borderWidth: 1,
    marginBottom: 8,
  },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 5 },
  count: { fontSize: 13, marginBottom: 10 },
  primary: { height: 48, borderRadius: 5, justifyContent: 'center', alignItems: 'center' },
  primaryTxt: { color: '#fff', fontWeight: '800', fontSize: 15 },
  empty: { textAlign: 'center', marginTop: 24, fontSize: 14 },
});
