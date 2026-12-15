import * as SecureStore from 'expo-secure-store';

/**
 * Whether this phone has seen the welcome slides: shown once, on the first launch, before the welcome screen. Kept on
 * the phone (not the account), so a new install shows them again; a store that cannot be read counts as seen, so the
 * slides never stand in anyone's way.
 */
const seenKey = 'bitocard.welcome_slides_seen';

export async function welcomeSlidesSeen(): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(seenKey)) === '1';
  } catch {
    return true;
  }
}

export async function markWelcomeSlidesSeen() {
  try {
    await SecureStore.setItemAsync(seenKey, '1');
  } catch {
    // Shown again next time; nothing else depends on it.
  }
}
