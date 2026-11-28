import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View, type DimensionValue, type ViewStyle } from 'react-native';

import { useTheme } from '@/components/ui';

/**
 * Placeholders shaped like the content on its way, so a screen keeps its layout while it loads instead of a word or a
 * spinner. Each group is one "Loading" for screen readers (its shapes are hidden); the shapes pulse gently, and hold
 * still where the phone asks for reduced motion. Show them only before the first answer (`isPending`): a refresh keeps
 * what is on screen.
 */

/** One pulse shared by every shape in a group, so they breathe together. */
function usePulse() {
  const [value] = useState(() => new Animated.Value(0.55));
  const [still, setStill] = useState(false);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then(reduce => live && setStill(reduce))
      .catch(() => undefined);
    const listener = AccessibilityInfo.addEventListener?.('reduceMotionChanged', setStill);
    return () => {
      live = false;
      listener?.remove();
    };
  }, []);
  useEffect(() => {
    if (still) {
      value.setValue(0.7);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(value, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(value, { toValue: 0.55, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [still, value]);
  return value;
}

/** A group of placeholder shapes: announced once as "Loading" (or `label`), its shapes hidden from screen readers. */
export function SkeletonGroup({ children, label = 'Loading', style }: { children: React.ReactNode; label?: string; style?: ViewStyle }) {
  const opacity = usePulse();
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityState={{ busy: true }} testID="skeleton" style={style}>
      <Animated.View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={{ opacity, gap: (style?.gap as number | undefined) ?? 10 }}>
        {children}
      </Animated.View>
    </View>
  );
}

/** One shape: a bar by default, a circle with `round`. */
export function Bone({ width = '100%', height = 14, radius = 7, round, style }: { width?: DimensionValue; height?: number; radius?: number; round?: boolean; style?: ViewStyle }) {
  const theme = useTheme();
  return <View style={[{ width: round ? height : width, height, borderRadius: round ? height / 2 : radius, backgroundColor: theme.line }, style]} />;
}

/** Lines of text: the last one shorter, as a paragraph's is. */
export function SkeletonText({ lines = 3, label }: { lines?: number; label?: string }) {
  return (
    <SkeletonGroup label={label}>
      {Array.from({ length: lines }, (_, index) => (
        <Bone key={index} width={index === lines - 1 && lines > 1 ? '62%' : '100%'} />
      ))}
    </SkeletonGroup>
  );
}

/** A list of rows: an icon or logo, two lines, and a figure on the right (orders, deposits, notifications). */
export function SkeletonList({ rows = 4, label, icon = true }: { rows?: number; label?: string; icon?: boolean }) {
  const theme = useTheme();
  return (
    <SkeletonGroup label={label} style={{ gap: 10 }}>
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} style={[styles.row, { backgroundColor: theme.card, borderColor: theme.line }]}>
          {icon ? <Bone height={40} radius={12} width={40} /> : null}
          <View style={{ flex: 1, gap: 8 }}>
            <Bone width="70%" />
            <Bone width="40%" height={12} />
          </View>
          <Bone width={56} />
        </View>
      ))}
    </SkeletonGroup>
  );
}

/** Tiles in rows: gift card art (`aspect` 600/374) or square tiles. */
export function SkeletonTiles({ count = 4, columns = 2, aspect = 600 / 374, label }: { count?: number; columns?: number; aspect?: number; label?: string }) {
  return (
    <SkeletonGroup label={label}>
      <View style={styles.tiles}>
        {Array.from({ length: count }, (_, index) => (
          <View key={index} style={{ width: `${100 / columns - 3}%`, gap: 8 }}>
            <Bone height={0} radius={14} style={{ height: undefined, aspectRatio: aspect }} />
            <Bone width="70%" height={12} />
          </View>
        ))}
      </View>
    </SkeletonGroup>
  );
}

/** A row of chips (networks, amounts). */
export function SkeletonChips({ count = 4, label }: { count?: number; label?: string }) {
  return (
    <SkeletonGroup label={label}>
      <View style={styles.chips}>
        {Array.from({ length: count }, (_, index) => (
          <Bone key={index} width={index % 2 ? 96 : 120} height={44} radius={22} />
        ))}
      </View>
    </SkeletonGroup>
  );
}

/** A screen's detail on its way: a title, a big figure, and a card of label and value lines (an order, a sale). */
export function SkeletonDetail({ lines = 4, label }: { lines?: number; label?: string }) {
  const theme = useTheme();
  return (
    <SkeletonGroup label={label} style={{ gap: 14 }}>
      <Bone width="55%" height={24} radius={8} />
      <Bone width="35%" height={32} radius={10} />
      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.line }]}>
        {Array.from({ length: lines }, (_, index) => (
          <View key={index} style={styles.line}>
            <Bone width="35%" />
            <Bone width="30%" />
          </View>
        ))}
      </View>
      <Bone height={52} radius={14} />
    </SkeletonGroup>
  );
}

/** A balance card (wallets, Home's figures): a label, the amount, and the actions under it. */
export function SkeletonBalance({ label }: { label?: string }) {
  const theme = useTheme();
  return (
    <SkeletonGroup label={label}>
      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.line }]}>
        <Bone width="30%" height={12} />
        <Bone width="55%" height={34} radius={10} />
        <View style={styles.line}>
          <Bone width="47%" height={48} radius={14} />
          <Bone width="47%" height={48} radius={14} />
        </View>
      </View>
    </SkeletonGroup>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 16, borderWidth: 1 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  card: { padding: 16, borderRadius: 18, borderWidth: 1, gap: 14 },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
