import * as Crypto from 'expo-crypto';
import { Contact, ContactField, requestPermissionsAsync } from 'expo-contacts';
import { Image } from 'expo-image';
import { UserRound, X } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Linking, Modal, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Field, inter, Notice, T, useTheme } from '@/components/ui';
import { api } from '@/lib/api';
import { contactNumbers, findContacts, numberBatches, type ContactNumber } from '@/lib/contacts';

/** A contact's initials (letters only, so "😃Dad" is D); none for a name without letters. */
export const initialsOf = (name: string) =>
  name
    .replace(/[^\p{L}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(word => word[0]!.toUpperCase())
    .join('');

type Loaded = { state: 'loading' } | { state: 'denied'; canAsk: boolean } | { state: 'failed' } | { state: 'ready'; list: ContactNumber[] };

/**
 * Choosing a number from the phone's contacts: only the customer's own country's numbers (the ones that can be topped
 * up), those already on BitoCard marked with its mark. BitoCard sees only a SHA-256 of each number, never the numbers
 * or names (see the API's `ContactsService`); finding who is on BitoCard is best effort, never holding the list back.
 */
export function ContactPicker({ visible, country, onClose, onPick }: { visible: boolean; country: string; onClose: () => void; onPick: (contact: ContactNumber) => void }) {
  const theme = useTheme();
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }} edges={['top', 'bottom']}>
        {/* Mounted only while open, so every opening reads the contacts afresh. */}
        {visible ? <PickerBody country={country} onClose={onClose} onPick={onPick} /> : null}
      </SafeAreaView>
    </Modal>
  );
}

function PickerBody({ country, onClose, onPick }: { country: string; onClose: () => void; onPick: (contact: ContactNumber) => void }) {
  const theme = useTheme();
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [onBitoCard, setOnBitoCard] = useState<ReadonlySet<string>>(new Set());
  const [words, setWords] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    (async () => {
      const permission = await requestPermissionsAsync();
      if (!live) return;
      if (!permission.granted) return setLoaded({ state: 'denied', canAsk: permission.canAskAgain });
      const entries = await Contact.getAllDetails([ContactField.FULL_NAME, ContactField.PHONES] as const);
      const list = contactNumbers(
        entries.map(entry => ({
          name: entry.fullName,
          phoneNumbers: entry.phones,
        })),
        country,
      );
      if (!live) return;
      setLoaded({ state: 'ready', list });
      // Who is on BitoCard: hashes only, in parts; a failure leaves the list unmarked.
      const found = new Set<string>();
      for (const batch of numberBatches(list)) {
        const hashes = await Promise.all(batch.map(number => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, number)));
        const byHash = new Map(hashes.map((hash, index) => [hash, batch[index]!]));
        const reply = await api<{ matches: string[] }>('/v1/store/contacts/match', { method: 'POST', body: { hashes } }).catch(() => null);
        if (!reply) break;
        for (const hash of reply.matches) {
          const number = byHash.get(hash);
          if (number) found.add(number);
        }
        if (live) setOnBitoCard(new Set(found));
      }
    })().catch(() => live && setLoaded({ state: 'failed' }));
    return () => {
      live = false;
    };
  }, [country, attempt]);

  const shown = useMemo(() => (loaded.state === 'ready' ? findContacts(loaded.list, words) : []), [loaded, words]);

  return (
    <>
      <View style={styles.header}>
        <T kind="heading" accessibilityRole="header" style={{ flex: 1 }}>
          Choose a contact
        </T>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} onPress={onClose}>
          <X size={24} color={theme.text} />
        </Pressable>
      </View>
      <View style={styles.body}>
        {loaded.state === 'loading' ? <ActivityIndicator accessibilityLabel="Loading your contacts" color={theme.pink} /> : null}
        {loaded.state === 'denied' ? (
          <View style={{ gap: 12 }}>
            <Notice>Allow BitoCard to see your contacts to choose a number from them. You can always type the number instead.</Notice>
            {loaded.canAsk ? (
              <Button
                label="Allow contacts"
                onPress={() => {
                  setLoaded({ state: 'loading' });
                  setAttempt(value => value + 1);
                }}
                icon={null}
              />
            ) : (
              <Button label="Open settings" onPress={() => void Linking.openSettings()} icon={null} />
            )}
          </View>
        ) : null}
        {loaded.state === 'failed' ? <Notice tone="bad">Your contacts could not be read. Type the number instead.</Notice> : null}
        {loaded.state === 'ready' ? (
          <>
            <Field label="Search contacts" value={words} onChangeText={setWords} placeholder="Name or number" autoCorrect={false} />
            {shown.length === 0 ? <T muted>{loaded.list.length ? 'No contact matches.' : 'None of your contacts has a number we can top up here.'}</T> : null}
          </>
        ) : null}
      </View>
      {loaded.state === 'ready' ? (
        <FlatList
          data={shown}
          keyExtractor={item => item.key}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
          ItemSeparatorComponent={() => (
            <View
              style={{
                height: StyleSheet.hairlineWidth,
                backgroundColor: theme.line,
              }}
            />
          )}
          renderItem={({ item }) => {
            const member = onBitoCard.has(item.e164);
            const letters = initialsOf(item.name);
            return (
              <Pressable accessibilityRole="button" accessibilityLabel={`${item.name}, ${item.national}${member ? ', on BitoCard' : ''}`} onPress={() => onPick(item)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
                <View style={[styles.avatar, { backgroundColor: member ? theme.pinkSoft : theme.card, borderColor: theme.line }]}>
                  {letters ? (
                    <T kind="label" color={member ? theme.pinkText : theme.textSecondary} style={{ fontFamily: inter.bold }}>
                      {letters}
                    </T>
                  ) : (
                    <UserRound size={22} color={theme.textSecondary} />
                  )}
                </View>
                <View style={styles.text}>
                  <T style={{ fontFamily: inter.semibold }} numberOfLines={1}>
                    {item.name}
                  </T>
                  <T kind="small" muted>
                    {item.national}
                  </T>
                </View>
                {member ? (
                  <View style={[styles.member, { backgroundColor: theme.pinkSoft }]}>
                    <Image source={require('../../assets/images/mark.png')} style={styles.mark} contentFit="contain" />
                    <T kind="small" color={theme.pinkText} style={{ fontFamily: inter.semibold }}>
                      On BitoCard
                    </T>
                  </View>
                ) : null}
              </Pressable>
            );
          }}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  body: { paddingHorizontal: 16, gap: 12, paddingBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, minHeight: 64 },
  avatar: { width: 44, height: 44, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, gap: 2 },
  member: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4 },
  mark: { width: 14, height: 14 },
});
