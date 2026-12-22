export type ColorTriplet = [string, string, string];

export const DEFAULT_BLUE_TRIPLE: ColorTriplet = [
  "#3b82f6",
  "#2563eb",
  "#1d4ed8",
];

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function normalizeHex(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  return HEX_RE.test(trimmed) ? trimmed.toLowerCase() : fallback;
}

export function normalizeColorTriplet(
  raw: unknown,
  fallback: ColorTriplet = DEFAULT_BLUE_TRIPLE
): ColorTriplet {
  if (!Array.isArray(raw) || raw.length !== 3) return fallback;
  return [
    normalizeHex(raw[0], fallback[0]),
    normalizeHex(raw[1], fallback[1]),
    normalizeHex(raw[2], fallback[2]),
  ];
}

export function clampPaintSlots(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(6, Math.floor(raw)));
}

export function resolvePaintEntitlements(row: any): {
  overlayUnlocked: boolean;
  unlockedPaintSlots: number;
  roofColors: ColorTriplet;
  hoodColors: ColorTriplet;
} {
  const unlockedPaintSlots = clampPaintSlots(
    row?.unlocked_paint_slots ?? row?.unlockedPaintSlots ?? 0
  );
  const overlayUnlocked =
    Boolean(row?.overlay_unlocked ?? row?.overlayUnlocked) || unlockedPaintSlots > 0;
  const roofColors = normalizeColorTriplet(row?.roof_colors ?? row?.roofColors, DEFAULT_BLUE_TRIPLE);
  const hoodColors = normalizeColorTriplet(row?.hood_colors ?? row?.hoodColors, DEFAULT_BLUE_TRIPLE);
  return {
    overlayUnlocked,
    unlockedPaintSlots,
    roofColors,
    hoodColors,
  };
}