/** A meal photo, made small: one copy for the model, a thumbnail for the log. */
import type { ModelImage } from "./meal";

/** Long side sent to the model: enough to read a plate, cheap in tokens. */
const MODEL_SIDE = 1280;
/** 存储用缩略图：256px/q0.65 控制云同步与快照体积（PG 资源点教训）。 */
const THUMB_SIDE = 256;
const THUMB_QUALITY = 0.65;

async function resize(bitmap: ImageBitmap, side: number, quality: number): Promise<Blob> {
  const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot read images.");
  ctx.drawImage(bitmap, 0, 0, w, h);
  return canvas.convertToBlob({ type: "image/jpeg", quality });
}

export interface PreparedPhoto {
  model: ModelImage;
  /** 1280px 原图：上传到照片仓库（清晰大图）。 */
  file: Blob;
  thumbnail: Blob;
}

export async function preparePhoto(file: Blob): Promise<PreparedPhoto> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const [full, thumbnail] = await Promise.all([
      resize(bitmap, MODEL_SIDE, 0.85),
      resize(bitmap, THUMB_SIDE, THUMB_QUALITY),
    ]);
    return {
      model: { data: new Uint8Array(await full.arrayBuffer()), mediaType: "image/jpeg" },
      file: full,
      thumbnail,
    };
  } finally {
    bitmap.close();
  }
}
