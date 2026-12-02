import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';

import { Button, Field, Notice, Page, T } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { birthDateProblem } from '@/lib/birth-date';
import type { Wallet } from '@/lib/types';

/**
 * Your own account number, in your name: transfers into it land in the wallet. In Nigeria the bank needs the BVN (passed
 * to the bank; BitoCard keeps only a fingerprint, so one BVN opens one account); where the wallet is funded only this way
 * the date of birth too, and in Ghana a Ghanaian phone.
 */
export default function AccountNumber() {
  const queries = useQueryClient();
  const wallet = useQuery({ queryKey: ['wallet', 'primary'], queryFn: () => api<Wallet>('/v1/store/wallet') });
  const [bvn, setBvn] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [phone, setPhone] = useState('');
  const needsBvn = wallet.data?.reserved_account_needs_bvn ?? false;
  const needsBirthDate = wallet.data?.reserved_account_needs_birth_date ?? false;
  const needsPhone = wallet.data?.reserved_account_needs_phone ?? false;
  const open = useMutation({
    mutationFn: () => {
      if (needsBvn && !/^\d{11}$/.test(bvn)) throw new Error('Enter your 11-digit BVN.');
      const problem = needsBirthDate ? birthDateProblem(birthDate) : null;
      if (problem) throw new Error(problem);
      if (needsPhone && phone.replace(/\D/g, '').length < 9) throw new Error('Enter your Ghanaian phone number.');
      return api('/v1/store/wallet/reserved-accounts', {
        body: { ...(needsBvn ? { bvn } : {}), ...(needsBirthDate ? { date_of_birth: birthDate.trim() } : {}), ...(needsPhone ? { phone: phone.trim() } : {}) },
      });
    },
    onSuccess: async () => {
      await queries.invalidateQueries({ queryKey: ['wallet'] });
      router.back();
    },
  });

  return (
    <Page>
      <T kind="title" accessibilityRole="header">
        Your account number
      </T>
      <T muted>
        {wallet.data?.static_account_only
          ? 'Money is added to your wallet only by bank transfer to an account number in your name. Get yours free, then transfer to it from any bank app.'
          : 'A bank account number of your own. Transfer to it from any bank app and the money lands in your wallet, usually within minutes.'}
      </T>
      {needsBvn ? (
        <Field label="BVN" value={bvn} onChangeText={value => setBvn(value.replace(/\D/g, '').slice(0, 11))} keyboardType="number-pad" maxLength={11} hint="The bank needs it to open the account in your name. BitoCard passes it on and never keeps it." />
      ) : null}
      {needsBirthDate ? <Field label="Date of birth" value={birthDate} onChangeText={setBirthDate} keyboardType="numbers-and-punctuation" placeholder="1990-04-21" maxLength={10} hint="YYYY-MM-DD. You must be 18 or older." /> : null}
      {needsPhone ? <Field label="Ghanaian phone number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="024 123 4567" hint="The bank opens the account with it." /> : null}
      {open.isError ? <Notice tone="bad">{open.error instanceof ApiError || open.error instanceof Error ? open.error.message : 'Something went wrong.'}</Notice> : null}
      <Button label="Get my account number" onPress={() => open.mutate()} busy={open.isPending} />
    </Page>
  );
}
