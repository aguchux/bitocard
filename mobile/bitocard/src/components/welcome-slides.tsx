import LottieView from 'lottie-react-native';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, type NativeScrollEvent, type NativeSyntheticEvent, Pressable, ScrollView, type ScrollViewInstance, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, inter, T, useTheme } from '@/components/ui';

/** The three slides: what the app is for, each with its own animation (drawn by `scripts/welcome-animations.ts`). */
export const welcomeSlides = [
  {
    key: 'airtime',
    title: 'Airtime and data in seconds',
    body: 'Top up any number. We find its network for you, and the airtime or data is on its way at once.',
    animation: require('@/assets/lottie/welcome-airtime.json'),
  },
  {
    key: 'gift-cards',
    title: 'Gift cards, bought and sold',
    body: 'Buy cards for yourself or send one as a gift. Where selling is open, sell the cards you do not use.',
    animation: require('@/assets/lottie/welcome-gift-cards.json'),
  },
  {
    key: 'wallet',
    title: 'One wallet for everything',
    body: 'Add money once and pay for airtime, data, bills and gift cards. The same account as bitocard.com.',
    animation: require('@/assets/lottie/welcome-wallet.json'),
  },
] as const;

/** The phone's Reduce motion setting: the animations then stand still. */
function useReduceMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => live && setReduce(value));
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => {
      live = false;
      subscription.remove();
    };
  }, []);
  return reduce;
}

/**
 * The first launch's welcome slides: swiped or stepped through with Next, Skip at any time. The last slide ends with
 * Create an account and Sign in, as the welcome screen does; `onSkip` leaves for that screen.
 */
export function WelcomeSlides({ onSkip, onCreate, onSignIn }: { onSkip: () => void; onCreate: () => void; onSignIn: () => void }) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const scroller = useRef<ScrollViewInstance>(null);
  const [current, setCurrent] = useState(0);
  const last = current === welcomeSlides.length - 1;
  const art = Math.min(width - 48, 320);

  const go = (index: number) => {
    setCurrent(index);
    scroller.current?.scrollTo({ x: index * width, animated: !reduceMotion });
  };
  const settled = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const index = Math.round(event.nativeEvent.contentOffset.x / Math.max(width, 1));
    setCurrent(Math.min(Math.max(index, 0), welcomeSlides.length - 1));
  };

  return (
    <SafeAreaView style={[styles.page, { backgroundColor: theme.navy }]}>
      <View style={styles.top}>
        {last ? null : (
          <Pressable onPress={onSkip} accessibilityRole="button" hitSlop={12} style={styles.skip}>
            <T kind="label" color={theme.onNavySecondary}>Skip</T>
          </Pressable>
        )}
      </View>
      <ScrollView
        ref={scroller}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={settled}
        scrollEventThrottle={16}
        style={{ flexGrow: 1 }}>
        {welcomeSlides.map((slide, index) => (
          <View
            key={slide.key}
            style={[styles.slide, { width }]}
            accessibilityElementsHidden={index !== current}
            importantForAccessibility={index === current ? 'auto' : 'no-hide-descendants'}>
            <LottieView
              source={slide.animation}
              autoPlay={!reduceMotion}
              loop
              progress={reduceMotion ? 0.5 : undefined}
              resizeMode="contain"
              style={{ width: art, height: art }}
            />
            <View style={styles.words}>
              <T kind="title" color="#ffffff" accessibilityRole="header" style={styles.title}>
                {slide.title}
              </T>
              <T color={theme.onNavySecondary} style={styles.body}>
                {slide.body}
              </T>
            </View>
          </View>
        ))}
      </ScrollView>
      <View style={styles.bottom}>
        <View style={styles.dots} accessible accessibilityLabel={`Slide ${current + 1} of ${welcomeSlides.length}`}>
          {welcomeSlides.map((slide, index) => (
            <View key={slide.key} style={[styles.dot, index === current ? { width: 22, backgroundColor: theme.pink } : { backgroundColor: 'rgba(255,255,255,0.35)' }]} />
          ))}
        </View>
        {last ? (
          <View style={{ gap: 12 }}>
            <Button kind="accent" label="Create an account" onPress={onCreate} />
            <Button kind="onNavy" label="I already have an account" onPress={onSignIn} />
          </View>
        ) : (
          <Button kind="accent" label="Next" onPress={() => go(current + 1)} />
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  top: { height: 44, paddingHorizontal: 24, alignItems: 'flex-end', justifyContent: 'center' },
  skip: { paddingVertical: 8, paddingHorizontal: 4 },
  slide: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, gap: 24 },
  words: { gap: 10, alignItems: 'center', maxWidth: 420 },
  title: { fontFamily: inter.extrabold, fontSize: 28, lineHeight: 34, textAlign: 'center' },
  body: { textAlign: 'center', fontSize: 16, lineHeight: 23 },
  bottom: { paddingHorizontal: 24, paddingBottom: 24, gap: 20 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
