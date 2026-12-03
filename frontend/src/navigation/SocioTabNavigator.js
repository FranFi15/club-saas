import React, { useContext, useCallback } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { Platform, View } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { fadeStackScreenOptions } from './screenFade';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ClubContext } from '../context/ClubContext';
import { clubPrimaryColor, clubIconColor } from '../utils/clubBrandColors';
import { ThemeContext } from '../context/ThemeContext';
import { MemberContext } from '../context/MemberContext';
import AthleteNewsScreen from '../screens/athlete/AthleteNewsScreen';
import MemberPaymentsScreen from '../screens/member/MemberPaymentsScreen';
import TransferProofPickScreen from '../screens/member/TransferProofPickScreen';
import MemberClubEntryScreen from '../screens/member/MemberClubEntryScreen';
import MemberMediaViewerScreen from '../screens/member/MemberMediaViewerScreen';
import EditProfileScreen from '../screens/profile/EditProfileScreen';
import SocioProfileScreen from '../screens/socio/SocioProfileScreen';
import SocioCanjesBeneficiosScreen from '../screens/socio/SocioCanjesBeneficiosScreen';
import MemberAlquilerScreen from '../screens/member/MemberAlquilerScreen';
import ChatInboxScreen from '../screens/chat/ChatInboxScreen';
import ChatThreadScreen from '../screens/chat/ChatThreadScreen';
import ChatNewScreen from '../screens/chat/ChatNewScreen';
import MemberEventsScreen from '../screens/member/MemberEventsScreen';
import MemberEventTicketsScreen from '../screens/member/MemberEventTicketsScreen';
import { tabPressResetToRoot } from './tabPressResetToRoot';
import { useBadges } from '../context/BadgeContext';
import { tabBadgeText } from '../utils/tabBadgeLabel';
import { createSwipeBottomTabNavigator, buildSwipeBottomTabOptions } from './swipeBottomTabs';
import AdminClubEntryScanScreen from '../screens/admin/AdminClubEntryScanScreen';
import { useEventDoorEvents } from '../hooks/useEventDoorEvents';
import SocioDniUploadModal from '../components/SocioDniUploadModal';

const Tab = createSwipeBottomTabNavigator();
const Stack = createNativeStackNavigator();

function SocioNewsStack() {
  return (
    <Stack.Navigator screenOptions={fadeStackScreenOptions}>
      <Stack.Screen name="SocioNewsMain" component={AthleteNewsScreen} />
      <Stack.Screen name="MemberMediaViewer" component={MemberMediaViewerScreen} />
    </Stack.Navigator>
  );
}

function SocioEventsStack() {
  return (
    <Stack.Navigator screenOptions={fadeStackScreenOptions}>
      <Stack.Screen name="MemberEvents" component={MemberEventsScreen} />
      <Stack.Screen name="MemberEventTickets" component={MemberEventTicketsScreen} />
    </Stack.Navigator>
  );
}

function SocioProfileStack() {
  return (
    <Stack.Navigator screenOptions={fadeStackScreenOptions}>
      <Stack.Screen name="ProfileMain" component={SocioProfileScreen} />
      <Stack.Screen name="SocioPayments" component={MemberPaymentsScreen} />
      <Stack.Screen
        name="TransferProofPick"
        component={TransferProofPickScreen}
        options={{ gestureEnabled: false, headerShown: false }}
      />
      <Stack.Screen name="MemberAlquiler" component={MemberAlquilerScreen} />
      <Stack.Screen name="ChatInbox" component={ChatInboxScreen} />
      <Stack.Screen name="ChatThread" component={ChatThreadScreen} />
      <Stack.Screen name="ChatNew" component={ChatNewScreen} />
      <Stack.Screen name="EditProfile" component={EditProfileScreen} />
      <Stack.Screen name="ClubEntryQr" component={MemberClubEntryScreen} />
    </Stack.Navigator>
  );
}

function SocioTabs() {
  const { clubData } = useContext(ClubContext);
  const { theme, isDarkMode } = useContext(ThemeContext);
  const member = useContext(MemberContext);
  const { tab, refresh } = useBadges();

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  const doorEvents = useEventDoorEvents();
  const colorMarca = clubPrimaryColor(clubData);
  const colorIconos = clubIconColor(clubData);
  const insets = useSafeAreaInsets();
  const tabBottomPad = Math.max(insets.bottom, Platform.OS === 'ios' ? 12 : 10);
  const tabBarHeight = 60 + tabBottomPad;
  const needsDni = member?.profile?.dniSolicitado === true;

  return (
    <View style={{ flex: 1 }}>
      <Tab.Navigator
        key={isDarkMode ? 'dark' : 'light'}
        tabBarPosition="bottom"
        screenOptions={buildSwipeBottomTabOptions({
          colorMarca,
          colorIconos,
          theme,
          tabBarHeight,
          tabBottomPad,
          paddingTop: 6,
          getIcon: (name, focused, color) => {
            const map = {
              SocioCanjes: focused ? 'gift' : 'gift-outline',
              SocioNoticias: focused ? 'newspaper' : 'newspaper-outline',
              SocioQr: focused ? 'qr-code' : 'qr-code-outline',
              SocioEventos: focused ? 'scan' : 'scan-outline',
              SocioEntradas: focused ? 'ticket' : 'ticket-outline',
              SocioProfile: focused ? 'person' : 'person-outline',
            };
            return <Ionicons name={map[name] || 'ellipse-outline'} size={22} color={color} />;
          },
          getBadge: (name) =>
            ({
              SocioNoticias: tabBadgeText(tab('noticias')),
              SocioProfile: tabBadgeText(tab('chat')) || tabBadgeText(tab('cuotas')),
            })[name],
          getLabel: (name) =>
            ({
              SocioCanjes: 'Beneficios',
              SocioNoticias: 'Noticias',
              SocioQr: 'Mi QR',
              SocioEventos: 'Puerta',
              SocioEntradas: 'Eventos',
              SocioProfile: 'Perfil',
            })[name],
        })}
      >
        <Tab.Screen name="SocioCanjes" component={SocioCanjesBeneficiosScreen} options={{ title: 'Beneficios' }} />
        <Tab.Screen
          name="SocioNoticias"
          component={SocioNewsStack}
          listeners={tabPressResetToRoot('SocioNoticias', 'SocioNewsMain')}
        />
        <Tab.Screen name="SocioQr" component={MemberClubEntryScreen} />
        {doorEvents.length ? (
          <Tab.Screen
            name="SocioEventos"
            component={AdminClubEntryScanScreen}
            initialParams={{ gate: 'event', tabRoot: true }}
          />
        ) : null}
        <Tab.Screen
          name="SocioEntradas"
          component={SocioEventsStack}
          listeners={tabPressResetToRoot('SocioEntradas', 'MemberEvents')}
        />
        <Tab.Screen
          name="SocioProfile"
          component={SocioProfileStack}
          listeners={tabPressResetToRoot('SocioProfile', 'ProfileMain')}
        />
      </Tab.Navigator>

      <SocioDniUploadModal
        visible={needsDni}
        motivo={member?.profile?.dniSolicitudMotivo || ''}
        onUploaded={() => member?.refresh?.({ background: true })}
      />
    </View>
  );
}

export default function SocioTabNavigator() {
  return <SocioTabs />;
}
