import React, { useState, useEffect, useContext, useCallback, useRef, useMemo } from 'react';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { View, Text, TouchableOpacity, StatusBar, Modal, TextInput, StyleSheet, ScrollView, KeyboardAvoidingView, Platform, Pressable, Switch } from 'react-native';
import ButtonDotsLoader from '../../components/ButtonDotsLoader';
import { SafeAreaView } from 'react-native-safe-area-context';
import PagerView from '../../components/AppPagerView';
import { Ionicons } from '@expo/vector-icons';
import { clubApi } from '../../utils/api';
import { ClubContext } from '../../context/ClubContext';
import { ThemeContext } from '../../context/ThemeContext';
import { getToken } from '../../utils/storage';
import CustomAlert from '../../components/CustomAlert';
import BusyOverlay from '../../components/BusyOverlay';
import FormSheet from '../../components/FormSheet';
import { TABS, METODOS, MN, fmtMoney, parsePct, sanitizePctInput } from './finanzas/finanzasConstants';
import { finanzasStyles as s } from './finanzas/finanzasStyles';
import AtletasPagosTab from './finanzas/AtletasPagosTab';
import FamiliasTab from './finanzas/FamiliasTab';
import PlanesTab from './finanzas/PlanesTab';
import ComprobantesReviewTab from './finanzas/ComprobantesReviewTab';
import NominaTab from './finanzas/NominaTab';
import GastosTab from './finanzas/GastosTab';
import PaymentHistoryModal from './finanzas/PaymentHistoryModal';
import AdvancePaymentsModal from './finanzas/AdvancePaymentsModal';
import PastCuotasModal from './finanzas/PastCuotasModal';
import SponsorsTab from './finanzas/SponsorsTab';
import CajaTab from './finanzas/CajaTab';
import SelectPaymentsModal from '../../components/SelectPaymentsModal';
import PaymentPaySummary from '../../components/PaymentPaySummary';
import { useBadges } from '../../context/BadgeContext';
import BadgeDot from '../../components/BadgeDot';
import AdminScreenHeader from '../../components/AdminScreenHeader';
import { readScreenCache, useCachedFocusLoad } from '../../hooks/useCachedFocusLoad';
import { useAdminDesktopLayout } from '../../hooks/useAdminDesktopLayout';
import { isClubOwnerRole, canViewOwnerAdminUI, canMutateAsAdmin } from '../../constants/appRoles';
import { formatUserName } from '../../utils/listSort';

const financeHeader = StyleSheet.create({
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 5,
    backgroundColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: 10,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  monthRowWeb: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    minWidth: 220,
  },
  monthNavBtn: { padding: 4 },
  monthNavText: { color: '#fff', fontSize: 13, fontWeight: '700', minWidth: 108, textAlign: 'center' },
  monthNavTextWeb: { fontSize: 14, minWidth: 128 },
  menuHostWeb: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 100000,
    elevation: 100000,
  },
  menuOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  menuBackdrop: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 1,
  },
  menuSheet: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingHorizontal: 8,
    paddingTop: 10,
    paddingBottom: 28,
    zIndex: 2,
  },
  menuSheetWeb: {
    maxWidth: 420,
    width: '100%',
    alignSelf: 'center',
    borderRadius: 16,
    marginBottom: 24,
    marginHorizontal: 16,
    paddingBottom: 16,
  },
  menuHandle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: '#d1d5db', marginBottom: 10 },
  menuHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 8,
    paddingBottom: 8,
    marginBottom: 2,
  },
  menuBack: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuTitle: { flex: 1, fontSize: 17, fontWeight: '800', minWidth: 0 },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 13,
    paddingHorizontal: 12,
    gap: 12,
  },
  menuItemTxt: { flex: 1, fontSize: 15, fontWeight: '600' },
  menuDivider: { height: StyleSheet.hairlineWidth, marginHorizontal: 12, marginVertical: 4 },
  tabSwitcher: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabArrowBtn: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabCenter: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 8,
  },
  tabCenterLabel: {
    fontSize: 16,
    fontWeight: '800',
    textAlign: 'center',
  },
});

