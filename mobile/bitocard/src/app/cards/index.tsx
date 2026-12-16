import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { useWindowDimensions, View } from 'react-native';

import { SkeletonList } from '@/components/skeleton';
import { Button, Notice, Page, T } from '@/components/ui';
import { AddVirtualCard, VirtualCardFace } from '@/components/virtual-card';
import { api, ApiError } from '@/lib/api';
import { type CardSummary, unavailableFix } from '@/lib/cards';

/** Account > Cards: every virtual card, closed ones under Show closed cards, and Get a card while there is room. */
export default function CardsScreen() {
  const { width } = useWindowDimensions();
  const [archived, setArchived] = useState(false);
  const summary = useQuery({ queryKey: ['cards', archived ? 'archived' : 'open'], queryFn: () => api<CardSummary>(archived ? '/v1/store/cards?archived=true' : '/v1/store/cards') });
  const cardWidth = Math.min(width - 40, 420);

  if (summary.isPending) {
    return (
      <Page>
        <SkeletonList rows={2} label="Loading your cards" />
      </Page>
    );
  }
  if (!summary.data) {
    return (
      <Page>
        <Notice tone="bad">{summary.error instanceof ApiError ? summary.error.message : 'Your cards could not be loaded. Try again shortly.'}</Notice>
        <Button kind="secondary" label="Try again" onPress={() => void summary.refetch()} />
      </Page>
    );
  }
  const data = summary.data;
  const fix = unavailableFix(data.reason);
  const shown = archived ? data.cards : data.cards.filter(card => !card.archived);
  return (
    <Page>
      <View style={{ gap: 6 }}>
        <T kind="heading">Virtual cards</T>
        <T muted>US dollar cards for paying online, loaded from your wallet. Move what is left back to your wallet any time.</T>
      </View>
      {!data.available && data.reason_text ? <Notice>{data.reason_text}</Notice> : null}
      {fix ? <Button label={fix.label} onPress={() => router.push(fix.href)} /> : null}
      {shown.map(card => (
        <VirtualCardFace key={card.id} card={card} width={cardWidth} onPress={() => router.push({ pathname: '/cards/[id]', params: { id: card.id } })} />
      ))}
      {!shown.length && data.available ? (
        <T muted>You have no cards yet.</T>
      ) : null}
      {data.available && data.cards_left > 0 ? <AddVirtualCard width={cardWidth} onPress={() => router.push('/cards/new')} /> : null}
      {data.available && data.cards_left === 0 && data.program ? (
        <T kind="small" muted>
          You can hold {data.program.max_cards_per_holder} cards at a time. Close one to get another.
        </T>
      ) : null}
      {data.archived_count > 0 || archived ? (
        <Button kind="secondary" label={archived ? 'Hide closed cards' : `Show closed cards (${data.archived_count})`} onPress={() => setArchived(value => !value)} />
      ) : null}
    </Page>
  );
}
