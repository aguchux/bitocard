import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error.js';
import type { CustomerWithStore } from '../customers/customers.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { checkDocument, maxDocumentBytes } from '../kyc/files.js';
import { MediaStorage } from '../media/storage.js';

export type BackgroundUpload = { buffer: Buffer; mimetype: string; size: number };

/** The card is 1200 × 630 (1.91:1): a banner is drawn over it edge to edge, cropped to fit. */
export const giftBackgroundSize = { width: 1200, height: 630 } as const;
/** The least a banner may be, so it is not blurred across the card. */
export const giftBackgroundMin = { width: 600, height: 315 } as const;
/** Uploads a customer may make a day (each is a public file). */
export const giftBackgroundsPerDay = 20;

const invalid = (message: string, code = 'parameter_invalid') => new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', code, message, 'file');

/**
 * Bitocard Gift banners: a sender's own picture behind their gift's card (an event, an idea, a promotion). Uploaded through
 * the API (checked from its bytes, its metadata removed, so no location leaves the phone), stored public, as anyone with
 * the gift's link sees it, then named by the gift (`background_id`) when it is sent: only by the customer who uploaded it.
 */
@Injectable()
export class GiftBackgroundsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: MediaStorage,
  ) {}

  async upload(customer: CustomerWithStore, file: BackgroundUpload | undefined) {
    if (!this.storage.configured()) throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'storage_not_configured', 'Banners cannot be added yet. Send the gift without one, or try again later.');
    if (!file) throw invalid('Choose a picture.', 'parameter_missing');
    if (file.size > maxDocumentBytes) throw invalid('A banner can be at most 4 MB.', 'file_too_large');
    const checked = checkDocument(file.buffer, file.mimetype, false);
    if ('problem' in checked) throw invalid(checked.problem, 'file_invalid');
    if (checked.width === null || checked.height === null || checked.width < giftBackgroundMin.width || checked.height < giftBackgroundMin.height) {
      throw invalid(`A banner needs to be at least ${giftBackgroundMin.width} × ${giftBackgroundMin.height} pixels (best ${giftBackgroundSize.width} × ${giftBackgroundSize.height}).`, 'banner_too_small');
    }
    const today = await this.prisma.giftBackground.count({ where: { customerId: customer.id, createdAt: { gte: new Date(Date.now() - 86_400_000) } } });
    if (today >= giftBackgroundsPerDay) throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limit_error', 'banner_limit', 'You have added as many banners as you can today. Use one you added, or try again tomorrow.', 'file');
    const id = randomUUID();
    const key = this.storage.key(`gifts/backgrounds/${customer.id}`, `${id}.${checked.contentType === 'image/png' ? 'png' : 'jpg'}`);
    const url = await this.storage.putPublic(key, checked.bytes, checked.contentType);
    const row = await this.prisma.giftBackground.create({ data: { id, customerId: customer.id, storageKey: key, url, width: checked.width, height: checked.height } });
    return present(row);
  }

  /** The banner's address, when it is this customer's own upload; anything else is unknown. */
  async urlFor(customer: { id: string }, id: string | undefined) {
    if (!id) return null;
    const row = await this.prisma.giftBackground.findFirst({ where: { id, customerId: customer.id }, select: { url: true } });
    if (!row) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'resource_missing', 'No such banner. Add it again.', 'background_id');
    return row.url;
  }
}

const present = (row: { id: string; url: string; width: number; height: number }) => ({ object: 'gift_background' as const, id: row.id, url: row.url, width: row.width, height: row.height });
