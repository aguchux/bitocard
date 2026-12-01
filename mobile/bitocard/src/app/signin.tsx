import { type Href, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { Button, Field, Notice, Page, T } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { api, ApiError } from '@/lib/api';
import { safeNext } from '@/lib/links';
import type { SessionReply } from '@/lib/types';

/**
 * Sign in with the bitocard.com account's email and password; an unconfirmed email goes on to its code. `next` (an app
 * path, such as a private gift's claim) is where a confirmed account goes back to; else Home.
 */
export default function SignIn() {
  const { signedIn } = useAccount();
  const { next } = useLocalSearchParams<{ next?: string }>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    if (!email.trim() || !password) return setError('Enter your email and password.');
    setBusy(true);
    try {
      const customer = await signedIn(await api<SessionReply>('/v1/store/account/signin', { body: { email: email.trim(), password } }));
      // An app path checked by `safeNext`; typed routes cannot know it ahead.
      router.replace(customer.email_verified ? (safeNext(next) as Href) : '/verify');
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page>
      <T kind="title" accessibilityRole="header">
        Welcome back
      </T>
      <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="emailAddress" />
      <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" textContentType="password" onSubmitEditing={submit} />
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <Button label="Sign in" onPress={submit} busy={busy} />
      <Button kind="secondary" label="Create an account" onPress={() => router.replace('/signup')} />
      <Button kind="secondary" label="Forgot your password?" onPress={() => router.push('/forgot-password')} />
    </Page>
  );
}

