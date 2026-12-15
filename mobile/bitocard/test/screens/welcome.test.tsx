// The first launch's welcome slides: shown once on this phone, stepped through with Next, skipped at any time, ending
// in Create an account and Sign in; afterwards the plain welcome screen.
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { AccessibilityInfo } from 'react-native';

import Welcome from '@/app/welcome';

import { renderScreen } from './helpers';

jest.mock('@/lib/account', () => ({ useAccount: () => ({ customer: null }) }));

const seenKey = 'bitocard.welcome_slides_seen';

beforeEach(async () => {
  jest.clearAllMocks();
  await SecureStore.deleteItemAsync(seenKey);
});

test('the first launch shows the slides, one at a time, with Next', async () => {
  await renderScreen(<Welcome />);
  expect(await screen.findByText('Airtime and data in seconds')).toBeTruthy();
  expect(screen.getByLabelText('Slide 1 of 3')).toBeTruthy();
  // Three slides, each with its animation; screen readers hear only the one in view.
  expect(screen.getAllByTestId('lottie', { includeHiddenElements: true })).toHaveLength(3);
  expect(screen.getAllByTestId('lottie')).toHaveLength(1);

  await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByLabelText('Slide 2 of 3')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByLabelText('Slide 3 of 3')).toBeTruthy();
  // The last slide ends with the account buttons, and no Skip.
  expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: 'Create an account' }));
  expect(router.push).toHaveBeenCalledWith('/signup');
  await waitFor(() => expect(SecureStore.setItemAsync).toHaveBeenCalledWith(seenKey, '1'));
});

test('Skip remembers the slides were seen and shows the welcome screen', async () => {
  await renderScreen(<Welcome />);
  await fireEvent.press(await screen.findByRole('button', { name: 'Skip' }));
  expect(screen.getByText('Airtime, data and gift cards. Buy and sell in seconds.')).toBeTruthy();
  expect(screen.queryByText('Airtime and data in seconds')).toBeNull();
  await waitFor(() => expect(SecureStore.setItemAsync).toHaveBeenCalledWith(seenKey, '1'));
});

test('once seen, the app opens on the welcome screen', async () => {
  await SecureStore.setItemAsync(seenKey, '1');
  await renderScreen(<Welcome />);
  expect(await screen.findByText('Airtime, data and gift cards. Buy and sell in seconds.')).toBeTruthy();
  expect(screen.queryByText('Airtime and data in seconds')).toBeNull();
  expect(screen.queryAllByTestId('lottie')).toHaveLength(0);
});

test('signing in from the last slide also remembers it', async () => {
  await renderScreen(<Welcome />);
  await fireEvent.press(await screen.findByRole('button', { name: 'Next' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
  await fireEvent.press(screen.getByRole('button', { name: 'I already have an account' }));
  expect(router.push).toHaveBeenCalledWith('/signin');
  await waitFor(() => expect(SecureStore.setItemAsync).toHaveBeenCalledWith(seenKey, '1'));
});

test('with Reduce motion on, the animations stand still', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  await renderScreen(<Welcome />);
  await screen.findByText('Airtime and data in seconds');
  await act(async () => {});
  for (const animation of screen.getAllByTestId('lottie', { includeHiddenElements: true })) {
    expect(animation).toHaveProp('autoPlay', false);
    expect(animation).toHaveProp('progress', 0.5);
  }
});
