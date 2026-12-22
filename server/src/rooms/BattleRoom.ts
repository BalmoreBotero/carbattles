import { Room, Client, ServerError } from "colyseus";
import { BattleState, CarPlayer, GridObstacle, HazardTile } from "./BattleState";
import { supabaseAdmin } from "../lib/supabaseAdmin";
import {
  DEFAULT_BLUE_TRIPLE,
  normalizeColorTriplet,
  resolvePaintEntitlements,
} from "../lib/vehiclePaint";
import {
  appendMatchLog,
  removeMatch,
  updateMatchSnapshot,
  type MatchPhase,
  type SpectatorPlayerView,
} from "../lib/matchRegistry";
import {
  type FacingDir,
  type ArmorSide,
  BASE_TOP_SPEED,
  MAX_DROPPED_HAZARDS_PER_PLAYER,
  TURN_TIMEOUT_SECONDS,
  MIN_ACTIVE_ACTIONS_FOR_SETTLEMENT,
  MIN_TURNS_FOR_RAGE_QUIT_TIER,
  WIN_CREDITS_REWARD,
  DEFEAT_KILL_CREDITS_REWARD,
  RAGE_QUIT_TIERS,
  STOCK_LOADOUTS,
  WEAPON_PROFILES,
  DEFAULT_SPAWNS,
  DEFAULT_OBSTACLES,
} from "../config/gameBalance";

const MAX_DRIVER_NAME_LENGTH = 16;

interface JoinOptions {
  accessToken?: string;
  driverName?: string;
  scenario?: "ffa" | "capture";
}

interface VerifiedVehicleLoadout {
  vehicleId: string;
  chassisCode: string;
  weaponCode: string;
  weaponSlot2: string;
  overlayUnlocked: boolean;
  unlockedPaintSlots: number;
  roofColors: [string, string, string];
  hoodColors: [string, string, string];
  bonusFrontArmor: number;
  bonusBackArmor: number;
  bonusRightArmor: number;
  bonusLeftArmor: number;
}

interface VerifiedAuth {
  playerId: string;
  username: string;
  wins: number;
  vehicle: VerifiedVehicleLoadout;
}

interface ModifierItem {
  source: "distance" | "damage" | "oil" | "spikes" | "boost";
  value: number;
}

interface MapQuadrant {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

interface PlayerTelemetry {
  sessionId: string;
  playerId: string;
  username: string;
  wins: number;
  movesCount: number;
  attacksCount: number;
  ramsCount: number;
  dropsCount: number;
  damageDealt: number;
  damageTaken: number;
  activeTurnsParticipated: number;
  eliminatedByActiveCombat: boolean;
  leftBeforeDefeat: boolean;
}

function normalizeDriverName(raw?: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return Array.from(trimmed).slice(0, MAX_DRIVER_NAME_LENGTH).join("");
}

function isAccountEmail(value: string, accountEmail?: string | null): boolean {
  if (!accountEmail) return false;
  return value.trim().toLowerCase() === accountEmail.trim().toLowerCase();
}

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const temp = arr[i];
    arr[i] = arr[j];
    arr[j] = temp;
  }
  return arr;
}

function rollDie(): number {
  return Math.floor(Math.random() * 6) + 1;
}

function roll2dDetail(): { d1: number; d2: number; sum: number } {
  const d1 = rollDie();
  const d2 = rollDie();
  return { d1, d2, sum: d1 + d2 };
}

function formatSigned(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

function computeFacing(dx: number, dy: number, fallback: FacingDir): FacingDir {
  if (dx === 0 && dy === 0) return fallback;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx > 0 ? "E" : "W";
  }
  return dy > 0 ? "S" : "N";
}

function turnDelta(a: FacingDir, b: FacingDir): number {
  const order: FacingDir[] = ["N", "E", "S", "W"];
  const diff = Math.abs(order.indexOf(a) - order.indexOf(b));
  return diff === 3 ? 1 : diff;
}

function behindTile(x: number, y: number, facing: FacingDir): { x: number; y: number } {
  if (facing === "E") return { x: x - 1, y };
  if (facing === "W") return { x: x + 1, y };
  if (facing === "S") return { x, y: y - 1 };
  return { x, y: y + 1 };
}

export class BattleRoom extends Room {
  state = new BattleState();
  maxClients = 4;
  private turnTimer: ReturnType<typeof setTimeout> | null = null;
  private hasMatchLocked = false;
  private hasSettled = false;
  private telemetry = new Map<string, PlayerTelemetry>();

  private getTelemetry(
    sessionId: string,
    playerId = "",
    username = "Driver",
    wins = 0
  ): PlayerTelemetry {
    let entry = this.telemetry.get(sessionId);
    if (!entry) {
      entry = {
        sessionId,
        playerId,
        username,
        wins,
        movesCount: 0,
        attacksCount: 0,
        ramsCount: 0,
        dropsCount: 0,
        damageDealt: 0,
        damageTaken: 0,
        activeTurnsParticipated: 0,
        eliminatedByActiveCombat: false,
        leftBeforeDefeat: false,
      };
      this.telemetry.set(sessionId, entry);
    }
    return entry;
  }

  private isEligibleActivePlayer(t: PlayerTelemetry): boolean {
    const actionSum = t.movesCount + t.attacksCount + t.ramsCount + t.dropsCount;
    return actionSum >= MIN_ACTIVE_ACTIONS_FOR_SETTLEMENT;
  }

