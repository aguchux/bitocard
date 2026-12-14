// Gifts in the app: a gift's link claimed without an account (airtime to a number, then followed while it is sent), a
// private gift asking to sign in first and coming back, sending a gift (the price set aside first, the terms ticked,
// then confirmed on the phone), and the sender's gift page (share, copy, cancel).
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { Alert } from 'react-native';

import { uploadAsync } from 'expo-file-system/legacy';

import ClaimGift from '@/app/g/[token]';
import GiftScreen from '@/app/gifts/[id]';
import SendGift from '@/app/gifts/new';

import { answers, mockedApi, renderScreen } from './helpers';

const account = { customer: null as null | Record<string, unknown> };
jest.mock('@/lib/account', () => ({ useAccount: () => account }));

const token = 'bcg_Xk3pQ9vL2mN7rT4wY8zA1b';
const view = {
  object: 'gift_claim_view',
  kind: 'airtime',
  visibility: 'public',
  status: 'open',
  country: 'NG',
  network: 'mtn',
  product: null,
  face_value: 200000,
  face_currency: 'NGN',
  sender_name: 'Chidi O.',
  message: 'Happy birthday!',
  store: { name: 'BitoCard', subdomain: 'bitocard', logo_url: null, color: '#070f4c' },
  expires_at: '2026-12-31T09:00:00.000Z',
  claimed_at: null,
  claimed_by_you: false,
  phone: null,
  email: null,
  needs_funds: false,
  failure_reason: null,
  giveaway: null,
};
const gift = {
  object: 'gift',
  id: 'g1',
  number: 'G-000123',
  mode: 'live',
  kind: 'airtime',
  visibility: 'public',
  status: 'open',
  country: 'NG',
  network: 'mtn',
  product_id: 'p1',
  product_name: null,
  face_value: 200000,
  face_currency: 'NGN',
  locked: 196000,
  currency: 'NGN',
  needs: null,
  message: null,
  sender_name: 'Ada O.',
  recipient_email: null,
  url: `https://bitocard.com/g/${token}`,
  expires_at: '2026-12-31T09:00:00.000Z',
  claimed_at: null,
  claimed_by: null,
  claim_failures: 0,
  failure_reason: null,
  created_at: '2026-12-01T09:00:00.000Z',
};
const mtn = { object: 'store_product', id: 'p1', key: 'airtime:NG:mtn:topup', name: 'MTN airtime', category: 'airtime', country: 'NG', face_currency: 'NGN', denomination_type: 'range', from: 5000, to: 5000000, logo_url: null, brand: { slug: 'mtn', name: 'MTN', logo_url: null, color: null, initials: 'MT' } };

beforeEach(() => {
  jest.clearAllMocks();
  account.customer = null;
});

/** Answers the claim's confirmation with Yes, claim it, keeping what it asked. */
const confirmClaims = () => {
  const asked: string[] = [];
  jest.spyOn(Alert, 'alert').mockImplementation((title, _message, buttons) => {
    asked.push(String(title));
    buttons?.find(button => button.text === 'Yes, claim it')?.onPress?.();
  });
  return asked;
};

test('a public gift is claimed to a number without an account, then followed until it is sent', async () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({ token });
  let claimed = false;
  answers({
    [`GET /v1/store/gifts/claim/${token}`]: () => (claimed ? { ...view, status: 'claimed', claimed_by_you: true, phone: '+2348031234567' } : view),
    [`POST /v1/store/gifts/claim/${token}`]: (body: unknown) => {
      expect(body).toEqual({ phone: '0803 123 4567' });
      claimed = true;
      return { ...view, status: 'claiming', phone: '+2348031234567' };
    },
  });
  const asked = confirmClaims();
  await renderScreen(<ClaimGift />);
  expect(await screen.findByText('A gift from Chidi O.')).toBeTruthy();
  expect(screen.getByText('Happy birthday!')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Your mobile number (NG)'), '0803 123 4567');
  await fireEvent.press(screen.getByRole('button', { name: 'Claim' }));
  expect(asked).toEqual(['Send the airtime to 0803 123 4567?']);
  expect(await screen.findByText('Your gift is on its way. This page updates by itself.')).toBeTruthy();
  // Checked again 3 seconds on: delivered, and the checks stop.
  expect(await screen.findByText('Done: it was sent to your number.', {}, { timeout: 6000 })).toBeTruthy();
});

