import * as THREE from 'three';
import { createAsciiAtlasTexture } from './asciiAtlas.js';

const PORTRAIT_VERTEX_SHADER = /* glsl */ `
  attribute float aCharIndex;
  attribute float aLuminance;
  attribute float aSize;
  attribute float aDensityRank;
  attribute float aSeed;
  attribute float aEnergy;
  attribute vec2 aVel2D;

  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uPointBaseSize;
  uniform float uDensity;
  uniform float uEntrance;

  varying float vCharIndex;
  varying float vAlpha;
  varying float vEnergy;
  varying float vLum;
  varying vec2 vVel2D;

  void main() {
    vCharIndex = aCharIndex;
    vEnergy = aEnergy;
    vLum = aLuminance;
    vVel2D = aVel2D;

    // Smooth density visibility controlled by scroll
    float densityCutoff = smoothstep(uDensity + 0.06, uDensity - 0.08, aDensityRank);

    // Subtle organic shimmer during breathing & entrance
    float twinkle = 0.94 + 0.06 * sin(uTime * 1.4 + aSeed * 6.2831);
    float entranceAlpha = smoothstep(0.0, 0.85, uEntrance);

    vAlpha = aLuminance * densityCutoff * twinkle * entranceAlpha;

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    // Slightly expand sparse glyphs when density decreases so structure stays cohesive
    float densityScale = mix(1.36, 1.0, uDensity);
    float energyBoost = 1.0 + clamp(aEnergy * 0.42, 0.0, 0.42);
    float perspectiveScale = 2.6 / max(0.6, -mvPosition.z);

    gl_PointSize = uPointBaseSize * aSize * densityScale * energyBoost * perspectiveScale * uPixelRatio * step(0.01, densityCutoff);
  }
`;

const PORTRAIT_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform float uAtlasCols;
  uniform float uAtlasRows;

  varying float vCharIndex;
  varying float vAlpha;
  varying float vEnergy;
  varying float vLum;
  varying vec2 vVel2D;

  void main() {
    if (vAlpha < 0.01) discard;

    float idx = floor(vCharIndex + 0.5);
    float col = mod(idx, uAtlasCols);
    float row = floor((idx + 0.01) / uAtlasCols);

    vec2 cellSize = vec2(1.0 / uAtlasCols, 1.0 / uAtlasRows);
    vec2 minUv = vec2(col, row) * cellSize + vec2(0.04) * cellSize;
    vec2 maxUv = vec2(col + 1.0, row + 1.0) * cellSize - vec2(0.04) * cellSize;

    vec2 insetCoord = clamp(gl_PointCoord, vec2(0.04), vec2(0.96));
    vec2 cellUv = (vec2(col, row) + insetCoord) * cellSize;

    float glyphCore = texture2D(uAtlas, cellUv).a;

    // Subtle velocity-driven motion blur along particle trajectory (clamped inside glyph cell)
    float speed = length(vVel2D);
    float blurWeight = smoothstep(0.08, 0.85, speed) * 0.65;
    float glyphSample = glyphCore;
    if (blurWeight > 0.01) {
      vec2 dirUv = vec2(vVel2D.x, -vVel2D.y) * 0.075 * cellSize;
      vec2 uv1 = clamp(cellUv - dirUv, minUv, maxUv);
      vec2 uv2 = clamp(cellUv - dirUv * 2.0, minUv, maxUv);
      float blurred = glyphCore * 0.56 + texture2D(uAtlas, uv1).a * 0.28 + texture2D(uAtlas, uv2).a * 0.16;
      glyphSample = mix(glyphCore, blurred, blurWeight);
    }

    float crispGlyph = pow(glyphSample, 0.72);

    // Delicate radial particle halo for luminous skin highlights & kinetic motion
    vec2 centered = gl_PointCoord - 0.5;
    float r2 = dot(centered, centered);
    float halo = exp(-r2 * 9.5) * (0.09 + vEnergy * 0.24) * vLum;

    float alpha = clamp(crispGlyph * vAlpha * 1.48 + halo, 0.0, 1.0);
    if (alpha < 0.015) discard;

    // Pure white and soft silver-grey palette
    vec3 silverTint = mix(
      vec3(0.78, 0.80, 0.84),
      vec3(1.0, 1.0, 1.0),
      clamp(vLum * 1.15 + vEnergy * 0.35, 0.0, 1.0)
    );
    gl_FragColor = vec4(silverTint, alpha);
  }
