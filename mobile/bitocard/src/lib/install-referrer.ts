import * as Application from 'expo-application';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { keepReferralCode, readReferralCode } from '@/lib/referral-code';
import { referralFromInstall } from '@/lib/referrals';

/** Set once Play's install referrer has been read, so it is asked only on the first launch after installing. */
const readKey = 'bitocard.install_referrer_read';

/**
 * On Android's first launch, keeps the referral code Play passed with the install (from bitocard.com's `/r/<code>` page)
 * for sign-up, unless a code is already kept (a link opened the app). The visit was counted on the website. Never
 * throws: no referrer, an old Play Store or no Play at all simply means no code.
 */
export async function takeInstallReferral() {
  if (Platform.OS !== 'android') return;
  try {
    if (await SecureStore.getItemAsync(readKey)) return;
    const code = referralFromInstall(await Application.getInstallReferrerAsync());
    if (code && !(await readReferralCode())) await keepReferralCode(code);
    await SecureStore.setItemAsync(readKey, '1');
  } catch {
    // Play could not be asked now: tried again on the next launch.
  }
}
