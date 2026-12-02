import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { useState } from 'react';
import { ArrowLeftRight, Gift, Landmark, Plus, type LucideIcon } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { SkeletonBalance, SkeletonList } from '@/components/skeleton';
import { Button, Card, inter, Notice, Page, Segmented, T, useTheme } from '@/components/ui';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { activityLabel, isBonus } from '@/lib/referrals';
import type { Page as List, Wallet, WalletCurrencyOption, WalletTransaction } from '@/lib/types';
import { openReceipt } from '@/lib/receipts';

/**
 * The wallet: a tab per wallet (the country's currency, US dollars, any added), its balance, Add funds, Move money
 * and Bank deposit, the customer's own account number where the market offers one, and what moved.
 */
export default function WalletTab() {
  const theme = useTheme();
  const [currency, setCurrency] = useState<string | null>(null);
  const wallet = useQuery({ queryKey: ['wallet', currency ?? 'primary'], queryFn: () => api<Wallet>(`/v1/store/wallet${currency ? `?currency=${currency}` : ''}`) });
  // Currencies of other markets BitoCard opened for wallets (none until an admin opens one).
  const addable = useQuery({ queryKey: ['wallet', 'currencies'], queryFn: () => api<{ data: WalletCurrencyOption[] }>('/v1/store/wallet/currencies') });
  const moved = useInfiniteQuery({
    queryKey: ['wallet', 'transactions'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api<List<WalletTransaction>>(`/v1/store/wallet/transactions?limit=20${pageParam ? `&starting_after=${pageParam}` : ''}`),
    getNextPageParam: last => (last.has_more ? (last.data.at(-1)?.id ?? null) : null),
  });
  const data = wallet.data;
  const account = data?.reserved_accounts[0];
  const rows = (moved.data?.pages.flatMap(page => page.data) ?? []).filter(row => !data || row.currency === data.currency);

  return (
    <Page header={false}>
      <T kind="title" accessibilityRole="header">
        Wallet
      </T>
      {data && data.wallets.length > 1 ? (
        <Segmented label="Wallets" value={data.currency} onChange={setCurrency} options={data.wallets.map(item => ({ key: item.currency, label: item.currency }))} />
      ) : null}
      {wallet.isError ? (
        <>
          <Notice tone="bad">Your wallet could not be read. Check your connection.</Notice>
          <Button kind="secondary" label="Try again" onPress={() => void wallet.refetch()} />
        </>
      ) : null}
      {data ? (
        <>
          <View style={[styles.balance, { backgroundColor: theme.navy }]} accessible accessibilityLabel={`${data.currency} wallet, ${formatMoney(data.balance, data.currency)}`}>
            <T kind="label" color={theme.onNavySecondary}>
              {data.currency} wallet{data.mode === 'test' ? ' · sandbox' : ''}
            </T>
            <T kind="amount" color="#ffffff">
              {formatMoney(data.balance, data.currency)}
            </T>
            {data.on_hold ? (
              <T kind="small" color="#fcd34d">
                {`${formatMoney(data.on_hold, data.currency)} on hold${data.on_hold_until ? ` until ${new Date(data.on_hold_until).toLocaleString()}` : ''}`}
              </T>
            ) : null}
            <T kind="small" color={theme.onNavySecondary}>
              Spend it on BitoCard. Sales you make are paid in here.
            </T>
          </View>
          <View style={styles.actions}>
            <Action label="Add funds" icon={Plus} onPress={() => router.push({ pathname: '/add-funds', params: { currency: data.currency } })} />
            {data.wallets.length > 1 ? <Action label="Move money" icon={ArrowLeftRight} onPress={() => router.push({ pathname: '/move-money', params: { from: data.currency } })} /> : null}
            <Action label="Bank deposit" icon={Landmark} onPress={() => router.push({ pathname: '/bank-deposit', params: { currency: data.currency } })} />
          </View>
          {data.enabled && (addable.data?.data.length || data.wallets.some(item => item.removable)) ? (
            <Button kind="secondary" label={addable.data?.data.length ? 'Add or remove wallets' : 'Remove a wallet'} onPress={() => router.push('/wallets')} />
          ) : null}
          {account ? (
            <Card>
              <T kind="small" muted>
                Your account number · {account.bank_name}
              </T>
              <T style={{ fontFamily: inter.extrabold, fontSize: 22, letterSpacing: 1 }} selectable>
                {account.account_number}
              </T>
              <T kind="small" muted>
                {account.account_name}. Transfers to it land in this wallet.
              </T>
              <Button kind="secondary" label="Copy account number" onPress={() => void Clipboard.setStringAsync(account.account_number)} />
            </Card>
          ) : data.reserved_accounts_available ? (
            <Card>
              <T kind="heading">Get your own account number</T>
              <T muted>Transfer to it from any bank app and the money lands in this wallet.</T>
              <Button kind="secondary" label="Get my account number" onPress={() => router.push('/account-number')} />
            </Card>
          ) : null}
        </>
      ) : wallet.isPending ? (
        <SkeletonBalance label="Loading your wallet" />
      ) : null}

      <T kind="heading" accessibilityRole="header">
        Transactions
      </T>
      {moved.isError ? <Notice tone="bad">Your transactions could not be read.</Notice> : null}
      {moved.isPending ? <SkeletonList rows={3} icon={false} label="Loading your transactions" /> : null}
      {moved.data && rows.length === 0 ? <T muted>Nothing has moved in this wallet yet.</T> : null}
      {rows.length ? (
        <Card style={{ gap: 0, paddingVertical: 4 }}>
          {rows.map(row => (
            <Pressable
              key={row.id}
              accessibilityRole={row.checkout_id ? 'button' : undefined}
              disabled={!row.checkout_id}
              onPress={() => row.checkout_id && router.push({ pathname: '/order/[id]', params: { id: row.checkout_id } })}
              style={[styles.row, { borderBottomColor: theme.line }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {isBonus(row.type) ? <Gift color={theme.pinkText} size={16} accessibilityElementsHidden importantForAccessibility="no" /> : null}
                  <T style={{ fontFamily: inter.semibold, flexShrink: 1 }}>{activityLabel(row)}</T>
                </View>
                <T kind="small" muted>
                  {new Date(row.created_at).toLocaleString()}
                </T>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 2 }}>
                <T style={{ fontFamily: inter.bold }} color={row.amount > 0 ? theme.good : theme.text}>
                  {row.amount > 0 ? '+' : ''}
                  {formatMoney(row.amount, row.currency)}
                </T>
                {row.top_up_id || row.bank_deposit_id ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Download payment receipt"
                    hitSlop={8}
                    onPress={() => void openReceipt(row.top_up_id ? 'top-ups' : 'bank-deposits', (row.top_up_id ?? row.bank_deposit_id)!).catch(() => undefined)}>
                    <T kind="small" color={theme.pinkText}>
                      Receipt
                    </T>
                  </Pressable>
                ) : null}
              </View>
            </Pressable>
          ))}
        </Card>
      ) : null}
      {moved.hasNextPage ? <Button kind="secondary" label="Show older" onPress={() => void moved.fetchNextPage()} busy={moved.isFetchingNextPage} /> : null}
    </Page>
  );
}

/** One of the wallet's actions: its icon on a soft tile above its name. */
function Action({ label, icon: Icon, onPress }: { label: string; icon: LucideIcon; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.action, { backgroundColor: theme.card, borderColor: theme.line, opacity: pressed ? 0.85 : 1 }]}>
      <View style={[styles.actionIcon, { backgroundColor: theme.pinkSoft }]}>
        <Icon color={theme.pink} size={20} strokeWidth={2.2} />
      </View>
      <T kind="label" style={{ textAlign: 'center' }}>
        {label}
      </T>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  balance: { borderRadius: 22, padding: 20, gap: 6 },
  actions: { flexDirection: 'row', gap: 10 },
  action: { flex: 1, minHeight: 84, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center', padding: 10, gap: 8 },
  actionIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
});