`;

const TRAIL_VERTEX_SHADER = /* glsl */ `
  attribute float aCharIndex;
  attribute float aAlpha;
  attribute float aSize;

  uniform float uPixelRatio;
  uniform float uPointBaseSize;

  varying float vCharIndex;
  varying float vAlpha;

  void main() {
    vCharIndex = aCharIndex;
    vAlpha = aAlpha;

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    float perspectiveScale = 2.6 / max(0.6, -mvPosition.z);
    gl_PointSize = uPointBaseSize * aSize * perspectiveScale * uPixelRatio * step(0.005, aAlpha);
  }
`;

const TRAIL_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform float uAtlasCols;
  uniform float uAtlasRows;

  varying float vCharIndex;
  varying float vAlpha;

  void main() {
    if (vAlpha < 0.005) discard;

    float idx = floor(vCharIndex + 0.5);
    float col = mod(idx, uAtlasCols);
    float row = floor((idx + 0.01) / uAtlasCols);

    vec2 insetCoord = clamp(gl_PointCoord, vec2(0.04), vec2(0.96));
    vec2 cellUv = vec2(
      (col + insetCoord.x) / uAtlasCols,
      (row + insetCoord.y) / uAtlasRows
    );

    float glyph = texture2D(uAtlas, cellUv).a;
    vec2 centered = gl_PointCoord - 0.5;
    float glow = exp(-dot(centered, centered) * 9.0) * 0.14;

    float alpha = clamp((glyph * 0.85 + glow) * vAlpha, 0.0, 0.55);
    if (alpha < 0.01) discard;

    gl_FragColor = vec4(0.86, 0.88, 0.92, alpha);
  }
`;

const TRAIL_MAX = 360;
const DUST_COUNT = 220;
const TRAIL_CHAR_POOL = [9, 10, 12, 13, 14]; // * + - : .

export class PortraitScene {
  constructor(container, portraitData, options = {}) {
    this.container = container;
    this.data = portraitData;
    this.reducedMotion = Boolean(options.reducedMotion);
    this.onDensityChange = options.onDensityChange || null;
    this.onReady = options.onReady || null;

    this.width = container.clientWidth || window.innerWidth;
    this.height = container.clientHeight || window.innerHeight;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

    const n = portraitData.count;
    this.count = n;
    this.positions = new Float32Array(n * 3);
    this.velocities = new Float32Array(n * 3);
    this.vel2D = new Float32Array(n * 2);
    this.energies = new Float32Array(n);
    this.origins = portraitData.origins;
    this.seeds = portraitData.seeds;

    // Animation & interaction timers
    this.time = 0;
    this.entranceTime = this.reducedMotion ? 3.5 : 0;
    this.entranceDuration = 2.85;
    this.targetDensity = 1.0;
    this.currentDensity = 1.0;
    this.floatTimer = 0;
    this.reconstructBoost = 0;

    // Pointer tracking
    this.pointerActive = false;
    this.pointerNdc = new THREE.Vector2(0, 0);
    this.pointerWorld = new THREE.Vector2(99, 99);
    this.prevPointerWorld = new THREE.Vector2(99, 99);
    this.pointerVel = new THREE.Vector2(0, 0);
    this.lastWaveSpawnTime = -1;
    this.lastTrailSpawnTime = -1;
    this.lastTapTime = 0;

    this.horizontalWaves = [];
    this.verticalRipples = [];

    // Cursor trail ring buffer
    this.trailHead = 0;
    this.trailPositions = new Float32Array(TRAIL_MAX * 3);
    this.trailVelocities = new Float32Array(TRAIL_MAX * 3);
    this.trailAlphas = new Float32Array(TRAIL_MAX);
    this.trailAges = new Float32Array(TRAIL_MAX);
    this.trailLifes = new Float32Array(TRAIL_MAX);
    this.trailChars = new Float32Array(TRAIL_MAX);
    this.trailSizes = new Float32Array(TRAIL_MAX);

    // Ambient floating dust
    this.dustBase = new Float32Array(DUST_COUNT * 3);
    this.dustPositions = new Float32Array(DUST_COUNT * 3);
    this.dustAlphas = new Float32Array(DUST_COUNT);
    this.dustChars = new Float32Array(DUST_COUNT);
    this.dustSizes = new Float32Array(DUST_COUNT);
    this.dustPhases = new Float32Array(DUST_COUNT);

    this.rafId = null;
    this.lastFrameTime = performance.now();
    this.disposed = false;
    this.isPaused = false;

    this._initThree();
    this._initParticles();
    this._initTrail();
    this._initDust();
    this._updateCameraFit();
    this._bindEvents();

    if (this.onReady) {
      this.onReady();
    }

    this._animate();
  }

