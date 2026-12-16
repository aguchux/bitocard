import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Check, Mail, ShieldCheck, Wallet as WalletIcon } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { SkeletonList } from '@/components/skeleton';
import { Button, Card, Chip, Field, inter, Line, Notice, Page, T, useTheme } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { api, ApiError } from '@/lib/api';
import { confirmOnPhone, useMoneyKey } from '@/lib/biometrics';
import { digitsOf, formatMoney, toMinor } from '@/lib/money';
import { amountProblem, blockedReason, type PayoutAccount, type Reward, type WalletWithdrawals, type WithdrawalWallet } from '@/lib/withdrawals';

type Step = 'wallet' | 'amount' | 'confirm';
const steps: { key: Step; label: string }[] = [
  { key: 'wallet', label: 'Wallet' },
  { key: 'amount', label: 'Amount' },
  { key: 'confirm', label: 'Confirm' },
];

const maskEmail = (email: string) => {
  const [local, domain] = email.split('@');
  return domain ? `${local.slice(0, 1)}•••@${domain}` : '•••';
};

/**
 * Cash out: wallet money from top-ups and sales, once the payout hold has passed, sent as a Tremendous reward to the
 * customer's own confirmed email, where they choose a Visa card, a gift card or another option. Choose the wallet,
 * then the amount, then agree that it cannot be reversed, approved with the phone's lock or the PIN.
 */
