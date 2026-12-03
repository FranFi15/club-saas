/**
 * One-shot bridge between MemberPaymentsScreen and TransferProofPickScreen.
 * Avoids fragile route-param handoffs that can leave the user stuck on the loading screen.
 */

let resolver = null;

/** Arm before navigating to TransferProofPick; resolves when that screen finishes. */
export function armTransferProofPick() {
  if (resolver) {
    resolver({ canceled: true });
    resolver = null;
  }
  return new Promise((resolve) => {
    resolver = resolve;
  });
}

export function resolveTransferProofPick(result) {
  if (!resolver) return;
  const done = resolver;
  resolver = null;
  done(result || { canceled: true });
}

export function cancelTransferProofPick() {
  resolveTransferProofPick({ canceled: true });
}
