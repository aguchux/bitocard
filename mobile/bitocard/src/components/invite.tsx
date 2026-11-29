import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ChevronRight, Share2, UserPlus } from 'lucide-react-native';
import { Pressable, Share, StyleSheet, View } from 'react-native';

import { inter, T, useTheme } from '@/components/ui';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import type { Promotions, Referrals } from '@/lib/referrals';

/** Shares the customer's link through the phone's own share sheet (WhatsApp, Instagram, SMS, any app they have). */
export const shareReferral = (referrals: Pick<Referrals, 'share_text' | 'link'>) => Share.share({ message: referrals.share_text, url: referrals.link }).catch(() => undefined);

/** The referral offer in the customer's market and their link, shared by the card and the greeting's Invite button. */
function useReferralOffer(country: string | null | undefined) {
  const promotions = useQuery({
    queryKey: ['promotions', country],
    enabled: Boolean(country),
    queryFn: () => api<Promotions>(`/v1/store/promotions?country=${country}`),
    staleTime: 10 * 60_000,
  });
  const offer = promotions.data?.referral;
  const referrals = useQuery({ queryKey: ['referrals'], enabled: Boolean(offer), queryFn: () => api<Referrals>('/v1/store/account/referrals') });
  return { offer, referrals };
}

/**
 * The Invite button beside Home's greeting, while referral bonuses run in the customer's market: the phone's share
 * sheet with their link at once (Invite friends, while the link is still loading).
 */
export function InviteButton({ country }: { country: string | null | undefined }) {
  const theme = useTheme();
  const { offer, referrals } = useReferralOffer(country);
  if (!offer) return null;
  const amount = formatMoney(offer.amount, offer.currency);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Invite friends, earn ${amount}`}
      onPress={() => (referrals.data ? void shareReferral(referrals.data) : router.push('/referrals'))}
      onLongPress={() => router.push('/referrals')}
      hitSlop={6}
      style={[styles.pill, { backgroundColor: theme.pinkSoft }]}>
      <Share2 color={theme.pinkText} size={18} />
      <T kind="label" color={theme.pinkText} style={{ fontFamily: inter.bold }}>
        Invite
      </T>
    </Pressable>
  );
}

/**
 * Home's "Invite friends" card, while referral bonuses run in the customer's market: Share opens the phone's share
 * sheet with their link at once; the card opens Invite friends with their code, link and who joined.
 */
export function InviteCard({ country }: { country: string | null | undefined }) {
  const theme = useTheme();
  const { offer, referrals } = useReferralOffer(country);
  if (!offer) return null;
  const amount = formatMoney(offer.amount, offer.currency);

  return (
    <View style={[styles.card, { backgroundColor: theme.pinkSoft }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Invite friends, earn ${amount} for each who joins`} onPress={() => router.push('/referrals')} style={styles.body}>
        <View style={[styles.icon, { backgroundColor: theme.card }]}>
          <UserPlus color={theme.pinkText} size={22} />
        </View>
        <View style={{ flex: 1 }}>
          <T kind="label">Invite friends, earn {amount}</T>
          <T kind="small" muted>
            For each friend who joins with your link
          </T>
        </View>
        <ChevronRight color={theme.textSecondary} size={20} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Share your link"
        disabled={!referrals.data}
        onPress={() => referrals.data && void shareReferral(referrals.data)}
        style={[styles.share, { backgroundColor: theme.pink, opacity: referrals.data ? 1 : 0.6 }]}>
        <Share2 color="#ffffff" size={18} />
        <T kind="label" color="#ffffff" style={{ fontFamily: inter.bold }}>
          Share
        </T>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 18, padding: 14, gap: 12 },
  pill: { minHeight: 40, borderRadius: 20, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 6 },
  body: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  share: { minHeight: 44, borderRadius: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
});
