// Chooses the Refresh design's tokens from the old site's brand signals:
// the most saturated readable colour becomes primary, the darkest becomes ink,
// a serif (if any) becomes the heading face.
const SERIFS = /lora|playfair|merriweather|georgia|garamond|libre baskerville|crimson|source serif|noto serif|pt serif|dm serif|fraunces|newsreader|cormorant|bitter|spectral/i;

function hsl(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
  return { s, l };
}

function luminance(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export const contrastOnWhite = (hex: string) => 1.05 / (luminance(hex) + 0.05);

export function pickBrand(brand: { colors: string[]; fonts: string[] }) {
  const readable = brand.colors.filter((c) => contrastOnWhite(c) >= 4.5);
  const primary = [...readable].sort((a, b) => hsl(b).s - hsl(a).s)[0] ?? '#1d4ed8';
  const ink = [...brand.colors].sort((a, b) => luminance(a) - luminance(b))[0] ?? '#1c1917';
  const heading = brand.fonts.find((f) => SERIFS.test(f)) ?? brand.fonts[0] ?? 'Inter';
  const body = brand.fonts.find((f) => !SERIFS.test(f) && f !== heading) ?? 'Inter';
  const families = [...new Set([heading, body])].map((f) => `family=${encodeURIComponent(f).replace(/%20/g, '+')}:wght@400;500;600;700`);
  return {
    primary,
    ink: contrastOnWhite(ink) >= 12 ? ink : '#1c1917',
    fonts: { heading, body },
    googleFonts: `https://fonts.googleapis.com/css2?${families.join('&')}&display=swap`,
  };
}
