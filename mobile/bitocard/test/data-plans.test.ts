// Data plans grouped by how long they last, read from the names suppliers give them.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { groupPlans, planDays, planGroupOf } from '../src/lib/data-plans.ts';

test('the length is read from the plan name, however the supplier writes it', () => {
  assert.equal(planDays('MTN 110MB data, 1 day'), 1);
  assert.equal(planDays('MTN 1.5GB data, 7 days'), 7);
  assert.equal(planDays('MTN N100 100MB - 24 hrs'), 1);
  assert.equal(planDays('Airtel 1.5GB 30-Days'), 30);
  assert.equal(planDays('Glo 2GB 2 weeks'), 14);
  assert.equal(planDays('MTN 200GB 3 Months'), 90);
  assert.equal(planDays('Smile 1TB 1 year'), 365);
  assert.equal(planDays('9mobile Monthly 4.5GB'), 30);
  assert.equal(planDays('MTN Night plan 1GB'), 1);
  assert.equal(planDays('MTN 1GB SME'), null);
});

test('lengths fall into Daily, Weekly, Monthly, 90-day and longer groups', () => {
  assert.equal(planGroupOf(1), 'daily');
  assert.equal(planGroupOf(1 / 24), 'daily');
  assert.equal(planGroupOf(3), 'days');
  assert.equal(planGroupOf(7), 'weekly');
  assert.equal(planGroupOf(14), 'weekly');
  assert.equal(planGroupOf(30), 'monthly');
  assert.equal(planGroupOf(90), 'quarterly');
  assert.equal(planGroupOf(180), 'half_year');
  assert.equal(planGroupOf(365), 'yearly');
  assert.equal(planGroupOf(null), 'other');
});

test('groups come shortest first, each with its plans cheapest first', () => {
  const plans = [
    { name: 'MTN 12.5GB data, 30 days', from: 550000 },
    { name: 'MTN 110MB data, 1 day', from: 10000 },
    { name: 'MTN 1.5GB data, 7 days', from: 100000 },
    { name: 'MTN 1.8GB data, 30 days', from: 150000 },
    { name: 'MTN 500MB data, 1 day', from: 35000 },
    { name: 'MTN 1GB SME', from: 30000 },
  ];
  const groups = groupPlans(plans);
  assert.deepEqual(groups.map(group => group.label), ['Daily plans', 'Weekly plans', 'Monthly plans', 'Other plans']);
  assert.deepEqual(groups[2].plans.map(plan => plan.from), [150000, 550000]);
  assert.equal(groups[0].from, 10000);
});
