// A page's last button is never under the phone's navigation bar: screens opened over the tabs (Add funds, Confirm
// payment, an order) leave the bottom inset below their content; inside the tabs, the tab bar already keeps clear of it.
import { screen } from '@testing-library/react-native';
import { BottomTabBarHeightContext } from 'expo-router/js-tabs';
import { StyleSheet } from 'react-native';

import { Button, Page } from '@/components/ui';

import { renderScreen } from './helpers';

const bottomOf = () => StyleSheet.flatten(screen.getByTestId('page').props.contentContainerStyle).paddingBottom;

test('a screen over the tabs leaves the navigation bar’s height below its last button', async () => {
  await renderScreen(
    <Page>
      <Button label="Pay by bank deposit instead" onPress={() => undefined} />
    </Page>,
  );
  expect(bottomOf()).toBe(40 + 48);
});

test('a tab’s page leaves only its usual space, the tab bar being clear of the navigation bar', async () => {
  await renderScreen(
    <BottomTabBarHeightContext.Provider value={56}>
      <Page header={false}>
        <Button label="Continue" onPress={() => undefined} />
      </Page>
    </BottomTabBarHeightContext.Provider>,
  );
  expect(bottomOf()).toBe(40);
});
