import React, { useContext, useCallback, useState, useEffect, useRef, useMemo } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, RefreshControl, StatusBar, Modal, ScrollView, TextInput, Dimensions, KeyboardAvoidingView, Platform, LayoutAnimation, Animated } from 'react-native';
import { USE_NATIVE_DRIVER } from '../../utils/nativeDriver';
import ClubSpinLoader from '../../components/ClubSpinLoader';
import ButtonDotsLoader from '../../components/ButtonDotsLoader';
import ListTopFade from '../../components/ListTopFade';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { ClubContext } from '../../context/ClubContext';
import { ThemeContext } from '../../context/ThemeContext';
import { getToken } from '../../utils/storage';
import { clubApi } from '../../utils/api';
import { includesSearch } from '../../utils/textSearch';
import CustomAlert from '../../components/CustomAlert';
import CoachScreenHeader from '../../components/CoachScreenHeader';
import DesignCard from '../../components/DesignCard';
import WellnessMetricsChart from '../../components/WellnessMetricsChart';
import { seriesFromHistorial, wellnessMetricAverages, wellnessRecordValue } from '../../utils/wellnessHistorial';
import { WELLNESS_METRICS, WELLNESS_CARD_LABELS, WELLNESS_PRE_FIELDS } from '../../constants/wellnessMetrics';
import { isoCalendarDateToDisplay } from '../../utils/dateDisplay';
import { detectMediaKind, mediaKindIcon, downloadMediaFile, openMediaViewer } from '../../utils/mediaUtils';
import { sortEnrollmentsByAtleta, sortUsersByName, formatUserName } from '../../utils/listSort';
import CategoryRosterModal from '../../components/CategoryRosterModal';
import { readScreenCache, useCachedFocusLoad } from '../../hooks/useCachedFocusLoad';
import { useClientInfiniteScroll } from '../../hooks/useClientInfiniteScroll';
import { pickPaginatedRows } from '../../utils/paginatedApi';
import { enableLayoutAnimationsIfNeeded } from '../../utils/layoutAnimation';

enableLayoutAnimationsIfNeeded();

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');
const CHART_WIDTH = Math.min(SCREEN_W - 64, 360);
const WELLNESS_MODAL_HEIGHT = Math.round(SCREEN_H * 0.92);
const WELLNESS_SPARK_W = SCREEN_W - 56;

const DOC_ESTADO_FILTERS = [
  { value: 'revision', label: 'En revisión' },
  { value: '', label: 'Todos' },
  { value: 'aprobado', label: 'Aprobados' },
  { value: 'rechazado', label: 'Rechazados' },
];

function docEstadoStyle(estado) {
  if (estado === 'aprobado') return { label: 'Aprobado', color: '#22c55e' };
  if (estado === 'rechazado') return { label: 'Rechazado', color: '#ef4444' };
  if (estado === 'revision') return { label: 'En revisión', color: '#3b82f6' };
  return { label: 'Pendiente', color: '#f59e0b' };
}

function formatDocDate(iso) {
  try {
    return new Date(iso).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
  } catch {
    return '';
  }
}

function ageRangeHint(cat) {
  if (!cat) return '';
  const min = cat.edadMinima;
  const max = cat.edadMaxima;
  if (min == null && max == null) return 'Sin límite de edad en la categoría.';
  if (min != null && max != null) return `Solo atletas de ${min} a ${max} años.`;
  if (max != null) return `Solo atletas de hasta ${max} años.`;
  return `Solo atletas de ${min} años o más.`;
}

function matchesRosterSearch(enrollment, query) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const a = enrollment?.atleta;
  if (!a) return false;
  const full = (formatUserName(a) || '').toLowerCase();
  const dni = String(a.dni || '').toLowerCase();
  return full.includes(q) || dni.includes(q);
}

const ATHLETE_PANEL_ANIM = LayoutAnimation.create(
  260,
  LayoutAnimation.Types.easeInEaseOut,
  LayoutAnimation.Properties.opacity,
);

