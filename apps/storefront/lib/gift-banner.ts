/**
 * Bitocard Gift banners: a square picture on the right of the gift's card (1200 × 630), fading into the card's colour.
 * The browser cuts the sender's picture to a square around its middle and sends it at 630 × 630 (never enlarged) as a
 * JPEG of at most about 150 KB, without its metadata, so the card stays a light PNG; the API checks it again.
 */
export const bannerSize = { width: 630, height: 630 } as const;
export const bannerMin = { width: 315, height: 315 } as const;
/** What a banner is compressed to (the API refuses over 1 MB), quality stepped down until it fits. */
export const bannerMaxBytes = 150_000;
export const bannerQualities = [0.85, 0.75, 0.65, 0.55, 0.45];

/** The middle square of a picture. */
export function bannerCrop(width: number, height: number) {
  if (!(width > 0) || !(height > 0)) return { x: 0, y: 0, size: 0 };
  const size = Math.min(width, height);
  return { x: Math.round((width - size) / 2), y: Math.round((height - size) / 2), size };
}

/** Why a picture cannot be a banner, or null (its shorter side must be at least 315 pixels). */
export function bannerProblem(width: number, height: number) {
  return Math.min(width, height) < bannerMin.width ? `This picture is too small. Use one at least ${bannerMin.width} × ${bannerMin.height} pixels (best ${bannerSize.width} × ${bannerSize.height}).` : null;
}

/** The picture's middle square at 630 × 630 at most (never enlarged), as a JPEG of about 150 KB at most. */
export async function bannerImage(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const problem = bannerProblem(bitmap.width, bitmap.height);
    if (problem) throw new Error(problem);
    const crop = bannerCrop(bitmap.width, bitmap.height);
    const side = Math.min(bannerSize.width, crop.size);
    const canvas = document.createElement("canvas");
    canvas.width = side;
    canvas.height = side;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The picture could not be prepared.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, side, side);
    context.drawImage(bitmap, crop.x, crop.y, crop.size, crop.size, 0, 0, side, side);
    let blob: Blob | null = null;
    for (const quality of bannerQualities) {
      blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(made => (made ? resolve(made) : reject(new Error("The picture could not be prepared."))), "image/jpeg", quality));
      if (blob.size <= bannerMaxBytes) break;
    }
    return blob!;
  } finally {
    bitmap.close();
  }
}
