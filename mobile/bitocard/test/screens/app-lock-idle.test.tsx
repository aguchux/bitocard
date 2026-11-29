// The app lock's idle rule: open BitoCard stays open until the chosen minutes (two by default) pass without a touch,
// then locks over the page, which is kept underneath. In a file of its own: after another render in the same file the
// first screen of this one never mounts under the setInterval spy.
import { act, screen } from '@testing-library/react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import { Text } from 'react-native';

import { AppLock } from '@/components/app-lock';
import { renderScreen } from './helpers';

const mockCustomer = { id: 'customer-1', email: 'ada@example.com', transaction_pin_set: true };
jest.mock('@/lib/account', () => ({ useAccount: () => ({ customer: mockCustomer, refresh: jest.fn() }) }));
const authenticate = LocalAuthentication.authenticateAsync as jest.Mock;

function Paying() {
  return <Text>Home screen</Text>;
}

test('two minutes without a touch locks it, keeping the screen underneath', async () => {
  const intervals = jest.spyOn(global, 'setInterval');
  await renderScreen(<AppLock><Paying /></AppLock>);
  expect(await screen.findByText('Home screen')).toBeTruthy();
  // The lock looks every 15 seconds; run its check by hand with the clock moved on.
  const check = intervals.mock.calls.find(call => call[1] === 15_000)?.[0] as () => void;
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now');
  try {
    authenticate.mockResolvedValue({ success: false });
    clock.mockReturnValue(now + 60_000);
    await act(async () => check());
    expect(screen.queryByRole('button', { name: 'Unlock' })).toBeNull();
    clock.mockReturnValue(now + 2 * 60_000 + 1_000);
    await act(async () => check());
    expect(await screen.findByRole('button', { name: 'Unlock' })).toBeTruthy();
    // The page is still there under the lock, so unlocking returns to it.
    expect(screen.getByText('Home screen', { includeHiddenElements: true })).toBeTruthy();
  } finally {
    clock.mockRestore();
    intervals.mockRestore();
  }
});
