import { createHash } from 'node:crypto'

export const MAX_VIDEO_BYTES = 50 * 1024 * 1024
export const MIN_SECONDS = 3
export const MAX_SECONDS = 90
// Still pictures that use the same container.
const PICTURE_BRANDS = ['heic', 'heix', 'hevc', 'heim', 'heis', 'mif1', 'msf1', 'avif', 'avis']

export type ProcessedVideo =
  | { ok: true; data: Buffer; width: number; height: number; extension: 'mp4' | 'mov'; sha256: string }
  | { ok: false; reason: 'too_large' | 'unsupported' | 'video_length' }

export const isVideo = (input: Buffer) =>
  input.toString('latin1', 4, 8) === 'ftyp' && !PICTURE_BRANDS.includes(input.toString('latin1', 8, 12))

type Box = { type: string; start: number; body: number; end: number }

/** The boxes between `from` and `to`. Throws if a size does not fit. */
function boxes(data: Buffer, from: number, to: number): Box[] {
  const found: Box[] = []
  for (let start = from; start < to; ) {
    let size = data.readUInt32BE(start)
    let header = 8
    if (size === 1) {
      size = Number(data.readBigUInt64BE(start + 8))
      header = 16
    } else if (size === 0) size = to - start
    if (size < header || start + size > to) throw new Error('Damaged file')
    found.push({ type: data.toString('latin1', start + 4, start + 8), start, body: start + header, end: start + size })
    start += size
  }
  return found
}

/**
 * Checks an MP4 or MOV by its structure and wipes its notes, which on a phone include where it was filmed.
 * The notes are blanked where they are, so the positions of the pictures and sound do not change.
 * It does not decode the pictures: Facebook does that.
 */
export function processVideo(input: Buffer): ProcessedVideo {
  if (input.length > MAX_VIDEO_BYTES) return { ok: false, reason: 'too_large' }
  if (!isVideo(input)) return { ok: false, reason: 'unsupported' }
  const data = Buffer.from(input)
  const blank = (box: Box) => {
    data.write('free', box.start + 4, 'latin1')
    data.fill(0, box.body, box.end)
  }
  let seconds = 0
  let width = 0
  let height = 0
  let pictures = false

  const read = (from: number, to: number, depth: number) => {
    for (const box of boxes(data, from, to)) {
      if (['udta', 'meta', 'uuid'].includes(box.type)) blank(box)
      else if (['moov', 'trak', 'mdia'].includes(box.type) && depth < 3) read(box.body, box.end, depth + 1)
      else if (box.type === 'mvhd') {
        const long = data[box.body] === 1
        const scale = data.readUInt32BE(box.body + (long ? 20 : 12))
        const length = long ? Number(data.readBigUInt64BE(box.body + 24)) : data.readUInt32BE(box.body + 16)
        seconds = scale ? length / scale : 0
      } else if (box.type === 'tkhd') {
        // The last two fields. A sound track has zero for both.
        width = Math.max(width, Math.round(data.readUInt32BE(box.end - 8) / 65536))
        height = Math.max(height, Math.round(data.readUInt32BE(box.end - 4) / 65536))
      } else if (box.type === 'hdlr') {
        pictures ||= data.toString('latin1', box.body + 8, box.body + 12) === 'vide'
      }
    }
  }
  try {
    read(0, data.length, 0)
  } catch {
    return { ok: false, reason: 'unsupported' }
  }
  if (!pictures || !width || !height) return { ok: false, reason: 'unsupported' }
  if (seconds < MIN_SECONDS || seconds > MAX_SECONDS) return { ok: false, reason: 'video_length' }
  const extension = data.toString('latin1', 8, 12) === 'qt  ' ? 'mov' : 'mp4'
  return { ok: true, data, width, height, extension, sha256: createHash('sha256').update(data).digest('hex') }
}
