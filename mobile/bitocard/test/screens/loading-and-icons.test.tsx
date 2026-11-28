// Calls to action carry the icon of what they do (Add funds, Move money, Bank deposit, wallets, account numbers…), and
// screens show placeholders shaped like their content while it loads, never the word "Loading…".
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react-native';

import { iconForLabel } from '@/components/button-icons';
import { SkeletonBalance, SkeletonDetail, SkeletonList, SkeletonTiles } from '@/components/skeleton';
import { Button } from '@/components/ui';

test('wallet and money actions have an icon; a label it does not know has none', () => {
  for (const label of ['Add funds', 'Move money', 'Bank deposit', 'Add or remove wallets', 'Remove a wallet', 'Get my account number', 'Copy account number', 'Pay ₦5,000', 'Sell airtime', 'Buy airtime', 'Try again', 'Continue', 'Show older', 'Sign in', 'Simulate paid']) {
    expect(iconForLabel(label)).not.toBeNull();
  }
  expect(iconForLabel('Ababa')).toBeNull();
});

test('a busy button keeps its words beside the spinner, and its name stays the label', async () => {
  await render(<Button label="Add funds" busy onPress={() => undefined} />);
  const button = screen.getByRole('button', { name: 'Add funds' });
  expect(button.props.accessibilityState.busy).toBe(true);
  expect(screen.getByText('Add funds')).toBeTruthy();
});

test('placeholders are announced once as loading, their shapes hidden', async () => {
  await render(
    <>
      <SkeletonBalance label="Loading your wallet" />
      <SkeletonList rows={3} label="Loading your orders" />
      <SkeletonTiles label="Loading gift cards" />
      <SkeletonDetail label="Loading this order" />
    </>,
  );
  for (const name of ['Loading your wallet', 'Loading your orders', 'Loading gift cards', 'Loading this order']) {
    expect(screen.getByRole('progressbar', { name })).toBeTruthy();
  }
});

test('no screen shows the word "Loading…" while its content loads', () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (path.endsWith('.tsx')) files.push(path);
    }
  };
  walk(join(__dirname, '..', '..', 'src'));
  const offenders = files.filter(path => /<T muted>Loading/.test(readFileSync(path, 'utf8')));
  expect(offenders).toEqual([]);
});
