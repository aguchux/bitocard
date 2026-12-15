// The nightly catalogue sync: every enabled supplier synced as a tracked run, then each product's supply recorded so
// listed products no supplier offers any more, products that came back and new unlisted ones are tracked.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { adminClient, client, startApp } from './helpers.mjs';
import { fakeReloadly, fakeVtpass } from './fakes.mjs';

let server;
let reloadly;
let vtpass;
let admin;
let prisma;

const cron = job => fetch(`${server.base}/v1/cron/${job}`, { headers: { authorization: 'Bearer cron-secret' } }).then(res => res.json());

async function settled(id) {
  for (let tries = 0; tries < 100; tries++) {
    const run = (await admin.get(`/v1/admin/catalogue-runs/${id}`)).json;
    if (run.status === 'done') return run;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('catalogue run did not finish');
}

before(async () => {
  reloadly = await fakeReloadly();
  vtpass = await fakeVtpass();
  server = await startApp({ env: { ...reloadly.env, ...vtpass.env, CRON_SECRET: 'cron-secret' } });
  admin = await adminClient(server);
  prisma = server.app.get((await import('../dist/database/prisma.service.js')).PrismaService);
  for (const source of ['open_exchange_rates', 'flutterwave']) {
    for (const [currency, rate] of [['NGN', 1500], ['GHS', 15], ['KES', 130]]) {
      await prisma.exchangeRate.create({ data: { currency, source, unitsPerUsd: rate, fetchedAt: new Date(Date.now() + 3600_000) } });
    }
  }
});

after(async () => {
  await server?.close();
  await reloadly?.close();
  await vtpass?.close();
});

describe('nightly catalogue sync', () => {
  test('the nightly job syncs every enabled supplier once a day and records each product’s supply', async () => {
    const job = await cron('catalogue');
    const run = job.result;
    assert.equal(run.object, 'catalogue_run');
    assert.deepEqual([run.trigger, run.status], ['nightly', 'done']);
    const steps = Object.fromEntries(run.steps.map(step => [step.supplier, step]));
    assert.equal(steps.reloadly.status, 'done');
    assert.equal(steps.vtpass.status, 'done');
    assert.ok(steps.vtpass.result.products_created > 0);
    // Enabled but not set up: skipped with why, never a failure.
    assert.equal(steps.africas_talking.status, 'skipped');
    assert.ok(steps.africas_talking.error);
    assert.equal(run.suppliers.failed, 0);
    assert.ok(!steps.stock, 'BitoCard’s own stock is never synced');
    // Products the syncs made are counted as new and unlisted.
    assert.ok(run.summary.new_unlisted > 0);
    assert.equal(run.summary.new_unlisted, run.summary.unlisted_supplied);
    assert.ok(run.changes.new_unlisted.length > 0);
    assert.equal(await prisma.product.count({ where: { supplied: true } }), run.summary.unlisted_supplied);
    const told = await prisma.notification.findFirst({ where: { type: 'admin.catalogue.sync_attention' } });
    assert.match(told.body, /new products? .* not listed/);

    // The same night again: the same run, nothing synced twice.
    const again = (await cron('catalogue')).result;
    assert.equal(again.id, run.id);
    assert.equal(await prisma.catalogueRun.count(), 1);
  });

  test('Run now tracks a listed product no supplier offers, a failed supplier, and the product coming back', async () => {
    const dstv = vtpass.state.variations.dstv.variations;
    const removed = dstv[dstv.length - 1];
    const offer = await prisma.supplierProduct.findFirstOrThrow({ where: { supplierCode: 'vtpass', sku: { contains: removed.variation_code } }, include: { product: true } });
    await prisma.product.update({ where: { id: offer.productId }, data: { listed: true, listedAt: new Date() } });

    dstv.pop();
    reloadly.state.fail = '/topups';
    let run;
    try {
      assert.equal((await client(server.base, { autoIdempotency: true }).post('/v1/admin/catalogue-runs')).status, 401);
      const started = (await admin.post('/v1/admin/catalogue-runs')).json;
      assert.equal(started.trigger, 'admin');
      run = await settled(started.id);
    } finally {
      dstv.push(removed);
      reloadly.state.fail = undefined;
    }
    const steps = Object.fromEntries(run.steps.map(step => [step.supplier, step]));
    assert.equal(steps.reloadly.status, 'failed');
    assert.equal(steps.vtpass.status, 'done');
    assert.ok(run.summary.listed_went_off >= 1);
    assert.ok(run.changes.went_off.some(item => item.key === offer.product.key && item.listed));
    assert.equal(run.own, null, 'resellers’ own catalogues are synced nightly only');
    const product = await prisma.product.findUniqueOrThrow({ where: { id: offer.productId } });
    assert.equal(product.supplied, false);
    assert.ok(product.suppliedChangedAt);
    const told = await prisma.notification.findFirst({ where: { type: 'admin.catalogue.sync_attention', dedupeKey: { contains: run.id } } });
    assert.match(told.body, /reloadly/);
    assert.match(told.body, /listed products? (is|are) no longer offered/);

    // Listed but offered by no supplier, read live by the product list.
    const off = (await admin.get('/v1/admin/products?listed=true&supplied=false')).json;
    assert.ok(off.data.some(item => item.key === offer.product.key && item.supplied === false));
    assert.ok(!(await admin.get('/v1/admin/products?supplied=true')).json.data.some(item => item.key === offer.product.key));

    // Back again on the next run.
    const next = await settled((await admin.post('/v1/admin/catalogue-runs')).json.id);
    assert.ok(next.changes.came_back.some(item => item.key === offer.product.key));
    assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: offer.productId } })).supplied, true);

    const list = (await admin.get('/v1/admin/catalogue-runs')).json;
    assert.equal(list.data[0].id, next.id);
    assert.equal(list.data.length, 3);
    const audit = await prisma.auditLog.count({ where: { action: 'catalogue.sync_started' } });
    assert.equal(audit, 2);
  });

  test('a supplier step left by a stopped worker is taken again once its lease ends', async () => {
    const run = await prisma.catalogueRun.create({
      data: { trigger: 'admin', steps: { create: [{ supplierCode: 'vtpass', status: 'running', claimedAt: new Date(Date.now() - 21 * 60_000) }] } },
    });
    await cron('supplier-sync');
    const after = (await admin.get(`/v1/admin/catalogue-runs/${run.id}`)).json;
    assert.equal(after.status, 'done');
    assert.equal(after.steps[0].status, 'done');
  });
});
