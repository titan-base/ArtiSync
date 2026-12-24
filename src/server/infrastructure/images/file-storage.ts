import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { ImageStorage } from "../../domain/images/images";

// 画像をディレクトリにファイルとして置く。Docker ではボリュームを IMAGE_STORAGE_DIR に割り当てる。
export function createFileImageStorage(directory: string): ImageStorage {
  // ID からパスを作るため、UUID 以外は受け付けない。
  function pathOf(id: string) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error("Invalid image ID");
    return join(/* turbopackIgnore: true */ resolve(directory), id);
  }

  return {
    async put(id, bytes) {
      const path = pathOf(id);
      await mkdir(directory, { recursive: true });
      await writeFile(path, bytes, { flag: "wx" });
    },

    async get(id) {
      try {
        return new Uint8Array(await readFile(pathOf(id)));
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
        throw error;
      }
    },

    async remove(id) {
      await rm(pathOf(id), { force: true });
    },
  };
}
