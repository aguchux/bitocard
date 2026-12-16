import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Wallet as WalletIcon } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { SkeletonList } from '@/components/skeleton';
import { Button, Card, Chip, Field, inter, Line, Notice, Page, T, useTheme } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { confirmOnPhone, useMoneyKey } from '@/lib/biometrics';
import { type CardSummary, fundingFee, type LoadQuote, moveProblem, type UnloadQuote, type VirtualCard } from '@/lib/cards';
import { formatMoney, toMinor } from '@/lib/money';
import type { Wallet } from '@/lib/types';
import type { WalletWithdrawals } from '@/lib/withdrawals';

const usd = (cents: number) => formatMoney(cents, 'USD');
const messageOf = (error: unknown, fallback: string) => (error instanceof ApiError ? error.message : error instanceof Error ? error.message : fallback);

/**
 * Add money to a card (`direction=fund`) or move it to a wallet (`direction=unload`): the wallet, the amount in US
 * dollars, then the exact price at BitoCard's rate with its fee, and Confirm with the phone's lock or the PIN. Loads
 * take only money the customer could withdraw, so each wallet shows how much of it is ready.
 */
export default function MoveCardMoney() {
  const theme = useTheme();
  const queries = useQueryClient();
  const params = useLocalSearchParams<{ id: string; direction?: string }>();
  const direction = params.direction === 'unload' ? 'unload' : 'fund';
  const card = useQuery({ queryKey: ['cards', 'card', params.id], queryFn: () => api<VirtualCard>(`/v1/store/cards/${params.id}`) });
  const summary = useQuery({ queryKey: ['cards', 'open'], queryFn: () => api<CardSummary>('/v1/store/cards') });
  const wallet = useQuery({ queryKey: ['wallet'], queryFn: () => api<Wallet>('/v1/store/wallet') });
  const ready = useQuery({ queryKey: ['withdrawals'], queryFn: () => api<WalletWithdrawals>('/v1/store/wallet/withdrawals'), enabled: direction === 'fund' });
  const [currency, setCurrency] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [priced, setPriced] = useState<{ for: string; quote: LoadQuote | UnloadQuote } | null>(null);
  const key = useMoneyKey();
  const { settle } = key;

  const held = [...(wallet.data?.wallets ?? [])].sort((a, b) => Number(b.currency === 'USD') - Number(a.currency === 'USD') || Number(b.primary) - Number(a.primary));
  const chosen = currency ?? held[0]?.currency ?? 'USD';
  const cents = toMinor(amount, 'USD');
  const program = summary.data?.program ?? null;
  const problem = card.data ? moveProblem(cents, direction, card.data, program, usd) : null;
  const path = `/v1/store/cards/${params.id}/${direction}`;
  // A price is for one wallet and amount: changing either asks for a new one, and is a new payment.
  const asked = `${chosen}:${amount}`;
  const quote = priced?.for === asked ? priced.quote : null;
  useEffect(() => settle(), [asked, settle]);

  const price = useMutation({
    mutationFn: () => api<LoadQuote | UnloadQuote>(path, { body: { amount: cents, currency: chosen, preview: true } }),
    onSuccess: next => setPriced({ for: asked, quote: next }),
  });
  const send = useMutation({
    mutationFn: async () => {
      if (!quote || !cents) throw new Error('See the price first.');
      const words = direction === 'fund' ? `Add ${usd(cents)} to your card` : `Move ${usd(cents)} to your ${chosen} wallet`;
      if (!(await confirmOnPhone(words))) return null;
      return api<{ card: VirtualCard }>(path, { body: { amount: cents, currency: chosen, expected_amount: quote.wallet.amount }, idempotencyKey: key.current(), transaction: true });
    },
    onSuccess: result => {
      if (!result) return;
      settle();
      queries.setQueryData(['cards', 'card', params.id], result.card);
      void queries.invalidateQueries({ queryKey: ['cards'] });
      void queries.invalidateQueries({ queryKey: ['wallet'] });
      void queries.invalidateQueries({ queryKey: ['withdrawals'] });
      router.back();
    },
    onError: error => {
      settle(error);
      if (error instanceof ApiError && error.code === 'rate_changed') price.mutate();
    },
  });

  if (card.isPending || wallet.isPending) {
    return (
      <Page>
        <SkeletonList rows={3} label="Loading" />
      </Page>
    );
  }
  if (!card.data) {
    return (
      <Page>
        <Notice tone="bad">{messageOf(card.error, 'This card could not be read.')}</Notice>
      </Page>
    );
  }
  const data = card.data;
  const readyIn = (code: string) => ready.data?.wallets.find(item => item.currency === code);
  const walletAmount = quote ? formatMoney(quote.wallet.amount, quote.wallet.currency) : '';
  return (
    <Page>
      <T kind="heading">{direction === 'fund' ? 'Add money to your card' : 'Move money to a wallet'}</T>
      <T muted>
        {direction === 'fund'
          ? `The card holds ${usd(data.balance)}. Only money you could withdraw can go on it: top-ups and sales once their hold has passed.`
          : `The card holds ${usd(data.balance)}. Money moved to a wallet can be spent or withdrawn straight away.`}
      </T>

      <T kind="label">{direction === 'fund' ? 'From' : 'To'}</T>
      {held.map(item => {
        const selected = item.currency === chosen;
        const available = readyIn(item.currency);
        return (
          <Pressable
            key={item.currency}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            accessibilityLabel={`${item.currency} wallet${available ? `, ${formatMoney(available.available, item.currency)} can go on a card` : ''}`}
            onPress={() => setCurrency(item.currency)}>
            <Card style={{ borderWidth: 2, borderColor: selected ? theme.pink : 'transparent' }}>
              <View style={styles.row}>
                <WalletIcon color={selected ? theme.pink : theme.textSecondary} size={22} />
                <View style={{ flex: 1 }}>
                  <T kind="label">{item.currency} wallet</T>
                  <T kind="small" muted>
                    Balance {formatMoney(item.balance, item.currency)}
                  </T>
                </View>
                {available ? (
                  <View style={{ alignItems: 'flex-end' }}>
                    <T style={{ fontFamily: inter.bold }}>{formatMoney(available.available, item.currency)}</T>
                    <T kind="small" muted>
                      can go on a card
                    </T>
                  </View>
                ) : null}
              </View>
            </Card>
          </Pressable>
        );
      })}

      <Field label="Amount (USD)" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} error={amount && problem ? problem : null} hint={direction === 'fund' && program ? `From ${usd(program.min_load)}` : undefined} />
      {direction === 'unload' && data.balance > 0 ? (
        <View style={styles.chips}>
          <Chip label="All of it" selected={cents === data.balance} onPress={() => setAmount((data.balance / 100).toFixed(2))} />
        </View>
      ) : null}
      {direction === 'fund' && program && cents && !problem && !quote ? (
        <T kind="small" muted>
          Fee about {usd(fundingFee(program, cents))}. See the exact price next.
        </T>
      ) : null}

      {quote ? (
        <Card>
          {quote.object === 'card_load_quote' ? (
            <>
              <Line label="Onto the card" value={usd(quote.amount)} />
              <Line label="Fee" value={quote.fee ? usd(quote.fee) : 'Free'} />
              <Line label={`From your ${quote.wallet.currency} wallet`} value={walletAmount} strong />
            </>
          ) : (
            <>
              <Line label="Off the card" value={usd(quote.amount)} />
              {quote.fee ? <Line label="Fee" value={usd(quote.fee)} /> : null}
              <Line label={`Into your ${quote.wallet.currency} wallet`} value={walletAmount} strong />
            </>
          )}
          {quote.rate && quote.wallet.currency !== 'USD' ? <Line label="Rate" value={`$1 = ${quote.rate} ${quote.wallet.currency}`} /> : null}
        </Card>
      ) : null}

      {price.error ? <Notice tone="bad">{messageOf(price.error, 'The price could not be worked out. Try again.')}</Notice> : null}
      {send.error ? <Notice tone="bad">{messageOf(send.error, 'That did not work. Try again.')}</Notice> : null}
      {quote ? (
        <Button label={direction === 'fund' ? `Add ${usd(quote.amount)} for ${walletAmount}` : `Move ${usd(quote.amount)} to my wallet`} busy={send.isPending} onPress={() => send.mutate()} />
      ) : (
        <Button label="See the price" busy={price.isPending} disabled={Boolean(problem)} onPress={() => price.mutate()} />
      )}
    </Page>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  chips: { flexDirection: 'row', gap: 8 },
});
