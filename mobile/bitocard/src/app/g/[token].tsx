import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { BookUser, Gift } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Image } from 'expo-image';
import { Alert, StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { BrandTile, networkBrand } from '@/components/brand-tile';
import { ContactPicker } from '@/components/contact-picker';
import { SkeletonDetail } from '@/components/skeleton';
import { Button, Card, Chip, Field, Line, Notice, Page, T, useTheme } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { api, ApiError } from '@/lib/api';
import { claimStep, type GiftClaimView, giftStatusText, giftTitle, giftTokenPattern, keepChecking } from '@/lib/gifts';
import { formatMoney } from '@/lib/money';
import { allPages, cataloguePath } from '@/lib/products';
import type { Page as List, StoreProduct } from '@/lib/types';

/**
 * A gift's link (`bitocard.com/g/<token>`) opened in the app: the gift, who sent it and their message, then claiming
 * it: a number (airtime and data, its network told by BitoCard) or an email (gift cards), signed out for a public gift,
 * signed in for a private one. Before claiming, the number or email is shown back to confirm or change (a gift sent to
 * the wrong one cannot be taken back). While its order is on its way the screen checks every 3 seconds.
 */
export default function ClaimGift() {
  const theme = useTheme();
  const queries = useQueryClient();
  const { token: raw } = useLocalSearchParams<{ token?: string }>();
  const token = raw && giftTokenPattern.test(raw) ? raw : null;
  const { customer } = useAccount();
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [network, setNetwork] = useState<string | null>(null);
  // A gift card giveaway: the claimer's number and the code texted to it (each number claims once).
  const [number, setNumber] = useState('');
  const [code, setCode] = useState('');
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);

  const view = useQuery({
    queryKey: ['gift-claim', token],
    enabled: Boolean(token),
    queryFn: () => api<GiftClaimView>(`/v1/store/gifts/claim/${token}`),
    refetchInterval: query => (keepChecking(query.state.data) ? 3000 : false),
  });
  const claim = useMutation({
    mutationFn: () =>
      api<GiftClaimView>(`/v1/store/gifts/claim/${token}`, {
        body:
          view.data?.kind === 'gift_card'
            ? { ...(email.trim() ? { email: email.trim() } : {}), ...(view.data.confirm_number ? { phone: number.trim(), code: code.replace(/\D/g, '') } : {}) }
            : { phone: phone.trim(), ...(network ? { network } : {}) },
      }),
    onSuccess: claimed => queries.setQueryData(['gift-claim', token], claimed),
  });
  const sendCode = useMutation({
    mutationFn: () => api<{ object: 'gift_claim_code'; phone: string; expires_at: string }>(`/v1/store/gifts/claim/${token}/code`, { body: { phone: number.trim() } }),
    onSuccess: () => {
      setCodeSentTo(number.trim());
      setCode('');
    },
  });
  const codeSent = codeSentTo !== null && codeSentTo === number.trim();
  const needsNetwork = claim.error instanceof ApiError && claim.error.code === 'network_required';
  // Any-network airtime whose number's network could not be told: the claimer chooses it from what is on sale.
  const networks = useQuery({
    queryKey: ['products', 'airtime', view.data?.country],
    enabled: needsNetwork && Boolean(view.data),
    queryFn: () => allPages(cataloguePath('airtime', view.data!.country), path => api<List<StoreProduct>>(path)),
  });
  const brands = useMemo(() => [...new Map((networks.data?.data ?? []).map(product => [product.brand.slug, product.brand])).values()], [networks.data]);

  if (!token) {
    return (
      <Page>
        <Notice tone="bad">This gift link is not complete. Ask whoever sent it for the whole link.</Notice>
      </Page>
    );
  }
  if (view.isPending) {
    return (
      <Page>
        <SkeletonDetail lines={4} label="Opening the gift" />
      </Page>
    );
  }
  if (!view.data) {
    const missing = view.error instanceof ApiError && view.error.status === 404;
    return (
      <Page>
        <Notice tone="bad">{missing ? 'This gift link does not work. It may have been cancelled.' : 'The gift could not be opened. Check your connection and try again.'}</Notice>
        {missing ? null : <Button label="Try again" onPress={() => void view.refetch()} />}
      </Page>
    );
  }

  const gift = view.data;
  // A giveaway stays open while yours is sent: this claim's answer (or having claimed it signed in) says how it went.
  const yours = gift.giveaway ? (claim.data?.your_claim ?? (gift.claimed_by_you ? 'delivered' : null)) : null;
  const step = yours && yours !== 'failed' ? null : claimStep(gift, Boolean(customer));
  const amount = formatMoney(gift.face_value, gift.face_currency, { cents: false });
  // Shown back before anything is sent: the number as typed, or the email (the account's own when left empty).
  const confirmClaim = () => {
    const target = step === 'email' ? email.trim() || 'your account’s email' : phone.trim();
    const what = gift.kind === 'gift_card' ? 'gift card' : gift.kind === 'data' ? 'data' : 'airtime';
    Alert.alert(`Send the ${what} to ${target}?`, 'Check it carefully. Once sent it cannot be taken back.', [
      { text: 'Change it', style: 'cancel' },
      { text: 'Yes, claim it', onPress: () => claim.mutate() },
    ]);
  };
  const failure = claim.error instanceof ApiError ? claim.error.message : claim.error ? 'Something went wrong. Try again.' : null;

  const cardColor = gift.store.color && /^#[0-9a-f]{6}$/i.test(gift.store.color) ? gift.store.color : theme.navy;
  return (
    <Page>
      <View style={[styles.card, { backgroundColor: cardColor }]}>
        {gift.background_url ? (
          <View style={styles.bannerSquare} pointerEvents="none">
            {/* A square on the card's right edge (the full height), fading into the card's colour on its left. */}
            <Image source={{ uri: gift.background_url }} style={StyleSheet.absoluteFill} contentFit="cover" accessibilityIgnoresInvertColors />
            <Svg style={StyleSheet.absoluteFill} preserveAspectRatio="none" viewBox="0 0 100 100">
              <Defs>
                <LinearGradient id="fade" x1="0" y1="0" x2="1" y2="0">
                  <Stop offset="0" stopColor={cardColor} stopOpacity={1} />
                  <Stop offset="0.16" stopColor={cardColor} stopOpacity={0.82} />
                  <Stop offset="0.42" stopColor={cardColor} stopOpacity={0.35} />
                  <Stop offset="0.7" stopColor={cardColor} stopOpacity={0} />
                </LinearGradient>
              </Defs>
              <Rect x="0" y="0" width="100" height="100" fill="url(#fade)" />
            </Svg>
          </View>
        ) : null}
        <View style={styles.row}>
          <T kind="small" color="#ffffff" style={{ flex: 1 }}>
            {gift.store.subdomain === 'bitocard' ? 'Bitocard Gift' : gift.store.name}
          </T>
          <Gift color="#ffffff" size={20} />
        </View>
        <View style={styles.row}>
          {gift.network ? <BrandTile brand={networkBrand(gift.network, gift.network.toUpperCase())} size={48} /> : null}
          <View style={{ flex: 1 }}>
            <T kind="title" color="#ffffff">
              {gift.kind === 'data' ? giftTitle(gift) : amount}
            </T>
            {gift.kind === 'data' ? null : <T color="#ffd1e8">{giftTitle(gift)}</T>}
          </View>
        </View>
        <T color="#ffffff">{gift.giveaway ? `A giveaway from ${gift.sender_name}` : `A gift from ${gift.sender_name}`}</T>
        {gift.message ? <T color="#dbe1ff">{gift.message}</T> : null}
      </View>

      <Card>
        <Line label="Status" value={giftStatusText[gift.status]} strong />
        {gift.status === 'open' ? <Line label="Claim by" value={new Date(gift.expires_at).toLocaleDateString()} /> : null}
        {gift.giveaway && gift.status === 'open' ? <Line label="Places left" value={`${gift.giveaway.left} of ${gift.giveaway.claims} (one each)`} strong /> : null}
        {gift.phone ? <Line label="Sent to" value={gift.phone} /> : null}
        {gift.email ? <Line label="Code emailed to" value={gift.email} /> : null}
      </Card>

      {gift.status === 'claiming' ? <Notice tone="good">Your gift is on its way. This page updates by itself.</Notice> : null}
      {gift.giveaway && yours === 'delivered' ? <Notice tone="good">{gift.kind === 'gift_card' ? 'Done: the code is in your email.' : 'Done: it was sent to your number.'}</Notice> : null}
      {gift.giveaway && yours === 'on_its_way' ? <Notice tone="good">Your gift is on its way. It usually arrives in under a minute.</Notice> : null}
      {gift.giveaway && yours === 'failed' ? <Notice tone="bad">That could not be sent. Try another number.</Notice> : null}
      {gift.giveaway && gift.status === 'open' && gift.giveaway.left === 0 && !yours ? <Notice>Every place is taken for now. A place frees up if someone’s claim fails.</Notice> : null}
      {!gift.giveaway && gift.status === 'claimed' && gift.claimed_by_you ? <Notice tone="good">{gift.kind === 'gift_card' ? 'Done: the code is in your email.' : 'Done: it was sent to your number.'}</Notice> : null}
      {gift.failure_reason && gift.status === 'open' ? <Notice tone="bad">{gift.failure_reason}</Notice> : null}
      {step === 'waiting' ? <Notice>This gift is being updated by its sender. Try again later.</Notice> : null}

      {step === 'sign_in' ? (
        <>
          <Notice>This gift is for someone with a BitoCard account. Sign in to claim it.</Notice>
          <Button label="Sign in to claim" onPress={() => router.push({ pathname: '/signin', params: { next: `/g/${token}` } })} />
          <Button kind="secondary" label="Create an account" onPress={() => router.push({ pathname: '/signup', params: { gift: token } })} />
        </>
      ) : null}

      {step === 'phone' ? (
        <>
          <Field
            label={`Your mobile number (${gift.country})`}
            value={phone}
            onChangeText={text => {
              setPhone(text);
              setNetwork(null);
            }}
            action={{ label: 'Choose from your contacts', icon: BookUser, onPress: () => setPicking(true) }}
            keyboardType="phone-pad"
            autoComplete="tel"
            textContentType="telephoneNumber"
            hint={gift.network ? `This gift is for ${gift.network.toUpperCase()} numbers.` : 'Any network: we tell it from your number.'}
          />
          <ContactPicker
            visible={picking}
            country={gift.country}
            onClose={() => setPicking(false)}
            onPick={contact => {
              setPicking(false);
              setPhone(contact.national);
              setNetwork(null);
            }}
          />
          {needsNetwork ? (
            <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Network">
              <T kind="label">Your network</T>
              <View style={styles.wrap}>
                {brands.map(brand => (
                  <Chip key={brand.slug} label={brand.name} ring icon={<BrandTile brand={brand} size={28} />} selected={network === brand.slug} onPress={() => setNetwork(brand.slug)} />
                ))}
              </View>
            </View>
          ) : null}
          <T kind="small" muted>
            {gift.kind === 'data' ? 'Data' : 'Airtime'} sent to a number cannot be taken back.
          </T>
        </>
      ) : null}

      {step === 'email' ? (
        <>
          <Field
            label={customer ? 'Email the code to (leave empty for your account’s)' : 'Email the code to'}
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            textContentType="emailAddress"
          />
          <T kind="small" muted>
            The code goes only to this email address. A gift card cannot be taken back once claimed.
          </T>
          {gift.confirm_number ? (
            <Card style={{ gap: 10 }}>
              <T kind="small">One claim per mobile number. We text a code to yours to check it is yours.</T>
              <Field
                label={`Your mobile number (${gift.number_country ?? gift.country})`}
                value={number}
                onChangeText={setNumber}
                keyboardType="phone-pad"
                autoComplete="tel"
                textContentType="telephoneNumber"
              />
              {sendCode.error ? <Notice tone="bad">{sendCode.error instanceof ApiError ? sendCode.error.message : 'The code could not be sent. Try again.'}</Notice> : null}
              <Button kind="secondary" label={codeSent ? 'Send a new code' : 'Text me a code'} onPress={() => sendCode.mutate()} busy={sendCode.isPending} disabled={number.replace(/\D/g, '').length < 7} />
              {codeSent ? (
                <Field label="The code we texted you" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={6} hint="It expires in 10 minutes." />
              ) : null}
            </Card>
          ) : null}
        </>
      ) : null}

      {failure && !needsNetwork ? <Notice tone="bad">{failure}</Notice> : null}
      {needsNetwork && !network ? <Notice>We could not tell this number’s network. Choose it, then claim.</Notice> : null}
      {step === 'phone' || step === 'email' ? (
        <Button label="Claim" onPress={confirmClaim} busy={claim.isPending} disabled={(step === 'phone' && phone.replace(/\D/g, '').length < 7) || (step === 'email' && !customer && !email.includes('@')) || (step === 'email' && Boolean(gift.confirm_number) && (!codeSent || code.replace(/\D/g, '').length !== 6)) || (needsNetwork && !network)} />
      ) : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 24, padding: 20, gap: 12, overflow: 'hidden' },
  bannerSquare: { position: 'absolute', top: 0, right: 0, bottom: 0, aspectRatio: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
