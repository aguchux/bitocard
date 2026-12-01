/**
 * Africa's Talking's SMS API, read without trusting more than it says: its send reply, its delivery reports and its
 * balance. Shared by `SmsService`, the delivery report webhook and Settings > Integrations' Test connection.
 */

/** Per-recipient codes that mean the message was taken: Processed, Sent and Queued. Anything else is a refusal. */
export const acceptedStatusCodes = new Set([100, 101, 102]);

/** What each refusal means, in words an admin can act on. */
const refusals: Record<number, string> = {
  401: 'held for a risk check by Africa’s Talking',
  402: 'the sender ID is not approved for this account',
  403: 'the number is not valid',
  404: 'the number type is not supported',
  405: 'the SMS balance is too low',
  406: 'the number has blocked messages from this sender',
  407: 'no route to this network',
  409: 'the number is on the do-not-disturb list (use a sender ID registered for transactional messages)',
  500: 'Africa’s Talking had an internal error',
  501: 'the network gateway failed',
  502: 'the network gateway refused it',
};

export type AfricasTalkingRecipient = { statusCode?: number; status?: string; messageId?: string; number?: string; cost?: string };
export type AfricasTalkingReply = { SMSMessageData?: { Message?: string; Recipients?: AfricasTalkingRecipient[] } };

/** The recipient Africa's Talking took the message for, or an Error saying why it was refused. */
export function acceptedRecipient(result: AfricasTalkingReply): AfricasTalkingRecipient {
  const recipients = result.SMSMessageData?.Recipients ?? [];
  const accepted = recipients.find(recipient => recipient.statusCode !== undefined && acceptedStatusCodes.has(recipient.statusCode));
  if (accepted) return accepted;
  const reasons = recipients.map(recipient => {
    const meaning = recipient.statusCode !== undefined ? refusals[recipient.statusCode] : undefined;
    return [recipient.status, meaning].filter(Boolean).join(': ') || `status ${recipient.statusCode ?? 'unknown'}`;
  });
  throw new Error(`Africa's Talking rejected the SMS: ${reasons.join(', ') || result.SMSMessageData?.Message || 'no recipients'}`);
}

/** A number shown in logs: its country code and last four digits only. */
export function maskNumber(phone: string | undefined | null) {
  if (!phone) return null;
  const digits = phone.replace(/[^\d+]/g, '');
  return digits.length > 7 ? `${digits.slice(0, 4)}…${digits.slice(-4)}` : '…';
}

/** Final delivery report statuses that mean the text never reached the phone. */
const failedStatuses = new Set(['Rejected', 'Failed', 'AbsentSubscriber', 'Expired']);

export type SmsDeliveryReport = { id: string; status: string; failed: boolean; phone: string | null; network: string | null; failureReason: string | null; retryCount: number | null };

/** A delivery report (a form, or JSON), or null when the body names no message. */
export function smsDeliveryReport(raw: Buffer | string): SmsDeliveryReport | null {
  const text = raw.toString();
  let fields: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(text);
    fields = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    fields = Object.fromEntries(new URLSearchParams(text));
  }
  const read = (key: string) => (typeof fields[key] === 'string' || typeof fields[key] === 'number' ? String(fields[key]).trim() : '');
  const id = read('id');
  const status = read('status');
  if (!id || !status) return null;
  const retries = Number.parseInt(read('retryCount'), 10);
  return {
    id,
    status,
    failed: failedStatuses.has(status),
    phone: read('phoneNumber') || null,
    network: read('networkCode') || null,
    failureReason: read('failureReason') || null,
    retryCount: Number.isFinite(retries) ? retries : null,
  };
}

/** Africa's Talking's address for an account: the one set in Settings, else the sandbox's for `sandbox`, else live. */
export function africasTalkingBase(username: string, url: string | undefined | null) {
  return (url ?? (username === 'sandbox' ? 'https://api.sandbox.africastalking.com' : 'https://api.africastalking.com')).replace(/\/+$/, '');
}

/** Test connection: the account's balance, which needs a working username and API key and sends nothing. */
export async function africasTalkingBalance(username: string, apiKey: string, url: string | undefined | null) {
  const response = await fetch(`${africasTalkingBase(username, url)}/version1/user?username=${encodeURIComponent(username)}`, {
    headers: { accept: 'application/json', apiKey },
    signal: AbortSignal.timeout(10_000),
  });
  const reply = await response.text();
  if (response.status === 401 || response.status === 403) throw Object.assign(new Error(`the username or API key was refused: ${reply.slice(0, 120)}`), { definite: true });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${reply.slice(0, 120)}`);
  let balance: unknown;
  try {
    balance = (JSON.parse(reply) as { UserData?: { balance?: unknown } }).UserData?.balance;
  } catch {
    throw new Error(`an unreadable reply: ${reply.slice(0, 120)}`);
  }
  if (typeof balance !== 'string') throw new Error('no balance in its reply');
  return balance;
}
