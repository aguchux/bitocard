// The app lock: a phone with a screen lock opens BitoCard with Face ID, the fingerprint or its passcode and never shows a
// PIN box; a phone without one asks for the PIN, to open the app and before money moves; back within the chosen
// minutes (two by default), it opens with no asking. A new session sets its PIN with an emailed code first.
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { useState } from 'react';
import { Pressable, Text } from 'react-native';

import { AppLock } from '@/components/app-lock';
import { api } from '@/lib/api';
import { confirmOnPhone } from '@/lib/biometrics';
import { activeTransactionPin, recoverPin } from '@/lib/transaction-pin';
import { renderScreen } from './helpers';

const mockRefresh = jest.fn(async () => undefined);
const mockCustomer = { id: 'customer-1', email: 'ada@example.com', transaction_pin_set: false };
jest.mock('@/lib/account', () => ({ useAccount: () => ({ customer: mockCustomer, refresh: mockRefresh }) }));

const mockedApi = api as jest.Mock;
const level = LocalAuthentication.getEnrolledLevelAsync as jest.Mock;
const authenticate = LocalAuthentication.authenticateAsync as jest.Mock;

beforeEach(async () => {
  jest.clearAllMocks();
  mockCustomer.transaction_pin_set = false;
  level.mockReset().mockResolvedValue(3);
  authenticate.mockReset().mockResolvedValue({ success: true });
  await SecureStore.deleteItemAsync('bitocard.last_seen');
  await SecureStore.setItemAsync('bitocard_transaction_pin_v1', '246802');
});

/** A screen behind the lock whose button confirms a payment, as Pay does. */
function Paying() {
  const [result, setResult] = useState('');
  return (
    <>
      <Text>Home screen</Text>
      <Pressable accessibilityRole="button" onPress={() => void confirmOnPhone('Pay ₦1,000.00').then(ok => setResult(ok ? 'confirmed' : 'refused'))}>
        <Text>Pay</Text>
      </Pressable>
      <Text>{result}</Text>
    </>
  );
}

