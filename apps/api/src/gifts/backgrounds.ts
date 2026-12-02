import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error.js';
import type { CustomerWithStore } from '../customers/customers.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { checkDocument } from '../kyc/files.js';
import { MediaStorage } from '../media/storage.js';

export type BackgroundUpload = { buffer: Buffer; mimetype: string; size: number };

/** The card is 1200 × 630: a banner is a 630 × 630 square on its right edge, fading into the card's colour. */
export const giftBackgroundSize = { width: 630, height: 630 } as const;
/**
 * A banner's most: 1 MB and 1600 pixels on its longest side. The card (and its link preview) carries the banner, and
 * WhatsApp shows no full card for a preview over about 300 KB: the apps send a 630 × 630 square of about 150 KB, so these limits only stop what never went through them.
 */
export const giftBackgroundMaxBytes = 1024 * 1024;
export const giftBackgroundMaxEdge = 1600;
/** The least a banner may be, so it is not blurred across the card. */
export const giftBackgroundMin = { width: 315, height: 315 } as const;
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
    this.requireStorage();
    if (!file) throw invalid('Choose a picture.', 'parameter_missing');
    return this.store(customer, file.buffer, file.mimetype, file.size);
  }

  private requireStorage() {
    if (!this.storage.configured()) throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'storage_not_configured', 'Banners cannot be added yet. Send the gift without one, or try again later.');
  }

  /** Where a customer's signed upload waits: private, named after them and the upload, so only they can complete it. */
  private stagingKey(customerId: string, uploadId: string) {
    return this.storage.stagingKey(`gift-background-${customerId}-${uploadId}`);
  }

  /**
   * A signed upload (the app's way: its native uploader PUTs the file straight to storage, never through a JavaScript
   * form): a link to a private staging object for exactly this type and size, for 10 minutes. Nothing is public until
   * `complete` has checked it.
   */
  async startUpload(customer: CustomerWithStore, input: { content_type: string; size: number }) {
    this.requireStorage();
    if (input.size > giftBackgroundMaxBytes) throw invalid('A banner can be at most 1 MB. Use a smaller picture.', 'file_too_large');
    const uploadId = randomUUID();
    const link = this.storage.presignUpload(this.stagingKey(customer.id, uploadId), input.content_type, input.size);
    return { object: 'gift_background_upload' as const, id: uploadId, upload: link };
  }

  /** The signed upload arrived: read it back, check it exactly as a sent file, store it public, remove the staging copy. */
  async completeUpload(customer: CustomerWithStore, uploadId: string) {
    this.requireStorage();
    const key = this.stagingKey(customer.id, uploadId);
    const head = await this.storage.head(key);
    if (!head) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'The picture has not arrived. Choose it again.', 'id');
    if (head.size > giftBackgroundMaxBytes) {
      await this.storage.remove(key);
      throw invalid('A banner can be at most 1 MB. Use a smaller picture.', 'file_too_large');
    }
    const bytes = await this.storage.read(key, head.size);
    try {
      return await this.store(customer, bytes, head.contentType, head.size);
    } finally {
      await this.storage.remove(key).catch(() => undefined);
    }
  }

  private async store(customer: CustomerWithStore, buffer: Buffer, mimetype: string, size: number) {
    if (size > giftBackgroundMaxBytes) throw invalid('A banner can be at most 1 MB. Use a smaller picture.', 'file_too_large');
    const checked = checkDocument(buffer, mimetype, false);
    if ('problem' in checked) throw invalid(checked.problem, 'file_invalid');
    if (checked.width === null || checked.height === null || checked.width < giftBackgroundMin.width || checked.height < giftBackgroundMin.height) {
      throw invalid(`A banner needs to be at least ${giftBackgroundMin.width} × ${giftBackgroundMin.height} pixels (best ${giftBackgroundSize.width} × ${giftBackgroundSize.height}).`, 'banner_too_small');
    }
    if (Math.max(checked.width, checked.height) > giftBackgroundMaxEdge) {
      throw invalid(`A banner can be at most ${giftBackgroundMaxEdge} pixels on its longest side (best ${giftBackgroundSize.width} × ${giftBackgroundSize.height}).`, 'banner_too_large');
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
