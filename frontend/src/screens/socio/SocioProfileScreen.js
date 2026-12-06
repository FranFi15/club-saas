import React, { useContext, useCallback, useState } from 'react';
import { View, Text, StyleSheet, StatusBar, ScrollView, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ClubContext } from '../../context/ClubContext';
import { ThemeContext } from '../../context/ThemeContext';
import { useMember } from '../../context/MemberContext';
import { getToken } from '../../utils/storage';
import { isoCalendarDateToDisplay } from '../../utils/dateDisplay';
import CoachScreenHeader from '../../components/CoachScreenHeader';
import ProfileLogoutButton from '../../components/ProfileLogoutButton';
import ProfileSwitchRoleButton from '../../components/ProfileSwitchRoleButton';
import ProfileNotificationToggle from '../../components/ProfileNotificationToggle';
import ProfileHeaderAvatar from '../../components/ProfileHeaderAvatar';
import ProfileHeaderCredits from '../../components/ProfileHeaderCredits';
import ProfileInfoRow, { profileCardStyles } from '../../components/ProfileInfoRow';
import ProfileLinkRow from '../../components/ProfileLinkRow';
import ProfileActionCard from '../../components/ProfileActionCard';
import { readScreenCache, useCachedFocusLoad } from '../../hooks/useCachedFocusLoad';
import { useBadges } from '../../context/BadgeContext';
import { tabBadgeText } from '../../utils/tabBadgeLabel';

export default function SocioProfileScreen({ navigation }) {
  const { clubData, setClubData, clearSession } = useContext(ClubContext);
  const { theme, isDarkMode } = useContext(ThemeContext);
  const { profile, refresh } = useMember();
  const { tab } = useBadges();
  const colorMarca = clubData?.primaryColor || '#3b82f6';
  const profileCacheKey = clubData?.urlIdentifier ? `socio-profile-view:${clubData.urlIdentifier}` : '';

  const [nombre, setNombre] = useState(() => readScreenCache(profileCacheKey)?.nombre ?? '');
  const [apellido, setApellido] = useState(() => readScreenCache(profileCacheKey)?.apellido ?? '');
  const [emailHint, setEmailHint] = useState(() => readScreenCache(profileCacheKey)?.emailHint ?? '');

  const applyProfileView = useCallback((data) => {
    setNombre(data.nombre);
    setApellido(data.apellido);
    setEmailHint(data.emailHint);
  }, []);

  const fetchProfileView = useCallback(async () => {
    await refresh({ background: true });
    return {
      nombre: (await getToken('userNombre')) || '',
      apellido: (await getToken('userApellido')) || '',
      emailHint: (await getToken('userEmail')) || '',
    };
  }, [refresh]);

  const { refreshing, onRefresh } = useCachedFocusLoad({
    cacheKey: profileCacheKey,
    enabled: !!profileCacheKey,
    fetchData: fetchProfileView,
    onFetched: applyProfileView,
  });

  const logout = async () => {
    await clearSession();
    setClubData(null);
    navigation.getParent()?.replace('WorkspaceSearch');
  };

  const fullName =
    apellido || nombre ? `${apellido || ''}${apellido && nombre ? ' ' : ''}${nombre || ''}`.trim() : 'Tu cuenta';

  const fechaDisplay = profile?.fechaNacimiento
    ? isoCalendarDateToDisplay(String(profile.fechaNacimiento))
    : '';

  const avatarUser = profile || { nombre, apellido };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.background }]} edges={['top']}>
      <StatusBar barStyle={isDarkMode ? 'light-content' : 'dark-content'} />

      <CoachScreenHeader
        colorMarca={colorMarca}
        theme={theme}
        kicker="Perfil"
        title={fullName}
        subtitle="Socio"
        heroRight={<ProfileHeaderAvatar user={avatarUser} />}
        showNotifications={false}
        footer={<ProfileHeaderCredits clubData={clubData} />}
      />

      <ScrollView
        contentContainerStyle={profileCardStyles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colorMarca} />}
      >
        <View style={[profileCardStyles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <ProfileInfoRow icon="business-outline" label="Club" value={clubData?.nombre} theme={theme} />
          <ProfileInfoRow
            icon="calendar-outline"
            label="Fecha de nacimiento"
            value={fechaDisplay}
            theme={theme}
          />
          <ProfileInfoRow icon="call-outline" label="Teléfono" value={profile?.telefono} theme={theme} />
          <ProfileInfoRow icon="location-outline" label="Dirección" value={profile?.direccion} theme={theme} />
          <ProfileInfoRow icon="mail-outline" label="Email" value={emailHint || profile?.email} theme={theme} isLast />
        </View>

        <ProfileActionCard theme={theme}>
          <ProfileLinkRow
            icon="chatbubbles-outline"
            title="Chat"
            subtitle="Mensajes del club"
            onPress={() => navigation.navigate('ChatInbox')}
            theme={theme}
            badge={tabBadgeText(tab('chat'))}
          />
          <ProfileLinkRow
            icon="wallet-outline"
            title="Cuota social"
            subtitle="Ver y pagar tu cuota social"
            onPress={() => navigation.navigate('SocioPayments')}
            theme={theme}
            badge={tabBadgeText(tab('cuotas'))}
          />
          <ProfileLinkRow
            icon="tennisball-outline"
            title="Alquiler"
            subtitle="Reservá espacios y pagá con Mercado Pago"
            onPress={() => navigation.navigate('MemberAlquiler')}
            theme={theme}
          />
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
