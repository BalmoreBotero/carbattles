import "dotenv/config";
import express, { type Request } from "express";
import cors, { type CorsOptions } from "cors";
import { createServer } from "http";
import { Server } from "colyseus";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { BattleRoom } from "./rooms/BattleRoom";
import { SpectatorRoom } from "./rooms/SpectatorRoom";
import { supabaseAdmin } from "./lib/supabaseAdmin";
import {
  clampPaintSlots,
  DEFAULT_BLUE_TRIPLE,
  normalizeColorTriplet,
  resolvePaintEntitlements,
} from "./lib/vehiclePaint";
import {
  STOCK_LOADOUTS,
  WEAPON_PROFILES,
  PAINT_PALETTE_PRICE_CREDITS,
  ARMOR_TIER_PRICES_CREDITS,
  ARMOR_STEP_BONUS,
} from "./config/gameBalance";

const port = Number(process.env.PORT) || 2567;
const MAX_DRIVER_NAME_LENGTH = 16;
const DRIVER_NAME_COOLDOWN_MS = 24 * 60 * 60 * 1000;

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

function computeNextNameChangeIso(changedAtRaw?: unknown): string | null {
  if (typeof changedAtRaw !== "string" || !changedAtRaw) return null;
  const parsedMs = Date.parse(changedAtRaw);
  if (!Number.isFinite(parsedMs)) return null;
  return new Date(parsedMs + DRIVER_NAME_COOLDOWN_MS).toISOString();
}

async function verifyBearerUser(req: Request) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) {
    return { user: null, status: 401, error: "Missing authorization token." };
  }
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data?.user) {
    return { user: null, status: 401, error: "Invalid or expired session." };
  }
  return { user: data.user, status: 200, error: "" };
}

function mapVehicleRow(row: any) {
  const chassisCode =
    typeof row?.chassis_code === "string" && STOCK_LOADOUTS[row.chassis_code]
      ? row.chassis_code
      : "interceptor";
  const loadout = STOCK_LOADOUTS[chassisCode] || STOCK_LOADOUTS.interceptor;
  const weaponCode =
    typeof row?.weapon_slot === "string" && WEAPON_PROFILES[row.weapon_slot]
      ? row.weapon_slot
      : loadout.defaultWeapon;
  const weapon = WEAPON_PROFILES[weaponCode] || WEAPON_PROFILES.mg;
  const weaponSlot2Code =
    typeof row?.weapon_slot_2 === "string" && WEAPON_PROFILES[row.weapon_slot_2]
      ? row.weapon_slot_2
      : null;
  const weapon2 = weaponSlot2Code ? WEAPON_PROFILES[weaponSlot2Code] : null;
  const bonusFront = Math.max(0, Number(row?.bonus_front_armor ?? 0));
  const bonusBack = Math.max(0, Number(row?.bonus_back_armor ?? 0));
  const bonusRight = Math.max(0, Number(row?.bonus_right_armor ?? 0));
  const bonusLeft = Math.max(0, Number(row?.bonus_left_armor ?? 0));
  const paint = resolvePaintEntitlements(row);

  return {
    id: String(row?.id || ""),
    name: row?.name || "Rust Interceptor",
    chassisCode: loadout.code,
    maxHp: loadout.maxHp,
    moveRange: loadout.moveRange,
    handlingClass: loadout.handlingClass,
    weightDm: loadout.weightDm,
    accelRate: loadout.accelRate,
    tireHp: loadout.tireHp,
    weaponCode: weapon.code,
    weaponLabel: weapon.label,
    maxWeaponRange: weapon.maxRange,
    weaponSlot2: weapon2 ? weapon2.code : null,
    weaponSlot2Label: weapon2 ? weapon2.label : null,
    overlayUnlocked: paint.overlayUnlocked,
    unlockedPaintSlots: paint.unlockedPaintSlots,
    roofColors: paint.roofColors,
    hoodColors: paint.hoodColors,
    primaryColor: row?.primary_color || paint.roofColors[0],
    trimColor: row?.trim_color || "#1f2937",
    hoodGraphic: row?.hood_graphic || "none",
    isSelected: Boolean(row?.is_selected),
    frontArmor: loadout.frontArmor + bonusFront,
    backArmor: loadout.backArmor + bonusBack,
    rightArmor: loadout.rightArmor + bonusRight,
    leftArmor: loadout.leftArmor + bonusLeft,
    topArmor: loadout.topArmor,
    underArmor: loadout.underArmor,
    bonusFrontArmor: bonusFront,
    bonusBackArmor: bonusBack,
    bonusRightArmor: bonusRight,
    bonusLeftArmor: bonusLeft,
  };
}

