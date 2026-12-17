import "dotenv/config";
import express from "express";
import cors, { type CorsOptions } from "cors";
import { createServer } from "http";
import { Server } from "colyseus";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { BattleRoom } from "./rooms/BattleRoom";
import { SpectatorRoom } from "./rooms/SpectatorRoom";
import { supabaseAdmin } from "./lib/supabaseAdmin";

const port = Number(process.env.PORT) || 2567;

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

// Verified in-app account deletion (required by Apple App Store guidelines)
app.delete("/api/account", async (req, res) => {
  try {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) {
      res.status(401).json({ error: "Missing authorization token." });
      return;
    }

    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !data?.user) {
      res.status(401).json({ error: "Invalid or expired session." });
      return;
    }

    const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(data.user.id);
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