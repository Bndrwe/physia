/**
 * Hardware adaptive quality.
 *
 * One scene definition, many levels of cost. Every system reads its budget from
 * the active QualitySettings, and the AdaptiveController moves between levels at
 * runtime so the frame rate holds instead of the GPU running away.
 */

export type QualityTier = "low" | "medium" | "high" | "ultra";
export type QualityOption = QualityTier | "adaptive";

export interface QualitySettings {
  tier: QualityTier;
  /** Upper bound for the renderer pixel ratio. */
  maxPixelRatio: number;
  /** Shadow map size for the sun. 0 disables shadows. */
  shadowMapSize: number;
  /** Ground mesh resolution (vertices per side). */
  terrainResolution: number;
  /** Heightfield simulation resolution used for erosion (cells per side). */
  erosionResolution: number;
  /** Voxels per side used when meshing SDF geometry at full detail. */
  sdfResolution: number;
  /** Fraction of requested trees that are actually instanced. */
  vegetationDensity: number;
  /** Distance (m) where trees switch from full geometry to the far representation. */
  vegetationLodDistance: number;
  /** Ambient occlusion pass. */
  ambientOcclusion: boolean;
  /** Bloom pass. */
  bloom: boolean;
  /** Multisample count for the main render target. */
  msaa: number;
  /** Planar reflection resolution relative to the screen. */
  reflectionScale: number;
  /** Octaves used by procedural material shaders. */
  materialOctaves: number;
}

export const QUALITY_TIERS: Record<QualityTier, QualitySettings> = {
  low: {
    tier: "low",
    maxPixelRatio: 1,
    shadowMapSize: 1024,
    terrainResolution: 192,
    erosionResolution: 192,
    sdfResolution: 48,
    vegetationDensity: 0.35,
    vegetationLodDistance: 40,
    ambientOcclusion: false,
    bloom: false,
    msaa: 0,
    reflectionScale: 0.25,
    materialOctaves: 3,
  },
  medium: {
    tier: "medium",
    maxPixelRatio: 1.25,
    shadowMapSize: 2048,
    terrainResolution: 320,
    erosionResolution: 256,
    sdfResolution: 80,
    vegetationDensity: 0.6,
    vegetationLodDistance: 70,
    ambientOcclusion: false,
    bloom: true,
    msaa: 2,
    reflectionScale: 0.4,
    materialOctaves: 4,
  },
  high: {
    tier: "high",
    maxPixelRatio: 1.75,
    shadowMapSize: 4096,
    terrainResolution: 512,
    erosionResolution: 384,
    sdfResolution: 128,
    vegetationDensity: 0.85,
    vegetationLodDistance: 110,
    ambientOcclusion: true,
    bloom: true,
    msaa: 4,
    reflectionScale: 0.5,
    materialOctaves: 5,
  },
  ultra: {
    tier: "ultra",
    maxPixelRatio: 2,
    shadowMapSize: 8192,
    terrainResolution: 768,
    erosionResolution: 512,
    sdfResolution: 176,
    vegetationDensity: 1,
    vegetationLodDistance: 160,
    ambientOcclusion: true,
    bloom: true,
    msaa: 4,
    reflectionScale: 0.75,
    materialOctaves: 6,
  },
};

export const TIER_ORDER: QualityTier[] = ["low", "medium", "high", "ultra"];

export interface HardwareInfo {
  /** Unmasked GPU renderer string if the browser exposes it. */
  gpu?: string;
  cores?: number;
  /** navigator.deviceMemory in GB (Chrome only). */
  memoryGB?: number;
  maxTextureSize?: number;
  mobile?: boolean;
}

