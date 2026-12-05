// "Check your email" is never a dead end: Cancel signs out and goes back to sign in.
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';

import Verify from '@/app/verify';

import { renderScreen } from './helpers';

const mockSignOut = jest.fn(async () => undefined);
jest.mock('@/lib/account', () => ({ useAccount: () => ({ customer: { id: 'c1', email: 'ada@example.com', email_verified: false }, refresh: jest.fn(), signOut: mockSignOut }) }));

test('Cancel signs out and returns to sign in; there is no change-email form', async () => {
  await renderScreen(<Verify />);
  expect(screen.queryByRole('button', { name: 'Wrong email, or no code?' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(mockSignOut).toHaveBeenCalled());
  expect(router.replace).toHaveBeenCalledWith('/welcome');
});
