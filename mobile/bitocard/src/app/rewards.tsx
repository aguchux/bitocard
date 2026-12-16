import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { useWindowDimensions, View } from 'react-native';

import { AddRewardCard, RewardCard } from '@/components/reward-card';
import { SkeletonList } from '@/components/skeleton';
import { Button, Notice, Page, T } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import type { Reward } from '@/lib/withdrawals';

/** The customer's cash-outs as cards, newest first, with a blank card to start another; hidden ones on request. */
export default function RewardsScreen() {
  const { width } = useWindowDimensions();
  const [hidden, setHidden] = useState(false);
  const list = useQuery({
    queryKey: ['withdrawals', 'payouts', hidden],
    queryFn: () => api<{ data: Reward[]; hidden_count: number }>(`/v1/store/wallet/withdrawals/payouts${hidden ? '?hidden=true' : ''}`),
  });
  const cardWidth = Math.min(width - 40, 420);
  return (
    <Page>
      {!hidden ? <AddRewardCard width={cardWidth} compact onPress={() => router.push('/cash-out')} /> : null}
      {list.isError ? <Notice tone="bad">{list.error instanceof ApiError ? list.error.message : 'Your cash-outs could not be read.'}</Notice> : null}
      {list.isPending ? <SkeletonList rows={2} label="Loading your cash-outs" /> : null}
      {list.data && !list.data.data.length ? <T muted>{hidden ? 'Nothing hidden.' : 'You have not cashed out yet. Your cash-outs will show here as cards.'}</T> : null}
      <View style={{ gap: 16 }}>
        {list.data?.data.map(reward => (
          <RewardCard key={reward.id} reward={reward} width={cardWidth} onPress={() => router.push({ pathname: '/cash-out/[id]', params: { id: reward.id } })} />
        ))}
      </View>
      {hidden ? <Button kind="secondary" label="Back to my cash-outs" onPress={() => setHidden(false)} /> : list.data?.hidden_count ? <Button kind="secondary" label={`Show hidden (${list.data.hidden_count})`} onPress={() => setHidden(true)} /> : null}
    </Page>
  );
}
