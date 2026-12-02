import { Platform } from 'react-native';
import { getToken, saveToken, removeToken } from '../utils/storage';

const PREFIX = 'navState:v1:';

export function navPersistenceKey(clubId, rol) {
  return `${PREFIX}${clubId || 'none'}:${rol || 'none'}`;
}

export async function loadNavigationState(clubId, rol) {
  if (Platform.OS !== 'web') return undefined;
  try {
    const raw = await getToken(navPersistenceKey(clubId, rol));
    if (!raw) return undefined;
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export async function saveNavigationState(clubId, rol, state) {
  if (Platform.OS !== 'web' || !state) return;
  try {
    await saveToken(navPersistenceKey(clubId, rol), JSON.stringify(state));
  } catch {
    /* ignore quota / private mode */
  }
}

/** Drop persisted trees (logout / workspace switch). */
export async function clearNavigationState(clubId, rol) {
  if (Platform.OS !== 'web') return;
  try {
    if (clubId || rol) {
      await removeToken(navPersistenceKey(clubId, rol));
    }
    if (typeof localStorage !== 'undefined') {
      const keys = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (k && k.startsWith(PREFIX)) keys.push(k);
      }
      keys.forEach((k) => localStorage.removeItem(k));
    }
  } catch {
    /* ignore */
  }
}

/** Only restore if the saved root screen matches the boot destination. */
export function navigationStateMatchesBoot(state, bootRoute) {
  if (!state?.routes?.length || !bootRoute) return false;
  const idx = typeof state.index === 'number' ? state.index : 0;
  return state.routes[idx]?.name === bootRoute;
}
