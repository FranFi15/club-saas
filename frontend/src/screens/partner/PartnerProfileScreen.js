import React, { useContext } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { ThemeContext } from '../../context/ThemeContext';
import { ClubContext } from '../../context/ClubContext';
import { getToken } from '../../utils/storage';
import ProfileLogoutButton from '../../components/ProfileLogoutButton';
import ProfileNotificationToggle from '../../components/ProfileNotificationToggle';
import { profileCardStyles } from '../../components/ProfileInfoRow';

export default function PartnerProfileScreen() {
  const navigation = useNavigation();
  const { theme } = useContext(ThemeContext);
  const { clearSession, setClubData, clubData } = useContext(ClubContext);
  const [name, setName] = React.useState('Partner');

  React.useEffect(() => {
    (async () => {
      const n = await getToken('userNombre');
      const a = await getToken('userApellido');
      const full = [n, a].filter(Boolean).join(' ');
      if (full) setName(full);
    })();
  }, []);

  const logout = async () => {
    await clearSession?.();
    setClubData?.(null);
    navigation.getParent()?.replace('WorkspaceSearch');
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.background }]} edges={['top']}>
      <ScrollView contentContainerStyle={profileCardStyles.scroll} showsVerticalScrollIndicator={false}>
        <View
          style={[
            profileCardStyles.card,
            styles.dataCard,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <Text style={[styles.title, { color: theme.text }]}>{name}</Text>
          <Text style={[styles.sub, { color: theme.textMuted }]}>
            {clubData?.nombre || 'Club'} · Partner
          </Text>
        </View>

        <ProfileNotificationToggle />

        <ProfileLogoutButton onPress={logout} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  dataCard: { paddingHorizontal: 16, paddingVertical: 14 },
  title: { fontSize: 18, fontWeight: '800' },
  sub: { marginTop: 4, fontSize: 14 },
});
