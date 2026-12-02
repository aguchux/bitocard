import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { getInfoAsync } from 'expo-file-system/legacy';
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

/**
 * A Bitocard Gift banner is a square on the right of the gift's card (1200 × 630), fading into the card's colour: sent
 * as the picture's middle square at 630 × 630 (never enlarged), a JPEG of about 150 KB at most. The API refuses under
 * 315 × 315.
 */
export const bannerSize = { width: 630, height: 630 } as const;
export const bannerMin = { width: 315, height: 315 } as const;
/** What a banner is compressed to (the API refuses over 1 MB), quality stepped down until it fits. */
export const bannerMaxBytes = 150_000;
export const bannerQualities = [0.85, 0.75, 0.65, 0.55, 0.45];

/** The middle square of a picture. */
export function bannerCrop(width: number, height: number) {
  const size = Math.min(width, height);
  return { originX: Math.round((width - size) / 2), originY: Math.round((height - size) / 2), width: size, height: size };
}

/** Why a picture cannot be a banner, or null. */
export function bannerProblem(width: number, height: number) {
  return Math.min(width, height) < bannerMin.width ? `This picture is too small. Use one at least ${bannerMin.width} × ${bannerMin.height} pixels.` : null;
}

/** A picture from the library for a gift's banner, cropped square by the customer, or none (cancelled or refused). */
export async function pickBanner(): Promise<{ photo: PickedPhoto | null; refused: boolean }> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync?.();
  if (permission && !permission.granted) return { photo: null, refused: true };
  const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsEditing: true, aspect: [1, 1] });
  const asset = picked.canceled ? null : picked.assets[0];
  return { photo: asset ? { uri: asset.uri, width: asset.width, height: asset.height } : null, refused: false };
}

/** The banner's middle square at 630 × 630 at most (never up), saved again as a JPEG (no metadata) of about 150 KB. */
export async function prepareBanner(photo: PickedPhoto) {
  const problem = bannerProblem(photo.width, photo.height);
  if (problem) throw new Error(problem);
  const crop = bannerCrop(photo.width, photo.height);
  const context = ImageManipulator.manipulate(photo.uri).crop(crop);
  if (crop.width > bannerSize.width) context.resize({ width: bannerSize.width, height: bannerSize.height });
  const image = await context.renderAsync();
  // Kept light: the card and its link preview carry it.
  let uri = '';
  for (const compress of bannerQualities) {
    uri = (await image.saveAsync({ compress, format: SaveFormat.JPEG })).uri;
    const info = await getInfoAsync(uri);
    if (info.exists && info.size <= bannerMaxBytes) break;
  }
  return uri;
}
