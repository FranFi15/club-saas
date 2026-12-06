import React, { useCallback, useContext, useEffect, useState } from 'react';
import { View, Text, Switch, Linking, Platform, AppState, StyleSheet } from 'react-native';
import ButtonDotsLoader from './ButtonDotsLoader';
import { Ionicons } from '@expo/vector-icons';
import { ClubContext } from '../context/ClubContext';
import { ThemeContext } from '../context/ThemeContext';
import { profileCardStyles } from './ProfileInfoRow';
import CustomAlert from './CustomAlert';
import {
  disablePushNotifications,
  enablePushNotifications,
  getNotificationPermissionStatus,
  isPushEnabledByUser,
  isExpoGo,
} from '../services/pushNotifications';

/** Show the toggle on iOS/Android app builds (hide on web / Expo Go). */
function canShowPushToggle() {
  if (isExpoGo()) return false;
  return Platform.OS === 'ios' || Platform.OS === 'android';
}

export default function ProfileNotificationToggle({ embedded = false, isLast = false }) {
  const { clubData } = useContext(ClubContext);
  const { theme } = useContext(ThemeContext);
  const colorMarca = clubData?.primaryColor || '#3b82f6';
  const show = canShowPushToggle();

  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [alertConfig, setAlertConfig] = useState({
    visible: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  const loadState = useCallback(async () => {
    if (!show) {
      setLoading(false);
      setEnabled(false);
      return;
    }
    const userEnabled = await isPushEnabledByUser();
    const permission = await getNotificationPermissionStatus();
    setEnabled(userEnabled && permission === 'granted');
    setLoading(false);
  }, [show]);

  useEffect(() => {
    loadState();
  }, [loadState]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') loadState();
    });
    return () => sub.remove();
  }, [loadState]);

  if (!show) return null;

  const showAlert = (title, message, onConfirm) => {
    setAlertConfig({
      visible: true,
      title,
      message,
      onConfirm: () => {
        setAlertConfig((prev) => ({ ...prev, visible: false }));
        onConfirm?.();
      },
    });
  };

  const openSettings = () => {
    if (Platform.OS === 'ios') {
      Linking.openURL('app-settings:');
    } else {
      Linking.openSettings();
    }
  };

  const handleToggle = async (next) => {
    if (busy || !clubData?.urlIdentifier) return;
    setBusy(true);
    try {
      if (next) {
        const permission = await getNotificationPermissionStatus();
        if (permission === 'denied') {
          showAlert(
            'Permiso bloqueado',
            'Activá las notificaciones desde los ajustes del celular.',
            openSettings,
          );
          return;
        }
        const token = await enablePushNotifications(clubData.urlIdentifier);
        const finalPermission = await getNotificationPermissionStatus();
        const ok = Boolean(token) || finalPermission === 'granted';
        setEnabled(ok);
        if (!ok) {
          showAlert(
            'No se pudo activar',
            'No pudimos habilitar las notificaciones. Revisá los permisos del sistema.',
          );
        }
      } else {
        await disablePushNotifications(clubData.urlIdentifier);
        setEnabled(false);
      }
    } finally {
      setBusy(false);
    }
  };

  const row = (
    <View
      style={[
        styles.row,
        {
          borderBottomColor: theme.border,
          borderBottomWidth: embedded && !isLast ? 1 : 0,
          paddingHorizontal: embedded ? 0 : 16,
        },
      ]}
    >
      <Ionicons name="notifications-outline" size={18} color={theme.icon} />
      <Text style={[styles.title, { color: theme.text }]}>Permitir notificaciones</Text>
      {loading || busy ? (
        <ButtonDotsLoader color="#64748b" />
      ) : (
        <Switch
          value={enabled}
          onValueChange={handleToggle}
          trackColor={{ false: theme.border, true: colorMarca + '88' }}
          thumbColor={enabled ? colorMarca : theme.textMuted}
        />
      )}
    </View>
  );

  return (
    <>
      {embedded ? (
        row
      ) : (
        <View
          style={[
            profileCardStyles.card,
            {
              backgroundColor: theme.surface,
              borderColor: theme.border,
              paddingVertical: 2,
            },
          ]}
        >
          {row}
        </View>
      )}

      <CustomAlert
        visible={alertConfig.visible}
        title={alertConfig.title}
        message={alertConfig.message}
        onConfirm={alertConfig.onConfirm}
      />
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 58,
    paddingVertical: 12,
  },
  title: { flex: 1, fontSize: 14, fontWeight: '700' },
});
