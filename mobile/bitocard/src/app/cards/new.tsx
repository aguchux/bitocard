import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Check, ShieldCheck, Wallet as WalletIcon } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { SkeletonList } from '@/components/skeleton';
import { Button, Card, Chip, Field, inter, Line, Notice, Page, T, useTheme } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { api, ApiError } from '@/lib/api';
import { confirmOnPhone, useMoneyKey } from '@/lib/biometrics';
import { birthDateProblem } from '@/lib/birth-date';
import { type Cardholder, type CardQuote, type CardSummary, fundingFeeText, idTypes, unavailableFix, type VirtualCard } from '@/lib/cards';
import { formatMoney } from '@/lib/money';
import type { Wallet } from '@/lib/types';

/** What the card partner asks about the holder's work (passed straight through, never kept). */
const employmentChoices = [
  { key: 'employed', label: 'Employed' },
  { key: 'self_employed', label: 'Self-employed' },
  { key: 'unemployed', label: 'Not working' },
  { key: 'retired', label: 'Retired' },
  { key: 'student', label: 'Student' },
] as const;

type Step = 'about' | 'details' | 'pay';
const usd = (cents: number) => formatMoney(cents, 'USD');
const messageOf = (error: unknown, fallback: string) => (error instanceof ApiError ? error.message : fallback);

/**
 * Get a card: what it is and what it costs, then the holder's details for the card partner (passed on, never kept by
 * BitoCard) unless they are already approved, then the wallet that pays the creation fee, quoted first and approved
 * with the phone's lock or the PIN. The card's page then follows it until the partner has made it.
 */
export default function NewCard() {
  const queries = useQueryClient();
  const summary = useQuery({ queryKey: ['cards', 'open'], queryFn: () => api<CardSummary>('/v1/store/cards') });
  const [step, setStep] = useState<Step>('about');

  if (summary.isPending) {
    return (
      <Page>
        <SkeletonList rows={3} label="Loading cards" />
      </Page>
    );
  }
  if (!summary.data) {
    return (
      <Page>
        <Notice tone="bad">{messageOf(summary.error, 'Cards could not be loaded. Try again shortly.')}</Notice>
        <Button kind="secondary" label="Try again" onPress={() => void summary.refetch()} />
      </Page>
    );
  }
  const data = summary.data;
  const approved = data.cardholder?.status === 'approved';
  const refresh = () => {
    void queries.invalidateQueries({ queryKey: ['cards'] });
    return summary.refetch();
  };

  if (step === 'about' || !data.available || !data.program) return <About summary={data} onNext={() => setStep(approved ? 'pay' : 'details')} />;
  if (step === 'details' && !approved) return <Details holder={data.cardholder} onApproved={() => void refresh().then(() => setStep('pay'))} onRefresh={() => void refresh()} />;
  return <Pay summary={data} onBack={() => setStep('about')} />;
}

function About({ summary, onNext }: { summary: CardSummary; onNext: () => void }) {
  const theme = useTheme();
  const program = summary.program;
  const fix = unavailableFix(summary.reason);
  return (
    <Page>
      <View style={{ gap: 6 }}>
        <T kind="heading">A US dollar card for paying online</T>
        <T muted>Pay for subscriptions, apps and shopping anywhere cards are taken online. Load it from your wallet, and move what is left back whenever you like.</T>
      </View>
      {!summary.available ? (
        <>
          <Notice>{summary.reason_text ?? 'Virtual cards are not available yet.'}</Notice>
          {fix ? <Button label={fix.label} onPress={() => router.push(fix.href)} /> : null}
        </>
      ) : null}
      {program ? (
        <Card>
          <T kind="label">What it costs</T>
          <Line label="Getting the card" value={program.fees.creation ? usd(program.fees.creation) : 'Free'} />
          <Line label="Each time you add money" value={fundingFeeText(program, usd)} />
          <Line label="Moving money back to a wallet" value={program.fees.unload ? usd(program.fees.unload) : 'Free'} />
          {program.fees.monthly ? <Line label="Each month" value={usd(program.fees.monthly)} /> : null}
          <Line label="Smallest load" value={usd(program.min_load)} />
          <Line label="Most it can hold" value={usd(program.max_balance)} />
        </Card>
      ) : null}
      <Card>
        <View style={styles.row}>
          <ShieldCheck color={theme.good} size={22} />
          <T kind="small" muted style={{ flex: 1 }}>
            Only money you could withdraw can go on a card: top-ups and sales once their hold has passed. Bonuses, spin rewards and refunds stay in your wallet to spend on BitoCard.
          </T>
        </View>
      </Card>
      {summary.available ? <Button label={summary.cards_left > 0 ? 'Continue' : 'You have the most cards allowed'} disabled={summary.cards_left <= 0} onPress={onNext} /> : null}
    </Page>
  );
}

