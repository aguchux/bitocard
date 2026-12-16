import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useWindowDimensions, View } from 'react-native';

import { RewardCard } from '@/components/reward-card';
import { SkeletonList } from '@/components/skeleton';
import { Button, Card, inter, Line, Notice, Page, T, useTheme } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { type Reward, rewardNextStep, rewardState } from '@/lib/withdrawals';

const timeline = (reward: Reward) => [
  { label: 'Taken from your wallet', done: true },
  { label: 'Sent to Tremendous', done: reward.status !== 'pending' },
  { label: 'Paid by Tremendous', done: reward.status === 'paid' || Boolean(reward.cancelled_at) },
  { label: reward.cancelled_at ? 'Cancelled, returned to your wallet' : 'Email delivered to you', done: reward.delivery_status === 'SUCCEEDED' || Boolean(reward.cancelled_at) },
];

/** One cash-out: the reward as a card, where it stands, what to do next, and sending its email again if it bounced. */
export default function RewardScreen() {
  const theme = useTheme();
  const queries = useQueryClient();
  const { width } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const reward = useQuery({
    queryKey: ['withdrawals', 'payout', id],
    queryFn: () => api<Reward>(`/v1/store/wallet/withdrawals/payouts/${id}`),
    // Followed while it is on its way.
    refetchInterval: query => (query.state.data && (query.state.data.status === 'pending' || query.state.data.status === 'processing') ? 5000 : false),
  });
  const settle = (next: Reward) => {
    queries.setQueryData(['withdrawals', 'payout', id], next);
    void queries.invalidateQueries({ queryKey: ['withdrawals', 'payouts'] });
  };
  const resend = useMutation({ mutationFn: () => api<Reward>(`/v1/store/wallet/withdrawals/payouts/${id}/resend`, { method: 'POST', body: {} }), onSuccess: settle });
  const hide = useMutation({ mutationFn: (hidden: boolean) => api<Reward>(`/v1/store/wallet/withdrawals/payouts/${id}/hide`, { body: { hidden } }), onSuccess: settle });
  const simulate = useMutation({ mutationFn: (outcome: string) => api<Reward>(`/v1/store/wallet/withdrawals/payouts/${id}/simulate`, { body: { outcome } }), onSuccess: settle });
  const failed = resend.error ?? hide.error ?? simulate.error;

  if (reward.isPending) {
    return (
      <Page>
        <SkeletonList rows={2} label="Loading your cash-out" />
      </Page>
    );
  }
  if (!reward.data) {
    return (
      <Page>
        <Notice tone="bad">{reward.error instanceof ApiError ? reward.error.message : 'This cash-out could not be read.'}</Notice>
      </Page>
    );
  }
  const data = reward.data;
  const state = rewardState(data);
  return (
    <Page>
      <RewardCard reward={data} width={Math.min(width - 40, 420)} />
      <View style={{ gap: 4 }}>
        <T kind="heading">{state.label}</T>
        <T muted>{rewardNextStep(data)}</T>
      </View>
      {data.mode === 'test' ? <Notice>Sandbox: no reward is really sent.</Notice> : null}
      {failed ? <Notice tone="bad">{failed instanceof ApiError ? failed.message : 'That did not work. Try again.'}</Notice> : null}
      {data.can_resend ? <Button label="Send the email again" busy={resend.isPending} onPress={() => resend.mutate()} /> : null}

      <Card>
        {timeline(data).map(step => (
          <View key={step.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: step.done ? theme.good : theme.line }} />
            <T kind="small" color={step.done ? theme.text : theme.textSecondary} style={step.done ? { fontFamily: inter.semibold } : undefined}>
              {step.label}
            </T>
          </View>
        ))}
      </Card>
      <Card>
        <Line label="Amount" value={formatMoney(data.amount, data.currency)} strong />
        <Line label="Sent to" value={data.account?.detail ?? '—'} />
        <Line label="Asked" value={new Date(data.created_at).toLocaleString()} />
        {data.completed_at ? <Line label="Settled" value={new Date(data.completed_at).toLocaleString()} /> : null}
      </Card>

      {data.mode === 'test' && (data.status === 'processing' || data.status === 'pending') ? (
        <View style={{ gap: 8 }}>
          <Button kind="secondary" label="Simulate: paid" onPress={() => simulate.mutate('paid')} />
          <Button kind="secondary" label="Simulate: email bounced" onPress={() => simulate.mutate('delivery_failed')} />
          <Button kind="secondary" label="Simulate: failed" onPress={() => simulate.mutate('failed')} />
        </View>
      ) : null}
      {data.can_hide ? <Button kind="secondary" label={data.hidden ? 'Show in my cash-outs' : 'Hide from my cash-outs'} busy={hide.isPending} onPress={() => hide.mutate(!data.hidden)} /> : null}
      <Button kind="secondary" label="All cash-outs" onPress={() => router.navigate('/rewards')} />
    </Page>
  );
}
