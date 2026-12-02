import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Gift } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button, Field, Notice, Page, T, useTheme } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { api, ApiError } from '@/lib/api';
import { giftTokenPattern } from '@/lib/gifts';
import { formatMoney } from '@/lib/money';
import { clearReferralCode, readReferralCode } from '@/lib/referral-code';
import { cleanReferralCode, type Promotions } from '@/lib/referrals';
import type { Market, SessionReply } from '@/lib/types';

/**
 * Create a bitocard.com account: name, email, the country (fixed for good: the wallet is in its currency) and a
 * password, and the code of whoever invited them (filled in when a referral link opened the app). The API emails a
 * 6-digit code at once; the next screen takes it. The welcome bonus, where it runs, is paid once the email is confirmed.
 */
export default function SignUp() {
  const theme = useTheme();
  const { signedIn } = useAccount();
  const markets = useQuery({ queryKey: ['markets'], queryFn: () => api<{ data: Market[] }>('/v1/countries'), staleTime: 60 * 60_000 });
  const promotions = useQuery({ queryKey: ['promotions'], queryFn: () => api<Promotions>('/v1/store/promotions'), staleTime: 10 * 60_000 });
  const { ref, gift } = useLocalSearchParams<{ ref?: string; gift?: string }>();
  // Signing up from a gift's page: its sender counts as who invited them (without a referral code).
  const giftToken = gift && giftTokenPattern.test(gift) ? gift : undefined;
  const [referral, setReferral] = useState(() => cleanReferralCode(ref) ?? '');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [country, setCountry] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; param?: string } | null>(null);

  // A code kept from a referral link opened earlier fills the field, unless one is already there.
  useEffect(() => {
    void readReferralCode().then(kept => {
      if (kept) setReferral(current => current || kept);
    });
  }, []);

  const submit = async () => {
    setError(null);
    if (name.trim().length < 2) return setError({ message: 'Enter your name.', param: 'name' });
    if (!email.trim()) return setError({ message: 'Enter your email.', param: 'email' });
    if (!country) return setError({ message: 'Choose your country.', param: 'country' });
    if (password.length < 10) return setError({ message: 'Use at least 10 characters.', param: 'password' });
    if (referral.trim() && !cleanReferralCode(referral)) return setError({ message: 'A referral code is 4 to 16 letters and numbers.', param: 'referral_code' });
    setBusy(true);
    try {
      const referral_code = cleanReferralCode(referral) ?? undefined;
      await signedIn(await api<SessionReply>('/v1/store/account/signup', { body: { name: name.trim(), email: email.trim(), country, password, referral_code, ...(giftToken ? { gift_token: giftToken } : {}) } }));
      await clearReferralCode();
      router.replace('/verify');
    } catch (failure) {
      setError(failure instanceof ApiError ? { message: failure.message, param: failure.param } : { message: 'Something went wrong. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  const fieldError = (param: string) => (error?.param === param ? error.message : null);
  const welcome = promotions.data?.welcome?.app ? formatMoney(promotions.data.welcome.app, 'USD') : null;

  return (
    <Page>
      <T kind="title" accessibilityRole="header">
        Create your account
      </T>
      {welcome ? (
        <View style={[styles.bonus, { backgroundColor: theme.pinkSoft }]} accessible accessibilityLabel={`Get ${welcome} when you confirm your email`}>
          <Gift color={theme.pinkText} size={22} />
          <T style={{ flex: 1 }}>Get {welcome} in your wallet when you confirm your email.</T>
        </View>
      ) : null}
      <Field label="Full name" value={name} onChangeText={setName} autoComplete="name" textContentType="name" error={fieldError('name')} />
      <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="emailAddress" error={fieldError('email')} />

      <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Country">
        <T kind="label">Country</T>
        {markets.data?.data.map(market => {
          const on = market.code === country;
          return (
            <Pressable
              key={market.code}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`${market.name}, ${market.currency}`}
              onPress={() => setCountry(market.code)}
              style={[styles.option, { backgroundColor: theme.card, borderColor: on ? theme.pink : theme.line, borderWidth: on ? 2 : 1 }]}>
              <T style={{ flex: 1 }}>{market.name}</T>
              <T kind="small" muted>
                {market.currency}
              </T>
            </Pressable>
          );
        })}
        {markets.isError ? <Notice tone="bad">The countries could not be loaded. Check your connection.</Notice> : null}
        <T kind="small" color={fieldError('country') ? theme.bad : theme.textSecondary}>
          {fieldError('country') ?? "Your wallet is in this country's currency. It can't be changed later."}
        </T>
      </View>

      <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" hint="At least 10 characters." error={fieldError('password')} />
      <Field
        label="Referral code (optional)"
        value={referral}
        onChangeText={text => setReferral(text.toUpperCase())}
        autoCapitalize="characters"
        autoCorrect={false}
        hint="From the friend who invited you."
        error={fieldError('referral_code')}
      />
      {error && !error.param ? <Notice tone="bad">{error.message}</Notice> : null}
      <T kind="small" muted>
        By continuing you accept BitoCard&apos;s terms of use and privacy notice (legals.bitocard.com).
      </T>
      <Button label="Continue" onPress={submit} busy={busy} />
    </Page>
  );
}

const styles = StyleSheet.create({
  bonus: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 16, padding: 14 },
  option: { minHeight: 52, borderRadius: 14, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
});
