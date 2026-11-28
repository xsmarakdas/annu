import { ASCII_PALETTE } from './asciiAtlas.js';

/**
 * Approximate visual ink coverage per character in ASCII_PALETTE
 * so bright skin highlights don't get visually drowned out by dense hair glyphs
 * on a #030303 obsidian canvas.
 */
const GLYPH_COVERAGE = [
  0.62, // @
  0.56, // #
  0.58, // W
  0.55, // M
  0.50, // 8
  0.52, // B
  0.48, // &
  0.44, // %
  0.42, // $
  0.34, // *
  0.28, // +
  0.26, // =
  0.18, // -
  0.18, // :
  0.14, // .
  0.0,  // ' '
];

/**
 * Intelligent portrait crop in normalized coordinates for the uploaded 576x1024 photo,
 * framing her hair crown, expressive eyes, gentle smile, hand on cheek, and flowing ponytail.
 */
const PORTRAIT_CROP = {
  sxRatio: 0,
  syRatio: 32 / 1024,
  swRatio: 1.0,
  shRatio: 928 / 1024,
};

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
    img.src = src;
  });
}

/**
 * Deterministic stratified rank in [0, 1] for smooth density throttling via scroll.
 * Ensures reducing density removes characters uniformly across the face, hair, and hand
 * rather than leaving stripes or gaps.
 */
function stratifiedDensityRank(col, row) {
  const bayer4 = [
    [0, 8, 2, 10],
    [12, 4, 14, 6],
    [3, 11, 1, 9],
    [15, 7, 13, 5],
  ];
  const base = bayer4[row & 3][col & 3] / 16;
  const hash = Math.sin(col * 12.9898 + row * 78.233) * 43758.5453;
  const jitter = (hash - Math.floor(hash)) * 0.06;
  return Math.min(0.99, Math.max(0.0, base + jitter));
}

/**
 * Loads the uploaded photograph through an HTMLImageElement,
 * isolates the subject using the alpha mask, processes RGB -> grayscale -> brightness
 * on an offscreen HTML5 Canvas, and maps pixels to the ASCII density palette.
 */
