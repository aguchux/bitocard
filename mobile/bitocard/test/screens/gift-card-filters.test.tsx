// The Gift cards tab's filters, as bitocard.com has them: the filter button in the search field pulls up a sheet (the
// order, the kind of card, how it is redeemed, the rating and the card's country); Show results asks the API with
// them, and each filter on shows as a chip under the search that removes it.
import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';

import GiftCardsTab from '@/app/(tabs)/gift-cards';

import { answers, mockedApi, renderScreen } from './helpers';

jest.mock('@/lib/account', () => ({ useAccount: () => ({ customer: { id: 'c1', name: 'Ada Obi', country: 'NG', currency: 'NGN' } }) }));

const card = { id: 'p1', key: 'gift_cards:US:steam:usd', name: 'Steam US', brand: { slug: 'steam', name: 'Steam', logo_url: null, color: '#111111', initials: 'S' }, logo_url: null, from: 500, to: 10000, face_currency: 'USD', denomination_type: 'fixed' };
const facets = {
  object: 'gift_card_facets',
  categories: [
    { code: 'gaming', name: 'Gaming', products: 307 },
    { code: 'travel', name: 'Travel', products: 0 },
  ],
  redemption_channels: [{ code: 'online', name: 'Online', products: 640 }],
};
const countries = { data: [{ code: 'US', name: 'United States' }, { code: 'GB', name: 'United Kingdom' }] };

const productCalls = () => mockedApi.mock.calls.map(call => call[0] as string).filter(path => path.startsWith('/v1/store/products'));

beforeEach(() => {
  jest.clearAllMocks();
  answers({
    'GET /v1/store/products': { object: 'list', data: [card], has_more: false },
    'GET /v1/store/gift-card-facets': facets,
    'GET /v1/store/gift-card-countries': countries,
  });
});

test('the sheet chooses the kind, rating, country and order; the API is asked with them and chips remove them', async () => {
  await renderScreen(<GiftCardsTab />);
  expect(await screen.findByText('Steam US')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Filters' }));

  expect(await screen.findByRole('header', { name: 'Filter gift cards' })).toBeTruthy();
  // Kinds with nothing on sale are left out, as on bitocard.com.
  expect(screen.queryByRole('radio', { name: 'Travel' })).toBeNull();
  await fireEvent.press(await screen.findByRole('radio', { name: 'Gaming' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Online' }));
  await fireEvent.press(screen.getByRole('radio', { name: '4+ stars' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Newest' }));
  await fireEvent.changeText(screen.getByLabelText('Find a country'), 'united s');
  await fireEvent.press(screen.getByRole('radio', { name: 'United States' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Show results' }));

  await waitFor(() => expect(productCalls().at(-1)).toContain('country=us'));
  const path = productCalls().at(-1)!;
  expect(path).toContain('gift_category=gaming');
  expect(path).toContain('redeemable=online');
  expect(path).toContain('rating_min=4');
  expect(path).toContain('sort=new');
  expect(screen.getByRole('button', { name: 'Filters, 4 on' })).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: 'Remove filter Gaming' }));
  await waitFor(() => expect(productCalls().at(-1)).not.toContain('gift_category'));
  expect(productCalls().at(-1)).toContain('country=us');

  await fireEvent.press(screen.getByRole('button', { name: 'Clear all' }));
  await waitFor(() => expect(productCalls().at(-1)).toMatch(/sort=popular$/));
  expect(productCalls().at(-1)).not.toContain('country=');
});

test('closing the sheet applies nothing; Clear all in it starts again', async () => {
  await renderScreen(<GiftCardsTab />);
  await screen.findByText('Steam US');
  const before = productCalls().length;
  await fireEvent.press(screen.getByRole('button', { name: 'Filters' }));
  await fireEvent.press(await screen.findByRole('radio', { name: 'Gaming' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByText('Remove filter Gaming')).toBeNull();
  expect(productCalls()).toHaveLength(before);

  await fireEvent.press(screen.getByRole('button', { name: 'Filters' }));
  const sheet = await screen.findByRole('header', { name: 'Filter gift cards' });
  expect(within(sheet.parent!.parent!).queryByRole('radio', { name: 'Gaming', checked: true })).toBeNull();
});
