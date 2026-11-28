import * as THREE from 'three';

/**
 * Exact ASCII brightness-to-density palette (darkest/densest -> brightest/lightest).
 */
export const ASCII_PALETTE = '@#WM8B&%$*+=-:. ';

/**
 * Builds a high-resolution 4x4 glyph texture atlas on an offscreen HTML Canvas
 * for GPU point/particle sampling in Three.js shaders.
 */
export function createAsciiAtlasTexture() {
  const cols = 4;
  const rows = 4;
  const cellSize = 128;
  const canvas = document.createElement('canvas');
  canvas.width = cols * cellSize;
  canvas.height = rows * cellSize;

  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';

  for (let i = 0; i < ASCII_PALETTE.length; i++) {
    const ch = ASCII_PALETTE[i];
    if (ch === ' ') continue;

    const col = i % cols;
    const row = Math.floor(i / cols);
    const cx = col * cellSize + cellSize * 0.5;
    const cy = row * cellSize + cellSize * 0.52;

    // Sparser characters get slightly stronger stroke weight and gentle halo
    // so bright skin highlights stay readable and luminous against #030303.
    const isLightGlyph = i >= 9;
    const fontSize = isLightGlyph ? 96 : 88;
    const weight = isLightGlyph ? 700 : 600;
    ctx.font = `${weight} ${fontSize}px "JetBrains Mono", "IBM Plex Mono", "Consolas", monospace`;

    ctx.save();
    ctx.shadowColor = 'rgba(255, 255, 255, 0.72)';
    ctx.shadowBlur = isLightGlyph ? 9 : 4;
    ctx.fillText(ch, cx, cy);
    ctx.restore();

    ctx.fillText(ch, cx, cy);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.flipY = false;
  texture.needsUpdate = true;

  return { texture, cols, rows };
}
