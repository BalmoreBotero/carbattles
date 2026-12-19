import "dotenv/config";
import express, { type Request } from "express";
import cors, { type CorsOptions } from "cors";
import { createServer } from "http";
import { Server } from "colyseus";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { BattleRoom } from "./rooms/BattleRoom";
import { SpectatorRoom } from "./rooms/SpectatorRoom";
import { supabaseAdmin } from "./lib/supabaseAdmin";
import { STOCK_LOADOUTS, WEAPON_PROFILES } from "./config/gameBalance";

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

// Load player profile (saved Driver Name, 24h cooldown timestamp, credits, wins) + starter/preferred vehicle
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
      console.error("players select failed:", profileError);
      res.status(500).json({ error: "Could not load player profile." });
      return;
    }

    const targetVehicleId = profileRow.preferred_vehicle_id || ensuredVehicleId;
    const { data: vehicleRow, error: vehicleError } = await supabaseAdmin
      .from("vehicles")
      .select(
        "id, name, chassis_code, weapon_slot, weapon_slot_2, primary_color, trim_color, hood_graphic, bonus_front_armor, bonus_back_armor, bonus_right_armor, bonus_left_armor"
      )
      .eq("id", targetVehicleId)
      .eq("owner_id", auth.user.id)
      .maybeSingle();

    if (vehicleError) {
      console.error("vehicles select failed:", vehicleError);
      res.status(500).json({ error: "Could not load garage vehicle." });
      return;
    }

    const chassisCode =
      typeof vehicleRow?.chassis_code === "string" && STOCK_LOADOUTS[vehicleRow.chassis_code]
        ? vehicleRow.chassis_code
        : "interceptor";
    const loadout = STOCK_LOADOUTS[chassisCode] || STOCK_LOADOUTS.interceptor;

    const weaponCode =
      typeof vehicleRow?.weapon_slot === "string" && WEAPON_PROFILES[vehicleRow.weapon_slot]
        ? vehicleRow.weapon_slot
        : loadout.defaultWeapon;
    const weapon = WEAPON_PROFILES[weaponCode] || WEAPON_PROFILES.mg;

    const weaponSlot2Code =
      typeof vehicleRow?.weapon_slot_2 === "string" && WEAPON_PROFILES[vehicleRow.weapon_slot_2]
        ? vehicleRow.weapon_slot_2
        : null;
    const weapon2 = weaponSlot2Code ? WEAPON_PROFILES[weaponSlot2Code] : null;

    const bonusFront = Math.max(0, Number(vehicleRow?.bonus_front_armor ?? 0));
    const bonusBack = Math.max(0, Number(vehicleRow?.bonus_back_armor ?? 0));
    const bonusRight = Math.max(0, Number(vehicleRow?.bonus_right_armor ?? 0));
    const bonusLeft = Math.max(0, Number(vehicleRow?.bonus_left_armor ?? 0));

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
    const nextDriverNameChangeAt = computeNextNameChangeIso(driverNameChangedAt);

    res.json({
      profile: {
        id: auth.user.id,
        driverName: savedName,
        driverNameCustomized: Boolean(savedName),
        driverNameChangedAt,
        nextDriverNameChangeAt,
        credits: Number(profileRow.credits ?? 1000),
        wins: Number(profileRow.wins ?? 0),
        losses: Number(profileRow.losses ?? 0),
        matchesPlayed: Number(profileRow.matches_played ?? 0),
      },
      vehicle: {
        id: vehicleRow?.id || String(targetVehicleId || ""),
        name: vehicleRow?.name || "Rust Interceptor",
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
        primaryColor: vehicleRow?.primary_color || "#3fb950",
        trimColor: vehicleRow?.trim_color || "#1f2937",
        hoodGraphic: vehicleRow?.hood_graphic || "none",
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
      },
    });
  } catch (err: any) {
    console.error("GET /api/garage failed:", err);
    res.status(500).json({ error: "Failed to load garage." });
  }
});

// Verify uniqueness + 24-hour cooldown and save Driver Name persistently to public.players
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
        error:
          rawInput.length > 0
            ? "Driver Name cannot be only spaces."
            : "Driver Name is required.",
      });
      return;
    }

    if (isAccountEmail(cleaned, auth.user.email)) {
      res.status(400).json({
        error: "Please choose a Driver Name instead of your email address.",
      });
      return;
    }

    const { data, error } = await supabaseAdmin.rpc("save_driver_name", {
      target_player_id: auth.user.id,
      desired_name: cleaned,
    });

    if (error) {
      if (error.code === "23505" || /already taken/i.test(error.message || "")) {
        res.status(409).json({
          error: "That Driver Name is already taken. Please choose another.",
        });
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
          error:
            error.message ||
            "Driver Name can only be changed once every 24 hours.",
          driverName:
            currentProfile?.driver_name_customized &&
            typeof currentProfile?.username === "string"
              ? normalizeDriverName(currentProfile.username)
              : undefined,
          driverNameChangedAt: currentChangedAt,
          nextDriverNameChangeAt: computeNextNameChangeIso(currentChangedAt),
        });
        return;
      }

      console.error("save_driver_name error:", error);
      res.status(400).json({ error: error.message || "Could not save Driver Name." });
      return;
    }

    const savedRow = Array.isArray(data) ? data[0] : data;
    const savedChangedAt =
      typeof savedRow?.driver_name_changed_at === "string"
        ? savedRow.driver_name_changed_at
        : null;
    const savedNextChangeAt =
      typeof savedRow?.next_name_change_at === "string"
        ? savedRow.next_name_change_at
        : computeNextNameChangeIso(savedChangedAt);

    res.json({
      ok: true,
      driverName: savedRow?.username || cleaned,
      driverNameCustomized: true,
      driverNameChangedAt: savedChangedAt,
      nextDriverNameChangeAt: savedNextChangeAt,
    });
  } catch (err: any) {
    console.error("PATCH /api/profile failed:", err);
    res.status(500).json({ error: "Failed to save Driver Name." });
  }
});

// Verified in-app account deletion (required by Apple App Store guidelines)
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