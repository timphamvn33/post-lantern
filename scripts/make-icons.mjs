// Draws the app's own icon: a speech bubble with a spark. Run once: node scripts/make-icons.mjs
import sharp from 'sharp'

const svg = (pad) => `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="#1f4d3a"/>
  <g transform="translate(256 256) scale(${pad}) translate(-256 -256)">
    <path d="M96 120h320a32 32 0 0 1 32 32v176a32 32 0 0 1-32 32H232l-88 72v-72H96a32 32 0 0 1-32-32V152a32 32 0 0 1 32-32z" fill="#f7f3e9"/>
    <path d="M256 160l22 58 58 22-58 22-22 58-22-58-58-22 58-22z" fill="#d9822b"/>
  </g>
</svg>`

for (const [name, size, pad] of [['icon-192', 192, 1], ['icon-512', 512, 1], ['icon-maskable-512', 512, 0.75], ['apple-touch-icon', 180, 1]]) {
  await sharp(Buffer.from(svg(pad))).resize(size, size).png().toFile(`public/${name}.png`)
}
