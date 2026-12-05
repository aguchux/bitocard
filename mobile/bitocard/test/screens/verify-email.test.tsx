// "Check your email" is never a dead end: a mistyped address moves to the right one and the new code goes there.
import { fireEvent, screen } from '@testing-library/react-native';

import Verify from '@/app/verify';

import { answers, renderScreen } from './helpers';

const mockRefresh = jest.fn(async () => undefined);
jest.mock('@/lib/account', () => ({ useAccount: () => ({ customer: { id: 'c1', email: 'ada@exmaple.com', email_verified: false }, refresh: mockRefresh, signOut: jest.fn() }) }));

test('moves the account to another address and says where the code went', async () => {
  answers({ 'POST /v1/store/account/email': (body: unknown) => (expect(body).toEqual({ email: 'ada@example.com' }), { object: 'customer', email: 'ada@example.com', email_verified: false }) });
  await renderScreen(<Verify />);
  await fireEvent.press(screen.getByRole('button', { name: 'Wrong email, or no code?' }));
  await fireEvent.changeText(await screen.findByLabelText('Your email'), ' ada@example.com ');
  await fireEvent.press(screen.getByRole('button', { name: 'Use this email' }));
  expect(await screen.findByText('We sent a new code to ada@example.com.')).toBeTruthy();
  expect(mockRefresh).toHaveBeenCalled();
});