function Details({ holder, onApproved, onRefresh }: { holder: Cardholder | null; onApproved: () => void; onRefresh: () => void }) {
  const theme = useTheme();
  const { customer } = useAccount();
  const types = idTypes(customer?.country);
  const [idType, setIdType] = useState(types[0]!.key);
  const [idNumber, setIdNumber] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [occupation, setOccupation] = useState('');
  const [employment, setEmployment] = useState<(typeof employmentChoices)[number]['key']>('employed');
  const [purpose, setPurpose] = useState('');
  const [income, setIncome] = useState('');
  const [monthly, setMonthly] = useState('');
  const [consent, setConsent] = useState(false);
  const [answer, setAnswer] = useState<Cardholder | null>(null);
  const current = answer ?? holder;

  const send = useMutation({
    mutationFn: () =>
      api<Cardholder>('/v1/store/cards/cardholder', {
        body: { consent, id_type: idType, id_number: idNumber.trim(), date_of_birth: birthDate.trim() || undefined, address_line1: address.trim(),
          city: city.trim(),
          state: state.trim() || undefined,
          occupation: occupation.trim(),
          employment_status: employment,
          account_purpose: purpose.trim(),
          annual_income: income.trim(),
          expected_monthly_volume: monthly.trim(),
        },
      }),
    onSuccess: next => {
      setAnswer(next);
      if (next.status === 'approved') onApproved();
    },
  });

  // Checked by the partner and still pending: nothing to send again, only to wait.
  if (current?.status === 'pending' && !current.can_retry) {
    return (
      <Page>
        <T kind="heading">We are checking your details</T>
        <T muted>Our card partner is checking them. This usually takes a minute or two; we will tell you when it is done.</T>
        <Button label="Check again" onPress={onRefresh} />
      </Page>
    );
  }
  if (current?.status === 'suspended') {
    return (
      <Page>
        <Notice tone="bad">Cards are paused on your account. Contact us through Help.</Notice>
        <Button kind="secondary" label="Help" onPress={() => router.push('/help')} />
      </Page>
    );
  }

  const dobProblem = birthDate.trim() ? birthDateProblem(birthDate) : null;
  const ready =
    consent &&
    /^[A-Za-z0-9-]{5,30}$/.test(idNumber.trim()) &&
    address.trim().length >= 3 &&
    city.trim().length >= 2 &&
    !dobProblem &&
    occupation.trim().length >= 2 &&
    purpose.trim().length >= 2 &&
    /^\d{1,12}$/.test(income.trim()) &&
    /^\d{1,12}$/.test(monthly.trim());
  return (
    <Page>
      <View style={{ gap: 6 }}>
        <T kind="heading">Your details for the card</T>
        <T muted>Our card partner checks who holds each card. These go straight to them: BitoCard does not keep them. The card is in your verified name.</T>
      </View>
      {current?.status === 'rejected' || (current?.status === 'pending' && current.status_reason) ? <Notice tone="bad">{current.status_reason ?? 'Your details could not be checked. Check them and try again.'}</Notice> : null}
      <T kind="label">ID document</T>
      <View style={styles.chips}>
        {types.map(type => (
          <Chip key={type.key} label={type.label} selected={idType === type.key} onPress={() => setIdType(type.key)} />
        ))}
      </View>
      <Field label="ID number" autoCapitalize="characters" autoCorrect={false} value={idNumber} onChangeText={setIdNumber} />
      <Field label="Date of birth" hint="YYYY-MM-DD; leave empty if it is on your profile" keyboardType="numbers-and-punctuation" value={birthDate} onChangeText={setBirthDate} error={dobProblem} />
      <Field label="Home address" autoComplete="street-address" value={address} onChangeText={setAddress} />
      <Field label="Town or city" value={city} onChangeText={setCity} />
      <Field label="State or region (optional)" value={state} onChangeText={setState} />
      <Field label="Occupation" maxLength={50} value={occupation} onChangeText={setOccupation} />
      <T kind="label">Employment</T>
      <View style={styles.chips}>
        {employmentChoices.map(choice => (
          <Chip key={choice.key} label={choice.label} selected={employment === choice.key} onPress={() => setEmployment(choice.key)} />
        ))}
      </View>
      <Field label="What you will use the card for" hint="For example online subscriptions" maxLength={100} value={purpose} onChangeText={setPurpose} />
      <Field label="Yearly income" hint="A whole number in your own currency" keyboardType="number-pad" value={income} onChangeText={setIncome} />
      <Field label="Expected spending a month (US dollars)" keyboardType="number-pad" value={monthly} onChangeText={setMonthly} />
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: consent }} onPress={() => setConsent(value => !value)} style={styles.agree}>
        <View style={[styles.box, { borderColor: consent ? theme.pink : theme.field, backgroundColor: consent ? theme.pink : 'transparent' }]}>{consent ? <Check color="#ffffff" size={16} /> : null}</View>
        <T kind="small" style={{ flex: 1 }}>
          I agree to my identity details being shared with BitoCard’s card partner to check who I am and issue my card.
        </T>
      </Pressable>
      {send.error ? <Notice tone="bad">{messageOf(send.error, 'Your details could not be sent. Try again.')}</Notice> : null}
      <Button label="Send my details" busy={send.isPending} disabled={!ready} onPress={() => send.mutate()} />
    </Page>
  );
}

