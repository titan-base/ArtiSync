export const maxImageBytes = 2 * 1024 * 1024;
export type ImageType = "image/png" | "image/jpeg" | "image/webp";
export type StoredImage = { id: string; contentType: string };

// 申告された Content-Type ではなく、中身の先頭で形式を決める。SVG はスクリプトを含められるので受け付けない。
export function detectImageType(bytes: Uint8Array): ImageType | undefined {
  const startsWith = (signature: number[], offset = 0) => signature.every((byte, index) => bytes[offset + index] === byte);
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
}

// 画像の中身の保存先。別のサービスへ替えるときは、このインターフェースの実装を差し替える。
export interface ImageStorage {
  put(id: string, bytes: Uint8Array): Promise<void>;
  get(id: string): Promise<Uint8Array<ArrayBuffer> | undefined>;
  remove(id: string): Promise<void>;
}

export interface ImageRepository {
  find(workspaceId: string, id: string): Promise<StoredImage | undefined>;
  listIds(workspaceId: string): Promise<string[]>;
  // チームのアイコンを替え、使われなくなった画像の ID を返す。
  replaceIcon(workspaceId: string, image: StoredImage | null): Promise<string | null>;
}
