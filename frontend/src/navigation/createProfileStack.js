import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { fadeStackScreenOptions } from './screenFade';
import EditProfileScreen from '../screens/profile/EditProfileScreen';
import MemberClubEntryScreen from '../screens/member/MemberClubEntryScreen';
import MemberPaymentsScreen from '../screens/member/MemberPaymentsScreen';
import TransferProofPickScreen from '../screens/member/TransferProofPickScreen';

const Stack = createNativeStackNavigator();

/** Stack de perfil con pantalla de edición de datos personales. */
export function createProfileStack(MainScreen, mainRouteName = 'ProfileMain') {
  function ProfileStackNav() {
    return (
      <Stack.Navigator screenOptions={fadeStackScreenOptions}>
        <Stack.Screen name={mainRouteName} component={MainScreen} />
        <Stack.Screen name="EditProfile" component={EditProfileScreen} />
        <Stack.Screen name="ClubEntryQr" component={MemberClubEntryScreen} />
        <Stack.Screen name="MemberPayments" component={MemberPaymentsScreen} />
        <Stack.Screen
          name="TransferProofPick"
          component={TransferProofPickScreen}
          options={{ gestureEnabled: false, headerShown: false }}
        />
      </Stack.Navigator>
    );
  }
  return ProfileStackNav;
}
