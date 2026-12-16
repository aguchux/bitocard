import { Inter_400Regular, Inter_600SemiBold, Inter_700Bold, Inter_800ExtraBold, useFonts } from '@expo-google-fonts/inter';
import NetInfo from '@react-native-community/netinfo';
import { focusManager, onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { AppState, Platform, useColorScheme } from 'react-native';

import { PushListener } from '@/components/push-listener';
import { AppLock } from '@/components/app-lock';
import { inter, useTheme } from '@/components/ui';
import { UpdateGate } from '@/components/update-gate';
import { AccountProvider } from '@/lib/account';
import { takeInstallReferral } from '@/lib/install-referrer';
import { applyTheme, savedTheme } from '@/lib/preferences';

SplashScreen.preventAutoHideAsync();
// The theme the customer chose in Settings (else the phone's), before the first screen draws.
void savedTheme().then(applyTheme);

// React Query follows the phone: data is read again when the app comes back to the front, and anything that failed
// for want of a connection is retried once it returns.
onlineManager.setEventListener(setOnline => NetInfo.addEventListener(state => setOnline(Boolean(state.isConnected))));
if (Platform.OS !== 'web') {
  focusManager.setEventListener(setFocused => {
    const subscription = AppState.addEventListener('change', status => setFocused(status === 'active'));
    return () => subscription.remove();
  });
}

/** Server data is shown from the cache at once and refreshed in the background. */
const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, gcTime: 5 * 60_000, retry: 1 } } });

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({ Inter_400Regular, Inter_600SemiBold, Inter_700Bold, Inter_800ExtraBold });
  const ready = fontsLoaded || Boolean(fontError);

  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);

  // An install from an invitation (Play's install referrer): its code waits for sign-up.
  useEffect(() => {
    void takeInstallReferral();
  }, []);

  if (!ready) return null;
  return (
    <QueryClientProvider client={queryClient}>
      <AccountProvider>
        <UpdateGate>
          <AppLock>
            <ThemedApp />
          </AppLock>
        </UpdateGate>
        <PushListener />
      </AccountProvider>
    </QueryClientProvider>
  );
}

/** Navigation in BitoCard's colours, then the screens. */
function ThemedApp() {
  const dark = useColorScheme() === 'dark';
  const base = dark ? DarkTheme : DefaultTheme;
  const theme = useTheme();
  return (
    <ThemeProvider value={{ ...base, colors: { ...base.colors, primary: theme.pinkText, background: theme.background, card: theme.card, text: theme.text, border: theme.line } }}>
      <Stack
        screenOptions={{
          headerTintColor: theme.text,
          headerTitleStyle: { fontFamily: inter.bold, color: theme.text },
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: theme.background },
        }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'BitoCard' }} />
        <Stack.Screen name="welcome" options={{ headerShown: false }} />
        <Stack.Screen name="signin" options={{ title: 'Sign in' }} />
        <Stack.Screen name="signup" options={{ title: 'Create your account' }} />
        <Stack.Screen name="verify" options={{ title: 'Confirm your email', gestureEnabled: false }} />
        <Stack.Screen name="account" options={{ title: 'Your account' }} />
        <Stack.Screen name="pay" options={{ title: 'Confirm payment', presentation: 'modal' }} />
        <Stack.Screen name="order/[id]" options={{ title: 'Order' }} />
        <Stack.Screen name="report" options={{ title: 'Your report' }} />
        <Stack.Screen name="add-funds" options={{ title: 'Add funds' }} />
        <Stack.Screen name="move-money" options={{ title: 'Move money' }} />
        <Stack.Screen name="cash-out/index" options={{ title: 'Cash out' }} />
        <Stack.Screen name="cash-out/[id]" options={{ title: 'Your cash-out' }} />
        <Stack.Screen name="rewards" options={{ title: 'Cash-outs' }} />
        <Stack.Screen name="cards/index" options={{ title: 'Cards' }} />
        <Stack.Screen name="cards/new" options={{ title: 'Get a card' }} />
        <Stack.Screen name="cards/[id]" options={{ title: 'Your card' }} />
        <Stack.Screen name="cards/move" options={{ title: 'Card money' }} />
        <Stack.Screen name="cards/dispute" options={{ title: 'Report a problem' }} />
        <Stack.Screen name="account-number" options={{ title: 'Your account number' }} />
        <Stack.Screen name="bank-deposit/index" options={{ title: 'Bank deposit' }} />
        <Stack.Screen name="bank-deposit/[id]" options={{ title: 'Bank deposit' }} />
        <Stack.Screen name="gift-card/[key]" options={{ title: 'Gift card' }} />
        <Stack.Screen name="sell/index" options={{ title: 'Sell a gift card' }} />
        <Stack.Screen name="sell/[key]" options={{ title: 'Sell a gift card' }} />
        <Stack.Screen name="sale/[id]" options={{ title: 'Your sale' }} />
        <Stack.Screen name="identity" options={{ title: 'Identity check' }} />
        <Stack.Screen name="phones" options={{ title: 'Mobile numbers' }} />
        <Stack.Screen name="airtime/index" options={{ title: 'Airtime exchange' }} />
        <Stack.Screen name="airtime/sell" options={{ title: 'Sell airtime' }} />
        <Stack.Screen name="airtime/buy" options={{ title: 'Buy airtime' }} />
        <Stack.Screen name="airtime/sale/[id]" options={{ title: 'Airtime sale' }} />
        <Stack.Screen name="airtime/purchase/[id]" options={{ title: 'Airtime purchase' }} />
        <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
        <Stack.Screen name="search" options={{ title: 'Search' }} />
        <Stack.Screen name="spin" options={{ title: 'Spin and win' }} />
        <Stack.Screen name="help/index" options={{ title: 'Help' }} />
        <Stack.Screen name="help/chat" options={{ title: 'Chat with us' }} />
        <Stack.Screen name="help/new" options={{ title: 'Ask a question' }} />
        <Stack.Screen name="help/ticket/[id]" options={{ title: 'Your question' }} />
        <Stack.Screen name="delete-account" options={{ title: 'Delete your account' }} />
        <Stack.Screen name="forgot-password" options={{ title: 'Reset your password' }} />
        <Stack.Screen name="profile" options={{ title: 'Profile' }} />
        <Stack.Screen name="security" options={{ title: 'Security' }} />
        <Stack.Screen name="disputes/index" options={{ title: 'Reported problems' }} />
        <Stack.Screen name="disputes/new" options={{ title: 'Report a problem' }} />
        <Stack.Screen name="disputes/[id]" options={{ title: 'Reported problem' }} />
        <Stack.Screen name="browse" options={{ title: 'Pay bills' }} />
        <Stack.Screen name="product/[key]" options={{ title: 'Buy' }} />
        <Stack.Screen name="wallets" options={{ title: 'Your wallets' }} />
        <Stack.Screen name="sold" options={{ title: 'Gift cards you sold' }} />
        <Stack.Screen name="bank-deposit/all" options={{ title: 'Your deposits' }} />
        <Stack.Screen name="referrals" options={{ title: 'Invite friends' }} />
        <Stack.Screen name="gifts/index" options={{ title: 'Bitocard Gift' }} />
        <Stack.Screen name="gifts/new" options={{ title: 'Send a Bitocard Gift' }} />
        <Stack.Screen name="gifts/[id]" options={{ title: 'Your gift' }} />
        <Stack.Screen name="g/[token]" options={{ title: 'A gift for you' }} />
        <Stack.Screen name="r/[code]" options={{ headerShown: false }} />
      </Stack>
    </ThemeProvider>
  );
}
