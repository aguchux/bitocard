import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Check, Globe2, ImagePlus, X } from 'lucide-react-native';
import { Image } from 'expo-image';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { BrandTile } from '@/components/brand-tile';
import { Sheet, sheetCloseMs } from '@/components/sheet';
import { SkeletonChips } from '@/components/skeleton';
import { Button, Card, Chip, Field, Line, Notice, Page, Segmented, T, useTheme } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { api, ApiError } from '@/lib/api';
import { confirmOnPhone, useMoneyKey } from '@/lib/biometrics';
import { claimsOf, expiryChoices, giftMessageProblem, type GiftKind, type GiftOptions, type GiftPreview, type StoreGift } from '@/lib/gifts';
import { formatMoney, toMinor } from '@/lib/money';
import { uploadBanner } from '@/lib/banner-upload';
import { pickBanner, prepareBanner } from '@/lib/photo';
import { allPages, cataloguePath } from '@/lib/products';
import type { Page as List, StoreBrand, StoreProduct, StoreProductDetail } from '@/lib/types';

const presets = [100, 200, 500, 1000, 2000, 5000];

/**
 * Send a gift: airtime (one network, or any network chosen by the claimer's number), data (a network's plan) or a gift
 * card (`?card=<key>`, from its page's Send as a gift); public or private, a message and how long it lasts. The price
 * set aside comes first (`preview`), then the terms are ticked and the gift sent, confirmed on the phone; the money is
 * set aside from the wallet at once and anything not used comes back.
 */