export default function FinanzasScreen({ route }) {
  const navigation = useNavigation();
  const { clubData } = useContext(ClubContext);
  const { theme, isDarkMode } = useContext(ThemeContext);
  const { isWeb, isDesktop } = useAdminDesktopLayout();
  const cc = clubData?.primaryColor || '#3b82f6';
  const { hub, refresh } = useBadges();

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  const finanzasTabBadge = (key) => {
    if (key === 'atletas') return hub('finanzasAtletas');
    return 0;
  };
  const revisionBadge = hub('finanzasRevision');

  const [tab, setTab] = useState(() => route?.params?.initialTab || 'atletas');
  const pagerRef = useRef(null);
  const [viewerRol, setViewerRol] = useState('');
  const canManageClubFinances = isClubOwnerRole(viewerRol);
  const canRunPeriodActions = canMutateAsAdmin(viewerRol);
  const canViewFullFinanzas = canViewOwnerAdminUI(viewerRol);
  const showAccionesMenu =
    canRunPeriodActions || canManageClubFinances || canViewFullFinanzas;
  const visibleTabs = canViewFullFinanzas
    ? TABS
    : TABS.filter((t) => t.key === 'atletas' || t.key === 'familias');
  const mainTabIndex = Math.max(
    0,
    visibleTabs.findIndex((t) => t.key === tab),
  );

  const selectMainTab = useCallback(
    (key) => {
      setTab(key);
      if (route?.params?.initialTab !== key) {
        navigation.setParams({ initialTab: key });
      }
      const idx = visibleTabs.findIndex((t) => t.key === key);
      if (idx >= 0) {
        try {
          pagerRef.current?.setPage(idx);
        } catch {
          /* pager not ready */
        }
      }
    },
    [visibleTabs, navigation, route?.params?.initialTab],
  );

  // Must update route params too — otherwise the initialTab sync effect snaps back.
  const openRevision = useCallback(() => selectMainTab('revision'), [selectMainTab]);
  const leaveRevision = useCallback(() => selectMainTab('atletas'), [selectMainTab]);
  const openPlanes = useCallback(() => selectMainTab('planes'), [selectMainTab]);
  const leavePlanes = useCallback(() => selectMainTab('atletas'), [selectMainTab]);
  const openCaja = useCallback(() => selectMainTab('caja'), [selectMainTab]);
  const leaveCaja = useCallback(() => selectMainTab('atletas'), [selectMainTab]);

  const goAdjacentTab = useCallback(
    (delta) => {
      if (!visibleTabs.length) return;
      const idx = visibleTabs.findIndex((t) => t.key === tab);
      const current = idx >= 0 ? idx : 0;
      const next = current + delta;
      if (next < 0 || next >= visibleTabs.length) return;
      selectMainTab(visibleTabs[next].key);
    },
    [visibleTabs, tab, selectMainTab],
  );
  const [periodBusy, setPeriodBusy] = useState(false);
  const [periodBusyLabel, setPeriodBusyLabel] = useState('Procesando…');
  const [generateModalOpen, setGenerateModalOpen] = useState(false);
  const [genSocial, setGenSocial] = useState(true);
  const [genDeportiva, setGenDeportiva] = useState(true);
  const [moreOpen, setMoreOpen] = useState(false);
  const [moreBackdropArmed, setMoreBackdropArmed] = useState(false);

  const closeMoreMenu = useCallback(() => {
    setMoreOpen(false);
    setMoreBackdropArmed(false);
  }, []);

  const openMoreMenu = useCallback(() => {
    setMoreBackdropArmed(false);
    setMoreOpen(true);
  }, []);

  // Don't arm backdrop until the opening pointer/click has fully settled (web click-through).
  useEffect(() => {
    if (!moreOpen) {
      setMoreBackdropArmed(false);
      return undefined;
    }
    const t = setTimeout(() => setMoreBackdropArmed(true), Platform.OS === 'web' ? 450 : 120);
    return () => clearTimeout(t);
  }, [moreOpen]);

  const startPeriodBusy = (label) => {
    setPeriodBusyLabel(label || 'Procesando…');
    setPeriodBusy(true);
  };

  const stopPeriodBusy = () => {
    setPeriodBusy(false);
    setPeriodBusyLabel('Procesando…');
  };

  useEffect(() => {
    getToken('userRol').then((r) => setViewerRol(r || ''));
  }, []);

  useEffect(() => {
    const next = route?.params?.initialTab;
    if (!next || next === tab) return;
    setTab(next);
    const idx = visibleTabs.findIndex((t) => t.key === next);
    if (idx >= 0) {
      try {
        pagerRef.current?.setPage(idx);
      } catch {
        /* pager not ready */
      }
    }
    // Only react to param changes from outside (sidebar). Do not depend on `tab`
    // or local opens get overwritten by a stale initialTab.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional
  }, [route?.params?.initialTab, visibleTabs]);

  useEffect(() => {
    if (canViewFullFinanzas) return;
    if (
      tab === 'planes' ||
      tab === 'sponsors' ||
      tab === 'nomina' ||
      tab === 'gastos' ||
      tab === 'caja'
    ) {
      selectMainTab('atletas');
    }
  }, [canViewFullFinanzas, tab, selectMainTab]);

  const now = new Date();
  const [mes, setMes] = useState(now.getMonth() + 1);
  const [anio, setAnio] = useState(now.getFullYear());
  const [filtroEstado, setFiltroEstado] = useState('todos');
  const [filtroBusqueda, setFiltroBusqueda] = useState('');
  const [filtroGrupo, setFiltroGrupo] = useState('');
  const [debouncedBusqueda, setDebouncedBusqueda] = useState('');

  const paymentsCacheKey =
    clubData?.urlIdentifier && tab === 'atletas'
      ? filtroEstado === 'vencido'
        ? `finanzas-atletas:${clubData.urlIdentifier}:vencidos:${debouncedBusqueda}:${filtroGrupo || 'all'}`
        : `finanzas-atletas:${clubData.urlIdentifier}:${mes}:${anio}:${filtroEstado}:${debouncedBusqueda}:${filtroGrupo || 'all'}`
      : '';

  const showMonthNav =
    (tab === 'atletas' && filtroEstado !== 'vencido') ||
    tab === 'familias' ||
    tab === 'nomina' ||
    tab === 'gastos' ||
    tab === 'sponsors' ||
    tab === 'caja';
  const showVencidosHeader = tab === 'atletas' && filtroEstado === 'vencido';
  const showCuotaPeriodActions =
    showMonthNav &&
    canRunPeriodActions &&
    tab !== 'nomina' &&
    tab !== 'gastos' &&
    tab !== 'sponsors' &&
    tab !== 'caja';
  const showRevisionHeader = tab === 'revision';
  const showPlanesHeader = tab === 'planes';
  const showCajaHeader = tab === 'caja';
  const hideMainTabs = showRevisionHeader || showPlanesHeader || showCajaHeader;
  // En escritorio las secciones están en el sidebar: ocultamos el switcher, no el contenido.
  const hideTabSwitcher = hideMainTabs || isDesktop;

  const [athletes, setAthletes] = useState(() => readScreenCache(paymentsCacheKey)?.athletes ?? []);
  const PAYMENTS_PAGE_SIZE = 50;
  const [paymentsPage, setPaymentsPage] = useState(1);
  const [paymentsHasMore, setPaymentsHasMore] = useState(false);
  const [loadingMorePayments, setLoadingMorePayments] = useState(false);
  const EMPTY_PAYMENT_STATS = {
    totalFacturado: 0,
    totalCobrado: 0,
    pendientes: 0,
    pagados: 0,
    vencidos: 0,
    porcentajeCobranza: 0,
    porcentajePrev: 0,
    totalCobradoPrev: 0,
  };
  const [paymentStats, setPaymentStats] = useState(EMPTY_PAYMENT_STATS);
  const [isLoadingStats, setIsLoadingStats] = useState(false);

  useEffect(() => {
    if (!paymentsCacheKey) return;
    const cached = readScreenCache(paymentsCacheKey);
    setAthletes(cached?.athletes ?? []);
    setPaymentsPage(cached?.page ?? 1);
    setPaymentsHasMore(cached?.hasMore ?? false);
  }, [paymentsCacheKey]);

  const [siblings, setSiblings] = useState([]);
  const [isLoadingSiblings, setIsLoadingSiblings] = useState(false);
  const FAMILIAS_PAGE_SIZE = 30;
  const [siblingsPage, setSiblingsPage] = useState(1);
  const [siblingsHasMore, setSiblingsHasMore] = useState(false);
  const [loadingMoreSiblings, setLoadingMoreSiblings] = useState(false);
  const [familiasBusqueda, setFamiliasBusqueda] = useState('');
  const [debouncedFamiliasBusqueda, setDebouncedFamiliasBusqueda] = useState('');
  const [globalFamilyDiscount, setGlobalFamilyDiscount] = useState(0);
  const [globalDiscountInput, setGlobalDiscountInput] = useState('0');
  const [isSavingGlobalDiscount, setIsSavingGlobalDiscount] = useState(false);
  const [isSyncingDiscounts, setIsSyncingDiscounts] = useState(false);
  const [discountInput, setDiscountInput] = useState({});

  const [selectModalOpen, setSelectModalOpen] = useState(false);
  const [selectPaymentsList, setSelectPaymentsList] = useState([]);
  const [selectSubtitle, setSelectSubtitle] = useState('');
  const [selectNameByAtleta, setSelectNameByAtleta] = useState({});

  const [payModal, setPayModal] = useState(false);
  const pendingPayModalRef = useRef(false);
  const pendingAlertRef = useRef(null);
  const [bulkPayments, setBulkPayments] = useState([]);
  const [bulkLabel, setBulkLabel] = useState('');
  const [selectedPayment, setSelectedPayment] = useState(null);
  const [payMethod, setPayMethod] = useState('efectivo');
  const [payNotes, setPayNotes] = useState('');
  const [isPaying, setIsPaying] = useState(false);

  const [historyModal, setHistoryModal] = useState(false);
  const [historyAtleta, setHistoryAtleta] = useState(null);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [advanceModal, setAdvanceModal] = useState(false);
  const [advanceAtleta, setAdvanceAtleta] = useState(null);
  const [pastModal, setPastModal] = useState(false);
  const [pastAtleta, setPastAtleta] = useState(null);

  const [plans, setPlans] = useState([]);
  const [isLoadingPlans, setIsLoadingPlans] = useState(false);
  const [disciplines, setDisciplines] = useState([]);
  const [categories, setCategories] = useState([]);

  const grupoFilterOptions = useMemo(() => {
    const discName = (cat) => {
      const d = cat.disciplina;
      if (!d) return '';
      if (typeof d === 'object') return d.nombre || '';
      const found = disciplines.find((x) => String(x._id) === String(d));
      return found?.nombre || '';
    };
    const cats = [...(categories || [])]
      .map((c) => ({
        value: String(c._id),
        label: discName(c) ? `${discName(c)} · ${c.nombre}` : c.nombre,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, 'es', { sensitivity: 'base' }));
    return [
      { value: '', label: 'Todos' },
      { value: 'socios', label: 'Socios' },
      ...cats,
    ];
  }, [categories, disciplines]);
  const [isLoadingStructure, setIsLoadingStructure] = useState(false);
  const [isSavingAssignment, setIsSavingAssignment] = useState(false);
  const [planFormVisible, setPlanFormVisible] = useState(false);
  const [editingPlan, setEditingPlan] = useState(null);
  const [planNombre, setPlanNombre] = useState('');
  const [planMonto, setPlanMonto] = useState('');
  const [planDescripcion, setPlanDescripcion] = useState('');
  const [planDiaVenc, setPlanDiaVenc] = useState('10');
  const [planRecargoPct, setPlanRecargoPct] = useState('0');
  const [planBajaActiva, setPlanBajaActiva] = useState(false);
  const [planBajaN, setPlanBajaN] = useState('3');
  const [isSavingPlan, setIsSavingPlan] = useState(false);

  const [alertConfig, setAlertConfig] = useState({
    visible: false,
    title: '',
    message: '',
    showCancel: false,
    isDanger: false,
    onConfirm: () => {},
    onCancel: () => {},
  });
  const showAlert = (t, m, options = {}) =>
    setAlertConfig({
      visible: true,
      title: t,
      message: m,
      showCancel: options.showCancel || false,
      isDanger: options.isDanger || false,
      confirmText: options.confirmText || 'Aceptar',
      cancelText: options.cancelText || 'Cancelar',
      onConfirm:
        options.onConfirm ||
        (() => setAlertConfig((p) => ({ ...p, visible: false }))),
      onCancel:
        options.onCancel ||
        (() => setAlertConfig((p) => ({ ...p, visible: false }))),
    });
  const closeAlert = () => setAlertConfig((p) => ({ ...p, visible: false }));

  const flushPendingAlert = useCallback(() => {
    const pending = pendingAlertRef.current;
    if (!pending) return;
    pendingAlertRef.current = null;
    showAlert(pending.title, pending.message, pending.options || {});
  }, []);

  const queueAlertAfterModalsClose = useCallback((title, message, options = {}) => {
    pendingAlertRef.current = { title, message, options };
    setAdvanceModal(false);
    setAdvanceAtleta(null);
    const delay = Platform.OS === 'ios' ? 450 : 80;
    setTimeout(() => flushPendingAlert(), delay);
  }, [flushPendingAlert]);

  const getHeaders = async () => {
    const token = await getToken('userToken');
    return { 'x-club-identifier': clubData.urlIdentifier, Authorization: `Bearer ${token}` };
  };

  useEffect(() => {
    const t = setTimeout(() => setDebouncedBusqueda(filtroBusqueda.trim()), 550);
    return () => clearTimeout(t);
  }, [filtroBusqueda]);

  const isSearchPending = filtroBusqueda.trim() !== debouncedBusqueda;

  useEffect(() => {
    const t = setTimeout(() => setDebouncedFamiliasBusqueda(familiasBusqueda.trim()), 550);
    return () => clearTimeout(t);
  }, [familiasBusqueda]);

  const isFamiliasSearchPending = familiasBusqueda.trim() !== debouncedFamiliasBusqueda;

  const buildSiblingsUrl = useCallback(
    (page) => {
      let url = `/financial/siblings?mes=${mes}&anio=${anio}&page=${page}&limit=${FAMILIAS_PAGE_SIZE}`;
      if (debouncedFamiliasBusqueda) {
        url += `&search=${encodeURIComponent(debouncedFamiliasBusqueda)}`;
      }
      return url;
    },
    [mes, anio, debouncedFamiliasBusqueda],
  );

  const mergeFamiliasDiscountInput = useCallback((familias, reset = false) => {
    setDiscountInput((prev) => {
      const di = reset ? {} : { ...prev };
      familias.forEach((g) => {
        const pct = g.descuentoFamiliar ?? 0;
        di[g.tutor._id] =
          pct != null && pct !== '' ? String(pct).replace('.', ',') : '';
      });
      return di;
    });
  }, []);

  const buildPaymentStatsUrl = useCallback(() => {
    let url =
      filtroEstado === 'vencido'
        ? '/financial/payments/stats?scope=vencidos'
        : `/financial/payments/stats?mes=${mes}&anio=${anio}`;
    if (filtroGrupo === 'socios') {
      url += `${url.includes('?') ? '&' : '?'}grupo=socios`;
    } else if (filtroGrupo) {
      url += `${url.includes('?') ? '&' : '?'}categoria=${encodeURIComponent(filtroGrupo)}`;
    }
    return url;
  }, [mes, anio, filtroEstado, filtroGrupo]);

  const fetchPaymentStats = useCallback(async () => {
    if (tab !== 'atletas') return;
    setIsLoadingStats(true);
    try {
      const h = await getHeaders();
      const r = await clubApi.get(buildPaymentStatsUrl(), { headers: h });
      setPaymentStats(r.data || EMPTY_PAYMENT_STATS);
    } catch {
      setPaymentStats(EMPTY_PAYMENT_STATS);
    } finally {
      setIsLoadingStats(false);
    }
  }, [tab, buildPaymentStatsUrl, clubData?.urlIdentifier]);

  useEffect(() => {
    if (tab === 'atletas') fetchPaymentStats();
  }, [tab, mes, anio, filtroEstado, filtroGrupo, fetchPaymentStats]);

  const buildPaymentsUrl = useCallback(
    (page) => {
      let url = `/financial/payments?estado=${filtroEstado}&page=${page}&limit=${PAYMENTS_PAGE_SIZE}`;
      if (filtroEstado !== 'vencido') {
        url += `&mes=${mes}&anio=${anio}`;
      }
      if (debouncedBusqueda) url += `&search=${encodeURIComponent(debouncedBusqueda)}`;
      if (filtroGrupo === 'socios') url += '&grupo=socios';
      else if (filtroGrupo) url += `&categoria=${encodeURIComponent(filtroGrupo)}`;
      return url;
    },
    [mes, anio, filtroEstado, debouncedBusqueda, filtroGrupo],
  );

  const fetchPaymentsData = useCallback(async () => {
    const h = await getHeaders();
    const r = await clubApi.get(buildPaymentsUrl(1), { headers: h });
    return {
      athletes: r.data.athletes || [],
      page: r.data.page || 1,
      hasMore: r.data.hasMore ?? false,
    };
  }, [buildPaymentsUrl, clubData?.urlIdentifier]);

  const applyPayments = useCallback((data) => {
    setAthletes(data.athletes ?? []);
    setPaymentsPage(data.page ?? 1);
    setPaymentsHasMore(data.hasMore ?? false);
  }, []);

  const loadMorePayments = useCallback(async () => {
    if (loadingMorePayments || !paymentsHasMore) return;
    setLoadingMorePayments(true);
    try {
      const h = await getHeaders();
      const nextPage = paymentsPage + 1;
      const r = await clubApi.get(buildPaymentsUrl(nextPage), { headers: h });
      const more = r.data.athletes || [];
      setAthletes((prev) => [...prev, ...more]);
      setPaymentsPage(r.data.page ?? nextPage);
      setPaymentsHasMore(r.data.hasMore ?? false);
    } catch {
      showAlert('Error', 'No se pudieron cargar más atletas.');
    } finally {
      setLoadingMorePayments(false);
    }
  }, [loadingMorePayments, paymentsHasMore, paymentsPage, buildPaymentsUrl, clubData?.urlIdentifier]);

  const {
    loading: isLoadingPay,
    refreshing,
    onRefresh: refreshPayments,
    reload: reloadPayments,
  } = useCachedFocusLoad({
    cacheKey: paymentsCacheKey,
    enabled: !!paymentsCacheKey,
    fetchData: fetchPaymentsData,
    onFetched: applyPayments,
    onFetchError: () => {
      showAlert('Error', 'No se pudieron cargar los pagos.');
    },
  });

  const showPaymentsLoading = isLoadingPay && athletes.length === 0;
  const isRefreshingPayments = isLoadingPay && athletes.length > 0;

  const [otherTabRefreshing, setOtherTabRefreshing] = useState(false);
  const tabRefreshing = tab === 'atletas' ? refreshing : otherTabRefreshing;

  const fetchSiblingsFirstPage = useCallback(async () => {
    setIsLoadingSiblings(true);
    try {
      const h = await getHeaders();
      const r = await clubApi.get(buildSiblingsUrl(1), { headers: h });
      const familias = r.data.familias || [];
      const globalPct = r.data.globalDescuento ?? 0;
      setSiblings(familias);
      setGlobalFamilyDiscount(globalPct);
      setGlobalDiscountInput(String(globalPct).replace('.', ','));
      mergeFamiliasDiscountInput(familias, true);
      setSiblingsPage(r.data.page ?? 1);
      setSiblingsHasMore(r.data.hasMore ?? false);
    } catch {
      showAlert('Error', 'No se pudieron cargar las familias.');
    } finally {
      setIsLoadingSiblings(false);
    }
  }, [buildSiblingsUrl, clubData?.urlIdentifier, mergeFamiliasDiscountInput]);

  const loadMoreSiblings = useCallback(async () => {
    if (loadingMoreSiblings || !siblingsHasMore) return;
    setLoadingMoreSiblings(true);
    try {
      const h = await getHeaders();
      const page = siblingsPage + 1;
      const r = await clubApi.get(buildSiblingsUrl(page), { headers: h });
      const familias = r.data.familias || [];
      setSiblings((prev) => [...prev, ...familias]);
      mergeFamiliasDiscountInput(familias);
      setSiblingsPage(r.data.page ?? page);
      setSiblingsHasMore(r.data.hasMore ?? false);
    } catch {
      showAlert('Error', 'No se pudieron cargar más familias.');
    } finally {
      setLoadingMoreSiblings(false);
    }
  }, [
    buildSiblingsUrl,
    clubData?.urlIdentifier,
    loadingMoreSiblings,
    siblingsHasMore,
    siblingsPage,
    mergeFamiliasDiscountInput,
  ]);

  useEffect(() => {
    if (tab === 'familias') fetchSiblingsFirstPage();
  }, [mes, anio, tab, debouncedFamiliasBusqueda, fetchSiblingsFirstPage]);

  useEffect(() => {
    if (tab === 'planes' || tab === 'atletas') {
      fetchStructure();
    }
    if (tab === 'planes') {
      fetchPlans();
    }
  }, [tab]);

  const fetchPayments = async (opts = {}) => {
    const { skipListLoading = false } = opts;
    if (skipListLoading) {
      await reloadPayments({ background: true });
      return;
    }
    await reloadPayments();
  };

  const fetchPlans = async () => {
    setIsLoadingPlans(true);
    try {
      const h = await getHeaders();
      const r = await clubApi.get('/financial/plans', { headers: h });
      setPlans(Array.isArray(r.data) ? r.data : []);
    } catch (e) {
      showAlert('Error', e.response?.data?.message || 'No se pudieron cargar los planes.');
    } finally {
      setIsLoadingPlans(false);
    }
  };

  const fetchStructure = async () => {
    setIsLoadingStructure(true);
    try {
      const h = await getHeaders();
      const [discRes, catRes] = await Promise.all([
        clubApi.get('/disciplines', { headers: h }),
        clubApi.get('/categories', { headers: h }),
      ]);
      setDisciplines(Array.isArray(discRes.data) ? discRes.data : []);
      setCategories(Array.isArray(catRes.data) ? catRes.data : []);
    } catch (e) {
      showAlert('Error', e.response?.data?.message || 'No se pudo cargar disciplinas y categorías.');
    } finally {
      setIsLoadingStructure(false);
    }
  };

  const openPlanForm = (plan = null) => {
    setEditingPlan(plan);
    setPlanNombre(plan?.nombre || '');
    setPlanMonto(plan?.monto != null ? String(plan.monto) : '');
    setPlanDescripcion(plan?.descripcion || '');
    setPlanDiaVenc(plan?.diaVencimiento != null ? String(plan.diaVencimiento) : '10');
    setPlanRecargoPct(
      plan?.porcentajeRecargo != null && plan.porcentajeRecargo !== ''
        ? String(plan.porcentajeRecargo)
        : '0'
    );
    setPlanBajaActiva(!!plan?.bajaPorVencidasActiva);
    setPlanBajaN(String(plan?.bajaTrasVencidas ?? 3));
    setPlanFormVisible(true);
  };

  const savePlan = async () => {
    const nombre = planNombre.trim();
    const monto = parseFloat(String(planMonto).replace(',', '.'));
    const dia = parseInt(planDiaVenc, 10);
    const recargo = parseInt(planRecargoPct, 10);
    if (!nombre) return showAlert('Error', 'Poné un nombre para la cuota deportiva.');
    if (isNaN(monto) || monto < 0) return showAlert('Error', 'Revisá el monto.');
    if (isNaN(dia) || dia < 1 || dia > 28) return showAlert('Error', 'El día de vencimiento tiene que estar entre 1 y 28.');
    if (isNaN(recargo) || recargo < 0 || recargo > 100) {
      return showAlert('Error', 'Recargo por vencimiento: porcentaje entre 0 y 100.');
    }

    setIsSavingPlan(true);
    try {
      const h = await getHeaders();
      const bajaN = Math.min(36, Math.max(1, parseInt(planBajaN, 10) || 3));
      const body = {
        nombre,
        monto,
        descripcion: planDescripcion.trim() || undefined,
        diaVencimiento: dia,
        porcentajeRecargo: recargo,
        bajaPorVencidasActiva: planBajaActiva,
        bajaTrasVencidas: bajaN,
      };
      if (editingPlan?._id) {
        await clubApi.put(`/financial/plans/${editingPlan._id}`, body, { headers: h });
        showAlert('Éxito', 'Cuota deportiva actualizada.');
      } else {
        await clubApi.post('/financial/plans', body, { headers: h });
        showAlert('Éxito', 'Cuota deportiva creada.');
      }
      setPlanFormVisible(false);
      fetchPlans();
    } catch (e) {
      showAlert('Error', e.response?.data?.message || 'No se pudo guardar el plan.');
    } finally {
      setIsSavingPlan(false);
    }
  };

  const deletePlan = (plan) => {
    setAlertConfig({
      visible: true,
      title: 'Eliminar cuota deportiva',
      message: `¿Eliminamos "${plan.nombre}"? Solo se puede si no tiene cuotas ni inscripciones asociadas.`,
      showCancel: true,
      isDanger: true,
      confirmText: 'Eliminar',
      onConfirm: async () => {
        setAlertConfig((p) => ({ ...p, visible: false }));
        try {
          const h = await getHeaders();
          await clubApi.delete(`/financial/plans/${plan._id}`, { headers: h });
          showAlert('Listo', 'Cuota deportiva eliminada.');
          fetchPlans();
        } catch (e) {
          showAlert('Error', e.response?.data?.message || 'No se pudo eliminar.');
        }
      },
      onCancel: () => setAlertConfig((p) => ({ ...p, visible: false })),
    });
  };

  const reactivatePlan = async (plan) => {
    try {
      const h = await getHeaders();
      await clubApi.patch(`/financial/plans/${plan._id}/reactivate`, {}, { headers: h });
      showAlert('Listo', 'Cuota deportiva reactivada.');
      fetchPlans();
    } catch (e) {
      showAlert('Error', e.response?.data?.message || 'No se pudo reactivar.');
    }
  };

  const assignPlan = async (targetType, targetId, planId) => {
    setIsSavingAssignment(true);
    try {
      const h = await getHeaders();
      const body = { planDefault: planId || null };
      if (targetType === 'discipline') {
        const disc = disciplines.find((d) => String(d._id) === String(targetId));
        await clubApi.put(
          `/disciplines/${targetId}`,
          { nombre: disc?.nombre, planDefault: planId || null },
          { headers: h }
        );
      } else {
        await clubApi.put(`/categories/${targetId}`, body, { headers: h });
      }
      showAlert('Éxito', 'Cuota deportiva asignada.');
      await fetchStructure();
    } catch (e) {
      showAlert('Error', e.response?.data?.message || 'No se pudo asignar el plan.');
    } finally {
      setIsSavingAssignment(false);
    }
  };

  const refreshAll = async () => {
    await Promise.all([
      tab === 'atletas' ? reloadPayments({ background: true }) : Promise.resolve(),
      tab === 'atletas' ? fetchPaymentStats() : Promise.resolve(),
      tab === 'familias' ? fetchSiblingsFirstPage() : Promise.resolve(),
      tab === 'planes' ? Promise.all([fetchPlans(), fetchStructure()]) : Promise.resolve(),
    ]);
  };

  const onRefresh = async () => {
    if (tab === 'atletas') {
      await Promise.all([refreshPayments(), fetchPaymentStats()]);
      return;
    }
    setOtherTabRefreshing(true);
    try {
      if (tab === 'familias') await fetchSiblingsFirstPage();
      if (tab === 'planes') await Promise.all([fetchPlans(), fetchStructure()]);
    } finally {
      setOtherTabRefreshing(false);
    }
  };

  const saveGlobalFamilyDiscount = async () => {
    const pct = parsePct(globalDiscountInput);
    if (isNaN(pct) || pct < 0 || pct > 100) return showAlert('Error', 'Porcentaje inválido (0-100).');
    setIsSavingGlobalDiscount(true);
    try {
      const h = await getHeaders();
      const r = await clubApi.patch('/financial/family-discount/global', { porcentaje: pct }, { headers: h });
      setGlobalFamilyDiscount(r.data.descuentoFamiliarGlobal ?? pct);
      setGlobalDiscountInput(String(r.data.descuentoFamiliarGlobal ?? pct).replace('.', ','));
      showAlert('Éxito', r.data.message);
      fetchSiblingsFirstPage();
    } catch (e) {
      showAlert('Error', e.response?.data?.message || 'No se pudo guardar.');
    } finally {
      setIsSavingGlobalDiscount(false);
    }
  };

  const applyDiscount = async (tutorId, applyOpenPayments = 'none') => {
    const pct = parsePct(discountInput[tutorId]);
    if (isNaN(pct) || pct < 0 || pct > 100) return showAlert('Error', 'Porcentaje inválido (0-100).');
    try {
      const h = await getHeaders();
      const r = await clubApi.patch(
        '/financial/siblings/discount',
        { tutorId, porcentaje: pct, applyOpenPayments, mes, anio },
        { headers: h },
      );
      if (r.data.needsOpenPaymentChoice) {
        const abiertas = r.data.cuotasAbiertasSinDto || 0;
        const delMes = r.data.cuotasMesSinDto || 0;
        showAlert(
          'Cuotas anteriores',
          `El descuento quedó en las inscripciones, pero hay ${abiertas} cuota(s) abierta(s) sin ese descuento` +
            (delMes ? ` (${delMes} de este mes)` : '') +
            '. ¿Querés aplicarlo también a las cuotas?',
          {
      showCancel: true,
            confirmText: 'Todas las abiertas',
            cancelText: 'Solo este mes',
            onConfirm: () => {
        setAlertConfig((p) => ({ ...p, visible: false }));
              applyDiscount(tutorId, 'all_open');
            },
            onCancel: () => {
              setAlertConfig((p) => ({ ...p, visible: false }));
              applyDiscount(tutorId, 'current_month');
            },
          },
        );
        fetchSiblingsFirstPage();
        return;
      }
      showAlert('Éxito', r.data.message);
      fetchSiblingsFirstPage();
    } catch (e) {
      showAlert('Error', e.response?.data?.message || 'No se pudo aplicar.');
    }
  };

  const syncAllFamilyDiscounts = async (applyOpenPayments = 'none') => {
    if (isSyncingDiscounts) return;
    setIsSyncingDiscounts(true);
        try {
          const h = await getHeaders();
      const r = await clubApi.post(
        '/financial/siblings/sync-discounts',
        { applyOpenPayments, mes, anio },
        { headers: h },
      );
      if (r.data.needsOpenPaymentChoice) {
        const abiertas = r.data.cuotasAbiertasSinDto || 0;
        const delMes = r.data.cuotasMesSinDto || 0;
          showAlert(
          'Cuotas anteriores',
          `Se actualizaron las familias. Hay ${abiertas} cuota(s) abierta(s) sin el descuento aplicado` +
            (delMes ? ` (${delMes} de este mes)` : '') +
            '. ¿Aplicar el descuento a las cuotas anteriores también?',
          {
            showCancel: true,
            confirmText: 'Todas las abiertas',
            cancelText: 'Solo este mes',
            onConfirm: () => {
              setAlertConfig((p) => ({ ...p, visible: false }));
              syncAllFamilyDiscounts('all_open');
            },
            onCancel: () => {
              setAlertConfig((p) => ({ ...p, visible: false }));
              syncAllFamilyDiscounts('current_month');
            },
          },
        );
        fetchSiblingsFirstPage();
        return;
      }
      showAlert('Listo', r.data.message || 'Descuentos aplicados.');
      fetchSiblingsFirstPage();
        } catch (e) {
      showAlert('Error', e.response?.data?.message || 'No se pudieron aplicar los descuentos.');
        } finally {
      setIsSyncingDiscounts(false);
    }
  };

  const buildNameMap = (hijos = []) => {
    const map = {};
    hijos.forEach((h) => {
      map[String(h._id)] = formatUserName(h);
    });
    return map;
  };

  const openSelectPayments = (cuotas, subtitle, hijos = []) => {
    const payables = (cuotas || []).filter((p) => ['pendiente', 'vencido'].includes(p.estado));
    if (!payables.length) return;
    setSelectPaymentsList(payables);
    setSelectSubtitle(subtitle);
    setSelectNameByAtleta(buildNameMap(hijos));
    setSelectModalOpen(true);
  };

  const closePayModal = () => {
    setPayModal(false);
    setBulkPayments([]);
    setBulkLabel('');
    setSelectedPayment(null);
  };

  const showPayModal = () => {
    if (Platform.OS === 'ios' && (selectModalOpen || historyModal || advanceModal)) {
      pendingPayModalRef.current = true;
      setSelectModalOpen(false);
      setHistoryModal(false);
      setAdvanceModal(false);
      return;
    }
    setPayModal(true);
  };

  const handleNestedModalDismissed = () => {
    flushPendingAlert();
    if (!pendingPayModalRef.current) return;
    pendingPayModalRef.current = false;
    setPayModal(true);
  };

  const confirmSelectedPayments = (selected) => {
    if (!selected?.length) return;
    setBulkPayments(selected);
    setBulkLabel(selectSubtitle);
    setSelectedPayment(selected.length === 1 ? selected[0] : null);
    setPayMethod('efectivo');
    setPayNotes('');
    if (Platform.OS === 'ios') {
      pendingPayModalRef.current = true;
      setSelectModalOpen(false);
    } else {
      setSelectModalOpen(false);
      setPayModal(true);
    }
  };

  const openPayModal = (p, atletaCtx) => {
    const a = atletaCtx || p?.atleta || historyAtleta;
    const payment = a ? { ...p, atleta: a } : p;
    setSelectedPayment(payment);
    setBulkPayments([]);
    setBulkLabel('');
    setPayMethod('efectivo');
    setPayNotes('');
    showPayModal();
  };

  const paymentSelectLabel = (p) => {
    const aid = String(p.atleta?._id || p.atleta || '');
    const nombre = selectNameByAtleta[aid];
    const meses = [
      'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
      'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
    ];
    const periodo = `${meses[(p.mes || 1) - 1]} ${p.anio}`;
    const plan = p.plan?.nombre || 'Cuota';
    if (nombre) return `${nombre} · ${periodo} · ${plan}`;
    return `${periodo} · ${plan}`;
  };

  const openHistory = (atleta) => {
    setHistoryAtleta(atleta);
    setHistoryModal(true);
  };

  const openAdvance = (atleta) => {
    setAdvanceAtleta(atleta);
    setAdvanceModal(true);
  };

  const openPastCuotas = (atleta) => {
    setPastAtleta(atleta);
    setPastModal(true);
  };

  const handlePastCuotas = async (payload) => {
    try {
      const h = await getHeaders();
      const r = await clubApi.post('/financial/payments/backfill', payload, { headers: h });
      setHistoryRefresh((k) => k + 1);
      if (tab === 'atletas') reloadPayments?.({ background: true });
      if (tab === 'familias') fetchSiblingsFirstPage?.();
      queueAlertAfterModalsClose('Listo', r.data?.message || 'Cuotas anteriores cargadas.');
    } catch (e) {
      queueAlertAfterModalsClose(
        'Error',
        e.response?.data?.message || 'No se pudieron cargar las cuotas anteriores.',
      );
      throw e;
    }
  };

  const handleAdvancePayments = async ({
    atletaId,
    cantidadMeses,
    incluirSocial,
    desdeMes,
    desdeAnio,
  }) => {
    const atletaCtx = advanceAtleta;
    try {
      const h = await getHeaders();
      const r = await clubApi.post(
        '/financial/payments/advance',
        { atletaId, cantidadMeses, incluirSocial, desdeMes, desdeAnio },
        { headers: h },
      );
      const createdIds = r.data?.paymentIds || [];
      setHistoryRefresh((k) => k + 1);
      if (tab === 'atletas') reloadPayments?.({ background: true });
      if (tab === 'familias') fetchSiblingsFirstPage?.();

      const totalNuevas = (r.data?.cuotasCreadas || 0) + (r.data?.socialesCreadas || 0);
      if (totalNuevas > 0 && createdIds.length > 0) {
        queueAlertAfterModalsClose('Listo', r.data?.message || 'Cuotas creadas.', {
          showCancel: true,
          confirmText: 'Pagar ahora',
          cancelText: 'Después',
          onConfirm: async () => {
            closeAlert();
            try {
              const hr = await getHeaders();
              const hist = await clubApi.get(`/financial/payments/atleta/${atletaId}`, {
                headers: hr,
                params: { page: 1, limit: 100 },
              });
              const idSet = new Set(createdIds.map(String));
              const toPay = (hist.data?.payments || []).filter(
                (p) => idSet.has(String(p._id)) && ['pendiente', 'vencido'].includes(p.estado),
              );
              if (!toPay.length) {
                showAlert('Aviso', 'No se encontraron las cuotas nuevas para pagar.');
                return;
              }
              const nombre = atletaCtx
                ? formatUserName(atletaCtx)
                : '';
              if (toPay.length === 1) openPayModal(toPay[0], atletaCtx);
              else openSelectPayments(toPay, nombre || 'Cuotas adelantadas', atletaCtx ? [atletaCtx] : []);
            } catch {
              showAlert('Error', 'Se crearon las cuotas, pero no se pudo abrir el pago.');
            }
          },
        });
      } else {
        queueAlertAfterModalsClose('Listo', r.data?.message || 'Sin cuotas nuevas.');
      }
    } catch (e) {
      queueAlertAfterModalsClose(
        'Error',
        e.response?.data?.message || 'No se pudieron crear las cuotas.',
      );
    }
  };

  const deleteHistoryPayment = async (payment) => {
    if (!payment?._id) throw new Error('Cuota inválida');
    const h = await getHeaders();
    const r = await clubApi.delete(`/financial/payments/${payment._id}`, { headers: h });
    setHistoryRefresh((k) => k + 1);
    if (tab === 'atletas') reloadPayments?.({ background: true });
    if (tab === 'familias') fetchSiblingsFirstPage?.();
    return r.data;
  };

  const handleRegisterPay = async () => {
    setIsPaying(true);
    try {
      const h = await getHeaders();
      if (bulkPayments.length > 0) {
        if (bulkPayments.length === 1) {
          await clubApi.patch(
            `/financial/payments/${bulkPayments[0]._id}/pay`,
            { metodoPago: payMethod, notasAdmin: payNotes },
            { headers: h },
          );
      showAlert('Éxito', 'Pago registrado correctamente.');
        } else {
          const r = await clubApi.patch(
            '/financial/payments/pay-bulk',
            {
              paymentIds: bulkPayments.map((p) => p._id),
              metodoPago: payMethod,
              notasAdmin: payNotes,
            },
            { headers: h },
          );
          showAlert('Éxito', r.data.message);
        }
        closePayModal();
        await refreshAll();
        setHistoryRefresh((k) => k + 1);
      } else if (selectedPayment) {
        await clubApi.patch(
          `/financial/payments/${selectedPayment._id}/pay`,
          { metodoPago: payMethod, notasAdmin: payNotes },
          { headers: h },
        );
        closePayModal();
        await refreshAll();
        setHistoryRefresh((k) => k + 1);
        showAlert('Éxito', 'Pago registrado correctamente.');
      }
    } catch (e) {
      showAlert('Error', e.response?.data?.message || 'No se pudo registrar.');
    } finally {
      setIsPaying(false);
    }
  };

  const chgMonth = (d) => {
    let m = mes + d;
    let a = anio;
    if (m > 12) {
      m = 1;
      a++;
    }
    if (m < 1) {
      m = 12;
      a--;
    }
    setMes(m);
    setAnio(a);
  };

  const runGenerateMonth = () => {
    setGenSocial(true);
    setGenDeportiva(true);
    setGenerateModalOpen(true);
  };

  const confirmGenerateMonth = async () => {
    if (!genSocial && !genDeportiva) return;
    setGenerateModalOpen(false);
    startPeriodBusy(`Generando cuotas de ${MN[mes - 1]} ${anio}…`);
    try {
      const h = await getHeaders();
      const { data } = await clubApi.post(
        '/financial/payments/generate',
        { mes, anio, incluirSocial: genSocial, incluirDeportiva: genDeportiva },
        { headers: h, timeout: 180000 },
      );
      const st = data?.estadisticas || {};
      const soc = data?.cuotaSocial || {};
      await fetchPayments();
      refresh?.();
      stopPeriodBusy();
      const parts = [];
      if (genDeportiva) {
        parts.push(
          `Deportivas — Creadas: ${st.cuotasCreadas || 0}, Omitidas: ${st.cuotasOmitidas || 0}, Sin plan: ${st.inscripcionesSinPlan || 0}.`,
        );
      }
      if (genSocial) {
        parts.push(
          `Sociales — Creadas: ${soc.cuotasCreadas || 0}, Omitidas: ${soc.cuotasOmitidas || 0}.`,
        );
      }
      showAlert('Listo', parts.join('\n'));
    } catch (e) {
      stopPeriodBusy();
      if (e.code === 'ECONNABORTED') {
        fetchPayments();
        refresh?.();
        showAlert(
          'En proceso',
          'La generación está tardando más de lo normal, pero sigue ejecutándose en el servidor. Actualizá en unos segundos para ver las cuotas.',
        );
        return;
      }
      showAlert('Error', e.response?.data?.message || 'No se pudieron generar las cuotas.');
    }
  };

  const runCheckOverdue = () => {
    setAlertConfig({
      visible: true,
      title: 'Chequear vencidos',
      message: '¿Marcamos como vencidas las cuotas pendientes cuya fecha ya pasó? Si el plan tiene recargo, se aplica.',
      showCancel: true,
      confirmText: 'Chequear',
      onConfirm: async () => {
        setAlertConfig((p) => ({ ...p, visible: false }));
        startPeriodBusy('Chequeando cuotas vencidas…');
        try {
          const h = await getHeaders();
          const { data } = await clubApi.post('/financial/payments/check-overdue', {}, { headers: h });
          await fetchPayments();
          refresh?.();
          stopPeriodBusy();
          showAlert('Listo', data?.message || `Vencidas: ${data?.vencidas || 0}.`);
        } catch (e) {
          stopPeriodBusy();
          showAlert('Error', e.response?.data?.message || 'No se pudo chequear vencidos.');
        }
      },
      onCancel: () => setAlertConfig((p) => ({ ...p, visible: false })),
    });
  };

  const runAvisarMorosos = () => {
    setAlertConfig({
      visible: true,
      title: 'Avisar morosos',
      message:
        'Se enviará un aviso (app + push) a tutores/atletas con cuotas vencidas. Se reenvía aunque ya hayan recibido uno antes.',
      showCancel: true,
      confirmText: 'Avisar',
      onConfirm: async () => {
        setAlertConfig((p) => ({ ...p, visible: false }));
        startPeriodBusy('Enviando avisos a morosos…');
        try {
          const h = await getHeaders();
          const { data } = await clubApi.post(
            '/financial/notifications/send-reminders',
            { force: true, onlyVencidas: true, morosos: true },
            { headers: h },
          );
          stopPeriodBusy();
          showAlert('Listo', data?.message || 'Avisos enviados.');
        } catch (e) {
          stopPeriodBusy();
          showAlert('Error', e.response?.data?.message || 'No se pudieron enviar los avisos.');
        }
      },
      onCancel: () => setAlertConfig((p) => ({ ...p, visible: false })),
    });
  };

  const runReconcileMp = () => {
    setAlertConfig({
      visible: true,
      title: 'Sincronizar Mercado Pago',
      message:
        'Buscamos pagos aprobados en Mercado Pago que todavía figuren como pendientes en el club y los marcamos como pagados.',
      showCancel: true,
      confirmText: 'Sincronizar',
      onConfirm: async () => {
        setAlertConfig((p) => ({ ...p, visible: false }));
        startPeriodBusy('Sincronizando Mercado Pago…');
        try {
          const h = await getHeaders();
          const { data } = await clubApi.post(
            '/mercadopago/reconcile-payments',
            { days: 30 },
            { headers: h },
          );
          await fetchPayments();
          refresh?.();
          stopPeriodBusy();
          showAlert('Listo', data?.message || 'Sincronización terminada.');
        } catch (e) {
          stopPeriodBusy();
          showAlert(
            'Error',
            e.response?.data?.message || 'No se pudo sincronizar con Mercado Pago.',
          );
        }
      },
      onCancel: () => setAlertConfig((p) => ({ ...p, visible: false })),
    });
  };

  const paymentsToPay = bulkPayments.length > 0 ? bulkPayments : selectedPayment ? [selectedPayment] : [];

  const summaryLineLabel = (p) => {
    const meses = [
      'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
      'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
    ];
    const periodo = `${meses[(p.mes || 1) - 1]} ${p.anio}`;
    const plan = p.plan?.nombre || 'Cuota';
    const cat = p.categoria?.nombre ? ` · ${p.categoria.nombre}` : '';
    const aid = String(p.atleta?._id || p.atleta || '');
    const nombre = p.atleta?.nombre
      ? formatUserName(p.atleta)
      : selectNameByAtleta[aid];
    if (nombre) return `${nombre} · ${periodo} · ${plan}${cat}`;
    return `${periodo} · ${plan}${cat}`;
  };

  const renderPayModalContent = () => (
    <>
      <View style={s.modalHeader}>
        <Text style={[s.modalTitle, { color: theme.text }]}>
          {paymentsToPay.length > 1 ? 'Registrar pagos' : 'Registrar Pago'}
          </Text>
        <TouchableOpacity onPress={closePayModal}>
          <Ionicons name="close" size={28} color={theme.icon} />
        </TouchableOpacity>
        </View>

      <PaymentPaySummary
        title={bulkLabel || undefined}
        subtitle={
          paymentsToPay.length > 1
            ? `${paymentsToPay.length} cuotas seleccionadas`
            : undefined
        }
        payments={paymentsToPay}
        getLineLabel={summaryLineLabel}
        theme={theme}
        primaryColor={cc}
        maxListHeight={paymentsToPay.length > 3 ? 220 : 120}
      />
      <Text style={[s.label, { color: theme.textMuted }]}>Método de Pago</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 15 }}>
        {METODOS.map((m) => (
          <TouchableOpacity
            key={m.value}
            style={[
              s.filterChip,
              {
                backgroundColor: payMethod === m.value ? cc : theme.background,
                borderColor: payMethod === m.value ? cc : theme.border,
              },
            ]}
            onPress={() => setPayMethod(m.value)}
          >
            <Ionicons name={m.icon} size={14} color={payMethod === m.value ? '#fff' : cc} style={{ marginRight: 4 }} />
            <Text style={{ color: payMethod === m.value ? '#fff' : theme.text, fontSize: 12 }}>{m.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <Text style={[s.label, { color: theme.textMuted }]}>Notas</Text>
      <TextInput
        style={[s.input, { backgroundColor: theme.background, borderColor: theme.border, color: theme.text }]}
        placeholder="Observaciones"
        placeholderTextColor={theme.textMuted}
        value={payNotes}
        onChangeText={setPayNotes}
      />
      <TouchableOpacity
        style={[s.saveBtn, { backgroundColor: '#10b981' }]}
        onPress={handleRegisterPay}
        disabled={isPaying}
      >
        {isPaying ? (
          <ButtonDotsLoader color={'#fff'} />
        ) : (
          <>
            <Ionicons name="checkmark-circle" size={20} color="#fff" style={{ marginRight: 8 }} />
            <Text style={s.saveBtnTxt}>
              {paymentsToPay.length > 1 ? 'Confirmar pagos' : 'Confirmar Pago'}
            </Text>
          </>
        )}
      </TouchableOpacity>
    </>
  );

  return (
    <SafeAreaView
      style={[
        s.container,
        { backgroundColor: theme.background },
        isWeb && { position: 'relative', overflow: 'visible', zIndex: 0 },
      ]}
      edges={['top']}
    >
      <StatusBar barStyle={isDarkMode ? 'light-content' : 'dark-content'} />
      <AdminScreenHeader
        theme={theme}
        colorMarca={cc}
        kicker="Finanzas"
        title={
          showRevisionHeader
            ? 'Revisión'
            : showPlanesHeader
              ? 'Cuotas deportivas'
              : showCajaHeader
                ? 'Caja'
                : 'Pagos'
        }
        subtitle={
          showRevisionHeader
            ? 'Comprobantes pendientes'
              : showPlanesHeader
              ? 'Cuota deportiva y cuota social'
              : showVencidosHeader
                ? 'Todas las cuotas vencidas'
                : undefined
        }
        onBack={
          showRevisionHeader || showPlanesHeader || showCajaHeader
            ? showCajaHeader
              ? leaveCaja
              : showPlanesHeader
                ? leavePlanes
                : leaveRevision
            : undefined
        }
        rightAccessory={
          showAccionesMenu ? (
          <TouchableOpacity
              style={financeHeader.iconBtn}
              onPress={openMoreMenu}
              accessibilityLabel="Más acciones"
            >
              <Ionicons name="ellipsis-horizontal" size={20} color="#fff" />
              {revisionBadge > 0 && !showRevisionHeader ? (
                <View
                  style={{
                    position: 'absolute',
                    top: 4,
                    right: 4,
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: '#ef4444',
                    borderWidth: 1,
                    borderColor: '#fff',
                  }}
                />
              ) : null}
            </TouchableOpacity>
          ) : undefined
        }
        bottomAccessoryAlign={isWeb ? 'center' : 'right'}
        bottomRightAccessory={
          showMonthNav ? (
            <View style={[financeHeader.monthRow, isWeb && financeHeader.monthRowWeb]}>
              <TouchableOpacity
                style={financeHeader.monthNavBtn}
                onPress={() => chgMonth(-1)}
                accessibilityLabel="Mes anterior"
                hitSlop={8}
              >
                <Ionicons name="chevron-back" size={18} color="#fff" />
              </TouchableOpacity>
              <Text style={[financeHeader.monthNavText, isWeb && financeHeader.monthNavTextWeb]} numberOfLines={1}>
                {MN[mes - 1]} {anio}
              </Text>
              <TouchableOpacity
                style={financeHeader.monthNavBtn}
                onPress={() => chgMonth(1)}
                accessibilityLabel="Mes siguiente"
                hitSlop={8}
              >
                <Ionicons name="chevron-forward" size={18} color="#fff" />
              </TouchableOpacity>
            </View>
          ) : undefined
        }
      />

      {moreOpen && showAccionesMenu
        ? (() => {
            const pick = (action) => {
              setMoreBackdropArmed(false);
              closeMoreMenu();
              // Defer until the acciones Modal finishes closing. Opening Planes/Caja/
              // Revisión while unmounting the pager + Modal was crashing natively.
              const delay = Platform.OS === 'web' ? 80 : 320;
              setTimeout(() => action?.(), delay);
            };
            const accionesMenu = (
              <View style={financeHeader.menuOverlay}>
                <Pressable
                  style={financeHeader.menuBackdrop}
            onPress={() => {
                    // Always capture presses so they don't hit the ⋯ under the overlay;
                    // only dismiss after the arm delay (avoids open-click dismiss).
                    if (!moreBackdropArmed) return;
                    closeMoreMenu();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Cerrar acciones"
                />
                <View
                  style={[
                    financeHeader.menuSheet,
                    isWeb && financeHeader.menuSheetWeb,
                    { backgroundColor: theme.surface },
                  ]}
                >
                  <View style={financeHeader.menuHandle} />
                  <View style={financeHeader.menuHeader}>
                    <TouchableOpacity
                      onPress={closeMoreMenu}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel="Volver"
                      style={[
                        financeHeader.menuBack,
                        {
                          backgroundColor: isDarkMode ? 'rgba(255,255,255,0.08)' : '#f1f5f9',
                        },
                      ]}
                    >
                      <Ionicons name="arrow-back" size={22} color={theme.text} />
                    </TouchableOpacity>
                    <Text style={[financeHeader.menuTitle, { color: theme.text }]} numberOfLines={1}>
                      Acciones
                    </Text>
                  </View>
                  {!showRevisionHeader ? (
                    <TouchableOpacity
                      style={financeHeader.menuItem}
                      onPress={() => pick(openRevision)}
                    >
                      <Ionicons name="document-attach-outline" size={20} color={theme.text} />
                      <Text style={[financeHeader.menuItemTxt, { color: theme.text }]}>Revisión de comprobantes</Text>
                      <BadgeDot count={revisionBadge} />
          </TouchableOpacity>
                  ) : null}
                  {canManageClubFinances && !showPlanesHeader ? (
                    <TouchableOpacity
                      style={financeHeader.menuItem}
                      onPress={() => pick(openPlanes)}
                    >
                      <Ionicons name="document-text-outline" size={20} color={theme.text} />
                      <Text style={[financeHeader.menuItemTxt, { color: theme.text }]}>Cuotas deportivas</Text>
                    </TouchableOpacity>
                  ) : null}
                  {canViewFullFinanzas && !showCajaHeader ? (
                    <TouchableOpacity
                      style={financeHeader.menuItem}
                      onPress={() => pick(openCaja)}
                    >
                      <Ionicons name="cash-outline" size={20} color={theme.text} />
                      <Text style={[financeHeader.menuItemTxt, { color: theme.text }]}>Caja</Text>
                    </TouchableOpacity>
                  ) : null}
                  {canRunPeriodActions && (showCuotaPeriodActions || showVencidosHeader) ? (
                    <View style={[financeHeader.menuDivider, { backgroundColor: theme.border }]} />
                  ) : null}
                  {canRunPeriodActions && showCuotaPeriodActions ? (
                    <>
                      <TouchableOpacity
                        style={financeHeader.menuItem}
                        disabled={periodBusy}
                        onPress={() => pick(runGenerateMonth)}
                      >
                        <Ionicons name="flash-outline" size={20} color={theme.text} />
                        <Text style={[financeHeader.menuItemTxt, { color: theme.text }]}>Generar cuotas del mes</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={financeHeader.menuItem}
                        disabled={periodBusy}
                        onPress={() => pick(runCheckOverdue)}
                      >
                        <Ionicons name="alert-circle-outline" size={20} color={theme.text} />
                        <Text style={[financeHeader.menuItemTxt, { color: theme.text }]}>Chequear vencidos</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={financeHeader.menuItem}
                        disabled={periodBusy}
                        onPress={() => pick(runAvisarMorosos)}
                      >
                        <Ionicons name="notifications-outline" size={20} color={theme.text} />
                        <Text style={[financeHeader.menuItemTxt, { color: theme.text }]}>Avisar morosos</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={financeHeader.menuItem}
                        disabled={periodBusy}
                        onPress={() => pick(runReconcileMp)}
                      >
                        <Ionicons name="sync-outline" size={20} color={theme.text} />
                        <Text style={[financeHeader.menuItemTxt, { color: theme.text }]}>Sincronizar Mercado Pago</Text>
                      </TouchableOpacity>
                    </>
                  ) : null}
                  {canRunPeriodActions && showVencidosHeader && !showCuotaPeriodActions ? (
                    <TouchableOpacity
                      style={financeHeader.menuItem}
                      disabled={periodBusy}
                      onPress={() => pick(runAvisarMorosos)}
                    >
                      <Ionicons name="notifications-outline" size={20} color={theme.text} />
                      <Text style={[financeHeader.menuItemTxt, { color: theme.text }]}>Avisar morosos</Text>
                    </TouchableOpacity>
                  ) : null}
      </View>
              </View>
            );

            // Web: skip RN Modal (click-through / focus quirks). Native: Modal.
            if (isWeb) {
              return <View style={financeHeader.menuHostWeb}>{accionesMenu}</View>;
            }

            return (
              <Modal
                visible
                transparent
                animationType="fade"
                presentationStyle={Platform.OS === 'ios' ? 'overFullScreen' : undefined}
                onRequestClose={closeMoreMenu}
              >
                {accionesMenu}
              </Modal>
            );
          })()
        : null}

      {!hideMainTabs ? (
        <>
          {hideTabSwitcher ? null : (
            <View style={[financeHeader.tabSwitcher, { borderBottomColor: theme.border }]}>
              {mainTabIndex > 0 ? (
                <TouchableOpacity
                  style={[financeHeader.tabArrowBtn, { backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1 }]}
                  onPress={() => goAdjacentTab(-1)}
                  accessibilityLabel="Sección anterior"
                  hitSlop={6}
                >
                  <Ionicons name="chevron-back" size={22} color={theme.text} />
                </TouchableOpacity>
              ) : (
                <View style={financeHeader.tabArrowBtn} />
              )}

              <View style={financeHeader.tabCenter}>
                <Ionicons
                  name={visibleTabs[mainTabIndex]?.icon || 'ellipse-outline'}
                  size={20}
                  color={cc}
                />
                <Text style={[financeHeader.tabCenterLabel, { color: theme.text }]} numberOfLines={1}>
                  {visibleTabs[mainTabIndex]?.label || ''}
                </Text>
                <BadgeDot count={finanzasTabBadge(visibleTabs[mainTabIndex]?.key)} />
              </View>

              {mainTabIndex < visibleTabs.length - 1 ? (
                <TouchableOpacity
                  style={[financeHeader.tabArrowBtn, { backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1 }]}
                  onPress={() => goAdjacentTab(1)}
                  accessibilityLabel="Sección siguiente"
                  hitSlop={6}
                >
                  <Ionicons name="chevron-forward" size={22} color={theme.text} />
                </TouchableOpacity>
              ) : (
                <View style={financeHeader.tabArrowBtn} />
              )}
            </View>
          )}

          <PagerView
            key={visibleTabs.map((t) => t.key).join('-')}
            ref={pagerRef}
            style={{ flex: 1 }}
            initialPage={mainTabIndex}
            onPageSelected={(e) => {
              const next = visibleTabs[e.nativeEvent.position];
              if (next?.key && next.key !== tab) selectMainTab(next.key);
            }}
          >
            {visibleTabs.map((t) => (
              <View key={t.key} style={{ flex: 1 }} collapsable={false}>
                {t.key === 'atletas' ? (
                  <AtletasPagosTab
                    theme={theme}
                    primaryColor={cc}
                    mes={mes}
                    anio={anio}
                    athletes={athletes}
                    isLoadingPay={showPaymentsLoading}
                    isRefreshingPayments={isRefreshingPayments}
                    filtroBusqueda={filtroBusqueda}
                    setFiltroBusqueda={setFiltroBusqueda}
                    filtroEstado={filtroEstado}
                    setFiltroEstado={setFiltroEstado}
                    filtroGrupo={filtroGrupo}
                    setFiltroGrupo={setFiltroGrupo}
                    grupoOptions={grupoFilterOptions}
                    isSearchPending={isSearchPending}
                    refreshing={tabRefreshing}
                    onRefresh={onRefresh}
                    onPay={canRunPeriodActions ? openPayModal : undefined}
                    onSelectPayments={
                      canRunPeriodActions
                        ? (cuotas, subtitle, hijos) =>
                            openSelectPayments(cuotas, subtitle, hijos || [])
                        : undefined
                    }
                    onHistory={openHistory}
                    onAdvance={canRunPeriodActions ? openAdvance : undefined}
                    onPastCuotas={canRunPeriodActions ? openPastCuotas : undefined}
                    hasMorePayments={paymentsHasMore}
                    loadingMorePayments={loadingMorePayments}
                    onLoadMorePayments={loadMorePayments}
                    paymentStats={paymentStats}
                    isLoadingStats={isLoadingStats}
                  />
                ) : null}
                {t.key === 'familias' ? (
                  <FamiliasTab
                    theme={theme}
                    primaryColor={cc}
                    mes={mes}
                    anio={anio}
                    siblings={siblings}
                    isLoading={isLoadingSiblings && siblings.length === 0}
                    isRefreshing={isLoadingSiblings && siblings.length > 0}
                    filtroBusqueda={familiasBusqueda}
                    setFiltroBusqueda={setFamiliasBusqueda}
                    isSearchPending={isFamiliasSearchPending}
                    refreshing={tabRefreshing}
                    onRefresh={onRefresh}
                    hasMoreFamilias={siblingsHasMore}
                    loadingMoreFamilias={loadingMoreSiblings}
                    onLoadMoreFamilias={loadMoreSiblings}
                    globalDiscount={globalFamilyDiscount}
                    globalDiscountInput={globalDiscountInput}
                    onGlobalDiscountChange={(v) => setGlobalDiscountInput(sanitizePctInput(v))}
                    onSaveGlobalDiscount={saveGlobalFamilyDiscount}
                    isSavingGlobalDiscount={isSavingGlobalDiscount}
                    discountInput={discountInput}
                    onDiscountChange={(tutorId, v) =>
                      setDiscountInput({ ...discountInput, [tutorId]: sanitizePctInput(v) })
                    }
                    onApplyDiscount={applyDiscount}
                    onSyncAllDiscounts={() => syncAllFamilyDiscounts('none')}
                    isSyncingDiscounts={isSyncingDiscounts}
                    onPayCuota={canRunPeriodActions ? (p, h) => openPayModal(p, h) : undefined}
                    onSelectPayments={
                      canRunPeriodActions
                        ? (cuotas, subtitle, hijos) =>
                            openSelectPayments(cuotas, subtitle, hijos || [])
                        : undefined
                    }
                    onHistoryAtleta={openHistory}
                    canManageDiscounts={canManageClubFinances}
                  />
                ) : null}
                {t.key === 'nomina' ? (
                  <NominaTab
                    clubData={clubData}
                    theme={theme}
                    primaryColor={cc}
                    getHeaders={getHeaders}
                    showAlert={showAlert}
                    mes={mes}
                    anio={anio}
                    canMutate={canManageClubFinances}
                  />
                ) : null}
                {t.key === 'gastos' ? (
                  <GastosTab
                    clubData={clubData}
                    theme={theme}
                    primaryColor={cc}
                    getHeaders={getHeaders}
                    showAlert={showAlert}
                    mes={mes}
                    anio={anio}
                    canMutate={canManageClubFinances}
                  />
                ) : null}
                {t.key === 'sponsors' ? (
                  <SponsorsTab
                    clubData={clubData}
                    theme={theme}
                    primaryColor={cc}
                    getHeaders={getHeaders}
                    showAlert={showAlert}
                    mes={mes}
                    anio={anio}
                    canMutate={canManageClubFinances}
                  />
                ) : null}
              </View>
            ))}
          </PagerView>
        </>
      ) : null}

      {tab === 'revision' && (
        <ComprobantesReviewTab
          clubData={clubData}
          theme={theme}
          primaryColor={cc}
          getHeaders={getHeaders}
          showAlert={showAlert}
        />
      )}

      {tab === 'planes' && (
        <PlanesTab
          clubData={clubData}
          getHeaders={getHeaders}
          showAlert={showAlert}
          canEditSocialFee={canManageClubFinances}
          theme={theme}
          primaryColor={cc}
          plans={plans}
          isLoadingPlans={isLoadingPlans}
          disciplines={disciplines}
          categories={categories}
          isLoadingStructure={isLoadingStructure}
          refreshing={tabRefreshing}
          onRefresh={onRefresh}
          onCreatePlan={() => openPlanForm(null)}
          onEditPlan={openPlanForm}
          onArchivePlan={deletePlan}
          onReactivatePlan={reactivatePlan}
          onAssignPlan={assignPlan}
          isSavingAssignment={isSavingAssignment}
        />
      )}

      {tab === 'caja' && canViewFullFinanzas ? (
        <CajaTab
          clubData={clubData}
          theme={theme}
          isDarkMode={isDarkMode}
          primaryColor={cc}
          getHeaders={getHeaders}
          showAlert={showAlert}
          mes={mes}
          anio={anio}
        />
      ) : null}

      <SelectPaymentsModal
        visible={selectModalOpen}
        onClose={() => setSelectModalOpen(false)}
        title="Elegir cuotas a pagar"
        subtitle={selectSubtitle}
        payments={selectPaymentsList}
        getPaymentLabel={paymentSelectLabel}
          theme={theme}
          primaryColor={cc}
        onConfirm={confirmSelectedPayments}
        onDismiss={handleNestedModalDismissed}
      />

      <PaymentHistoryModal
        visible={historyModal}
        onClose={() => {
          setHistoryModal(false);
          setHistoryAtleta(null);
        }}
        atleta={historyAtleta}
        getHeaders={getHeaders}
        theme={theme}
        primaryColor={cc}
        refreshKey={historyRefresh}
        onPay={canRunPeriodActions ? (p) => openPayModal(p, historyAtleta) : undefined}
        onSelectPayments={
          canRunPeriodActions
            ? (cuotas, subtitle, hijos) => {
                setHistoryModal(false);
                openSelectPayments(cuotas, subtitle, hijos || (historyAtleta ? [historyAtleta] : []));
              }
            : undefined
        }
        onDeletePayment={canRunPeriodActions ? deleteHistoryPayment : undefined}
        canDelete={canRunPeriodActions}
        onDismiss={handleNestedModalDismissed}
      />

      <AdvancePaymentsModal
        visible={advanceModal}
        onClose={() => {
          setAdvanceModal(false);
          setAdvanceAtleta(null);
        }}
        atleta={advanceAtleta}
        theme={theme}
        primaryColor={cc}
        mes={mes}
        anio={anio}
        getHeaders={getHeaders}
        onConfirm={handleAdvancePayments}
        onDismiss={handleNestedModalDismissed}
      />

      <PastCuotasModal
        visible={pastModal}
        onClose={() => {
          setPastModal(false);
          setPastAtleta(null);
        }}
        atleta={pastAtleta}
        theme={theme}
        primaryColor={cc}
        onConfirm={handlePastCuotas}
        onDismiss={handleNestedModalDismissed}
      />

      <Modal
        visible={payModal}
        animationType="slide"
        transparent
        presentationStyle={Platform.OS === 'ios' ? 'overFullScreen' : undefined}
        onRequestClose={closePayModal}
      >
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <View style={s.modalOverlay}>
            <SafeAreaView
              edges={['bottom']}
              style={[s.modalContent, { backgroundColor: theme.surface, maxHeight: '92%' }]}
            >
              <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                {renderPayModalContent()}
              </ScrollView>
            </SafeAreaView>
            </View>
        </KeyboardAvoidingView>
      </Modal>

      <FormSheet
        visible={planFormVisible}
        onClose={() => setPlanFormVisible(false)}
        title={editingPlan ? 'Editar cuota deportiva' : 'Nueva cuota deportiva'}
        theme={theme}
        isDarkMode={isDarkMode}
      >

              <Text style={[s.label, { color: theme.textMuted }]}>Nombre</Text>
            <TextInput
              style={[s.input, { backgroundColor: theme.background, borderColor: theme.border, color: theme.text }]}
                placeholder="Ej: Cuota deportiva U19"
              placeholderTextColor={theme.textMuted}
                value={planNombre}
                onChangeText={setPlanNombre}
            />

              <Text style={[s.label, { color: theme.textMuted }]}>Monto ($)</Text>
            <TextInput
              style={[s.input, { backgroundColor: theme.background, borderColor: theme.border, color: theme.text }]}
                placeholder="Ej: 15000"
              placeholderTextColor={theme.textMuted}
              keyboardType="numeric"
                value={planMonto}
                onChangeText={setPlanMonto}
              />

              <Text style={[s.label, { color: theme.textMuted }]}>Día de vencimiento (1-28)</Text>
              <TextInput
                style={[s.input, { backgroundColor: theme.background, borderColor: theme.border, color: theme.text }]}
                placeholder="10"
                placeholderTextColor={theme.textMuted}
                keyboardType="number-pad"
                value={planDiaVenc}
                onChangeText={setPlanDiaVenc}
              />

              <Text style={[s.label, { color: theme.textMuted }]}>Recargo por vencimiento (%)</Text>
              <Text style={{ color: theme.textMuted, fontSize: 12, marginBottom: 8, marginLeft: 4, lineHeight: 17 }}>
                Al vencer la cuota, se suma este porcentaje sobre el monto con descuentos ya aplicados.
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 15 }}>
                <TextInput
                  style={[
                    s.input,
                    { flex: 1, marginBottom: 0, backgroundColor: theme.background, borderColor: theme.border, color: theme.text },
                  ]}
                  placeholder="0"
                  placeholderTextColor={theme.textMuted}
                  keyboardType="number-pad"
                  value={planRecargoPct}
                  onChangeText={setPlanRecargoPct}
                />
                <Text style={{ color: theme.textMuted, fontWeight: '700', fontSize: 16, marginLeft: 10 }}>%</Text>
              </View>

            <Text style={[s.label, { color: theme.textMuted }]}>Descripción</Text>
            <TextInput
                style={[
                  s.input,
                  s.textArea,
                  { backgroundColor: theme.background, borderColor: theme.border, color: theme.text },
                ]}
                placeholder="Notas internas del plan"
              placeholderTextColor={theme.textMuted}
              multiline
                value={planDescripcion}
                onChangeText={setPlanDescripcion}
              />

              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 10,
                  marginTop: 4,
                }}
              >
                <View style={{ flex: 1, paddingRight: 12 }}>
                  <Text style={{ color: theme.text, fontWeight: '700' }}>Dar de baja por vencidas</Text>
                  <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 2 }}>
                    Si el socio acumula N cuotas deportivas vencidas de este tipo, pasa a inactivo.
                </Text>
              </View>
                <Switch
                  value={planBajaActiva}
                  onValueChange={setPlanBajaActiva}
                  trackColor={{ true: cc }}
                />
            </View>
              {planBajaActiva ? (
                <>
                  <Text style={[s.label, { color: theme.textMuted }]}>N° de vencidas para baja</Text>
            <TextInput
              style={[s.input, { backgroundColor: theme.background, borderColor: theme.border, color: theme.text }]}
                    keyboardType="number-pad"
                    value={planBajaN}
                    onChangeText={setPlanBajaN}
                    placeholder="3"
              placeholderTextColor={theme.textMuted}
                  />
                </>
              ) : null}

              <TouchableOpacity
                style={[s.saveBtn, { backgroundColor: cc, opacity: isSavingPlan ? 0.6 : 1 }]}
                onPress={savePlan}
                disabled={isSavingPlan}
              >
                {isSavingPlan ? (
                  <ButtonDotsLoader color={'#fff'} />
                ) : (
                  <Text style={s.saveBtnTxt}>{editingPlan ? 'Guardar cambios' : 'Crear cuota deportiva'}</Text>
              )}
            </TouchableOpacity>
      </FormSheet>

      <FormSheet
        visible={generateModalOpen}
        onClose={() => setGenerateModalOpen(false)}
        title="Elegir cuotas a generar"
        theme={theme}
        isDarkMode={isDarkMode}
      >
        <Text style={{ color: theme.textMuted, fontSize: 13, marginBottom: 14, lineHeight: 19 }}>
          Seleccioná qué cuotas generar para {MN[mes - 1]} {anio}. Las que ya están creadas se dejan como están.
        </Text>

        {[
          {
            key: 'social',
            label: 'Cuotas sociales',
            sub: 'Cuota social mensual del club',
            value: genSocial,
            toggle: () => setGenSocial((v) => !v),
          },
          {
            key: 'deportiva',
            label: 'Cuotas deportivas',
            sub: 'Inscripciones activas con plan',
            value: genDeportiva,
            toggle: () => setGenDeportiva((v) => !v),
          },
        ].map((opt) => (
          <TouchableOpacity
            key={opt.key}
            onPress={opt.toggle}
            activeOpacity={0.8}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              paddingVertical: 12,
              paddingHorizontal: 14,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: opt.value ? cc : theme.border,
              backgroundColor: opt.value ? `${cc}14` : theme.background,
              marginBottom: 10,
              gap: 12,
            }}
          >
            <Ionicons
              name={opt.value ? 'checkbox' : 'square-outline'}
              size={22}
              color={opt.value ? cc : theme.textMuted}
            />
            <View style={{ flex: 1 }}>
              <Text style={{ color: theme.text, fontSize: 15, fontWeight: '700' }}>
                {opt.label}
              </Text>
              <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 2 }}>
                {opt.sub}
              </Text>
            </View>
          </TouchableOpacity>
        ))}

        <TouchableOpacity
          style={[
            s.saveBtn,
            {
              backgroundColor: cc,
              marginTop: 8,
              opacity: !genSocial && !genDeportiva ? 0.45 : 1,
            },
          ]}
          onPress={confirmGenerateMonth}
          disabled={!genSocial && !genDeportiva}
        >
          <Text style={s.saveBtnTxt}>Generar</Text>
        </TouchableOpacity>
      </FormSheet>

      <BusyOverlay
        visible={periodBusy}
        title={periodBusyLabel}
        theme={theme}
        color={cc}
      />

      <CustomAlert
        visible={alertConfig.visible}
        title={alertConfig.title}
        message={alertConfig.message}
        showCancel={alertConfig.showCancel}
        isDanger={alertConfig.isDanger}
        confirmText={alertConfig.confirmText}
        onConfirm={alertConfig.onConfirm}
        cancelText={alertConfig.cancelText}
        onCancel={alertConfig.onCancel}
      />
    </SafeAreaView>
  );
}
