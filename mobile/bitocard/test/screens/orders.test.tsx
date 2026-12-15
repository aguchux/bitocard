// The Orders tab: each order with its product's logo beside it, and more orders loading as the list ends.
import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import OrdersTab from '@/app/(tabs)/orders';

import { answers, mockedApi, renderScreen } from './helpers';

const order = (n: number, product: object) => ({
  object: 'checkout',
  id: `chk_${n}`,
  mode: 'live',
  status: 'completed',
  product: { id: `p${n}`, key: 'airtime:NG:mtn:topup', name: 'MTN airtime', category: 'airtime', brand: 'mtn', ...product },
  face_value: 20000,
  face_currency: 'NGN',
  quantity: 1,
  amount: 20000,
  currency: 'NGN',
  charged: null,
  method: { id: 'wallet', label: 'Wallet' },
  checkout_url: null,
  recipient: { phone: '+2349160937209' },
  order: null,
  failure_reason: null,
  refunded_at: null,
  created_at: '2026-12-14T10:00:00Z',
});

const firstPage = Array.from({ length: 3 }, (_, i) => order(i + 1, { logo_url: 'https://bitocard.com/brand-icons/mtn.svg', brand_name: 'MTN', color: '#FFCC00', initials: 'MT' }));

test('every order shows its logo; scrolling to the end loads the next page after the last order', async () => {
  answers({
    'GET /v1/store/checkouts': (_body: unknown, path: string) =>
      path.includes('starting_after=chk_3')
        ? { object: 'list', data: [order(21, { key: 'gift_cards:US:amazon:usd', name: 'Amazon US', category: 'gift_cards', brand: 'amazon', logo_url: null, brand_name: 'Amazon', color: '#232F3E', initials: 'AM' })], has_more: false }
        : { object: 'list', data: firstPage, has_more: true },
  });
  await renderScreen(<OrdersTab />);

  expect(await screen.findAllByText('MTN airtime')).toHaveLength(3);
  expect(screen.getAllByTestId('brand-logo', { includeHiddenElements: true })).toHaveLength(3);

  fireEvent(screen.getByTestId('orders-list'), 'onEndReached');
  expect(await screen.findByText('Amazon US')).toBeTruthy();
  // No logo: its initials on the brand's colour.
  expect(screen.getByText('AM', { includeHiddenElements: true })).toBeTruthy();
  expect(mockedApi).toHaveBeenCalledWith(expect.stringContaining('starting_after=chk_3'));
  expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
});

test('airtime from an older API without a logo still shows the network icon; Load more tries again after a failed page', async () => {
  let failed = false;
  answers({
    'GET /v1/store/checkouts': (_body: unknown, path: string) => {
      if (!path.includes('starting_after')) return { object: 'list', data: [order(1, {})], has_more: true };
      if (!failed) {
        failed = true;
        throw new Error('offline');
      }
      return { object: 'list', data: [order(2, { name: 'MTN 1GB data, 30 days' })], has_more: false };
    },
  });
  await renderScreen(<OrdersTab />);

  expect(await screen.findByText('MTN airtime')).toBeTruthy();
  expect(screen.getByTestId('brand-logo', { includeHiddenElements: true }).props.source).toEqual([{ uri: expect.stringMatching(/\/brand-icons\/mtn\.svg$/) }]);

  fireEvent(screen.getByTestId('orders-list'), 'onEndReached');
  expect(await screen.findByText('More orders could not be read.')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Load more' }));
  await waitFor(() => expect(screen.getByText('MTN 1GB data, 30 days')).toBeTruthy());
});