  async onAuth(_client: Client, options: JoinOptions = {}): Promise<VerifiedAuth> {
    const token = options?.accessToken;
    if (!token) {
      throw new ServerError(401, "Authentication required. Please sign in again.");
    }
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !data?.user) {
      throw new ServerError(401, "Invalid or expired session. Please sign in again.");
    }
    const requestedName = normalizeDriverName(options?.driverName);
    if (!requestedName) {
      throw new ServerError(400, "Driver Name is required and cannot be only spaces.");
    }
    if (isAccountEmail(requestedName, data.user.email)) {
      throw new ServerError(400, "Please choose a Driver Name instead of your email address.");
    }
    const { data: savedProfileRows, error: saveError } = await supabaseAdmin.rpc(
      "save_driver_name",
      {
        target_player_id: data.user.id,
        desired_name: requestedName,
      }
    );
    if (saveError) {
      if (saveError.code === "23505" || /already taken/i.test(saveError.message || "")) {
        throw new ServerError(409, "That Driver Name is already taken. Please choose another.");
      }
      if (saveError.code === "P0001" || /every 24 hours/i.test(saveError.message || "")) {
        throw new ServerError(
          429,
          saveError.message || "Driver Name can only be changed once every 24 hours."
        );
      }
      throw new ServerError(400, saveError.message || "Could not verify Driver Name.");
    }
    const savedProfile = Array.isArray(savedProfileRows) ? savedProfileRows[0] : savedProfileRows;
    let vehicleId: string | null = savedProfile?.preferred_vehicle_id || null;
    if (!vehicleId) {
      const { data: ensuredId, error: ensureErr } = await supabaseAdmin.rpc(
        "ensure_starter_vehicle",
        { target_player_id: data.user.id }
      );
      if (ensureErr) {
        console.error("ensure_starter_vehicle failed in onAuth:", ensureErr);
      }
      vehicleId = ensuredId || null;
    }
    const { data: vehicleRow } = vehicleId
      ? await supabaseAdmin
          .from("vehicles")
          .select(
            "id, chassis_code, weapon_slot, weapon_slot_2, overlay_unlocked, unlocked_paint_slots, roof_colors, hood_colors, bonus_front_armor, bonus_back_armor, bonus_right_armor, bonus_left_armor"
          )
          .eq("id", vehicleId)
          .eq("owner_id", data.user.id)
          .maybeSingle()
      : { data: null };
    const chassisCode =
      typeof vehicleRow?.chassis_code === "string" && STOCK_LOADOUTS[vehicleRow.chassis_code]
        ? vehicleRow.chassis_code
        : "interceptor";
    const loadout = STOCK_LOADOUTS[chassisCode] || STOCK_LOADOUTS.interceptor;
    const weaponCode =
      typeof vehicleRow?.weapon_slot === "string" && WEAPON_PROFILES[vehicleRow.weapon_slot]
        ? vehicleRow.weapon_slot
        : loadout.defaultWeapon;
    const weaponSlot2 =
      typeof vehicleRow?.weapon_slot_2 === "string" && WEAPON_PROFILES[vehicleRow.weapon_slot_2]
        ? vehicleRow.weapon_slot_2
        : "";
    const paint = resolvePaintEntitlements(vehicleRow);

