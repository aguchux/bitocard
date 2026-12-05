// Where BitoCard requires a confirmed mobile number, the tabs send the account to its numbers; confirming one opens it.
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';

import PhonesScreen from '@/app/phones';

import { answers, renderScreen } from './helpers';

const mockRefresh = jest.fn(async () => undefined);
jest.mock('@/lib/account', () => ({ useAccount: () => ({ customer: { id: 'c1', name: 'Ada Obi', country: 'NG', email_verified: true, phone_verification_required: true }, refresh: mockRefresh }) }));

beforeEach(() => jest.clearAllMocks());

test('says a number is needed, and opens the account once one is confirmed', async () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({ required: '1' });
  const confirmed = { object: 'list', data: [{ object: 'customer_phone', phone: '+2348031234567', default: true, verified_at: '2026-12-05T00:00:00Z' }], limit: 5, default: '+2348031234567', unconfirmed: null };
  answers({
    'GET /v1/store/account/phones': { object: 'list', data: [], limit: 5, default: null, unconfirmed: null },
    'POST /v1/store/account/phones': { object: 'notice', phone: '+2348031234567' },
    'POST /v1/store/account/phones/verify': confirmed,
  });
  await renderScreen(<PhonesScreen />);
  expect(await screen.findByText('Confirm a mobile number to use your account. We text you a code.')).toBeTruthy();
  await fireEvent.changeText(await screen.findByLabelText('Mobile number'), '0803 123 4567');
  await fireEvent.press(screen.getByRole('button', { name: 'Text me a code' }));
  await fireEvent.changeText(await screen.findByLabelText('Code'), '123456');
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm number' }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
  expect(mockRefresh).toHaveBeenCalled();
});