/** Fade-in for expanded wellness / asistencias panel. */
function AthletePanelReveal({ children, style }) {
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    opacity.setValue(0);
    Animated.timing(opacity, {
      toValue: 1,
      duration: 240,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [opacity]);
  return <Animated.View style={[style, { opacity }]}>{children}</Animated.View>;
}

export default function CoachCategoryDetailScreen({ navigation, route }) {
  const { categoriaId, nombre, openPlantel, openAlta, openWellness, openDocs } = route.params || {};
  const { clubData } = useContext(ClubContext);
  const { theme, isDarkMode } = useContext(ThemeContext);
  const colorMarca = clubData?.primaryColor || '#3b82f6';
  const rosterCacheKey =
    clubData?.urlIdentifier && categoriaId
      ? `coach-category-detail:${clubData.urlIdentifier}:${categoriaId}`
      : '';

  const [enrollments, setEnrollments] = useState(() => readScreenCache(rosterCacheKey)?.enrollments ?? []);
  const [rosterSearch, setRosterSearch] = useState('');
  const [wellnessHistorial, setWellnessHistorial] = useState(
    () => readScreenCache(rosterCacheKey)?.wellnessHistorial ?? {},
  );
  const [attendanceStats, setAttendanceStats] = useState(
    () => readScreenCache(rosterCacheKey)?.attendanceStats ?? {},
  );
  const [activePanel, setActivePanel] = useState({});
  const [wellnessOpen, setWellnessOpen] = useState(false);
  const [wellnessList, setWellnessList] = useState([]);
  const [wellnessLoading, setWellnessLoading] = useState(false);
  const [userRol, setUserRol] = useState(() => readScreenCache(rosterCacheKey)?.userRol ?? '');

  const [addOpen, setAddOpen] = useState(false);
  const [addSearch, setAddSearch] = useState('');
  const [availableAthletes, setAvailableAthletes] = useState([]);
  const [pickerCategory, setPickerCategory] = useState(null);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [addLoading, setAddLoading] = useState(false);
  const [addSearching, setAddSearching] = useState(false);
  const [submittingRequest, setSubmittingRequest] = useState(false);

  const [historyModal, setHistoryModal] = useState(null);

  const [docOpen, setDocOpen] = useState(false);
  const [docList, setDocList] = useState([]);
  const [docLoading, setDocLoading] = useState(false);
  const [docEstadoFilter, setDocEstadoFilter] = useState('revision');
  const [docAtletaFilter, setDocAtletaFilter] = useState('');
  const [docUserQuery, setDocUserQuery] = useState('');
  const [docPage, setDocPage] = useState(1);
  const [docHasMore, setDocHasMore] = useState(false);
  const [docLoadingMore, setDocLoadingMore] = useState(false);
  const docLoadingMoreRef = useRef(false);
  const [docPendingCount, setDocPendingCount] = useState(
    () => readScreenCache(rosterCacheKey)?.docPendingCount ?? 0,
  );
  const [userId, setUserId] = useState(() => readScreenCache(rosterCacheKey)?.userId ?? '');
  const [reviewingId, setReviewingId] = useState(null);
  const [downloadingDocId, setDownloadingDocId] = useState(null);
  const [rejectModal, setRejectModal] = useState({ visible: false, item: null, motivo: '' });
  const reopenDocAfterViewerRef = useRef(false);

  const [plantelModalOpen, setPlantelModalOpen] = useState(false);
  const [plantelEdicionEstado, setPlantelEdicionEstado] = useState(
    () => readScreenCache(rosterCacheKey)?.plantelEdicionEstado ?? null,
  );

  const [alertConfig, setAlertConfig] = useState({
    visible: false,
    title: '',
    message: '',
    showCancel: false,
    onConfirm: () => {},
    onCancel: () => {},
  });

  const isAdmin = userRol === 'admin_club' || userRol === 'administrativo';

  const showAlert = (title, message, onConfirm, options = {}) => {
    setAlertConfig({
      visible: true,
      title,
      message,
      showCancel: options.showCancel || false,
      onConfirm: onConfirm || (() => setAlertConfig((p) => ({ ...p, visible: false }))),
      onCancel: options.onCancel || (() => setAlertConfig((p) => ({ ...p, visible: false }))),
    });
  };

  const headers = async () => {
    const token = await getToken('userToken');
    return {
      'x-club-identifier': clubData.urlIdentifier,
      Authorization: `Bearer ${token}`,
    };
  };

  const fetchRoster = useCallback(async () => {
    if (!categoriaId) return {};
    const h = await headers();
    const [enrRes, histRes, attRes, docPendingRes, plantelRes, rol, id] = await Promise.all([
      clubApi.get(`/enrollments/categoria/${categoriaId}`, { headers: h }),
      clubApi.get(`/wellness/categoria/${categoriaId}/historial?dias=30`, { headers: h }),
      clubApi.get(`/sessions/categoria/${categoriaId}/asistencia-resumen?dias=90`, { headers: h }).catch(() => ({ data: { porAtleta: {} } })),
      clubApi.get('/requirements/submissions', {
        headers: h,
        params: { categoriaId, estado: 'revision', page: 1, limit: 1 },
      }).catch(() => ({ data: { submissions: [], total: 0 } })),
      clubApi.get(`/categories/${categoriaId}/plantel?metaOnly=true`, { headers: h }).catch(() => ({ data: {} })),
      getToken('userRol'),
      getToken('userId'),
    ]);
    return {
      enrollments: sortEnrollmentsByAtleta(enrRes.data || []),
      plantelEdicionEstado: plantelRes.data?.plantelEdicion?.estado || null,
      wellnessHistorial: histRes.data?.porAtleta || {},
      attendanceStats: attRes.data?.porAtleta || {},
      docPendingCount: docPendingRes.data?.total ?? pickPaginatedRows(docPendingRes.data, 'submissions').length,
      userRol: rol || '',
      userId: id || '',
    };
  }, [categoriaId, clubData?.urlIdentifier]);

  const applyRoster = useCallback((data) => {
    setEnrollments(data.enrollments);
    setPlantelEdicionEstado(data.plantelEdicionEstado);
    setWellnessHistorial(data.wellnessHistorial);
    setAttendanceStats(data.attendanceStats);
    setDocPendingCount(data.docPendingCount);
    setUserRol(data.userRol);
    setUserId(data.userId);
  }, []);

  const { loading, refreshing, onRefresh, reload } = useCachedFocusLoad({
    cacheKey: rosterCacheKey,
    enabled: !!rosterCacheKey,
    fetchData: fetchRoster,
    onFetched: applyRoster,
    onFetchError: (e) => {
      showAlert('Error', e.response?.data?.message || 'No se pudo cargar el plantel.');
    },
  });

  const showInitialLoader = loading && enrollments.length === 0;

  useEffect(() => {
    if (openPlantel && userRol === 'profe' && plantelEdicionEstado === 'delegado_coach') {
      setPlantelModalOpen(true);
    }
  }, [openPlantel, userRol, plantelEdicionEstado]);

  const canCoachDefinePlantel = userRol === 'profe' && plantelEdicionEstado === 'delegado_coach';

  const onCoachPlantelSaved = (data, errorMsg) => {
    if (errorMsg) {
      showAlert('Error', errorMsg);
      return;
    }
    showAlert('Listo', data?.message || 'Plantel de la categoría actualizado.');
    reload({ background: true });
  };

  const searchDebounce = useRef(null);

  const searchAvailable = useCallback(
    async (q) => {
      if (!categoriaId) return;
      setAddSearching(true);
      try {
        const h = await headers();
        const qs = q.trim().length >= 2 ? `?search=${encodeURIComponent(q.trim())}` : '';
        const res = await clubApi.get(
          `/enrollment-requests/categoria/${categoriaId}/disponibles${qs}`,
          { headers: h },
        );
        const data = res.data || {};
        setPickerCategory(data.categoria || null);
        setAvailableAthletes(sortUsersByName(data.atletas || []));
      } catch (e) {
        setPickerCategory(null);
        setAvailableAthletes([]);
      } finally {
        setAddSearching(false);
      }
    },
    [categoriaId, clubData?.urlIdentifier],
  );

  useEffect(() => {
    if (!addOpen) return undefined;
    if (searchDebounce.current) clearTimeout(searchDebounce.current);
    searchDebounce.current = setTimeout(() => searchAvailable(addSearch), 400);
    return () => clearTimeout(searchDebounce.current);
  }, [addSearch, addOpen, searchAvailable]);

  const openAddModal = () => {
    setAddOpen(true);
    setAddSearch('');
    setSelectedIds(new Set());
    setAddLoading(true);
    searchAvailable('').finally(() => setAddLoading(false));
  };

  const toggleSelect = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const submitAddRequest = async () => {
    if (selectedIds.size === 0) {
      showAlert('Atletas', 'Seleccioná al menos un atleta.');
      return;
    }
    setSubmittingRequest(true);
    try {
      const h = await headers();
      await clubApi.post(
        '/enrollment-requests',
        { categoriaId, atletaIds: [...selectedIds] },
        { headers: h },
      );
      setAddOpen(false);
      showAlert(
        'Solicitud enviada',
        'Administración revisará el pedido. Cuando la aprueben, los atletas aparecerán en el plantel.',
      );
    } catch (e) {
      showAlert('Error', e.response?.data?.message || 'No se pudo enviar la solicitud.');
    } finally {
      setSubmittingRequest(false);
    }
  };

  const loadDocSubmissions = useCallback(
    async (estado = docEstadoFilter, atletaId = docAtletaFilter) => {
      if (!categoriaId) return;
      setDocLoading(true);
      try {
        const h = await headers();
        const params = { categoriaId, page: 1, limit: 10 };
        if (estado) params.estado = estado;
        if (atletaId) params.atletaId = atletaId;
        const res = await clubApi.get('/requirements/submissions', { headers: h, params });
        setDocList(pickPaginatedRows(res.data, 'submissions'));
        setDocPage(res.data?.page ?? 1);
        setDocHasMore(Boolean(res.data?.hasMore));
        if (estado === 'revision' && !atletaId) {
          setDocPendingCount(res.data?.total ?? pickPaginatedRows(res.data, 'submissions').length);
        }
      } catch (e) {
        showAlert('Error', e.response?.data?.message || 'No se pudieron cargar las entregas.');
        setDocList([]);
        setDocHasMore(false);
      } finally {
        setDocLoading(false);
      }
    },
    [categoriaId, docEstadoFilter, docAtletaFilter, clubData?.urlIdentifier],
  );

  const loadMoreDocs = useCallback(async () => {
    if (docLoadingMoreRef.current || docLoadingMore || !docHasMore || docLoading || !categoriaId) return;
    docLoadingMoreRef.current = true;
    setDocLoadingMore(true);
    try {
      const h = await headers();
      const params = { categoriaId, page: docPage + 1, limit: 10 };
      if (docEstadoFilter) params.estado = docEstadoFilter;
      if (docAtletaFilter) params.atletaId = docAtletaFilter;
      const res = await clubApi.get('/requirements/submissions', { headers: h, params });
      const rows = pickPaginatedRows(res.data, 'submissions');
      setDocList((prev) => [...prev, ...rows]);
      setDocPage(res.data?.page ?? docPage + 1);
      setDocHasMore(Boolean(res.data?.hasMore));
    } catch (e) {
      showAlert('Error', e.response?.data?.message || 'No se pudieron cargar más entregas.');
    } finally {
      docLoadingMoreRef.current = false;
      setDocLoadingMore(false);
    }
  }, [docLoadingMore, docHasMore, docLoading, categoriaId, docPage, docEstadoFilter, docAtletaFilter, clubData?.urlIdentifier]);

  useFocusEffect(
    useCallback(() => {
      if (!reopenDocAfterViewerRef.current) return;
      reopenDocAfterViewerRef.current = false;
      setDocOpen(true);
      loadDocSubmissions(docEstadoFilter);
    }, [docEstadoFilter, loadDocSubmissions]),
  );

  const openDocModal = () => {
    setDocEstadoFilter('revision');
    setDocAtletaFilter('');
    setDocUserQuery('');
    setDocOpen(true);
    loadDocSubmissions('revision', '');
  };

  const canReviewDoc = useCallback(
    (item) => {
      if (isAdmin) return true;
      const creadoPor = item.requerimiento?.creadoPor;
      if (!creadoPor) return true;
      return String(creadoPor) === String(userId);
    },
    [isAdmin, userId],
  );

  const openDocFile = async (item) => {
    if (!item.fileUrl) {
      showAlert('Archivo', 'Esta entrega no tiene archivo adjunto.');
      return;
    }
    const titulo = item.requerimiento?.titulo || 'Documento';
    const atleta = item.atleta ? formatUserName(item.atleta) : '';
    const title = atleta ? `${titulo} · ${atleta}` : titulo;
    const fileKind = detectMediaKind(item.fileUrl);

    if (fileKind === 'pdf') {
      setDownloadingDocId(item._id);
      try {
        await downloadMediaFile(item.fileUrl, title);
      } catch (e) {
        showAlert('Error', e.message || 'No se pudo descargar el PDF.');
      } finally {
        setDownloadingDocId(null);
      }
      return;
    }

    try {
      reopenDocAfterViewerRef.current = true;
      closeRejectModal();
      setAlertConfig((p) => ({ ...p, visible: false }));
      setDocOpen(false);
      await openMediaViewer(navigation, {
        url: item.fileUrl,
        title,
        viewerRoute: 'CoachMediaViewer',
      });
    } catch (e) {
      reopenDocAfterViewerRef.current = false;
      setDocOpen(true);
      showAlert('Error', e.message || 'No se pudo abrir el recurso.');
    }
  };

  const submitDocReview = async (item, estado, motivoRechazo = '') => {
    setReviewingId(item._id);
    try {
      const h = await headers();
      const res = await clubApi.patch(
        `/requirements/submissions/${item._id}/review`,
        { estado, motivoRechazo },
        { headers: h },
      );
      const updated = res.data;
      setDocList((prev) => {
        if (docEstadoFilter === 'revision') {
          return prev.filter((s) => String(s._id) !== String(item._id));
        }
        return prev.map((s) => (String(s._id) === String(item._id) ? updated : s));
      });
      if (item.estado === 'revision') {
        setDocPendingCount((c) => Math.max(0, c - 1));
      }
    } catch (e) {
      showAlert('Error', e.response?.data?.message || 'No se pudo actualizar la entrega.');
    } finally {
      setReviewingId(null);
    }
  };

  const confirmApproveDoc = (item) => {
    const nombre = formatUserName(item.atleta) || 'el atleta';
    showAlert(
      'Aprobar documento',
      `¿Confirmás la documentación de ${nombre}?`,
      async () => {
        setAlertConfig((p) => ({ ...p, visible: false }));
        await submitDocReview(item, 'aprobado');
      },
      { showCancel: true },
    );
  };

  const confirmRejectDoc = async () => {
    const motivo = rejectModal.motivo.trim();
    if (!motivo) {
      showAlert('Motivo', 'Escribí por qué se rechaza el documento.');
      return;
    }
    const item = rejectModal.item;
    setRejectModal({ visible: false, item: null, motivo: '' });
    await submitDocReview(item, 'rechazado', motivo);
  };

  const closeRejectModal = () => setRejectModal({ visible: false, item: null, motivo: '' });

  const closeDocModal = () => {
    closeRejectModal();
    setAlertConfig((p) => ({ ...p, visible: false }));
    setDocOpen(false);
  };

  const renderRejectOverlay = () => {
    if (!rejectModal.visible) return null;
    return (
      <View style={styles.embeddedRejectHost}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalOverlay}
        >
          <TouchableOpacity style={StyleSheet.absoluteFillObject} activeOpacity={1} onPress={closeRejectModal} />
          <View style={[styles.rejectModalCard, { backgroundColor: theme.surface }]}>
            <Text style={[styles.modalTitle, { color: theme.text }]}>Rechazar documento</Text>
            <Text style={[styles.modalHint, { color: theme.textMuted }]}>
              El atleta verá este motivo y podrá volver a subir el archivo.
            </Text>
            <TextInput
              style={[
                styles.rejectInput,
                { color: theme.text, borderColor: theme.border, backgroundColor: theme.background },
              ]}
              placeholder="Motivo del rechazo..."
              placeholderTextColor={theme.textMuted}
              value={rejectModal.motivo}
              onChangeText={(t) => setRejectModal((p) => ({ ...p, motivo: t }))}
              multiline
              maxLength={400}
            />
            <View style={styles.rejectModalActions}>
              <TouchableOpacity
                style={[styles.rejectModalBtn, { borderColor: theme.border }]}
                onPress={closeRejectModal}
              >
                <Text style={{ color: theme.text, fontWeight: '600' }}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.rejectModalBtn, { backgroundColor: '#ef4444' }]} onPress={confirmRejectDoc}>
                <Text style={{ color: '#fff', fontWeight: '700' }}>Rechazar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    );
  };

  const docUserMatches = useMemo(() => {
    if (!docUserQuery.trim() || docAtletaFilter) return [];
    return enrollments
      .filter((e) => e.atleta?._id && includesSearch(formatUserName(e.atleta), docUserQuery))
      .slice(0, 6);
  }, [docUserQuery, docAtletaFilter, enrollments]);

  const selectedDocUser = useMemo(() => {
    if (!docAtletaFilter) return '';
    const row = enrollments.find((e) => String(e.atleta?._id) === String(docAtletaFilter));
    return row?.atleta ? formatUserName(row.atleta) : 'Usuario';
  }, [docAtletaFilter, enrollments]);

  const openTeamWellness = async () => {
    setWellnessOpen(true);
    setWellnessLoading(true);
    try {
      const h = await headers();
      const res = await clubApi.get(`/wellness/equipo/${categoriaId}`, { headers: h });
      setWellnessList(res.data || []);
    } catch (e) {
      showAlert('Error', e.response?.data?.message || 'No se pudo cargar el wellness del día.');
    } finally {
      setWellnessLoading(false);
    }
  };

  useEffect(() => {
    if (showInitialLoader) return;
    if (openAlta) {
      openAddModal();
      navigation.setParams?.({ openAlta: undefined });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openAlta, showInitialLoader]);

  useEffect(() => {
    if (showInitialLoader) return;
    if (openWellness) {
      openTeamWellness();
      navigation.setParams?.({ openWellness: undefined });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openWellness, showInitialLoader]);

  useEffect(() => {
    if (showInitialLoader) return;
    if (openDocs) {
      openDocModal();
      navigation.setParams?.({ openDocs: undefined });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openDocs, showInitialLoader]);

  const seriesFor = (atletaId) => seriesFromHistorial(wellnessHistorial[String(atletaId)]);

  const filteredEnrollments = useMemo(
    () => enrollments.filter((e) => matchesRosterSearch(e, rosterSearch)),
    [enrollments, rosterSearch],
  );

  const {
    visibleItems: visibleEnrollments,
    onEndReached: onEndReachedAthletes,
    onEndReachedThreshold,
    ListFooterComponent: athletesListFooter,
  } = useClientInfiniteScroll(filteredEnrollments, {
    pageSize: 20,
    resetKey: rosterSearch,
    colorMarca,
    theme,
  });

  const renderAttendanceSummary = (atletaId) => {
    const st = attendanceStats[String(atletaId)] || { presente: 0, tarde: 0, ausente: 0, total: 0, asistenciaPct: null };
    return (
      <View style={styles.attendanceRow}>
        <View style={styles.attendanceChip}>
          <Text style={[styles.attendanceLbl, { color: theme.textMuted }]}>Presente</Text>
          <Text style={[styles.attendanceVal, { color: '#22c55e' }]}>{st.presente}</Text>
        </View>
        <View style={styles.attendanceChip}>
          <Text style={[styles.attendanceLbl, { color: theme.textMuted }]}>Tarde</Text>
          <Text style={[styles.attendanceVal, { color: '#f59e0b' }]}>{st.tarde}</Text>
        </View>
        <View style={styles.attendanceChip}>
          <Text style={[styles.attendanceLbl, { color: theme.textMuted }]}>Ausente</Text>
          <Text style={[styles.attendanceVal, { color: '#ef4444' }]}>{st.ausente}</Text>
        </View>
        {st.total > 0 ? (
          <View style={styles.attendanceChip}>
            <Text style={[styles.attendanceLbl, { color: theme.textMuted }]}>% asist.</Text>
            <Text style={[styles.attendanceVal, { color: theme.text }]}>{st.asistenciaPct}%</Text>
          </View>
        ) : null}
      </View>
    );
  };

  const athletePanels = useMemo(() => {
    const panels = [
      { key: 'wellness', label: 'Wellness', shortLabel: 'Well.', icon: 'pulse-outline' },
      { key: 'asistencias', label: 'Asistencias', shortLabel: 'Asist.', icon: 'checkbox-outline' },
    ];
    if (userRol !== 'psicologo') {
      panels.splice(1, 0, {
        key: 'mediciones',
        label: userRol === 'nutricionista' ? 'Mediciones' : 'Medición',
        shortLabel: 'Med.',
        icon: 'analytics-outline',
      });
    }
    return panels;
  }, [userRol]);

  const openAthleteMeasurement = useCallback(
    (atleta) => {
      navigation.navigate('CoachMeasurement', {
        atletaId: atleta._id,
        atletaNombre: formatUserName(atleta),
        initialTab: 'historial',
      });
    },
    [navigation],
  );

  const setAthletePanel = useCallback((aid, key) => {
    LayoutAnimation.configureNext(ATHLETE_PANEL_ANIM);
    setActivePanel((p) => {
      if (p[aid] === key) {
        const next = { ...p };
        delete next[aid];
        return next;
      }
      return { ...p, [aid]: key };
    });
  }, []);

  const renderAthlete = ({ item }) => {
    const a = item.atleta;
    if (!a) return null;
    const aid = String(a._id);
    const series = seriesFor(a._id);
    const wellnessAvgs = wellnessMetricAverages(series);
    const avgByKey = Object.fromEntries(wellnessAvgs.map((m) => [m.key, m]));
    const panel = activePanel[aid];

    return (
      <DesignCard theme={theme} isDarkMode={isDarkMode} accent={colorMarca} contentStyle={styles.cardInner}>
        <View style={styles.cardHeader}>
          <View style={styles.cardTitleBlock}>
            <Text style={[styles.athName, { color: theme.text }]} numberOfLines={2}>
              {formatUserName(a)}
            </Text>
          </View>
          <View style={styles.tabRow}>
            {athletePanels.map((tab) => {
              const selected = panel === tab.key;
              return (
                <TouchableOpacity
                  key={tab.key}
                  style={[
                    styles.tabBtn,
                    {
                      borderColor: selected ? colorMarca : theme.border,
                      backgroundColor: selected ? `${colorMarca}18` : theme.background,
                    },
                  ]}
                  onPress={() => {
                    if (tab.key === 'mediciones') {
                      openAthleteMeasurement(a);
                      return;
                    }
                    setAthletePanel(aid, tab.key);
                  }}
                  accessibilityLabel={tab.label}
                >
                  <Ionicons name={tab.icon} size={14} color={selected ? colorMarca : theme.textMuted} />
                  <Text
                    style={[styles.tabBtnTxt, { color: selected ? colorMarca : theme.textMuted }]}
                    numberOfLines={1}
                  >
                    {tab.shortLabel}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {!panel ? (
          <Text style={[styles.panelHint, { color: theme.textMuted, marginBottom: 0 }]}>
            Elegí Wellness, Medición o Asistencias para ver el detalle.
          </Text>
        ) : null}

        {panel === 'wellness' ? (
          <AthletePanelReveal style={styles.panelBlock}>
            <TouchableOpacity
              style={styles.sparkWrap}
              onPress={() =>
                setHistoryModal({
                  atletaId: a._id,
                  nombre: formatUserName(a),
                  series,
                })
              }
            >
              <Text style={[styles.sparkLabel, { color: theme.textMuted }]}>
                Promedios wellness (30 días) · tocar para gráfico
              </Text>
              <View style={styles.wellnessAvgRow}>
                {WELLNESS_METRICS.map((def) => {
                  const m = avgByKey[def.key];
                  const hasData = !!m;
                  return (
                    <View
                      key={def.key}
                      style={[
                        styles.wellnessAvgChip,
                        {
                          backgroundColor: theme.background,
                          borderColor: theme.border,
                          borderTopColor: def.color,
                          borderTopWidth: 2,
                        },
                      ]}
                    >
                      <Text style={[styles.wellnessAvgLbl, { color: theme.textMuted }]} numberOfLines={1}>
                        {WELLNESS_CARD_LABELS[def.key] || def.label}
                      </Text>
                      <Text style={[styles.wellnessAvgVal, { color: hasData ? theme.text : theme.textMuted }]}>
                        {hasData ? m.display : '—'}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.panelActionBtn, { borderColor: colorMarca }]}
              onPress={() =>
                navigation.navigate('CoachWellness', {
                  atletaId: a._id,
                  atletaNombre: formatUserName(a),
                  categoriaId,
                })
              }
            >
              <Text style={{ color: colorMarca, fontWeight: '700' }}>Abrir wellness</Text>
            </TouchableOpacity>
          </AthletePanelReveal>
        ) : null}

        {panel === 'asistencias' ? (
          <AthletePanelReveal style={styles.panelBlock}>
            {renderAttendanceSummary(a._id)}
            <Text style={[styles.panelHint, { color: theme.textMuted }]}>
              Resumen de los últimos 90 días. Se actualiza al guardar asistencia en cada sesión.
            </Text>
          </AthletePanelReveal>
        ) : null}
      </DesignCard>
    );
  };

  const rootAlert = (
    <CustomAlert
      visible={alertConfig.visible}
      title={alertConfig.title}
      message={alertConfig.message}
      showCancel={alertConfig.showCancel}
      onConfirm={alertConfig.onConfirm}
      onCancel={alertConfig.onCancel}
    />
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.background }]} edges={['top']}>
      <StatusBar barStyle={isDarkMode ? 'light-content' : 'dark-content'} />

      <CategoryRosterModal
        visible={plantelModalOpen}
        onClose={() => setPlantelModalOpen(false)}
        categoryId={categoriaId}
        getHeaders={headers}
        theme={theme}
        colorMarca={colorMarca}
        canDelegateToCoach={false}
        coachOnly
        onSaved={onCoachPlantelSaved}
      />

      <CoachScreenHeader
        colorMarca={colorMarca}
        theme={theme}
        kicker="Categoría"
        title={nombre || 'Plantel'}
        subtitle={
          enrollments.length
            ? `${enrollments.length} atleta${enrollments.length === 1 ? '' : 's'} · ${clubData?.nombre || ''}`
            : clubData?.nombre || 'Tu club'
        }
        onBack={() => navigation.goBack()}
      />

      {canCoachDefinePlantel ? (
        <TouchableOpacity
          style={[styles.plantelBanner, { backgroundColor: '#f59e0b18', borderColor: '#f59e0b' }]}
          onPress={() => setPlantelModalOpen(true)}
        >
          <Ionicons name="alert-circle-outline" size={22} color="#f59e0b" />
          <View style={{ flex: 1, marginLeft: 10 }}>
            <Text style={{ color: theme.text, fontWeight: '800' }}>Armá el plantel de la categoría</Text>
            <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 4 }}>
              El administrador te pidió elegir quiénes integran esta categoría.
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color="#f59e0b" />
        </TouchableOpacity>
      ) : null}

      {!showInitialLoader ? (
        <View style={[styles.rosterSearchWrap, { borderColor: theme.border, backgroundColor: theme.surface }]}>
          <Ionicons name="search-outline" size={20} color={theme.textMuted} style={styles.rosterSearchIcon} />
          <TextInput
            style={[styles.rosterSearchInput, { color: theme.text }]}
            placeholder="Buscar atleta por nombre o DNI…"
            placeholderTextColor={theme.textMuted}
            value={rosterSearch}
            onChangeText={setRosterSearch}
            autoCapitalize="words"
            autoCorrect={false}
            clearButtonMode="while-editing"
          />
          {rosterSearch.length > 0 ? (
            <TouchableOpacity
              onPress={() => setRosterSearch('')}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="close-circle" size={20} color={theme.textMuted} />
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}

      <View style={{ flex: 1 }}>
      {showInitialLoader ? (
        <ClubSpinLoader size={40} style={{ marginTop: 24 }} />
      ) : (
        <FlatList
          style={{ flex: 1 }}
          data={visibleEnrollments}
          keyExtractor={(item) => item._id}
          renderItem={renderAthlete}
          contentContainerStyle={styles.listPad}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colorMarca} />}
          onEndReached={onEndReachedAthletes}
          onEndReachedThreshold={onEndReachedThreshold}
          ListFooterComponent={athletesListFooter}
          ListEmptyComponent={
            <Text style={[styles.empty, { color: theme.textMuted }]}>
              {rosterSearch.trim()
                ? 'No hay atletas que coincidan con la búsqueda.'
                : 'No hay atletas activos. Pedí el alta a administración con el botón de arriba.'}
            </Text>
          }
        />
      )}
      <ListTopFade color={theme.background} />
      </View>

      <Modal visible={addOpen} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { backgroundColor: theme.surface }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: theme.text }]}>Solicitar atletas</Text>
              <TouchableOpacity onPress={() => setAddOpen(false)}>
                <Ionicons name="close" size={26} color={theme.text} />
              </TouchableOpacity>
            </View>
            <Text style={[styles.modalHint, { color: theme.textMuted }]}>
              Elegí atletas que no están en la categoría. Administración debe aprobar la solicitud.
            </Text>
            <Text style={[styles.ageHint, { color: colorMarca }]}>
              {ageRangeHint(pickerCategory)}
            </Text>
            <TextInput
              style={[styles.search, { color: theme.text, borderColor: theme.border, backgroundColor: theme.background }]}
              placeholder="Buscar por nombre, DNI o email…"
              placeholderTextColor={theme.textMuted}
              value={addSearch}
              onChangeText={setAddSearch}
            />
            {addLoading || addSearching ? (
              <ClubSpinLoader size={40} style={{ marginVertical: 16 }} />
            ) : (
              <ScrollView style={{ maxHeight: 280 }}>
                {availableAthletes.length === 0 ? (
                  <Text style={{ color: theme.textMuted, padding: 12 }}>
                    {addSearch.trim().length >= 2
                      ? 'Sin resultados para esta búsqueda.'
                      : 'No hay atletas disponibles para agregar.'}
                  </Text>
                ) : (
                  availableAthletes.map((u) => {
                    const sel = selectedIds.has(u._id);
                    const nac = isoCalendarDateToDisplay(u.fechaNacimiento);
                    const edadTxt = u.edad != null ? `${u.edad} años` : null;
                    const blocked = u.seleccionable === false;
                    return (
                      <TouchableOpacity
                        key={u._id}
                        style={[
                          styles.pickRow,
                          {
                            borderColor: theme.border,
                            backgroundColor: sel ? colorMarca + '15' : 'transparent',
                            opacity: blocked ? 0.45 : 1,
                          },
                        ]}
                        disabled={blocked}
                        onPress={() => toggleSelect(u._id)}
                      >
                        <Ionicons
                          name={sel ? 'checkbox' : 'square-outline'}
                          size={22}
                          color={sel ? colorMarca : theme.textMuted}
                        />
                        <View style={{ marginLeft: 10, flex: 1 }}>
                          <Text style={{ color: theme.text, fontWeight: '700' }}>
                            {formatUserName(u)}
                          </Text>
                          <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 2 }}>
                            {[nac ? `Nac. ${nac}` : null, edadTxt, u.dni ? `DNI ${u.dni}` : null]
                              .filter(Boolean)
                              .join(' · ')}
                          </Text>
                          {u.mayorEdadMaxima ? (
                            <Text style={{ color: '#ef4444', fontSize: 11, fontWeight: '700', marginTop: 4 }}>
                              Supera la edad máxima
                            </Text>
                          ) : null}
                          {u.menorEdadMinima ? (
                            <Text style={{ color: '#d97706', fontSize: 11, fontWeight: '700', marginTop: 4 }}>
                              Menor a la edad mínima
                            </Text>
                          ) : null}
                          {u.sinNacimiento ? (
                            <Text style={{ color: '#ef4444', fontSize: 11, fontWeight: '700', marginTop: 4 }}>
                              Falta fecha de nacimiento
                            </Text>
                          ) : null}
                        </View>
                      </TouchableOpacity>
                    );
                  })
                )}
              </ScrollView>
            )}
            <TouchableOpacity
              style={[styles.submitReq, { backgroundColor: colorMarca, opacity: submittingRequest ? 0.7 : 1 }]}
              disabled={submittingRequest}
              onPress={submitAddRequest}
            >
              {submittingRequest ? (
                <ButtonDotsLoader color={'#fff'} />
              ) : (
                <Text style={styles.submitReqTxt}>
                  Enviar solicitud ({selectedIds.size})
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={wellnessOpen} animationType="slide" transparent statusBarTranslucent>
        <View style={styles.wellnessOverlay}>
          <TouchableOpacity
            style={styles.wellnessBackdrop}
            activeOpacity={1}
            onPress={() => setWellnessOpen(false)}
          />
          <View
            style={[
              styles.wellnessSheet,
              { backgroundColor: theme.background, height: WELLNESS_MODAL_HEIGHT },
            ]}
          >
            <View style={[styles.wellnessHero, { backgroundColor: colorMarca }]}>
              <View style={styles.wellnessHeroTop}>
                <View style={styles.wellnessHeroIcon}>
                  <Ionicons name="pulse" size={28} color="#fff" />
                </View>
                <TouchableOpacity
                  style={styles.wellnessCloseBtn}
                  onPress={() => setWellnessOpen(false)}
                  hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                >
                  <Ionicons name="close" size={22} color="#fff" />
                </TouchableOpacity>
              </View>
              <Text style={styles.wellnessHeroTitle}>Wellness del equipo</Text>
              <Text style={styles.wellnessHeroSub}>
                {nombre || 'Categoría'} · reportes de hoy
              </Text>
              {!wellnessLoading ? (
                <View style={styles.wellnessHeroBadge}>
                  <Text style={styles.wellnessHeroBadgeTxt}>
                    {wellnessList.length} registro{wellnessList.length === 1 ? '' : 's'}
                  </Text>
                </View>
              ) : null}
            </View>

            {wellnessLoading ? (
              <View style={styles.wellnessLoadingBox}>
                <ClubSpinLoader size={64} />
                <Text style={[styles.wellnessLoadingTxt, { color: theme.textMuted }]}>
                  Cargando reportes…
                </Text>
              </View>
            ) : (
              <ScrollView
                style={styles.wellnessScroll}
                contentContainerStyle={styles.wellnessScrollContent}
                showsVerticalScrollIndicator={false}
              >
                {wellnessList.length === 0 ? (
                  <View style={[styles.wellnessEmpty, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                    <Ionicons name="fitness-outline" size={48} color={theme.textMuted} />
                    <Text style={[styles.wellnessEmptyTitle, { color: theme.text }]}>Sin reportes hoy</Text>
                    <Text style={[styles.wellnessEmptySub, { color: theme.textMuted }]}>
                      Cuando el plantel cargue wellness pre o post, vas a verlo acá con su historial.
                    </Text>
                  </View>
                ) : (
                  wellnessList.map((w) => {
                    const aid = w.atleta?._id;
                    const hist = aid ? seriesFor(aid) : [];
                    const isPost = w.tipo === 'post';
                    return (
                      <DesignCard
                        key={w._id}
                        theme={theme}
                        isDarkMode={isDarkMode}
                        accent={isPost ? '#f59e0b' : colorMarca}
                        contentStyle={styles.wellnessCardInner}
                      >
                        <View style={styles.wellnessCardHead}>
                          <Text style={[styles.wellnessAthName, { color: theme.text }]}>
                            {formatUserName(w.atleta)}
                          </Text>
                          <View
                            style={[
                              styles.wellnessTipoPill,
                              { backgroundColor: isPost ? '#f59e0b22' : colorMarca + '22' },
                            ]}
                          >
                            <Text
                              style={{
                                color: isPost ? '#d97706' : colorMarca,
                                fontWeight: '800',
                                fontSize: 11,
                                textTransform: 'uppercase',
                              }}
                            >
                              {isPost ? 'Post' : 'Pre'}
                            </Text>
                          </View>
                        </View>

                        <View style={styles.wellnessMetricsRow}>
                          {isPost ? (
                            <View style={[styles.wellnessMetric, { backgroundColor: theme.background }]}>
                              <Text style={[styles.wellnessMetricLbl, { color: theme.textMuted }]}>RPE</Text>
                              <Text style={[styles.wellnessMetricVal, { color: theme.text }]}>
                                {w.rpe ?? '—'}
                              </Text>
                            </View>
                          ) : (
                            WELLNESS_PRE_FIELDS.map((f) => {
                              const val = wellnessRecordValue(w, f.key);
                              return (
                                <View
                                  key={f.key}
                                  style={[styles.wellnessMetric, { backgroundColor: theme.background }]}
                                >
                                  <Text style={[styles.wellnessMetricLbl, { color: theme.textMuted }]}>{f.label}</Text>
                                  <Text style={[styles.wellnessMetricVal, { color: theme.text }]}>
                                    {val ?? '—'}
                                  </Text>
                                </View>
                              );
                            })
                          )}
                        </View>

                        <View style={[styles.wellnessChartBox, { backgroundColor: theme.background, borderColor: theme.border }]}>
                          <Text style={[styles.wellnessChartLbl, { color: theme.textMuted }]}>
                            Tendencia 30 días por métrica
                          </Text>
                          <WellnessMetricsChart
                            series={hist}
                            width={WELLNESS_SPARK_W}
                            height={120}
                            theme={theme}
                            colorMarca={colorMarca}
                            compact
                            showLegend
                          />
                        </View>
                      </DesignCard>
                    );
                  })
                )}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      <Modal visible={docOpen} animationType="slide" transparent statusBarTranslucent>
        <View style={styles.wellnessOverlay}>
          <TouchableOpacity style={styles.wellnessBackdrop} activeOpacity={1} onPress={closeDocModal} />
          <View
            style={[
              styles.wellnessSheet,
              { backgroundColor: theme.background, height: WELLNESS_MODAL_HEIGHT },
            ]}
          >
            <View style={[styles.wellnessHero, { backgroundColor: colorMarca }]}>
              <View style={styles.wellnessHeroTop}>
                <View style={styles.wellnessHeroIcon}>
                  <Ionicons name="document-attach" size={28} color="#fff" />
                </View>
                <TouchableOpacity
                  style={styles.wellnessCloseBtn}
                  onPress={closeDocModal}
                  hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                >
                  <Ionicons name="close" size={22} color="#fff" />
                </TouchableOpacity>
              </View>
              <Text style={styles.wellnessHeroTitle}>Documentación enviada</Text>
              <Text style={styles.wellnessHeroSub}>
                {nombre || 'Categoría'} · aprobá o rechazá lo que subieron los atletas
              </Text>
              {!docLoading ? (
                <View style={styles.wellnessHeroBadge}>
                  <Text style={styles.wellnessHeroBadgeTxt}>
                    {docPendingCount} pendiente{docPendingCount === 1 ? '' : 's'} de revisión
                  </Text>
                </View>
              ) : null}
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.docFilterScroll}
              contentContainerStyle={styles.docFilterContent}
            >
              {DOC_ESTADO_FILTERS.map((f) => {
                const active = docEstadoFilter === f.value;
                return (
                  <TouchableOpacity
                    key={f.value || 'all'}
                    style={[
                      styles.docFilterChip,
                      {
                        borderColor: active ? colorMarca : theme.border,
                        backgroundColor: active ? colorMarca + '18' : theme.surface,
                      },
                    ]}
                    onPress={() => {
                      setDocEstadoFilter(f.value);
                      loadDocSubmissions(f.value);
                    }}
                  >
                    <Text
                      style={{
                        color: active ? colorMarca : theme.text,
                        fontWeight: '700',
                        fontSize: 13,
                        lineHeight: 18,
                      }}
                    >
                      {f.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <View style={styles.docUserFilter}>
              <View
                style={[
                  styles.docUserField,
                  { borderColor: theme.border, backgroundColor: theme.surface },
                ]}
              >
                <Ionicons name="search" size={16} color={theme.textMuted} />
                <TextInput
                  value={docAtletaFilter ? selectedDocUser : docUserQuery}
                  onChangeText={(text) => {
                    if (docAtletaFilter) return;
                    setDocUserQuery(text);
                  }}
                  editable={!docAtletaFilter}
                  placeholder="Buscar usuario"
                  placeholderTextColor={theme.textMuted}
                  style={[styles.docUserInput, { color: theme.text }]}
                />
                {docAtletaFilter ? (
                  <TouchableOpacity
                    onPress={() => {
                      setDocAtletaFilter('');
                      setDocUserQuery('');
                      loadDocSubmissions(docEstadoFilter, '');
                    }}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="close-circle" size={18} color={theme.textMuted} />
                  </TouchableOpacity>
                ) : null}
              </View>
              {docUserMatches.map((row) => (
                <TouchableOpacity
                  key={String(row.atleta._id)}
                  style={[styles.docUserOption, { borderColor: theme.border, backgroundColor: theme.surface }]}
                  onPress={() => {
                    const id = String(row.atleta._id);
                    setDocAtletaFilter(id);
                    setDocUserQuery('');
                    loadDocSubmissions(docEstadoFilter, id);
                  }}
                >
                  <Text style={{ color: theme.text, fontWeight: '600' }}>{formatUserName(row.atleta)}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {docLoading ? (
              <View style={styles.wellnessLoadingBox}>
                <ClubSpinLoader size={64} />
              </View>
            ) : (
              <ScrollView
                style={styles.wellnessScroll}
                contentContainerStyle={styles.wellnessScrollContent}
                showsVerticalScrollIndicator={false}
                scrollEventThrottle={200}
                onScroll={({ nativeEvent }) => {
                  const { layoutMeasurement, contentOffset, contentSize } = nativeEvent;
                  if (layoutMeasurement.height + contentOffset.y >= contentSize.height - 120) {
                    loadMoreDocs();
                  }
                }}
              >
                {docList.length === 0 ? (
                  <View style={[styles.wellnessEmpty, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                    <Ionicons name="documents-outline" size={48} color={theme.textMuted} />
                    <Text style={[styles.wellnessEmptyTitle, { color: theme.text }]}>Sin entregas</Text>
                    <Text style={[styles.wellnessEmptySub, { color: theme.textMuted }]}>
                      No hay documentos con este filtro para esta categoría.
                    </Text>
                  </View>
                ) : (
                  docList.map((item) => {
                    const st = docEstadoStyle(item.estado);
                    const kind = detectMediaKind(item.fileUrl);
                    const busy = reviewingId === item._id;
                    const fileBusy = downloadingDocId === item._id;
                    const isPdf = kind === 'pdf';
                    const canReview = canReviewDoc(item) && item.estado === 'revision';
                    const DocMain = isPdf ? View : TouchableOpacity;
                    const docMainProps = isPdf
                      ? { style: styles.docReviewMain }
                      : { style: styles.docReviewMain, onPress: () => openDocFile(item), activeOpacity: 0.85 };
                    return (
                      <DesignCard
                        key={item._id}
                        theme={theme}
                        isDarkMode={isDarkMode}
                        accent={st.color}
                        contentStyle={styles.docReviewCardInner}
                        footer={
                          <View style={styles.docReviewActions}>
                            <TouchableOpacity
                              style={[styles.docViewBtn, { borderColor: theme.border, opacity: fileBusy ? 0.65 : 1 }]}
                              onPress={() => openDocFile(item)}
                              disabled={fileBusy}
                            >
                              {fileBusy ? (
                                <ClubSpinLoader size={26} />
                              ) : (
                                <>
                                  <Ionicons
                                    name={isPdf ? 'download-outline' : 'eye-outline'}
                                    size={16}
                                    color={theme.text}
                                  />
                                  <Text style={{ color: theme.text, fontWeight: '600', fontSize: 12, marginLeft: 4 }}>
                                    {isPdf ? 'Descargar' : 'Ver'}
                                  </Text>
                                </>
                              )}
                            </TouchableOpacity>
                            {canReview ? (
                              <>
                                <TouchableOpacity
                                  style={[styles.docApproveBtn, { opacity: busy ? 0.6 : 1 }]}
                                  onPress={() => confirmApproveDoc(item)}
                                  disabled={busy}
                                >
                                  {busy ? (
                                    <ButtonDotsLoader color={'#fff'} />
                                  ) : (
                                    <>
                                      <Ionicons name="checkmark-circle-outline" size={16} color="#fff" />
                                      <Text style={styles.docActionTxt}>Aprobar</Text>
                                    </>
                                  )}
                                </TouchableOpacity>
                                <TouchableOpacity
                                  style={[styles.docRejectBtn, { opacity: busy ? 0.6 : 1 }]}
                                  onPress={() => setRejectModal({ visible: true, item, motivo: '' })}
                                  disabled={busy}
                                >
                                  <Ionicons name="close-circle-outline" size={16} color="#ef4444" />
                                  <Text style={[styles.docActionTxt, { color: '#ef4444' }]}>Rechazar</Text>
                                </TouchableOpacity>
                              </>
                            ) : item.estado === 'revision' && !canReviewDoc(item) ? (
                              <Text style={[styles.docReadOnly, { color: theme.textMuted }]}>
                                Solo quien lo solicitó puede revisar
                              </Text>
                            ) : null}
                          </View>
                        }
                      >
                        <DocMain {...docMainProps}>
                          <View style={[styles.docReviewIcon, { backgroundColor: colorMarca + '18' }]}>
                            <Ionicons name={mediaKindIcon(kind)} size={22} color={colorMarca} />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.docReviewTitle, { color: theme.text }]} numberOfLines={2}>
                              {item.requerimiento?.titulo || 'Documento'}
                            </Text>
                            <Text style={[styles.docReviewSub, { color: theme.textMuted }]}>
                              {formatUserName(item.atleta)}
                            </Text>
                            <Text style={[styles.docReviewMeta, { color: theme.textMuted }]}>
                              {formatDocDate(item.updatedAt || item.createdAt)}
                            </Text>
                            {item.estado === 'rechazado' && item.motivoRechazo ? (
                              <Text style={styles.docRejectReason} numberOfLines={2}>
                                {item.motivoRechazo}
                              </Text>
                            ) : null}
                          </View>
                          <View style={[styles.docEstadoBadge, { backgroundColor: st.color + '22' }]}>
                            <Text style={{ color: st.color, fontWeight: '800', fontSize: 11 }}>{st.label}</Text>
                          </View>
                        </DocMain>
                      </DesignCard>
                    );
                  })
                )}
                {docLoadingMore ? <ClubSpinLoader size={40} style={{ marginVertical: 16 }} /> : null}
              </ScrollView>
            )}
          </View>
        </View>
        {renderRejectOverlay()}
      </Modal>

      <Modal visible={!!historyModal} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { backgroundColor: theme.surface }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: theme.text }]} numberOfLines={1}>
                {historyModal?.nombre}
              </Text>
              <TouchableOpacity onPress={() => setHistoryModal(null)}>
                <Ionicons name="close" size={26} color={theme.text} />
              </TouchableOpacity>
            </View>
            <Text style={[styles.modalHint, { color: theme.textMuted }]}>
              Historial wellness — últimos 30 días (cada línea es una métrica)
            </Text>
            <ScrollView style={{ maxHeight: WELLNESS_MODAL_HEIGHT * 0.55 }} showsVerticalScrollIndicator={false}>
              <WellnessMetricsChart
                series={historyModal?.series || []}
                width={CHART_WIDTH}
                height={220}
                colorMarca={colorMarca}
                theme={theme}
                showLegend
              />
            </ScrollView>
          </View>
        </View>
      </Modal>

      {rootAlert}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  plantelBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 10,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
  },
  actionRow: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 12,
    gap: 10,
  },
  actionTileWrap: {
    flex: 1,
    marginBottom: 0,
  },
  actionTileInner: {
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 6,
  },
  actionTileIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
    position: 'relative',
  },
  tileBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#ef4444',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  tileBadgeTxt: { color: '#fff', fontSize: 10, fontWeight: '800' },
  actionTileLbl: {
    fontSize: 11,
    fontWeight: '800',
    textAlign: 'center',
    lineHeight: 14,
  },
  docFilterScroll: { maxHeight: 62, flexGrow: 0 },
  docFilterContent: { paddingHorizontal: 16, paddingVertical: 8, gap: 8, alignItems: 'center' },
  docUserFilter: { paddingHorizontal: 16, paddingBottom: 8, gap: 6 },
  docUserField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    minHeight: 42,
  },
  docUserInput: { flex: 1, fontSize: 15, paddingVertical: 8 },
  docUserOption: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  docFilterChip: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 38,
    borderRadius: 20,
    borderWidth: 1,
    marginRight: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  docReviewCardInner: { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0 },
  docReviewMain: { flexDirection: 'row', alignItems: 'flex-start', padding: 14, gap: 10 },
  docReviewIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  docReviewTitle: { fontSize: 15, fontWeight: '800' },
  docReviewSub: { fontSize: 13, marginTop: 4 },
  docReviewMeta: { fontSize: 11, marginTop: 4 },
  docRejectReason: { fontSize: 12, color: '#ef4444', marginTop: 6, fontStyle: 'italic' },
  docEstadoBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, alignSelf: 'flex-start' },
  docReviewActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  docViewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  docApproveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#22c55e',
  },
  docRejectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#ef4444',
  },
  docActionTxt: { color: '#fff', fontWeight: '700', fontSize: 12, marginLeft: 2 },
  docReadOnly: { fontSize: 11, flex: 1, fontStyle: 'italic' },
  embeddedRejectHost: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 500,
    elevation: 500,
  },
  rejectModalCard: {
    marginHorizontal: 20,
    marginBottom: 40,
    borderRadius: 16,
    padding: 20,
    maxHeight: '70%',
  },
  rejectInput: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    minHeight: 100,
    textAlignVertical: 'top',
    marginTop: 8,
    marginBottom: 16,
  },
  rejectModalActions: { flexDirection: 'row', gap: 10 },
  rejectModalBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  rosterSearchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
  },
  rosterSearchIcon: { marginRight: 4 },
  rosterSearchInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 10,
  },
  listPad: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40 },
  cardInner: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 12 },
  cardHeader: {
    gap: 8,
    marginBottom: 8,
  },
  cardTitleBlock: {
    width: '100%',
    minWidth: 0,
    paddingRight: 2,
  },
  athName: { fontSize: 15, fontWeight: '700' },
  tabRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  tabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 5,
    justifyContent: 'center',
  },
  tabBtnTxt: { fontSize: 10, fontWeight: '700' },
  panelBlock: { paddingTop: 0 },
  panelHint: { fontSize: 12, lineHeight: 17, marginBottom: 8 },
  panelActionBtn: {
    marginTop: 10,
    borderWidth: 1,
    borderRadius: 4,
    paddingVertical: 10,
    alignItems: 'center',
  },
  attendanceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  attendanceChip: {
    minWidth: 68,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(128,128,128,0.08)',
    alignItems: 'center',
  },
  attendanceLbl: { fontSize: 10, fontWeight: '600' },
  attendanceVal: { fontSize: 15, fontWeight: '800', marginTop: 2 },
  sparkWrap: { marginTop: 4 },
  sparkLabel: { fontSize: 11, fontWeight: '600', marginBottom: 4 },
  wellnessAvgRow: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    gap: 4,
    marginTop: 8,
  },
  wellnessAvgChip: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 5,
    paddingHorizontal: 2,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
  },
  wellnessAvgLbl: { fontSize: 8, fontWeight: '600', textAlign: 'center' },
  wellnessAvgVal: { fontSize: 12, fontWeight: '800', marginTop: 2 },
  actions: { flexDirection: 'row', marginTop: 12, gap: 10 },
  miniBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  empty: { textAlign: 'center', marginTop: 32, paddingHorizontal: 20 },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalBox: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 16,
    maxHeight: '85%',
  },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  modalTitle: { fontSize: 18, fontWeight: '800', flex: 1, marginRight: 8 },
  modalHint: { fontSize: 13, lineHeight: 18, marginBottom: 6 },
  ageHint: { fontSize: 12, fontWeight: '700', marginBottom: 10, lineHeight: 16 },
  search: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
    fontSize: 15,
  },
  pickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderRadius: 8,
    marginBottom: 4,
  },
  submitReq: {
    marginTop: 12,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  submitReqTxt: { color: '#fff', fontWeight: '800', fontSize: 15 },
  wellnessOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  wellnessBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  wellnessSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.2,
    shadowRadius: 12,
    elevation: 16,
  },
  wellnessHero: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 22,
  },
  wellnessHeroTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  wellnessHeroIcon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  wellnessCloseBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  wellnessHeroTitle: {
    color: '#fff',
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  wellnessHeroSub: {
    color: 'rgba(255,255,255,0.88)',
    fontSize: 14,
    marginTop: 6,
    lineHeight: 20,
  },
  wellnessHeroBadge: {
    alignSelf: 'flex-start',
    marginTop: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.25)',
  },
  wellnessHeroBadgeTxt: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '700',
  },
  wellnessLoadingBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 48,
  },
  wellnessLoadingTxt: { marginTop: 12, fontSize: 15 },
  wellnessScroll: { flex: 1 },
  wellnessScrollContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 32,
  },
  wellnessEmpty: {
    alignItems: 'center',
    padding: 32,
    borderRadius: 16,
    borderWidth: 1,
    marginTop: 24,
  },
  wellnessEmptyTitle: { fontSize: 18, fontWeight: '800', marginTop: 16 },
  wellnessEmptySub: {
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    marginTop: 8,
    paddingHorizontal: 12,
  },
  wellnessCardInner: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 16,
  },
  wellnessCardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  wellnessAthName: { fontSize: 17, fontWeight: '800', flex: 1, marginRight: 10 },
  wellnessTipoPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  wellnessMetricsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 14,
  },
  wellnessMetric: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  wellnessMetricLbl: { fontSize: 11, fontWeight: '600', textTransform: 'uppercase' },
  wellnessMetricVal: { fontSize: 20, fontWeight: '800', marginTop: 4 },
  wellnessChartBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
  },
  wellnessChartLbl: { fontSize: 11, fontWeight: '700', marginBottom: 8 },
});
