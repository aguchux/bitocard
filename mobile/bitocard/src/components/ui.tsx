import { Eye, EyeOff, type LucideIcon } from 'lucide-react-native';
import { createContext, createElement, type ReactNode, useCallback, useContext, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View, type HostInstance, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance, type TextInputProps, type TextProps, type ViewStyle } from 'react-native';
import { BottomTabBarHeightContext } from 'expo-router/js-tabs';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { iconForLabel } from '@/components/button-icons';
import { darkPalette, lightPalette, type Palette } from '@/lib/palette';

/** Inter, as bitocard.com: the families the root layout loads. */
export const inter = { regular: 'Inter_400Regular', semibold: 'Inter_600SemiBold', bold: 'Inter_700Bold', extrabold: 'Inter_800ExtraBold' } as const;

/** The colours to draw with: light or dark as the phone is set. */
export function useTheme(): Palette {
  return useColorScheme() === 'dark' ? darkPalette : lightPalette;
}

type Kind = 'body' | 'small' | 'caption' | 'title' | 'heading' | 'label' | 'amount';

const type = StyleSheet.create({
  body: { fontFamily: inter.regular, fontSize: 15, lineHeight: 22 },
  small: { fontFamily: inter.regular, fontSize: 13, lineHeight: 18 },
  caption: { fontFamily: inter.regular, fontSize: 12, lineHeight: 16 },
  title: { fontFamily: inter.extrabold, fontSize: 26, lineHeight: 32, letterSpacing: -0.4 },
  heading: { fontFamily: inter.bold, fontSize: 17, lineHeight: 22 },
  label: { fontFamily: inter.semibold, fontSize: 14, lineHeight: 20 },
  amount: { fontFamily: inter.extrabold, fontSize: 34, lineHeight: 40, letterSpacing: -0.6 },
});

/** Text in the theme's colours; it scales with the phone's text size. */
export function T({ kind = 'body', muted, color, style, ...rest }: TextProps & { kind?: Kind; muted?: boolean; color?: string }) {
  const theme = useTheme();
  return <Text style={[{ color: color ?? (muted ? theme.textSecondary : theme.text) }, type[kind], style]} {...rest} />;
}

/** Space kept between a focused field and the top of the keyboard. */
const keyboardGap = 24;

/** Lets a field inside a Page scroll itself into view above the keyboard. */
const RevealContext = createContext<((field: HostInstance | null) => void) | null>(null);

/**
 * Room to leave below a screen's last content: the phone's bottom inset (Android's navigation bar, the iPhone's home
 * indicator), which edge-to-edge screens otherwise draw under. Inside the tabs the tab bar already keeps clear of it.
 */
export function useBottomSpace(extra = 40) {
  const insets = useSafeAreaInsets();
  const inTabs = useContext(BottomTabBarHeightContext) !== undefined;
  return extra + (inTabs ? 0 : insets.bottom);
}

/**
 * A screen's scrolling page, inside the phone's safe area (the top edge only where there is no header). The field
 * being typed in is always kept above the keyboard: iOS insets the scroll view by the keyboard
 * (`automaticallyAdjustKeyboardInsets`), Android pads it (edge-to-edge no longer resizes the window), and the focused
 * field scrolls itself into view once the keyboard is up.
 */
