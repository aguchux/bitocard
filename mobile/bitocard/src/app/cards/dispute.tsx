import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Button, Card, Chip, Field, Notice, Page, T } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { cardDisputeReasons, type CardDisputeReason, type CardDisputeResult } from '@/lib/cards';
import { formatMoney } from '@/lib/money';

const messageOf = (error: unknown) => (error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'That did not work. Try again.');

/**
 * Report a problem with a card payment: what went wrong and what happened. BitoCard opens a dispute and files it with
 * the card partner; "I don't recognise this payment" also freezes the card to keep it safe.
 */
export default function DisputeCardPayment() {
  const queries = useQueryClient();
  const params = useLocalSearchParams<{ id: string; transaction: string; merchant?: string; amount?: string }>();
  const [reason, setReason] = useState<CardDisputeReason | null>(null);
  const [message, setMessage] = useState('');
  const amount = Number(params.amount);
  const open = useMutation({
    mutationFn: () => api<CardDisputeResult>(`/v1/store/cards/${params.id}/transactions/${params.transaction}/dispute`, { body: { reason, message: message.trim() } }),
    onSuccess: () => {
      void queries.invalidateQueries({ queryKey: ['cards'] });
      void queries.invalidateQueries({ queryKey: ['disputes'] });
    },
  });
  const tooShort = message.trim().length < 10;

  if (open.data) {
    return (
      <Page>
        <Notice tone="good">
          {open.data.card_frozen
            ? 'Dispute opened, and your card is frozen to keep it safe. We have filed it with our card partner and will tell you the outcome.'
            : 'Dispute opened. We have filed it with our card partner and will tell you the outcome.'}
        </Notice>
        <Button label="See the dispute" onPress={() => router.replace({ pathname: '/disputes/[id]', params: { id: open.data.dispute_id } })} />
        <Button kind="secondary" label="Back to the card" onPress={() => router.back()} />
      </Page>
    );
  }

  return (
    <Page>
      <T kind="title">Report a problem</T>
      <T muted>
        {`${params.merchant || 'Card payment'}${Number.isFinite(amount) && amount > 0 ? `, ${formatMoney(amount, 'USD')}` : ''}`}
      </T>
      <Card>
        <T kind="label">What went wrong?</T>
        <View accessibilityRole="radiogroup" style={{ gap: 8 }}>
          {cardDisputeReasons.map(item => (
            <Chip key={item.value} label={item.label} selected={reason === item.value} onPress={() => setReason(item.value)} />
          ))}
        </View>
      </Card>
      <Field label="What happened?" value={message} onChangeText={setMessage} multiline maxLength={2000} placeholder="For example: I never shopped there, or the order never arrived." hint="At least 10 characters." />
      <T kind="small" muted>
        We file it with our card partner, who decides after hearing from the merchant. If you don’t recognise the payment, we freeze the card to keep it safe.
      </T>
      {open.error ? <Notice tone="bad">{messageOf(open.error)}</Notice> : null}
      <Button label="Open a dispute" disabled={!reason || tooShort} busy={open.isPending} onPress={() => open.mutate()} />
    </Page>
  );
}