test('a private gift asks a signed-out visitor to sign in, and comes back to the gift', async () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({ token });
  answers({ [`GET /v1/store/gifts/claim/${token}`]: { ...view, visibility: 'private' } });
  await renderScreen(<ClaimGift />);
  await fireEvent.press(await screen.findByRole('button', { name: 'Sign in to claim' }));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/signin', params: { next: `/g/${token}` } });
  expect(screen.queryByRole('button', { name: 'Claim' })).toBeNull();
  // Signing up from here counts its sender as who invited them.
  await fireEvent.press(screen.getByRole('button', { name: 'Create an account' }));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/signup', params: { gift: token } });
});

test('a giveaway: places left, then this claim delivered while the giveaway stays open', async () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({ token });
  const giveaway = { ...view, giveaway: { claims: 100, left: 12, delivered: 88, per_claim: 200000 } };
  answers({
    [`GET /v1/store/gifts/claim/${token}`]: giveaway,
    [`POST /v1/store/gifts/claim/${token}`]: { ...giveaway, giveaway: { ...giveaway.giveaway, left: 11, delivered: 89 }, your_claim: 'delivered', phone: '+2348031234567' },
  });
  confirmClaims();
  await renderScreen(<ClaimGift />);
  expect(await screen.findByText('A giveaway from Chidi O.')).toBeTruthy();
  expect(screen.getByText('12 of 100 (one each)')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Your mobile number (NG)'), '0803 123 4567');
  await fireEvent.press(screen.getByRole('button', { name: 'Claim' }));
  expect(await screen.findByText('Done: it was sent to your number.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Claim' })).toBeNull();
});

test('a gift card giveaway: the claimer texts a code to their number, then claims with the email, number and code', async () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({ token });
  const card = { ...view, kind: 'gift_card', network: null, country: 'US', product: { name: 'Amazon US', brand: 'amazon-us' }, giveaway: { claims: 3, left: 3, delivered: 0, per_claim: 100 }, confirm_number: true, number_country: 'NG' };
  answers({
    [`GET /v1/store/gifts/claim/${token}`]: card,
    [`POST /v1/store/gifts/claim/${token}/code`]: (body: unknown) => {
      expect(body).toEqual({ phone: '0803 123 4567' });
      return { object: 'gift_claim_code', phone: '+2348031234567', expires_at: '2026-12-14T10:10:00Z' };
    },
    [`POST /v1/store/gifts/claim/${token}`]: (body: unknown) => {
      expect(body).toEqual({ email: 'ada@example.com', phone: '0803 123 4567', code: '123456' });
      return { ...card, giveaway: { ...card.giveaway, left: 2, delivered: 1 }, your_claim: 'delivered', email: 'ada@example.com' };
    },
  });
  confirmClaims();
  await renderScreen(<ClaimGift />);
  await fireEvent.changeText(await screen.findByLabelText('Email the code to'), 'ada@example.com');
  expect(screen.getByText('One claim per mobile number. We text a code to yours to check it is yours.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Claim' })).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('Your mobile number (NG)'), '0803 123 4567');
  await fireEvent.press(screen.getByRole('button', { name: 'Text me a code' }));
  await fireEvent.changeText(await screen.findByLabelText('The code we texted you'), '123456');
  await fireEvent.press(screen.getByRole('button', { name: 'Claim' }));
  expect(await screen.findByText('Done: the code is in your email.')).toBeTruthy();
});

test('Change it sends nothing: the number can be fixed first', async () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({ token });
  answers({ [`GET /v1/store/gifts/claim/${token}`]: view });
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await renderScreen(<ClaimGift />);
  await fireEvent.changeText(await screen.findByLabelText('Your mobile number (NG)'), '0803 123 4567');
  await fireEvent.press(screen.getByRole('button', { name: 'Claim' }));
  expect(Alert.alert).toHaveBeenCalled();
  expect(mockedApi.mock.calls.some(([path, options]) => path === `/v1/store/gifts/claim/${token}` && options?.body)).toBe(false);
});

test('a bitocard.com gift is a Bitocard Gift; its sender’s banner fills the card', async () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({ token });
  answers({ [`GET /v1/store/gifts/claim/${token}`]: { ...view, background_url: 'https://media.bitocard.test/b.jpg' } });
  await renderScreen(<ClaimGift />);
  expect(await screen.findByText('Bitocard Gift')).toBeTruthy();
});

