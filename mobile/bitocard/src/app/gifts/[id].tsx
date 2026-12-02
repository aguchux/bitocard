import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams } from 'expo-router';
import { Share2 } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Linking, Share } from 'react-native';

import { SkeletonDetail } from '@/components/skeleton';
import { Button, Card, Line, Notice, Page, T } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { confirmOnPhone, useMoneyKey } from '@/lib/biometrics';
import { type GiftFundsPreview, giftShareText, giftStatusText, giftTitle, type StoreGift } from '@/lib/gifts';
import { formatMoney } from '@/lib/money';

/**
 * One gift the customer sent: what it is, where it stands and who claimed it. While open: share its link (the phone's
 * share sheet, WhatsApp, or copied), cancel it (everything back in the wallet), or, when its price went past what was
 * set aside, add the difference (confirmed on the phone).
 */
export default function GiftScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const queries = useQueryClient();
  const gift = useQuery({ queryKey: ['gift', id], queryFn: () => api<StoreGift>(`/v1/store/gifts/${id}`) });
  const [copied, setCopied] = useState(false);
  const key = useMoneyKey();
  const refresh = (next: StoreGift) => {
    queries.setQueryData(['gift', id], next);
    void queries.invalidateQueries({ queryKey: ['gifts'] });
    void queries.invalidateQueries({ queryKey: ['wallet'] });
  };

  const cancel = useMutation({ mutationFn: () => api<StoreGift>(`/v1/store/gifts/${id}/cancel`, { body: {} }), onSuccess: refresh });
  const fundsPreview = useMutation({ mutationFn: () => api<GiftFundsPreview | StoreGift>(`/v1/store/gifts/${id}/add-funds`, { body: { preview: true } }) });
  const addFunds = useMutation({
    mutationFn: async (amount: number) => {
      if (!(await confirmOnPhone(`Add ${formatMoney(amount, gift.data!.currency)} to your gift`))) return null;
      return api<StoreGift>(`/v1/store/gifts/${id}/add-funds`, { body: { expected_amount: amount }, idempotencyKey: key.current(), transaction: true });
    },
    onSuccess: done => {
      if (!done) return;
      key.settle();
      fundsPreview.reset();
      refresh(done);
    },
    onError: error => key.settle(error),
  });

  if (gift.isPending) {
    return (
      <Page>
        <SkeletonDetail lines={5} label="Loading your gift" />
      </Page>
    );
  }
  if (!gift.data) {
    return (
      <Page>
        <Notice tone="bad">This gift could not be read. Check your connection and try again.</Notice>
        <Button label="Try again" onPress={() => void gift.refetch()} />
      </Page>
    );
  }

  const data = gift.data;
  const amount = formatMoney(data.face_value, data.face_currency, { cents: false });
  const text = giftShareText(data, amount);
  const open = data.status === 'open';
  const preview = fundsPreview.data?.object === 'gift_funds_preview' ? fundsPreview.data : null;
  const failure = [cancel.error, fundsPreview.error, addFunds.error].find(Boolean);

  return (
    <Page>
      <T kind="title" accessibilityRole="header">
        {data.kind === 'data' ? giftTitle(data) : `${amount} ${giftTitle(data)}`}
      </T>
      <Card>
        <Line label="Status" value={giftStatusText[data.status]} strong />
        <Line label="Gift" value={data.number} />
        <Line label="Who can claim it" value={data.giveaway ? `${data.giveaway.claims} people, one each` : data.visibility === 'public' ? 'Anyone with the link' : data.recipient_email ? `Only ${data.recipient_email}` : 'Signed-in BitoCard customers'} />
        <Line label="Set aside from your wallet" value={formatMoney(data.locked, data.currency)} />
        {data.giveaway ? <Line label="Claims delivered" value={`${data.giveaway.delivered} of ${data.giveaway.claims}${open ? ` (${data.giveaway.left} left)` : ''}`} strong /> : null}
        {open ? <Line label="Ends" value={new Date(data.expires_at).toLocaleDateString()} /> : null}
        {data.claimed_by ? <Line label="Claimed by" value={data.claimed_by.phone ?? data.claimed_by.email ?? ''} strong /> : null}
        {data.message ? <T muted>{`“${data.message}”`}</T> : null}
      </Card>

      {data.failure_reason && open ? <Notice tone="bad">{data.failure_reason}</Notice> : null}
      {data.needs !== null && open ? (
        <>
          <Notice>{`Its price went up since you sent it. Add ${formatMoney(data.needs, data.currency)} so it can be claimed, or cancel it.`}</Notice>
          {preview ? (
            <Button label={`Add ${formatMoney(preview.amount, preview.currency)}`} onPress={() => addFunds.mutate(preview.amount)} busy={addFunds.isPending} />
          ) : (
            <Button label="See how much to add" onPress={() => fundsPreview.mutate()} busy={fundsPreview.isPending} />
          )}
        </>
      ) : null}

      {open ? (
        <>
          <Button label="Share the gift" icon={Share2} onPress={() => void Share.share({ message: text, url: data.url }).catch(() => undefined)} />
          <Button kind="secondary" label="Send on WhatsApp" onPress={() => void Linking.openURL(`https://wa.me/?text=${encodeURIComponent(text)}`).catch(() => undefined)} />
          <Button
            kind="secondary"
            label={copied ? 'Link copied' : 'Copy link'}
            onPress={() => {
              void Clipboard.setStringAsync(data.url);
              setCopied(true);
            }}
          />
          <T kind="small" muted>
            Share the link only with whoever the gift is for: {data.visibility === 'public' ? 'anyone who has it can claim it, and' : ''} a claimed gift is not refunded.
          </T>
          <Button
            kind="secondary"
            label="Cancel gift"
            busy={cancel.isPending}
            onPress={() =>
              Alert.alert('Cancel this gift?', 'Its link stops working at once, and everything set aside goes back to your wallet.', [
                { text: 'Keep it', style: 'cancel' },
                { text: 'Cancel gift', style: 'destructive', onPress: () => cancel.mutate() },
              ])
            }
          />
        </>
      ) : null}
      {failure ? <Notice tone="bad">{failure instanceof ApiError ? failure.message : 'Something went wrong. Try again.'}</Notice> : null}
    </Page>
  );
}