function Pay({ summary, onBack }: { summary: CardSummary; onBack: () => void }) {
  const theme = useTheme();
  const queries = useQueryClient();
  const wallet = useQuery({ queryKey: ['wallet'], queryFn: () => api<Wallet>('/v1/store/wallet') });
  const held = [...(wallet.data?.wallets ?? [])].sort((a, b) => Number(b.currency === 'USD') - Number(a.currency === 'USD') || Number(b.primary) - Number(a.primary));
  const [currency, setCurrency] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const chosen = currency ?? held[0]?.currency ?? 'USD';
  const key = useMoneyKey();

  const quote = useQuery({
    queryKey: ['cards', 'quote', chosen],
    queryFn: () => api<CardQuote>('/v1/store/cards', { body: { currency: chosen, preview: true } }),
    enabled: Boolean(wallet.data),
  });
  const { settle } = key;
  // A new wallet is a new payment: a fresh Idempotency-Key.
  useEffect(() => settle(), [chosen, settle]);

  const create = useMutation({
    mutationFn: async () => {
      if (!quote.data) throw new Error('Wait for the price first.');
      const fee = formatMoney(quote.data.wallet.amount, quote.data.wallet.currency);
      if (!(await confirmOnPhone(quote.data.fee ? `Get a card for ${fee}` : 'Get a card'))) return null;
      return api<VirtualCard>('/v1/store/cards', {
        body: { currency: chosen, label: label.trim() || undefined, expected_amount: quote.data.wallet.amount },
        idempotencyKey: key.current(),
        transaction: true,
      });
    },
    onSuccess: card => {
      if (!card) return;
      key.settle();
      void queries.invalidateQueries({ queryKey: ['cards'] });
      void queries.invalidateQueries({ queryKey: ['wallet'] });
      router.replace({ pathname: '/cards/[id]', params: { id: card.id } });
    },
    onError: error => {
      key.settle(error);
      if (error instanceof ApiError && error.code === 'rate_changed') void quote.refetch();
    },
  });

  if (wallet.isPending) {
    return (
      <Page>
        <SkeletonList rows={2} label="Loading your wallets" />
      </Page>
    );
  }
  const fee = quote.data ? formatMoney(quote.data.wallet.amount, quote.data.wallet.currency) : '…';
  return (
    <Page>
      <T kind="heading">Pay for the card from</T>
      {held.map(item => {
        const selected = item.currency === chosen;
        return (
          <Pressable key={item.currency} accessibilityRole="radio" accessibilityState={{ checked: selected }} accessibilityLabel={`${item.currency} wallet, ${formatMoney(item.balance, item.currency)}`} onPress={() => setCurrency(item.currency)}>
            <Card style={{ borderWidth: 2, borderColor: selected ? theme.pink : 'transparent' }}>
              <View style={styles.row}>
                <WalletIcon color={selected ? theme.pink : theme.textSecondary} size={22} />
                <T kind="label" style={{ flex: 1 }}>
                  {item.currency} wallet
                </T>
                <T style={{ fontFamily: inter.bold }}>{formatMoney(item.balance, item.currency)}</T>
              </View>
            </Card>
          </Pressable>
        );
      })}
      <Field label="Name the card (optional)" hint="For you only, for example Netflix" maxLength={30} value={label} onChangeText={setLabel} />
      <Card>
        <Line label="Card fee" value={quote.data ? (quote.data.fee ? usd(quote.data.fee) : 'Free') : '…'} />
        {quote.data && quote.data.wallet.currency !== 'USD' && quote.data.fee ? <Line label={`From your ${quote.data.wallet.currency} wallet`} value={fee} strong /> : null}
        {summary.program ? <Line label="Adding money later" value={fundingFeeText(summary.program, usd)} /> : null}
      </Card>
      <T kind="small" muted>
        The card starts empty: add money once it is ready. It can only be spent, and you can move what is left back to your wallet any time.
      </T>
      {quote.error ? <Notice tone="bad">{messageOf(quote.error, 'The price could not be worked out. Try again.')}</Notice> : null}
      {create.error ? <Notice tone="bad">{messageOf(create.error, (create.error as Error).message)}</Notice> : null}
      <Button label={quote.data?.fee ? `Get my card for ${fee}` : 'Get my card'} busy={create.isPending} disabled={!quote.data} onPress={() => create.mutate()} />
      <Button kind="secondary" label="Back" onPress={onBack} />
    </Page>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  chips: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  agree: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', paddingVertical: 4 },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
});
