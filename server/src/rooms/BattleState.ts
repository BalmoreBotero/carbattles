import { Schema, MapSchema, ArraySchema, type } from "@colyseus/schema";

export class CarPlayer extends Schema {
  @type("string") sessionId: string = "";
  @type("string") playerId: string = "";
  @type("string") username: string = "Driver";
  @type("string") loadoutCode: string = "interceptor";
  @type("string") weaponCode: string = "mg";
  @type("string") weaponSlot2: string = "";
  @type("number") maxWeaponRange: number = 3;
  @type("string") team: string = "";
  @type("string") lastTerrain: string = "none";
  @type("string") facing: "N" | "E" | "S" | "W" = "E";
  @type("string") crashStatus: string = "none";
  @type("boolean") overlayUnlocked: boolean = false;
  @type("number") unlockedPaintSlots: number = 0;
  @type("string") roofColor1: string = "#3b82f6";
  @type("string") roofColor2: string = "#2563eb";
  @type("string") roofColor3: string = "#1d4ed8";
  @type("string") hoodColor1: string = "#3b82f6";
  @type("string") hoodColor2: string = "#2563eb";
  @type("string") hoodColor3: string = "#1d4ed8";
  @type("number") score: number = 0;
  @type("number") seatOrder: number = 1;
  @type("number") x: number = 0;
  @type("number") y: number = 0;
  @type("number") speed: number = 20;
  @type("number") maxSpeed: number = 80;
  @type("number") accelRate: number = 10;
  @type("number") weightDm: number = 1;
  @type("number") handlingClass: number = 3;
  @type("number") handlingStatus: number = 3;
  @type("number") hp: number = 100;
  @type("number") maxHp: number = 100;
  @type("number") moveRange: number = 3;
  @type("number") baseMoveRange: number = 3;
  @type("number") attackPower: number = 30;
  @type("number") armor: number = 10;
  @type("number") frontArmor: number = 15;
  @type("number") backArmor: number = 5;
  @type("number") rightArmor: number = 10;
  @type("number") leftArmor: number = 10;
  @type("number") topArmor: number = 5;
  @type("number") underArmor: number = 5;
  @type("number") maxFrontArmor: number = 15;
  @type("number") maxBackArmor: number = 5;
  @type("number") maxRightArmor: number = 10;
  @type("number") maxLeftArmor: number = 10;
  @type("number") maxTopArmor: number = 5;
  @type("number") maxUnderArmor: number = 5;
  @type("number") bonusFrontArmor: number = 0;
  @type("number") bonusBackArmor: number = 0;
  @type("number") bonusRightArmor: number = 0;
  @type("number") bonusLeftArmor: number = 0;
  @type("number") tireHp: number = 20;
  @type("number") maxTireHp: number = 20;
  @type("number") tiresBlown: number = 0;
  @type("number") dropAmmo: number = 3;
  @type("boolean") hasMoved: boolean = false;
  @type("boolean") hasAttacked: boolean = false;
  @type("boolean") hasDropped: boolean = false;
  @type("boolean") eliminated: boolean = false;
}

export class GridObstacle extends Schema {
  @type("number") x: number = 0;
  @type("number") y: number = 0;
}

export class HazardTile extends Schema {
  @type("number") x: number = 0;
  @type("number") y: number = 0;
  @type("string") kind: string = "oil";
}

export class BattleState extends Schema {
  @type("string") phase: "waiting" | "playing" | "finished" = "waiting";
  @type("string") scenario: "ffa" | "capture" = "ffa";
  @type("number") turnNumber: number = 1;
  @type("number") turnDeadlineMs: number = 0;
  @type("string") activeSessionId: string = "";
  @type("string") winnerSessionId: string = "";
  @type("string") winnerUsername: string = "";
  @type("number") gridWidth: number = 10;
  @type("number") gridHeight: number = 10;
  @type([GridObstacle]) obstacles = new ArraySchema<GridObstacle>();
  @type([HazardTile]) hazards = new ArraySchema<HazardTile>();
  @type({ map: CarPlayer }) players = new MapSchema<CarPlayer>();
}