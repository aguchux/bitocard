import { createHmac } from 'node:crypto';
import type { AppConfig } from '../config/config.js';

/** An address's fingerprint in `blocked_emails` (keyed with ENCRYPTION_KEY, so the table never holds addresses). */
export function blockedEmailHash(config: Pick<AppConfig, 'ENCRYPTION_KEY'>, email: string) {
  return createHmac('sha256', config.ENCRYPTION_KEY ?? '').update(`blocked-email:${email.trim().toLowerCase()}`).digest('hex');
}
