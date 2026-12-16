import type { Product } from './product.js';

/**
 * Scheduled jobs that belong to one product (docs/UDOZO_SPINOFF_PLAN.md); every other job runs on both instances, each
 * on its own database. `cron.json` names the same owner on each (`product`), so each instance's scheduler calls only
 * its own jobs, and the API refuses the other product's (`test/scheduler.test.mjs` checks they agree).
 */
export const jobOwners: Readonly<Record<string, Product>> = {
  checkout: 'bitocard',
  orders: 'bitocard',
  catalogue: 'bitocard',
  'supplier-sync': 'bitocard',
  'supplier-webhooks': 'bitocard',
  cards: 'bitocard',
  'card-reconciliation': 'bitocard',
  vpn: 'bitocard',
  'vpn-reconcile': 'bitocard',
  'gift-card-sales': 'bitocard',
  airtime: 'bitocard',
  'bank-deposits': 'bitocard',
  gifts: 'bitocard',
  helen: 'bitocard',
  'helen-watch': 'bitocard',
  'email-domains': 'bitocard',
  'email-domain-accounts': 'bitocard',
  'human-check': 'bitocard',
  classifieds: 'udozo',
};

/** Whether a job runs on this product's instance. */
export const jobRunsFor = (job: string, product: Product) => (jobOwners[job] ?? product) === product;
