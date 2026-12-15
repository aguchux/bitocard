// The customer's report: Home's orders card (spend, three tiles, the last 30 days) opens it; the report shows the
// period's figures, chart, outcomes, categories, wallets and orders, and Download PDF opens a signed link in the browser.
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';
import { router } from 'expo-router';

import ReportScreen from '@/app/report';
import { OrdersCard } from '@/components/orders-card';
import { bucketLabel, percent } from '@/lib/report';

import { answers, mockedApi, renderScreen } from './helpers';

const report = (period: string, extra: object = {}) => ({
  object: 'customer_report',
  period: { key: period, label: period === 'all' ? 'Since you joined' : 'Last 30 days', from: '2026-10-01T00:00:00.000Z', to: '2026-12-15T10:00:00.000Z', bucket: period === '30d' ? 'day' : 'month' },
  generated_at: '2026-12-15T10:00:00.000Z',
  mode: 'live',
  customer: { name: 'Ada Obi', email: 'ada@example.com', country: 'NG', currency: 'NGN', member_since: '2026-10-01T00:00:00.000Z' },
  store: 'BitoCard',
  currency: 'NGN',
  orders: { total: 45, successful: 40, in_progress: 0, refunded: 3, failed: 2 },
  success_rate_bps: 8889,
  spent: [{ currency: 'NGN', amount: 1250000 }],
  refunded: [{ currency: 'NGN', amount: 150000 }],
  average_order: { currency: 'NGN', amount: 31250 },
  first_order_at: '2026-10-02T00:00:00.000Z',
  last_order_at: '2026-12-14T00:00:00.000Z',
  wallet: { in: [{ currency: 'NGN', amount: 2000000 }], out: [{ currency: 'NGN', amount: 1250000 }], balances: [{ currency: 'NGN', amount: 750000 }], by_type: [{ label: 'Top-ups', direction: 'in', currency: 'NGN', amount: 2000000, count: 4 }, { label: 'Purchases', direction: 'out', currency: 'NGN', amount: 1250000, count: 40 }] },
  categories: [{ category: 'airtime', label: 'Airtime', count: 30, amount: 900000, currency: 'NGN' }, { category: 'data', label: 'Data', count: 10, amount: 350000, currency: 'NGN' }],
  top_products: [{ name: 'MTN airtime', category: 'airtime', brand: 'mtn', count: 30, amount: 900000, currency: 'NGN' }],
  series: [{ key: '2026-11', orders: 10, successful: 9, failed: 1, refunded: 0, spent: 300000 }, { key: '2026-12', orders: 35, successful: 31, failed: 1, refunded: 3, spent: 950000 }],
  order_list: { total: 45, data: [{ id: 'chk_1', product: 'MTN airtime', category: 'airtime', recipient: '+2349160937209', amount: 20000, currency: 'NGN', status: 'completed', outcome: 'successful', created_at: '2026-12-14T09:00:00.000Z' }] },
  wallet_list: { total: 44, data: [] },
  ...extra,
});

beforeEach(() => jest.clearAllMocks());

test('helpers', () => {
  expect([bucketLabel('2026-12-14', 'day'), bucketLabel('2026-12', 'month'), percent(8889), percent(null)]).toEqual(['14 Dec', 'Dec 2026', '89%', '—']);
});

test("Home's orders card: what was spent, three tiles and the last 30 days; it opens the report", async () => {
  answers({
    'GET /v1/store/account/summary': { orders_total: [{ amount: 1250000, currency: 'NGN' }], orders: { total: 45, in_progress: 0 }, delivered_this_month: 31 },
    'GET /v1/store/account/report': report('30d', { series: [{ key: '2026-12-14', orders: 2, successful: 2, failed: 0, refunded: 0, spent: 40000 }] }),
  });
  await renderScreen(<OrdersCard />);
  expect(await screen.findByText('₦12,500')).toBeTruthy();
  expect(screen.getByLabelText('Orders: 45')).toBeTruthy();
  expect(screen.getByLabelText('On the way: 0')).toBeTruthy();
  expect(screen.getByLabelText('This month: 31')).toBeTruthy();
  expect(await screen.findByTestId('spend-bars')).toBeTruthy();
  expect(mockedApi).toHaveBeenCalledWith('/v1/store/account/report?period=30d');
  fireEvent.press(screen.getByRole('button', { name: 'Your orders. Open your report' }));
  expect(router.push).toHaveBeenCalledWith('/report');
});

test('the report: figures, chart, outcomes, categories, wallets and orders; a period asks again; Download PDF opens a signed link', async () => {
  answers({
    'GET /v1/store/account/report': (_body: unknown, path: string) => report(new URL(`https://x${path}`).searchParams.get('period') ?? 'all'),
    'POST /v1/store/account/report/links': (body: unknown) => ({ object: 'report_link', path: `/v1/store/account/report/files/bcrp_${(body as { period: string }).period}.x`, expires_at: '2026-12-15T10:05:00.000Z' }),
  });
  await renderScreen(<ReportScreen />);

  expect(await screen.findByLabelText('Spent: ₦12,500, Delivered orders')).toBeTruthy();
  expect(screen.getByLabelText('Delivered: 40, Success rate 89%')).toBeTruthy();
  expect(screen.getByLabelText('Failed: 2, Payments not completed')).toBeTruthy();
  expect(screen.getByRole('image', { name: /Spent per month, Nov 2026 to Dec 2026\. Highest ₦9,500\./ })).toBeTruthy();
  expect(screen.getByLabelText('Refunded: 3')).toBeTruthy();
  expect(screen.getByText('Airtime')).toBeTruthy();
  expect(screen.getByLabelText('Top-ups, in, ₦20,000.00')).toBeTruthy();
  expect(screen.getByText('The newest 1; the PDF has every one.')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: /MTN airtime, ₦200\.00, / }));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/order/[id]', params: { id: 'chk_1' } });

  fireEvent.press(screen.getByRole('tab', { name: '30 days' }));
  await waitFor(() => expect(mockedApi).toHaveBeenCalledWith('/v1/store/account/report?period=30d'));

  fireEvent.press(screen.getByRole('button', { name: 'Download PDF' }));
  await waitFor(() => expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://api.bitocard.com/v1/store/account/report/files/bcrp_30d.x'));
  expect(mockedApi).toHaveBeenCalledWith('/v1/store/account/report/links', { body: { period: '30d' } });
});
