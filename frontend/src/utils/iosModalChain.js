import { Platform } from 'react-native';

/** Evita abrir un segundo Modal / pantalla en iOS antes de que el anterior termine de cerrarse. */
export function runAfterIosModalDismiss(action, ms) {
  const delayMs = ms ?? (Platform.OS === 'ios' ? 800 : 0);
  if (delayMs > 0) {
    setTimeout(action, delayMs);
  } else {
    action();
  }
}
