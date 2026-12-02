import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

/** The longest side a card photo is sent at: sharp enough to read the code, and well under the API's 4 MB. */
export const photoEdge = 1600;

export type PickedPhoto = { uri: string; width: number; height: number };

/**
 * Photos of a gift card from the camera or the library (several there), or none when the customer cancels or refuses
 * the permission (`refused`, so the screen can say how to allow it).
 */
export async function pickPhotos(from: 'camera' | 'library', limit: number): Promise<{ photos: PickedPhoto[]; refused: boolean }> {
  if (limit <= 0) return { photos: [], refused: false };
  if (from === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return { photos: [], refused: true };
    const taken = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
    return { photos: taken.canceled ? [] : taken.assets.map(asset => ({ uri: asset.uri, width: asset.width, height: asset.height })), refused: false };
  }
  const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsMultipleSelection: limit > 1, selectionLimit: limit, orderedSelection: true });
  return { photos: picked.canceled ? [] : picked.assets.slice(0, limit).map(asset => ({ uri: asset.uri, width: asset.width, height: asset.height })), refused: false };
}

/** The photo scaled down to `photoEdge` (never up) and saved again as a JPEG, which drops its metadata (location). */
export async function preparePhoto(photo: PickedPhoto) {
  const context = ImageManipulator.manipulate(photo.uri);
  const longest = Math.max(photo.width, photo.height);
  if (longest > photoEdge) context.resize(photo.width >= photo.height ? { width: photoEdge } : { height: photoEdge });
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ compress: 0.82, format: SaveFormat.JPEG });
  return saved.uri;
}

/** A Bitocard Gift banner fills the gift's card, which is 1200 × 630; the API refuses anything under 600 × 315. */
export const bannerSize = { width: 1200, height: 630 } as const;
export const bannerMin = { width: 600, height: 315 } as const;

/** The middle of a picture with the card's shape (1.91:1). */
export function bannerCrop(width: number, height: number) {
  const ratio = bannerSize.width / bannerSize.height;
  if (width / height > ratio) {
    const w = Math.round(height * ratio);
    return { originX: Math.round((width - w) / 2), originY: 0, width: w, height };
  }
  const h = Math.round(width / ratio);
  return { originX: 0, originY: Math.round((height - h) / 2), width, height: h };
}

/** A picture from the library for a gift's banner, or none (cancelled or refused). */
export async function pickBanner(): Promise<{ photo: PickedPhoto | null; refused: boolean }> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync?.();
  if (permission && !permission.granted) return { photo: null, refused: true };
  const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsEditing: true, aspect: [40, 21] });
  const asset = picked.canceled ? null : picked.assets[0];
  return { photo: asset ? { uri: asset.uri, width: asset.width, height: asset.height } : null, refused: false };
}

/** The banner cut to the card's shape around its middle, at most 1200 wide, saved again as a JPEG (no metadata). */
export async function prepareBanner(photo: PickedPhoto) {
  const crop = bannerCrop(photo.width, photo.height);
  if (crop.width < bannerMin.width || crop.height < bannerMin.height) throw new Error(`This picture is too small. Use one at least ${bannerMin.width} × ${bannerMin.height} pixels.`);
  const context = ImageManipulator.manipulate(photo.uri).crop(crop);
  if (crop.width > bannerSize.width) context.resize({ width: bannerSize.width });
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ compress: 0.85, format: SaveFormat.JPEG });
  return saved.uri;
}