export default function SendGift() {
  const theme = useTheme();
  const queries = useQueryClient();
  const params = useLocalSearchParams<{ kind?: string; card?: string; product?: string }>();
  const { customer } = useAccount();
  const country = customer?.country ?? 'NG';
  const currency = customer?.currency ?? 'NGN';
  const [kind, setKind] = useState<GiftKind>(params.card ? 'gift_card' : params.kind === 'data' ? 'data' : 'airtime');
  const [brand, setBrand] = useState<string | null>(null);
  const [plan, setPlan] = useState<StoreProduct | null>(null);
  const [amount, setAmount] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [recipient, setRecipient] = useState('');
  const [people, setPeople] = useState('1');
  const [message, setMessage] = useState('');
  const [from, setFrom] = useState('');
  // The optional banner behind the gift's card: uploaded as soon as it is chosen, then sent with the gift by its id.
  const [banner, setBanner] = useState<{ id: string; url: string } | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const [preview, setPreview] = useState<GiftPreview | null>(null);
  const [accepted, setAccepted] = useState(false);
  // The price is confirmed in a sheet over the form (pulled up on phones, centred on wide screens).
  const [sheet, setSheet] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const key = useMoneyKey();

  const options = useQuery({ queryKey: ['gift-options'], queryFn: () => api<GiftOptions>('/v1/store/gifts/options') });
  const topups = useQuery({
    queryKey: ['products', kind, country, currency],
    enabled: kind !== 'gift_card',
    queryFn: () => allPages(cataloguePath(kind, country, currency), path => api<List<StoreProduct>>(path)),
  });
  const card = useQuery({
    queryKey: ['product', params.card, currency],
    enabled: kind === 'gift_card' && Boolean(params.card),
    queryFn: () => api<StoreProductDetail>(`/v1/store/products/${encodeURIComponent(params.card!)}?currency=${currency}`),
  });
  const brands = useMemo(() => {
    const seen = new Map<string, StoreBrand>();
    for (const product of topups.data?.data ?? []) if (product.country === country && !seen.has(product.brand.slug)) seen.set(product.brand.slug, product.brand);
    return [...seen.values()];
  }, [topups.data, country]);
  // Opened from a top-up's Send as a gift (`?product=`): its network (and plan, for data) chosen once the list is in.
  const [seeded, setSeeded] = useState(!params.product);
  if (!seeded && topups.data) {
    const start = topups.data.data.find(product => product.id === params.product && product.country === country);
    if (start) {
      setBrand(start.brand.slug);
      if (kind === 'data') setPlan(start);
    }
    setSeeded(true);
  }
  const forBrand = (topups.data?.data ?? []).filter(product => product.brand.slug === brand && product.country === country);
  // Airtime on one network is its any-amount product; "any network" names only the country.
  const airtime = kind === 'airtime' && brand ? forBrand.find(product => product.denomination_type === 'range') ?? forBrand[0] : undefined;
  const faceCurrency = kind === 'gift_card' ? (card.data?.face_currency ?? currency) : (airtime?.face_currency ?? currency);

  const changed = () => {
    setPreview(null);
    setSheet(false);
    setAccepted(false);
    setProblem(null);
  };

  /** What is asked of the API, or why it cannot be asked yet. */
  const request = (): Record<string, unknown> | string => {
    const claims = claimsOf(people);
    if (!claims) return 'Enter how many people can claim it.';
    // Who it is from, spaces tidied (the API checks the rest: letters and numbers, no links, numbers or codes).
    const fromName = from.trim().replace(/\s+/g, ' ');
    if (fromName.length === 1) return 'Write at least 2 characters in From, or leave it empty.';
    const base: Record<string, unknown> = {
      kind,
      visibility,
      ...(message.trim() ? { message: message.trim() } : {}),
      ...(fromName ? { from_name: fromName } : {}),
      ...(days ? { expires_in_days: days } : {}),
      ...(visibility === 'private' && claims === 1 && recipient.trim() ? { recipient_email: recipient.trim() } : {}),
      ...(claims > 1 ? { claims } : {}),
      ...(banner ? { background_id: banner.id } : {}),
    };
    if (message.trim() && giftMessageProblem(message.trim())) return giftMessageProblem(message.trim())!;
    if (kind === 'data') return plan ? { ...base, product_id: plan.id } : 'Choose a network and a data plan.';
    const value = toMinor(amount, faceCurrency);
    if (!value) return 'Enter the amount.';
    if (kind === 'gift_card') return card.data ? { ...base, product_id: card.data.id, amount: value } : 'Open the gift card you want to send.';
    if (brand === null) return 'Choose a network, or any network.';
    return brand === 'any' ? { ...base, country, amount: value } : airtime ? { ...base, product_id: airtime.id, amount: value } : 'This network has no airtime on sale right now.';
  };

  const ask = useMutation({
    mutationFn: () => {
      const body = request();
      if (typeof body === 'string') throw new Error(body);
      return api<GiftPreview>('/v1/store/gifts', { body: { ...body, preview: true } });
    },
    onSuccess: next => {
      setPreview(next);
      setAccepted(false);
      setSheet(true);
    },
    onError: error => setProblem(error instanceof Error ? error.message : 'Something went wrong.'),
  });
  const addBanner = useMutation({
    mutationFn: async () => {
      const { photo, refused } = await pickBanner();
      if (refused) throw new Error('Allow BitoCard to see your photos to add a banner.');
      if (!photo) return null;
      return uploadBanner(await prepareBanner(photo));
    },
    onSuccess: added => added && setBanner({ id: added.id, url: added.url }),
  });
  const send = useMutation({
    mutationFn: async () => {
      const body = request();
      if (typeof body === 'string' || !preview) throw new Error(typeof body === 'string' ? body : 'See the price first.');
      if (!(await confirmOnPhone(`Send a gift for ${formatMoney(preview.amount, preview.currency)}`))) return null;
      return api<StoreGift>('/v1/store/gifts', { body: { ...body, expected_amount: preview.amount, terms_version: preview.terms_version }, idempotencyKey: key.current(), transaction: true });
    },
    onSuccess: gift => {
      if (!gift) return;
      key.settle();
      void queries.invalidateQueries({ queryKey: ['gifts'] });
      void queries.invalidateQueries({ queryKey: ['wallet'] });
      router.replace({ pathname: '/gifts/[id]', params: { id: gift.id } });
    },
    onError: error => {
      key.settle(error);
      if (error instanceof ApiError && error.code === 'price_changed') setPreview(null);
    },
  });

  if (options.data && !options.data.available) {
    return (
      <Page>
        <Notice>Gifts are not available here yet.</Notice>
      </Page>
    );
  }

  const sendError = send.error instanceof ApiError ? send.error : null;
  const range = kind === 'gift_card' ? card.data?.range : null;

  return (
    <Page>
      <T kind="title" accessibilityRole="header">
        Send a Bitocard Gift
      </T>
      <Segmented
        label="What to send"
        value={kind}
        onChange={next => {
          setKind(next);
          setBrand(null);
          setPlan(null);
          setAmount('');
          changed();
        }}
        options={[
          { key: 'airtime', label: 'Airtime' },
          { key: 'data', label: 'Data' },
          { key: 'gift_card', label: 'Gift card' },
        ]}
      />

      {kind !== 'gift_card' ? (
        <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Network">
          <T kind="label">Network</T>
          {topups.isPending ? <SkeletonChips count={4} label="Loading the networks" /> : null}
          {topups.isError ? <Notice tone="bad">The networks could not be loaded. Check your connection.</Notice> : null}
          <View style={styles.wrap}>
            {kind === 'airtime' ? (
              <Chip
                label="Any network"
                ring
                icon={<Globe2 color={theme.text} size={22} />}
                selected={brand === 'any'}
                onPress={() => {
                  setBrand('any');
                  changed();
                }}
              />
            ) : null}
            {brands.map(item => (
              <Chip
                key={item.slug}
                label={item.name}
                ring
                icon={<BrandTile brand={item} size={28} />}
                selected={item.slug === brand}
                onPress={() => {
                  setBrand(item.slug);
                  setPlan(null);
                  changed();
                }}
              />
            ))}
          </View>
          <T kind="small" muted>
            {kind === 'airtime' ? 'Any network: whoever claims it gets airtime on their own network.' : 'A data plan belongs to one network: only a number on it can claim the gift.'}
          </T>
        </View>
      ) : null}

      {kind === 'data' && brand ? (
        <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Data plan">
          <T kind="label">Plan</T>
          {forBrand.length === 0 ? <Notice>This network has no data plans on sale right now.</Notice> : null}
          {forBrand.map(product => (
            <Chip
              key={product.id}
              ring
              selected={plan?.id === product.id}
              label={`${product.name} · ${formatMoney(product.from, product.face_currency, { cents: false })}`}
              onPress={() => {
                setPlan(product);
                changed();
              }}
            />
          ))}
        </View>
      ) : null}

      {kind === 'gift_card' ? (
        params.card ? (
          card.data ? (
            <View style={{ gap: 8 }}>
              <T kind="label">{card.data.name}</T>
              {card.data.denominations ? (
                <View style={styles.wrap} accessibilityRole="radiogroup" accessibilityLabel="Value">
                  {card.data.denominations.map(value => (
                    <Chip
                      key={value}
                      label={formatMoney(value, card.data!.face_currency, { cents: false })}
                      selected={toMinor(amount, faceCurrency) === value}
                      onPress={() => {
                        setAmount(String(value / 100));
                        changed();
                      }}
                    />
                  ))}
                </View>
              ) : (
                <Field
                  label={`Value (${faceCurrency})`}
                  value={amount}
                  onChangeText={text => {
                    setAmount(text);
                    changed();
                  }}
                  keyboardType="decimal-pad"
                  hint={range ? `${formatMoney(range.min, faceCurrency, { cents: false })} to ${formatMoney(range.max, faceCurrency, { cents: false })}` : undefined}
                />
              )}
              <T kind="small" muted>
                Gift cards are priced by a rate that moves: a little more is set aside, and anything not used comes back.
              </T>
            </View>
          ) : card.isError ? (
            <Notice tone="bad">The gift card could not be loaded. Check your connection.</Notice>
          ) : (
            <SkeletonChips count={3} label="Loading the gift card" />
          )
        ) : (
          <>
            <Notice>Open the gift card you want to send and choose Send as a gift.</Notice>
            <Button kind="secondary" label="Browse gift cards" onPress={() => router.push({ pathname: '/gift-cards', params: { mode: 'buy' } })} />
          </>
        )
      ) : null}

      {kind === 'airtime' && brand ? (
        <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Amount">
          <T kind="label">Amount</T>
          <View style={styles.wrap}>
            {presets.map(unit => (
              <Chip
                key={unit}
                label={formatMoney(unit * 100, faceCurrency, { cents: false })}
                selected={toMinor(amount, faceCurrency) === unit * 100}
                onPress={() => {
                  setAmount(String(unit));
                  changed();
                }}
              />
            ))}
          </View>
          <Field
            label={`Or type an amount (${faceCurrency})`}
            value={amount}
            onChangeText={text => {
              setAmount(text);
              changed();
            }}
            keyboardType="decimal-pad"
          />
        </View>
      ) : null}

      <View style={{ gap: 8 }}>
        <T kind="label">Who can claim it</T>
        <Segmented
          label="Who can claim it"
          value={visibility}
          onChange={next => {
            setVisibility(next);
            changed();
          }}
          options={[
            { key: 'public', label: 'Anyone with link' },
            { key: 'private', label: 'Signed-in only' },
          ]}
        />
        <T kind="small" muted>
          {visibility === 'public' ? 'Anyone who opens the link can claim it, no account needed.' : 'Only customers signed in to BitoCard can claim it.'}
        </T>
      </View>
      <Field
        label="How many people can claim it"
        value={people}
        onChangeText={text => {
          setPeople(text.replace(/\D/g, '').slice(0, 5));
          changed();
        }}
        keyboardType="number-pad"
        hint="1 for one person. More makes it a giveaway: one link, and each number or account claims once."
      />
      {visibility === 'private' && claimsOf(people) === 1 ? (
        <Field
          label="Only for this email (optional)"
          value={recipient}
          onChangeText={text => {
            setRecipient(text);
            changed();
          }}
          keyboardType="email-address"
          autoCapitalize="none"
        />
      ) : null}
      <Field
        label="From (optional)"
        value={from}
        onChangeText={text => {
          setFrom(text.slice(0, 40));
          changed();
        }}
        placeholder="Your name or your brand"
        autoCapitalize="words"
        hint="Shown large on the card in place of your name. Leave it empty to use your name."
      />
      <Field
        label="Message (optional)"
        value={message}
        onChangeText={text => {
          setMessage(text.slice(0, 140));
          changed();
        }}
        hint="Up to 140 characters. No links or phone numbers."
      />
      <View style={{ gap: 8 }}>
        <T kind="label">Banner (optional)</T>
        {banner ? (
          <View>
            <Image source={{ uri: banner.url }} style={[styles.banner, { borderColor: theme.line }]} contentFit="cover" accessibilityLabel="Your banner" />
            <Pressable accessibilityRole="button" accessibilityLabel="Remove the banner" onPress={() => setBanner(null)} hitSlop={8} style={[styles.bannerRemove, { backgroundColor: theme.card }]}>
              <X size={18} color={theme.text} />
            </Pressable>
          </View>
        ) : (
          <Pressable accessibilityRole="button" accessibilityLabel="Add a picture behind the gift card" disabled={addBanner.isPending} onPress={() => addBanner.mutate()} style={[styles.banner, styles.bannerEmpty, { borderColor: theme.line, backgroundColor: theme.card }]}>
            {addBanner.isPending ? <ActivityIndicator color={theme.pink} /> : <ImagePlus size={26} color={theme.textSecondary} />}
            <T kind="small" muted>
              {addBanner.isPending ? 'Adding your banner…' : 'Add a picture behind the gift card'}
            </T>
          </Pressable>
        )}
        <T kind="small" muted>
          Promote an event or an idea. Best 1200 × 630 pixels; we cut it to the card’s shape. Anyone with the link sees it.
        </T>
        {addBanner.error ? <Notice tone="bad">{addBanner.error.message}</Notice> : null}
      </View>
      {options.data ? (
        <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Unclaimed gifts end after">
          <T kind="label">Unclaimed, it ends after</T>
          <View style={styles.wrap}>
            {expiryChoices(options.data.max_expiry_days).map(choice => (
              <Chip
                key={choice}
                label={choice === 1 ? '1 day' : `${choice} days`}
                selected={(days ?? options.data!.default_expiry_days) === choice}
                onPress={() => {
                  setDays(choice);
                  changed();
                }}
              />
            ))}
          </View>
        </View>
      ) : null}

      {problem ? <Notice tone="bad">{problem}</Notice> : null}
      {sendError ? <Notice tone="bad">{sendError.message}</Notice> : null}
      {sendError?.code === 'wallet_balance_low' ? <Button kind="secondary" label="Add funds" onPress={() => router.push('/add-funds')} /> : null}
      {preview ? (
        <Button label={`Review and send for ${formatMoney(preview.amount, preview.currency)}`} onPress={() => setSheet(true)} busy={send.isPending} />
      ) : (
        <Button label="See the price" onPress={() => ask.mutate()} busy={ask.isPending} />
      )}

      <Sheet visible={sheet && Boolean(preview)} onClose={() => setSheet(false)} label="Confirm your gift">
        {preview ? (
          <>
            <T kind="heading" accessibilityRole="header">
              {preview.claims && preview.claims > 1 ? 'Confirm your giveaway' : 'Confirm your gift'}
            </T>
            <Card>
              <Line label="Set aside from your wallet" value={formatMoney(preview.amount, preview.currency)} strong />
              {preview.claims && preview.claims > 1 && preview.per_claim ? <Line label={`Up to, for each of ${preview.claims} people`} value={formatMoney(preview.per_claim, preview.currency)} /> : null}
              <T kind="small" muted>
                {preview.claims && preview.claims > 1
                  ? 'Each claim pays only its price. Whatever is not claimed comes back when it ends.'
                  : 'Once it is claimed you pay only its price, and anything left comes back. Unclaimed, all of it comes back when it ends.'}
              </T>
            </Card>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: accepted }}
              onPress={() => setAccepted(value => !value)}
              style={styles.terms}>
              <View style={[styles.box, { borderColor: accepted ? theme.pink : theme.field, backgroundColor: accepted ? theme.pink : 'transparent' }]}>{accepted ? <Check color="#ffffff" size={16} /> : null}</View>
              <T style={{ flex: 1 }}>{`I accept the gift terms: a claimed gift is not refunded, even if the wrong person claimed it${visibility === 'public' ? ', and anyone with the link can claim it' : ''}.`}</T>
            </Pressable>
            <Button
              label={`Send gift for ${formatMoney(preview.amount, preview.currency)}`}
              disabled={!accepted}
              onPress={() => {
                // The sheet closes first, so the PIN's own sheet can open in its place.
                setSheet(false);
                setTimeout(() => send.mutate(), sheetCloseMs);
              }}
            />
            <Button kind="secondary" label="Change" onPress={() => setSheet(false)} />
          </>
        ) : null}
      </Sheet>
    </Page>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  banner: { width: 160, aspectRatio: 1, borderRadius: 16, borderWidth: 1 },
  bannerEmpty: { borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', gap: 6 },
  bannerRemove: { position: 'absolute', top: 8, right: 8, width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  terms: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, minHeight: 44 },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
});
