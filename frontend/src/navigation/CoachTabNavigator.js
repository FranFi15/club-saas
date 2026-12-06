import React, { useContext, useCallback } from 'react';
import { useFocusEffect, getFocusedRouteNameFromRoute } from '@react-navigation/native';
import { Platform } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { fadeStackScreenOptions } from './screenFade';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ClubContext } from '../context/ClubContext';
import { clubPrimaryColor, clubIconColor } from '../utils/clubBrandColors';
import { ThemeContext } from '../context/ThemeContext';
import StaffProfileScreen from '../screens/staff/StaffProfileScreen';
import { createProfileStack } from './createProfileStack';
import CoachDashboardScreen from '../screens/coach/CoachDashboardScreen';
import CoachAgendaScreen from '../screens/coach/CoachAgendaScreen';
import CoachPartidosScreen from '../screens/coach/CoachPartidosScreen';
import CoachRelocateSessionsScreen from '../screens/coach/CoachRelocateSessionsScreen';
import CoachSessionDetailScreen from '../screens/coach/CoachSessionDetailScreen';
import CoachNewSessionScreen from '../screens/coach/CoachNewSessionScreen';
import CoachCancelSessionScreen from '../screens/coach/CoachCancelSessionScreen';
import CoachSessionStatsScreen from '../screens/coach/CoachSessionStatsScreen';
import CoachMatchCourtScreen from '../screens/coach/CoachMatchCourtScreen';
import CoachMatchActionsScreen from '../screens/coach/CoachMatchActionsScreen';
import CoachMatchSheetScreen from '../screens/coach/CoachMatchSheetScreen';
import MatchReportScreen from '../screens/MatchReportScreen';
import CoachCategoriesScreen from '../screens/coach/CoachCategoriesScreen';
import CoachCategoryDetailScreen from '../screens/coach/CoachCategoryDetailScreen';
import CoachWellnessScreen from '../screens/coach/CoachWellnessScreen';
import CoachMeasurementScreen from '../screens/coach/CoachMeasurementScreen';
import CoachCourtMetricsScreen from '../screens/coach/CoachCourtMetricsScreen';
import CoachCourtMetricEditScreen from '../screens/coach/CoachCourtMetricEditScreen';
import CoachCourtMetricDetailScreen from '../screens/coach/CoachCourtMetricDetailScreen';
import CoachTeamDocumentsScreen from '../screens/coach/CoachTeamDocumentsScreen';
import CoachTeamWellnessScreen from '../screens/coach/CoachTeamWellnessScreen';
import MemberMediaViewerScreen from '../screens/member/MemberMediaViewerScreen';
import CoachCommsHubScreen from '../screens/coach/CoachCommsHubScreen';
import NoticiasScreen from '../screens/admin/NoticiasScreen';
import CoachResourceSendScreen from '../screens/coach/CoachResourceSendScreen';
import CoachRequestDocScreen from '../screens/coach/CoachRequestDocScreen';
import ChatInboxScreen from '../screens/chat/ChatInboxScreen';
import ChatThreadScreen from '../screens/chat/ChatThreadScreen';
import ChatNewScreen from '../screens/chat/ChatNewScreen';
import { tabPressResetToRoot } from './tabPressResetToRoot';
import { useBadges } from '../context/BadgeContext';
import { tabBadgeText } from '../utils/tabBadgeLabel';
import { createSwipeBottomTabNavigator, buildSwipeBottomTabOptions } from './swipeBottomTabs';

const Tab = createSwipeBottomTabNavigator();
const CoachHomeStack = createNativeStackNavigator();
const CoachSessionsStack = createNativeStackNavigator();
const CoachTeamStack = createNativeStackNavigator();
const CoachCommsStack = createNativeStackNavigator();
const CoachProfileStackNav = createProfileStack(StaffProfileScreen);

function CoachHomeStackNav() {
  return (
    <CoachHomeStack.Navigator screenOptions={fadeStackScreenOptions}>
      <CoachHomeStack.Screen name="CoachDashboardMain" component={CoachDashboardScreen} />
    </CoachHomeStack.Navigator>
  );
}

function CoachSessionsStackNav() {
  return (
    <CoachSessionsStack.Navigator screenOptions={fadeStackScreenOptions}>
      <CoachSessionsStack.Screen name="CoachAgenda" component={CoachAgendaScreen} />
      <CoachSessionsStack.Screen name="CoachPartidos" component={CoachPartidosScreen} />
      <CoachSessionsStack.Screen name="CoachRelocateSessions" component={CoachRelocateSessionsScreen} />
      <CoachSessionsStack.Screen name="CoachSessionDetail" component={CoachSessionDetailScreen} />
      <CoachSessionsStack.Screen name="CoachNewSession" component={CoachNewSessionScreen} />
      <CoachSessionsStack.Screen name="CoachCancelSession" component={CoachCancelSessionScreen} />
      <CoachSessionsStack.Screen name="CoachSessionStats" component={CoachSessionStatsScreen} />
      <CoachSessionsStack.Screen name="CoachMatchCourt" component={CoachMatchCourtScreen} />
      <CoachSessionsStack.Screen name="CoachMatchActions" component={CoachMatchActionsScreen} />
      <CoachSessionsStack.Screen name="CoachMatchSheet" component={CoachMatchSheetScreen} />
      <CoachSessionsStack.Screen name="MatchReport" component={MatchReportScreen} />
      <CoachSessionsStack.Screen name="CoachWellness" component={CoachWellnessScreen} />
    </CoachSessionsStack.Navigator>
  );
}

