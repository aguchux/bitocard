import { Body, Controller, HttpCode, HttpStatus, Injectable, Module, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, Matches } from 'class-validator';
import { Public } from '../auth/caller.js';
import { CheckoutModule } from '../checkout/checkout.module.js';
import { houseStoreId } from '../checkout/house-ids.js';
import { ApiError } from '../common/errors/api-error.js';
import { SkipIdempotency } from '../common/idempotency/idempotency.interceptor.js';
import { CurrentCustomer, type CustomerCaller, CustomerGuard } from '../customers/customer-session.js';
import { PrismaService } from '../database/prisma.service.js';
import { ProductOnly } from '../products/product.js';

/** Hashes one request may check (a phone book is sent in parts). */
export const contactsPerRequest = 1000;
/** Contact numbers one customer may check a UTC day, so the lookup cannot be used to test every number. */
export const contactsPerDay = 3000;

/**
 * The app's contact picker marks which of a customer's contacts are on BitoCard. The app sends only the SHA-256 (hex)
 * of each number in E.164 (`+2348031234567`), never the numbers or names, and gets back the hashes that belong to an
 * active bitocard.com account with that number confirmed. Nothing sent is kept: only how many numbers the customer
 * checked that day, for the limit. Resellers' stores' customers are never matched or told.
 */
@Injectable()
export class ContactsService {
  constructor(private readonly prisma: PrismaService) {}

  async match(caller: CustomerCaller, hashes: string[]) {
    const wanted = [...new Set(hashes.map(hash => hash.toLowerCase()))];
    // Only bitocard.com's own customers, about bitocard.com's own accounts.
    if (caller.customer.storeId !== houseStoreId || !wanted.length) return { object: 'contact_matches' as const, matches: [] as string[] };
    const counted = await this.prisma.$queryRaw<{ numbers: number }[]>`
      INSERT INTO contact_lookup_days (customer_id, day, numbers)
      VALUES (${caller.customer.id}::uuid, (now() AT TIME ZONE 'utc')::date, ${wanted.length})
      ON CONFLICT (customer_id, day) DO UPDATE SET numbers = contact_lookup_days.numbers + EXCLUDED.numbers
      WHERE contact_lookup_days.numbers + EXCLUDED.numbers <= ${contactsPerDay}
      RETURNING numbers`;
    if (!counted.length || counted[0]!.numbers > contactsPerDay) {
      throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limit_error', 'contact_lookup_limit', 'You have checked as many contacts as you can today. Try again tomorrow.');
    }
    const rows = await this.prisma.$queryRaw<{ hash: string }[]>`
      SELECT DISTINCT hash FROM (
        SELECT encode(sha256(convert_to(p.phone, 'UTF8')), 'hex') AS hash
        FROM customer_phones p JOIN customers c ON c.id = p.customer_id
        WHERE p.store_id = ${houseStoreId}::uuid AND c.status = 'active' AND c.deleted_at IS NULL
        UNION ALL
        SELECT encode(sha256(convert_to(c.phone, 'UTF8')), 'hex')
        FROM customers c
        WHERE c.store_id = ${houseStoreId}::uuid AND c.phone IS NOT NULL AND c.phone_verified_at IS NOT NULL AND c.status = 'active' AND c.deleted_at IS NULL
      ) known
      WHERE hash = ANY(${wanted}::text[])`;
    // Yesterday's count is kept for the day's limit; older ones go.
    await this.prisma.contactLookupDay.deleteMany({ where: { customerId: caller.customer.id, day: { lt: new Date(Date.now() - 2 * 86_400_000) } } });
    return { object: 'contact_matches' as const, matches: rows.map(row => row.hash) };
  }
}

class MatchContactsDto {
  @IsArray()
  @ArrayMaxSize(contactsPerRequest)
  @Matches(/^[0-9a-fA-F]{64}$/, { each: true, message: 'hashes must be SHA-256 hashes in hex' })
  hashes: string[];
}

/** bitocard.com's app: which of the customer's contacts are on BitoCard (see `ContactsService`). */
@ApiExcludeController()
@Public()
@ProductOnly('bitocard')
@Controller('store/contacts')
export class ContactsController {
  constructor(private readonly contacts: ContactsService) {}

  @UseGuards(CustomerGuard)
  @Post('match')
  @HttpCode(HttpStatus.OK)
  @SkipIdempotency()
  match(@CurrentCustomer() caller: CustomerCaller, @Body() body: MatchContactsDto) {
    return this.contacts.match(caller, body.hashes);
  }
}

@Module({
  imports: [CheckoutModule],
  controllers: [ContactsController],
  providers: [ContactsService],
})
export class ContactsModule {}
