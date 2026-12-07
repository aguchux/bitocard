import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { AccountNumberForm } from '@/components/account-number-form';
import { SkeletonList } from '@/components/skeleton';
import { PaymentMethodOption } from '@/components/payment-method';
import { Button, Card, Field, Notice, Page, T } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { useAccount } from '@/lib/account';
import { useMoneyKey } from '@/lib/biometrics';
import { siteUrl } from '@/lib/config';
import { formatMoney, toMinor } from '@/lib/money';
import { type Promotions, topUpBonusText } from '@/lib/referrals';
import type { BankDepositOptions, TopUp, Wallet } from '@/lib/types';

/**
 * Add funds: an amount and one of the market's ways to pay; the payment provider's own page opens in an in-app browser,
 * and once it closes the app asks the top-up's status until the provider confirms it (the wallet is credited then).
 */
export default function AddFunds() {
  const queries = useQueryClient();
  const params = useLocalSearchParams<{ currency?: string }>();
  const wallet = useQuery({ queryKey: ['wallet', params.currency ?? 'primary'], queryFn: () => api<Wallet>(`/v1/store/wallet${params.currency ? `?currency=${params.currency}` : ''}`) });
  const { customer } = useAccount();
  // The top-up bonus, while it runs in the customer's market.
  const promotions = useQuery({
    queryKey: ['promotions', customer?.country],
    enabled: Boolean(customer?.country),
    queryFn: () => api<Promotions>(`/v1/store/promotions?country=${customer!.country}`),
    staleTime: 10 * 60_000,
  });
  const bonus = topUpBonusText(promotions.data?.top_up ?? null, cents => formatMoney(cents, 'USD'));
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<string | null>(null);
  const [topUpId, setTopUpId] = useState<string | null>(null);
  const key = useMoneyKey();
  const currency = wallet.data?.currency ?? params.currency ?? 'NGN';
  const chosen = method ?? wallet.data?.top_up_methods[0]?.id ?? null;
  // Pay by bank deposit only where it is offered for this wallet (never US dollars).
  const deposits = useQuery({
    queryKey: ['bank-deposit-options', currency],
    enabled: Boolean(wallet.data) && currency !== 'USD',
    queryFn: () => api<BankDepositOptions>(`/v1/store/wallet/bank-deposits/options?currency=${currency}`),
  });

  const start = useMutation({
    mutationFn: async () => {
      const minor = toMinor(amount, currency);
      if (!minor || minor < 100) throw new Error('Enter an amount to add.');
      const topUp = await api<TopUp>('/v1/store/wallet/top-ups', {
        body: { amount: minor, method: chosen ?? undefined, currency, return_url: `${siteUrl}/account/wallet` },
        idempotencyKey: key.current(),
        transaction: true,
      });
      if (topUp.checkout_url) await WebBrowser.openBrowserAsync(topUp.checkout_url).catch(() => undefined);
      return topUp;
    },
    onSuccess: topUp => {
      key.settle();
      setTopUpId(topUp.id);
    },
    onError: error => key.settle(error),
  });

  const status = useQuery({
    queryKey: ['top-up', topUpId],
    enabled: Boolean(topUpId),
    queryFn: () => api<TopUp>(`/v1/store/wallet/top-ups/${topUpId}`),
    refetchInterval: query => (query.state.data?.status === 'pending' ? 4000 : false),
  });
  const topUp = status.data;
  const settled = topUp && topUp.status !== 'pending' ? topUp.status : null;
  useEffect(() => {
    if (settled) void queries.invalidateQueries({ queryKey: ['wallet'] });
  }, [settled, queries]);

  const simulate = useMutation({
    mutationFn: (outcome: 'succeeded' | 'failed') => api<TopUp>(`/v1/store/wallet/top-ups/${topUpId}/simulate`, { body: { outcome } }),
    onSuccess: () => void status.refetch(),
  });

  if (topUpId) {
    return (
      <Page>
        <T kind="title" accessibilityRole="header">
          {topUp?.status === 'succeeded' ? 'Funds added' : topUp?.status === 'failed' ? 'Not added' : 'Waiting for the payment'}
        </T>
        {topUp ? <T kind="amount">{formatMoney(topUp.amount, topUp.currency)}</T> : null}
        {topUp?.status === 'pending' ? <Notice>Finish paying on the payment page. This updates by itself once the provider confirms it.</Notice> : null}
        {topUp?.status === 'succeeded' ? <Notice tone="good">It is in your {topUp.currency} wallet.</Notice> : null}
        {topUp?.status === 'failed' ? <Notice tone="bad">{topUp.failure_reason ?? 'The payment did not go through. Nothing was added.'}</Notice> : null}
        {topUp?.status === 'pending' && topUp.checkout_url ? <Button kind="secondary" label="Open the payment page again" onPress={() => void WebBrowser.openBrowserAsync(topUp.checkout_url!)} /> : null}
        {topUp?.mode === 'test' && topUp.status === 'pending' ? (
          <Card>
            <T kind="small" muted>
              Sandbox top-up: choose how it ends.
            </T>
            <Button kind="secondary" label="Simulate paid" onPress={() => simulate.mutate('succeeded')} busy={simulate.isPending} />
            <Button kind="secondary" label="Simulate failed" onPress={() => simulate.mutate('failed')} />
          </Card>
        ) : null}
        <Button label="Done" onPress={() => router.back()} />
      </Page>
    );
  }

  // The customer's own account number comes first wherever the market offers one (transfers to it are free and credited
  // as they arrive); until they have one, the form that opens it is right here and the number shows as soon as it is
  // ready. Nigeria and Ghana's local wallets may be funded only this way (`static_account_only`); elsewhere the market's
  // ways to pay now (Paystack in Nigeria) follow beneath it.
  const offersAccount = Boolean(wallet.data && (wallet.data.reserved_accounts_available || wallet.data.static_account_only));
  const only = wallet.data?.static_account_only ?? false;
  const account = wallet.data?.reserved_accounts[0];
  return (
    <Page>
      <T kind="title" accessibilityRole="header">
        Add funds
      </T>
      {bonus ? <Notice tone="good">{bonus}</Notice> : null}
      {offersAccount ? (
        account ? (
          <Card>
            <T kind="label">Transfer to your account</T>
            <T kind="small" muted>
              {account.bank_name}
            </T>
            <T kind="amount" selectable>
              {account.account_number}
            </T>
            <T>Account name: {account.account_name}</T>
            <Button kind="secondary" label="Copy account number" onPress={() => void Clipboard.setStringAsync(account.account_number)} />
            <T kind="small" muted>
              Send any amount from your bank app. It is added to your wallet as soon as it arrives.
            </T>
          </Card>
        ) : (
          <Card>
            <T kind="label">Get your own account number</T>
            <T kind="small" muted>
              {only
                ? 'Money is added to this wallet only by bank transfer to an account number in your name. Get yours free, then transfer to it from any bank app.'
                : 'The easiest way to add money: a free account number in your name. Fill this in and it shows here straight away.'}
            </T>
            <AccountNumberForm wallet={wallet.data} />
          </Card>
        )
      ) : null}
      {only ? null : (
        <>
          {offersAccount ? <T kind="label">{wallet.data?.top_up_methods.length === 1 ? `Or pay now with ${wallet.data.top_up_methods[0].label}` : 'Or pay now'}</T> : null}
          <Field label={`Amount (${currency})`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="5,000" />
          {wallet.data ? (
            wallet.data.top_up_methods.length ? (
              <View style={{ gap: 10 }} accessibilityRole="radiogroup" accessibilityLabel="Pay with">
                <T kind="label">Pay with</T>
                {wallet.data.top_up_methods.map(item => (
                  <PaymentMethodOption key={item.id} method={item} selected={item.id === chosen} onPress={() => setMethod(item.id)} />
                ))}
              </View>
            ) : (
              <Notice>No card or mobile money payments here right now. {currency === 'USD' ? 'Choose another wallet to add money by bank.' : 'Use your account number or a bank deposit instead.'}</Notice>
            )
          ) : wallet.isError ? (
            <Notice tone="bad">The ways to pay could not be loaded. Check your connection.</Notice>
          ) : (
            <SkeletonList rows={3} label="Loading the ways to pay" />
          )}
          {start.isError ? <Notice tone="bad">{start.error instanceof ApiError || start.error instanceof Error ? start.error.message : 'Something went wrong.'}</Notice> : null}
          <Button kind={offersAccount ? 'secondary' : 'accent'} label="Continue to pay" onPress={() => start.mutate()} busy={start.isPending} disabled={!chosen} />
          <T kind="small" muted>
            You pay on the payment provider&apos;s own page. Your wallet is credited once they confirm it.
          </T>
          {deposits.data?.available ? <Button kind="secondary" label="Pay by bank deposit instead" onPress={() => router.replace({ pathname: '/bank-deposit', params: { currency } })} /> : null}
        </>
      )}
    </Page>
  );
}
