import { Assets, Texture } from "pixi.js";
import interceptorHullUrl from "../assets/vehicles/interceptor.png";
import bruiserHullUrl from "../assets/vehicles/bruiser.png";
import scoutHullUrl from "../assets/vehicles/scout.png";

export type ChassisCode = "interceptor" | "bruiser" | "scout";
export type WeaponCode = "mg" | "autocannon" | "rocket";
export type FacingCode = "N" | "E" | "S" | "W";

export interface VehicleVisualSpec {
  chassisCode?: string | null;
  facing?: FacingCode | string | null;
  roofColors?: [string, string, string] | null;
  hoodColors?: [string, string, string] | null;
  weaponCode?: string | null;
  weaponSlot2?: string | null;
  bonusFrontArmor?: number | null;
  bonusBackArmor?: number | null;
  bonusLeftArmor?: number | null;
  bonusRightArmor?: number | null;
}

export interface ChassisOverlayCalibration {
  /** Preview SVG (128x128 viewBox) normalized coordinates */
  preview: {
    hood: { x: number; y: number; width: number; height: number; rx: number };
    roof: { x: number; y: number; width: number; height: number; rx: number };
    weaponSingle: { x: number; y: number; scale: number };
    weaponDual: {
      top: { x: number; y: number; scale: number };
      bottom: { x: number; y: number; scale: number };
    };
  };
  /** BattleCanvas local container ratios relative to halfLen / halfWid */
  board: {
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

export const DEFAULT_ROOF_COLORS: [string, string, string] = [
  "#3fb950",
  "#2ea043",
  "#1b3f36",
];

export const DEFAULT_HOOD_COLORS: [string, string, string] = [
  "#3fb950",
  "#58a6ff",
  "#11161d",
];

export const CHASSIS_ASSET_MANIFEST: Record<ChassisCode, string> = {
  interceptor: interceptorHullUrl,
  bruiser: bruiserHullUrl,
  scout: scoutHullUrl,
};

/**
 * Calibrated for left-facing (-X) hulls inside a 128x128 square frame.
 * `interceptor` is tuned to match the muscle coupe hood/cabin proportions;
 * `bruiser` and `scout` keep dedicated entries for the next tuning pass.
 */
export const CHASSIS_OVERLAY_CALIBRATION: Record<ChassisCode, ChassisOverlayCalibration> = {
  interceptor: {
    preview: {
      hood: { x: 24, y: 49, width: 32, height: 30, rx: 3 },
      roof: { x: 74, y: 50, width: 25, height: 28, rx: 3 },
      weaponSingle: { x: 64, y: 64, scale: 0.72 },
      weaponDual: {
        top: { x: 64, y: 47, scale: 0.65 },
        bottom: { x: 64, y: 81, scale: 0.65 },
      },
    },
    board: {
      hoodStartRatio: -0.84,
      hoodWidthRatio: 0.64,
      hoodHeightRatio: 0.78,
      roofStartRatio: 0.24,
      roofWidthRatio: 0.52,
      roofHeightRatio: 0.72,
      weaponXRatio: 0.04,
      weaponDualYRatio: 0.42,
    },
  },
  bruiser: {
    preview: {
      hood: { x: 22, y: 47, width: 34, height: 34, rx: 2 },
      roof: { x: 72, y: 48, width: 28, height: 32, rx: 2 },
      weaponSingle: { x: 64, y: 64, scale: 0.78 },
      weaponDual: {
        top: { x: 64, y: 46, scale: 0.68 },
        bottom: { x: 64, y: 82, scale: 0.68 },
      },
    },
    board: {
      hoodStartRatio: -0.86,
      hoodWidthRatio: 0.68,
      hoodHeightRatio: 0.82,
      roofStartRatio: 0.22,
      roofWidthRatio: 0.58,
      roofHeightRatio: 0.78,
      weaponXRatio: 0.02,
      weaponDualYRatio: 0.44,
    },
  },
  scout: {
    preview: {
      hood: { x: 26, y: 51, width: 28, height: 26, rx: 3 },
      roof: { x: 72, y: 51, width: 26, height: 26, rx: 4 },
      weaponSingle: { x: 64, y: 64, scale: 0.72 },
      weaponDual: {
        top: { x: 64, y: 49, scale: 0.64 },
        bottom: { x: 64, y: 79, scale: 0.64 },
      },
    },
    board: {
      hoodStartRatio: -0.8,
      hoodWidthRatio: 0.58,
      hoodHeightRatio: 0.7,
      roofStartRatio: 0.2,
      roofWidthRatio: 0.56,
      roofHeightRatio: 0.7,
      weaponXRatio: 0.03,
      weaponDualYRatio: 0.4,
    },
  },
};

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
  fallback: [string, string, string]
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

const textureCache = new Map<ChassisCode, Texture>();
const inflightCache = new Map<ChassisCode, Promise<Texture>>();

/**
 * Loads and caches the normalized hull texture once using smooth (linear)
 * scaling so downscaled 24-40px board tiles avoid nearest-neighbor shimmer.
 */
export async function loadChassisTexture(
  chassis: ChassisCode
): Promise<Texture> {
  const cached = textureCache.get(chassis);
  if (cached) return cached;

  const inflight = inflightCache.get(chassis);
  if (inflight) return inflight;

  const url = CHASSIS_ASSET_MANIFEST[chassis];
  const promise = (async () => {
    const tex = (await Assets.load<Texture>({
      src: url,
      data: {
        scaleMode: "linear",
        autoGenerateMipmaps: true,
      },
    })) as Texture;
    textureCache.set(chassis, tex);
    inflightCache.delete(chassis);
    return tex;
  })();

  inflightCache.set(chassis, promise);
  return promise;
}

export async function preloadAllChassisTextures(): Promise<void> {
  await Promise.all([
    loadChassisTexture("interceptor"),
    loadChassisTexture("bruiser"),
    loadChassisTexture("scout"),
  ]);
}