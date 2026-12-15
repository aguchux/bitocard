/* Screen tests: the API, navigation and the phone's stores are stand-ins; each test says what the API answers. */

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>([['bitocard_transaction_pin_v1', '246802']]);
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
    WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: 3,
    getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => void store.set(key, value)),
    deleteItemAsync: jest.fn(async (key: string) => void store.delete(key)),
  };
});

jest.mock('expo-router', () => {
  const router = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => true) };
  const Stack = Object.assign(() => null, { Screen: () => null });
  return { router, Stack, Redirect: () => null, useLocalSearchParams: jest.fn(() => ({})) };
});

jest.mock('@/lib/api', () => {
  const core = jest.requireActual('@/lib/api-core');
  return { api: jest.fn(), apiUpload: jest.fn(), ApiError: core.ApiError, newIdempotencyKey: () => 'key' };
});

// Icons draw nothing in tests (their package is ES modules only).
jest.mock('lucide-react-native', () => new Proxy({ __esModule: true }, { get: (target, name) => (name === '__esModule' ? true : () => null) }));

// Lottie animations draw nothing in tests (native views); the stand-in keeps the props, so tests can read them.
jest.mock('lottie-react-native', () => {
  const { View } = jest.requireActual('react-native');
  const { createElement } = jest.requireActual('react');
  return { __esModule: true, default: (props: Record<string, unknown>) => createElement(View, { testID: 'lottie', autoPlay: props.autoPlay, progress: props.progress }) };
});

// Money steps: Face ID or the fingerprint says yes unless a test says otherwise.
jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  getEnrolledLevelAsync: jest.fn(async () => 3),
  authenticateAsync: jest.fn(async () => ({ success: true })),
}));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(async () => ({ type: 'opened' })) }));
// The phone book: one Nigerian contact, permission granted (`Contact.getAllDetails` is the only read).
jest.mock('expo-contacts', () => ({
  ContactField: { FULL_NAME: 'fullName', PHONES: 'phones' },
  requestPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  Contact: { getAllDetails: jest.fn(async () => [{ fullName: 'Ada Obi', phones: [{ number: '0806 857 3376' }] }]) },
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('expo-screen-capture', () => ({ usePreventScreenCapture: jest.fn() }));
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: true, assets: [] })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///front.jpg', width: 3000, height: 2000 }] })),
}));
jest.mock('expo-file-system/legacy', () => ({
  FileSystemUploadType: { BINARY_CONTENT: 0, MULTIPART: 1 },
  getInfoAsync: jest.fn(async () => ({ exists: true, size: 123456, isDirectory: false, uri: 'file:///prepared.jpg' })),
  uploadAsync: jest.fn(async () => ({ status: 200, body: '', headers: {} })),
}));
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: {
    manipulate: () => {
      const context = { crop: jest.fn(() => context), resize: jest.fn(() => context), renderAsync: async () => ({ saveAsync: async () => ({ uri: 'file:///prepared.jpg' }) }) };
      return context;
    },
  },
}));

// Push: the phone allows notifications and gives a token unless a test says otherwise.
jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 3 },
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => null),
  getPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  requestPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  getDevicePushTokenAsync: jest.fn(async () => ({ type: 'android', data: 'fcm-token-0123456789abcdef' })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponse: jest.fn(() => null),
}));
