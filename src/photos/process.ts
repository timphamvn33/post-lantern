import { createHash } from 'node:crypto'
import sharp from 'sharp'

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
// Room for the 50 megapixel setting on current phones.
const MAX_PIXELS = 52_000_000
const MAX_SIDE = 2048
const HEIC_BRANDS = ['heic', 'heix', 'hevc', 'heim', 'heis', 'mif1', 'msf1']

export type Processed =
  | { ok: true; data: Buffer; width: number; height: number; sha256: string }
  | { ok: false; reason: 'too_large' | 'unsupported' | 'heic' }

/** Checks the content (not the file name) and re-encodes, which drops location and other metadata. */
export async function processImage(input: Buffer): Promise<Processed> {
  if (input.length > MAX_UPLOAD_BYTES) return { ok: false, reason: 'too_large' }
  if (input.toString('latin1', 4, 8) === 'ftyp' && HEIC_BRANDS.includes(input.toString('latin1', 8, 12))) {
    return { ok: false, reason: 'heic' }
  }
  try {
    const meta = await sharp(input, { limitInputPixels: false }).metadata()
    if (!['jpeg', 'png', 'webp'].includes(meta.format ?? '')) return { ok: false, reason: 'unsupported' }
    if ((meta.width ?? 0) * (meta.height ?? 0) > MAX_PIXELS) return { ok: false, reason: 'too_large' }

    const { data, info } = await sharp(input, { limitInputPixels: MAX_PIXELS, failOn: 'error' })
      .rotate()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 85 })
      .toBuffer({ resolveWithObject: true })
    const sha256 = createHash('sha256').update(data).digest('hex')
    return { ok: true, data, width: info.width, height: info.height, sha256 }
  } catch {
    return { ok: false, reason: 'unsupported' }
  }
}
