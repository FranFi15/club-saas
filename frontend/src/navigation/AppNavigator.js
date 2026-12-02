// src/navigation/AppNavigator.js
import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Platform, View, StyleSheet } from 'react-native';
import ClubSpinLoader from '../components/ClubSpinLoader';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { fadeStackScreenOptions } from './screenFade';

import WorkspaceSearchScreen from '../screens/WorkspaceSearchScreen';
import LoginScreen from '../screens/LoginScreen';
import ForgotPasswordScreen from '../screens/ForgotPasswordScreen';
import ResetPasswordScreen from '../screens/ResetPasswordScreen';
import TermsAcceptanceScreen from '../screens/TermsAcceptanceScreen';
import SelectRoleScreen from '../screens/SelectRoleScreen';
import MemberPlaceholderScreen from '../screens/staff/MemberPlaceholderScreen';
import AdminTabNavigator from './AdminTabNavigator';
import ControlIngresoNavigator from './ControlIngresoNavigator';
import PartnerNavigator from './PartnerNavigator';
import ColaboradorTabNavigator from './ColaboradorTabNavigator';
import StaffTabNavigator from './StaffTabNavigator';
import CoachTabNavigator from './CoachTabNavigator';
import AthleteTabNavigator from './AthleteTabNavigator';
import TutorTabNavigator from './TutorTabNavigator';
import SocioTabNavigator from './SocioTabNavigator';
import AdminClubEntryScanScreen from '../screens/admin/AdminClubEntryScanScreen';
import { navigationRef } from './navigationRef';
import PushNotificationHandler from '../components/PushNotificationHandler';
import PushNotificationPrompt from '../components/PushNotificationPrompt';
import MercadoPagoDeepLinkHandler from '../components/MercadoPagoDeepLinkHandler';
import PasswordResetDeepLinkHandler from '../components/PasswordResetDeepLinkHandler';
import { ClubContext } from '../context/ClubContext';
import { ThemeContext } from '../context/ThemeContext';
import { buildNavigationTheme } from './buildNavigationTheme';
import { getToken } from '../utils/storage';
import {
  loadNavigationState,
  saveNavigationState,
  navigationStateMatchesBoot,
} from './navigationPersistence';

const Stack = createNativeStackNavigator();

export default function AppNavigator() {
  const { clubData, clubHydrated, sessionHydrated, bootRoute } = useContext(ClubContext);
  const { theme, isDarkMode } = useContext(ThemeContext);
  const navigationTheme = useMemo(
    () => buildNavigationTheme(theme, isDarkMode),
    [theme, isDarkMode],
  );
  const [navReady, setNavReady] = useState(Platform.OS !== 'web');
  const [initialNavState, setInitialNavState] = useState(undefined);

  useEffect(() => {
    if (!clubHydrated || !sessionHydrated) return undefined;
    if (Platform.OS !== 'web') {
      setNavReady(true);
      return undefined;
    }

    let cancelled = false;
    (async () => {
      const rol = await getToken('userRol');
      const saved = await loadNavigationState(clubData?.urlIdentifier, rol);
      const route = bootRoute || (clubData?.urlIdentifier ? 'Login' : 'WorkspaceSearch');
      if (!cancelled) {
        setInitialNavState(navigationStateMatchesBoot(saved, route) ? saved : undefined);
        setNavReady(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [clubHydrated, sessionHydrated, bootRoute, clubData?.urlIdentifier]);

  const onNavStateChange = useCallback(
    (state) => {
      if (Platform.OS !== 'web' || !state) return;
      (async () => {
        const rol = await getToken('userRol');
        await saveNavigationState(clubData?.urlIdentifier, rol, state);
      })();
    },
    [clubData?.urlIdentifier],
  );

  if (!clubHydrated || !sessionHydrated || !navReady) {
    return (
      <View style={styles.boot}>
        <ClubSpinLoader size={64} />
      </View>
    );
  }

  const initialRoute =
    bootRoute || (clubData?.urlIdentifier ? 'Login' : 'WorkspaceSearch');

  return (
    <NavigationContainer
      ref={navigationRef}
      theme={navigationTheme}
      initialState={initialNavState}
      onStateChange={onNavStateChange}
    >
      <PushNotificationHandler />
      <PushNotificationPrompt />
      <MercadoPagoDeepLinkHandler />
      <PasswordResetDeepLinkHandler />
      <Stack.Navigator
        initialRouteName={initialRoute}
        screenOptions={fadeStackScreenOptions}
      >
        <Stack.Screen name="WorkspaceSearch" component={WorkspaceSearchScreen} />
        <Stack.Screen name="Login" component={LoginScreen} />
        <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
        <Stack.Screen name="ResetPassword" component={ResetPasswordScreen} />
        <Stack.Screen name="SelectRole" component={SelectRoleScreen} />
        <Stack.Screen name="TermsAcceptance" component={TermsAcceptanceScreen} />
        <Stack.Screen name="AdminHome" component={AdminTabNavigator} />
        <Stack.Screen name="ControlIngresoHome" component={ControlIngresoNavigator} />
        <Stack.Screen name="PartnerHome" component={PartnerNavigator} />
        <Stack.Screen name="ColaboradorHome" component={ColaboradorTabNavigator} />
        <Stack.Screen name="StaffHome" component={StaffTabNavigator} />
        <Stack.Screen name="CoachHome" component={CoachTabNavigator} />
        <Stack.Screen name="AthleteHome" component={AthleteTabNavigator} />
        <Stack.Screen name="TutorHome" component={TutorTabNavigator} />
        <Stack.Screen name="SocioHome" component={SocioTabNavigator} />
        <Stack.Screen name="MemberPlaceholder" component={MemberPlaceholderScreen} />
        <Stack.Screen
          name="EventDoorScan"
          component={AdminClubEntryScanScreen}
          initialParams={{ gate: 'event' }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  boot: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