test('a link that is not a gift’s never reaches the API', async () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({ token: 'nonsense' });
  answers({});
  await renderScreen(<ClaimGift />);
  expect(screen.getByText('This gift link is not complete. Ask whoever sent it for the whole link.')).toBeTruthy();
  expect(mockedApi).not.toHaveBeenCalled();
});

test('sending a gift: the price set aside first, the terms ticked, then confirmed on the phone and sent once', async () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({});
  account.customer = { id: 'c1', name: 'Ada Obi', country: 'NG', currency: 'NGN', email_verified: true };
  const sent: unknown[] = [];
  answers({
    'GET /v1/store/gifts/options': { object: 'gift_options', available: true, kinds: ['airtime', 'data', 'gift_card'], visibilities: ['public', 'private'], terms_version: '2026-12-01', default_expiry_days: 30, max_expiry_days: 90 },
    'GET /v1/store/products': { object: 'list', data: [mtn], has_more: false },
    'POST /v1/store/gifts': (body: unknown) => {
      sent.push(body);
      return (body as { preview?: boolean }).preview
        ? { object: 'gift_preview', amount: 196000, currency: 'NGN', face_value: 200000, face_currency: 'NGN', expires_at: '2026-12-31T09:00:00.000Z', terms_version: '2026-12-01' }
        : gift;
    },
  });
  await renderScreen(<SendGift />);
  await fireEvent.press(await screen.findByRole('radio', { name: 'MTN' }));
  await fireEvent.press(screen.getByRole('radio', { name: '₦2,000' }));
  await fireEvent.press(screen.getByRole('button', { name: 'See the price' }));
  expect(await screen.findByText('₦1,960.00')).toBeTruthy();
  const send = screen.getByRole('button', { name: 'Send gift for ₦1,960.00' });
  expect(send.props.accessibilityState?.disabled).toBe(true);
  await fireEvent.press(screen.getByRole('checkbox'));
  await fireEvent.press(screen.getByRole('button', { name: 'Send gift for ₦1,960.00' }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith({ pathname: '/gifts/[id]', params: { id: 'g1' } }));
  expect(sent).toEqual([
    { kind: 'airtime', visibility: 'public', product_id: 'p1', amount: 200000, preview: true },
    { kind: 'airtime', visibility: 'public', product_id: 'p1', amount: 200000, expected_amount: 196000, terms_version: '2026-12-01' },
  ]);
  const last = mockedApi.mock.calls.at(-1)!;
  expect(last[1]).toMatchObject({ idempotencyKey: 'key', transaction: true });
});

test('From (a name or a brand, spaces tidied) and who can claim it, on one row, are sent with the gift', async () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({});
  account.customer = { id: 'c1', name: 'Ada Obi', country: 'NG', currency: 'NGN', email_verified: true };
  const sent: unknown[] = [];
  answers({
    'GET /v1/store/gifts/options': { object: 'gift_options', available: true, kinds: ['airtime', 'data', 'gift_card'], visibilities: ['public', 'private'], terms_version: '2026-12-01', default_expiry_days: 30, max_expiry_days: 90 },
    'GET /v1/store/products': { object: 'list', data: [mtn], has_more: false },
    'POST /v1/store/gifts': (body: unknown) => (sent.push(body), { object: 'gift_preview', amount: 196000, currency: 'NGN', face_value: 200000, face_currency: 'NGN', expires_at: '2026-12-31T09:00:00.000Z', terms_version: '2026-12-01' }),
  });
  await renderScreen(<SendGift />);
  await fireEvent.press(await screen.findByRole('radio', { name: 'MTN' }));
  await fireEvent.press(screen.getByRole('radio', { name: '₦2,000' }));
  await fireEvent.press(screen.getByRole('tab', { name: 'Signed-in only' }));
  await fireEvent.changeText(screen.getByLabelText('From (optional)'), '  Ada   Foods  ');
  await fireEvent.press(screen.getByRole('button', { name: 'See the price' }));
  await waitFor(() => expect(sent).toEqual([{ kind: 'airtime', visibility: 'private', from_name: 'Ada Foods', product_id: 'p1', amount: 200000, preview: true }]));
});

