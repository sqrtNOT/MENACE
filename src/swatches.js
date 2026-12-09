// The small lit bead pictures used in the UI, box labels and board decals. They are drawn at bake
// time (src/texturegen.js) in two sizes, 64 and 128 px, and loaded here as images.
const FILES = import.meta.glob('./textures/swatch*.webp', { eager: true, query: '?url', import: 'default' });
const images = new Map(); // 'pattern:size' -> HTMLImageElement
for (const [file, url] of Object.entries(FILES)) {
  const [, i, size] = file.match(/swatch(\d+)-(\d+)\.webp$/);
  const img = new Image();
  img.src = url;
  images.set(`${i}:${size}`, img);
}
// resolves once every swatch can be drawn into a canvas
export const swatchesReady = Promise.all([...images.values()].map((img) => img.decode()));

const get = (i, size) => {
  const img = images.get(`${i}:${size > 64 ? 128 : 64}`);
  if (!img) throw new Error(`missing baked swatch ${i}; run npm run bake`);
  return img;
};
// an image to draw with drawImage or to use as a texture
export const marbleSwatch = (i, size = 64) => get(i, size);
// a URL for <img> and SVG <image>
export const swatchURL = (i, size = 64) => get(i, size).src;
