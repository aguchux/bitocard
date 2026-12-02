// The app's API client: a request refused for the transaction PIN pulls up the PIN sheet (through `recoverPin`) and is
// sent once more with the PIN it gave; a refusal of a PIN typed into the sheet itself is never answered with another.
import { api, ApiError } from '@/lib/api';

// Jest hoists these above the import.
jest.unmock('@/lib/api');
const mockRecover = jest.fn();
let mockPin: string | null = null;
jest.mock('@/lib/transaction-pin', () => ({
  pinRefusals: ['transaction_pin_required', 'transaction_pin_incorrect', 'transaction_pin_setup_required'],
  recoverPin: (...args: unknown[]) => mockRecover(...args),
  activeTransactionPin: () => mockPin,
}));
jest.mock('@/lib/session', () => ({ readSession: async () => 'bcc_session' }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'uuid' }));

const refused = (code: string) => new Response(JSON.stringify({ error: { type: 'permission_error', code, message: 'Enter your transaction PIN to continue.' } }), { status: 403, headers: { 'content-type': 'application/json' } });
const ok = () => new Response(JSON.stringify({ object: 'checkout', id: 'chk_1' }), { status: 201, headers: { 'content-type': 'application/json' } });
const fetchMock = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  mockPin = null;
  global.fetch = fetchMock as unknown as typeof fetch;
});

const pinSent = (call: number) => (fetchMock.mock.calls[call]![1] as { headers: Record<string, string> }).headers['BitoCard-Transaction-PIN'];

test('refused for the PIN: the sheet is asked, then the request goes again with that PIN', async () => {
  fetchMock.mockResolvedValueOnce(refused('transaction_pin_required')).mockResolvedValueOnce(ok());
  mockRecover.mockImplementation(async () => {
    mockPin = '246802';
    return true;
  });
  await expect(api('/v1/store/airtime/sales', { body: { network: 'mtn' } })).resolves.toEqual({ object: 'checkout', id: 'chk_1' });
  expect(mockRecover).toHaveBeenCalledWith('transaction_pin_required');
  expect(pinSent(0)).toBeUndefined();
  expect(pinSent(1)).toBe('246802');
});

test('cancelled in the sheet: the refusal stands and nothing is sent again', async () => {
  fetchMock.mockResolvedValueOnce(refused('transaction_pin_setup_required'));
  mockRecover.mockResolvedValue(false);
  await expect(api('/v1/store/checkouts', { body: {} })).rejects.toBeInstanceOf(ApiError);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('the sheet’s own check of a typed PIN is never answered with another sheet', async () => {
  fetchMock.mockResolvedValueOnce(refused('transaction_pin_incorrect'));
  await expect(api('/v1/store/account/transaction-pin/verify', { body: {}, transactionPin: '111111' })).rejects.toBeInstanceOf(ApiError);
  expect(mockRecover).not.toHaveBeenCalled();
});