test('a banner is chosen, cut to the card and uploaded, then sent with the gift by its id', async () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({});
  account.customer = { id: 'c1', name: 'Ada Obi', country: 'NG', currency: 'NGN', email_verified: true };
  const sent: unknown[] = [];
  const signed: unknown[] = [];
  answers({
    'POST /v1/store/gifts/backgrounds/uploads': (body: unknown) => {
      signed.push(body);
      return { object: 'gift_background_upload', id: 'u1', upload: { method: 'PUT', url: 'https://spaces.test/staging?X-Amz-Signature=abc', headers: { 'Content-Type': 'image/jpeg', 'x-amz-acl': 'private' } } };
    },
    'POST /v1/store/gifts/backgrounds/uploads/u1/complete': { object: 'gift_background', id: 'b1', url: 'https://media.bitocard.test/b1.jpg', width: 1200, height: 630 },
    'GET /v1/store/gifts/options': { object: 'gift_options', available: true, kinds: ['airtime'], visibilities: ['public', 'private'], terms_version: '2026-12-01', default_expiry_days: 30, max_expiry_days: 90 },
    'GET /v1/store/products': { object: 'list', data: [mtn], has_more: false },
    'POST /v1/store/gifts': (body: unknown) => {
      sent.push(body);
      return { object: 'gift_preview', amount: 196000, currency: 'NGN', face_value: 200000, face_currency: 'NGN', expires_at: '2026-12-31T09:00:00.000Z', terms_version: '2026-12-01' };
    },
  });
  await renderScreen(<SendGift />);
  await fireEvent.press(await screen.findByRole('button', { name: 'Add a picture behind the gift card' }));
  expect(await screen.findByLabelText('Your banner')).toBeTruthy();
  // Signed upload: the size asked for, then the phone's own uploader PUTs the prepared file to the signed link.
  expect(signed).toEqual([{ content_type: 'image/jpeg', size: 123456 }]);
  expect((uploadAsync as jest.Mock).mock.calls[0]).toEqual(['https://spaces.test/staging?X-Amz-Signature=abc', 'file:///prepared.jpg', { httpMethod: 'PUT', headers: { 'Content-Type': 'image/jpeg', 'x-amz-acl': 'private' }, uploadType: 0 }]);
  await fireEvent.press(screen.getByRole('radio', { name: 'MTN' }));
  await fireEvent.press(screen.getByRole('radio', { name: '₦2,000' }));
  await fireEvent.press(screen.getByRole('button', { name: 'See the price' }));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).toMatchObject({ background_id: 'b1', preview: true });
});

test('opened from a data plan’s Send as a gift, its network and plan are already chosen', async () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({ kind: 'data', product: 'd2' });
  account.customer = { id: 'c1', name: 'Ada Obi', country: 'NG', currency: 'NGN', email_verified: true };
  const plan = (id: string, name: string, from: number) => ({ ...mtn, id, key: `data:NG:mtn:${id}`, name, category: 'data', denomination_type: 'fixed', from, to: from });
  answers({
    'GET /v1/store/gifts/options': { object: 'gift_options', available: true, kinds: ['airtime', 'data', 'gift_card'], visibilities: ['public', 'private'], terms_version: '2026-12-01', default_expiry_days: 30, max_expiry_days: 90 },
    'GET /v1/store/products': { object: 'list', data: [plan('d1', '1GB, 1 day', 35000), plan('d2', '2GB, 30 days', 150000)], has_more: false },
  });
  await renderScreen(<SendGift />);
  const chosen = await screen.findByRole('radio', { name: '2GB, 30 days · ₦1,500' });
  expect(chosen.props.accessibilityState?.selected ?? chosen.props.accessibilityState?.checked).toBe(true);
  expect(screen.getByRole('radio', { name: 'MTN' }).props.accessibilityState?.selected ?? screen.getByRole('radio', { name: 'MTN' }).props.accessibilityState?.checked).toBe(true);
});

test('the sender’s gift: copy its link, and cancel it after saying so', async () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({ id: 'g1' });
  answers({ 'GET /v1/store/gifts/g1': gift, 'POST /v1/store/gifts/g1/cancel': { ...gift, status: 'cancelled' } });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => buttons?.find(button => button.style === 'destructive')?.onPress?.());
  await renderScreen(<GiftScreen />);
  expect(await screen.findByText('₦2,000 MTN airtime')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Copy link' }));
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith(gift.url);
  await fireEvent.press(screen.getByRole('button', { name: 'Cancel gift' }));
  expect(alert).toHaveBeenCalled();
  expect(await screen.findByText('Cancelled')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Share the gift' })).toBeNull();
});
