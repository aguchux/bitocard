import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { SkeletonText } from '@/components/skeleton';
import { Button, Chip, Field, Notice, T, useTheme } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { birthDateProblem } from '@/lib/birth-date';
import type { Wallet } from '@/lib/types';

/**
 * The form that opens the customer's own account number, in their name: transfers into it land in the wallet. In
 * Nigeria the bank needs the BVN (passed to the bank; BitoCard keeps only a fingerprint, so one BVN opens one account);
 * where the wallet is funded this way the date of birth too, and in Ghana a Ghanaian phone. Used on its own screen and
 * inside Add funds, so the number shows as soon as it is ready without leaving the screen. `onOpened` runs once it is.
 */
export function AccountNumberForm({ wallet, onOpened }: { wallet: Wallet | undefined; onOpened?: () => void }) {
  const queries = useQueryClient();

  const [bvn, setBvn] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [phone, setPhone] = useState('');
  const theme = useTheme();
  const [bankWords, setBankWords] = useState('');
  const [bank, setBank] = useState<{ code: string; name: string } | null>(null);
  const [accountNumber, setAccountNumber] = useState('');
  const needsBank = wallet?.reserved_account_needs_bank_account ?? false;
  const validation = wallet?.reserved_account_validation ?? null;
  const banks = useQuery({
    queryKey: ['validation-banks'],
    queryFn: () => api<{ data: { code: string; name: string }[] }>('/v1/store/wallet/reserved-accounts/banks'),
    enabled: needsBank,
    staleTime: 3_600_000,
  });
  const bankMatches = useMemo(() => {
    const words = bankWords.trim().toLowerCase();
    return (banks.data?.data ?? []).filter(item => !words || item.name.toLowerCase().includes(words)).slice(0, 12);
  }, [banks.data, bankWords]);
  const needsBvn = wallet?.reserved_account_needs_bvn ?? false;
  const needsBirthDate = wallet?.reserved_account_needs_birth_date ?? false;
  const needsPhone = wallet?.reserved_account_needs_phone ?? false;
  const open = useMutation({
    mutationFn: () => {
      if (needsBvn && !/^\d{11}$/.test(bvn)) throw new Error('Enter your 11-digit BVN.');
      const problem = needsBirthDate ? birthDateProblem(birthDate) : null;
      if (problem) throw new Error(problem);
      if (needsPhone && phone.replace(/\D/g, '').length < 9) throw new Error('Enter your Ghanaian phone number.');
      if (needsBank && !bank) throw new Error('Choose the bank of an account linked to your BVN.');
      if (needsBank && !/^\d{10}$/.test(accountNumber)) throw new Error('Enter the 10-digit account number.');
      return api('/v1/store/wallet/reserved-accounts', {
        body: {
          ...(needsBvn ? { bvn } : {}),
          ...(needsBirthDate ? { date_of_birth: birthDate.trim() } : {}),
          ...(needsPhone ? { phone: phone.trim() } : {}),
          ...(needsBank && bank ? { bank_code: bank.code, account_number: accountNumber } : {}),
        },
      });
    },
    onSuccess: async () => {
      await queries.invalidateQueries({ queryKey: ['wallet'] });
      onOpened?.();
    },
    // Paystack checking the details is not a failure: the wallet now says so, and the screen waits.
    onError: async error => {
      if (error instanceof ApiError && error.code === 'reserved_account_validating') await queries.invalidateQueries({ queryKey: ['wallet'] });
    },
  });
  const failure = open.isError && !(open.error instanceof ApiError && open.error.code === 'reserved_account_validating') ? open.error : null;

  if (validation?.status === 'checking') {
    return (
      <View style={{ gap: 12 }}>
        <Notice>Paystack is checking your BVN and bank account. Your account number appears in your wallet once they pass, usually within a few minutes. We will also tell you.</Notice>
        <Button kind="secondary" label="Check again" onPress={() => void queries.invalidateQueries({ queryKey: ['wallet'] })} />
      </View>
    );
  }

  return (
    <View style={{ gap: 12 }}>
      {needsBvn ? (
        <Field label="BVN" value={bvn} onChangeText={value => setBvn(value.replace(/\D/g, '').slice(0, 11))} keyboardType="number-pad" maxLength={11} hint="The bank needs it to open the account in your name. BitoCard passes it on and never keeps it." />
      ) : null}
      {validation?.status === 'failed' ? <Notice tone="bad">{`Paystack could not validate your details: ${validation.reason} Check your BVN and bank account, then try again.`}</Notice> : null}
      {needsBank ? (
        <View style={{ gap: 8 }}>
          {bank ? (
            <>
              <T kind="label">Bank of an account linked to your BVN</T>
              <View style={local.row}>
                <Chip ring selected label={bank.name} onPress={() => setBank(null)} />
                <Pressable accessibilityRole="button" onPress={() => setBank(null)} hitSlop={8}>
                  <T kind="label" color={theme.pinkText}>
                    Change
                  </T>
                </Pressable>
              </View>
            </>
          ) : (
            <>
              <Field label="Bank of an account linked to your BVN" value={bankWords} onChangeText={setBankWords} placeholder="GTBank, Access, OPay…" autoCorrect={false} hint="Paystack checks your BVN with an account in your name. Nothing is taken from it." />
              {banks.isPending ? <SkeletonText lines={1} label="Loading banks" /> : null}
              {banks.isError ? <Notice tone="bad">The banks could not be loaded. Check your connection.</Notice> : null}
              <View style={local.wrap} accessibilityRole="radiogroup" accessibilityLabel="Bank">
                {bankMatches.map(item => (
                  <Chip key={item.code} selected={false} label={item.name} onPress={() => setBank(item)} />
                ))}
              </View>
            </>
          )}
          <Field label="Account number" value={accountNumber} onChangeText={value => setAccountNumber(value.replace(/\D/g, '').slice(0, 10))} keyboardType="number-pad" maxLength={10} hint="The 10-digit number of that account." />
        </View>
      ) : null}
      {needsBirthDate ? <Field label="Date of birth" value={birthDate} onChangeText={setBirthDate} keyboardType="numbers-and-punctuation" placeholder="1990-04-21" maxLength={10} hint="YYYY-MM-DD. You must be 18 or older." /> : null}
      {needsPhone ? <Field label="Ghanaian phone number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="024 123 4567" hint="The bank opens the account with it." /> : null}
      {failure ? <Notice tone="bad">{failure instanceof Error ? failure.message : 'Something went wrong.'}</Notice> : null}
      <Button label="Get my account number" onPress={() => open.mutate()} busy={open.isPending} />
    </View>
  );
}

const local = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
