/**
 * Bitocard Gift banners: the sender's own picture behind their gift's card, which is 1200 × 630 (the size link previews
 * use). The browser cuts the picture to that shape around its middle and sends a JPEG without its metadata; the API
 * checks it again and refuses anything under 600 × 315.
 */
export const bannerSize = { width: 1200, height: 630 } as const;
export const bannerMin = { width: 600, height: 315 } as const;

/** The middle of an image of `width` × `height` with the card's shape (1.91:1). */
export function bannerCrop(width: number, height: number) {
  if (!(width > 0) || !(height > 0)) return { x: 0, y: 0, width: 0, height: 0 };
  const ratio = bannerSize.width / bannerSize.height;
  if (width / height > ratio) {
    const w = Math.round(height * ratio);
    return { x: Math.round((width - w) / 2), y: 0, width: w, height };
  }
  const h = Math.round(width / ratio);
  return { x: 0, y: Math.round((height - h) / 2), width, height: h };
}

/** Why a picture cannot be a banner once cut, or null. */
export function bannerProblem(width: number, height: number) {
  const crop = bannerCrop(width, height);
  return crop.width < bannerMin.width || crop.height < bannerMin.height ? `This picture is too small. Use one at least ${bannerMin.width} × ${bannerMin.height} pixels (best ${bannerSize.width} × ${bannerSize.height}).` : null;
}

/** The picture cut to the card's shape, at most 1200 × 630 (never enlarged), as a JPEG. */
export async function bannerImage(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const problem = bannerProblem(bitmap.width, bitmap.height);
    if (problem) throw new Error(problem);
    const crop = bannerCrop(bitmap.width, bitmap.height);
    const scale = Math.min(1, bannerSize.width / crop.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(crop.width * scale);
    canvas.height = Math.round(crop.height * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The picture could not be prepared.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error("The picture could not be prepared."))), "image/jpeg", 0.85));
  } finally {
    bitmap.close();
  }
}
