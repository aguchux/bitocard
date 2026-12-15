/**
 * The welcome slides' Lottie animations, drawn here in BitoCard's colours rather than taken from a stock library (no
 * outside artwork, so nothing to license). Each is a 400 × 400, 3-second loop of plain shape layers, made for the navy
 * welcome page. Run `node --experimental-strip-types scripts/welcome-animations.ts` after changing a scene: it writes
 * `assets/lottie/welcome-*.json`, and `test/welcome-animations.test.ts` fails while those files are stale.
 */
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

type Vec = number[];
type Frame = [time: number, value: number | Vec];
type Prop = { a: 0; k: number | Vec } | { a: 1; k: unknown[] };

const frames = 90;
const size = 400;

/** Colours as Lottie wants them (0 to 1). */
const rgb = (hex: string): Vec => [0, 2, 4].map(i => Math.round((parseInt(hex.slice(1 + i, 3 + i), 16) / 255) * 1000) / 1000).concat(1);
const white = rgb('#ffffff');
const navy = rgb('#070f4c');
const navyLifted = rgb('#2f3da0');
const pink = rgb('#ff2382');
const pinkSoft = rgb('#ffe4ef');
const gold = rgb('#ffc94d');
const goldDeep = rgb('#e09b12');

const fixed = (k: number | Vec): Prop => ({ a: 0, k });
const asArray = (value: number | Vec): Vec => (typeof value === 'number' ? [value] : value);
const ease = (value: Vec, n: number) => value.map(() => n);

/** An eased (in and out) animated value through its keyframes; held before the first and after the last. */
function moving(keys: Frame[]): Prop {
  return {
    a: 1,
    k: keys.map(([t, value], i) => {
      const s = asArray(value);
      return i === keys.length - 1 ? { t, s } : { t, s, o: { x: ease(s, 0.42), y: ease(s, 0) }, i: { x: ease(s, 0.58), y: ease(s, 1) } };
    }),
  };
}

const prop = (value: number | Vec | Prop): Prop => (typeof value === 'object' && !Array.isArray(value) ? value : fixed(value));

type Transform = { p?: Vec | Prop; s?: Vec | Prop; r?: number | Prop; o?: number | Prop };

const transform = ({ p = [0, 0], s = [100, 100], r = 0, o = 100 }: Transform) => ({
  ty: 'tr',
  p: prop(p),
  a: fixed([0, 0]),
  s: prop(s),
  r: prop(r),
  o: prop(o),
  sk: fixed(0),
  sa: fixed(0),
});

const rect = (w: number, h: number, radius: number, at: Vec = [0, 0]) => ({ ty: 'rc', d: 1, s: fixed([w, h]), p: fixed(at), r: fixed(radius) });
const ellipse = (w: number, h: number, at: Vec = [0, 0]) => ({ ty: 'el', d: 1, s: fixed([w, h]), p: fixed(at) });
const sparkle = (outer: number) => ({ ty: 'sr', sy: 1, d: 1, pt: fixed(4), p: fixed([0, 0]), r: fixed(0), ir: fixed(outer * 0.32), is: fixed(0), or: fixed(outer), os: fixed(0) });
const fill = (color: Vec, opacity = 100) => ({ ty: 'fl', c: fixed(color), o: fixed(opacity), r: 1, bm: 0 });
const stroke = (color: Vec, width: number, opacity = 100) => ({ ty: 'st', c: fixed(color), o: fixed(opacity), w: fixed(width), lc: 2, lj: 2, ml: 4, bm: 0 });

/** A group of one shape with its paint, placed by its own transform. */
const group = (nm: string, shape: object, paint: object[], at: Transform = {}) => ({ ty: 'gr', nm, it: [shape, ...paint, transform(at)] });

let index = 0;
/** A shape layer: its groups, moved as one by the layer's transform (position in the 400 × 400 frame). */
function layer(nm: string, shapes: object[], at: Transform = {}) {
  const t = transform(at);
  const ks = { o: t.o, r: t.r, p: prop(at.p ?? [size / 2, size / 2, 0]), a: fixed([0, 0, 0]), s: prop(at.s ?? [100, 100, 100]) };
  index += 1;
  return { ddd: 0, ind: index, ty: 4, nm, sr: 1, ks, ao: 0, shapes, ip: 0, op: frames, st: 0, bm: 0 };
}

function animation(nm: string, layers: object[]) {
  index = 0;
  // Layers are listed top first.
  return { v: '5.7.4', fr: 30, ip: 0, op: frames, w: size, h: size, nm, ddd: 0, assets: [], layers };
}

/** The soft halo breathing behind every scene. */
const halo = () =>
  layer('Halo', [group('Halo', ellipse(300, 300), [fill(white, 8)])], {
    s: moving([[0, [94, 94, 100]], [45, [102, 102, 100]], [90, [94, 94, 100]]]),
  });