export default function CashOut() {
  const theme = useTheme();
  const queries = useQueryClient();
  const params = useLocalSearchParams<{ currency?: string }>();
  const { customer } = useAccount();
  const summary = useQuery({ queryKey: ['withdrawals'], queryFn: () => api<WalletWithdrawals>('/v1/store/wallet/withdrawals') });
  const accounts = useQuery({ queryKey: ['withdrawals', 'accounts'], queryFn: () => api<{ data: PayoutAccount[] }>('/v1/store/wallet/withdrawals/accounts') });
  const [step, setStep] = useState<Step>('wallet');
  const [currency, setCurrency] = useState<string | null>(params.currency ?? null);
  const [amount, setAmount] = useState('');
  const [agreed, setAgreed] = useState(false);
  const key = useMoneyKey();

  const wallets = (summary.data?.wallets ?? []).filter(item => item.tremendous);
  const preferred = wallets.find(item => item.currency === 'USD' && item.available > 0) ?? wallets.find(item => item.available > 0) ?? wallets[0];
  const wallet: WithdrawalWallet | undefined = wallets.find(item => item.currency === currency) ?? preferred;
  const account = accounts.data?.data[0];
  const blocked = blockedReason(summary.data?.blocked ?? null);
  const minor = wallet ? toMinor(amount, wallet.currency) : null;
  const format = (value: number) => (wallet ? formatMoney(value, wallet.currency) : String(value));
  const problem = wallet ? amountProblem(minor, wallet, format) : 'Choose a wallet.';

  const setUp = useMutation({
    mutationFn: () => api<PayoutAccount>('/v1/store/wallet/withdrawals/accounts/tremendous', { method: 'POST', body: {} }),
    onSuccess: () => void queries.invalidateQueries({ queryKey: ['withdrawals', 'accounts'] }),
  });
  const send = useMutation({
    mutationFn: async () => {
      if (!wallet || !account || !minor || problem) throw new Error(problem ?? 'Choose the amount first.');
      if (!(await confirmOnPhone(`Cash out ${format(minor)}`))) return null;
      return api<Reward>('/v1/store/wallet/withdrawals/payouts', {
        body: { amount: minor, currency: wallet.currency, account_id: account.id },
        idempotencyKey: key.current(),
        transaction: true,
      });
    },
    onSuccess: reward => {
      if (!reward) return;
      key.settle();
      void queries.invalidateQueries({ queryKey: ['withdrawals'] });
      void queries.invalidateQueries({ queryKey: ['wallet'] });
      router.replace({ pathname: '/cash-out/[id]', params: { id: reward.id } });
    },
    onError: error => key.settle(error),
  });

  if (summary.isPending || accounts.isPending) {
    return (
      <Page>
        <SkeletonList rows={3} label="Loading cash-out" />
      </Page>
    );
  }
  if (summary.isError) {
    return (
      <Page>
        <Notice tone="bad">{summary.error instanceof ApiError ? summary.error.message : 'Cash-out could not be loaded. Try again shortly.'}</Notice>
        <Button kind="secondary" label="Try again" onPress={() => void summary.refetch()} />
      </Page>
    );
  }
  if (!summary.data.tremendous_available) {
    return (
      <Page>
        <Notice>Cashing out is not available right now. Your money is safe in your wallet; try again later.</Notice>
      </Page>
    );
  }
  if (blocked) {
    return (
      <Page>
        <Intro />
        <Notice>{blocked.text}</Notice>
        {blocked.href ? <Button label={blocked.href === '/identity' ? 'Start the identity check' : 'Confirm your email'} onPress={() => router.push(blocked.href!)} /> : null}
      </Page>
    );
  }
  if (!account) {
    return (
      <Page>
        <Intro />
        <Card>
          <View style={styles.row}>
            <Mail color={theme.pink} size={22} />
            <View style={{ flex: 1 }}>
              <T kind="label">Rewards go to {customer?.email ? maskEmail(customer.email) : 'your email'}</T>
              <T kind="small" muted>
                Only ever your own confirmed email, in your verified name. For your safety the first cash-out can be sent 24 hours after you set this up.
              </T>
            </View>
          </View>
        </Card>
        {setUp.error ? <Notice tone="bad">{setUp.error instanceof ApiError ? setUp.error.message : 'It could not be set up. Try again.'}</Notice> : null}
        <Button label="Set up cash-out" busy={setUp.isPending} onPress={() => setUp.mutate()} />
      </Page>
    );
  }

  const index = steps.findIndex(item => item.key === step);
  return (
    <Page>
      <View style={styles.steps} accessibilityRole="progressbar" accessibilityLabel={`Step ${index + 1} of 3: ${steps[index].label}`}>
        {steps.map((item, position) => (
          <View key={item.key} style={styles.stepItem}>
            <View style={[styles.stepBar, { backgroundColor: position <= index ? theme.pink : theme.line }]} />
            <T kind="small" color={position === index ? theme.text : theme.textSecondary} style={position === index ? { fontFamily: inter.bold } : undefined}>
              {item.label}
            </T>
          </View>
        ))}
      </View>
      {!account.ready ? <Notice>Cash-out is being set up. You can send your first one from {new Date(account.payouts_available_from).toLocaleString()}.</Notice> : null}

      {step === 'wallet' ? (
        <>
          <T kind="heading">Cash out from</T>
          {wallets.map(item => {
            const selected = item.currency === wallet?.currency;
            return (
              <Pressable
                key={item.currency}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                accessibilityLabel={`${item.currency} wallet, ${formatMoney(item.available, item.currency)} ready to cash out`}
                onPress={() => setCurrency(item.currency)}>
                <Card style={{ borderWidth: 2, borderColor: selected ? theme.pink : 'transparent' }}>
                  <View style={styles.row}>
                    <WalletIcon color={selected ? theme.pink : theme.textSecondary} size={22} />
                    <View style={{ flex: 1 }}>
                      <T kind="label">{item.currency} wallet</T>
                      <T kind="small" muted>
                        Balance {formatMoney(item.balance, item.currency)}
                        {item.waiting > 0 ? ` · ${formatMoney(item.waiting, item.currency)} in the ${summary.data.hold_days}-day hold` : ''}
                      </T>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <T style={{ fontFamily: inter.bold }}>{formatMoney(item.available, item.currency)}</T>
                      <T kind="small" muted>
                        ready
                      </T>
                    </View>
                  </View>
                </Card>
              </Pressable>
            );
          })}
          <T kind="small" muted>
            Top-ups and sales can be cashed out {summary.data.hold_days} days after they arrive. Bonuses, spin rewards and refunds can only be spent. Need dollars? Move money to your USD wallet first.
          </T>
          <Button kind="secondary" label="Move money between wallets" onPress={() => router.push('/move-money')} />
          <Button label="Next" disabled={!wallet || wallet.available <= 0} onPress={() => setStep('amount')} />
        </>
      ) : null}

      {step === 'amount' && wallet ? (
        <>
          <T kind="heading">How much?</T>
          <T muted>{format(wallet.available)} ready to cash out from your {wallet.currency} wallet.</T>
          <Field label={`Amount (${wallet.currency})`} keyboardType="decimal-pad" value={amount} onChangeText={setAmount} error={amount && problem ? problem : null} hint={`At least ${format(Math.max(wallet.minimum, 1))}`} />
          <View style={styles.chips}>
            {[0.25, 0.5, 1].map(share => {
              const value = Math.floor(wallet.available * share);
              const digits = digitsOf(wallet.currency);
              const text = (value / 10 ** digits).toFixed(digits);
              return <Chip key={share} label={share === 1 ? 'All' : `${share * 100}%`} selected={amount === text} onPress={() => setAmount(text)} />;
            })}
          </View>
          <Button label="Next" disabled={Boolean(problem)} onPress={() => setStep('confirm')} />
          <Button kind="secondary" label="Back" onPress={() => setStep('wallet')} />
        </>
      ) : null}

      {step === 'confirm' && wallet && minor ? (
        <>
          <T kind="heading">Check and confirm</T>
          <Card>
            <Line label="Cash out" value={format(minor)} strong />
            <Line label="From" value={`${wallet.currency} wallet`} />
            <Line label="Sent to" value={account.detail} />
            <Line label="In the name of" value={account.account_name} />
            <Line label="As" value="A Tremendous reward" />
          </Card>
          <Card>
            <View style={styles.row}>
              <ShieldCheck color={theme.good} size={22} />
              <T kind="small" muted style={{ flex: 1 }}>
                You choose a Visa card, a gift card or another option in the Tremendous email. The reward is used on Tremendous: BitoCard cannot see or change it.
              </T>
            </View>
          </Card>
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: agreed }} onPress={() => setAgreed(value => !value)} style={styles.agree}>
            <View style={[styles.box, { borderColor: agreed ? theme.pink : theme.field, backgroundColor: agreed ? theme.pink : 'transparent' }]}>{agreed ? <Check color="#ffffff" size={16} /> : null}</View>
            <T kind="small" style={{ flex: 1 }}>
              I understand that once sent, a cash-out cannot be reversed or refunded to my wallet, and the reward can only be spent where Tremendous allows.
            </T>
          </Pressable>
          {send.error ? <Notice tone="bad">{send.error instanceof ApiError ? send.error.message : send.error.message}</Notice> : null}
          <Button label={`Cash out ${format(minor)}`} busy={send.isPending} disabled={!agreed || !account.ready} onPress={() => send.mutate()} />
          <Button kind="secondary" label="Back" onPress={() => setStep('amount')} />
        </>
      ) : null}
    </Page>
  );
}

function Intro() {
  return (
    <View style={{ gap: 6 }}>
      <T kind="heading">Cash out to a Visa or gift card</T>
      <T muted>Send wallet money to your email as a Tremendous reward, then choose a Visa card for online payments, a gift card or another option.</T>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  steps: { flexDirection: 'row', gap: 8 },
  stepItem: { flex: 1, gap: 6 },
  stepBar: { height: 4, borderRadius: 2 },
  chips: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  agree: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', paddingVertical: 4 },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
});
