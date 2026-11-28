import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { Copy, Share2, UserPlus } from 'lucide-react-native';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';

import { shareReferral } from '@/components/invite';
import { SkeletonDetail, SkeletonList } from '@/components/skeleton';
import { Button, Card, inter, Line, Notice, Page, T, useTheme } from '@/components/ui';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { invitedStatusText, type Referrals, shareTargets } from '@/lib/referrals';

/**
 * Invite friends: the customer's own link and code to share (the phone's share sheet, or straight to WhatsApp,
 * Facebook, X or Telegram), what each friend who joins earns them, and how their invitations went.
 */
export default function ReferralsScreen() {
  const theme = useTheme();
  const referrals = useQuery({ queryKey: ['referrals'], queryFn: () => api<Referrals>('/v1/store/account/referrals') });
  const [copied, setCopied] = useState<'link' | 'code' | null>(null);

  if (referrals.isPending) {
    return (
      <Page>
        <SkeletonDetail lines={3} label="Loading your invitations" />
        <SkeletonList rows={3} label="Loading who joined" />
      </Page>
    );
  }
  if (!referrals.data) {
    return (
      <Page>
        <Notice tone="bad">Your invitations could not be read. Check your connection and try again.</Notice>
        <Button label="Try again" onPress={() => void referrals.refetch()} />
      </Page>
    );
  }

  const data = referrals.data;
  const copy = (what: 'link' | 'code') => {
    void Clipboard.setStringAsync(what === 'link' ? data.link : data.code);
    setCopied(what);
  };
  const earned = data.stats.earned.map(item => formatMoney(item.amount, item.currency)).join(' · ') || formatMoney(0, 'USD');

  return (
    <Page>
      <View style={[styles.hero, { backgroundColor: theme.navy }]}>
        <UserPlus color="#ffffff" size={28} />
        <T kind="heading" color="#ffffff" accessibilityRole="header">
          Invite friends to BitoCard
        </T>
        <T color={theme.onNavySecondary}>{data.reward ? `Earn ${data.reward.text}. It goes into your wallet to spend in the store.` : 'Share your link with friends. Referral rewards are not running just now.'}</T>
      </View>

      <Card>
        <T kind="label">Your link</T>
        <T selectable style={{ fontFamily: inter.semibold }}>
          {data.link}
        </T>
        <View style={styles.row}>
          <T muted style={{ flex: 1 }}>
            Code <T style={{ fontFamily: inter.bold }}>{data.code}</T>
          </T>
          <Pressable accessibilityRole="button" accessibilityLabel="Copy code" onPress={() => copy('code')} hitSlop={8} style={styles.iconButton}>
            <Copy color={theme.pinkText} size={20} />
          </Pressable>
        </View>
        {copied ? <Notice tone="good">{copied === 'link' ? 'Link copied.' : 'Code copied.'}</Notice> : null}
        <Button label="Share your link" icon={Share2} onPress={() => void shareReferral(data)} />
        <Button kind="secondary" label="Copy link" onPress={() => copy('link')} />
        <View style={styles.targets}>
          {shareTargets(data.link, data.share_text).map(target => (
            <Pressable
              key={target.key}
              accessibilityRole="link"
              accessibilityLabel={`Share on ${target.label}`}
              onPress={() => void Linking.openURL(target.url).catch(() => undefined)}
              style={[styles.target, { borderColor: theme.line, backgroundColor: theme.card }]}>
              <T kind="small" style={{ fontFamily: inter.semibold }}>
                {target.label}
              </T>
            </Pressable>
          ))}
        </View>
      </Card>

      <Card>
        <T kind="heading" accessibilityRole="header">
          How it is going
        </T>
        <Line label="Link opened" value={`${data.stats.visits} (web ${data.stats.visits_web}, app ${data.stats.visits_app})`} />
        <Line label="Friends who joined" value={String(data.stats.joined)} />
        <Line label="Bonuses paid" value={String(data.stats.rewarded)} />
        <Line label="You earned" value={earned} strong />
      </Card>

      <Card>
        <T kind="heading" accessibilityRole="header">
          Friends you invited
        </T>
        {data.invited.length === 0 ? <T muted>Nobody has joined with your link yet.</T> : null}
        {data.invited.map(person => (
          <View key={`${person.name}-${person.joined_at}`} style={[styles.person, { borderColor: theme.line }]}>
            <View style={{ flex: 1 }}>
              <T style={{ fontFamily: inter.semibold }}>{person.name}</T>
              <T kind="small" muted>
                {invitedStatusText[person.status]}
              </T>
            </View>
            {person.reward ? <T style={{ fontFamily: inter.bold }}>{formatMoney(person.reward.amount, person.reward.currency)}</T> : null}
          </View>
        ))}
      </Card>
    </Page>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: 22, padding: 20, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  targets: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  target: { minHeight: 44, borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', flexGrow: 1 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth },
});
