import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { BookUser } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { ContactPicker } from '@/components/contact-picker';
import { SkeletonChips } from '@/components/skeleton';
import { BrandTile } from '@/components/brand-tile';
import { Button, Chip, Field, Notice, Page, Segmented, T, useTheme } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { groupPlans, type PlanGroupKey } from '@/lib/data-plans';
import type { GiftOptions } from '@/lib/gifts';
import { formatMoney, toMinor } from '@/lib/money';
import { allPages, cataloguePath } from '@/lib/products';
import type { NetworkDetection, Page as List, StoreBrand, StoreProduct, StoreProductDetail } from '@/lib/types';

type Kind = 'airtime' | 'data';

/** Whole-unit amounts offered as chips for airtime, kept to what the network's product takes. */
const presets = [100, 200, 500, 1000, 2000, 5000];

/**
 * Buy airtime or data for any number in the customer's own country: the network from the number (the API's lookup,
 * else chosen), then an amount (airtime) or a plan (data), then Continue to confirm and pay from the wallet.
 */
export default function MobileTab() {
  const theme = useTheme();
  const params = useLocalSearchParams<{ kind?: string }>();
  const { customer } = useAccount();
  const country = customer?.country ?? 'NG';
  const currency = customer?.currency ?? 'NGN';
  // The kind follows Home's tile (`?kind=`) until the customer switches it here, then theirs for that tile.
  const asked: Kind = params.kind === 'data' ? 'data' : 'airtime';
  const [picked, setPicked] = useState<{ asked: Kind; kind: Kind } | null>(null);
  const kind = picked && picked.asked === asked ? picked.kind : asked;
  const setKind = (next: Kind) => setPicked({ asked, kind: next });
  const [phone, setPhone] = useState('');
  const [picking, setPicking] = useState(false);
  const [chosenBrand, setBrand] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [plan, setPlan] = useState<{ id: string; value: number; name: string } | null>(null);
  // The duration group the customer opened (Daily, Weekly, Monthly…); its plans are the only ones listed.
  const [openGroup, setOpenGroup] = useState<PlanGroupKey | null>(null);
  const [error, setError] = useState<string | null>(null);

  const gifts = useQuery({ queryKey: ['gift-options'], queryFn: () => api<GiftOptions>('/v1/store/gifts/options') });
  const products = useQuery({
    queryKey: ['products', kind, country, currency],
    // Every page: the networks and each network's plans are picked from the whole list, not its first 60.
    queryFn: () => allPages(cataloguePath(kind, country, currency), path => api<List<StoreProduct>>(path)),
  });
  // Each network on sale, with its logo (an icon for every network, never its initials).
  const brands = useMemo(() => {
    const seen = new Map<string, StoreBrand>();
    for (const product of products.data?.data ?? []) if (product.country === country && !seen.has(product.brand.slug)) seen.set(product.brand.slug, product.brand);
    return [...seen.values()];
  }, [products.data, country]);

  // The network from the number, once it looks complete (the API's lookup, else a prefix guess; never forced).
  const digits = phone.replace(/\D/g, '');
  const detect = useQuery({
    queryKey: ['network-detect', digits, kind, country],
    enabled: digits.length >= 10,
    queryFn: () => api<NetworkDetection>(`/v1/store/network-detect?phone=${encodeURIComponent(phone)}&country=${country}&category=${kind}&currency=${currency}`),
    staleTime: 10 * 60_000,
  });
  const detected = detect.data?.detected && detect.data.brand && brands.some(item => item.slug === detect.data!.brand) ? detect.data.brand : null;
  // The customer's own choice wins; else the network the number belongs to.
  const brand = chosenBrand ?? detected;
  const detectedBrand = brands.find(item => item.slug === brand);

  const forBrand = (products.data?.data ?? []).filter(product => product.brand.slug === brand && product.country === country);
  const airtime = kind === 'airtime' ? forBrand[0] : undefined;
  const groups = kind === 'data' ? groupPlans(forBrand) : [];
  // One group opens by itself; otherwise the one chosen, if this network has it.
  const group = groups.length === 1 ? groups[0] : groups.find(item => item.key === openGroup);
  const detail = useQuery({
    queryKey: ['product', airtime?.key],
    enabled: Boolean(airtime),
    queryFn: () => api<StoreProductDetail>(`/v1/store/products/${encodeURIComponent(airtime!.key)}?currency=${currency}`),
  });
  const faceCurrency = airtime?.face_currency ?? currency;
  const range = detail.data?.range;
  const amountChips = detail.data?.denominations ?? presets.map(unit => unit * 100).filter(value => !range || (value >= range.min && value <= range.max));

  const switchKind = (next: Kind) => {
    setKind(next);
    setPlan(null);
    setOpenGroup(null);
    setAmount('');
    setError(null);
  };

  const proceed = () => {
    setError(null);
    if (digits.length < 10) return setError('Enter the mobile number to top up.');
    if (!brand) return setError('Choose the network.');
    let productId: string;
    let faceValue: number;
    let name: string;
    if (kind === 'airtime') {
      if (!airtime) return setError('This network has no airtime on sale right now.');
      const value = toMinor(amount, faceCurrency);
      if (!value) return setError('Enter an amount.');
      if (range && (value < range.min || value > range.max)) return setError(`Enter between ${formatMoney(range.min, faceCurrency, { cents: false })} and ${formatMoney(range.max, faceCurrency, { cents: false })}.`);
      productId = airtime.id;
      faceValue = value;
      name = `${airtime.brand.name} airtime`;
    } else {
      if (!plan) return setError('Choose a data plan.');
      productId = plan.id;
      faceValue = plan.value;
      name = plan.name;
    }
    router.push({ pathname: '/pay', params: { product: productId, face: String(faceValue), phone: phone.trim(), name } });
  };

  return (
    <Page header={false}>
      <T kind="title" accessibilityRole="header">
        {kind === 'airtime' ? 'Buy airtime' : 'Buy data'}
      </T>
      <Segmented
        label="Airtime or data"
        value={kind}
        onChange={switchKind}
        options={[
          { key: 'airtime', label: 'Airtime' },
          { key: 'data', label: 'Data' },
        ]}
      />
      <Field
        label="Mobile number"
        value={phone}
        onChangeText={text => {
          // A new number is looked up again: a network chosen for the last one no longer applies.
          setPhone(text);
          setBrand(null);
          setPlan(null);
          setOpenGroup(null);
        }}
        action={{ label: 'Choose from your contacts', icon: BookUser, onPress: () => setPicking(true) }}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        placeholder="0806 000 0000"
      />
      <ContactPicker
        visible={picking}
        country={country}
        onClose={() => setPicking(false)}
        onPick={contact => {
          // The contact's number in the field, looked up for its network as a typed one is.
          setPicking(false);
          setPhone(contact.national);
          setBrand(null);
          setPlan(null);
          setOpenGroup(null);
        }}
      />
      {detected && brand === detected && detectedBrand ? (
        <View style={styles.detected}>
          <BrandTile brand={detectedBrand} size={28} />
          <T kind="small" color={theme.good}>
            Looks like a {detectedBrand.name} number
          </T>
        </View>
      ) : null}

      <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Network">
        <T kind="label">Network</T>
        {products.isPending ? <SkeletonChips count={4} label="Loading the networks" /> : null}
        {products.isError ? <Notice tone="bad">The networks could not be loaded. Check your connection.</Notice> : null}
        {products.data && brands.length === 0 ? <Notice>Nothing to buy here yet in your country.</Notice> : null}
        <View style={styles.wrap}>
          {brands.map(item => (
            <Chip
              key={item.slug}
              label={item.name}
              icon={<BrandTile brand={item} size={28} />}
              ring
              selected={item.slug === brand}
              onPress={() => {
                setBrand(item.slug);
                setPlan(null);
                setOpenGroup(null);
              }}
            />
          ))}
        </View>
      </View>

      {kind === 'airtime' && brand ? (
        <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Amount">
          <T kind="label">Amount</T>
          <View style={styles.wrap}>
            {amountChips.map(value => {
              const text = String(value / 100);
              return <Chip key={value} label={formatMoney(value, faceCurrency, { cents: false })} selected={toMinor(amount, faceCurrency) === value} onPress={() => setAmount(text)} />;
            })}
          </View>
          <Field label={`Or type an amount (${faceCurrency})`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" hint={range ? `${formatMoney(range.min, faceCurrency, { cents: false })} to ${formatMoney(range.max, faceCurrency, { cents: false })}` : undefined} />
        </View>
      ) : null}

      {kind === 'data' && brand ? (
        <View style={{ gap: 8 }}>
          {forBrand.length === 0 ? <Notice>This network has no data plans on sale right now.</Notice> : null}
          {groups.length > 1 ? (
            <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="How long the plan lasts">
              <T kind="label">How long</T>
              <View style={styles.groups}>
                {groups.map(item => {
                  const on = group?.key === item.key;
                  const count = `${item.plans.length} ${item.plans.length === 1 ? 'plan' : 'plans'}`;
                  return (
                    <Pressable
                      key={item.key}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: on }}
                      accessibilityLabel={`${item.label}, ${count}`}
                      onPress={() => {
                        setOpenGroup(item.key);
                        if (plan && !item.plans.some(each => each.id === plan.id)) setPlan(null);
                      }}
                      style={[styles.group, { backgroundColor: theme.card, borderColor: on ? theme.pink : theme.line, borderWidth: on ? 2 : 1 }]}>
                      <T kind="heading">{item.label}</T>
                      <T kind="small" muted>
                        {count} · from {formatMoney(item.from, item.plans[0].face_currency, { cents: false })}
                      </T>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
          {group ? (
            <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Data plan">
              <T kind="label">{groups.length > 1 ? group.label : 'Plan'}</T>
              {group.plans.map(product => {
                const value = product.from;
                const on = plan?.id === product.id;
                return (
                  <Chip key={product.id} ring selected={on} label={`${product.name} · ${formatMoney(value, product.face_currency, { cents: false })}`} onPress={() => setPlan({ id: product.id, value, name: product.name })} />
                );
              })}
            </View>
          ) : null}
        </View>
      ) : null}

      {error ? <Notice tone="bad">{error}</Notice> : null}
      <Button label="Continue" onPress={proceed} />
      {gifts.data?.available ? (
        <Button
          kind="secondary"
          label="Send as a gift"
          onPress={() => {
            // The network's airtime or the chosen plan, so Send a gift opens on it; else just the kind.
            const product = kind === 'airtime' ? airtime?.id : plan?.id;
            router.push({ pathname: '/gifts/new', params: { kind, ...(product ? { product } : {}) } });
          }}
        />
      ) : null}
      <Button kind="secondary" label="Sell or buy unused airtime" onPress={() => router.push('/airtime')} />
    </Page>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  detected: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  groups: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  group: { flexGrow: 1, flexBasis: '45%', borderRadius: 14, paddingVertical: 12, paddingHorizontal: 14, gap: 2 },
});