/** Picks a starting tier from what the browser tells us about the machine. */
export function detectTier(info: HardwareInfo): QualityTier {
  const gpu = (info.gpu ?? "").toLowerCase();
  const software = /swiftshader|llvmpipe|software|basic render/.test(gpu);
  if (software) return "low";
  let score = 0;
  if (/rtx|radeon rx [67]|rx 7|apple m[1-9] (pro|max|ultra)|apple m[3-9]/.test(gpu)) score += 3;
  else if (/nvidia|geforce|radeon|apple m[1-9]|apple gpu/.test(gpu)) score += 2;
  else if (/iris xe|arc|intel\(r\) (uhd|iris)|adreno 7|mali-g7/.test(gpu)) score += 1;
  if ((info.cores ?? 4) >= 8) score += 1;
  if ((info.memoryGB ?? 4) >= 8) score += 1;
  if ((info.maxTextureSize ?? 4096) >= 16384) score += 1;
  if (info.mobile) score -= 2;
  if (score >= 5) return "ultra";
  if (score >= 3) return "high";
  if (score >= 1) return "medium";
  return "low";
}

export interface AdaptiveOptions {
  targetFPS: number;
  /** Resolution scale bounds (multiplied with the device pixel ratio). */
  minScale?: number;
  maxScale?: number;
  /** Frames to wait between adjustments so changes settle. */
  cooldownFrames?: number;
}

export interface AdaptiveDecision {
  /** Resolution scale in [minScale, maxScale]. */
  scale: number;
  /** Set when the controller wants a different tier for runtime toggles (AO, bloom, shadows). */
  tier?: QualityTier;
}

/**
 * Keeps frame time inside the budget. First it trades resolution, which is cheap and
 * instant, and only when resolution has hit its floor or ceiling does it step the tier.
 */
export class AdaptiveController {
  readonly targetFPS: number;
  scale: number;
  tier: QualityTier;
  private ema = 0;
  private frames = 0;
  private cooldown = 0;
  private readonly minScale: number;
  private readonly maxScale: number;
  private readonly cooldownFrames: number;

  constructor(startTier: QualityTier, opts: AdaptiveOptions) {
    this.targetFPS = opts.targetFPS;
    this.tier = startTier;
    this.minScale = opts.minScale ?? 0.5;
    this.maxScale = opts.maxScale ?? 1;
    this.cooldownFrames = opts.cooldownFrames ?? 30;
    this.scale = this.maxScale;
  }

  /** Smoothed frame time in milliseconds. */
  get frameMs(): number {
    return this.ema;
  }

  /** Feed one frame's duration. Returns a decision when something should change. */
  update(frameMs: number): AdaptiveDecision | null {
    if (!(frameMs > 0) || frameMs > 1000) return null; // tab switch or hitch
    this.frames++;
    this.ema = this.frames === 1 ? frameMs : this.ema * 0.92 + frameMs * 0.08;
    if (this.frames < 20) return null;
    if (this.cooldown > 0) {
      this.cooldown--;
      return null;
    }
    const budget = 1000 / this.targetFPS;
    const ratio = this.ema / budget;
    if (ratio > 1.12) {
      // Too slow. GPU cost scales roughly with pixel count, so scale ~ 1/sqrt(ratio).
      if (this.scale > this.minScale + 1e-3) {
        this.scale = Math.max(this.minScale, this.scale / Math.sqrt(ratio));
        this.cooldown = this.cooldownFrames;
        return { scale: this.scale };
      }
      const i = TIER_ORDER.indexOf(this.tier);
      if (i > 0) {
        this.tier = TIER_ORDER[i - 1];
        this.scale = Math.min(this.maxScale, this.scale * 1.25);
        this.cooldown = this.cooldownFrames * 2;
        return { scale: this.scale, tier: this.tier };
      }
    } else if (ratio < 0.7) {
      // Headroom. Raise resolution first, then the tier.
      if (this.scale < this.maxScale - 1e-3) {
        this.scale = Math.min(this.maxScale, this.scale * 1.1);
        this.cooldown = this.cooldownFrames;
        return { scale: this.scale };
      }
      const i = TIER_ORDER.indexOf(this.tier);
      if (i < TIER_ORDER.length - 1 && ratio < 0.5) {
        this.tier = TIER_ORDER[i + 1];
        this.cooldown = this.cooldownFrames * 4;
        return { scale: this.scale, tier: this.tier };
      }
    }
    return null;
  }
}

/** Resolves user options into concrete settings. */
export function resolveQuality(option: QualityOption, hw: HardwareInfo): QualitySettings {
  const tier = option === "adaptive" ? detectTier(hw) : option;
  return { ...QUALITY_TIERS[tier] };
}
