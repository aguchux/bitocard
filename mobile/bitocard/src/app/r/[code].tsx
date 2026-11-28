import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';

import { SkeletonText } from '@/components/skeleton';
import { Page } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { keepReferralCode } from '@/lib/referral-code';
import { cleanReferralCode } from '@/lib/referrals';

/** Codes whose visit was already counted while the app runs: a screen drawn twice counts once. */
const counted = new Set<string>();

/**
 * A referral link (`bitocard.com/r/<code>`) opened the app: the visit is counted (as the app's, by its `BitoCard-App`
 * header), the code is kept for sign-up, and the customer goes on: to Create your account when signed out, else Home.
 */
export default function ReferralLink() {
  const { code: raw } = useLocalSearchParams<{ code?: string }>();
  const { customer } = useAccount();
  const code = cleanReferralCode(raw);

  useEffect(() => {
    if (code && !counted.has(code)) {
      counted.add(code);
      void api('/v1/store/promotions/referral-visits', { body: { code } }).catch(() => undefined);
    }
  }, [code]);

  useEffect(() => {
    if (customer === undefined) return;
    if (customer || !code) {
      router.replace('/');
      return;
    }
    void keepReferralCode(code).then(() => router.replace({ pathname: '/signup', params: { ref: code } }));
  }, [customer, code]);

  return (
    <Page>
      <SkeletonText lines={2} label="Opening your invitation" />
    </Page>
  );
}
