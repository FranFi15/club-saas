import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { fadeStackScreenOptions } from './screenFade';
import AthleteProfileScreen from '../screens/athlete/AthleteProfileScreen';
import EditProfileScreen from '../screens/profile/EditProfileScreen';
import MemberClubEntryScreen from '../screens/member/MemberClubEntryScreen';
import MemberPaymentsScreen from '../screens/member/MemberPaymentsScreen';
import MemberPayFlowScreen from '../screens/member/MemberPayFlowScreen';
import MemberAlquilerScreen from '../screens/member/MemberAlquilerScreen';

const Stack = createNativeStackNavigator();

export default function AthleteProfileStackNav() {
  return (
    <Stack.Navigator screenOptions={fadeStackScreenOptions}>
      <Stack.Screen name="ProfileMain" component={AthleteProfileScreen} />
      <Stack.Screen name="AthletePayments" component={MemberPaymentsScreen} />
      <Stack.Screen
        name="MemberPayFlow"
        component={MemberPayFlowScreen}
        options={{ headerShown: false, animation: 'slide_from_bottom' }}
      />
      <Stack.Screen name="MemberAlquiler" component={MemberAlquilerScreen} />
      <Stack.Screen name="EditProfile" component={EditProfileScreen} />
      <Stack.Screen name="ClubEntryQr" component={MemberClubEntryScreen} />
    </Stack.Navigator>
  );
}
