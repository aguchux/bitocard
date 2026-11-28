import * as SecureStore from 'expo-secure-store';

import { cleanReferralCode } from '@/lib/referrals';

/**
 * The referral code the app was opened with (a `bitocard.com/r/<code>` link), kept on the phone until the customer
 * signs up, so the invitation still counts if they close the app first. Cleared once they have signed up.
 */
const key = 'bitocard.referral_code';

export const readReferralCode = async () => cleanReferralCode(await SecureStore.getItemAsync(key).catch(() => null));
export const keepReferralCode = (code: string) => SecureStore.setItemAsync(key, code).catch(() => undefined);
export const clearReferralCode = () => SecureStore.deleteItemAsync(key).catch(() => undefined);
