// Sheets (the transaction PIN, confirming a price): pulled up from the bottom on phones, in the middle of the screen on
// wide ones; tapping outside closes them.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Dimensions, Text } from 'react-native';

import { Sheet, sheetPlacement } from '@/components/sheet';
import { renderScreen } from './helpers';

const resize = (width: number, height: number) =>
  act(() => {
    Dimensions.set({ window: { width, height, scale: 2, fontScale: 1 }, screen: { width, height, scale: 2, fontScale: 1 } });
  });

test('phones get a sheet from the bottom, tablets one in the middle', () => {
  expect(sheetPlacement(390)).toBe('bottom');
  expect(sheetPlacement(639)).toBe('bottom');
  expect(sheetPlacement(640)).toBe('centred');
  expect(sheetPlacement(1024)).toBe('centred');
});

test('it follows the window, and tapping outside closes it', async () => {
  const onClose = jest.fn();
  await resize(390, 844);
  await renderScreen(
    <Sheet visible onClose={onClose}>
      <Text>Pay ₦880.00</Text>
    </Sheet>,
  );
  expect(screen.getByTestId('sheet-bottom')).toBeTruthy();
  await resize(1024, 1366);
  expect(await screen.findByTestId('sheet-centred')).toBeTruthy();
  // The backdrop is hidden from screen readers while the sheet is open (it is modal); a tap still closes it.
  await fireEvent.press(screen.getByLabelText('Close', { includeHiddenElements: true }));
  expect(onClose).toHaveBeenCalled();
});