  _initThree() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#030303');

    this.camera = new THREE.PerspectiveCamera(42, this.width / this.height, 0.1, 20);
    this.camera.position.set(0, 0, 2.7);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(this.width, this.height);
    this.renderer.domElement.className = 'portrait-webgl-canvas';
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    this.container.appendChild(this.renderer.domElement);

    const atlas = createAsciiAtlasTexture();
    this.atlasTexture = atlas.texture;
    this.atlasCols = atlas.cols;
    this.atlasRows = atlas.rows;
  }

  _initParticles() {
    const n = this.count;

    for (let i = 0; i < n; i++) {
      const ox = this.origins[i * 3];
      const oy = this.origins[i * 3 + 1];
      const oz = this.origins[i * 3 + 2];

      if (this.reducedMotion) {
        this.positions[i * 3] = ox;
        this.positions[i * 3 + 1] = oy;
        this.positions[i * 3 + 2] = oz;
      } else {
        const s = this.seeds[i];
        const angle = s * Math.PI * 12.0 + Math.atan2(oy, ox);
        const radial = 0.8 + s * 2.2;
        this.positions[i * 3] = ox * 1.4 + Math.cos(angle) * radial * 0.65;
        this.positions[i * 3 + 1] = oy * 1.3 + Math.sin(angle) * radial * 0.55;
        this.positions[i * 3 + 2] = oz + (s - 0.35) * 2.6;
      }
    }

    const geometry = new THREE.BufferGeometry();
    this.positionAttr = new THREE.BufferAttribute(this.positions, 3);
    this.positionAttr.setUsage(THREE.DynamicDrawUsage);
    this.energyAttr = new THREE.BufferAttribute(this.energies, 1);
    this.energyAttr.setUsage(THREE.DynamicDrawUsage);
    this.vel2DAttr = new THREE.BufferAttribute(this.vel2D, 2);
    this.vel2DAttr.setUsage(THREE.DynamicDrawUsage);

    geometry.setAttribute('position', this.positionAttr);
    geometry.setAttribute('aCharIndex', new THREE.BufferAttribute(this.data.charIndices, 1));
    geometry.setAttribute('aLuminance', new THREE.BufferAttribute(this.data.luminances, 1));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(this.data.sizes, 1));
    geometry.setAttribute('aDensityRank', new THREE.BufferAttribute(this.data.densityRanks, 1));
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(this.seeds, 1));
    geometry.setAttribute('aEnergy', this.energyAttr);
    geometry.setAttribute('aVel2D', this.vel2DAttr);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uAtlas: { value: this.atlasTexture },
        uAtlasCols: { value: this.atlasCols },
        uAtlasRows: { value: this.atlasRows },
        uTime: { value: 0 },
        uPixelRatio: { value: this.pixelRatio },
        uPointBaseSize: { value: 11.0 },
        uDensity: { value: 1.0 },
        uEntrance: { value: this.reducedMotion ? 1.0 : 0.0 },
      },
      vertexShader: PORTRAIT_VERTEX_SHADER,
      fragmentShader: PORTRAIT_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    this.points = new THREE.Points(geometry, this.material);
    this.scene.add(this.points);
  }

  _initTrail() {
    for (let i = 0; i < TRAIL_MAX; i++) {
      this.trailAges[i] = 99;
      this.trailLifes[i] = 1;
      this.trailAlphas[i] = 0;
      this.trailChars[i] = TRAIL_CHAR_POOL[i % TRAIL_CHAR_POOL.length];
      this.trailSizes[i] = 0.7;
    }

    const geom = new THREE.BufferGeometry();
    this.trailPosAttr = new THREE.BufferAttribute(this.trailPositions, 3);
    this.trailPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.trailAlphaAttr = new THREE.BufferAttribute(this.trailAlphas, 1);
    this.trailAlphaAttr.setUsage(THREE.DynamicDrawUsage);

    geom.setAttribute('position', this.trailPosAttr);
    geom.setAttribute('aAlpha', this.trailAlphaAttr);
    geom.setAttribute('aCharIndex', new THREE.BufferAttribute(this.trailChars, 1));
    geom.setAttribute('aSize', new THREE.BufferAttribute(this.trailSizes, 1));

    this.trailMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uAtlas: { value: this.atlasTexture },
        uAtlasCols: { value: this.atlasCols },
        uAtlasRows: { value: this.atlasRows },
        uPixelRatio: { value: this.pixelRatio },
        uPointBaseSize: { value: 10.0 },
      },
      vertexShader: TRAIL_VERTEX_SHADER,
      fragmentShader: TRAIL_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.trailPoints = new THREE.Points(geom, this.trailMaterial);
    this.scene.add(this.trailPoints);
  }

  _initDust() {
    for (let i = 0; i < DUST_COUNT; i++) {
      const x = (Math.random() - 0.5) * 3.8;
      const y = (Math.random() - 0.5) * 2.6;
      const z = (Math.random() - 0.5) * 1.6 - 0.2;
      this.dustBase[i * 3] = x;
      this.dustBase[i * 3 + 1] = y;
      this.dustBase[i * 3 + 2] = z;
      this.dustPositions[i * 3] = x;
      this.dustPositions[i * 3 + 1] = y;
      this.dustPositions[i * 3 + 2] = z;
      this.dustChars[i] = TRAIL_CHAR_POOL[i % TRAIL_CHAR_POOL.length];
      this.dustSizes[i] = 0.48 + Math.random() * 0.45;
      this.dustAlphas[i] = this.reducedMotion ? 0.08 : 0.06 + Math.random() * 0.12;
      this.dustPhases[i] = Math.random() * Math.PI * 2;
    }

    const geom = new THREE.BufferGeometry();
    this.dustPosAttr = new THREE.BufferAttribute(this.dustPositions, 3);
    this.dustPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.dustAlphaAttr = new THREE.BufferAttribute(this.dustAlphas, 1);
    this.dustAlphaAttr.setUsage(THREE.DynamicDrawUsage);

    geom.setAttribute('position', this.dustPosAttr);
    geom.setAttribute('aAlpha', this.dustAlphaAttr);
    geom.setAttribute('aCharIndex', new THREE.BufferAttribute(this.dustChars, 1));
    geom.setAttribute('aSize', new THREE.BufferAttribute(this.dustSizes, 1));

    this.dustMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uAtlas: { value: this.atlasTexture },
        uAtlasCols: { value: this.atlasCols },
        uAtlasRows: { value: this.atlasRows },
        uPixelRatio: { value: this.pixelRatio },
        uPointBaseSize: { value: 9.0 },
      },
      vertexShader: TRAIL_VERTEX_SHADER,
      fragmentShader: TRAIL_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.dustPoints = new THREE.Points(geom, this.dustMaterial);
    this.scene.add(this.dustPoints);
  }

  _updateCameraFit() {
    const aspect = this.width / Math.max(1, this.height);
    this.camera.aspect = aspect;

    // Fit portrait height (2.0 world units) cleanly inside viewport (~80% height)
    // and guarantee full horizontal fit on narrow mobile screens
    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const halfTan = Math.tan(fovRad * 0.5);
    const distForHeight = (this.data.worldHeight * 0.5) / (halfTan * 0.80);
    const distForWidth = (this.data.worldWidth * 0.5) / (halfTan * aspect * 0.88);
    this.baseCamZ = Math.max(distForHeight, distForWidth);
    this.camera.position.z = this.baseCamZ;
    this.camera.updateProjectionMatrix();

    const visibleHeightWorld = 2 * this.baseCamZ * halfTan;
    const cellWorld = this.data.worldHeight / this.data.rows;
    const cellPixels = (cellWorld / visibleHeightWorld) * this.height;
    const baseSize = THREE.MathUtils.clamp(cellPixels * 1.32, 5.8, 17.5);

    this.material.uniforms.uPointBaseSize.value = baseSize;
    this.trailMaterial.uniforms.uPointBaseSize.value = baseSize * 0.92;
    this.dustMaterial.uniforms.uPointBaseSize.value = baseSize * 0.85;
  }

  _clientToWorld(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const nx = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = -(((clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);

    this.pointerNdc.set(nx, ny);

    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const halfH = Math.tan(fovRad * 0.5) * this.camera.position.z;
    const halfW = halfH * this.camera.aspect;

    return {
      wx: nx * halfW + this.camera.position.x,
      wy: ny * halfH + this.camera.position.y,
    };
  }

  _spawnTrailParticle(wx, wy, vx, vy) {
    const i = this.trailHead;
    this.trailHead = (this.trailHead + 1) % TRAIL_MAX;

    this.trailPositions[i * 3] = wx + (Math.random() - 0.5) * 0.024;
    this.trailPositions[i * 3 + 1] = wy + (Math.random() - 0.5) * 0.024;
    this.trailPositions[i * 3 + 2] = 0.08 + Math.random() * 0.08;

    this.trailVelocities[i * 3] = vx * 0.14 + (Math.random() - 0.5) * 0.08;
    this.trailVelocities[i * 3 + 1] = vy * 0.14 + (Math.random() - 0.5) * 0.08 + 0.03;
    this.trailVelocities[i * 3 + 2] = (Math.random() - 0.5) * 0.05;

    this.trailAges[i] = 0;
    this.trailLifes[i] = 0.6 + Math.random() * 0.45;
    this.trailSizes[i] = 0.55 + Math.random() * 0.4;
    this.trailChars[i] = TRAIL_CHAR_POOL[Math.floor(Math.random() * TRAIL_CHAR_POOL.length)];
  }

  triggerExplosion(wx = 0, wy = 0) {
    if (this.reducedMotion) {
      this.reconstructBoost = 1.0;
      return;
    }

    this.floatTimer = 0.65;
    this.reconstructBoost = 0;

    for (let i = 0; i < this.count; i++) {
      const px = this.positions[i * 3];
      const py = this.positions[i * 3 + 1];

      let dx = px - wx;
      let dy = py - wy;
      const dist = Math.sqrt(dx * dx + dy * dy) + 0.001;
      dx /= dist;
      dy /= dist;

      const s = this.seeds[i];
      const falloff = Math.exp(-dist * 0.85);
      const speed = (1.6 + falloff * 3.1) * (0.7 + s * 0.65);

      const curlX = -dy * (s - 0.5) * 1.4;
      const curlY = dx * (s - 0.5) * 1.4;

      this.velocities[i * 3] += dx * speed + curlX;
      this.velocities[i * 3 + 1] += dy * speed + curlY;
      this.velocities[i * 3 + 2] += (s - 0.42) * 2.8;
    }
  }

  reconstructPortrait() {
    this.floatTimer = 0;
    this.reconstructBoost = 2.0;
    this.horizontalWaves.length = 0;
    this.verticalRipples.length = 0;
    for (let i = 0; i < this.velocities.length; i++) {
      this.velocities[i] *= 0.25;
    }
  }

  resetPortrait() {
    this.targetDensity = 1.0;
    this.reconstructPortrait();
    if (this.onDensityChange) {
      this.onDensityChange(1.0);
    }
  }

  setPaused(paused) {
    this.isPaused = paused;
    if (!paused) {
      this.lastFrameTime = performance.now();
    }
  }

  _bindEvents() {
    const dom = this.renderer.domElement;

    this._onPointerMove = (e) => {
      const { wx, wy } = this._clientToWorld(e.clientX, e.clientY);

      if (!this.pointerActive) {
        this.prevPointerWorld.set(wx, wy);
        this.pointerActive = true;
      }

      const dx = wx - this.prevPointerWorld.x;
      const dy = wy - this.prevPointerWorld.y;
      this.pointerVel.set(dx * 60, dy * 60);
      this.pointerWorld.set(wx, wy);
      this.prevPointerWorld.set(wx, wy);

      // A. Left-to-right (and horizontal) travelling wave spawn
      const absVx = Math.abs(dx);
      if (!this.reducedMotion && absVx > 0.011 && this.time - this.lastWaveSpawnTime > 0.042) {
        this.lastWaveSpawnTime = this.time;
        if (this.horizontalWaves.length >= 8) this.horizontalWaves.shift();
        this.horizontalWaves.push({
          originX: wx,
          originY: wy,
          dirX: dx >= 0 ? 1 : -1,
          strength: THREE.MathUtils.clamp(absVx * 12.0, 0.28, 1.4),
          age: 0,
        });
      }

      // D. Subtle particle trail following cursor
      if (!this.reducedMotion && (absVx > 0.004 || Math.abs(dy) > 0.004) && this.time - this.lastTrailSpawnTime > 0.014) {
        this.lastTrailSpawnTime = this.time;
        this._spawnTrailParticle(wx, wy, this.pointerVel.x, this.pointerVel.y);
      }
    };

    this._onPointerDown = (e) => {
      const { wx, wy } = this._clientToWorld(e.clientX, e.clientY);
      this.pointerActive = true;
      this.pointerWorld.set(wx, wy);
      this.prevPointerWorld.set(wx, wy);

      // Double-tap support for touch devices
      if (e.pointerType !== 'mouse') {
        const now = performance.now();
        if (now - this.lastTapTime < 320) {
          this.reconstructPortrait();
          this.lastTapTime = 0;
          return;
        }
        this.lastTapTime = now;
      }
    };

    this._onPointerUp = (e) => {
      if (e.pointerType !== 'mouse') {
        this.pointerActive = false;
        this.pointerVel.set(0, 0);
      }
    };

    this._onPointerLeave = () => {
      this.pointerActive = false;
      this.pointerVel.set(0, 0);
    };

    this._onClick = (e) => {
      const { wx, wy } = this._clientToWorld(e.clientX, e.clientY);
      this.triggerExplosion(wx, wy);
    };

    this._onDblClick = () => {
      this.reconstructPortrait();
    };

    this._onWheel = (e) => {
      const step = e.deltaY * 0.00055;
      this.targetDensity = THREE.MathUtils.clamp(this.targetDensity - step, 0.26, 1.0);
      if (this.onDensityChange) {
        this.onDensityChange(this.targetDensity);
      }

      if (!this.reducedMotion) {
        if (this.verticalRipples.length >= 6) this.verticalRipples.shift();
        const dirY = e.deltaY >= 0 ? -1 : 1;
        this.verticalRipples.push({
          originY: dirY < 0 ? 1.05 : -1.05,
          dirY,
          strength: THREE.MathUtils.clamp(Math.abs(e.deltaY) * 0.006, 0.28, 1.15),
          age: 0,
        });
      }
    };

    this._onResize = () => {
      this.width = this.container.clientWidth || window.innerWidth;
      this.height = this.container.clientHeight || window.innerHeight;
      this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      this.renderer.setPixelRatio(this.pixelRatio);
      this.renderer.setSize(this.width, this.height);
      this.material.uniforms.uPixelRatio.value = this.pixelRatio;
      this.trailMaterial.uniforms.uPixelRatio.value = this.pixelRatio;
      this.dustMaterial.uniforms.uPixelRatio.value = this.pixelRatio;
      this._updateCameraFit();
    };

    dom.addEventListener('pointermove', this._onPointerMove);
    dom.addEventListener('pointerdown', this._onPointerDown);
    dom.addEventListener('pointerup', this._onPointerUp);
    dom.addEventListener('pointercancel', this._onPointerUp);
    dom.addEventListener('pointerleave', this._onPointerLeave);
    dom.addEventListener('click', this._onClick);
    dom.addEventListener('dblclick', this._onDblClick);
    dom.addEventListener('wheel', this._onWheel, { passive: true });
    window.addEventListener('resize', this._onResize);
  }

  _stepPhysics(dt) {
    this.time += dt;

    if (this.entranceTime < this.entranceDuration) {
      this.entranceTime = Math.min(this.entranceDuration, this.entranceTime + dt);
    }
    const rawEntrance = this.entranceTime / this.entranceDuration;
    const entranceSmooth = rawEntrance * rawEntrance * (3 - 2 * rawEntrance);

    this.currentDensity += (this.targetDensity - this.currentDensity) * Math.min(1, dt * 8.0);
    this.material.uniforms.uTime.value = this.time;
    this.material.uniforms.uDensity.value = this.currentDensity;
    this.material.uniforms.uEntrance.value = entranceSmooth;

    if (this.floatTimer > 0) {
      this.floatTimer = Math.max(0, this.floatTimer - dt);
    }
    if (this.reconstructBoost > 0) {
      this.reconstructBoost = Math.max(0, this.reconstructBoost - dt * 1.6);
    }

    for (let w = this.horizontalWaves.length - 1; w >= 0; w--) {
      this.horizontalWaves[w].age += dt;
      if (this.horizontalWaves[w].age > 1.8) {
        this.horizontalWaves.splice(w, 1);
      }
    }

    for (let r = this.verticalRipples.length - 1; r >= 0; r--) {
      this.verticalRipples[r].age += dt;
      if (this.verticalRipples[r].age > 1.6) {
        this.verticalRipples.splice(r, 1);
      }
    }

    const targetCamX = this.pointerActive && !this.reducedMotion ? this.pointerNdc.x * 0.085 : 0;
    const targetCamY = this.pointerActive && !this.reducedMotion ? this.pointerNdc.y * 0.065 : 0;
    this.camera.position.x += (targetCamX - this.camera.position.x) * Math.min(1, dt * 3.8);
    this.camera.position.y += (targetCamY - this.camera.position.y) * Math.min(1, dt * 3.8);
    this.camera.lookAt(0, 0, 0);

    const floatFactor = this.floatTimer > 0 ? 0.14 : 1.0;
    const baseSpring =
      (this.entranceTime < this.entranceDuration ? 5.2 + entranceSmooth * 10.0 : 14.5) * floatFactor +
      this.reconstructBoost * 16.0;
    const damping = Math.pow(this.floatTimer > 0 ? 0.18 : 0.032, dt);

    const mx = this.pointerWorld.x;
    const my = this.pointerWorld.y;
    const speedMag = Math.min(3.0, Math.hypot(this.pointerVel.x, this.pointerVel.y));
    const repulseRadius = 0.27 + speedMag * 0.032;
    const repulseRadiusSq = repulseRadius * repulseRadius;
    const attractRadius = 0.68;
    const attractRadiusSq = attractRadius * attractRadius;

    const waveCount = this.horizontalWaves.length;
    const rippleCount = this.verticalRipples.length;

    const breatheAmp = this.reducedMotion || entranceSmooth < 0.9 ? 0.0 : 0.0052 * entranceSmooth;

    for (let i = 0; i < this.count; i++) {
      const ix = i * 3;
      const iy = ix + 1;
      const iz = ix + 2;

      const s = this.seeds[i];
      const ox = this.origins[ix];
      const oy = this.origins[iy];
      const oz = this.origins[iz];

      const breathPhase = this.time * 1.15 + oy * 1.6 + s * 1.4;
      const targetX = ox + Math.sin(breathPhase * 0.7) * breatheAmp * 0.45;
      const targetY = oy + Math.sin(breathPhase) * breatheAmp;
      const targetZ = oz + Math.cos(breathPhase * 0.85) * breatheAmp * 1.4;

      let px = this.positions[ix];
      let py = this.positions[iy];
      let pz = this.positions[iz];

      let vx = this.velocities[ix];
      let vy = this.velocities[iy];
      let vz = this.velocities[iz];

      // Spring pull back toward portrait origin
      vx += (targetX - px) * baseSpring * dt;
      vy += (targetY - py) * baseSpring * dt;
      vz += (targetZ - pz) * baseSpring * dt;

      // B & C: Inner mouse repulsion + outer ring magnetic attraction
      if (this.pointerActive && !this.reducedMotion) {
        const dx = px - mx;
        const dy = py - my;
        const distSq = dx * dx + dy * dy;

        if (distSq < repulseRadiusSq && distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const falloff = 1.0 - dist / repulseRadius;
          const organic = 0.72 + s * 0.56;
          const push = Math.pow(falloff, 1.8) * (3.9 + speedMag * 1.65) * organic * dt;
          vx += (dx / dist) * push;
          vy += (dy / dist) * push;
          vz += falloff * (1.2 + s * 0.8) * dt;
        } else if (distSq < attractRadiusSq && distSq >= repulseRadiusSq) {
          const dist = Math.sqrt(distSq);
          const ringT = (dist - repulseRadius) / (attractRadius - repulseRadius);
          const attractFalloff = Math.sin(ringT * Math.PI);
          const pull = attractFalloff * 0.68 * dt;
          vx -= (dx / dist) * pull;
          vy -= (dy / dist) * pull;
          vz += attractFalloff * 0.25 * dt;
        }
      }

      // A: Horizontal travelling wave & ripple
      for (let w = 0; w < waveCount; w++) {
        const wave = this.horizontalWaves[w];
        const waveFrontX = wave.originX + wave.dirX * wave.age * 1.55;
        const distFromFront = px - waveFrontX;
        const dyWave = py - wave.originY;
        const env =
          Math.exp(-(distFromFront * distFromFront * 12.0 + dyWave * dyWave * 1.6)) *
          Math.exp(-wave.age * 1.65);
        if (env > 0.004) {
          const ripple = Math.sin(distFromFront * 16.0 - wave.age * 18.0);
          const force = env * wave.strength * dt;
          vx += wave.dirX * force * 3.8 + ripple * force * 1.4;
          vy += dyWave * force * 1.2;
          vz += (env * 1.9 + ripple * 0.85) * wave.strength * dt;
        }
      }

      // Wheel vertical ripple wave
      for (let r = 0; r < rippleCount; r++) {
        const rip = this.verticalRipples[r];
        const ripY = rip.originY + rip.dirY * rip.age * 2.1;
        const distY = py - ripY;
        const env = Math.exp(-distY * distY * 14.0) * Math.exp(-rip.age * 1.5);
        if (env > 0.004) {
          const osc = Math.sin(distY * 18.0 - rip.age * 16.0);
          const f = env * rip.strength * dt;
          vy += rip.dirY * f * 2.4 + osc * f * 1.1;
          vx += ox * osc * f * 1.3;
          vz += osc * f * 2.2;
        }
      }

      vx *= damping;
      vy *= damping;
      vz *= damping;

      px += vx * dt;
      py += vy * dt;
      pz += vz * dt;

      this.positions[ix] = px;
      this.positions[iy] = py;
      this.positions[iz] = pz;

      this.velocities[ix] = vx;
      this.velocities[iy] = vy;
      this.velocities[iz] = vz;

      this.vel2D[i * 2] = vx;
      this.vel2D[i * 2 + 1] = vy;

      const vMag = Math.sqrt(vx * vx + vy * vy + vz * vz);
      this.energies[i] = Math.min(1.0, vMag * 0.45);
    }

    this.pointerVel.multiplyScalar(Math.pow(0.05, dt));

    this.positionAttr.needsUpdate = true;
    this.energyAttr.needsUpdate = true;
    this.vel2DAttr.needsUpdate = true;

    // Step trail particles
    for (let i = 0; i < TRAIL_MAX; i++) {
      if (this.trailAges[i] < this.trailLifes[i]) {
        this.trailAges[i] += dt;
        const t = this.trailAges[i] / this.trailLifes[i];
        if (t >= 1) {
          this.trailAlphas[i] = 0;
        } else {
          this.trailPositions[i * 3] += this.trailVelocities[i * 3] * dt;
          this.trailPositions[i * 3 + 1] += this.trailVelocities[i * 3 + 1] * dt;
          this.trailPositions[i * 3 + 2] += this.trailVelocities[i * 3 + 2] * dt;
          this.trailAlphas[i] = (1 - t) * (1 - t) * 0.42;
        }
      }
    }
    this.trailPosAttr.needsUpdate = true;
    this.trailAlphaAttr.needsUpdate = true;

    // Step ambient floating dust
    if (!this.reducedMotion) {
      for (let i = 0; i < DUST_COUNT; i++) {
        const ph = this.dustPhases[i];
        this.dustPositions[i * 3] = this.dustBase[i * 3] + Math.sin(this.time * 0.25 + ph) * 0.05;
        this.dustPositions[i * 3 + 1] = this.dustBase[i * 3 + 1] + Math.cos(this.time * 0.2 + ph * 1.3) * 0.05;
        this.dustAlphas[i] = (0.05 + 0.07 * (0.5 + 0.5 * Math.sin(this.time * 0.6 + ph))) * entranceSmooth;
      }
      this.dustPosAttr.needsUpdate = true;
      this.dustAlphaAttr.needsUpdate = true;
    }
  }

  _animate = () => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this._animate);

    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    if (!this.isPaused) {
      this._stepPhysics(dt);
    }

    this.renderer.render(this.scene, this.camera);
  };

  dispose() {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
    }

    const dom = this.renderer.domElement;
    dom.removeEventListener('pointermove', this._onPointerMove);
    dom.removeEventListener('pointerdown', this._onPointerDown);
    dom.removeEventListener('pointerup', this._onPointerUp);
    dom.removeEventListener('pointercancel', this._onPointerUp);
    dom.removeEventListener('pointerleave', this._onPointerLeave);
    dom.removeEventListener('click', this._onClick);
    dom.removeEventListener('dblclick', this._onDblClick);
    dom.removeEventListener('wheel', this._onWheel);
    window.removeEventListener('resize', this._onResize);

    this.points.geometry.dispose();
    this.material.dispose();
    this.trailPoints.geometry.dispose();
    this.trailMaterial.dispose();
    this.dustPoints.geometry.dispose();
    this.dustMaterial.dispose();
    this.atlasTexture.dispose();
    this.renderer.dispose();

    if (dom.parentNode === this.container) {
      this.container.removeChild(dom);
    }
  }
}
