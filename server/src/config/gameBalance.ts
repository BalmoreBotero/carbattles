export type FacingDir = "N" | "E" | "S" | "W";

export type ArmorSide =
  | "frontArmor"
  | "backArmor"
  | "rightArmor"
  | "leftArmor"
  | "topArmor"
  | "underArmor";

export interface StockLoadout {
  code: string;
  maxHp: number;
  moveRange: number;
  attackPower: number;
  accelRate: number;
  weightDm: number;
  handlingClass: number;
  frontArmor: number;
  backArmor: number;
  rightArmor: number;
  leftArmor: number;
  topArmor: number;
  underArmor: number;
  tireHp: number;
  defaultWeapon: string;
}

export interface WeaponProfile {
  code: string;
  label: string;
  toHitTarget: number;
  diceCount: number;
  maxRange: number;
  bonusDamage: number;
}

export interface RageQuitTier {
  minTurns: number;
  minDamage: number;
  credits: number;
  label: string;
}

export const BASE_TOP_SPEED = 80;
export const MAX_DROPPED_HAZARDS_PER_PLAYER = 3;
export const TURN_TIMEOUT_SECONDS = 75;

// Anti-farming & match settlement constants
export const MIN_ACTIVE_ACTIONS_FOR_SETTLEMENT = 6; // strictly > 5 actions
export const MIN_TURNS_FOR_RAGE_QUIT_TIER = 2;
export const WIN_CREDITS_REWARD = 100;
export const DEFEAT_KILL_CREDITS_REWARD = 20;

export const RAGE_QUIT_TIERS: RageQuitTier[] = [
  { minTurns: 10, minDamage: 110, credits: 60, label: "Tier 2 Long Match" },
  { minTurns: 6, minDamage: 60, credits: 30, label: "Tier 1 Extended Match" },
];

export const STOCK_LOADOUTS: Record<string, StockLoadout> = {
  interceptor: {
    code: "interceptor",
    maxHp: 100,
    moveRange: 3,
    attackPower: 30,
    accelRate: 10,
    weightDm: 1,
    handlingClass: 3,
    frontArmor: 15,
    backArmor: 5,
    rightArmor: 10,
    leftArmor: 10,
    topArmor: 5,
    underArmor: 5,
    tireHp: 20,
    defaultWeapon: "mg",
  },
  bruiser: {
    code: "bruiser",
    maxHp: 130,
    moveRange: 2,
    attackPower: 35,
    accelRate: 5,
    weightDm: 2,
    handlingClass: 2,
    frontArmor: 25,
    backArmor: 10,
    rightArmor: 15,
    leftArmor: 15,
    topArmor: 8,
    underArmor: 8,
    tireHp: 26,
    defaultWeapon: "autocannon",
  },
  scout: {
    code: "scout",
    maxHp: 85,
    moveRange: 4,
    attackPower: 25,
    accelRate: 15,
    weightDm: 1,
    handlingClass: 4,
    frontArmor: 10,
    backArmor: 5,
    rightArmor: 10,
    leftArmor: 10,
    topArmor: 4,
    underArmor: 4,
    tireHp: 18,
    defaultWeapon: "rocket",
  },
};

export const WEAPON_PROFILES: Record<string, WeaponProfile> = {
  mg: {
    code: "mg",
    label: "Machine Gun (7+ on 2d, 1d)",
    toHitTarget: 7,
    diceCount: 1,
    maxRange: 3,
    bonusDamage: 0,
  },
  autocannon: {
    code: "autocannon",
    label: "Autocannon (6+ on 2d, 3d+2)",
    toHitTarget: 6,
    diceCount: 3,
    maxRange: 4,
    bonusDamage: 2,
  },
  rocket: {
    code: "rocket",
    label: "Rocket Launcher (8+ on 2d, 2d+4)",
    toHitTarget: 8,
    diceCount: 2,
    maxRange: 5,
    bonusDamage: 4,
  },
};

export const DEFAULT_SPAWNS: Array<{ x: number; y: number; facing: FacingDir }> = [
  { x: 1, y: 1, facing: "E" },
  { x: 8, y: 8, facing: "W" },
  { x: 8, y: 1, facing: "S" },
  { x: 1, y: 8, facing: "N" },
];

export const DEFAULT_OBSTACLES = [
  { x: 4, y: 4 },
  { x: 5, y: 4 },
  { x: 4, y: 5 },
  { x: 5, y: 5 },
  { x: 2, y: 6 },
  { x: 7, y: 3 },
];

export const DEFAULT_HAZARDS: Array<{ x: number; y: number; kind: "oil" | "spikes" | "boost" }> = [
  { x: 3, y: 3, kind: "oil" },
  { x: 6, y: 6, kind: "oil" },
  { x: 2, y: 4, kind: "spikes" },
  { x: 7, y: 5, kind: "spikes" },
  { x: 3, y: 7, kind: "boost" },
  { x: 6, y: 2, kind: "boost" },
];