const allowedOrigins = new Set([
  "http://localhost:5173",
  "capacitor://localhost",
  ...(process.env.CLIENT_URL || "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean),
]);

const corsOptions: CorsOptions = {
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    const normalized = origin.replace(/\/+$/, "");
    if (allowedOrigins.has(normalized)) {
      return callback(null, true);
    }
    return callback(new Error(`CORS blocked for origin: ${origin}`));
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
};

const app = express();
app.use(cors(corsOptions));
app.options(/.*/, cors(corsOptions));
app.use(express.json());

app.get("/", (_req, res) => {
  res.send("Car Battles server is running!");
});

app.get("/api/garage", async (req, res) => {
  try {
    const auth = await verifyBearerUser(req);
    if (!auth.user) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const { data: ensuredVehicleId, error: rpcError } = await supabaseAdmin.rpc(
      "ensure_starter_vehicle",
      { target_player_id: auth.user.id }
    );
    if (rpcError) {
      console.error("ensure_starter_vehicle failed:", rpcError);
      res.status(500).json({ error: "Could not load starter vehicle." });
      return;
    }
    const { data: profileRow, error: profileError } = await supabaseAdmin
      .from("players")
      .select(
        "id, username, credits, wins, losses, matches_played, preferred_vehicle_id, driver_name_customized, driver_name_changed_at"
      )
      .eq("id", auth.user.id)
      .single();
    if (profileError || !profileRow) {
      res.status(500).json({ error: "Could not load player profile." });
      return;
    }
    const { data: vehicleRows, error: vehiclesError } = await supabaseAdmin
      .from("vehicles")
      .select(
        "id, name, chassis_code, weapon_slot, weapon_slot_2, primary_color, trim_color, hood_graphic, overlay_unlocked, unlocked_paint_slots, roof_colors, hood_colors, bonus_front_armor, bonus_back_armor, bonus_right_armor, bonus_left_armor, is_selected, created_at"
      )
      .eq("owner_id", auth.user.id)
      .order("created_at", { ascending: true });
    if (vehiclesError) {
      res.status(500).json({ error: "Could not load garage vehicles." });
      return;
    }
    const vehicles = (vehicleRows || []).map(mapVehicleRow);
    const activeId = profileRow.preferred_vehicle_id || ensuredVehicleId;
    const activeVehicle = vehicles.find((v) => v.id === activeId) || vehicles[0] || null;

    const customized = Boolean(profileRow.driver_name_customized);
    const savedName =
      customized &&
      typeof profileRow.username === "string" &&
      !isAccountEmail(profileRow.username, auth.user.email)
        ? normalizeDriverName(profileRow.username)
        : "";
    const driverNameChangedAt =
      savedName && typeof profileRow.driver_name_changed_at === "string"
        ? profileRow.driver_name_changed_at
        : null;

    res.json({
      profile: {
        id: auth.user.id,
        driverName: savedName,
        driverNameCustomized: Boolean(savedName),
        driverNameChangedAt,
        nextDriverNameChangeAt: computeNextNameChangeIso(driverNameChangedAt),
        credits: Number(profileRow.credits ?? 1000),
        wins: Number(profileRow.wins ?? 0),
        losses: Number(profileRow.losses ?? 0),
        matchesPlayed: Number(profileRow.matches_played ?? 0),
      },
      vehicle: activeVehicle,
      vehicles,
      pricing: {
        paintPaletteCredits: PAINT_PALETTE_PRICE_CREDITS,
        armorTierCredits: ARMOR_TIER_PRICES_CREDITS,
        armorStepBonus: ARMOR_STEP_BONUS,
        weapons: WEAPON_PROFILES,
        vehicles: STOCK_LOADOUTS,
      },
    });
  } catch (err: any) {
    console.error("GET /api/garage failed:", err);
    res.status(500).json({ error: "Failed to load garage." });
  }
});

// Switch active garage vehicle (preferred_vehicle_id + is_selected)
app.post("/api/garage/select-vehicle", async (req, res) => {
  try {
    const auth = await verifyBearerUser(req);
    if (!auth.user) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const vehicleId = typeof req.body?.vehicleId === "string" ? req.body.vehicleId.trim() : "";
    if (!vehicleId) {
      res.status(400).json({ error: "vehicleId is required." });
      return;
    }
    const { data: owned, error: checkErr } = await supabaseAdmin
      .from("vehicles")
      .select("id")
      .eq("id", vehicleId)
      .eq("owner_id", auth.user.id)
      .maybeSingle();
    if (checkErr || !owned) {
      res.status(404).json({ error: "Vehicle not found in your garage." });
      return;
    }
    await supabaseAdmin.from("vehicles").update({ is_selected: false }).eq("owner_id", auth.user.id);
    await supabaseAdmin
      .from("vehicles")
      .update({ is_selected: true, updated_at: new Date().toISOString() })
      .eq("id", vehicleId)
      .eq("owner_id", auth.user.id);
    await supabaseAdmin
      .from("players")
      .update({ preferred_vehicle_id: vehicleId, updated_at: new Date().toISOString() })
      .eq("id", auth.user.id);
    res.json({ ok: true, vehicleId });
  } catch (err: any) {
    console.error("POST /api/garage/select-vehicle failed:", err);
    res.status(500).json({ error: "Failed to switch vehicle." });
  }
});

// Update 6-zone paint slot entitlements & colors on the active vehicle
app.post("/api/garage/paint-slots", async (req, res) => {
  try {
    const auth = await verifyBearerUser(req);
    if (!auth.user) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const vehicleId = typeof req.body?.vehicleId === "string" ? req.body.vehicleId.trim() : "";
    if (!vehicleId) {
      res.status(400).json({ error: "vehicleId is required." });
      return;
    }
    const { data: owned, error: fetchErr } = await supabaseAdmin
      .from("vehicles")
      .select("id, overlay_unlocked, unlocked_paint_slots, roof_colors, hood_colors")
      .eq("id", vehicleId)
      .eq("owner_id", auth.user.id)
      .maybeSingle();
    if (fetchErr || !owned) {
      res.status(404).json({ error: "Vehicle not found in your garage." });
      return;
    }
    const current = resolvePaintEntitlements(owned);
    const nextSlots =
      typeof req.body?.unlockedPaintSlots === "number"
        ? Math.max(current.unlockedPaintSlots, clampPaintSlots(req.body.unlockedPaintSlots))
        : current.unlockedPaintSlots;
    const nextOverlayUnlocked =
      nextSlots > 0 || Boolean(req.body?.overlayUnlocked ?? current.overlayUnlocked);
    const nextRoof = normalizeColorTriplet(req.body?.roofColors, current.roofColors);
    const nextHood = normalizeColorTriplet(req.body?.hoodColors, current.hoodColors);

    const { data: updated, error: updateErr } = await supabaseAdmin
      .from("vehicles")
      .update({
        overlay_unlocked: nextOverlayUnlocked,
        unlocked_paint_slots: nextSlots,
        roof_colors: nextRoof,
        hood_colors: nextHood,
        primary_color: nextRoof[0] || DEFAULT_BLUE_TRIPLE[0],
        updated_at: new Date().toISOString(),
      })
      .eq("id", vehicleId)
      .eq("owner_id", auth.user.id)
      .select(
        "id, name, chassis_code, weapon_slot, weapon_slot_2, primary_color, trim_color, hood_graphic, overlay_unlocked, unlocked_paint_slots, roof_colors, hood_colors, bonus_front_armor, bonus_back_armor, bonus_right_armor, bonus_left_armor, is_selected"
      )
      .single();
    if (updateErr || !updated) {
      res.status(500).json({ error: "Failed to save paint slots." });
      return;
    }
    res.json({ ok: true, vehicle: mapVehicleRow(updated) });
  } catch (err: any) {
    console.error("POST /api/garage/paint-slots failed:", err);
    res.status(500).json({ error: "Failed to save paint slots." });
  }
});

// Purchase paint (3 roof + 3 hood zones), armor tier upgrade, or weapon mount
app.post("/api/garage/purchase-upgrade", async (req, res) => {
  try {
    const auth = await verifyBearerUser(req);
    if (!auth.user) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const vehicleId = typeof req.body?.vehicleId === "string" ? req.body.vehicleId.trim() : "";
    const action = typeof req.body?.action === "string" ? req.body.action.trim() : "";
    const payload = req.body?.payload && typeof req.body.payload === "object" ? req.body.payload : {};
    if (!vehicleId || !["paint", "armor", "weapon"].includes(action)) {
      res.status(400).json({ error: "Invalid vehicleId or action." });
      return;
    }
    const { data, error } = await supabaseAdmin.rpc("purchase_vehicle_customization", {
      p_player_id: auth.user.id,
      p_vehicle_id: vehicleId,
      p_action: action,
      p_payload: payload,
    });
    if (error) {
      const status = /insufficient credits/i.test(error.message || "") ? 402 : 400;
      res.status(status).json({ error: error.message || "Purchase failed." });
      return;
    }
    res.json(data || { ok: true });
  } catch (err: any) {
    console.error("POST /api/garage/purchase-upgrade failed:", err);
    res.status(500).json({ error: "Failed to complete purchase." });
  }
});

// Purchase a whole new vehicle chassis into the player's garage
app.post("/api/garage/purchase-vehicle", async (req, res) => {
  try {
    const auth = await verifyBearerUser(req);
    if (!auth.user) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const chassisCode = typeof req.body?.chassisCode === "string" ? req.body.chassisCode.trim() : "";
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : null;
    if (!["interceptor", "bruiser", "scout"].includes(chassisCode)) {
      res.status(400).json({ error: "Invalid chassisCode." });
      return;
    }
    const { data, error } = await supabaseAdmin.rpc("purchase_garage_vehicle", {
      p_player_id: auth.user.id,
      p_chassis_code: chassisCode,
      p_name: name,
    });
    if (error) {
      const status = /insufficient credits/i.test(error.message || "") ? 402 : 400;
      res.status(status).json({ error: error.message || "Vehicle purchase failed." });
      return;
    }
    res.json(data || { ok: true });
  } catch (err: any) {
    console.error("POST /api/garage/purchase-vehicle failed:", err);
    res.status(500).json({ error: "Failed to purchase vehicle." });
  }
});

app.patch("/api/profile", async (req, res) => {
  try {
    const auth = await verifyBearerUser(req);
    if (!auth.user) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const rawInput = typeof req.body?.driverName === "string" ? req.body.driverName : "";
    const cleaned = normalizeDriverName(rawInput);
    if (!cleaned) {
      res.status(400).json({
        error: rawInput.length > 0 ? "Driver Name cannot be only spaces." : "Driver Name is required.",
      });
      return;
    }
    if (isAccountEmail(cleaned, auth.user.email)) {
      res.status(400).json({ error: "Please choose a Driver Name instead of your email address." });
      return;
    }
    const { data, error } = await supabaseAdmin.rpc("save_driver_name", {
      target_player_id: auth.user.id,
      desired_name: cleaned,
    });
    if (error) {
      if (error.code === "23505" || /already taken/i.test(error.message || "")) {
        res.status(409).json({ error: "That Driver Name is already taken. Please choose another." });
        return;
      }
      if (error.code === "P0001" || /every 24 hours/i.test(error.message || "")) {
        const { data: currentProfile } = await supabaseAdmin
          .from("players")
          .select("username, driver_name_customized, driver_name_changed_at")
          .eq("id", auth.user.id)
          .maybeSingle();
        const currentChangedAt =
          typeof currentProfile?.driver_name_changed_at === "string"
            ? currentProfile.driver_name_changed_at
            : null;
        res.status(429).json({
          error: error.message || "Driver Name can only be changed once every 24 hours.",
          driverName:
            currentProfile?.driver_name_customized && typeof currentProfile?.username === "string"
              ? normalizeDriverName(currentProfile.username)
              : undefined,
          driverNameChangedAt: currentChangedAt,
          nextDriverNameChangeAt: computeNextNameChangeIso(currentChangedAt),
        });
        return;
      }
      res.status(400).json({ error: error.message || "Could not save Driver Name." });
      return;
    }
    const savedRow = Array.isArray(data) ? data[0] : data;
    const savedChangedAt =
      typeof savedRow?.driver_name_changed_at === "string" ? savedRow.driver_name_changed_at : null;
    res.json({
      ok: true,
      driverName: savedRow?.username || cleaned,
      driverNameCustomized: true,
      driverNameChangedAt: savedChangedAt,
      nextDriverNameChangeAt:
        typeof savedRow?.next_name_change_at === "string"
          ? savedRow.next_name_change_at
          : computeNextNameChangeIso(savedChangedAt),
    });
  } catch (err: any) {
    console.error("PATCH /api/profile failed:", err);
    res.status(500).json({ error: "Failed to save Driver Name." });
  }
});

app.delete("/api/account", async (req, res) => {
  try {
    const auth = await verifyBearerUser(req);
    if (!auth.user) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(auth.user.id);
    if (deleteError) {
      res.status(500).json({ error: deleteError.message });
      return;
    }
    res.json({ ok: true });
  } catch (err: any) {
    console.error("Account deletion failed:", err);
    res.status(500).json({ error: "Failed to delete account." });
  }
});

const httpServer = createServer(app);
const gameServer = new Server({
  transport: new WebSocketTransport({ server: httpServer }),
});
gameServer.define("battle_room", BattleRoom);
gameServer.define("spectator_room", SpectatorRoom);
gameServer.listen(port, "0.0.0.0").then(() => {
  console.log(`Car Battles server listening on port ${port}`);
});