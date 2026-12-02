// Inviting friends: Home's invite card shares the customer's link, Invite friends shows the link, code, what it earns
// and who joined, and sign-up takes the code a referral link brought (and shows the welcome bonus).
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { Linking, Share } from 'react-native';

import ReferralsScreen from '@/app/referrals';
import SignUp from '@/app/signup';
import { InviteButton, InviteCard } from '@/components/invite';
import { keepReferralCode } from '@/lib/referral-code';

import { answers, mockedApi, renderScreen } from './helpers';

const mockSignedIn = jest.fn(async () => ({}));
jest.mock('@/lib/account', () => ({ useAccount: () => ({ customer: null, signedIn: mockSignedIn }) }));

const referrals = {
  object: 'referrals',
  code: 'ADA7K2PQ',
  link: 'https://bitocard.com/r/ADA7K2PQ',
  share_text: 'Join me on BitoCard: https://bitocard.com/r/ADA7K2PQ',
  enabled: true,
  reward: { currency: 'USD', amount: 300, text: '$3.00 for each friend who joins and confirms their email' },
  stats: { visits: 5, visits_web: 3, visits_app: 2, joined: 2, rewarded: 1, earned: [{ currency: 'USD', amount: 300 }] },
  invited: [
    { name: 'Chidi O.', joined_at: '2026-11-27T10:00:00.000Z', channel: 'app', status: 'rewarded', reward: { currency: 'USD', amount: 300 } },
    { name: 'Bola A.', joined_at: '2026-11-26T10:00:00.000Z', channel: 'web', status: 'pending', reward: null },
  ],
};
const promotions = { object: 'promotions', welcome: { currency: 'USD', web: 100, app: 250 }, top_up: null, referral: { currency: 'USD', amount: 300 }, countries: [] };

beforeEach(() => {
  jest.clearAllMocks();
  (useLocalSearchParams as jest.Mock).mockReturnValue({});
});

test("Home's invite card shares the link through the phone's share sheet and opens Invite friends", async () => {
  answers({ 'GET /v1/store/promotions': promotions, 'GET /v1/store/account/referrals': referrals });
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
  await renderScreen(<InviteCard country="NG" />);
  expect(await screen.findByText('Invite friends, earn $3.00')).toBeTruthy();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Share your link' }).props.accessibilityState?.disabled).not.toBe(true));
  await fireEvent.press(screen.getByRole('button', { name: 'Share your link' }));
  expect(share).toHaveBeenCalledWith({ message: referrals.share_text, url: referrals.link });
  await fireEvent.press(screen.getByRole('button', { name: /Invite friends, earn/ }));
  expect(router.push).toHaveBeenCalledWith('/referrals');
});

test("the Invite button beside Home's greeting shares the link at once; held, it opens Invite friends", async () => {
  answers({ 'GET /v1/store/promotions': promotions, 'GET /v1/store/account/referrals': referrals });
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
  await renderScreen(<InviteButton country="NG" />);
  const button = await screen.findByRole('button', { name: 'Invite friends, earn $3.00' });
  await waitFor(() => expect(mockedApi).toHaveBeenCalledWith('/v1/store/account/referrals'));
  await waitFor(async () => {
    await fireEvent.press(button);
    expect(share).toHaveBeenCalledWith({ message: referrals.share_text, url: referrals.link });
  });
  await fireEvent(button, 'longPress');
  expect(router.push).toHaveBeenCalledWith('/referrals');
});

test('no Invite button while referral bonuses are not running in the market', async () => {
  answers({ 'GET /v1/store/promotions': { ...promotions, referral: null } });
  await renderScreen(<InviteButton country="NG" />);
  await waitFor(() => expect(mockedApi).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: /Invite friends/ })).toBeNull();
});

test('no invite card while referral bonuses are not running in the market', async () => {
  answers({ 'GET /v1/store/promotions': { ...promotions, referral: null } });
  await renderScreen(<InviteCard country="NG" />);
  await waitFor(() => expect(mockedApi).toHaveBeenCalled());
  expect(screen.queryByText(/Invite friends/)).toBeNull();
});

test('Invite friends: the link and code to copy and share, the stats and who joined', async () => {
  answers({ 'GET /v1/store/account/referrals': referrals });
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  await renderScreen(<ReferralsScreen />);
  expect(await screen.findByText(referrals.link)).toBeTruthy();
  expect(screen.getByText('ADA7K2PQ')).toBeTruthy();
  expect(screen.getByText('5 (web 3, app 2)')).toBeTruthy();
  expect(screen.getByText('Chidi O.')).toBeTruthy();
  expect(screen.getByText('Waiting for them to confirm their email')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: 'Copy link' }));
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith(referrals.link);
  expect(screen.getByText('Link copied.')).toBeTruthy();

  await fireEvent.press(screen.getByRole('link', { name: 'Share on WhatsApp' }));
  expect(open).toHaveBeenCalledWith(`https://wa.me/?text=${encodeURIComponent(referrals.share_text)}`);
});

test('sign-up shows the welcome bonus and sends the code a referral link left on the phone', async () => {
  await keepReferralCode('ADA7K2PQ');
  answers({
    'GET /v1/store/promotions': promotions,
    'GET /v1/countries': { data: [{ code: 'NG', name: 'Nigeria', currency: 'NGN' }] },
    'POST /v1/store/account/signup': { customer: {}, session: { token: 't' } },
  });
  await renderScreen(<SignUp />);
  expect(await screen.findByText('Get $2.50 in your wallet when you confirm your email.')).toBeTruthy();
  await waitFor(() => expect(screen.getByDisplayValue('ADA7K2PQ')).toBeTruthy());
  await fireEvent.changeText(screen.getByLabelText('Full name'), 'Ada Obi');
  await fireEvent.changeText(screen.getByLabelText('Email'), 'ada@example.com');
  await fireEvent.press(await screen.findByRole('radio', { name: 'Nigeria, NGN' }));
  await fireEvent.changeText(screen.getByLabelText('Password'), 'correct horse battery');
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/verify'));
  const call = mockedApi.mock.calls.find(([path]) => path === '/v1/store/account/signup');
  expect(call?.[1].body).toMatchObject({ referral_code: 'ADA7K2PQ', country: 'NG' });
});

test('sign-up from a gift’s page sends the gift, so its sender counts as who invited them', async () => {
  (useLocalSearchParams as jest.Mock).mockReturnValue({ gift: 'bcg_Xk3pQ9vL2mN7rT4wY8zA1b' });
  answers({
    'GET /v1/store/promotions': promotions,
    'GET /v1/countries': { data: [{ code: 'NG', name: 'Nigeria', currency: 'NGN' }] },
    'POST /v1/store/account/signup': { customer: {}, session: { token: 't' } },
  });
  await renderScreen(<SignUp />);
  await fireEvent.changeText(await screen.findByLabelText('Full name'), 'Ada Obi');
  await fireEvent.changeText(screen.getByLabelText('Email'), 'ada@example.com');
  await fireEvent.press(await screen.findByRole('radio', { name: 'Nigeria, NGN' }));
  await fireEvent.changeText(screen.getByLabelText('Password'), 'correct horse battery');
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/verify'));
  const call = mockedApi.mock.calls.find(([path]) => path === '/v1/store/account/signup');
  expect(call?.[1].body).toMatchObject({ gift_token: 'bcg_Xk3pQ9vL2mN7rT4wY8zA1b' });
});
