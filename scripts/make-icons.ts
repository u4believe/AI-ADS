/** Draws Craft's app icon and writes the sizes the installable web app needs: node scripts/make-icons.ts */
import sharp from 'sharp';

const mark = (pad: number, round: number, scale = 1) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ec4899"/><stop offset="1" stop-color="#fb923c"/></linearGradient></defs>
<rect width="512" height="512" rx="${round}" fill="#131315"/>
<rect x="${pad}" y="${pad}" width="${512 - 2 * pad}" height="${512 - 2 * pad}" rx="96" fill="url(#g)"/>
<g transform="translate(256 256) scale(${scale}) translate(-256 -256)"><path d="M330 186a104 104 0 1 0 0 140" fill="none" stroke="#ffffff" stroke-width="52" stroke-linecap="round"/></g>
</svg>`;

const out = new URL('../public/icons/', import.meta.url).pathname;
await sharp(Buffer.from(mark(40, 112))).resize(192).png().toFile(`${out}icon-192.png`);
await sharp(Buffer.from(mark(40, 112))).resize(512).png().toFile(`${out}icon-512.png`);
await sharp(Buffer.from(mark(0, 0))).resize(180).png().toFile(`${out}apple-touch-icon.png`);
// Maskable: the mark kept inside the central safe zone, the background running to every edge.
await sharp(Buffer.from(mark(0, 0, 0.75))).resize(512).png().toFile(`${out}maskable-512.png`);
console.log('icons written to public/icons');
