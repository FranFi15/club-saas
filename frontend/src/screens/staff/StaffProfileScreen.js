import React, { useContext, useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  StatusBar,
  ScrollView,
  RefreshControl,
} from 'react-native';
import ClubSpinLoader from '../../components/ClubSpinLoader';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ClubContext } from '../../context/ClubContext';
import { ThemeContext } from '../../context/ThemeContext';
import { getToken } from '../../utils/storage';
import { clubApi } from '../../utils/api';
import { isoCalendarDateToDisplay } from '../../utils/dateDisplay';
import { persistUserTokensFromProfile } from '../../utils/profileTokens';
import { formatRolStaff } from './staffUtils';
import CoachScreenHeader from '../../components/CoachScreenHeader';
import ProfileLogoutButton from '../../components/ProfileLogoutButton';
import ProfileSwitchRoleButton from '../../components/ProfileSwitchRoleButton';
import ProfileNotificationToggle from '../../components/ProfileNotificationToggle';
import ProfileHeaderAvatar from '../../components/ProfileHeaderAvatar';
import ProfileHeaderCredits from '../../components/ProfileHeaderCredits';
import { readScreenCache, useCachedFocusLoad } from '../../hooks/useCachedFocusLoad';
import ProfileInfoRow, { profileCardStyles } from '../../components/ProfileInfoRow';
import ProfileLinkRow from '../../components/ProfileLinkRow';
import ProfileActionCard from '../../components/ProfileActionCard';
import ProfileBenefitsSection from '../../components/ProfileBenefitsSection';
import ProfileLoyaltySection from '../../components/ProfileLoyaltySection';
import ProfileCuotasLink from '../../components/ProfileCuotasLink';
import { formatUserName } from '../../utils/listSort';

export default function StaffProfileScreen({ navigation }) {
  const { clubData, setClubData, clearSession } = useContext(ClubContext);
  const { theme, isDarkMode } = useContext(ThemeContext);
  const colorMarca = clubData?.primaryColor || '#3b82f6';
  const profileCacheKey = clubData?.urlIdentifier ? `user-profile:${clubData.urlIdentifier}` : '';

  const [rol, setRol] = useState(() => readScreenCache(profileCacheKey)?.rol ?? '');
  const [profile, setProfile] = useState(() => readScreenCache(profileCacheKey)?.profile ?? null);

  const applyProfile = useCallback((data) => {
    setProfile(data.profile);
    setRol(data.rol);
  }, []);

  const fetchProfile = useCallback(async () => {
    const token = await getToken('userToken');
    const h = {
      'x-club-identifier': clubData.urlIdentifier,
      Authorization: `Bearer ${token}`,
    };
    const { data } = await clubApi.get('/users/me', { headers: h });
    await persistUserTokensFromProfile(data);
    const r = data.rol || (await getToken('userRol')) || '';
    return { profile: data, rol: r };
  }, [clubData?.urlIdentifier]);

  const { loading, refreshing, onRefresh } = useCachedFocusLoad({
    cacheKey: profileCacheKey,
    enabled: !!profileCacheKey,
    fetchData: fetchProfile,
    onFetched: applyProfile,
    onFetchError: async () => {
      setRol((await getToken('userRol')) || '');
      setProfile({
        nombre: (await getToken('userNombre')) || '',
        apellido: (await getToken('userApellido')) || '',
        email: (await getToken('userEmail')) || '',
      });
    },
  });

  const showInitialLoader = loading && !profile;

  const logout = async () => {
    await clearSession();
    setClubData(null);
    navigation.getParent()?.replace('WorkspaceSearch');
  };

  const fullName = profile
    ? formatUserName(profile) ||
      'Tu cuenta'
    : 'Tu cuenta';

  const fechaDisplay = profile?.fechaNacimiento
    ? isoCalendarDateToDisplay(String(profile.fechaNacimiento))
    : '';

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.background }]} edges={['top']}>
      <StatusBar barStyle={isDarkMode ? 'light-content' : 'dark-content'} />

      <CoachScreenHeader
        colorMarca={colorMarca}
        theme={theme}
        kicker="Perfil"
        title={fullName}
        subtitle={rol ? formatRolStaff(rol) : 'Staff'}
        heroRight={profile ? <ProfileHeaderAvatar user={profile} /> : null}
        showNotifications={false}
        footer={<ProfileHeaderCredits clubData={clubData} />}
      />

      <ScrollView
        contentContainerStyle={profileCardStyles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colorMarca} />}
      >
        {showInitialLoader ? (
          <ClubSpinLoader size={40} style={{ marginVertical: 24 }} />
        ) : (
          <View style={[profileCardStyles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <ProfileInfoRow
              icon="calendar-outline"
              label="Fecha de nacimiento"
              value={fechaDisplay}
              theme={theme}
            />
            <ProfileInfoRow icon="call-outline" label="Teléfono" value={profile?.telefono} theme={theme} />
            <ProfileInfoRow icon="location-outline" label="Dirección" value={profile?.direccion} theme={theme} />
            <ProfileInfoRow icon="mail-outline" label="Email" value={profile?.email} theme={theme} isLast />
          </View>
        )}

        <ProfileActionCard theme={theme}>
          <ProfileBenefitsSection clubData={clubData} theme={theme} colorMarca={colorMarca} embedded />
          <ProfileLoyaltySection clubData={clubData} theme={theme} colorMarca={colorMarca} embedded />
          <ProfileCuotasLink navigation={navigation} theme={theme} embedded />
          <ProfileLinkRow
            icon="qr-code-outline"
            title="Mi QR de ingreso"
            onPress={() => navigation.navigate('ClubEntryQr')}
            theme={theme}
          />
          <ProfileNotificationToggle embedded />
          <ProfileSwitchRoleButton theme={theme} colorMarca={colorMarca} embedded />
          <ProfileLinkRow
            icon="create-outline"
            title="Editar datos"
            onPress={() => navigation.navigate('EditProfile')}
            theme={theme}
            isLast
          />
        </ProfileActionCard>

        <ProfileLogoutButton onPress={logout} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  heroBadgeTxt: { color: '#fff', fontWeight: '700', fontSize: 12 },
});
