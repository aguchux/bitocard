import { useMutation } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Fingerprint } from 'lucide-react-native';
import { AppState, Image, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Card, Field, Notice, T, useTheme } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { api, ApiError } from '@/lib/api';
import { lockDue, unlockMethod } from '@/lib/app-lock';
import {
  authenticateDevice,
  lastSeen,
  markSeen,
  phoneLocked,
  rememberTransactionPin,
  savedLockMinutes,
  savedTransactionPin,
  setActiveTransactionPin,
  setPinPrompt,
  setPinSetupPrompt,
  type PinAsk,
} from '@/lib/transaction-pin';

/**
 * Locks a signed-in app on launch, after the chosen minutes without a touch (two by default), and when it has been left
 * (sent to the background or closed) for that long; coming back sooner opens it as it was. A phone with a screen lock
 * opens it with Face ID, the fingerprint or its passcode, never asking for the PIN; a phone without one asks for
 * BitoCard's PIN. Money steps ask the same way (`confirmOnPhone`); this draws their PIN box too.
 */
export function AppLock({ children }: { children: ReactNode }) {
  const { customer, refresh } = useAccount();
  const configured = Boolean(customer?.transaction_pin_set);
  return (
    <AppLockSession key={`${customer?.id ?? 'signed-out'}:${configured ? 'pin' : 'no-pin'}`} configured={configured} enrolling={Boolean(customer) && !configured} refresh={refresh}>
      {children}
    </AppLockSession>
  );
}

type Asking = PinAsk & { resolve: (pin: string | null) => void };
type SettingUp = { reason: string; resolve: (done: boolean) => void };
const pinDigits = (value: string) => value.replace(/\D/g, '').slice(0, 6);

