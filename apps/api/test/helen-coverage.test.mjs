// Every table in BitoCard's database is either read by one of Helen's index sources or left out with a reason
// (`src/helen/coverage.ts`), so a migration that adds a table has to decide which.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const { coverage, indexedModels, notIndexed } = await import('../dist/helen/coverage.js');
const { recordSources } = await import('../dist/helen/sources.js');

const schema = readFileSync(new URL('../prisma/schema.prisma', import.meta.url), 'utf8');
const models = [...schema.matchAll(/^model (\w+) \{/gm)].map(match => match[1]);

test('every model is indexed or left out with a reason', () => {
  const report = coverage(models);
  assert.deepEqual(report.unclassified, [], `Add these to Helen's sources or to notIndexed in src/helen/coverage.ts: ${report.unclassified.join(', ')}`);
  assert.equal(report.tables, models.length);
});

test('nothing is both indexed and left out, and nothing listed is gone from the schema', () => {
  const indexed = indexedModels();
  for (const model of Object.keys(notIndexed)) {
    assert.ok(!indexed.has(model), `${model} is indexed and also listed as left out`);
    assert.ok(models.includes(model), `${model} is no longer in the schema: remove it from notIndexed`);
  }
  for (const model of indexed.keys()) assert.ok(models.includes(model), `a source reads ${model}, which is not in the schema`);
});

test('each source has its own kind', () => {
  const kinds = recordSources.map(source => source.kind);
  assert.equal(new Set(kinds).size, kinds.length);
});
