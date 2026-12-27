/** A tiny but well-formed MP4 or MOV header, enough for the upload checks. It has no pictures. */
const box = (type: string, ...body: Buffer[]) => {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(8 + body.reduce((n, b) => n + b.length, 0))
  head.write(type, 4, 'latin1')
  return Buffer.concat([head, ...body])
}

export function video({ seconds = 15, brand = 'isom', location = '', track = 'vide' } = {}): Buffer {
  const mvhd = Buffer.alloc(100)
  mvhd.writeUInt32BE(1000, 12)
  mvhd.writeUInt32BE(seconds * 1000, 16)
  const tkhd = Buffer.alloc(84)
  tkhd.writeUInt32BE(1080 * 65536, 76)
  tkhd.writeUInt32BE(1920 * 65536, 80)
  const hdlr = Buffer.alloc(24)
  hdlr.write(track, 8, 'latin1')
  return Buffer.concat([
    box('ftyp', Buffer.from(`${brand}\0\0\0\0`, 'latin1')),
    box(
      'moov',
      box('mvhd', mvhd),
      box('trak', box('tkhd', tkhd), box('mdia', box('hdlr', hdlr))),
      ...(location ? [box('udta', box('\xa9xyz', Buffer.from(location))), box('meta', Buffer.from(location))] : []),
    ),
    box('mdat', Buffer.from('frames')),
  ])
}