    return {
      playerId: data.user.id,
      username: typeof savedProfile?.username === "string" ? savedProfile.username : requestedName,
      wins: Math.max(0, Number(savedProfile?.wins ?? 0)),
      vehicle: {
        vehicleId: vehicleRow?.id || String(vehicleId || ""),
        chassisCode: loadout.code,
        weaponCode,
        weaponSlot2,
        overlayUnlocked: paint.overlayUnlocked,
        unlockedPaintSlots: paint.unlockedPaintSlots,
        roofColors: paint.roofColors,
        hoodColors: paint.hoodColors,
        bonusFrontArmor: Math.max(0, Number(vehicleRow?.bonus_front_armor ?? 0)),
        bonusBackArmor: Math.max(0, Number(vehicleRow?.bonus_back_armor ?? 0)),
        bonusRightArmor: Math.max(0, Number(vehicleRow?.bonus_right_armor ?? 0)),
        bonusLeftArmor: Math.max(0, Number(vehicleRow?.bonus_left_armor ?? 0)),
      },
    };
  }

  onCreate(options: JoinOptions = {}) {
    this.state.gridWidth = 10;
    this.state.gridHeight = 10;
    this.state.scenario = options.scenario === "capture" ? "capture" : "ffa";
    this.state.turnDeadlineMs = 0;
    for (const obs of DEFAULT_OBSTACLES) {
      const item = new GridObstacle();
      item.x = obs.x;
      item.y = obs.y;
      this.state.obstacles.push(item);
    }
    this.generateRandomHazards();

    this.onMessage("drop_weapon", (client: Client, payload: { kind: "oil" | "spikes" }) => {
      if (this.state.phase !== "playing") return;
      if (client.sessionId !== this.state.activeSessionId) {
        client.send("error_msg", { message: "Not your turn." });
        return;
      }
      const actor = this.state.players.get(client.sessionId);
      if (!actor || actor.eliminated || actor.hasDropped) {
        client.send("error_msg", { message: "Dropped weapon already used this turn." });
        return;
      }
      if (actor.dropAmmo <= 0) {
        client.send("error_msg", { message: "No dropped weapon ammo left this match." });
        return;
      }
      const dropKind = payload?.kind === "spikes" ? "spikes" : "oil";
      const spot = behindTile(actor.x, actor.y, actor.facing);
      if (!this.isTileWalkable(spot.x, spot.y)) {
        client.send("error_msg", { message: "Cannot drop hazard there; tile is blocked." });
        return;
      }
      const tile = new HazardTile();
      tile.x = spot.x;
      tile.y = spot.y;
      tile.kind = dropKind;
      this.state.hazards.push(tile);
      actor.hasDropped = true;
      actor.dropAmmo = Math.max(0, actor.dropAmmo - 1);
      const tel = this.getTelemetry(client.sessionId, actor.playerId, actor.username);
      tel.dropsCount += 1;
      this.activateMatchOnFirstAction("hazard drop");
      this.logPublic(
        `${actor.username} dropped ${dropKind.toUpperCase()} at (${spot.x},${spot.y}) (${actor.dropAmmo} ammo left).`
      );
    });

    this.onMessage("set_speed", (client: Client, payload: { mode: "accel" | "brake" }) => {
      if (this.state.phase !== "playing") return;
      if (client.sessionId !== this.state.activeSessionId) {
        client.send("error_msg", { message: "Not your turn." });
        return;
      }
      const actor = this.state.players.get(client.sessionId);
      if (!actor || actor.eliminated) return;
      this.syncTireLimits(actor);
      if (payload?.mode === "accel") {
        if (actor.speed >= actor.maxSpeed) {
          this.syncMoveRangeWithSpeed(actor);
          client.send("error_msg", {
            message: `Already at max speed (${actor.maxSpeed} mph with ${actor.tiresBlown} blown tires).`,
          });
          return;
        }
        actor.speed = Math.min(actor.maxSpeed, actor.speed + actor.accelRate);
        this.syncMoveRangeWithSpeed(actor);
        this.logPublic(
          `${actor.username} accelerated to ${actor.speed}/${actor.maxSpeed} mph (Move Range: ${actor.moveRange} tiles).`
        );
      } else {
        const prevSpeed = actor.speed;
        actor.speed = Math.max(0, actor.speed - 15);
        this.syncMoveRangeWithSpeed(actor);
        if (prevSpeed - actor.speed > 10) {
          actor.handlingStatus = Math.max(-6, actor.handlingStatus - 1);
          const ctrl = this.runControlCheck(actor, "hard brake");
          this.logPublic(
            `${actor.username} braked hard to ${actor.speed}/${actor.maxSpeed} mph | ${ctrl}`
          );
        } else {
          this.logPublic(
            `${actor.username} braked to ${actor.speed}/${actor.maxSpeed} mph (Move Range: ${actor.moveRange} tiles).`
          );
        }
      }
    });

    this.onMessage("ram", (client: Client, payload: { targetSessionId: string }) => {
      if (this.state.phase !== "playing") return;
      if (client.sessionId !== this.state.activeSessionId) {
        client.send("error_msg", { message: "Not your turn." });
        return;
      }
      const rammer = this.state.players.get(client.sessionId);
      const target = this.state.players.get(payload?.targetSessionId);
      if (!rammer || rammer.eliminated || rammer.hasMoved) {
        client.send("error_msg", { message: "Cannot ram right now." });
        return;
      }
      if (!target || target.eliminated || target.sessionId === rammer.sessionId) {
        client.send("error_msg", { message: "Invalid ram target." });
        return;
      }
      const dist = Math.abs(target.x - rammer.x) + Math.abs(target.y - rammer.y);
      if (dist > 2) {
        client.send("error_msg", { message: "Target must be within 2 tiles to ram." });
        return;
      }
      rammer.facing = computeFacing(target.x - rammer.x, target.y - rammer.y, rammer.facing);
      rammer.hasMoved = true;
      const baseDice = rammer.speed >= 40 ? 3 : rammer.speed >= 20 ? 2 : 1;
      let rolled = 0;
      for (let i = 0; i < baseDice; i++) rolled += rollDie();
      const dmgToTarget = Math.max(5, Math.round(rolled * rammer.weightDm));
      const dmgToRammer = Math.max(4, Math.round(rolled * target.weightDm * 0.6));
      const targetSide = this.resolveHitSide(rammer, target);
      const targetArmorVal = Number(target[targetSide] ?? 0);
      (target[targetSide] as number) = Math.max(0, targetArmorVal - Math.ceil(dmgToTarget * 0.5));
      this.recalculateAverageArmor(target);
      const actualTargetHpLoss = Math.min(
        target.hp,
        Math.max(4, dmgToTarget - Math.floor(targetArmorVal * 0.5))
      );
      target.hp = Math.max(0, target.hp - actualTargetHpLoss);
      rammer.frontArmor = Math.max(0, rammer.frontArmor - Math.ceil(dmgToRammer * 0.5));
      this.recalculateAverageArmor(rammer);
      const actualRammerHpLoss = Math.min(
        rammer.hp,
        Math.max(3, dmgToRammer - Math.floor(rammer.frontArmor * 0.5))
      );
      rammer.hp = Math.max(0, rammer.hp - actualRammerHpLoss);
      const ramTel = this.getTelemetry(client.sessionId, rammer.playerId, rammer.username);
      const tgtTel = this.getTelemetry(target.sessionId, target.playerId, target.username);
      ramTel.ramsCount += 1;
      ramTel.damageDealt += actualTargetHpLoss;
      tgtTel.damageTaken += actualTargetHpLoss;
      ramTel.damageTaken += actualRammerHpLoss;
      tgtTel.damageDealt += actualRammerHpLoss;
      rammer.handlingStatus = Math.max(-6, rammer.handlingStatus - 1);
      const ctrl = this.runControlCheck(rammer, "ram impact");
      if (target.hp === 0) {
        target.eliminated = true;
        tgtTel.eliminatedByActiveCombat = true;
        rammer.score += 1;
      }
      if (rammer.hp === 0) {
        rammer.eliminated = true;
        ramTel.eliminatedByActiveCombat = true;
      }
      this.activateMatchOnFirstAction("ram");
      this.logPublic(
        `${rammer.username} RAMMED ${target.username}! Dealt ${actualTargetHpLoss} dmg (${targetSide.replace("Armor", "").toUpperCase()}), took ${actualRammerHpLoss} recoil | ${ctrl}`
      );
      this.checkMatchWinner("combat_ko");
    });

    this.onMessage("move", (client: Client, payload: { x: number; y: number }) => {
      if (this.state.phase !== "playing") return;
      if (client.sessionId !== this.state.activeSessionId) {
        client.send("error_msg", { message: "Not your turn." });
        return;
      }
      const actor = this.state.players.get(client.sessionId);
      if (!actor || actor.eliminated || actor.hasMoved) {
        client.send("error_msg", { message: "Cannot move right now." });
        return;
      }
      const targetX = Math.round(Number(payload?.x));
      const targetY = Math.round(Number(payload?.y));
      if (!this.isTileWalkable(targetX, targetY)) {
        client.send("error_msg", { message: "Tile is blocked or out of bounds." });
        return;
      }
      const distance = Math.abs(targetX - actor.x) + Math.abs(targetY - actor.y);
      if (distance === 0 || distance > actor.moveRange) {
        client.send("error_msg", {
          message: `Move must be between 1 and ${actor.moveRange} tiles away.`,
        });
        return;
      }
      const dx = targetX - actor.x;
      const dy = targetY - actor.y;
      const nextFacing = computeFacing(dx, dy, actor.facing);
      const turnsMade = turnDelta(actor.facing, nextFacing);
      actor.facing = nextFacing;
      actor.x = targetX;
      actor.y = targetY;
      actor.hasMoved = true;
      const actorTel = this.getTelemetry(client.sessionId, actor.playerId, actor.username);
      actorTel.movesCount += 1;
      let controlNote = "";
      if (turnsMade > 0) {
        actor.handlingStatus = Math.max(-6, actor.handlingStatus - turnsMade);
        controlNote = ` | ${this.runControlCheck(actor, "turn")}`;
      }
      const hazardNote = this.applyHazardOnTile(actor, targetX, targetY, actorTel);
      this.activateMatchOnFirstAction("move");
      this.logPublic(`${actor.username} moved to (${targetX},${targetY})${controlNote}${hazardNote}`);
      this.checkMatchWinner("combat_ko");
    });

    this.onMessage("attack", (client: Client, payload: { targetSessionId: string }) => {
      if (this.state.phase !== "playing") return;
      if (client.sessionId !== this.state.activeSessionId) {
        client.send("error_msg", { message: "Not your turn." });
        return;
      }
      const attacker = this.state.players.get(client.sessionId);
      const target = this.state.players.get(payload?.targetSessionId);
      if (!attacker || attacker.eliminated || attacker.hasAttacked) {
        client.send("error_msg", { message: "Cannot attack right now." });
        return;
      }
      if (!target || target.eliminated || target.sessionId === attacker.sessionId) {
        client.send("error_msg", { message: "Invalid target." });
        return;
      }
      const weapon = WEAPON_PROFILES[attacker.weaponCode] || WEAPON_PROFILES.mg;
      const range = Math.abs(target.x - attacker.x) + Math.abs(target.y - attacker.y);
      if (range > weapon.maxRange) {
        client.send("error_msg", {
          message: `Target is out of ${weapon.label} range (max ${weapon.maxRange} tiles).`,
        });
        return;
      }
      const modifiers: ModifierItem[] = [];
      if (range <= 1) modifiers.push({ source: "distance", value: 1 });
      else if (range >= 4) modifiers.push({ source: "distance", value: -1 });
      let damageMod = 0;
      if (attacker.tiresBlown > 0) damageMod -= attacker.tiresBlown;
      if (attacker.hp < Math.ceil(attacker.maxHp * 0.5)) damageMod -= 1;
      if (damageMod !== 0) modifiers.push({ source: "damage", value: damageMod });
      if (attacker.lastTerrain === "oil") modifiers.push({ source: "oil", value: -2 });
      else if (attacker.lastTerrain === "spikes") modifiers.push({ source: "spikes", value: -1 });
      else if (attacker.lastTerrain === "boost") modifiers.push({ source: "boost", value: 1 });
      const totalModifier = modifiers.reduce((sum, m) => sum + m.value, 0);
      const modifierSummary =
        modifiers.length > 0
          ? modifiers.map((m) => `${formatSigned(m.value)} (${m.source})`).join(", ")
          : "0 (none)";
      const dice = roll2dDetail();
      const totalRoll = dice.sum + totalModifier;
      attacker.hasAttacked = true;
      const atkTel = this.getTelemetry(client.sessionId, attacker.playerId, attacker.username);
      const tgtTel = this.getTelemetry(target.sessionId, target.playerId, target.username);
      atkTel.attacksCount += 1;
      this.activateMatchOnFirstAction("attack");
      const rollHeader = `Roll: 2 Dice [${dice.d1}][${dice.d2}] is ${dice.sum} | Modifiers: ${modifierSummary} | Total : ${totalRoll} Rolled Needed: ${weapon.toHitTarget}+ | Target`;
      if (totalRoll < weapon.toHitTarget) {
        this.logPublic(`${attacker.username} fired at ${target.username} — ${rollHeader} (MISS)`);
        return;
      }
      let diceSum = weapon.bonusDamage;
      for (let i = 0; i < weapon.diceCount; i++) {
        diceSum += rollDie();
      }
      const hitSide = this.resolveHitSide(attacker, target);
      const sideArmorValue = Number(target[hitSide] ?? 0);
      const absorbed = Math.min(sideArmorValue, Math.ceil(diceSum * 0.4));
      (target[hitSide] as number) = Math.max(0, sideArmorValue - absorbed);
      this.recalculateAverageArmor(target);
      const rawDamage = Math.round(diceSum * (attacker.attackPower / 30));
      const damage = Math.min(target.hp, Math.max(8, rawDamage - Math.min(target.armor, sideArmorValue)));
      target.hp = Math.max(0, target.hp - damage);
      atkTel.damageDealt += damage;
      tgtTel.damageTaken += damage;
      const tireHit = rollDie() >= 5 ? 6 : 3;
      this.applyTireDamage(target, tireHit);
      if (target.hp === 0) {
        target.eliminated = true;
        tgtTel.eliminatedByActiveCombat = true;
        attacker.score += 1;
      }
      const sideLabel = hitSide.replace("Armor", "").toUpperCase();
      this.logPublic(
        `${attacker.username} hit ${target.username} — ${rollHeader} (HIT ${sideLabel}) -> ${damage} HP (absorbed ${absorbed}) & ${tireHit} tire dmg`
      );
      this.checkMatchWinner("combat_ko");
    });

    this.onMessage("end_turn", (client: Client) => {
      if (this.state.phase !== "playing") return;
      if (client.sessionId !== this.state.activeSessionId) return;
      const endingPlayer = this.state.players.get(client.sessionId);
      if (endingPlayer && !endingPlayer.eliminated) {
        const endTel = this.getTelemetry(client.sessionId, endingPlayer.playerId, endingPlayer.username);
        if (this.isEligibleActivePlayer(endTel)) {
          endTel.activeTurnsParticipated += 1;
        }
        if (this.state.scenario === "capture") {
          if (endingPlayer.x >= 3 && endingPlayer.x <= 6 && endingPlayer.y >= 3 && endingPlayer.y <= 6) {
            endingPlayer.score += 1;
            this.logPublic(`${endingPlayer.username} held the center zone (+1 pt, total ${endingPlayer.score}).`);
          }
        }
      }
      this.checkMatchWinner("capture_objective");
      if (this.state.phase === "playing") {
        this.advanceTurn();
      }
    });
  }

  async onJoin(client: Client, options: JoinOptions = {}, auth?: VerifiedAuth) {
    if (this.hasMatchLocked || this.state.players.size >= this.maxClients) {
      console.warn(
        `Rejecting join for room ${this.roomId}: hasMatchLocked=${this.hasMatchLocked}, locked=${this.locked}, players=${this.state.players.size}/${this.maxClients}`
      );
      const msg =
        this.state.players.size >= this.maxClients
          ? "This match is already full (4/4 players)."
          : "Match is already in progress. Please click Join again for a new room.";
      throw new ServerError(409, msg);
    }
    if (this.locked && !this.hasMatchLocked) {
      try {
        await this.unlock();
      } catch (err) {
        console.warn(`Failed to unlock pre-action room ${this.roomId}:`, err);
      }
    }
    if (options.scenario === "capture" && this.state.players.size === 0) {
      this.state.scenario = "capture";
    }
    const verified = auth || (client.auth as VerifiedAuth | undefined);
    const seatIndex = this.state.players.size;
    const spawn = DEFAULT_SPAWNS[seatIndex % DEFAULT_SPAWNS.length];
    const vSpec = verified?.vehicle;
    const loadout =
      STOCK_LOADOUTS[vSpec?.chassisCode || "interceptor"] || STOCK_LOADOUTS.interceptor;
    const chosenWeapon =
      vSpec?.weaponCode && WEAPON_PROFILES[vSpec.weaponCode]
        ? vSpec.weaponCode
        : loadout.defaultWeapon;
    const weaponProfile = WEAPON_PROFILES[chosenWeapon] || WEAPON_PROFILES.mg;
    const roofColors = normalizeColorTriplet(vSpec?.roofColors, DEFAULT_BLUE_TRIPLE);
    const hoodColors = normalizeColorTriplet(vSpec?.hoodColors, DEFAULT_BLUE_TRIPLE);
    const bonusFront = vSpec?.bonusFrontArmor ?? 0;
    const bonusBack = vSpec?.bonusBackArmor ?? 0;
    const bonusRight = vSpec?.bonusRightArmor ?? 0;
    const bonusLeft = vSpec?.bonusLeftArmor ?? 0;
    const startFrontArmor = loadout.frontArmor + bonusFront;
    const startBackArmor = loadout.backArmor + bonusBack;
    const startRightArmor = loadout.rightArmor + bonusRight;
    const startLeftArmor = loadout.leftArmor + bonusLeft;

    const car = new CarPlayer();
    car.sessionId = client.sessionId;
    car.playerId = verified?.playerId || client.sessionId;
    car.username = verified?.username || `Driver ${seatIndex + 1}`;
    car.loadoutCode = loadout.code;
    car.weaponCode = chosenWeapon;
    car.weaponSlot2 = vSpec?.weaponSlot2 || "";
    car.maxWeaponRange = weaponProfile.maxRange;
    car.overlayUnlocked = Boolean(vSpec?.overlayUnlocked) || (vSpec?.unlockedPaintSlots ?? 0) > 0;
    car.unlockedPaintSlots = Math.max(0, Math.min(6, Number(vSpec?.unlockedPaintSlots ?? 0)));
    car.roofColor1 = roofColors[0];
    car.roofColor2 = roofColors[1];
    car.roofColor3 = roofColors[2];
    car.hoodColor1 = hoodColors[0];
    car.hoodColor2 = hoodColors[1];
    car.hoodColor3 = hoodColors[2];
    car.bonusFrontArmor = bonusFront;
    car.bonusBackArmor = bonusBack;
    car.bonusRightArmor = bonusRight;
    car.bonusLeftArmor = bonusLeft;
    car.team = seatIndex % 2 === 0 ? "A" : "B";
    car.lastTerrain = "none";
    car.facing = spawn.facing;
    car.crashStatus = "none";
    car.score = 0;
    car.seatOrder = seatIndex + 1;
    car.x = spawn.x;
    car.y = spawn.y;
    car.speed = 20;
    car.maxSpeed = BASE_TOP_SPEED;
    car.accelRate = loadout.accelRate;
    car.weightDm = loadout.weightDm;
    car.handlingClass = loadout.handlingClass;
    car.handlingStatus = loadout.handlingClass;
    car.maxHp = loadout.maxHp;
    car.hp = loadout.maxHp;
    car.baseMoveRange = loadout.moveRange;
    car.attackPower = loadout.attackPower;
    car.frontArmor = startFrontArmor;
    car.backArmor = startBackArmor;
    car.rightArmor = startRightArmor;
    car.leftArmor = startLeftArmor;
    car.topArmor = loadout.topArmor;
    car.underArmor = loadout.underArmor;
    car.maxFrontArmor = startFrontArmor;
    car.maxBackArmor = startBackArmor;
    car.maxRightArmor = startRightArmor;
    car.maxLeftArmor = startLeftArmor;
    car.maxTopArmor = loadout.topArmor;
    car.maxUnderArmor = loadout.underArmor;
    this.recalculateAverageArmor(car);
    car.maxTireHp = loadout.tireHp;
    car.tireHp = loadout.tireHp;
    car.tiresBlown = 0;
    car.dropAmmo = MAX_DROPPED_HAZARDS_PER_PLAYER;
    this.syncTireLimits(car);
    this.syncMoveRangeWithSpeed(car);
    this.state.players.set(client.sessionId, car);
    this.getTelemetry(client.sessionId, car.playerId, car.username, verified?.wins ?? 0);

    client.send("room_meta", {
      roomId: this.roomId,
      invitePath: `/?invite=${encodeURIComponent(this.roomId)}`,
    });

    if (this.state.phase === "waiting" && this.state.players.size >= 2) {
      this.state.phase = "playing";
      this.state.activeSessionId = client.sessionId;
      this.state.turnDeadlineMs = 0;
      this.clearTurnTimer();
      this.logPublic(
        `Match ready! ${car.username} goes first. Room stays open for up to ${this.maxClients} players and the timer is paused until the first move, attack, ram, or hazard drop.`
      );
    } else if (this.state.phase === "playing" && !this.hasMatchLocked) {
      this.logPublic(
        `${car.username} joined the match (${this.state.players.size}/${this.maxClients} players). Timer remains paused until the first action.`
      );
    } else {
      this.publishSnapshot();
    }
  }

  onLeave(client: Client) {
    const leaving = this.state.players.get(client.sessionId);
    if (this.state.phase === "waiting") {
      if (leaving) {
        this.state.players.delete(client.sessionId);
        this.telemetry.delete(client.sessionId);
      }
      if (this.state.players.size === 0) {
        removeMatch(this.roomId);
      } else {
        this.publishSnapshot();
      }
      return;
    }
    if (leaving) {
      const wasAlive = !leaving.eliminated;
      leaving.eliminated = true;
      const tel = this.getTelemetry(client.sessionId, leaving.playerId, leaving.username);
      if (wasAlive && !tel.eliminatedByActiveCombat) {
        tel.leftBeforeDefeat = true;
      }
      this.logPublic(`${leaving.username} left the match.`);
    }
    if (this.state.phase === "playing") {
      this.checkMatchWinner("player_left");
      if (this.state.phase === "playing" && this.state.activeSessionId === client.sessionId) {
        this.advanceTurn();
      }
    }
  }

  onDispose() {
    this.clearTurnTimer();
    removeMatch(this.roomId);
  }

  private async settleMatchOnce(
    endReason: "combat_ko" | "capture_objective" | "player_left",
    winnerSessionId: string
  ) {
    if (this.hasSettled) return;
    this.hasSettled = true;
    const allStats = Array.from(this.telemetry.values());
    const activePlayers = allStats.filter((t) => this.isEligibleActivePlayer(t));
    const winnerTel = winnerSessionId ? this.telemetry.get(winnerSessionId) : undefined;
    const winnerIsActive = winnerTel ? this.isEligibleActivePlayer(winnerTel) : false;
    const defeatedActiveOpponents = activePlayers.filter(
      (p) => p.sessionId !== winnerSessionId && p.eliminatedByActiveCombat
    );
    let outcomeType: "defeat_win" | "rage_quit_tier" | "no_payout" = "no_payout";
    const payouts: Array<{
      playerId: string;
      creditsAwarded: number;
      isWinner: boolean;
      defeatedCount: number;
      reason: string;
    }> = [];
    if (
      winnerSessionId &&
      winnerIsActive &&
      defeatedActiveOpponents.length >= 1 &&
      (endReason === "combat_ko" || endReason === "capture_objective")
    ) {
      outcomeType = "defeat_win";
      const totalCredits =
        WIN_CREDITS_REWARD + defeatedActiveOpponents.length * DEFEAT_KILL_CREDITS_REWARD;
      payouts.push({
        playerId: winnerTel!.playerId,
        creditsAwarded: totalCredits,
        isWinner: true,
        defeatedCount: defeatedActiveOpponents.length,
        reason: `Win + ${defeatedActiveOpponents.length} KO(s)`,
      });
      this.logPublic(
        `Settlement: ${winnerTel!.username} earned +${totalCredits} CR (${WIN_CREDITS_REWARD} win + ${defeatedActiveOpponents.length * DEFEAT_KILL_CREDITS_REWARD} KO).`
      );
    } else if (endReason === "player_left") {
      const remainingActive = activePlayers.filter((p) => {
        const car = this.state.players.get(p.sessionId);
        return Boolean(car && !car.eliminated && !p.leftBeforeDefeat);
      });
      for (const rem of remainingActive) {
        if (rem.activeTurnsParticipated < MIN_TURNS_FOR_RAGE_QUIT_TIER) continue;
        const matchedTier = RAGE_QUIT_TIERS.find(
          (tier) => this.state.turnNumber >= tier.minTurns || rem.damageDealt >= tier.minDamage
        );
        if (!matchedTier) continue;
        outcomeType = "rage_quit_tier";
        payouts.push({
          playerId: rem.playerId,
          creditsAwarded: matchedTier.credits,
          isWinner: false,
          defeatedCount: 0,
          reason: matchedTier.label,
        });
        this.logPublic(
          `Settlement: ${rem.username} received +${matchedTier.credits} CR (${matchedTier.label} rage-quit consolation).`
        );
      }
      if (payouts.length === 0) {
        this.logPublic(
          "Settlement: No credits awarded (opponent left before defeat or activity threshold not met)."
        );
      }
    } else {
      this.logPublic("Settlement: No credits awarded (no qualifying active opponent defeated).");
    }
    const winnerPlayerId = outcomeType === "defeat_win" && winnerTel ? winnerTel.playerId : null;
    const { error } = await supabaseAdmin.rpc("settle_match_rewards", {
      p_room_id: this.roomId,
      p_scenario: this.state.scenario,
      p_outcome_type: outcomeType,
      p_winner_player_id: winnerPlayerId,
      p_turns_played: this.state.turnNumber,
      p_payouts: payouts,
    });
    if (error) {
      console.error(`settle_match_rewards RPC error for ${this.roomId}:`, error);
    }
  }

  private publishSnapshot() {
    if (this.state.players.size === 0) {
      removeMatch(this.roomId);
      return;
    }
    const phase: MatchPhase =
      this.state.phase === "playing"
        ? "playing"
        : this.state.phase === "finished"
          ? "finished"
          : "waiting";
    const obstacles: Array<{ x: number; y: number }> = [];
    this.state.obstacles.forEach((o) => {
      obstacles.push({ x: o.x, y: o.y });
    });
    const hazards: Array<{ x: number; y: number; kind: string }> = [];
    this.state.hazards.forEach((h) => {
      hazards.push({ x: h.x, y: h.y, kind: h.kind });
    });
    const players: SpectatorPlayerView[] = Array.from(this.state.players.values())
      .sort((a, b) => a.seatOrder - b.seatOrder)
      .map((p) => ({
        sessionId: p.sessionId,
        username: p.username,
        wins: this.telemetry.get(p.sessionId)?.wins ?? 0,
        loadoutCode: p.loadoutCode || "interceptor",
        weaponCode: p.weaponCode || "mg",
        weaponSlot2: p.weaponSlot2 || "",
        maxWeaponRange: p.maxWeaponRange ?? 3,
        overlayUnlocked: Boolean(p.overlayUnlocked),
        unlockedPaintSlots: Number(p.unlockedPaintSlots ?? 0),
        roofColors: [p.roofColor1, p.roofColor2, p.roofColor3],
        hoodColors: [p.hoodColor1, p.hoodColor2, p.hoodColor3],
        bonusFrontArmor: p.bonusFrontArmor ?? 0,
        bonusBackArmor: p.bonusBackArmor ?? 0,
        bonusRightArmor: p.bonusRightArmor ?? 0,
        bonusLeftArmor: p.bonusLeftArmor ?? 0,
        lastTerrain: p.lastTerrain || "none",
        facing: p.facing || "E",
        crashStatus: p.crashStatus || "none",
        score: p.score ?? 0,
        x: p.x,
        y: p.y,
        speed: p.speed ?? 20,
        maxSpeed: p.maxSpeed ?? 80,
        handlingClass: p.handlingClass ?? 3,
        handlingStatus: p.handlingStatus ?? 3,
        hp: p.hp,
        maxHp: p.maxHp,
        moveRange: p.moveRange ?? 3,
        tireHp: p.tireHp ?? 20,
        maxTireHp: p.maxTireHp ?? 20,
        tiresBlown: p.tiresBlown ?? 0,
        dropAmmo: p.dropAmmo ?? 0,
        frontArmor: p.frontArmor ?? 15,
        backArmor: p.backArmor ?? 5,
        rightArmor: p.rightArmor ?? 10,
        leftArmor: p.leftArmor ?? 10,
        topArmor: p.topArmor ?? 5,
        underArmor: p.underArmor ?? 5,
        maxFrontArmor: p.maxFrontArmor ?? p.frontArmor ?? 15,
        maxBackArmor: p.maxBackArmor ?? p.backArmor ?? 5,
        maxRightArmor: p.maxRightArmor ?? p.rightArmor ?? 10,
        maxLeftArmor: p.maxLeftArmor ?? p.leftArmor ?? 10,
        maxTopArmor: p.maxTopArmor ?? p.topArmor ?? 5,
        maxUnderArmor: p.maxUnderArmor ?? p.underArmor ?? 5,
        hasMoved: Boolean(p.hasMoved),
        hasAttacked: Boolean(p.hasAttacked),
        hasDropped: Boolean(p.hasDropped),
        eliminated: Boolean(p.eliminated),
        isActive: p.sessionId === this.state.activeSessionId,
        isSelf: false,
      }));
    updateMatchSnapshot({
      roomId: this.roomId,
      phase,
      isLocked: Boolean(this.hasMatchLocked || this.locked),
      scenario: this.state.scenario || "ffa",
      gridWidth: this.state.gridWidth,
      gridHeight: this.state.gridHeight,
      turnNumber: this.state.turnNumber,
      turnDeadlineMs: this.state.turnDeadlineMs ?? 0,
      activeSessionId: this.state.activeSessionId,
      winnerSessionId: this.state.winnerSessionId,
      winnerUsername: this.state.winnerUsername,
      maxClients: this.maxClients,
      obstacles,
      hazards,
      players,
    });
  }

  private generateRandomHazards() {
    const gridW = this.state.gridWidth;
    const gridH = this.state.gridHeight;
    const midX = Math.floor(gridW / 2);
    const midY = Math.floor(gridH / 2);
    const quadrants: MapQuadrant[] = [
      { xMin: 0, xMax: midX - 1, yMin: 0, yMax: midY - 1 },
      { xMin: midX, xMax: gridW - 1, yMin: 0, yMax: midY - 1 },
      { xMin: 0, xMax: midX - 1, yMin: midY, yMax: gridH - 1 },
      { xMin: midX, xMax: gridW - 1, yMin: midY, yMax: gridH - 1 },
    ];
    const blocked = new Set<string>();
    for (const obs of DEFAULT_OBSTACLES) blocked.add(`${obs.x},${obs.y}`);
    for (const spawn of DEFAULT_SPAWNS) blocked.add(`${spawn.x},${spawn.y}`);
    const hazardKinds: Array<"oil" | "spikes" | "boost"> = ["oil", "spikes", "boost"];
    const counts: Record<"oil" | "spikes" | "boost", number> = { oil: 0, spikes: 0, boost: 0 };
    for (const kind of hazardKinds) {
      const targetCount = Math.floor(Math.random() * 4);
      const chosenQuadrants = shuffleArray(quadrants).slice(0, targetCount);
      for (const quad of chosenQuadrants) {
        const candidates: Array<{ x: number; y: number }> = [];
        for (let y = quad.yMin; y <= quad.yMax; y++) {
          for (let x = quad.xMin; x <= quad.xMax; x++) {
            if (!blocked.has(`${x},${y}`)) candidates.push({ x, y });
          }
        }
        if (candidates.length === 0) continue;
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        blocked.add(`${pick.x},${pick.y}`);
        const tile = new HazardTile();
        tile.x = pick.x;
        tile.y = pick.y;
        tile.kind = kind;
        this.state.hazards.push(tile);
        counts[kind] += 1;
      }
    }
    console.log(
      `Room ${this.roomId} hazards — oil: ${counts.oil}, spikes: ${counts.spikes}, boost: ${counts.boost}`
    );
  }

  private lockRoomSafely() {
    if (this.locked) return;
    void this.lock().catch((err) => {
      console.error(`Failed to lock room ${this.roomId}:`, err);
    });
  }

  private activateMatchOnFirstAction(reason: string) {
    if (this.hasMatchLocked) return;
    this.hasMatchLocked = true;
    this.lockRoomSafely();
    console.log(`Room ${this.roomId} locked and turn timer started after first ${reason}.`);
    if (this.state.phase === "playing") {
      this.startTurnTimer();
      this.logPublic(
        `First action (${reason})! Match locked and ${TURN_TIMEOUT_SECONDS}s turn timer started.`
      );
    }
  }

  private clearTurnTimer() {
    if (this.turnTimer) {
      clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
  }

  private startTurnTimer() {
    this.clearTurnTimer();
    if (this.state.phase !== "playing") {
      this.state.turnDeadlineMs = 0;
      return;
    }
    this.state.turnDeadlineMs = Date.now() + TURN_TIMEOUT_SECONDS * 1000;
    this.turnTimer = setTimeout(() => {
      if (this.state.phase !== "playing") return;
      const active = this.state.players.get(this.state.activeSessionId);
      const activeName = active?.username || "Active player";
      this.logPublic(`${activeName}'s turn timed out (${TURN_TIMEOUT_SECONDS}s). Advancing turn...`);
      this.advanceTurn();
    }, TURN_TIMEOUT_SECONDS * 1000);
  }

  private logPublic(message: string) {
    this.broadcast("battle_log", { message });
    appendMatchLog(this.roomId, message);
    this.publishSnapshot();
  }

  private syncTireLimits(car: CarPlayer) {
    const tireSpeedPenalty = car.tiresBlown * 10;
    car.maxSpeed = Math.max(20, BASE_TOP_SPEED - tireSpeedPenalty);
    if (car.speed > car.maxSpeed) car.speed = car.maxSpeed;
  }

  private syncMoveRangeWithSpeed(car: CarPlayer, extraDelta: number = 0) {
    const speedBonus = Math.max(0, Math.floor((car.speed - 20) / 10));
    const tirePenalty = Math.floor(car.tiresBlown / 2);
    const rawRange = car.baseMoveRange + speedBonus + extraDelta - tirePenalty;
    car.moveRange = Math.max(1, Math.min(6, rawRange));
  }

  private runControlCheck(car: CarPlayer, reason: string): string {
    const speedPenalty = Math.floor(car.speed / 25);
    const needed = 6 + speedPenalty;
    const roll = roll2dDetail();
    const total = roll.sum + car.handlingStatus;
    if (total >= needed) {
      return `Control OK (${reason}: [${roll.d1}][${roll.d2}]${formatSigned(car.handlingStatus)} = ${total} vs ${needed}+)`;
    }
    const crashRoll = roll2dDetail().sum;
    if (crashRoll <= 6) {
      car.crashStatus = "skid";
      this.applyTireDamage(car, 2);
      return `Control LOST (${reason}) -> SKID (2 tire dmg, HS: ${car.handlingStatus})`;
    }
    if (crashRoll <= 9) {
      car.crashStatus = "fishtail";
      car.speed = Math.max(5, car.speed - 5);
      this.syncMoveRangeWithSpeed(car);
      return `Control LOST (${reason}) -> FISHTAIL (-5 mph, HS: ${car.handlingStatus})`;
    }
    car.crashStatus = "spinout";
    car.speed = Math.max(0, car.speed - 10);
    this.applyTireDamage(car, 4);
    return `Control LOST (${reason}) -> SPINOUT (-10 mph, 4 tire dmg, HS: ${car.handlingStatus})`;
  }

  private resolveHitSide(attacker: CarPlayer, target: CarPlayer): ArmorSide {
    const vx = attacker.x - target.x;
    const vy = attacker.y - target.y;
    const toTargetFacing = computeFacing(vx, vy, target.facing);
    const order: FacingDir[] = ["N", "E", "S", "W"];
    const rel = (order.indexOf(toTargetFacing) - order.indexOf(target.facing) + 4) % 4;
    if (rel === 0) return "frontArmor";
    if (rel === 1) return "rightArmor";
    if (rel === 2) return "backArmor";
    return "leftArmor";
  }

  private recalculateAverageArmor(car: CarPlayer) {
    const sum =
      car.frontArmor +
      car.backArmor +
      car.rightArmor +
      car.leftArmor +
      car.topArmor +
      car.underArmor;
    car.armor = Math.round(sum / 6);
  }

  private applyTireDamage(car: CarPlayer, amount: number) {
    const prevBlown = car.tiresBlown;
    car.tireHp = Math.max(0, car.tireHp - amount);
    const quarter = Math.max(1, Math.floor(car.maxTireHp / 4));
    const lostCount = Math.min(4, Math.floor((car.maxTireHp - car.tireHp) / quarter));
    car.tiresBlown = lostCount;
    if (lostCount > prevBlown) {
      car.handlingClass = Math.max(0, car.handlingClass - (lostCount - prevBlown));
    }
    this.syncTireLimits(car);
    this.syncMoveRangeWithSpeed(car);
  }

  private applyHazardOnTile(car: CarPlayer, x: number, y: number, tel?: PlayerTelemetry): string {
    const found = this.state.hazards.find((h) => h.x === x && h.y === y);
    if (!found) {
      car.lastTerrain = "none";
      this.syncMoveRangeWithSpeed(car);
      return "";
    }
    car.lastTerrain = found.kind;
    if (found.kind === "oil") {
      this.syncMoveRangeWithSpeed(car, -1);
      car.handlingStatus = Math.max(-6, car.handlingStatus - 1);
      return " | Hit OIL (-1 move, -1 HS)";
    }
    if (found.kind === "spikes") {
      const hpLoss = Math.min(car.hp, 8);
      car.hp = Math.max(0, car.hp - hpLoss);
      if (tel) tel.damageTaken += hpLoss;
      this.applyTireDamage(car, 6);
      if (car.hp === 0) {
        car.eliminated = true;
        if (tel) tel.eliminatedByActiveCombat = true;
      }
      return " | Hit SPIKES (-8 HP, 6 tire dmg)";
    }
    if (found.kind === "boost") {
      car.speed = Math.min(car.maxSpeed, car.speed + 10);
      this.syncMoveRangeWithSpeed(car, 1);
      return " | Hit BOOST (+10 mph, +1 move)";
    }
    return "";
  }

  private isTileWalkable(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= this.state.gridWidth || y >= this.state.gridHeight) return false;
    for (const obs of this.state.obstacles) {
      if (obs.x === x && obs.y === y) return false;
    }
    for (const [, p] of this.state.players) {
      if (!p.eliminated && p.x === x && p.y === y) return false;
    }
    return true;
  }

  private advanceTurn() {
    const alive = Array.from(this.state.players.values())
      .filter((p) => !p.eliminated)
      .sort((a, b) => a.seatOrder - b.seatOrder);
    if (alive.length <= 1) {
      this.checkMatchWinner("player_left");
      return;
    }
    const currentIndex = alive.findIndex((p) => p.sessionId === this.state.activeSessionId);
    const nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % alive.length;
    if (nextIndex === 0) this.state.turnNumber += 1;
    const nextPlayer = alive[nextIndex];
    nextPlayer.hasMoved = false;
    nextPlayer.hasAttacked = false;
    nextPlayer.hasDropped = false;
    nextPlayer.crashStatus = "none";
    nextPlayer.handlingStatus = Math.min(
      nextPlayer.handlingClass,
      nextPlayer.handlingStatus + Math.max(1, nextPlayer.handlingClass)
    );
    this.syncTireLimits(nextPlayer);
    this.syncMoveRangeWithSpeed(nextPlayer);
    this.state.activeSessionId = nextPlayer.sessionId;
    if (this.hasMatchLocked) {
      this.startTurnTimer();
    } else {
      this.clearTurnTimer();
      this.state.turnDeadlineMs = 0;
    }
    this.publishSnapshot();
  }

  private checkMatchWinner(endReason: "combat_ko" | "capture_objective" | "player_left") {
    if (this.state.phase !== "playing") return;
    if (this.state.scenario === "capture") {
      const leader = Array.from(this.state.players.values()).find(
        (p) => !p.eliminated && p.score >= 5
      );
      if (leader) {
        this.state.phase = "finished";
        this.state.winnerSessionId = leader.sessionId;
        this.state.winnerUsername = leader.username;
        this.state.turnDeadlineMs = 0;
        this.clearTurnTimer();
        this.hasMatchLocked = true;
        this.lockRoomSafely();
        this.logPublic(`Match Over! Winner: ${leader.username}!`);
        void this.settleMatchOnce(endReason, leader.sessionId);
        return;
      }
    }
    const alive = Array.from(this.state.players.values()).filter((p) => !p.eliminated);
    if (alive.length === 1) {
      const winner = alive[0];
      this.state.phase = "finished";
      this.state.winnerSessionId = winner.sessionId;
      this.state.winnerUsername = winner.username;
      this.state.turnDeadlineMs = 0;
      this.clearTurnTimer();
      this.hasMatchLocked = true;
      this.lockRoomSafely();
      this.logPublic(`Match Over! Winner: ${winner.username}!`);
      void this.settleMatchOnce(endReason, winner.sessionId);
    }
  }
}