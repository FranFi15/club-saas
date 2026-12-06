import React, { useCallback, useContext, useState, useRef, useMemo } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  TextInput,
  StyleSheet,
  Modal,
  Pressable,
  Platform,
} from 'react-native';
import ClubSpinLoader from '../../../components/ClubSpinLoader';
import ListTopFade from '../../../components/ListTopFade';
import { Ionicons } from '@expo/vector-icons';
import { finanzasStyles as s } from './finanzasStyles';
import { ESTADO_FILTROS, fmtMoney, contrastOutlineBtn } from './finanzasConstants';
import UserAvatar from '../../../components/UserAvatar';
import DesignCard from '../../../components/DesignCard';
import { ThemeContext } from '../../../context/ThemeContext';
import { formatUserName } from '../../../utils/listSort';
import {
  useFinanzasCatalogColumns,
  finanzasCatalogStyles as cat,
  padCatalogData,
  isCatalogSpacer,
} from './finanzasCatalog';

function AthleteActionsMenu({
  visible,
  item,
  theme,
  colorMarca,
  onClose,
  onDismissed,
  onPay,
  onSelectPayments,
  onHistory,
  onAdvance,
  onPastCuotas,
}) {
  const pendingActionRef = useRef(null);

  const flushPendingAction = useCallback(() => {
    if (!pendingActionRef.current) return;
    const fn = pendingActionRef.current;
    pendingActionRef.current = null;
    fn();
  }, []);

  const runAfterClose = useCallback((action) => {
    if (Platform.OS === 'ios') {
      pendingActionRef.current = action;
      onClose();
      setTimeout(() => {
        if (pendingActionRef.current) flushPendingAction();
      }, 450);
    } else {
      onClose();
      action();
    }
  }, [onClose, flushPendingAction]);

  const handleMenuDismissed = useCallback(() => {
    flushPendingAction();
    onDismissed?.();
  }, [flushPendingAction, onDismissed]);

  if (!visible && !item) return null;

  const { atleta, payments: cuotas } = item || { atleta: null, payments: [] };
  const payables = cuotas.filter((p) => ['pendiente', 'vencido'].includes(p.estado));
  const paid = cuotas.filter((p) => p.estado === 'pagado');
  const canPay = payables.length > 0;
  const nombre = formatUserName(atleta);

  const handlePay = () => {
    if (!canPay || typeof onPay !== 'function') return;
    runAfterClose(() => {
      if (payables.length === 1) onPay(payables[0], atleta);
      else if (typeof onSelectPayments === 'function') onSelectPayments(payables, nombre, [atleta]);
    });
  };

  const handleHistory = () => {
    runAfterClose(() => onHistory(atleta));
  };

  const handleAdvance = () => {
    if (!onAdvance) return;
    runAfterClose(() => onAdvance(atleta));
  };

  const handlePast = () => {
    if (!onPastCuotas) return;
    runAfterClose(() => onPastCuotas(atleta));
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      presentationStyle={Platform.OS === 'ios' ? 'overFullScreen' : undefined}
      onRequestClose={onClose}
      onDismiss={handleMenuDismissed}
    >
      <View style={styles.menuOverlay}>
        <Pressable style={styles.menuBackdrop} onPress={onClose} accessibilityRole="button" />
        <View style={[styles.menuSheet, { backgroundColor: theme.surface }]}>
          <Text style={[styles.menuTitle, { color: theme.text }]} numberOfLines={1}>
            {nombre}
          </Text>
          {typeof onPay === 'function' ? (
            <TouchableOpacity
              style={[styles.menuItem, !canPay && styles.menuItemDisabled]}
              onPress={handlePay}
              disabled={!canPay}
              activeOpacity={0.75}
            >
              <Ionicons name="cash-outline" size={20} color={canPay ? '#10b981' : theme.textMuted} />
              <Text style={[styles.menuItemText, { color: canPay ? theme.text : theme.textMuted }]}>
                {payables.length > 1 ? `Pagar varias (${payables.length})` : 'Pagar'}
              </Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity style={styles.menuItem} onPress={handleHistory} activeOpacity={0.75}>
            <Ionicons name="time-outline" size={20} color={theme.text} />
            <Text style={[styles.menuItemText, { color: theme.text }]}>
              {paid.length > 1 ? 'Historial / comprobante conjunto' : 'Historial'}
            </Text>
          </TouchableOpacity>
          {onAdvance ? (
            <TouchableOpacity style={styles.menuItem} onPress={handleAdvance} activeOpacity={0.75}>
              <Ionicons name="calendar-outline" size={20} color={colorMarca || theme.text} />
              <Text style={[styles.menuItemText, { color: theme.text }]}>Adelantar cuotas</Text>
            </TouchableOpacity>
          ) : null}
          {onPastCuotas ? (
            <TouchableOpacity style={styles.menuItem} onPress={handlePast} activeOpacity={0.75}>
              <Ionicons name="archive-outline" size={20} color={colorMarca || theme.text} />
              <Text style={[styles.menuItemText, { color: theme.text }]}>Cuotas anteriores</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity style={[styles.menuCancel, { borderTopColor: theme.border }]} onPress={onClose} activeOpacity={0.75}>
            <Text style={{ color: theme.textMuted, fontWeight: '600' }}>Cancelar</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

export default function AtletasPagosTab({
  theme,
  primaryColor,
  mes,
  anio,
  athletes,
  isLoadingPay,
  isRefreshingPayments = false,
  filtroBusqueda,
  setFiltroBusqueda,
  filtroEstado,
  setFiltroEstado,
  filtroGrupo = '',
  setFiltroGrupo,
  grupoOptions = [],
  isSearchPending = false,
  refreshing,
  onRefresh,
  onPay,
  onSelectPayments,
  onHistory,
  onAdvance,
  onPastCuotas,
  hasMorePayments = false,
  loadingMorePayments = false,
  onLoadMorePayments,
  paymentStats,
  isLoadingStats = false,
}) {
  const { isDarkMode } = useContext(ThemeContext);
  const catalogColumns = useFinanzasCatalogColumns(false);
  const cc = primaryColor;
  const isVencidosView = filtroEstado === 'vencido';
  const isTodosView = filtroEstado === 'todos';
  const [menuItem, setMenuItem] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showResumen, setShowResumen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [grupoOpen, setGrupoOpen] = useState(false);
  const stats = paymentStats || {};

  const grupoLabel =
    grupoOptions.find((o) => String(o.value) === String(filtroGrupo || ''))?.label || 'Todos';
  const hasGrupoFilter = Boolean(filtroGrupo);

  const openMenu = useCallback((item) => {
    setMenuItem(item);
    setMenuOpen(true);
  }, []);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const clearMenuItem = useCallback(() => setMenuItem(null), []);

  const catalogAthletes = useMemo(
    () => padCatalogData(athletes, catalogColumns),
    [athletes, catalogColumns],
  );

  const renderCard = ({ item }) => {
    if (isCatalogSpacer(item)) {
      return <View style={cat.cell} />;
    }
    const { atleta, payments: cuotas } = item;
    const owed = (cuotas || []).filter((p) => ['pendiente', 'vencido'].includes(p.estado));
    const owedCount = owed.length;
    const hasVencidas = owed.some((p) => p.estado === 'vencido');
    const statusColor = owedCount === 0 ? '#10b981' : hasVencidas ? '#ef4444' : '#f59e0b';
    const statusLabel =
      owedCount === 0 ? 'Al día' : hasVencidas ? 'Con vencidas' : 'Pendiente';
    const categorias = [
      ...new Set(
        (cuotas || [])
          .map((p) => p.categoria?.nombre)
          .filter(Boolean),
      ),
    ];

    const card = (
      <DesignCard
        theme={theme}
        isDarkMode={isDarkMode}
        accent={statusColor}
        onPress={() => openMenu(item)}
        contentStyle={styles.cardInner}
        style={catalogColumns > 1 ? cat.cardAthlete : { marginBottom: 10 }}
        stretch={catalogColumns > 1}
      >
        <View style={styles.cardTop}>
          <UserAvatar user={atleta} size={44} colorMarca={cc} />
          <View style={styles.cardInfo}>
            <Text style={[styles.name, { color: theme.text }]} numberOfLines={2}>
              {formatUserName(atleta)}
            </Text>
            <View style={cat.metaSlot}>
              {categorias.length ? (
                <Text style={{ color: theme.textMuted, fontSize: 12 }} numberOfLines={1}>
                  {categorias.join(' · ')}
                </Text>
              ) : null}
            </View>
          </View>
          <View style={styles.cardAmount}>
            <Text style={{ color: theme.text, fontWeight: '800', fontSize: 16 }}>
              {owedCount === 0
                ? '0 cuotas'
                : `${owedCount} cuota${owedCount === 1 ? '' : 's'}`}
            </Text>
            <View style={[styles.badge, { backgroundColor: statusColor + '22' }]}>
              <Text style={{ color: statusColor, fontSize: 10, fontWeight: '700' }}>{statusLabel}</Text>
            </View>
          </View>
          <View style={[styles.menuBtn, { borderColor: theme.border }]}>
            <Ionicons name="chevron-down" size={18} color={theme.textMuted} />
          </View>
        </View>
      </DesignCard>
    );

    if (catalogColumns > 1) {
      return <View style={cat.cell}>{card}</View>;
    }
    return card;
  };

  const renderListEmpty = useCallback(() => {
    if (isLoadingPay) {
      return <ClubSpinLoader size={64} style={{ marginTop: 40 }} />;
    }
    return (
      <View style={s.empty}>
        <Ionicons name="people-outline" size={50} color={theme.icon} />
        <Text style={[s.emptyTxt, { color: theme.text }]}>
          {isTodosView && !hasGrupoFilter
            ? 'Sin usuarios con cuotas en este mes'
            : 'Sin usuarios para este filtro'}
        </Text>
        <Text style={[s.emptySub, { color: theme.textMuted }]}>
          {isTodosView && !hasGrupoFilter
            ? 'Generá las cuotas del período o probá otro mes.'
            : 'Probá otro estado, categoría, mes o generá las cuotas del período.'}
        </Text>
      </View>
    );
  }, [isLoadingPay, cc, theme, isTodosView, hasGrupoFilter]);

  return (
    <View style={s.tabPanel}>
      <View style={styles.headerBlock}>
        <View style={styles.filtersRow}>
          <TouchableOpacity
            style={[
              styles.filterChip,
              contrastOutlineBtn(theme, isDarkMode),
              hasGrupoFilter && { borderColor: cc, backgroundColor: `${cc}14` },
            ]}
            onPress={() => setGrupoOpen(true)}
          >
            <Ionicons name="people-outline" size={15} color={hasGrupoFilter ? cc : theme.text} />
            <Text
              style={[styles.filterChipTxt, { color: hasGrupoFilter ? cc : theme.text }]}
              numberOfLines={1}
            >
              {grupoLabel}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.filterChip, contrastOutlineBtn(theme, isDarkMode)]}
            onPress={() => setFilterOpen(true)}
          >
            <Ionicons name="funnel-outline" size={15} color={theme.text} />
            <Text style={[styles.filterChipTxt, { color: theme.text }]} numberOfLines={1}>
              {ESTADO_FILTROS.find((o) => o.value === filtroEstado)?.label || 'Estado'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.filterChip, contrastOutlineBtn(theme, isDarkMode)]}
            onPress={() => setShowResumen((v) => !v)}
          >
            <Ionicons name={showResumen ? 'eye-off-outline' : 'eye-outline'} size={15} color={theme.text} />
            <Text style={[styles.filterChipTxt, { color: theme.text }]} numberOfLines={1}>
              {showResumen ? 'Ocultar' : 'Mostrar'}
            </Text>
          </TouchableOpacity>
        </View>

        {showResumen ? (
          isLoadingStats ? (
            <ClubSpinLoader size={40} style={{ marginBottom: 12 }} />
          ) : (
            <>
              <View style={s.statsRow}>
                <DesignCard
                  theme={theme}
                  isDarkMode={isDarkMode}
                  accent={isVencidosView ? '#ef4444' : cc}
                  style={s.statCard}
                  contentStyle={s.statInner}
                >
                  <Text style={{ color: isVencidosView ? '#ef4444' : theme.text, fontSize: 18, fontWeight: 'bold' }}>
                    {fmtMoney(stats.totalFacturado)}
                  </Text>
                  <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                    {isVencidosView ? 'Total vencido' : 'Facturado'}
                  </Text>
                </DesignCard>
                <DesignCard
                  theme={theme}
                  isDarkMode={isDarkMode}
                  accent="#10b981"
                  style={s.statCard}
                  contentStyle={s.statInner}
                >
                  <Text style={{ color: '#10b981', fontSize: 18, fontWeight: 'bold' }}>
                    {fmtMoney(stats.totalCobrado)}
                  </Text>
                  <Text style={{ color: theme.textMuted, fontSize: 11 }}>Cobrado</Text>
                </DesignCard>
              </View>
              {!isVencidosView ? (
                <View style={s.statsRow}>
                  <DesignCard
                    theme={theme}
                    isDarkMode={isDarkMode}
                    accent="#10b981"
                    style={s.statCard}
                    contentStyle={s.statMiniInner}
                  >
                    <Text style={{ color: '#10b981', fontWeight: 'bold' }}>{stats.pagados || 0}</Text>
                    <Text style={{ color: theme.textMuted, fontSize: 10 }}>Pagados</Text>
                  </DesignCard>
                  <DesignCard
                    theme={theme}
                    isDarkMode={isDarkMode}
                    accent="#f59e0b"
                    style={s.statCard}
                    contentStyle={s.statMiniInner}
                  >
                    <Text style={{ color: '#f59e0b', fontWeight: 'bold' }}>{stats.pendientes || 0}</Text>
                    <Text style={{ color: theme.textMuted, fontSize: 10 }}>Pendientes</Text>
                  </DesignCard>
                  <DesignCard
                    theme={theme}
                    isDarkMode={isDarkMode}
                    accent="#ef4444"
                    style={s.statCard}
                    contentStyle={s.statMiniInner}
                  >
                    <Text style={{ color: '#ef4444', fontWeight: 'bold' }}>{stats.vencidos || 0}</Text>
                    <Text style={{ color: theme.textMuted, fontSize: 10 }}>Vencidos</Text>
                  </DesignCard>
                </View>
              ) : (
                <DesignCard
                  theme={theme}
                  isDarkMode={isDarkMode}
                  accent="#ef4444"
                  style={{ marginBottom: 10 }}
                  contentStyle={[s.statMiniInner, { paddingVertical: 12 }]}
                >
                  <Text style={{ color: '#ef4444', fontWeight: 'bold', fontSize: 16 }}>{stats.vencidos || 0}</Text>
                  <Text style={{ color: theme.textMuted, fontSize: 11 }}>Cuotas vencidas (todas)</Text>
                </DesignCard>
              )}
              {!isVencidosView && stats.porcentajeCobranza != null ? (
                <Text style={{ color: theme.textMuted, fontSize: 12, marginBottom: 10 }}>
                  Cobranza {stats.porcentajeCobranza}%
                  {stats.porcentajePrev != null ? ` · mes anterior ${stats.porcentajePrev}%` : ''}
                </Text>
              ) : null}
            </>
          )
        ) : null}

        <View style={[styles.searchRow, { backgroundColor: theme.background, borderColor: theme.border }]}>
          <Ionicons name="search" size={18} color={theme.icon} style={{ marginRight: 8 }} />
          <TextInput
            style={[styles.searchInput, { color: theme.text }]}
            placeholder="Buscar usuario"
            placeholderTextColor={theme.textMuted}
            value={filtroBusqueda}
            onChangeText={setFiltroBusqueda}
            autoCorrect={false}
            returnKeyType="search"
            blurOnSubmit={false}
          />
          {filtroBusqueda ? (
            <TouchableOpacity onPress={() => setFiltroBusqueda('')} hitSlop={8}>
              <Ionicons name="close-circle" size={20} color={theme.icon} />
            </TouchableOpacity>
          ) : isSearchPending ? (
            <ClubSpinLoader size={26} />
          ) : null}
        </View>
      </View>

      <View style={{ flex: 1 }}>
      <FlatList
        key={catalogColumns > 1 ? 'atletas-catalog' : 'atletas-list'}
        style={styles.list}
        data={catalogAthletes}
        keyExtractor={(item) =>
          item.__catalogSpacer ? item._id : String(item.atleta?._id)
        }
        renderItem={renderCard}
        numColumns={catalogColumns}
        columnWrapperStyle={catalogColumns > 1 ? cat.row : undefined}
        ListEmptyComponent={renderListEmpty}
        contentContainerStyle={athletes.length === 0 ? styles.listEmptyGrow : { paddingBottom: 24 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onEndReached={() => {
          if (hasMorePayments && !loadingMorePayments) onLoadMorePayments?.();
        }}
        onEndReachedThreshold={0.35}
        ListFooterComponent={
          loadingMorePayments ? (
            <ClubSpinLoader size={40} style={{ marginVertical: 16 }} />
          ) : null
        }
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={cc} colors={[cc]} />
        }
      />
      <ListTopFade color={theme.background} />
      </View>

      <Modal visible={filterOpen} transparent animationType="fade" onRequestClose={() => setFilterOpen(false)}>
        <View style={styles.menuOverlay}>
          <Pressable style={styles.menuBackdrop} onPress={() => setFilterOpen(false)} />
          <View style={[styles.menuSheet, { backgroundColor: theme.surface }]}>
            <Text style={[styles.menuTitle, { color: theme.text }]}>Estado de cuota</Text>
            {ESTADO_FILTROS.map((opt) => {
              const active = filtroEstado === opt.value;
              return (
                <TouchableOpacity
                  key={opt.value}
                  style={[styles.menuItem, active && { backgroundColor: `${cc}14` }]}
                  onPress={() => {
                    setFiltroEstado(opt.value);
                    setFilterOpen(false);
                  }}
                >
                  <Ionicons
                    name={active ? 'checkmark-circle' : 'ellipse-outline'}
                    size={20}
                    color={active ? cc : theme.textMuted}
                  />
                  <Text style={[styles.menuItemText, { color: active ? cc : theme.text }]}>{opt.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </Modal>

      <Modal visible={grupoOpen} transparent animationType="fade" onRequestClose={() => setGrupoOpen(false)}>
        <View style={styles.menuOverlay}>
          <Pressable style={styles.menuBackdrop} onPress={() => setGrupoOpen(false)} />
          <View style={[styles.menuSheet, styles.grupoSheet, { backgroundColor: theme.surface }]}>
            <Text style={[styles.menuTitle, { color: theme.text }]}>Filtrar por</Text>
            <Text style={{ color: theme.textMuted, fontSize: 12, marginBottom: 8, paddingHorizontal: 4 }}>
              Socios o categoría de atletas
            </Text>
            <FlatList
              data={grupoOptions}
              keyExtractor={(item) => String(item.value || 'todos')}
              style={{ maxHeight: 360 }}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item: opt }) => {
                const active = String(filtroGrupo || '') === String(opt.value || '');
                return (
                  <TouchableOpacity
                    style={[styles.menuItem, active && { backgroundColor: `${cc}14` }]}
                    onPress={() => {
                      setFiltroGrupo?.(opt.value);
                      setGrupoOpen(false);
                    }}
                  >
                    <Ionicons
                      name={active ? 'checkmark-circle' : 'ellipse-outline'}
                      size={20}
                      color={active ? cc : theme.textMuted}
                    />
                    <Text style={[styles.menuItemText, { color: active ? cc : theme.text }]}>{opt.label}</Text>
                  </TouchableOpacity>
                );
              }}
              ListEmptyComponent={
                <Text style={{ color: theme.textMuted, textAlign: 'center', paddingVertical: 16 }}>
                  No hay categorías cargadas.
                </Text>
              }
            />
          </View>
        </View>
      </Modal>

      <AthleteActionsMenu
        visible={menuOpen}
        item={menuItem}
        theme={theme}
        colorMarca={cc}
        onClose={closeMenu}
        onDismissed={clearMenuItem}
        onPay={onPay}
        onSelectPayments={onSelectPayments}
        onHistory={onHistory}
        onAdvance={onAdvance}
        onPastCuotas={onPastCuotas}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  headerBlock: { marginTop: 12, marginBottom: 8 },
  list: { flex: 1 },
  listEmptyGrow: { flexGrow: 1, paddingBottom: 24 },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 5,
    paddingHorizontal: 12,
    height: 48,
    marginBottom: 12,
  },
  searchInput: { flex: 1, fontSize: 15 },
  filtersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  filterChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    minWidth: 0,
  },
  filterChipTxt: {
    fontSize: 12,
    fontWeight: '600',
    marginLeft: 5,
    flexShrink: 1,
  },
  grupoSheet: {
    maxHeight: '78%',
  },
  cardInner: {
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 14,
  },
  cardTop: { flexDirection: 'row', alignItems: 'center' },
  cardInfo: { flex: 1, marginLeft: 12, minWidth: 0 },
  cardAmount: { alignItems: 'flex-end', marginLeft: 8 },
  menuBtn: {
    marginLeft: 8,
    width: 32,
    height: 32,
    borderRadius: 5,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { fontSize: 16, fontWeight: '700' },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 5, marginTop: 4 },
  menuOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  menuBackdrop: {
    flex: 1,
  },
  menuSheet: {
    borderTopLeftRadius: 12,
    borderTopRightRadius: 12,
    paddingTop: 16,
    paddingBottom: 8,
    paddingHorizontal: 16,
    zIndex: 2,
  },
  menuTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 12,
    paddingHorizontal: 4,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 4,
  },
  menuItemDisabled: { opacity: 0.55 },
  menuItemText: { fontSize: 16, fontWeight: '600' },
  menuCancel: {
    alignItems: 'center',
    paddingVertical: 14,
    marginTop: 4,
    borderTopWidth: 1,
  },
});