export async function processPortraitToAscii({
  imageSrc = '/her-portrait.jpg',
  maskSrc = '/her-mask.png',
  targetCols = 156,
} = {}) {
  const [photoImg, maskImg] = await Promise.all([
    loadImage(imageSrc),
    loadImage(maskSrc).catch(() => null),
  ]);

  const sx = Math.round(photoImg.naturalWidth * PORTRAIT_CROP.sxRatio);
  const sy = Math.round(photoImg.naturalHeight * PORTRAIT_CROP.syRatio);
  const sw = Math.round(photoImg.naturalWidth * PORTRAIT_CROP.swRatio);
  const sh = Math.round(photoImg.naturalHeight * PORTRAIT_CROP.shRatio);

  const aspect = sw / sh;
  const cols = targetCols;
  const rows = Math.round(cols / aspect);

  // 1. Draw cropped photograph onto offscreen HTML Canvas
  const canvas = document.createElement('canvas');
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(photoImg, sx, sy, sw, sh, 0, 0, cols, rows);

  const imgData = ctx.getImageData(0, 0, cols, rows).data;

  // 2. Draw cropped subject segmentation mask onto offscreen Canvas
  let maskData = null;
  if (maskImg) {
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = cols;
    maskCanvas.height = rows;
    const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
    maskCtx.imageSmoothingEnabled = true;
    maskCtx.imageSmoothingQuality = 'high';
    const msx = Math.round(maskImg.naturalWidth * PORTRAIT_CROP.sxRatio);
    const msy = Math.round(maskImg.naturalHeight * PORTRAIT_CROP.syRatio);
    const msw = Math.round(maskImg.naturalWidth * PORTRAIT_CROP.swRatio);
    const msh = Math.round(maskImg.naturalHeight * PORTRAIT_CROP.shRatio);
    maskCtx.drawImage(maskImg, msx, msy, msw, msh, 0, 0, cols, rows);
    maskData = maskCtx.getImageData(0, 0, cols, rows).data;
  }

  // 3. Convert RGB pixels into perceptual grayscale + subject alpha
  const totalCells = cols * rows;
  const grayGrid = new Float32Array(totalCells);
  const alphaGrid = new Float32Array(totalCells);

  for (let i = 0; i < totalCells; i++) {
    const idx = i * 4;
    const r = imgData[idx];
    const g = imgData[idx + 1];
    const b = imgData[idx + 2];
    const gray = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    grayGrid[i] = gray;

    let alpha = 1.0;
    if (maskData) {
      alpha = maskData[idx] / 255;
    } else {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const nx = (col / cols - 0.5) * 2.0;
      const ny = (row / rows - 0.5) * 2.0;
      const d = Math.sqrt(nx * nx * 1.15 + ny * ny * 0.85);
      alpha = Math.max(0, Math.min(1, 1.1 - d));
    }

    // Soft editorial dissolve along the bottom 15% and outer 4% left/right edges
    // so her ponytail and sleeve dissolve seamlessly into #030303 black
    const col = i % cols;
    const row = Math.floor(i / cols);
    const uNorm = col / (cols - 1);
    const vNorm = row / (rows - 1);

    if (vNorm > 0.84) {
      const fade = 1.0 - (vNorm - 0.84) / 0.16;
      alpha *= Math.max(0, fade * fade);
    }
    const leftEdgeSpan = vNorm > 0.60 ? 0.09 : 0.04;
    if (uNorm < leftEdgeSpan) {
      const fadeL = uNorm / leftEdgeSpan;
      alpha *= Math.max(0, fadeL * fadeL);
    } else if (uNorm > 0.92) {
      const fadeR = (1.0 - uNorm) / 0.08;
      alpha *= Math.max(0, fadeR * fadeR);
    }

    alphaGrid[i] = alpha;
  }

  // 4. Local micro-contrast & Sobel edge detection to keep eyes, brows, lips, fingers & hair crisp
  const edgeGrid = new Float32Array(totalCells);
  const localMeanGrid = new Float32Array(totalCells);

  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      const i = r * cols + c;
      const tl = grayGrid[(r - 1) * cols + (c - 1)];
      const tc = grayGrid[(r - 1) * cols + c];
      const tr = grayGrid[(r - 1) * cols + (c + 1)];
      const ml = grayGrid[r * cols + (c - 1)];
      const mc = grayGrid[i];
      const mr = grayGrid[r * cols + (c + 1)];
      const bl = grayGrid[(r + 1) * cols + (c - 1)];
      const bc = grayGrid[(r + 1) * cols + c];
      const br = grayGrid[(r + 1) * cols + (c + 1)];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      edgeGrid[i] = Math.min(1.0, Math.sqrt(gx * gx + gy * gy) * 1.45);
      localMeanGrid[i] = (tl + tc + tr + ml + mc + mr + bl + bc + br) / 9;
    }
  }

  // 5. Collect foreground particles
  const activeIndices = [];
  for (let i = 0; i < totalCells; i++) {
    if (alphaGrid[i] > 0.08) {
      activeIndices.push(i);
    }
  }

  const count = activeIndices.length;
  const origins = new Float32Array(count * 3);
  const charIndices = new Float32Array(count);
  const luminances = new Float32Array(count);
  const sizes = new Float32Array(count);
  const densityRanks = new Float32Array(count);
  const seeds = new Float32Array(count);

  const worldHeight = 2.0;
  const worldWidth = worldHeight * aspect;
  const visibleGlyphCount = ASCII_PALETTE.length - 1; // 15 visible glyphs (@.. .)

  for (let p = 0; p < count; p++) {
    const cellIdx = activeIndices[p];
    const col = cellIdx % cols;
    const row = Math.floor(cellIdx / cols);

    const u = col / (cols - 1);
    const v = row / (rows - 1);

    const rawGray = grayGrid[cellIdx];
    const localDiff = rawGray - localMeanGrid[cellIdx];
    const edge = edgeGrid[cellIdx];
    const alpha = alphaGrid[cellIdx];

    // Unsharp masking + contrast stretch calibrated to this portrait's tonal range
    const unsharp = Math.max(0, Math.min(1, rawGray + localDiff * 1.2));
    const enhancedGray = Math.max(0, Math.min(1, (unsharp - 0.10) / 0.80));

    // Dark regions -> dense glyphs (@ # W M 8 B), bright regions -> lighter glyphs (* + = - : .)
    const paletteFloat = enhancedGray * (visibleGlyphCount - 1);
    const charIdx = Math.max(0, Math.min(visibleGlyphCount - 1, Math.round(paletteFloat)));

    // Coverage compensation keeps bright skin & hand luminous while dark hair & ponytail
    // hold rich silver-charcoal texture without turning into pure black holes.
    const coverage = GLYPH_COVERAGE[charIdx] || 0.2;
    const toneCurve = Math.pow(enhancedGray, 1.08);
    const coverageBalance = 0.34 / Math.max(0.15, coverage);

    // Subtle portrait spotlight centered on her eyes, gentle smile, and hand (u~0.44, v~0.42)
    const fx = (u - 0.44) / 0.34;
    const fy = (v - 0.42) / 0.32;
    const faceFocus = Math.exp(-(fx * fx + fy * fy) * 0.82);

    // Gently quiet the lower blouse area so face, hair, and hand lead the composition
    const lowerAtten = v > 0.68 ? 1.0 - ((v - 0.68) / 0.32) * 0.24 : 1.0;

    let lum = (0.22 + toneCurve * 0.92) * Math.min(1.55, 0.80 + coverageBalance * 0.34);
    lum = lum * (0.68 + faceFocus * 0.46) * lowerAtten + edge * 0.36;
    lum = Math.max(0.21, Math.min(1.0, lum)) * alpha;

    // Sculptural 3D Z contour for subtle depth parallax
    const zDepth = (enhancedGray * 0.14 + faceFocus * 0.09 - 0.08) * alpha;

    // Deterministic positive seed in [0, 1] with crisp typographic grid alignment
    const seedVal = Math.abs(((col * 73856093) ^ (row * 19349663)) % 1000) / 1000;
    const cellW = worldWidth / cols;
    const cellH = worldHeight / rows;
    const jitterX = (seedVal - 0.5) * cellW * 0.04;
    const jitterY = (((seedVal * 17.3) % 1) - 0.5) * cellH * 0.04;

    origins[p * 3] = (u - 0.5) * worldWidth + jitterX;
    origins[p * 3 + 1] = (0.5 - v) * worldHeight + jitterY;
    origins[p * 3 + 2] = zDepth;

    charIndices[p] = charIdx;
    luminances[p] = lum;
    sizes[p] = (0.94 + enhancedGray * 0.28 + edge * 0.14) * (0.85 + 0.15 * alpha);
    densityRanks[p] = stratifiedDensityRank(col, row);
    seeds[p] = seedVal;
  }

  return {
    count,
    cols,
    rows,
    aspect,
    worldWidth,
    worldHeight,
    origins,
    charIndices,
    luminances,
    sizes,
    densityRanks,
    seeds,
  };
}
