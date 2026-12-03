import type { PrismaService } from './prisma.service.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What was typed in a list's search box: trimmed and capped, or undefined when there is nothing to search. */
export function searchWords(q: string | undefined | null): string | undefined {
  const words = q?.trim().slice(0, 100);
  return words ? words : undefined;
}

/** A case-insensitive "contains" for Prisma. */
export const like = (q: string) => ({ contains: q, mode: 'insensitive' as const });

/** The record's own id, when what was typed is one. */
export const asUuid = (q: string) => (uuidPattern.test(q) ? q.toLowerCase() : undefined);

/** The number in a reference such as `T-000123`, `t123` or `123`. */
export function referenceNumber(q: string, prefix: string): number | undefined {
  const match = new RegExp(`^(?:${prefix}[-\\s]?)?0*(\\d{1,9})$`, 'i').exec(q.replace(/\s+/g, ''));
  return match ? Number(match[1]) : undefined;
}

/** People (admins and resellers' staff) whose name or email holds the words: at most 200 ids. */
export async function userIdsMatching(prisma: PrismaService, q: string, realm?: 'admin' | 'reseller') {
  const users = await prisma.user.findMany({ where: { ...(realm ? { realm } : {}), OR: [{ email: like(q) }, { name: like(q) }] }, select: { id: true }, take: 200 });
  return users.map(user => user.id);
}

/** Store customers whose name, email or phone holds the words (one reseller's stores' only, when named): at most 200 ids. */
export async function customerIdsMatching(prisma: PrismaService, q: string, resellerId?: string) {
  const customers = await prisma.customer.findMany({
    where: { ...(resellerId ? { store: { resellerId } } : {}), OR: [{ email: like(q) }, { name: like(q) }, { phone: like(q) }] },
    select: { id: true },
    take: 200,
  });
  return customers.map(customer => customer.id);
}

/** Reseller accounts whose business name holds the words: at most 200 ids. */
export async function resellerIdsMatching(prisma: PrismaService, q: string) {
  const resellers = await prisma.reseller.findMany({ where: { name: like(q) }, select: { id: true }, take: 200 });
  return resellers.map(reseller => reseller.id);
}