test('the next signed-in session cannot enter the app until an emailed OTP creates its PIN', async () => {
  mockedApi.mockImplementation(async (path: string) => {
    if (path.endsWith('/code')) return { object: 'transaction_pin_code', sent: true, sent_to: 'a•••@example.com' };
    if (path.endsWith('/transaction-pin')) return { object: 'transaction_pin', set: true };
    throw new Error(`Unexpected API call ${path}`);
  });

  await renderScreen(<AppLock><></></AppLock>);
  expect(screen.getByRole('header', { name: 'Secure your BitoCard app' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Email me a code' }));
  expect(await screen.findByText(/Code sent to a•••@example.com/)).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Email code'), '123456');
  await fireEvent.changeText(screen.getByLabelText('New transaction PIN'), '246802');
  await fireEvent.changeText(screen.getByLabelText('New transaction PIN again'), '246802');
  await fireEvent.press(screen.getByRole('button', { name: 'Set PIN and continue' }));

  await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
  expect(mockedApi).toHaveBeenCalledWith('/v1/store/account/transaction-pin', { body: { code: '123456', pin: '246802' } });
});

test('a phone with a screen lock opens with the phone and never shows a PIN box', async () => {
  mockCustomer.transaction_pin_set = true;
  await renderScreen(<AppLock><Paying /></AppLock>);
  expect(await screen.findByText('Home screen')).toBeTruthy();
  expect(authenticate).toHaveBeenCalledWith(expect.objectContaining({ promptMessage: 'Unlock BitoCard' }));
  expect(screen.queryByLabelText('Transaction PIN')).toBeNull();

  // Paying asks the phone again, naming the amount, and sends the PIN kept behind its lock.
  await fireEvent.press(screen.getByRole('button', { name: 'Pay' }));
  expect(await screen.findByText('confirmed')).toBeTruthy();
  expect(authenticate).toHaveBeenLastCalledWith(expect.objectContaining({ promptMessage: 'Pay ₦1,000.00' }));
  expect(activeTransactionPin()).toBe('246802');
  expect(screen.queryByLabelText('Your transaction PIN')).toBeNull();
});

test('a refused Face ID leaves it locked with only Unlock to try again', async () => {
  mockCustomer.transaction_pin_set = true;
  authenticate.mockResolvedValueOnce({ success: false });
  await renderScreen(<AppLock><Paying /></AppLock>);
  expect(await screen.findByRole('button', { name: 'Unlock' })).toBeTruthy();
  expect(screen.queryByText('Home screen')).toBeNull();
  expect(screen.queryByLabelText('Transaction PIN')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Unlock' }));
  expect(await screen.findByText('Home screen')).toBeTruthy();
});

test('a phone without a screen lock asks for the PIN to open BitoCard and before paying', async () => {
  mockCustomer.transaction_pin_set = true;
  level.mockResolvedValue(0);
  mockedApi.mockResolvedValue({ object: 'transaction_pin', verified: true });
  await renderScreen(<AppLock><Paying /></AppLock>);
  expect(await screen.findByText(/no screen lock/)).toBeTruthy();
  expect(authenticate).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Transaction PIN'), '135790');
  await fireEvent.press(screen.getByRole('button', { name: 'Unlock with PIN' }));
  expect(await screen.findByText('Home screen')).toBeTruthy();
  expect(mockedApi).toHaveBeenCalledWith('/v1/store/account/transaction-pin/verify', { body: {}, transactionPin: '135790' });

  await fireEvent.press(screen.getByRole('button', { name: 'Pay' }));
  await fireEvent.changeText(await screen.findByLabelText('Your transaction PIN'), '135790');
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm with PIN' }));
  expect(await screen.findByText('confirmed')).toBeTruthy();
  expect(activeTransactionPin()).toBe('135790');
  expect(authenticate).not.toHaveBeenCalled();
});

test('Face ID cancelled pulls up the PIN sheet, whose phone-lock button still approves without a PIN', async () => {
  mockCustomer.transaction_pin_set = true;
  await SecureStore.setItemAsync('bitocard.last_seen', String(Date.now()));
  await renderScreen(<AppLock><Paying /></AppLock>);
  authenticate.mockResolvedValueOnce({ success: false });
  await fireEvent.press(await screen.findByRole('button', { name: 'Pay' }));
  expect(await screen.findByRole('header', { name: 'Pay ₦1,000.00' })).toBeTruthy();
  expect(screen.getByLabelText('Your transaction PIN')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Use Face ID or phone lock' }));
  expect(await screen.findByText('confirmed')).toBeTruthy();
  expect(activeTransactionPin()).toBe('246802');
  expect(mockedApi).not.toHaveBeenCalledWith('/v1/store/account/transaction-pin/verify', expect.anything());
});

test('a request refused for a missing PIN pulls up its setup in the sheet, then goes ahead', async () => {
  mockCustomer.transaction_pin_set = true;
  await SecureStore.setItemAsync('bitocard.last_seen', String(Date.now()));
  mockedApi.mockImplementation(async (path: string) => {
    if (path.endsWith('/code')) return { object: 'transaction_pin_code', sent: true, sent_to: 'a•••@example.com' };
    if (path.endsWith('/transaction-pin')) return { object: 'transaction_pin', set: true };
    throw new Error(`Unexpected API call ${path}`);
  });
  function Setting() {
    const [result, setResult] = useState('');
    return (
      <>
        <Pressable accessibilityRole="button" onPress={() => void recoverPin('transaction_pin_setup_required').then(ok => setResult(ok ? 'set' : 'not set'))}>
          <Text>Buy</Text>
        </Pressable>
        <Text>{result}</Text>
      </>
    );
  }
  await renderScreen(<AppLock><Setting /></AppLock>);
  await fireEvent.press(await screen.findByRole('button', { name: 'Buy' }));
  expect(await screen.findByRole('header', { name: 'Create your transaction PIN to continue' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Email me a code' }));
  await fireEvent.changeText(screen.getByLabelText('Email code'), '123456');
  await fireEvent.changeText(screen.getByLabelText('New transaction PIN'), '135790');
  await fireEvent.changeText(screen.getByLabelText('New transaction PIN again'), '135790');
  await fireEvent.press(screen.getByRole('button', { name: 'Set PIN and continue' }));
  expect(await screen.findByText('set')).toBeTruthy();
  expect(activeTransactionPin()).toBe('135790');
});

test('cancelling the PIN box refuses the payment', async () => {
  mockCustomer.transaction_pin_set = true;
  level.mockResolvedValue(0);
  await SecureStore.setItemAsync('bitocard.last_seen', String(Date.now()));
  await renderScreen(<AppLock><Paying /></AppLock>);
  await fireEvent.press(await screen.findByRole('button', { name: 'Pay' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Cancel' }));
  expect(await screen.findByText('refused')).toBeTruthy();
});

test('opened again within two minutes of leaving it, BitoCard opens with no asking; later it locks', async () => {
  mockCustomer.transaction_pin_set = true;
  await SecureStore.setItemAsync('bitocard.last_seen', String(Date.now() - 60_000));
  const first = await renderScreen(<AppLock><Paying /></AppLock>);
  expect(await screen.findByText('Home screen')).toBeTruthy();
  expect(authenticate).not.toHaveBeenCalled();
  first.unmount();

  authenticate.mockResolvedValueOnce({ success: false });
  await SecureStore.setItemAsync('bitocard.last_seen', String(Date.now() - 3 * 60_000));
  await renderScreen(<AppLock><Paying /></AppLock>);
  expect(await screen.findByRole('button', { name: 'Unlock' })).toBeTruthy();
  expect(screen.queryByText('Home screen')).toBeNull();
});
