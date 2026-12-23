import { Assets, Texture } from "pixi.js";
import interceptorHullUrl from "../assets/vehicles/interceptor.png";
import interceptorMaskUrl from "../assets/vehicles/interceptor_overlay_mask.png";
import bruiserHullUrl from "../assets/vehicles/bruiser.png";
import scoutHullUrl from "../assets/vehicles/scout.png";

export type ChassisCode = "interceptor" | "bruiser" | "scout";
export type WeaponCode = "mg" | "autocannon" | "rocket";
export type FacingCode = "N" | "E" | "S" | "W";

export interface VehicleVisualSpec {
  chassisCode?: string | null;
  facing?: FacingCode | string | null;
  /** Garage store paint-slot gate: false keeps basic stock blue; true enables custom 3-zone paint */
  overlayUnlocked?: boolean | null;
  /** Optional explicit paint-slot count (0 = stock blue, 1..6 = custom zones unlocked) */
  unlockedPaintSlots?: number | null;
  roofColors?: [string, string, string] | null;
  hoodColors?: [string, string, string] | null;
  weaponCode?: string | null;
  weaponSlot2?: string | null;
  bonusFrontArmor?: number | null;
  bonusBackArmor?: number | null;
  bonusLeftArmor?: number | null;
  bonusRightArmor?: number | null;
}

export interface ResolvedVehicleColors {
  customUnlocked: boolean;
  unlockedSlots: number;
  hoodHex: [string, string, string];
  roofHex: [string, string, string];
  hoodNum: [number, number, number];
  roofNum: [number, number, number];
  previewAlpha: number;
  boardAlpha: number;
  stockBlueHex: string;
  stockBlueNum: number;
}

export interface ChassisOverlayCalibration {
  /** Neutral white-only alpha mask (never color-baked) */
  maskAsset?: string;
  preview: {
    hullScalePct: number;
    maskWidthPct: number;
    hood: { x: number; y: number; width: number; height: number; rx: number };
    roof: { x: number; y: number; width: number; height: number; rx: number };
    weaponSingle: { x: number; y: number; scale: number };
    weaponDual: {
      top: { x: number; y: number; scale: number };
      bottom: { x: number; y: number; scale: number };
    };
  };
  board: {
    spriteScale: number;
    zoneSpanRatio: number;
    hoodStartRatio: number;
    hoodWidthRatio: number;
    hoodHeightRatio: number;
    roofStartRatio: number;
    roofWidthRatio: number;
    roofHeightRatio: number;
    weaponXRatio: number;
    weaponDualYRatio: number;
  };
}

/** Default free-vehicle data colors: blue across all 6 hood/roof regions */
export const DEFAULT_FREE_BLUE_COLORS: [string, string, string] = [
  "#3b82f6",
  "#2563eb",
  "#1d4ed8",
];

/** Preview-only overlay presets for comparing the 3 chassis in the Garage */
export const PREVIEW_CHASSIS_OVERLAY_COLORS: Record<
  ChassisCode,
  [string, string, string]
> = {
  interceptor: [...DEFAULT_FREE_BLUE_COLORS],
  bruiser: ["#22c55e", "#16a34a", "#15803d"],
  scout: ["#f97316", "#ea580c", "#c2410c"],
};

export const STOCK_BLUE_TINT_HEX = "#3b82f6";
export const STOCK_BLUE_TINT_NUM = 0x3b82f6;

export const DEFAULT_ROOF_COLORS: [string, string, string] = [
  ...DEFAULT_FREE_BLUE_COLORS,
];

export const DEFAULT_HOOD_COLORS: [string, string, string] = [
  ...DEFAULT_FREE_BLUE_COLORS,
];

export const CHASSIS_ASSET_MANIFEST: Record<ChassisCode, string> = {
  interceptor: interceptorHullUrl,
  bruiser: bruiserHullUrl,
  scout: scoutHullUrl,
};

