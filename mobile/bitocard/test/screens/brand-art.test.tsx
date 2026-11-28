// Gift card logos are SVG files and their art WebP: both are drawn with expo-image (React Native's own Image draws no
// SVG, which left every gift card tile blank), falling back to the brand's initials when a file cannot be loaded.
// A field being typed in shows a focus border.
import { fireEvent, render, screen } from '@testing-library/react-native';

import { BrandTile, CardArt } from '@/components/brand-tile';
import { Field } from '@/components/ui';

// expo-image's own view, as a plain host view keeping its props (source, onError).
jest.mock('expo-image', () => ({ Image: (props: object) => require('react').createElement(require('react-native').View, props) }));

const brand = { slug: 'amazon', name: 'Amazon', logo_url: 'https://bitocard.com/brand-icons/amazon.svg', image_url: 'https://bitocard.com/brand-cards/amazon.webp', color: '#111111', initials: 'AM' };

test('the brand’s SVG logo is drawn with expo-image, and its initials when it fails to load', async () => {
  await render(<BrandTile brand={brand} />);
  const logo = screen.getByTestId('brand-logo', { includeHiddenElements: true });
  expect(logo.props.source).toEqual({ uri: 'https://bitocard.com/brand-icons/amazon.svg' });
  await fireEvent(logo, 'error', {});
  expect(screen.queryByTestId('brand-logo', { includeHiddenElements: true })).toBeNull();
  expect(screen.getByText('AM', { includeHiddenElements: true })).toBeTruthy();
});

test('a gift card shows its card art, else the brand’s tile', async () => {
  await render(<CardArt brand={brand} />);
  const art = screen.getByTestId('card-art', { includeHiddenElements: true });
  expect(art.props.source).toEqual({ uri: 'https://bitocard.com/brand-cards/amazon.webp' });
  await fireEvent(art, 'error', {});
  expect(screen.getByTestId('brand-logo', { includeHiddenElements: true })).toBeTruthy();
});

test('a field being typed in is outlined', async () => {
  await render(<Field label="Email" value="" onChangeText={() => {}} />);
  const input = screen.getByLabelText('Email');
  const width = () => [input.props.style].flat(Infinity).reduce((found: number | undefined, style: { borderWidth?: number } | undefined) => style?.borderWidth ?? found, undefined);
  expect(width()).toBe(1);
  await fireEvent(input, 'focus', {});
  expect(width()).toBe(2);
});