/** Slide 1, airtime and data: a phone bobbing, its signal bars filling one by one, ripples going out from it. */
function airtime() {
  const bars = [0, 1, 2, 3].map(i =>
    group(`Bar ${i + 1}`, rect(14, 18 + i * 14, 4), [fill(pink)], {
      p: [-27 + i * 18, 52 - i * 7],
      o: moving([[0, 25], [8 + i * 10, 25], [16 + i * 10, 100], [70, 100], [84, 25]]),
    }),
  );
  const ripples = [0, 22, 45].map((start, i) =>
    layer(`Ripple ${i + 1}`, [group('Ring', ellipse(100, 100), [stroke(pink, 6)])], {
      p: [272, 118, 0],
      s: moving([[start, [30, 30, 100]], [start + 45, [130, 130, 100]]]),
      o: moving([[start, 0], [start + 4, 90], [start + 45, 0]]),
    }),
  );
  const bob = moving([[0, [190, 222, 0]], [45, [190, 210, 0]], [90, [190, 222, 0]]]);
  return animation('Welcome: airtime and data', [
    layer('Phone', [
      group('Speaker', rect(36, 6, 3, [0, -98]), [fill(navyLifted)]),
      ...bars,
      group('Screen', rect(110, 176, 14, [0, 4]), [fill(navy)]),
      group('Body', rect(134, 230, 26), [fill(white)]),
    ], { p: bob }),
    ...ripples,
    halo(),
  ]);
}

/** Slide 2, gift cards: a pink card rocking over a second one, with sparkles coming and going. */
function giftCards() {
  const sparkles = ([[300, 110, 0], [92, 150, 30], [310, 290, 60]] as const).map(([x, y, start], i) =>
    layer(`Sparkle ${i + 1}`, [group('Star', sparkle(18), [fill(i === 1 ? white : gold)])], {
      p: [x, y, 0],
      s: moving([[start, [0, 0, 100]], [start + 15, [100, 100, 100]], [start + 30, [0, 0, 100]]]),
      r: moving([[start, 0], [start + 30, 90]]),
    }),
  );
  return animation('Welcome: gift cards', [
    ...sparkles,
    layer('Card', [
      group('Bow knot', ellipse(18, 18, [62, -38]), [fill(white)]),
      group('Bow left', ellipse(30, 20, [46, -42]), [fill(white, 90)]),
      group('Bow right', ellipse(30, 20, [78, -42]), [fill(white, 90)]),
      group('Ribbon', rect(14, 140, 0, [62, 0]), [fill(white, 85)]),
      group('Chip', rect(36, 26, 6, [-62, 4]), [fill(gold)]),
      group('Name', rect(70, 10, 5, [-47, 42]), [fill(white, 70)]),
      group('Face', rect(220, 140, 18), [fill(pink)]),
    ], {
      p: moving([[0, [200, 210, 0]], [45, [200, 198, 0]], [90, [200, 210, 0]]]),
      r: moving([[0, -7], [45, 3], [90, -7]]),
    }),
    layer('Card behind', [group('Back', rect(220, 140, 18), [fill(pinkSoft, 35)])], {
      p: [214, 186, 0],
      r: moving([[0, 9], [45, 14], [90, 9]]),
    }),
    halo(),
  ]);
}

/** Slide 3, one wallet: coins turning as they drop into an open wallet. */
function wallet() {
  const coins = [0, 25, 50].map((start, i) => {
    const x = 176 + i * 24;
    return layer(`Coin ${i + 1}`, [
      group('Mark', rect(8, 22, 3), [fill(goldDeep)]),
      group('Rim', ellipse(44, 44), [stroke(goldDeep, 4)]),
      group('Coin', ellipse(56, 56), [fill(gold)]),
    ], {
      p: moving([[start, [x, 40, 0]], [start + 34, [x, 210, 0]]]),
      s: moving([[start, [100, 100, 100]], [start + 12, [30, 100, 100]], [start + 24, [100, 100, 100]]]),
      o: moving(start === 0 ? [[0, 0], [6, 100], [34, 100], [40, 0]] : [[0, 0], [start, 0], [start + 6, 100], [start + 34, 100], [start + 40, 0]]),
    });
  });
  return animation('Welcome: one wallet', [
    layer('Wallet front', [
      group('Clasp dot', ellipse(10, 10, [86, 0]), [fill(white)]),
      group('Clasp', rect(56, 36, 18, [80, 0]), [fill(navy)]),
      group('Flap', rect(220, 46, 20, [0, -54]), [fill(pink)]),
      group('Body', rect(220, 150, 22), [fill(white)]),
    ], { p: moving([[0, [200, 268, 0]], [36, [200, 268, 0]], [42, [200, 274, 0]], [50, [200, 268, 0]]]) }),
    ...coins,
    layer('Wallet back', [group('Inside', rect(204, 40, 14), [fill(navyLifted)])], { p: [200, 202, 0] }),
    halo(),
  ]);
}

export const welcomeAnimations = { 'welcome-airtime': airtime(), 'welcome-gift-cards': giftCards(), 'welcome-wallet': wallet() };

export const animationsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'lottie');

export async function writeWelcomeAnimations(dir = animationsDir) {
  await mkdir(dir, { recursive: true });
  for (const [name, json] of Object.entries(welcomeAnimations)) await writeFile(join(dir, `${name}.json`), `${JSON.stringify(json)}\n`);
}

const ranDirectly = process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (ranDirectly) await writeWelcomeAnimations();
