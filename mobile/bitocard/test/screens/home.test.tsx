// Home: every wallet and balance on a slider (the next card peeking), and a tile for every product BitoCard sells,
// on sale in the market or not; Search lists every category before anything is typed.
import { fireEvent, screen, within } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Dimensions, StyleSheet } from 'react-native';

import Home from '@/app/(tabs)/index';
import SearchScreen from '@/app/search';

import { answers, renderScreen } from './helpers';

jest.mock('@/lib/account', () => ({ useAccount: () => ({ customer: { name: 'Ada Obi', country: 'NG', currency: 'NGN' } }) }));

const wallet = {
  object: 'customer_wallet',
  currency: 'NGN',
  balance: 1250000,
  wallets: [
    { currency: 'USD', primary: false, balance: 4200, removable: false },
    { currency: 'NGN', primary: true, balance: 1250000, removable: false },
    { currency: 'GHS', primary: false, balance: 0, removable: true },
  ],
};
const spins = { object: 'spin_rewards', enabled: false, allowance: null, rewards: { amount: 35000, currency: 'NGN', balances: [{ currency: 'NGN', amount: 35000 }], usd: '0.23', exchange_currencies: ['NGN', 'USD'] } };

beforeEach(() => {
  jest.clearAllMocks();
  (useLocalSearchParams as jest.Mock).mockReturnValue({});
  answers({
    'GET /v1/store/wallet': wallet,
    'GET /v1/store/spins': spins,
    'GET /v1/store/account/summary': { orders: { total: 2, in_progress: 0 }, delivered_this_month: 1 },
    'GET /v1/store/account/notifications/unread-count': { unread_count: 0 },
    'GET /v1/store/promotions': { referral: null },
  });
});

test('every wallet, home currency first, then spin rewards, slid one card at a time with the next peeking', async () => {
  await renderScreen(<Home />);
  expect(await screen.findByLabelText('NGN wallet balance ₦12,500.00')).toBeTruthy();
  const row = screen.getByTestId('wallet-cards');
  const titles = within(row).getAllByText(/^[A-Z]{3} wallet$|^Spin rewards$/).map(node => node.props.children);
  expect(titles).toEqual(['NGN wallet', 'USD wallet', 'GHS wallet', 'Spin rewards']);
  expect(screen.getByLabelText('Card 1 of 4')).toBeTruthy();
  // 20 points each side, 36 of the next card showing; it snaps a card and its gap at a time.
  const width = Dimensions.get('window').width;
  expect(row.props.snapToInterval).toBe(width - 40 - 36 + 12);
  const card = screen.getByTestId('wallet-card-USD');
  expect(StyleSheet.flatten(card.props.style).width).toBe(width - 40 - 36);

  await fireEvent.press(screen.getByRole('button', { name: 'Add funds, USD wallet' }));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/add-funds', params: { currency: 'USD' } });
  await fireEvent.press(screen.getByRole('button', { name: 'Move to my wallet, Spin rewards' }));
  expect(router.push).toHaveBeenCalledWith('/spin');
});

test('bills, pay-TV, software, VPN and RDP have their tiles even with nothing on sale yet', async () => {
  await renderScreen(<Home />);
  for (const [label, category] of [['Pay bills', 'bills'], ['Pay TV', 'pay_tv'], ['Software', 'software'], ['VPN', 'vpn'], ['RDP', 'rdp']] as const) {
    await fireEvent.press(await screen.findByRole('button', { name: label }));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/browse', params: { category } });
  }
  await fireEvent.press(screen.getByRole('button', { name: 'All products' }));
  expect(router.push).toHaveBeenLastCalledWith('/search');
});

test('Search lists every category to browse before anything is typed', async () => {
  await renderScreen(<SearchScreen />);
  await fireEvent.press(screen.getByRole('button', { name: 'RDP' }));
  expect(router.push).toHaveBeenLastCalledWith({ pathname: '/browse', params: { category: 'rdp' } });
  await fireEvent.press(screen.getByRole('button', { name: 'Gift cards' }));
  expect(router.push).toHaveBeenLastCalledWith({ pathname: '/gift-cards', params: { mode: 'buy' } });
});
