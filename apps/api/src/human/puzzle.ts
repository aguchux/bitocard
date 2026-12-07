import { randomInt } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';

/** The code's picture, in pixels, and how many characters it has. */
export const puzzle = { width: 240, height: 80, length: 5 } as const;

/**
 * The characters a code is made of: capitals and digits, leaving out the ones people mix up when written by hand or
 * drawn bent (0 and O, 1, I and L, 2 and Z, 5 and S, 6 and G, 8 and B, U and V, Q).
 */
export const codeAlphabet = 'ACDEFHJKMNPRTWXY345679';

type Rgba = Uint8ClampedArray;

/** A minimal PNG (8-bit RGBA, no filter) from raw pixels: enough to show a picture whose answer is never in text. */
export function png(width: number, height: number, pixels: Rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(pixels.buffer, pixels.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Each character of the alphabet as 5 × 7 dots, a row a string. */
const glyphs: Record<string, string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '10001', '11001', '10101', '10011', '10001', '10001'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  '3': ['11111', '00010', '00100', '00010', '00001', '10001', '01110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
};

const dot = (char: string, u: number, v: number) => {
  const col = Math.floor(u);
  const row = Math.floor(v);
  return row >= 0 && row < 7 && col >= 0 && col < 5 && glyphs[char]![row]![col] === '1';
};

/** A random code from the alphabet. */
export function randomCode(length: number = puzzle.length) {
  return Array.from({ length }, () => codeAlphabet[randomInt(0, codeAlphabet.length)]!).join('');
}

/** What a person typed, as it is compared: capitals, no spaces or dashes. */
export function normaliseCode(typed: string) {
  return typed.toUpperCase().replace(/[\s-]/g, '');
}

/**
 * A new code and its picture: a light, speckled background, each character bent, turned, sized and coloured on its own
 * along a wave, with a few lines through them. Only the picture's pixels say what the code is: it is kept by the API.
 */
export function makePuzzle(code = randomCode()) {
  const { width, height } = puzzle;
  const pixels: Rgba = new Uint8ClampedArray(width * height * 4);
  const paint = (x: number, y: number, colour: number[], alpha = 1) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = (Math.floor(y) * width + Math.floor(x)) * 4;
    for (let c = 0; c < 3; c++) pixels[i + c] = pixels[i + c]! * (1 - alpha) + colour[c]! * alpha;
  };

  // A light background, so the dark characters read easily.
  const light = () => [randomInt(215, 250), randomInt(215, 250), randomInt(215, 250)];
  const [from, to] = [light(), light()];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = x / width;
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) pixels[i + c] = from[c]! + (to[c]! - from[c]!) * t + randomInt(-12, 13);
      pixels[i + 3] = 255;
    }
  }

  // The characters, along a gentle wave across the picture.
  const amplitude = randomInt(3, 7);
  const period = randomInt(28, 46);
  const phase = randomInt(0, 628) / 100;
  const step = (width - 24) / code.length;
  for (let n = 0; n < code.length; n++) {
    const char = code[n]!;
    const scale = randomInt(62, 78) / 10; // pixels a dot
    const angle = randomInt(-30, 31) / 100;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const cx = 12 + step * (n + 0.5) + randomInt(-3, 4);
    const cy = height / 2 + randomInt(-5, 6);
    const ink = [randomInt(10, 90), randomInt(10, 70), randomInt(40, 120)];
    const reach = Math.ceil(scale * 4.6);
    for (let y = Math.floor(cy - reach); y <= cy + reach; y++) {
      for (let x = Math.floor(cx - reach); x <= cx + reach; x++) {
        const wave = amplitude * Math.sin(x / period + phase);
        const [dx, dy] = [x - cx, y - wave - cy];
        // Turned back into the glyph's own square, then read off its dots.
        const u = (dx * cos + dy * sin) / scale + 2.5;
        const v = (-dx * sin + dy * cos) / scale + 3.5;
        if (dot(char, u, v)) paint(x, y, ink);
      }
    }
  }

  // Lines and speckles through it all, so the characters cannot simply be cut apart and read.
  for (let n = 0; n < 4; n++) {
    const colour = [randomInt(40, 180), randomInt(40, 180), randomInt(40, 180)];
    const [y0, rise, bend, freq] = [randomInt(10, height - 10), randomInt(-30, 31), randomInt(4, 14), randomInt(20, 60)];
    for (let x = 0; x < width; x++) {
      const y = y0 + (rise * x) / width + bend * Math.sin(x / freq);
      paint(x, y, colour, 0.7);
      paint(x, y + 1, colour, 0.5);
    }
  }
  for (let n = 0; n < 400; n++) {
    paint(randomInt(0, width), randomInt(0, height), [randomInt(0, 200), randomInt(0, 200), randomInt(0, 200)], 0.6);
  }
  return { code, image: png(width, height, pixels) };
}
