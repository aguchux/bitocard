import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

import { animationsDir, welcomeAnimations } from '../scripts/welcome-animations.ts';

test('the welcome animations on disk are the generated ones (run scripts/welcome-animations.ts after a change)', async () => {
  for (const [name, json] of Object.entries(welcomeAnimations)) {
    const saved = JSON.parse(await readFile(join(animationsDir, `${name}.json`), 'utf8'));
    assert.deepEqual(saved, JSON.parse(JSON.stringify(json)), `${name}.json is stale`);
  }
});

test('each animation is a square 3-second loop of shape layers in valid colours', () => {
  assert.deepEqual(Object.keys(welcomeAnimations), ['welcome-airtime', 'welcome-gift-cards', 'welcome-wallet']);
  for (const animation of Object.values(welcomeAnimations)) {
    assert.equal(animation.fr, 30);
    assert.equal(animation.op - animation.ip, 90);
    assert.equal(animation.w, animation.h);
    assert.ok(animation.layers.length >= 3);
    const layers = animation.layers as { ty: number; ind: number }[];
    assert.ok(layers.every(layer => layer.ty === 4));
    assert.equal(new Set(layers.map(layer => layer.ind)).size, layers.length, 'layer indexes are unique');
    // Every colour is RGBA from 0 to 1 (a 0 to 255 colour would draw white).
    const colours = JSON.stringify(animation).match(/"c":\{"a":0,"k":\[[^\]]*\]/g) ?? [];
    assert.ok(colours.length > 0);
    for (const colour of colours) {
      const values = JSON.parse(colour.slice(colour.indexOf('[')));
      assert.equal(values.length, 4);
      assert.ok(values.every((v: number) => v >= 0 && v <= 1), colour);
    }
  }
});
