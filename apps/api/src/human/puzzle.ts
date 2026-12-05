import { randomInt } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';

/** The puzzle's picture and its piece, in pixels. */
export const puzzle = { width: 300, height: 160, piece: 52 } as const;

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

/** Whether a point of the piece's box is inside the piece: a rounded square with a round tab on its right. */
export function inPiece(x: number, y: number) {
  const size = 40;
  const top = 6;
  const square = x >= 0 && x < size && y >= top && y < top + size;
  const tab = (x - size) ** 2 + (y - (top + size / 2)) ** 2 <= 8 ** 2;
  return square || tab;
}

const edge = (x: number, y: number) => inPiece(x, y) && (!inPiece(x - 2, y) || !inPiece(x + 2, y) || !inPiece(x, y - 2) || !inPiece(x, y + 2));

/**
 * A new puzzle: a random picture (a colour gradient under soft circles) with a piece-shaped gap at a random place, and
 * the piece cut from where the gap is. Only the picture's pixels say where the gap is: its position is kept by the API.
 */
export function makePuzzle() {
  const { width, height, piece } = puzzle;
  const pixels: Rgba = new Uint8ClampedArray(width * height * 4);
  const hue = () => [randomInt(40, 220), randomInt(40, 220), randomInt(40, 220)];
  const [from, to] = [hue(), hue()];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = (x / width + y / height) / 2;
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) pixels[i + c] = from[c]! + (to[c]! - from[c]!) * t + randomInt(-10, 11);
      pixels[i + 3] = 255;
    }
  }
  for (let n = 0; n < 22; n++) {
    const [cx, cy, r] = [randomInt(0, width), randomInt(0, height), randomInt(6, 34)];
    const colour = hue();
    const alpha = randomInt(20, 60) / 100;
    for (let y = Math.max(0, cy - r); y < Math.min(height, cy + r); y++) {
      for (let x = Math.max(0, cx - r); x < Math.min(width, cx + r); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
        const i = (y * width + x) * 4;
        for (let c = 0; c < 3; c++) pixels[i + c] = pixels[i + c]! * (1 - alpha) + colour[c]! * alpha;
      }
    }
  }

  const x = randomInt(piece + 20, width - piece - 4);
  const y = randomInt(4, height - piece - 4);
  const cut: Rgba = new Uint8ClampedArray(piece * piece * 4);
  for (let py = 0; py < piece; py++) {
    for (let px = 0; px < piece; px++) {
      if (!inPiece(px, py)) continue;
      const from = ((y + py) * width + (x + px)) * 4;
      const to = (py * piece + px) * 4;
      const border = edge(px, py);
      for (let c = 0; c < 3; c++) cut[to + c] = border ? 255 : pixels[from + c]!;
      cut[to + 3] = 255;
      // The gap: darkened, with a light outline.
      for (let c = 0; c < 3; c++) pixels[from + c] = border ? 235 : pixels[from + c]! * 0.38;
    }
  }
  return { x, y, image: png(width, height, pixels), piece: png(piece, piece, cut) };
}

/** A point of the drag: milliseconds since it started, and the piece's left edge. */
export type TracePoint = [number, number];

/**
 * Whether a drag looks like a person's: a few points over a human length of time, ending where it was dropped, never
 * going back in time, and not moving by the same step on a steady clock. Returns why not, or null.
 */
export function traceProblem(trace: TracePoint[], x: number) {
  if (trace.length < 5) return 'too_few_points';
  const duration = trace.at(-1)![0] - trace[0]![0];
  if (duration < 300) return 'too_fast';
  if (duration > 120_000) return 'too_slow';
  for (let i = 1; i < trace.length; i++) if (trace[i]![0] < trace[i - 1]![0]) return 'time_backwards';
  if (Math.abs(trace.at(-1)![1] - x) > 3) return 'does_not_end_at_drop';
  // A machine moves at one steady speed: the same step at the same interval. (Keyboard users step evenly, but never on
  // a steady clock.)
  const moves = trace.slice(1).map((point, i) => [point[0] - trace[i]![0], point[1] - trace[i]![1]] as const).filter(([, step]) => step !== 0);
  const sameStep = new Set(moves.map(([, step]) => step.toFixed(1))).size === 1;
  const sameTime = moves.every(([dt]) => Math.abs(dt - moves[0]![0]) <= 2);
  if (moves.length >= 4 && sameStep && sameTime) return 'steady_speed';
  return null;
}