export const CHASSIS_OVERLAY_CALIBRATION: Record<ChassisCode, ChassisOverlayCalibration> = {
  interceptor: {
    maskAsset: interceptorMaskUrl,
    preview: {
      hullScalePct: 92,
      maskWidthPct: 92,
      hood: { x: 16, y: 34, width: 38, height: 60, rx: 4 },
      roof: { x: 62, y: 39, width: 48, height: 49, rx: 4 },
      weaponSingle: { x: 58, y: 64, scale: 0.62 },
      weaponDual: {
        top: { x: 58, y: 45, scale: 0.56 },
        bottom: { x: 58, y: 83, scale: 0.56 },
      },
    },
    board: {
      spriteScale: 1.0,
      zoneSpanRatio: 0.62,
      hoodStartRatio: -0.96,
      hoodWidthRatio: 0.97,
      hoodHeightRatio: 1.44,
      roofStartRatio: 0.04,
      roofWidthRatio: 0.99,
      roofHeightRatio: 1.25,
      weaponXRatio: -0.02,
      weaponDualYRatio: 0.44,
    },
  },
  bruiser: {
    preview: {
      hullScalePct: 88,
      maskWidthPct: 94,
      hood: { x: 20, y: 43, width: 36, height: 42, rx: 2 },
      roof: { x: 68, y: 44, width: 34, height: 40, rx: 2 },
      weaponSingle: { x: 64, y: 64, scale: 0.74 },
      weaponDual: {
        top: { x: 64, y: 46, scale: 0.65 },
        bottom: { x: 64, y: 82, scale: 0.65 },
      },
    },
    board: {
      spriteScale: 0.94,
      zoneSpanRatio: 0.46,
      hoodStartRatio: -0.88,
      hoodWidthRatio: 0.72,
      hoodHeightRatio: 0.86,
      roofStartRatio: 0.2,
      roofWidthRatio: 0.62,
      roofHeightRatio: 0.82,
      weaponXRatio: 0.02,
      weaponDualYRatio: 0.44,
    },
  },
  scout: {
    preview: {
      hullScalePct: 88,
      maskWidthPct: 94,
      hood: { x: 22, y: 47, width: 32, height: 34, rx: 3 },
      roof: { x: 68, y: 48, width: 30, height: 32, rx: 4 },
      weaponSingle: { x: 64, y: 64, scale: 0.7 },
      weaponDual: {
        top: { x: 64, y: 49, scale: 0.62 },
        bottom: { x: 64, y: 79, scale: 0.62 },
      },
    },
    board: {
      spriteScale: 0.94,
      zoneSpanRatio: 0.46,
      hoodStartRatio: -0.82,
      hoodWidthRatio: 0.62,
      hoodHeightRatio: 0.74,
      roofStartRatio: 0.18,
      roofWidthRatio: 0.58,
      roofHeightRatio: 0.72,
      weaponXRatio: 0.03,
      weaponDualYRatio: 0.4,
    },
  },
};

export function isOverlayActive(spec: VehicleVisualSpec): boolean {
  if (typeof spec.unlockedPaintSlots === "number") {
    return spec.unlockedPaintSlots > 0;
  }
  return Boolean(spec.overlayUnlocked);
}

export function normalizeChassisCode(raw?: string | null): ChassisCode {
  const v = (raw || "").toLowerCase();
  if (v === "bruiser") return "bruiser";
  if (v === "scout") return "scout";
  return "interceptor";
}

export function normalizeWeaponCode(raw?: string | null): WeaponCode {
  const v = (raw || "").toLowerCase();
  if (v === "autocannon") return "autocannon";
  if (v === "rocket") return "rocket";
  return "mg";
}

export function normalizeColorTriplet(
  raw: unknown,
  fallback: [string, string, string] = DEFAULT_FREE_BLUE_COLORS
): [string, string, string] {
  if (!Array.isArray(raw) || raw.length !== 3) return fallback;
  const hexRe = /^#[0-9a-fA-F]{6}$/;
  const out = raw.map((c, i) =>
    typeof c === "string" && hexRe.test(c) ? c : fallback[i]
  );
  return [out[0], out[1], out[2]];
}

export function parseHexColor(hex: string | undefined, fallback: number): number {
  if (!hex || typeof hex !== "string") return fallback;
  const cleaned = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return fallback;
  return Number.parseInt(cleaned, 16);
}

/**
 * Single source of truth for both VehiclePreview and BattleCanvas:
 * - Always resolves 3 hood + 3 roof colors (defaulting to stock blue).
 * - Unlocked slots render purchased colors; locked or empty/null slots fall
 *   back to DEFAULT_FREE_BLUE_COLORS so the free blue pack is never lost.
 * - Matches boardAlpha (0.72 unlocked) closely to previewAlpha (0.62 unlocked).
 */
