import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ChevronRight, Gift } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { SkeletonList } from '@/components/skeleton';
import { Button, Notice, Page, T, useTheme } from '@/components/ui';
import { api } from '@/lib/api';
import { giftStatusText, giftTitle, type GiftOptions, type StoreGift } from '@/lib/gifts';
import { formatMoney } from '@/lib/money';

/** The gifts the customer sent, newest first, each opening its own page; and Send a gift where gifts are open. */
export default function Gifts() {
  const theme = useTheme();
  const options = useQuery({ queryKey: ['gift-options'], queryFn: () => api<GiftOptions>('/v1/store/gifts/options') });
  const gifts = useQuery({ queryKey: ['gifts'], queryFn: () => api<{ data: StoreGift[]; has_more: boolean }>('/v1/store/gifts?limit=50') });

  return (
    <Page>
      <T kind="title" accessibilityRole="header">
        Gifts
      </T>
      <T muted>Send airtime, data or a gift card as a link. Whoever you share it with claims it; anything not used comes back to your wallet.</T>
      {options.data?.available === false ? <Notice>Gifts are not available here yet.</Notice> : null}
      {options.data?.available ? <Button label="Send a gift" icon={Gift} onPress={() => router.push('/gifts/new')} /> : null}

      {gifts.isPending ? <SkeletonList rows={3} label="Loading your gifts" /> : null}
      {gifts.isError ? (
        <>
          <Notice tone="bad">Your gifts could not be read. Check your connection and try again.</Notice>
          <Button kind="secondary" label="Try again" onPress={() => void gifts.refetch()} />
        </>
      ) : null}
      {gifts.data && gifts.data.data.length === 0 ? <T muted>You have not sent a gift yet.</T> : null}
      {gifts.data?.data.map(gift => (
        <Pressable
          key={gift.id}
          accessibilityRole="button"
          accessibilityLabel={`${giftTitle(gift)}, ${giftStatusText[gift.status]}`}
          onPress={() => router.push({ pathname: '/gifts/[id]', params: { id: gift.id } })}
          style={[styles.row, { borderColor: theme.line, backgroundColor: theme.card }]}>
          <View style={{ flex: 1, gap: 2 }}>
            <T style={{ fontWeight: '600' }}>{gift.kind === 'data' ? giftTitle(gift) : `${formatMoney(gift.face_value, gift.face_currency, { cents: false })} ${giftTitle(gift)}`}</T>
            <T kind="small" muted>
              {`${gift.number} · ${giftStatusText[gift.status]}`}
            </T>
          </View>
          <ChevronRight color={theme.textSecondary} size={20} />
        </Pressable>
      ))}
    </Page>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 16, borderWidth: 1 },
});