export function Page({ children, header = true, style }: { children: ReactNode; header?: boolean; style?: ViewStyle }) {
  const theme = useTheme();
  const bottom = useBottomSpace();
  const scroll = useRef<ScrollViewInstance>(null);
  const offset = useRef(0);
  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = event.nativeEvent.contentOffset.y;
  }, []);
  const reveal = useCallback((field: HostInstance | null) => {
    if (!field) return;
    const place = () => {
      const keyboard = Keyboard.metrics();
      if (!keyboard) return;
      field.measureInWindow((_x, y, _width, height) => {
        const hidden = y + height + keyboardGap - keyboard.screenY;
        if (hidden > 0) scroll.current?.scrollTo({ y: offset.current + hidden, animated: true });
      });
    };
    if (Keyboard.isVisible()) {
      requestAnimationFrame(place);
      return;
    }
    // The keyboard is still coming up: wait for it (and give up if it never does).
    const giveUp = setTimeout(() => shown.remove(), 1500);
    const shown = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => {
      shown.remove();
      clearTimeout(giveUp);
      // After the scroll view has taken the keyboard's room.
      setTimeout(place, Platform.OS === 'ios' ? 250 : 60);
    });
  }, []);
  const body = (
    <ScrollView
      ref={scroll}
      testID="page"
      onScroll={onScroll}
      scrollEventThrottle={32}
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={[styles.page, { paddingBottom: bottom }, style]}
      keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
      keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
  return (
    <SafeAreaView edges={header ? ['left', 'right'] : ['top', 'left', 'right']} style={{ flex: 1, backgroundColor: theme.background }}>
      <RevealContext.Provider value={reveal}>
        {Platform.OS === 'android' ? (
          <KeyboardAvoidingView style={styles.keyboardView} behavior="padding">
            {body}
          </KeyboardAvoidingView>
        ) : (
          body
        )}
      </RevealContext.Provider>
    </SafeAreaView>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const theme = useTheme();
  return <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.line }, style]}>{children}</View>;
}

/**
 * A button: `primary` navy, `accent` pink, `secondary` outlined, `onNavy` outlined in white on a navy page. Its action's
 * icon leads the label (`iconForLabel`, or `icon`; `null` for none). Busy shows a spinner beside the label and ignores
 * taps, so the button keeps its size and words while it works.
 */
export function Button({ label, onPress, kind = 'primary', busy, disabled, icon }: { label: string; onPress: () => void; kind?: 'primary' | 'accent' | 'secondary' | 'onNavy'; busy?: boolean; disabled?: boolean; icon?: LucideIcon | null }) {
  const theme = useTheme();
  const Icon = icon === undefined ? iconForLabel(label) : icon;
  const background = kind === 'primary' ? theme.navy : kind === 'accent' ? theme.pink : 'transparent';
  const color = kind === 'secondary' ? theme.text : '#ffffff';
  const border = kind === 'secondary' ? theme.field : kind === 'onNavy' ? 'rgba(255,255,255,0.35)' : background;
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(off), busy: Boolean(busy) }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: background, borderColor: border, opacity: disabled ? 0.5 : pressed ? 0.85 : 1 }]}>
      <View style={styles.buttonInner}>
        {busy ? <ActivityIndicator color={color} size="small" /> : Icon ? createElement(Icon, { color, size: 20, strokeWidth: 2.2, accessibilityElementsHidden: true, importantForAccessibility: 'no' }) : null}
        <Text style={[styles.buttonText, { color }]} numberOfLines={2}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

