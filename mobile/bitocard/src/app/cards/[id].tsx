import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { usePreventScreenCapture } from 'expo-screen-capture';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { SkeletonList } from '@/components/skeleton';
import { Button, Card, inter, Line, Notice, Page, T, useTheme } from '@/components/ui';
import { VirtualCardFace } from '@/components/virtual-card';
import { api, ApiError } from '@/lib/api';
import { confirmOnPhone } from '@/lib/biometrics';
import { activityLine, type CardActivity, cardDisputeLabel, type CardReveal, type CardSummary, cardName, cardState, groupNumber, type VirtualCard } from '@/lib/cards';
import { formatMoney } from '@/lib/money';

const usd = (cents: number) => formatMoney(cents, 'USD');
const messageOf = (error: unknown, fallback: string) => (error instanceof ApiError ? error.message : error instanceof Error ? error.message : fallback);
/** Revealed details hide by themselves after this long, and copied ones are cleared from the clipboard. */
const revealSeconds = 60;

/**
 * One virtual card: its face (the eye shows the details, after the phone's lock or the PIN), the balance and what is
 * held, Add money, Move to wallet, Freeze, Close card, and what happened on it. Followed while the partner makes or
 * closes it.
 */
export default function CardScreen() {
  const theme = useTheme();
  const queries = useQueryClient();
  const { width } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [revealed, setRevealed] = useState<Extract<CardReveal, { kind: 'details' }> | null>(null);
  const [closing, setClosing] = useState(false);
  const card = useQuery({
    queryKey: ['cards', 'card', id],
    queryFn: () => api<VirtualCard>(`/v1/store/cards/${id}`),
    refetchInterval: query => (query.state.data && (query.state.data.status === 'creating' || query.state.data.status === 'terminating' || query.state.data.loading > 0) ? 3000 : false),
  });
  const summary = useQuery({ queryKey: ['cards', 'open'], queryFn: () => api<CardSummary>('/v1/store/cards') });
  const activity = useQuery({ queryKey: ['cards', 'activity', id], queryFn: () => api<{ data: CardActivity[] }>(`/v1/store/cards/${id}/activity`), enabled: Boolean(card.data && card.data.status !== 'creating') });

  const settle = (next: VirtualCard) => {
    queries.setQueryData(['cards', 'card', id], next);
    void queries.invalidateQueries({ queryKey: ['cards', 'open'] });
    void queries.invalidateQueries({ queryKey: ['cards', 'activity', id] });
  };
  const action = useMutation({
    mutationFn: async (kind: 'freeze' | 'unfreeze' | 'terminate' | 'archive') => {
      if (kind === 'terminate' && !(await confirmOnPhone('Close this card'))) return null;
      const body = kind === 'archive' ? { archived: true } : {};
      return api<VirtualCard>(`/v1/store/cards/${id}/${kind}`, { body, transaction: kind === 'terminate' });
    },
    onSuccess: (next, kind) => {
      if (!next) return;
      setClosing(false);
      settle(next);
      if (kind === 'terminate') void queries.invalidateQueries({ queryKey: ['wallet'] });
      if (kind === 'archive') router.back();
    },
  });
  const reveal = useMutation({
    mutationFn: async () => {
      if (!(await confirmOnPhone('Show your card details'))) return null;
      return api<CardReveal>(`/v1/store/cards/${id}/reveal`, { body: {}, transaction: true });
    },
    onSuccess: async shown => {
      if (!shown) return;
      if (shown.kind === 'secure_view_url') await WebBrowser.openBrowserAsync(shown.url);
      else setRevealed(shown);
    },
  });
  const simulate = useMutation({
    mutationFn: (body: { kind: string; amount?: number; merchant?: string }) => api<{ card: VirtualCard }>(`/v1/store/cards/${id}/simulate`, { body }),
    onSuccess: result => settle(result.card),
  });
  const failed = action.error ?? reveal.error ?? simulate.error;

  if (card.isPending) {
    return (
      <Page>
        <SkeletonList rows={3} label="Loading your card" />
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
  const state = cardState(data);
  const sandbox = summary.data?.program?.mode === 'test';
  return (
    <Page>
      <VirtualCardFace card={data} width={Math.min(width - 40, 420)} onReveal={data.can_reveal && !revealed ? () => reveal.mutate() : undefined} />
      {revealed ? <Revealed details={revealed} onHide={() => setRevealed(null)} /> : null}

      {data.status === 'creating' ? <Notice>Our card partner is making your card. This usually takes a few seconds.</Notice> : null}
      {data.status === 'terminating' ? <Notice>Your card is closing. What is left on it will go back to your US dollar wallet.</Notice> : null}
      {data.status === 'failed' ? <Notice tone="bad">{data.status_reason ?? 'The card could not be made.'} Any fee you paid is back in your wallet.</Notice> : null}
      {data.frozen_by === 'bitocard' ? <Notice tone="bad">BitoCard froze this card. Contact us through Help to find out why.</Notice> : null}
      {data.status === 'terminated' ? <Notice>This card is closed.{data.terminated_at ? ` It was closed on ${new Date(data.terminated_at).toLocaleDateString()}.` : ''}</Notice> : null}

      <Card>
        <View style={styles.balance}>
          <View>
            <T kind="small" muted>
              Balance
            </T>
            <T style={styles.amount}>{usd(data.balance)}</T>
          </View>
          <T kind="small" muted>
            {state.label}
          </T>
        </View>
        {data.pending > 0 ? <Line label="Held for payments" value={usd(data.pending)} /> : null}
        {data.loading > 0 ? <Line label="On its way to the card" value={usd(data.loading)} /> : null}
      </Card>

      <View style={styles.actions}>
        {data.can_fund ? (
          <View style={{ flex: 1 }}>
            <Button label="Add money" onPress={() => router.push({ pathname: '/cards/move', params: { id: data.id, direction: 'fund' } })} />
          </View>
        ) : null}
        {data.can_unload ? (
          <View style={{ flex: 1 }}>
            <Button kind="secondary" label="Move to wallet" onPress={() => router.push({ pathname: '/cards/move', params: { id: data.id, direction: 'unload' } })} />
          </View>
        ) : null}
      </View>
      {data.can_freeze ? <Button kind="secondary" label="Freeze card" busy={action.isPending && action.variables === 'freeze'} onPress={() => action.mutate('freeze')} /> : null}
      {data.can_unfreeze ? <Button label="Unfreeze card" busy={action.isPending && action.variables === 'unfreeze'} onPress={() => action.mutate('unfreeze')} /> : null}

      {failed ? <Notice tone="bad">{messageOf(failed, 'That did not work. Try again.')}</Notice> : null}

      <T kind="heading">Activity</T>
      {activity.data?.data.length ? (
        <Card>
          {activity.data.data.map(item => {
            const line = activityLine(item, formatMoney);
            const row = (
              <View key={item.id} style={styles.item} accessible accessibilityLabel={`${line.title}, ${line.amount}${line.note ? `, ${line.note}` : ''}`}>
                <View style={{ flex: 1 }}>
                  <T kind="label">{line.title}</T>
                  <T kind="small" muted>
                    {[new Date(item.created_at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), line.note].filter(Boolean).join(' · ')}
                  </T>
                </View>
                <T style={{ fontFamily: inter.bold }} color={line.tone === 'good' ? theme.good : line.tone === 'bad' ? theme.bad : theme.text}>
                  {line.amount}
                </T>
              </View>
            );
            const disputed = item.object === 'card_transaction' ? item.dispute : null;
            const canDispute = item.object === 'card_transaction' && item.can_dispute;
            if (!disputed && !canDispute) return row;
            return (
              <View key={item.id}>
                {row}
                {disputed ? (
                  <Pressable accessibilityRole="link" onPress={() => router.push({ pathname: '/disputes/[id]', params: { id: disputed.id } })} style={styles.disputeLink}>
                    <T kind="small" color={theme.pink}>{`${cardDisputeLabel(disputed.status)} (${disputed.reference})`}</T>
                  </Pressable>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => router.push({ pathname: '/cards/dispute', params: { id: data.id, transaction: item.id, merchant: item.object === 'card_transaction' ? (item.merchant.name ?? '') : '', amount: String(item.amount) } })}
                    style={styles.disputeLink}
                  >
                    <T kind="small" color={theme.pink}>
                      Report a problem
                    </T>
                  </Pressable>
                )}
              </View>
            );
          })}
        </Card>
      ) : (
        <T muted>{data.status === 'creating' ? 'Nothing yet.' : 'Nothing has happened on this card yet.'}</T>
      )}

      {sandbox && data.status === 'active' ? (
        <Card>
          <T kind="label">Sandbox: try the card</T>
          <T kind="small" muted>
            Test mode only. These act as if the card was used at a shop.
          </T>
          <Button kind="secondary" label="A $5.00 purchase" onPress={() => simulate.mutate({ kind: 'purchase', amount: 500, merchant: 'Sandbox Shop' })} />
          <Button kind="secondary" label="A payment held" onPress={() => simulate.mutate({ kind: 'authorisation', amount: 300, merchant: 'Sandbox Hotel' })} />
          <Button kind="secondary" label="A refund" onPress={() => simulate.mutate({ kind: 'refund', amount: 200, merchant: 'Sandbox Shop' })} />
          <Button kind="secondary" label="A declined payment" onPress={() => simulate.mutate({ kind: 'decline', amount: 100_000, merchant: 'Sandbox Shop' })} />
        </Card>
      ) : null}

      {data.can_terminate ? (
        closing ? (
          <Card>
            <T kind="label">Close {cardName(data)}?</T>
            <T kind="small" muted>
              The card stops working for good. {data.balance > 0 ? `${usd(data.balance)} on it goes back to your US dollar wallet.` : ''}
            </T>
            <Button label="Yes, close the card" busy={action.isPending && action.variables === 'terminate'} onPress={() => action.mutate('terminate')} />
            <Button kind="secondary" label="Keep it" onPress={() => setClosing(false)} />
          </Card>
        ) : (
          <Button kind="secondary" label="Close card" onPress={() => setClosing(true)} />
        )
      ) : null}
      {data.can_archive ? <Button kind="secondary" label="Remove from my cards" onPress={() => action.mutate('archive')} /> : null}
    </Page>
  );
}

/** The card's details from the partner's token: mounted only while shown, so screen capture is blocked exactly then. */
function Revealed({ details, onHide }: { details: Extract<CardReveal, { kind: 'details' }>; onHide: () => void }) {
  const theme = useTheme();
  usePreventScreenCapture();
  const [left, setLeft] = useState(revealSeconds);
  useEffect(() => {
    const timer = setInterval(() => setLeft(value => value - 1), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (left <= 0) onHide();
  }, [left, onHide]);
  const copy = (value: string) => {
    void Clipboard.setStringAsync(value);
    // Cleared again after the same minute, unless something else was copied since.
    setTimeout(() => {
      void Clipboard.getStringAsync?.().then(now => (now === value ? Clipboard.setStringAsync('') : undefined));
    }, revealSeconds * 1000);
  };
  const exp = `${String(details.exp_month).padStart(2, '0')}/${String(details.exp_year % 100).padStart(2, '0')}`;
  return (
    <Card style={{ borderWidth: 1, borderColor: theme.field }}>
      <T kind="small" muted>
        Hides in {left} seconds. Never share these: anyone with them can pay with your card.
      </T>
      {[
        ['Card number', groupNumber(details.number), details.number],
        ['Expiry', exp, exp],
        ['CVV', details.cvv, details.cvv],
      ].map(([label, shown, value]) => (
        <View key={label} style={styles.secret}>
          <View style={{ flex: 1 }}>
            <T kind="small" muted>
              {label}
            </T>
            <T selectable style={styles.value}>
              {shown}
            </T>
          </View>
          <Button kind="secondary" label={`Copy ${label === 'CVV' ? 'CVV' : label.toLowerCase()}`} icon={null} onPress={() => copy(value!)} />
        </View>
      ))}
      <Button kind="secondary" label="Hide details" onPress={onHide} />
    </Card>
  );
}

const styles = StyleSheet.create({
  balance: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  amount: { fontFamily: inter.extrabold, fontSize: 30 },
  actions: { flexDirection: 'row', gap: 10 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  disputeLink: { paddingBottom: 6, minHeight: 32, justifyContent: 'center' },
  secret: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  value: { fontFamily: inter.bold, fontSize: 18, letterSpacing: 1 },
});
