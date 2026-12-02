import { FileSystemUploadType, getInfoAsync, uploadAsync } from 'expo-file-system/legacy';

import { api } from '@/lib/api';

export type GiftBackground = { object: 'gift_background'; id: string; url: string; width: number; height: number };
type SignedUpload = { object: 'gift_background_upload'; id: string; upload: { method: 'PUT'; url: string; headers: Record<string, string> } };

/**
 * A gift's banner, sent by signed upload: BitoCard gives a link to a private spot in storage for exactly this file, the
 * phone's own uploader PUTs the file there (never a JavaScript form, which Android refused before it left the phone),
 * then BitoCard checks it (type, size, its metadata removed) and makes it the banner.
 */
export async function uploadBanner(uri: string): Promise<GiftBackground> {
  const info = await getInfoAsync(uri);
  if (!info.exists || !info.size) throw new Error('The picture could not be read. Choose it again.');
  const signed = await api<SignedUpload>('/v1/store/gifts/backgrounds/uploads', { body: { content_type: 'image/jpeg', size: info.size } });
  let sent: { status: number };
  try {
    sent = await uploadAsync(signed.upload.url, uri, { httpMethod: 'PUT', headers: signed.upload.headers, uploadType: FileSystemUploadType.BINARY_CONTENT });
  } catch {
    throw new Error('The picture could not be sent. Check your connection and try again.');
  }
  if (sent.status < 200 || sent.status >= 300) throw new Error('The picture could not be sent. Try again.');
  return api<GiftBackground>(`/v1/store/gifts/backgrounds/uploads/${signed.id}/complete`, { body: {} });
}