/** A labelled text field; the label is its accessible name. */
/** A labelled text field; `action` puts a button inside its right edge (a contact picker beside a phone number). */
export function Field({ label, hint, error, secureTextEntry, style, onFocus, onBlur, action, ...input }: TextInputProps & { label: string; hint?: string; error?: string | null; action?: { label: string; icon: LucideIcon; onPress: () => void } }) {
  const theme = useTheme();
  const reveal = useContext(RevealContext);
  const shell = useRef<HostInstance>(null);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [focused, setFocused] = useState(false);
  const isPassword = Boolean(secureTextEntry);
  const border = error ? theme.bad : focused ? theme.pink : theme.field;
  return (
    <View ref={shell} style={{ gap: 6 }}>
      <T kind="label">{label}</T>
      <View style={styles.inputShell}>
        <TextInput
          accessibilityLabel={label}
          placeholderTextColor={theme.textSecondary}
          selectionColor={theme.pink}
          cursorColor={theme.pink}
          secureTextEntry={isPassword && !passwordVisible}
          onFocus={event => {
            setFocused(true);
            reveal?.(shell.current);
            onFocus?.(event);
          }}
          onBlur={event => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={[styles.input, (isPassword || action) && styles.passwordInput, { borderColor: border, borderWidth: focused || error ? 2 : 1, paddingHorizontal: focused || error ? 13 : 14, color: theme.text, backgroundColor: theme.card }, style]}
          {...input}
        />
        {isPassword ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${passwordVisible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
            hitSlop={8}
            onPress={() => setPasswordVisible(value => !value)}
            style={styles.passwordToggle}>
            {passwordVisible ? <EyeOff size={21} color={theme.textSecondary} /> : <Eye size={21} color={theme.textSecondary} />}
          </Pressable>
        ) : action ? (
          <Pressable accessibilityRole="button" accessibilityLabel={action.label} hitSlop={8} onPress={action.onPress} style={styles.passwordToggle}>
            <action.icon size={22} color={theme.pinkText} />
          </Pressable>
        ) : null}
      </View>
      {error ? <T kind="small" color={theme.bad}>{error}</T> : hint ? <T kind="small" muted>{hint}</T> : null}
    </View>
  );
}

/** A message in a tinted box: `warn` amber, `bad` red, `good` green. */
export function Notice({ tone = 'warn', children }: { tone?: 'warn' | 'bad' | 'good'; children: ReactNode }) {
  const theme = useTheme();
  const colors = { warn: [theme.warnSoft, theme.warn], bad: [theme.badSoft, theme.bad], good: [theme.goodSoft, theme.good] }[tone];
  return (
    <View accessibilityRole={tone === 'bad' ? 'alert' : undefined} style={[styles.notice, { backgroundColor: colors[0] }]}>
      <T kind="small" color={colors[1]}>
        {children}
      </T>
    </View>
  );
}

/** A choice among a few (a network, an amount): selected is navy, or pink-ringed with `ring`; `icon` before the label (a network's logo). */
export function Chip({ label, selected, onPress, ring, icon }: { label: string; selected: boolean; onPress: () => void; ring?: boolean; icon?: ReactNode }) {
  const theme = useTheme();
  const filled = selected && !ring;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={[styles.chip, { backgroundColor: filled ? theme.navy : theme.card, borderColor: selected ? (ring ? theme.pink : theme.navy) : theme.line, borderWidth: selected && ring ? 2 : 1 }]}>
      {icon}
      <Text style={[styles.chipText, { color: filled ? '#ffffff' : theme.text }]}>{label}</Text>
    </Pressable>
  );
}

/** Two to four tabs in a grey track (Airtime or Data, a wallet each, order filters). */
export function Segmented<K extends string>({ options, value, onChange, label }: { options: { key: K; label: string }[]; value: K; onChange: (key: K) => void; label: string }) {
  const theme = useTheme();
  return (
    <View accessibilityRole="tablist" accessibilityLabel={label} style={[styles.segmented, { backgroundColor: theme.line }]}>
      {options.map(option => {
        const on = option.key === value;
        return (
          <Pressable key={option.key} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => onChange(option.key)} style={[styles.segment, on && { backgroundColor: theme.navy }]}>
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={[styles.chipText, { color: on ? '#ffffff' : theme.textSecondary }]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A label and its value on one line (a receipt's lines). */
export function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', gap: 12 }}>
      <T muted style={{ flex: 1 }}>
        {label}
      </T>
      <T kind={strong ? 'heading' : 'body'} style={{ flexShrink: 1, textAlign: 'right' }}>
        {value}
      </T>
    </View>
  );
}

export const styles = StyleSheet.create({
  keyboardView: { flex: 1 },
  chip: { minHeight: 48, paddingHorizontal: 14, borderRadius: 14, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  chipText: { fontFamily: inter.bold, fontSize: 15 },
  segmented: { flexDirection: 'row', padding: 4, borderRadius: 14, gap: 4 },
  segment: { flex: 1, minHeight: 40, borderRadius: 11, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  page: { padding: 20, gap: 18, paddingBottom: 40 },
  card: { borderRadius: 18, borderWidth: 1, padding: 16, gap: 10 },
  button: { minHeight: 54, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  buttonInner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  buttonText: { fontFamily: inter.bold, fontSize: 16, textAlign: 'center', flexShrink: 1 },
  input: { minHeight: 52, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, fontFamily: inter.regular, fontSize: 16 },
  inputShell: { position: 'relative' },
  passwordInput: { paddingRight: 52 },
  passwordToggle: { position: 'absolute', right: 0, top: 0, bottom: 0, width: 52, alignItems: 'center', justifyContent: 'center' },
  notice: { borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
});
