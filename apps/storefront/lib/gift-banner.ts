/**
 * Bitocard Gift banners: the sender's own picture behind their gift's card, which is 1200 × 630 (the size link previews
 * use). The browser sends the whole picture (never cut; the card shows all of it, against its right edge) as a JPEG without its metadata; the API
 * checks it again and refuses anything under 600 × 315.
 */
export const bannerSize = { width: 1200, height: 630 } as const;
export const bannerMin = { width: 600, height: 315 } as const;

/** The whole picture scaled to fit within 1200 × 1200 (never enlarged): nothing is cut, the card shows all of it. */
export const bannerEdge = 1200;

export function bannerScale(width: number, height: number) {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 };
  const scale = Math.min(1, bannerEdge / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** Why a picture cannot be a banner, or null (the API's rule: at least 600 wide and 315 high). */
export function bannerProblem(width: number, height: number) {
  return width < bannerMin.width || height < bannerMin.height ? `This picture is too small. Use one at least ${bannerMin.width} × ${bannerMin.height} pixels (best ${bannerSize.width} × ${bannerSize.height}).` : null;
}

/** The whole picture, at most 1200 on its longest side (never enlarged), as a JPEG without its metadata. */
export async function bannerImage(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const problem = bannerProblem(bitmap.width, bitmap.height);
    if (problem) throw new Error(problem);
    const size = bannerScale(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The picture could not be prepared.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error("The picture could not be prepared."))), "image/jpeg", 0.85));
  } finally {
    bitmap.close();
  }
}