function CoachTeamStackNav() {
  return (
    <CoachTeamStack.Navigator screenOptions={fadeStackScreenOptions}>
      <CoachTeamStack.Screen name="CoachCategories" component={CoachCategoriesScreen} />
      <CoachTeamStack.Screen name="CoachCategoryDetail" component={CoachCategoryDetailScreen} />
      <CoachTeamStack.Screen name="CoachWellness" component={CoachWellnessScreen} />
      <CoachTeamStack.Screen name="CoachMeasurement" component={CoachMeasurementScreen} />
      <CoachTeamStack.Screen name="CoachCourtMetrics" component={CoachCourtMetricsScreen} />
      <CoachTeamStack.Screen name="CoachCourtMetricEdit" component={CoachCourtMetricEditScreen} />
      <CoachTeamStack.Screen name="CoachCourtMetricDetail" component={CoachCourtMetricDetailScreen} />
      <CoachTeamStack.Screen name="CoachTeamDocuments" component={CoachTeamDocumentsScreen} />
      <CoachTeamStack.Screen name="CoachTeamWellness" component={CoachTeamWellnessScreen} />
      <CoachTeamStack.Screen name="CoachMediaViewer" component={MemberMediaViewerScreen} />
    </CoachTeamStack.Navigator>
  );
}

function CoachCommsStackNav() {
  return (
    <CoachCommsStack.Navigator screenOptions={fadeStackScreenOptions}>
      <CoachCommsStack.Screen name="CoachCommsHub" component={CoachCommsHubScreen} />
      <CoachCommsStack.Screen
        name="NoticiasStaff"
        component={NoticiasScreen}
        initialParams={{ embeddedStaff: true, coachBrandedHeader: true }}
      />
      <CoachCommsStack.Screen name="CoachResourceSend" component={CoachResourceSendScreen} />
      <CoachCommsStack.Screen name="CoachMediaViewer" component={MemberMediaViewerScreen} />
      <CoachCommsStack.Screen name="CoachRequestDoc" component={CoachRequestDocScreen} />
      <CoachCommsStack.Screen name="ChatInbox" component={ChatInboxScreen} />
      <CoachCommsStack.Screen name="ChatThread" component={ChatThreadScreen} />
      <CoachCommsStack.Screen name="ChatNew" component={ChatNewScreen} />
    </CoachCommsStack.Navigator>
  );
}

const GAME_SCREENS = new Set(['CoachMatchCourt', 'CoachMatchActions']);

export default function CoachTabNavigator() {
  const { clubData } = useContext(ClubContext);
  const { theme, isDarkMode } = useContext(ThemeContext);
  const { tab, refresh } = useBadges();
  const colorMarca = clubPrimaryColor(clubData);
  const colorIconos = clubIconColor(clubData);

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );
  const insets = useSafeAreaInsets();
  const tabBottomPad = Math.max(insets.bottom, Platform.OS === 'ios' ? 12 : 10);
  const tabBarHeight = 64 + tabBottomPad;

  const tabOptions = buildSwipeBottomTabOptions({
        colorMarca,
        colorIconos,
        theme,
        tabBarHeight,
        tabBottomPad,
        getIcon: (name, focused, color) => {
          const map = {
            CoachInicio: focused ? 'home' : 'home-outline',
            CoachSesiones: focused ? 'calendar' : 'calendar-outline',
            CoachEquipo: focused ? 'people' : 'people-outline',
            CoachComunicar: focused ? 'chatbubbles' : 'chatbubbles-outline',
            CoachPerfil: focused ? 'person' : 'person-outline',
          };
          return <Ionicons name={map[name] || 'ellipse'} size={22} color={color} />;
        },
        getBadge: (name) =>
          ({
            CoachInicio: tabBadgeText(tab('inicio')),
            CoachSesiones: tabBadgeText(tab('sesiones')),
            CoachEquipo: tabBadgeText(tab('equipo')),
            CoachComunicar: tabBadgeText(tab('comunicar')),
            CoachPerfil: tabBadgeText(tab('perfil')),
          })[name],
        getLabel: (name) =>
          ({
            CoachInicio: 'Inicio',
            CoachSesiones: 'Sesiones',
            CoachEquipo: 'Equipo',
            CoachComunicar: 'Social',
            CoachPerfil: 'Perfil',
          })[name],
      });

  return (
    <Tab.Navigator
      key={isDarkMode ? 'dark' : 'light'}
      tabBarPosition="bottom"
      screenOptions={({ route }) => {
        const options = tabOptions({ route });
        const focused = getFocusedRouteNameFromRoute(route);
        if (!GAME_SCREENS.has(focused)) return options;
        return {
          ...options,
          swipeEnabled: false,
          tabBarStyle: { display: 'none', height: 0, overflow: 'hidden' },
        };
      }}
    >
      <Tab.Screen
        name="CoachInicio"
        component={CoachHomeStackNav}
        listeners={tabPressResetToRoot('CoachInicio', 'CoachDashboardMain')}
      />
      <Tab.Screen
        name="CoachSesiones"
        component={CoachSessionsStackNav}
        listeners={tabPressResetToRoot('CoachSesiones', 'CoachAgenda')}
      />
      <Tab.Screen
        name="CoachEquipo"
        component={CoachTeamStackNav}
        listeners={tabPressResetToRoot('CoachEquipo', 'CoachCategories')}
      />
      <Tab.Screen
        name="CoachComunicar"
        component={CoachCommsStackNav}
        listeners={tabPressResetToRoot('CoachComunicar', 'CoachCommsHub')}
      />
      <Tab.Screen name="CoachPerfil" component={CoachProfileStackNav} />
    </Tab.Navigator>
  );
}
