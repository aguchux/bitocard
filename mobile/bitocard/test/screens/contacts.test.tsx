// The contact picker's rows: each contact's initials (or a person when the name has no letters) on the left, its name
// and number, and On BitoCard on the right for numbers already on BitoCard.
import { screen } from '@testing-library/react-native';

import { ContactPicker, initialsOf } from '@/components/contact-picker';

import { answers, renderScreen } from './helpers';

jest.mock('expo-contacts', () => ({
  ContactField: { FULL_NAME: 'name', PHONES: 'phones' },
  requestPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  Contact: {
    getAllDetails: jest.fn(async () => [
      { fullName: '😃Dad', phones: [{ number: '0806 857 3376' }] },
      { fullName: 'Abel Okpogho', phones: [{ number: '+234 803 736 6815' }] },
    ]),
  },
}));
jest.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256: 'SHA-256' }, digestStringAsync: jest.fn(async (_algorithm: string, value: string) => `hash:${value}`) }));

test('initials from letters only', () => {
  expect(initialsOf('A.G Ebonyi Emeka')).toBe('AG');
  expect(initialsOf('😃Dad')).toBe('D');
  expect(initialsOf('😃')).toBe('');
});

test('each row has its initials, and On BitoCard for a member', async () => {
  answers({ 'POST /v1/store/contacts/match': { matches: ['hash:+2348037366815'] } });
  await renderScreen(<ContactPicker visible country="NG" onClose={() => {}} onPick={() => {}} />);
  expect(await screen.findByText('Abel Okpogho')).toBeTruthy();
  expect(screen.getByText('AO')).toBeTruthy();
  expect(screen.getByText('D')).toBeTruthy();
  expect(await screen.findByText('On BitoCard')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Abel Okpogho, 0803 736 6815, on BitoCard' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '😃Dad, 0806 857 3376' })).toBeTruthy();
});
