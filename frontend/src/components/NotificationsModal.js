import React, { useCallback, useContext, useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  FlatList,
} from 'react-native';
import ClubSpinLoader from './ClubSpinLoader';
import HoverRevealSwipeable from './HoverRevealSwipeable';
import {
  renderSwipeableListScroll,
  SwipeableListRefreshControl,
} from './swipeableListScroll';
import { useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { ClubContext } from '../context/ClubContext';
import { ThemeContext } from '../context/ThemeContext';
import { useBadgesOptional } from '../context/BadgeContext';
import { useMemberOptional } from '../context/MemberContext';
import { clubApi } from '../utils/api';
import { getToken } from '../utils/storage';
import { navigateFromNotification, getNotificationTarget } from '../utils/notificationNavigation';
import { readScreenCache, writeScreenCache } from '../hooks/useCachedFocusLoad';
import { useClientInfiniteScroll } from '../hooks/useClientInfiniteScroll';
import CustomAlert from './CustomAlert';
import MessageDesignCard from './MessageDesignCard';

function formatWhen(iso) {
  try {
    return new Date(iso).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
  } catch {
    return '';
  }
}

/** Icon + accent per notification tipo (fixed; no index rotation). */
const TIPO_STYLE = {
  cuota_vencida: { icon: 'alert-circle', accent: '#ef4444' },
  cuota_proxima: { icon: 'time', accent: '#f59e0b' },
  pago_registrado: { icon: 'checkmark-circle', accent: '#01c3a8' },
  intercambio_espacio: { icon: 'swap-horizontal', accent: '#f97316' },
  noticia: { icon: 'newspaper', accent: '#1890ff' },
  documentacion: { icon: 'document-attach', accent: '#ffb741' },
  documentacion_entregada: { icon: 'document-text', accent: '#ffb741' },
  recurso: { icon: 'folder-open', accent: '#1890ff' },
  consulta_pendiente: { icon: 'calendar', accent: '#6366f1' },
  consulta_confirmada: { icon: 'checkmark-circle', accent: '#01c3a8' },
  consulta_rechazada: { icon: 'close-circle', accent: '#ef4444' },
  socio_alta: { icon: 'person-add', accent: '#01c3a8' },
  dni_solicitado: { icon: 'id-card', accent: '#f59e0b' },
  dni_cargado: { icon: 'id-card', accent: '#01c3a8' },
  prueba_expirada: { icon: 'hourglass', accent: '#ef4444' },
  partido_informe: { icon: 'trophy', accent: '#1890ff' },
  deportivo: { icon: 'fitness', accent: '#1890ff' },
  salud: { icon: 'medkit', accent: '#14b8a6' },
  creditos_canje: { icon: 'gift', accent: '#8b5cf6' },
  creditos_ganados: { icon: 'sparkles', accent: '#8b5cf6' },
  creditos_ajuste: { icon: 'options', accent: '#8b5cf6' },
  creditos_cuota: { icon: 'card', accent: '#8b5cf6' },
  creditos_expiracion: { icon: 'timer', accent: '#f59e0b' },
  chat: { icon: 'chatbubbles', accent: '#1890ff' },
  general: { icon: 'notifications', accent: '#64748b' },
};

const DEFAULT_STYLE = { icon: 'notifications-outline', accent: '#64748b' };

function styleForItem(item) {
  return TIPO_STYLE[item?.tipo] || DEFAULT_STYLE;
}

export default function NotificationsModal({ visible, onClose }) {
  const navigation = useNavigation();
  const { clubData } = useContext(ClubContext);
  const { theme, isDarkMode } = useContext(ThemeContext);
  const badges = useBadgesOptional();
  const member = useMemberOptional();
  const colorMarca = clubData?.primaryColor || '#3b82f6';

  const [userId, setUserId] = useState('');
  const [userRol, setUserRol] = useState(null);
  const cacheKey =
    clubData?.urlIdentifier && userId
      ? `notifications:${clubData.urlIdentifier}:${userId}`
      : '';

  const [list, setList] = useState(() => readScreenCache(cacheKey)?.notifications ?? []);
  const {
    visibleItems,
    onEndReached,
    onEndReachedThreshold,
    ListFooterComponent,
  } = useClientInfiniteScroll(list, {
    pageSize: 20,
    colorMarca,
    theme,
  });
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const inFlightRef = useRef(false);
  const fetchGenRef = useRef(0);
  const swipeRefs = useRef(new Map());
  const badgeUnreadRef = useRef(0);
  badgeUnreadRef.current = badges?.notificationsUnread ?? 0;
  const [alertConfig, setAlertConfig] = useState({
    visible: false,
    title: '',
    message: '',
    confirmText: 'Aceptar',
    showCancel: false,
    isDanger: false,
    onConfirm: () => {},
  });

  const closeAlert = () => setAlertConfig((prev) => ({ ...prev, visible: false }));

  useEffect(() => {
    if (!visible) return;
    Promise.all([getToken('userId'), getToken('userRol')]).then(([id, rol]) => {
      setUserId(id || '');
      setUserRol(rol || null);
    });
  }, [visible]);

  const navCtx = {
    rol: member?.isTutor ? 'tutor' : userRol,
    isTutor: !!member?.isTutor,
    cuotasEnApp: member?.cuotasEnApp !== false,
  };

  const apiHeaders = useCallback(async () => {
    const token = await getToken('userToken');
    return {
      'x-club-identifier': clubData.urlIdentifier,
      Authorization: `Bearer ${token}`,
    };
  }, [clubData?.urlIdentifier]);

  const applyFeed = useCallback(
    (notifications, sinLeer) => {
      const seen = new Set();
      const deduped = (notifications || []).filter((n) => {
        const key = String(n.id);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      setList(deduped);
      if (cacheKey) {
        const cached = readScreenCache(cacheKey);
        writeScreenCache(cacheKey, {
          notifications: deduped,
          sinLeer: typeof sinLeer === 'number' ? sinLeer : cached?.sinLeer,
        });
      }
    },
    [cacheKey],
  );

  const fetchNotifications = useCallback(
    async ({ background = false, pull = false } = {}) => {
      if (!clubData?.urlIdentifier || !visible || !cacheKey) return;
      if (pull) {
        fetchGenRef.current += 1;
        inFlightRef.current = false;
      } else if (inFlightRef.current) {
        return;
      }
      const requestGen = ++fetchGenRef.current;
      inFlightRef.current = true;

      if (pull) setRefreshing(true);
      else if (!background && !readScreenCache(cacheKey)) setLoading(true);

      try {
        const { data } = await clubApi.get('/notifications', { headers: await apiHeaders() });
        if (requestGen !== fetchGenRef.current) return;
        applyFeed(data?.notifications, data?.sinLeer);
        badges?.refresh?.();
      } catch {
        if (requestGen !== fetchGenRef.current) return;
        if (!background && !readScreenCache(cacheKey)) {
          applyFeed([], 0);
        }
      } finally {
        inFlightRef.current = false;
        if (requestGen === fetchGenRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [clubData?.urlIdentifier, visible, cacheKey, apiHeaders, applyFeed, badges],
  );

  useEffect(() => {
    if (!visible) return;
    badges?.refresh?.();
  }, [visible, badges]);

  useEffect(() => {
    if (!visible || !cacheKey) {
      if (visible && !cacheKey) setLoading(true);
      return;
    }

    const cached = readScreenCache(cacheKey);
    const cachedList = cached?.notifications;
    const badgeUnread = badgeUnreadRef.current;
    const staleEmptyCache =
      Array.isArray(cachedList) && cachedList.length === 0 && badgeUnread > 0;

    if (cached !== undefined && !staleEmptyCache) {
      setList(cachedList || []);
      setLoading(false);
      fetchNotifications({ background: true });
    } else {
      if (staleEmptyCache) fetchGenRef.current += 1;
      setLoading(true);
      fetchNotifications({ background: false });
    }
  }, [visible, cacheKey, fetchNotifications]);

  const patchCacheNotifications = useCallback(
    (notifications, sinLeer) => {
      if (!cacheKey) return;
      const cached = readScreenCache(cacheKey);
      writeScreenCache(cacheKey, {
        notifications,
        sinLeer: typeof sinLeer === 'number' ? sinLeer : cached?.sinLeer,
      });
    },
    [cacheKey],
  );

  const closeOpenSwipe = () => {
    swipeRefs.current.forEach((ref) => ref?.close?.());
  };

  const markReadInBackground = async (item) => {
    if (item.leida || item.tipo === 'documentacion') return;
    try {
      const encodedId = encodeURIComponent(item.id);
      await clubApi.patch(`/notifications/${encodedId}/read`, null, {
        headers: await apiHeaders(),
      });
      setList((prev) => {
        const next = prev.map((n) => (n.id === item.id ? { ...n, leida: true } : n));
        patchCacheNotifications(next, Math.max(0, next.filter((n) => !n.leida).length));
        return next;
      });
      badges?.refresh?.();
    } catch (e) {
      console.log('markRead', e.response?.data?.message || e.message);
    }
  };

  const onPressItem = async (item) => {
    closeOpenSwipe();

    if (item.atletaId && member?.setActiveAtletaId) {
      member.setActiveAtletaId(item.atletaId);
    }

    const target = getNotificationTarget(item, navCtx);
    onClose();

    if (target) {
      setTimeout(() => {
        navigateFromNotification(navigation, item, navCtx);
      }, 0);
    }

    if (!item.leida && item.tipo !== 'documentacion') {
      markReadInBackground(item);
    }
  };

  const dismissOne = async (item) => {
    closeOpenSwipe();
    fetchGenRef.current += 1;
    const prev = list;
    const next = prev.filter((n) => n.id !== item.id);
    const sinLeer = Math.max(0, next.filter((n) => !n.leida).length);
    setList(next);
    patchCacheNotifications(next, sinLeer);

    try {
      const encodedId = encodeURIComponent(item.id);
      const { data } = await clubApi.delete(`/notifications/${encodedId}`, {
        headers: await apiHeaders(),
      });
      if (data?.notifications) {
        applyFeed(data.notifications, data.sinLeer);
      }
      badges?.refresh?.();
    } catch (e) {
      fetchGenRef.current += 1;
      setList(prev);
      patchCacheNotifications(prev);
      console.log('dismissOne', e.response?.data?.message || e.message);
    }
  };

  const dismissAll = async () => {
    fetchGenRef.current += 1;
    const prev = list;
    setList([]);
    patchCacheNotifications([], 0);

    try {
      const { data } = await clubApi.delete('/notifications', { headers: await apiHeaders() });
      applyFeed(data?.notifications || [], data?.sinLeer ?? 0);
      await badges?.markSeen?.({ news: true, resources: true });
      badges?.refresh?.();
    } catch (e) {
      fetchGenRef.current += 1;
      setList(prev);
      patchCacheNotifications(prev);
      console.log('dismissAll', e.message);
    }
  };

  const confirmDismissAll = () => {
    setAlertConfig({
      visible: true,
      title: 'Limpiar notificaciones',
      message: '¿Querés borrar todas las notificaciones? Esta acción no se puede deshacer.',
      confirmText: 'Eliminar todas',
      showCancel: true,
      isDanger: true,
      onConfirm: () => {
        closeAlert();
        dismissAll();
      },
    });
  };

  const renderRightActions = (item) => (
    <TouchableOpacity
      style={styles.swipeDelete}
      onPress={() => dismissOne(item)}
      activeOpacity={0.85}
      accessibilityRole="button"
      accessibilityLabel="Eliminar notificación"
    >
      <Ionicons name="trash-outline" size={22} color="#fff" />
      <Text style={styles.swipeDeleteTxt}>Eliminar</Text>
    </TouchableOpacity>
  );

  const renderNotificationItem = ({ item }) => {
    const { icon, accent } = styleForItem(item);
    const hasTarget = !!getNotificationTarget(item, navCtx);
    const unread = !item.leida;
    const wash = accent;

    return (
      <HoverRevealSwipeable
        ref={(ref) => {
          if (ref) swipeRefs.current.set(item.id, ref);
          else swipeRefs.current.delete(item.id);
        }}
        renderRightActions={() => renderRightActions(item)}
        overshootRight={false}
        friction={2}
        onSwipeableWillOpen={() => {
          swipeRefs.current.forEach((ref, id) => {
            if (id !== item.id) ref?.close?.();
          });
        }}
      >
        <MessageDesignCard
          isDarkMode={isDarkMode}
          accent={accent}
          washColor={wash}
          active={unread}
          onPress={() => (hasTarget ? onPressItem(item) : markReadInBackground(item))}
          contentStyle={styles.cardInner}
        >
          <View style={styles.messageBody}>
            <View style={[styles.avatar, { backgroundColor: unread ? `${accent}40` : `${accent}22` }]}>
              <Ionicons name={icon} size={22} color={accent} />
            </View>
            <View style={styles.profile}>
              <View style={styles.profileName}>
                <Text
                  style={[
                    styles.rowTitle,
                    { color: isDarkMode ? '#fff' : theme.text, flex: 1 },
                  ]}
                  numberOfLines={2}
                >
                  {item.titulo}
                </Text>
                {unread ? (
                  <Ionicons name="ellipse" size={8} color={accent} style={{ marginTop: 6 }} />
                ) : null}
              </View>
              <Text
                style={[
                  styles.rowMsg,
                  { color: isDarkMode ? '#c0c0c0' : theme.textMuted },
                ]}
                numberOfLines={3}
              >
                {item.mensaje}
              </Text>
            </View>
          </View>
          <Text
            style={[
              styles.rowDate,
              { color: isDarkMode ? '#c0c0c0' : theme.textMuted },
            ]}
          >
            {formatWhen(item.createdAt)}
          </Text>
        </MessageDesignCard>
      </HoverRevealSwipeable>
    );
  };

  const bootstrapping = visible && (!cacheKey || (loading && list.length === 0 && !refreshing));
  const sheetBg = isDarkMode ? '#000000' : theme.surface;
  const listBg = isDarkMode ? '#000000' : theme.background;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={[styles.sheet, { backgroundColor: sheetBg }]}>
          <View style={[styles.header, { borderBottomColor: isDarkMode ? '#3f3f3f' : theme.border }]}>
            <Text style={[styles.title, { color: isDarkMode ? '#fff' : theme.text }]}>
              Notificaciones
            </Text>
            <View style={styles.headerActions}>
              {list.length > 0 ? (
                <TouchableOpacity onPress={confirmDismissAll} style={styles.headerBtn}>
                  <Ionicons name="trash-outline" size={16} color="#ef4444" />
                  <Text style={styles.deleteAllTxt}>Eliminar todas</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity onPress={onClose} hitSlop={12}>
                <Ionicons name="close" size={26} color={isDarkMode ? '#fff' : theme.icon} />
              </TouchableOpacity>
            </View>
          </View>

          {bootstrapping ? (
            <View style={[styles.loaderWrap, { backgroundColor: listBg }]}>
              <ClubSpinLoader size={40} />
            </View>
          ) : (
            <FlatList
              style={[styles.listBody, { backgroundColor: listBg }]}
              data={visibleItems}
              keyExtractor={(item) => String(item.id)}
              renderScrollComponent={renderSwipeableListScroll}
              refreshControl={
                <SwipeableListRefreshControl
                  refreshing={refreshing}
                  onRefresh={() => fetchNotifications({ background: true, pull: true })}
                  tintColor={colorMarca}
                />
              }
              contentContainerStyle={[
                styles.list,
                list.length === 0 ? styles.listEmpty : styles.listGrow,
              ]}
              onScrollBeginDrag={closeOpenSwipe}
              onEndReached={onEndReached}
              onEndReachedThreshold={onEndReachedThreshold}
              ListFooterComponent={ListFooterComponent}
              ListEmptyComponent={
                <View style={styles.emptyWrap}>
                  <Ionicons name="notifications-off-outline" size={40} color={theme.textMuted} />
                  <Text style={[styles.empty, { color: theme.textMuted }]}>
                    No tenés notificaciones por ahora.
                  </Text>
                </View>
              }
              renderItem={renderNotificationItem}
            />
          )}
        </View>
        <CustomAlert
          embedded
          visible={alertConfig.visible}
          title={alertConfig.title}
          message={alertConfig.message}
          confirmText={alertConfig.confirmText}
          showCancel={alertConfig.showCancel}
          isDanger={alertConfig.isDanger}
          onConfirm={alertConfig.onConfirm}
          onCancel={closeAlert}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    height: '94%',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    overflow: 'hidden',
  },
  loaderWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  listBody: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  title: { fontSize: 18, fontWeight: '800', textTransform: 'capitalize' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headerBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4 },
  deleteAllTxt: { fontSize: 13, fontWeight: '700', color: '#ef4444' },
  list: { paddingHorizontal: 12, paddingTop: 14, paddingBottom: 28 },
  listGrow: { flexGrow: 1 },
  listEmpty: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 32, paddingBottom: 32 },
  emptyWrap: { alignItems: 'center', gap: 12 },
  empty: { textAlign: 'center', fontSize: 15, lineHeight: 22 },
  cardInner: {
    paddingHorizontal: 14,
    paddingTop: 18,
    paddingBottom: 26,
  },
  messageBody: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profile: { flex: 1, marginLeft: 16, minWidth: 0, paddingRight: 4 },
  profileName: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginBottom: 6,
  },
  rowTitle: { fontSize: 16, fontWeight: '600', lineHeight: 21, textTransform: 'capitalize' },
  rowMsg: { fontSize: 13, lineHeight: 18, letterSpacing: 0.3 },
  rowDate: {
    position: 'absolute',
    right: 14,
    bottom: 8,
    fontSize: 12,
    fontWeight: '500',
  },
  swipeDelete: {
    width: 88,
    marginBottom: 10,
    borderRadius: 14,
    backgroundColor: '#ef4444',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    marginLeft: 8,
  },
  swipeDeleteTxt: { color: '#fff', fontSize: 12, fontWeight: '700' },
});
