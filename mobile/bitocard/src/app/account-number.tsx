import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';

import { AccountNumberForm } from '@/components/account-number-form';
import { Page, T } from '@/components/ui';
import { api } from '@/lib/api';
import type { Wallet } from '@/lib/types';

/** Your own account number, in your name: the form that opens it (see `AccountNumberForm`), then back to the wallet. */
export default function AccountNumber() {
  const wallet = useQuery({ queryKey: ['wallet', 'primary'], queryFn: () => api<Wallet>('/v1/store/wallet') });
  return (
    <Page>
      <T kind="title" accessibilityRole="header">
        Your account number
      </T>
      {wallet.data?.reserved_account_validation?.status === 'checking' ? null : (
        <T muted>
          {wallet.data?.static_account_only
            ? 'Money is added to your wallet only by bank transfer to an account number in your name. Get yours free, then transfer to it from any bank app.'
            : 'A bank account number of your own. Transfer to it from any bank app and the money lands in your wallet, usually within minutes.'}
        </T>
      )}
      <AccountNumberForm wallet={wallet.data} onOpened={() => router.back()} />
    </Page>
  );
}