export function resolveVehicleColorZones(
  spec: VehicleVisualSpec
): ResolvedVehicleColors {
  const chassis = normalizeChassisCode(spec.chassisCode);
  const rawSlots =
    typeof spec.unlockedPaintSlots === "number"
      ? Math.max(0, Math.min(6, Math.floor(spec.unlockedPaintSlots)))
      : spec.overlayUnlocked
        ? 6
        : 0;

  const customUnlocked = rawSlots > 0;
  const hoodSource = normalizeColorTriplet(spec.hoodColors, DEFAULT_FREE_BLUE_COLORS);
  const roofSource = normalizeColorTriplet(spec.roofColors, DEFAULT_FREE_BLUE_COLORS);

  const hoodHex: [string, string, string] = [
    rawSlots >= 1 ? hoodSource[0] : DEFAULT_FREE_BLUE_COLORS[0],
    rawSlots >= 2 ? hoodSource[1] : DEFAULT_FREE_BLUE_COLORS[1],
    rawSlots >= 3 ? hoodSource[2] : DEFAULT_FREE_BLUE_COLORS[2],
  ];
  const roofHex: [string, string, string] = [
    rawSlots >= 4 ? roofSource[0] : DEFAULT_FREE_BLUE_COLORS[0],
    rawSlots >= 5 ? roofSource[1] : DEFAULT_FREE_BLUE_COLORS[1],
    rawSlots >= 6 ? roofSource[2] : DEFAULT_FREE_BLUE_COLORS[2],
  ];

  void chassis;

  const previewAlpha = customUnlocked ? 0.62 : 0.44;
  const boardAlpha = customUnlocked ? 0.72 : 0.48;

  return {
    customUnlocked,
    unlockedSlots: rawSlots,
    hoodHex,
    roofHex,
    hoodNum: [
      parseHexColor(hoodHex[0], STOCK_BLUE_TINT_NUM),
      parseHexColor(hoodHex[1], STOCK_BLUE_TINT_NUM),
      parseHexColor(hoodHex[2], STOCK_BLUE_TINT_NUM),
    ],
    roofNum: [
      parseHexColor(roofHex[0], STOCK_BLUE_TINT_NUM),
      parseHexColor(roofHex[1], STOCK_BLUE_TINT_NUM),
      parseHexColor(roofHex[2], STOCK_BLUE_TINT_NUM),
    ],
    previewAlpha,
    boardAlpha,
    stockBlueHex: STOCK_BLUE_TINT_HEX,
    stockBlueNum: STOCK_BLUE_TINT_NUM,
  };
}

/**
 * Hull PNGs are authored with the front on the left (-X) and rear on the right (+X).
 * Rotation maps facing to canvas angle:
 * - W (left): 0 rad
 * - N (up): +PI/2 rad
 * - E (right): PI rad
 * - S (down): -PI/2 rad
 */
export function getFacingAngle(facing: string | null | undefined): number {
  switch (facing) {
    case "W":
      return 0;
    case "N":
      return Math.PI / 2;
    case "S":
      return -Math.PI / 2;
    case "E":
    default:
      return Math.PI;
  }
}

const textureCache = new Map<string, Texture>();
const inflightCache = new Map<string, Promise<Texture>>();

async function loadTextureByUrl(cacheKey: string, url: string): Promise<Texture> {
  const cached = textureCache.get(cacheKey);
  if (cached) return cached;

  const inflight = inflightCache.get(cacheKey);
  if (inflight) return inflight;

  const promise = (async () => {
    const tex = (await Assets.load<Texture>({
      src: url,
      data: {
        scaleMode: "linear",
        autoGenerateMipmaps: true,
      },
    })) as Texture;
    textureCache.set(cacheKey, tex);
    inflightCache.delete(cacheKey);
    return tex;
  })();

  inflightCache.set(cacheKey, promise);
  return promise;
}

export async function loadChassisTexture(chassis: ChassisCode): Promise<Texture> {
  return loadTextureByUrl(`hull:${chassis}`, CHASSIS_ASSET_MANIFEST[chassis]);
}

export async function loadChassisMaskTexture(
  chassis: ChassisCode
): Promise<Texture | null> {
  const maskUrl = CHASSIS_OVERLAY_CALIBRATION[chassis].maskAsset;
  if (!maskUrl) return null;
  return loadTextureByUrl(`mask:${chassis}`, maskUrl);
}

export async function preloadAllChassisTextures(): Promise<void> {
  await Promise.all([
    loadChassisTexture("interceptor"),
    loadChassisTexture("bruiser"),
    loadChassisTexture("scout"),
    loadChassisMaskTexture("interceptor"),
  ]);
}