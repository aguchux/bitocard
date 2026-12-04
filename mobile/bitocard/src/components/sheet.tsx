import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/components/ui';

/** From this width (a tablet, or a phone turned sideways on a big screen) a sheet sits in the middle of the screen. */
export const centredFrom = 640;

/** Where a sheet sits on a window this wide. */
export const sheetPlacement = (width: number): 'bottom' | 'centred' => (width >= centredFrom ? 'centred' : 'bottom');

/** How long a sheet takes to close: wait this long before opening another modal (the PIN) after closing one. */
export const sheetCloseMs = 350;

/**
 * A modal that suits the screen: pulled up from the bottom on phones (with a handle), a card in the middle of the
 * screen on wide ones. Tapping outside or the back button calls `onClose`. Used for the transaction PIN and for
 * confirming a price before paying.
 */
export function Sheet({ visible, onClose, children, label }: { visible: boolean; onClose: () => void; children: ReactNode; label?: string }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const centred = sheetPlacement(width) === 'centred';
  return (
    <Modal visible={visible} transparent animationType={centred ? 'fade' : 'slide'} onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.holder, centred ? styles.holderCentred : null]}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="Close" onPress={onClose} />
        <View
          testID={centred ? 'sheet-centred' : 'sheet-bottom'}
          accessibilityViewIsModal
          accessibilityLabel={label}
          style={[styles.sheet, centred ? styles.centred : styles.bottom, { backgroundColor: theme.background, paddingBottom: centred ? 24 : insets.bottom + 20 }]}>
          {centred ? null : <View style={[styles.handle, { backgroundColor: theme.line }]} />}
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content} bounces={false}>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  holder: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' },
  holderCentred: { justifyContent: 'center', padding: 24 },
  sheet: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: 20, maxHeight: '92%' },
  bottom: { paddingTop: 10, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  centred: { paddingTop: 24, borderRadius: 24 },
  handle: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, marginBottom: 6 },
  content: { gap: 12 },
});
