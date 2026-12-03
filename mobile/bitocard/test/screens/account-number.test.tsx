// Your account number, Nigeria through Paystack: the BVN, date of birth and an account linked to the BVN (chosen bank
// and number) go to BitoCard; while Paystack checks them the screen waits, and a refusal says why.
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';

import AccountNumber from '@/app/account-number';

import { answers, refused, renderScreen } from './helpers';

const wallet = {
  object: 'customer_wallet', mode: 'live', country: 'NG', currency: 'NGN', enabled: true, balance: 0, top_up_methods: [],
  reserved_accounts: [], reserved_accounts_available: true, reserved_account_needs_bvn: true, static_account_only: true,
  reserved_account_needs_birth_date: true, reserved_account_needs_bank_account: true, reserved_account_validation: null,
  wallets: [{ currency: 'NGN', primary: true, balance: 0, removable: false }],
};
const banks = { object: 'list', data: [{ code: '044', name: 'Access Bank' }, { code: '058', name: 'Guaranty Trust Bank' }] };

beforeEach(() => jest.clearAllMocks());

test('the bank and number of an account linked to the BVN go with the BVN and date of birth', async () => {
  const sent: unknown[] = [];
  answers({
    'GET /v1/store/wallet': wallet,
    'GET /v1/store/wallet/reserved-accounts/banks': banks,
    'POST /v1/store/wallet/reserved-accounts': (body: unknown) => (sent.push(body), { object: 'list', data: [] }),
  });
  await renderScreen(<AccountNumber />);
  await fireEvent.changeText(await screen.findByLabelText('BVN'), '22222222222');
  await fireEvent.changeText(screen.getByLabelText('Date of birth'), '1990-04-21');
  await fireEvent.changeText(screen.getByLabelText('Bank of an account linked to your BVN'), 'guaranty');
  await fireEvent.press(await screen.findByText('Guaranty Trust Bank'));
  expect(screen.queryByText('Access Bank')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('Account number'), '0123456789');
  await fireEvent.press(screen.getByRole('button', { name: 'Get my account number' }));
  await waitFor(() => expect(router.back).toHaveBeenCalled());
  expect(sent).toEqual([{ bvn: '22222222222', date_of_birth: '1990-04-21', bank_code: '058', account_number: '0123456789' }]);
});

test('while Paystack checks, the screen waits; a refusal says why above the form', async () => {
  let validation: unknown = null;
  answers({
    'GET /v1/store/wallet': () => ({ ...wallet, reserved_account_validation: validation }),
    'GET /v1/store/wallet/reserved-accounts/banks': banks,
    'POST /v1/store/wallet/reserved-accounts': () => ((validation = { status: 'checking' }), refused(409, 'reserved_account_validating', 'Paystack is checking the BVN and bank account.')),
  });
  const view = await renderScreen(<AccountNumber />);
  await fireEvent.changeText(await screen.findByLabelText('BVN'), '22222222222');
  await fireEvent.changeText(screen.getByLabelText('Date of birth'), '1990-04-21');
  await fireEvent.press(await screen.findByText('Access Bank'));
  await fireEvent.changeText(screen.getByLabelText('Account number'), '0123456789');
  await fireEvent.press(screen.getByRole('button', { name: 'Get my account number' }));
  expect(await screen.findByText(/Paystack is checking your BVN and bank account/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Get my account number' })).toBeNull();
  expect(router.back).not.toHaveBeenCalled();
  view.unmount();
  validation = { status: 'failed', reason: 'Account number or BVN is incorrect.' };
  await renderScreen(<AccountNumber />);
  expect(await screen.findByText(/Paystack could not validate your details: Account number or BVN is incorrect/)).toBeTruthy();
});