function AppLockSession({ children, configured, enrolling, refresh }: { children: ReactNode; configured: boolean; enrolling: boolean; refresh: () => Promise<unknown> }) {
  const theme = useTheme();
  // `checking` until the phone's lock and the last visit are read, so nothing flashes open or shut.
  const [phase, setPhase] = useState<'checking' | 'locked' | 'open'>(configured ? 'checking' : 'open');
  const [method, setMethod] = useState<'device' | 'pin'>('pin');
  const [hasLock, setHasLock] = useState(false);
  const [pin, setPin] = useState('');
  const [pinAgain, setPinAgain] = useState('');
  const [code, setCode] = useState('');
  const [asking, setAsking] = useState<Asking | null>(null);
  const [askedPin, setAskedPin] = useState('');
  const [settingUp, setSettingUp] = useState<SettingUp | null>(null);
  const insets = useSafeAreaInsets();
  const trying = useRef(false);
  const minutes = useRef(2);
  const lastTouch = useRef(0);
  const leftAt = useRef<number | null>(null);
  const phaseRef = useRef(phase);
  // Once opened, the app's screens stay mounted under the lock, so locking again never loses the page.
  const [opened, setOpened] = useState(!configured);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const open = useCallback(() => {
    lastTouch.current = Date.now();
    void markSeen(lastTouch.current);
    setPin('');
    phaseRef.current = 'open';
    setOpened(true);
    setPhase('open');
  }, []);

  const lock = useCallback(() => {
    setActiveTransactionPin(null);
    void markSeen(null);
    phaseRef.current = 'locked';
    setPhase('locked');
  }, []);

  /** Which way this phone unlocks, worked out again each time it locks (a screen lock may have been added or removed). */
  const readMethod = useCallback(async () => {
    const locked = await phoneLocked();
    const kept = locked ? Boolean(await savedTransactionPin()) : false;
    const way = unlockMethod(locked, kept);
    setHasLock(locked);
    setMethod(way);
    return way;
  }, []);

  const unlockDevice = useCallback(async () => {
    if (trying.current) return;
    trying.current = true;
    try {
      if (await authenticateDevice('Unlock BitoCard')) open();
    } finally {
      trying.current = false;
    }
  }, [open]);

  // Launch: open if the app was left less than the chosen minutes ago, else lock and ask the phone straight away.
  useEffect(() => {
    if (!configured) return;
    let live = true;
    void (async () => {
      minutes.current = await savedLockMinutes();
      const [seen, way] = await Promise.all([lastSeen(), readMethod()]);
      if (!live) return;
      if (!lockDue(seen, Date.now(), minutes.current)) return open();
      lock();
      if (way === 'device') void unlockDevice();
    })();
    return () => {
      live = false;
    };
  }, [configured, lock, open, readMethod, unlockDevice]);

  // Left and back: locked only when away for the chosen minutes. (Face ID's own prompt makes the app `inactive`, so
  // only `background` counts as leaving.)
  useEffect(() => {
    if (!configured) return;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') {
        if (phaseRef.current === 'open') {
          leftAt.current = Date.now();
          void markSeen(leftAt.current);
        }
        return;
      }
      if (state !== 'active') return;
      void savedLockMinutes().then(chosen => {
        minutes.current = chosen;
        if (phaseRef.current === 'open' && leftAt.current !== null && lockDue(leftAt.current, Date.now(), chosen)) {
          lock();
          void readMethod().then(way => {
            if (way === 'device') void unlockDevice();
          });
        } else if (phaseRef.current === 'open') {
          lastTouch.current = Date.now();
        }
        leftAt.current = null;
      });
    });
    return () => subscription.remove();
  }, [configured, lock, readMethod, unlockDevice]);

  // No touch for the chosen minutes while open: locked.
  useEffect(() => {
    if (!configured || phase !== 'open') return;
    const timer = setInterval(() => {
      if (AppState.currentState !== 'background' && lockDue(lastTouch.current, Date.now(), minutes.current)) {
        lock();
        void readMethod();
      }
    }, 15_000);
    return () => clearInterval(timer);
  }, [configured, phase, lock, readMethod]);

  // Purchases and money going out ask here, in the sheet pulled up from the bottom; a missing PIN is set up in it too.
  useEffect(() => {
    setPinPrompt(ask => new Promise(resolve => setAsking({ ...ask, resolve })));
    setPinSetupPrompt(reason => new Promise(resolve => setSettingUp({ reason, resolve })));
    return () => {
      setPinPrompt(null);
      setPinSetupPrompt(null);
    };
  }, []);

  const verify = useMutation({
    mutationFn: (typed: string) => api('/v1/store/account/transaction-pin/verify', { body: {}, transactionPin: typed }),
  });
  const unlockWithPin = () =>
    verify.mutate(pin, {
      onSuccess: async () => {
        await rememberTransactionPin(pin);
        open();
        void readMethod();
      },
    });
  const answerPin = (typed: string | null) => {
    const waiting = asking;
    setAsking(null);
    setAskedPin('');
    verify.reset();
    waiting?.resolve(typed);
  };
  /** The phone's own lock, from the sheet: it opens the PIN kept behind it, so no PIN is typed. */
  const approveWithDevice = async () => {
    if (!asking || trying.current) return;
    trying.current = true;
    try {
      const saved = await savedTransactionPin();
      if (saved && (await authenticateDevice(asking.reason))) answerPin(saved);
    } finally {
      trying.current = false;
    }
  };
  const confirmAsked = () =>
    verify.mutate(askedPin, {
      onSuccess: async () => {
        await rememberTransactionPin(askedPin);
        answerPin(askedPin);
      },
    });

  const sendCode = useMutation({ mutationFn: () => api<{ sent_to: string }>('/v1/store/account/transaction-pin/code', { body: {} }) });
  const enroll = useMutation({
    mutationFn: () => api('/v1/store/account/transaction-pin', { body: { code, pin } }),
    onSuccess: async () => {
      await rememberTransactionPin(pin);
      await markSeen(Date.now());
      // Asked from the sheet: the request waiting on it is sent again with the new PIN.
      const waiting = settingUp;
      setSettingUp(null);
      waiting?.resolve(true);
      await refresh();
    },
  });
  const cancelSetup = () => {
    const waiting = settingUp;
    setSettingUp(null);
    enroll.reset();
    waiting?.resolve(false);
  };
  const setupFields = (
    <>
      <Button kind="secondary" label={sendCode.isSuccess ? 'Send a new email code' : 'Email me a code'} busy={sendCode.isPending} onPress={() => sendCode.mutate()} />
      {sendCode.isSuccess ? <Notice tone="good">Code sent to {sendCode.data.sent_to}. It expires in 30 minutes.</Notice> : null}
      {sendCode.isError ? <Notice tone="bad">{sendCode.error instanceof ApiError ? sendCode.error.message : 'Could not send the code. Try again.'}</Notice> : null}
      <Field label="Email code" value={code} onChangeText={value => setCode(pinDigits(value))} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={6} />
      <Field label="New transaction PIN" value={pin} onChangeText={value => setPin(pinDigits(value))} keyboardType="number-pad" secureTextEntry maxLength={6} />
      <Field label="New transaction PIN again" value={pinAgain} onChangeText={value => setPinAgain(pinDigits(value))} keyboardType="number-pad" secureTextEntry maxLength={6} error={pinAgain.length > 0 && pinAgain !== pin ? 'The two PINs are not the same.' : null} />
      {enroll.isError ? <Notice tone="bad">{enroll.error instanceof ApiError ? enroll.error.message : 'Could not set your PIN. Try again.'}</Notice> : null}
    </>
  );

  if (enrolling) {
    return (
      <SafeAreaView style={[styles.page, { backgroundColor: theme.background }]}>
        <Image source={require('@/assets/images/mark.png')} style={styles.mark} accessibilityIgnoresInvertColors />
        <T kind="title" style={styles.centre} accessibilityRole="header">Secure your BitoCard app</T>
        <T muted style={styles.centre}>Set a six-digit transaction PIN before using BitoCard. We will email a one-time code to confirm it is you.</T>
        <Card style={styles.card}>
          {setupFields}
          <Button label="Set PIN and continue" busy={enroll.isPending} disabled={code.length !== 6 || pin.length !== 6 || pin !== pinAgain} onPress={() => enroll.mutate()} />
        </Card>
      </SafeAreaView>
    );
  }

  const verifyError = verify.isError ? (verify.error instanceof ApiError ? verify.error.message : 'That PIN could not be checked. Try again.') : null;

  return (
    <View
      style={{ flex: 1 }}
      // Any touch counts as use, keeping the app open.
      onStartShouldSetResponderCapture={() => {
        lastTouch.current = Date.now();
        return false;
      }}>
      {opened ? children : null}
      {phase !== 'open' ? (
        <SafeAreaView style={[styles.page, StyleSheet.absoluteFill, { backgroundColor: theme.background }]}>
          <Image source={require('@/assets/images/mark.png')} style={styles.mark} accessibilityIgnoresInvertColors />
          <T kind="title" style={styles.centre} accessibilityRole="header">
            Unlock BitoCard
          </T>
          {phase === 'checking' ? null : method === 'device' ? (
            <>
              <T muted style={styles.centre}>
                Use Face ID, your fingerprint or your phone’s passcode.
              </T>
              <Card style={styles.card}>
                <Button label="Unlock" onPress={() => void unlockDevice()} />
              </Card>
            </>
          ) : (
            <>
              <T muted style={styles.centre}>
                {hasLock ? 'Enter your transaction PIN once on this phone. After that, your phone’s lock opens BitoCard.' : 'Your phone has no screen lock, so BitoCard asks for your transaction PIN.'}
              </T>
              <Card style={styles.card}>
                <Field label="Transaction PIN" value={pin} onChangeText={value => setPin(pinDigits(value))} keyboardType="number-pad" secureTextEntry maxLength={6} autoFocus />
                {verifyError && !asking ? <Notice tone="bad">{verifyError}</Notice> : null}
                <Button label="Unlock with PIN" busy={verify.isPending} disabled={pin.length !== 6} onPress={unlockWithPin} />
              </Card>
            </>
          )}
        </SafeAreaView>
      ) : null}
      <Modal visible={Boolean(asking) || Boolean(settingUp)} transparent animationType="slide" onRequestClose={() => (settingUp ? cancelSetup() : answerPin(null))}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.sheetHolder}>
          <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="Cancel" onPress={() => (settingUp ? cancelSetup() : answerPin(null))} />
          <View style={[styles.sheet, { backgroundColor: theme.background, paddingBottom: insets.bottom + 20 }]} accessibilityViewIsModal>
            <View style={[styles.handle, { backgroundColor: theme.line }]} />
            {settingUp ? (
              <>
                <T kind="heading" accessibilityRole="header">
                  {settingUp.reason}
                </T>
                <T muted>Purchases and money leaving your wallet are approved with a six-digit PIN, or your phone’s lock once it is set. We email a code first to check it is you.</T>
                {setupFields}
                <Button label="Set PIN and continue" busy={enroll.isPending} disabled={code.length !== 6 || pin.length !== 6 || pin !== pinAgain} onPress={() => enroll.mutate()} />
                <Button kind="secondary" label="Cancel" onPress={cancelSetup} />
              </>
            ) : (
              <>
                <T kind="heading" accessibilityRole="header">
                  {asking?.reason ?? 'Confirm'}
                </T>
                {asking?.device ? (
                  <>
                    <Button label="Use Face ID or phone lock" icon={Fingerprint} onPress={() => void approveWithDevice()} />
                    <T muted>Or enter your transaction PIN.</T>
                  </>
                ) : (
                  <T muted>Enter your transaction PIN to confirm.</T>
                )}
                <Field label="Your transaction PIN" value={askedPin} onChangeText={value => setAskedPin(pinDigits(value))} keyboardType="number-pad" secureTextEntry maxLength={6} autoFocus={!asking?.device} />
                {verifyError && asking ? <Notice tone="bad">{verifyError}</Notice> : null}
                <Button kind={asking?.device ? 'secondary' : 'primary'} label="Confirm with PIN" busy={verify.isPending} disabled={askedPin.length !== 6} onPress={confirmAsked} />
                <Button kind="secondary" label="Cancel" onPress={() => answerPin(null)} />
              </>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 16, padding: 24 },
  mark: { width: 72, height: 72, resizeMode: 'contain' },
  centre: { textAlign: 'center' },
  card: { width: '100%', maxWidth: 440 },
  sheetHolder: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: { gap: 12, paddingHorizontal: 20, paddingTop: 10, borderTopLeftRadius: 24, borderTopRightRadius: 24, width: '100%', maxWidth: 560, alignSelf: 'center' },
  handle: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, marginBottom: 6 },
});
