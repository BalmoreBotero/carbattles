import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { Client, Room } from "@colyseus/sdk";
import { supabase } from "./lib/supabase";
import {
  BattleCanvas,
  VEHICLE_PALETTE,
  type ArenaPlayerView,
  type ArenaObstacleView,
  type ArenaHazardView,
} from "./components/BattleCanvas";
import { VehiclePreview } from "./components/VehiclePreview";
import { SpectatorView } from "./components/SpectatorView";
import {
  PendingMatchesBrowser,
  type PendingMatchItem,
} from "./components/PendingMatchesBrowser";
import { getWinBadge } from "./lib/winBadge";
import {
  PREVIEW_CHASSIS_OVERLAY_COLORS,
  type ChassisCode,
} from "./lib/vehicleLayers";

const SERVER_URL =
  (import.meta.env.VITE_GAME_SERVER_URL as string) || "http://localhost:2567";
const API_BASE_URL = SERVER_URL.replace(/^ws:/i, "http:")
  .replace(/^wss:/i, "https:")
  .replace(/\/+$/, "");
const MAX_DRIVER_NAME_LENGTH = 16;
const DEFAULT_BLUE_TRIPLE: [string, string, string] = [
  "#3b82f6",
  "#2563eb",
  "#1d4ed8",
];
const WEAPON_SHORT_NAMES: Record<string, string> = {
  mg: "MG",
  autocannon: "AC",
  rocket: "Rocket",
};

const PREVIEW_CHASSIS_SPECS: Record<
  ChassisCode,
  {
    name: string;
    maxHp: number;
    moveRange: number;
    weaponCode: "mg" | "autocannon" | "rocket";
    weaponLabel: string;
    armor: [number, number, number, number, number, number]; // F, B, R, L, T, U
  }
> = {
  interceptor: {
    name: "Rust Interceptor",
    maxHp: 100,
    moveRange: 3,
    weaponCode: "mg",
    weaponLabel: "Machine Gun (7+ on 2d, 1d)",
    armor: [15, 5, 10, 10, 5, 5],
  },
  bruiser: {
    name: "Scrap Bruiser",
    maxHp: 130,
    moveRange: 2,
    weaponCode: "autocannon",
    weaponLabel: "Autocannon (6+ on 2d, 3d+2)",
    armor: [25, 10, 15, 15, 8, 8],
  },
  scout: {
    name: "Dust Runner",
    maxHp: 85,
    moveRange: 4,
    weaponCode: "rocket",
    weaponLabel: "Rocket Launcher (8+ on 2d, 2d+4)",
    armor: [10, 5, 10, 10, 4, 4],
  },
};

interface GarageProfileView {
  id: string;
  driverName: string;
  driverNameCustomized: boolean;
  driverNameChangedAt: string | null;
  nextDriverNameChangeAt: string | null;
  credits: number;
  wins: number;
  losses: number;
  matchesPlayed: number;
}

interface GarageVehicleView {
  id: string;
  name: string;
  chassisCode: string;
  maxHp: number;
  moveRange: number;
  handlingClass: number;
  weightDm: number;
  accelRate: number;
  tireHp: number;
  weaponCode: string;
  weaponLabel: string;
  maxWeaponRange: number;
  weaponSlot2: string | null;
  weaponSlot2Label: string | null;
  overlayUnlocked?: boolean;
  unlockedPaintSlots?: number;
  roofColors?: [string, string, string];
  hoodColors?: [string, string, string];
  bonusFrontArmor?: number;
  bonusBackArmor?: number;
  bonusLeftArmor?: number;
  bonusRightArmor?: number;
  primaryColor: string;
  trimColor: string;
  hoodGraphic: string;
  frontArmor: number;
  backArmor: number;
  rightArmor: number;
  leftArmor: number;
  topArmor: number;
  underArmor: number;
}

interface AttackResultView {
  targetSessionId: string;
  outcome: "pending" | "hit" | "miss";
  damage: number | null;
}

interface PendingAttackState {
  targetSessionId: string;
  prevHp: number;
  prevArmorTotal: number;
  prevTireHp: number;
  sawDamage: boolean;
  damageAmount: number | null;
  logVerdict: "hit" | "miss" | null;
  logDamage: number | null;
  hasStateUpdate: boolean;
  startedAt: number;
}

function WinBadgeInline({ wins }: { wins?: number | null }) {
  const badge = getWinBadge(wins);
  if (badge.tier === "none") return null;
  return (
    <span
      title={badge.label}
      aria-label={badge.label}
      style={{ marginLeft: 4, flexShrink: 0 }}
    >
      {badge.icon}
    </span>
  );
}

function getIsSpectateFromUrl(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("view") === "spectate";
}

function getInviteRoomIdFromUrl(): string {
  if (typeof window === "undefined") return "";
  return (new URLSearchParams(window.location.search).get("invite") || "").trim();
}

function normalizeDriverName(raw?: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return Array.from(trimmed).slice(0, MAX_DRIVER_NAME_LENGTH).join("");
}

function parseIsoMs(iso?: unknown): number {
  if (typeof iso !== "string" || !iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatCooldownRemaining(msRemaining: number): string {
  if (msRemaining <= 0) return "";
  const totalMinutes = Math.max(1, Math.ceil(msRemaining / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h`;
  return `${mins}m`;
}

function getDriverNameStorageKey(userId: string): string {
  return `car_battles_driver_name_${userId}`;
}

function isAccountEmail(value: string, accountEmail?: string | null): boolean {
  if (!accountEmail) return false;
  return value.trim().toLowerCase() === accountEmail.trim().toLowerCase();
}

function getTotalArmor(p: ArenaPlayerView): number {
  return (
    p.frontArmor +
    p.backArmor +
    p.rightArmor +
    p.leftArmor +
    p.topArmor +
    p.underArmor
  );
}

function parseAttackLog(message: string): {
  verdict: "hit" | "miss" | null;
  damage: number | null;
} {
  if (/timed out|dropped|left the match|match is over|first action/i.test(message)) {
    return { verdict: null, damage: null };
  }
  if (/\|\s*Target\s+\(MISS\)\s*$/i.test(message)) {
    return { verdict: "miss", damage: null };
  }
  const hitEndMatch = message.match(
    /\|\s*Target\s+\(HIT\s+[A-Z]+\)\s*->\s*(\d+)\s*HP\b/i
  );
  if (hitEndMatch) {
    return { verdict: "hit", damage: Number(hitEndMatch[1]) };
  }
  return { verdict: null, damage: null };
}

function formatSigned(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

function getConditionColor(
  current: number,
  max: number
): { bg: string; border: string; text: string } {
  if (max <= 0) return { bg: "#173b26", border: "#2ea043", text: "#7ee787" };
  const pct = (current / max) * 100;
  if (pct >= 76) return { bg: "#173b26", border: "#2ea043", text: "#7ee787" };
  if (pct >= 51) return { bg: "#3b2e13", border: "#d29922", text: "#f2cc60" };
  if (pct >= 26) return { bg: "#422312", border: "#db6d28", text: "#ffa657" };
  return { bg: "#49191b", border: "#da3633", text: "#ff7b72" };
}

function ArmorPill({
  label,
  value,
  maxValue,
}: {
  label: string;
  value: number;
  maxValue: number;
}) {
  const colors = getConditionColor(value, maxValue);
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        minWidth: 36,
        padding: "1px 4px",
        borderRadius: 5,
        backgroundColor: colors.bg,
        border: `1px solid ${colors.border}`,
        color: colors.text,
        fontWeight: 700,
        fontSize: 10,
        lineHeight: 1.25,
      }}
    >
      {label}:{value}
    </span>
  );
}

function MiniCarSchematic({ player }: { player: ArenaPlayerView }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
      <ArmorPill label="F" value={player.frontArmor} maxValue={player.maxFrontArmor} />
      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <ArmorPill label="L" value={player.leftArmor} maxValue={player.maxLeftArmor} />
          <ArmorPill label="T" value={player.topArmor} maxValue={player.maxTopArmor} />
        </div>
        <svg width="20" height="32" viewBox="0 0 26 44" aria-hidden="true">
          <rect x="4" y="3" width="18" height="38" rx="5" fill="#21262d" stroke="#8b949e" strokeWidth="1.5" />
          <rect x="7" y="10" width="12" height="8" rx="2" fill="#30363d" />
          <rect x="7" y="27" width="12" height="6" rx="2" fill="#30363d" />
          <rect x="1" y="7" width="3" height="8" rx="1" fill="#8b949e" />
          <rect x="22" y="7" width="3" height="8" rx="1" fill="#8b949e" />
          <rect x="1" y="29" width="3" height="8" rx="1" fill="#8b949e" />
          <rect x="22" y="29" width="3" height="8" rx="1" fill="#8b949e" />
        </svg>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <ArmorPill label="R" value={player.rightArmor} maxValue={player.maxRightArmor} />
          <ArmorPill label="U" value={player.underArmor} maxValue={player.maxUnderArmor} />
        </div>
      </div>
      <ArmorPill label="B" value={player.backArmor} maxValue={player.maxBackArmor} />
    </div>
  );
}

const cardStyle: React.CSSProperties = {
  backgroundColor: "#161b22",
  border: "1px solid #30363d",
  borderRadius: 10,
  padding: "7px 10px",
  minWidth: 0,
  maxWidth: "100%",
  overflow: "hidden",
};

const pillStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  padding: "2px 7px",
  borderRadius: 999,
  backgroundColor: "#161b22",
  border: "1px solid #30363d",
  fontSize: 11,
  fontWeight: 600,
  color: "#c9d1d9",
  whiteSpace: "nowrap",
};

export function App() {
  const [isSpectating, setIsSpectating] = useState<boolean>(getIsSpectateFromUrl);
  const [inviteRoomId, setInviteRoomId] = useState<string>(getInviteRoomIdFromUrl);
  const [pendingMatches, setPendingMatches] = useState<PendingMatchItem[]>([]);
  const [pendingLoading, setPendingLoading] = useState<boolean>(false);
  const [copiedRoomId, setCopiedRoomId] = useState<string | null>(null);
  const [activeRoomId, setActiveRoomId] = useState<string>("");

  // UI-only preview switcher state (never sent to server or persisted to preferred_vehicle_id)
  const [previewChassis, setPreviewChassis] = useState<ChassisCode>("interceptor");
  const [arenaPreviewEnabled, setArenaPreviewEnabled] = useState<boolean>(false);

  const [session, setSession] = useState<Session | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [driverName, setDriverName] = useState("");
  const [savedDriverName, setSavedDriverName] = useState("");
  const [nextNameChangeMs, setNextNameChangeMs] = useState<number>(0);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [isEditingName, setIsEditingName] = useState<boolean>(false);
  const [isSavingName, setIsSavingName] = useState<boolean>(false);
  const [nameFeedback, setNameFeedback] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);
  const [garageProfile, setGarageProfile] = useState<GarageProfileView | null>(null);
  const [garageVehicle, setGarageVehicle] = useState<GarageVehicleView | null>(null);
  const [garageLoading, setGarageLoading] = useState<boolean>(false);
  const [inspectedPlayer, setInspectedPlayer] = useState<ArenaPlayerView | null>(null);
  const [statusMsg, setStatusMsg] = useState("");
  const [battleLog, setBattleLog] = useState<string[]>([]);
  const [logExpanded, setLogExpanded] = useState<boolean>(false);
  const [scenario, setScenario] = useState<"ffa" | "capture">("ffa");
  const [room, setRoom] = useState<Room<any> | null>(null);
  const [phase, setPhase] = useState<string>("idle");
  const [disconnected, setDisconnected] = useState<boolean>(false);
  const [activeScenario, setActiveScenario] = useState<string>("ffa");
  const [turnNumber, setTurnNumber] = useState<number>(1);
  const [turnDeadlineMs, setTurnDeadlineMs] = useState<number>(0);
  const [turnSecondsLeft, setTurnSecondsLeft] = useState<number>(0);
  const [activeSessionId, setActiveSessionId] = useState<string>("");
  const [winnerSessionId, setWinnerSessionId] = useState<string>("");
  const [winnerUsername, setWinnerUsername] = useState<string>("");
  const [players, setPlayers] = useState<ArenaPlayerView[]>([]);
  const [obstacles, setObstacles] = useState<ArenaObstacleView[]>([]);
  const [hazards, setHazards] = useState<ArenaHazardView[]>([]);
  const [attackResult, setAttackResult] = useState<AttackResultView | null>(null);

  const sessionRef = useRef<Session | null>(null);
  const driverNameInputRef = useRef<HTMLInputElement | null>(null);
  const intentionalLeaveRef = useRef<boolean>(false);
  const phaseRef = useRef<string>("idle");
  const prevIsMyTurnRef = useRef<boolean>(false);
  const pendingAttackRef = useRef<PendingAttackState | null>(null);
  const attackTimerRef = useRef<number | null>(null);
  const lobbyFeedRoomRef = useRef<Room<any> | null>(null);

  sessionRef.current = session;

  function openSpectatorView() {
    window.history.pushState({}, "", `${window.location.pathname}?view=spectate`);
    setIsSpectating(true);
  }

  function closeSpectatorView() {
    const query = inviteRoomId ? `?invite=${encodeURIComponent(inviteRoomId)}` : "";
    window.history.pushState({}, "", `${window.location.pathname}${query}`);
    setIsSpectating(false);
  }

  function clearInviteRoomId() {
    setInviteRoomId("");
    window.history.replaceState({}, "", window.location.pathname);
  }

  function buildInviteUrl(roomId: string): string {
    return `${window.location.origin}${window.location.pathname}?invite=${encodeURIComponent(roomId)}`;
  }

  async function handleCopyInvite(roomId: string) {
    const url = buildInviteUrl(roomId);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedRoomId(roomId);
      window.setTimeout(() => {
        setCopiedRoomId((prev) => (prev === roomId ? null : prev));
      }, 2000);
    } catch {
      setStatusMsg(`Invite link: ${url}`);
    }
  }

  function clearPendingAttackTimer() {
    if (attackTimerRef.current !== null) {
      window.clearTimeout(attackTimerRef.current);
      attackTimerRef.current = null;
    }
  }

  const refreshPendingMatches = useCallback(async () => {
    if (!sessionRef.current || room || isSpectating) return;
    setPendingLoading(true);
    try {
      if (lobbyFeedRoomRef.current) {
        lobbyFeedRoomRef.current.send("get_pending_matches");
      } else {
        const client = new Client(SERVER_URL);
        const feedRoom = await client.joinOrCreate("spectator_room");
        if (lobbyFeedRoomRef.current) {
          void feedRoom.leave();
          return;
        }
        lobbyFeedRoomRef.current = feedRoom;
        feedRoom.onMessage(
          "pending_matches_list",
          (payload: { matches?: PendingMatchItem[] }) => {
            setPendingMatches(Array.isArray(payload?.matches) ? payload.matches : []);
            setPendingLoading(false);
          }
        );
        feedRoom.send("get_pending_matches");
      }
    } catch {
      setPendingLoading(false);
    }
  }, [room, isSpectating]);

  useEffect(() => {
    if (!session || room || isSpectating) {
      if (lobbyFeedRoomRef.current) {
        try {
          void lobbyFeedRoomRef.current.leave();
        } catch {
          // ignore
        }
        lobbyFeedRoomRef.current = null;
      }
      return;
    }
    void refreshPendingMatches();
    return () => {
      if (lobbyFeedRoomRef.current) {
        try {
          void lobbyFeedRoomRef.current.leave();
        } catch {
          // ignore
        }
        lobbyFeedRoomRef.current = null;
      }
    };
  }, [session, room, isSpectating, refreshPendingMatches]);

  const refreshGarageData = useCallback(async (preserveTypedInput: boolean) => {
    const activeSession = sessionRef.current;
    const userId = activeSession?.user?.id;
    const accountEmail = activeSession?.user?.email;
    const token = activeSession?.access_token;
    if (!userId || !token) return;
    setGarageLoading(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/garage`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        console.warn("GET /api/garage warning:", body?.error);
        return;
      }
      const prof: GarageProfileView | null = body?.profile || null;
      const veh: GarageVehicleView | null = body?.vehicle || null;
      if (prof) setGarageProfile(prof);
      if (veh) {
        setGarageVehicle(veh);
        if (
          veh.chassisCode === "interceptor" ||
          veh.chassisCode === "bruiser" ||
          veh.chassisCode === "scout"
        ) {
          setPreviewChassis(veh.chassisCode);
        }
      }
      const unlockMs = parseIsoMs(prof?.nextDriverNameChangeAt);
      setNextNameChangeMs(unlockMs);
      setNowMs(Date.now());
      const dbSavedName =
        prof?.driverNameCustomized && typeof prof.driverName === "string"
          ? normalizeDriverName(prof.driverName)
          : "";
      if (dbSavedName && !isAccountEmail(dbSavedName, accountEmail)) {
        setSavedDriverName(dbSavedName);
        if (!preserveTypedInput || unlockMs > Date.now()) {
          setDriverName(dbSavedName);
          setIsEditingName(false);
        } else {
          setDriverName((prev) => (normalizeDriverName(prev) ? prev : dbSavedName));
        }
        try {
          localStorage.setItem(getDriverNameStorageKey(userId), dbSavedName);
        } catch {
          // ignore
        }
      } else {
        setSavedDriverName("");
        if (!preserveTypedInput) {
          let cached = "";
          try {
            const rawCached = localStorage.getItem(getDriverNameStorageKey(userId)) || "";
            const cleanedCached = normalizeDriverName(rawCached);
            if (cleanedCached && !isAccountEmail(cleanedCached, accountEmail)) {
              cached = cleanedCached;
            }
          } catch {
            cached = "";
          }
          setDriverName(cached);
          setIsEditingName(true);
        }
      }
    } catch (err) {
      console.warn("refreshGarageData network warning:", err);
    } finally {
      setGarageLoading(false);
    }
  }, []);

  function resetMatchState() {
    clearPendingAttackTimer();
    pendingAttackRef.current = null;
    prevIsMyTurnRef.current = false;
    phaseRef.current = "idle";
    setInspectedPlayer(null);
    setRoom(null);
    setActiveRoomId("");
    setPhase("idle");
    setDisconnected(false);
    setActiveScenario("ffa");
    setTurnNumber(1);
    setTurnDeadlineMs(0);
    setTurnSecondsLeft(0);
    setActiveSessionId("");
    setWinnerSessionId("");
    setWinnerUsername("");
    setPlayers([]);
    setObstacles([]);
    setHazards([]);
    setBattleLog([]);
    setLogExpanded(false);
    setAttackResult(null);
  }

  async function leaveRoomSafely() {
    clearPendingAttackTimer();
    pendingAttackRef.current = null;
    intentionalLeaveRef.current = true;
    const activeRoom = room;
    if (activeRoom) {
      try {
        activeRoom.removeAllListeners();
        await activeRoom.leave();
      } catch {
        // ignore
      }
    }
    resetMatchState();
    intentionalLeaveRef.current = false;
    setIsEditingName(false);
    void refreshGarageData(true);
  }

  useEffect(() => {
    const handlePopState = () => {
      setIsSpectating(getIsSpectateFromUrl());
      setInviteRoomId(getInviteRoomIdFromUrl());
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });
    return () => {
      sub.subscription.unsubscribe();
      clearPendingAttackTimer();
    };
  }, []);

  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId) {
      setDriverName("");
      setSavedDriverName("");
      setNextNameChangeMs(0);
      setIsEditingName(false);
      setGarageProfile(null);
      setGarageVehicle(null);
      setNameFeedback(null);
      return;
    }
    void refreshGarageData(false);
  }, [session?.user?.id, refreshGarageData]);

  useEffect(() => {
    if (room || !nextNameChangeMs || nextNameChangeMs <= Date.now()) {
      return;
    }
    setNowMs(Date.now());
    const interval = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= nextNameChangeMs) {
        window.clearInterval(interval);
      }
    }, 15000);
    return () => window.clearInterval(interval);
  }, [room, nextNameChangeMs]);

  useEffect(() => {
    if (phase !== "playing" || !turnDeadlineMs || disconnected) {
      setTurnSecondsLeft(0);
      return;
    }
    const updateCountdown = () => {
      const remaining = Math.max(0, Math.ceil((turnDeadlineMs - Date.now()) / 1000));
      setTurnSecondsLeft(remaining);
    };
    updateCountdown();
    const interval = window.setInterval(updateCountdown, 500);
    return () => window.clearInterval(interval);
  }, [phase, turnDeadlineMs, disconnected]);

  async function handleSignIn(mode: "signin" | "signup") {
    setStatusMsg("");
    const res =
      mode === "signin"
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password });
    if (res.error) {
      setStatusMsg(res.error.message);
    } else if (mode === "signup") {
      setStatusMsg("Account created! If email confirmation is off, you can sign in now.");
    }
  }

  function handleStartEditDriverName() {
    const currentNow = Date.now();
    setNowMs(currentNow);
    if (nextNameChangeMs > currentNow) {
      const waitLabel = formatCooldownRemaining(nextNameChangeMs - currentNow);
      setNameFeedback({
        kind: "error",
        text: `Driver Name can only be changed once every 24 hours. Available in ${waitLabel}.`,
      });
      return;
    }
    setDriverName(savedDriverName);
    setNameFeedback(null);
    if (statusMsg) setStatusMsg("");
    setIsEditingName(true);
    window.setTimeout(() => {
      driverNameInputRef.current?.focus();
      driverNameInputRef.current?.select();
    }, 0);
  }

  function handleCancelEditDriverName() {
    setDriverName(savedDriverName);
    setNameFeedback(null);
    setIsEditingName(false);
  }

  async function persistDriverName(rawName: string, showSuccessNotice: boolean): Promise<string | null> {
    if (!session?.user || !session?.access_token) return null;
    const cleaned = normalizeDriverName(rawName);
    if (!cleaned) {
      setNameFeedback({
        kind: "error",
        text:
          rawName.length > 0
            ? "Driver Name cannot be only spaces."
            : "Please enter a Driver Name (1–16 characters).",
      });
      return null;
    }
    if (isAccountEmail(cleaned, session.user.email)) {
      setNameFeedback({
        kind: "error",
        text: "Please choose a Driver Name instead of your email address.",
      });
      return null;
    }
    setIsSavingName(true);
    setNameFeedback(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/profile`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ driverName: cleaned }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 429) {
          const syncedUnlockMs = parseIsoMs(body?.nextDriverNameChangeAt);
          if (syncedUnlockMs > 0) {
            setNextNameChangeMs(syncedUnlockMs);
            setNowMs(Date.now());
          }
          const syncedName = normalizeDriverName(body?.driverName);
          if (syncedName) {
            setSavedDriverName(syncedName);
            setDriverName(syncedName);
            setIsEditingName(false);
          }
        }
        setNameFeedback({
          kind: "error",
          text: body?.error || "Could not save Driver Name.",
        });
        return null;
      }
      const confirmedName = normalizeDriverName(body?.driverName) || cleaned;
      const unlockMs = parseIsoMs(body?.nextDriverNameChangeAt);
      setDriverName(confirmedName);
      setSavedDriverName(confirmedName);
      setNextNameChangeMs(unlockMs);
      setNowMs(Date.now());
      setIsEditingName(false);
      setGarageProfile((prev) =>
        prev
          ? {
              ...prev,
              driverName: confirmedName,
              driverNameCustomized: true,
              driverNameChangedAt: body?.driverNameChangedAt || prev.driverNameChangedAt,
              nextDriverNameChangeAt: body?.nextDriverNameChangeAt || prev.nextDriverNameChangeAt,
            }
          : prev
      );
      try {
        localStorage.setItem(getDriverNameStorageKey(session.user.id), confirmedName);
      } catch {
        // ignore
      }
      if (showSuccessNotice) {
        setNameFeedback({
          kind: "ok",
          text: `Saved! "${confirmedName}" is reserved for you (24h cooldown active for next change).`,
        });
      }
      return confirmedName;
    } catch (err: any) {
      setNameFeedback({
        kind: "error",
        text: `Save failed: ${err?.message || "Network error"}`,
      });
      return null;
    } finally {
      setIsSavingName(false);
    }
  }

  async function handleSaveDriverNameClick() {
    setStatusMsg("");
    await persistDriverName(driverName, true);
  }

  async function handleNewGame() {
    setStatusMsg("");
    await leaveRoomSafely();
  }

  async function handleLeaveMatch() {
    if (room && phase === "playing" && !disconnected) {
      const confirmed = window.confirm(
        "Leave this match and return to the garage? Your vehicle will be eliminated from this match."
      );
      if (!confirmed) return;
    }
    setStatusMsg("");
    await leaveRoomSafely();
  }

  async function handleLeaveGame() {
    setStatusMsg("");
    await leaveRoomSafely();
    await supabase.auth.signOut();
  }

  async function handleDeleteAccount() {
    if (!session?.access_token) return;
    const confirmed = window.confirm(
      "Permanently delete your Car Battles account and all saved vehicles? This cannot be undone."
    );
    if (!confirmed) return;
    setStatusMsg("Deleting account...");
    try {
      const res = await fetch(`${API_BASE_URL}/api/account`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusMsg(body?.error || "Failed to delete account.");
        return;
      }
      if (session.user?.id) {
        try {
          localStorage.removeItem(getDriverNameStorageKey(session.user.id));
        } catch {
          // ignore
        }
      }
      await leaveRoomSafely();
      await supabase.auth.signOut();
      setStatusMsg("Your account has been permanently deleted.");
    } catch (err: any) {
      console.error("handleDeleteAccount failed:", err);
      setStatusMsg(`Delete failed: ${err?.message || String(err)}`);
    }
  }

  function handleAttack(enemy: ArenaPlayerView) {
    if (!room || disconnected || phase !== "playing" || room.sessionId !== activeSessionId) {
      return;
    }
    const shooter = players.find((p) => p.isSelf);
    if (!shooter || shooter.eliminated || shooter.hasAttacked) return;
    clearPendingAttackTimer();
    pendingAttackRef.current = {
      targetSessionId: enemy.sessionId,
      prevHp: enemy.hp,
      prevArmorTotal: getTotalArmor(enemy),
      prevTireHp: enemy.tireHp ?? 20,
      sawDamage: false,
      damageAmount: null,
      logVerdict: null,
      logDamage: null,
      hasStateUpdate: false,
      startedAt: Date.now(),
    };
    setAttackResult({
      targetSessionId: enemy.sessionId,
      outcome: "pending",
      damage: null,
    });
    room.send("attack", { targetSessionId: enemy.sessionId });
  }

  async function joinBattle(targetRoomId?: string) {
    if (!session?.user || !session?.access_token) return;
    const cleanedInput = normalizeDriverName(driverName);
    if (!cleanedInput) {
      setNameFeedback({
        kind: "error",
        text:
          driverName.length > 0
            ? "Driver Name cannot be only spaces."
            : "Please enter and save a unique Driver Name before joining.",
      });
      return;
    }
    let verifiedDriverName = savedDriverName;
    if (!savedDriverName || cleanedInput !== savedDriverName) {
      const saved = await persistDriverName(cleanedInput, false);
      if (!saved) return;
      verifiedDriverName = saved;
    } else if (isEditingName) {
      setIsEditingName(false);
    }

    const desiredRoomId = (targetRoomId || inviteRoomId || "").trim();

    if (lobbyFeedRoomRef.current) {
      try {
        await lobbyFeedRoomRef.current.leave();
      } catch {
        // ignore
      }
      lobbyFeedRoomRef.current = null;
    }

    intentionalLeaveRef.current = false;
    clearPendingAttackTimer();
    pendingAttackRef.current = null;
    prevIsMyTurnRef.current = false;
    setDisconnected(false);
    setAttackResult(null);
    setBattleLog([]);
    setLogExpanded(false);

    try {
      setStatusMsg(
        desiredRoomId
          ? `Joining invited match ${desiredRoomId}...`
          : `Connecting to ${SERVER_URL}...`
      );
      const colyseusClient = new Client(SERVER_URL);
      const joinPayload = {
        accessToken: session.access_token,
        driverName: verifiedDriverName,
        scenario,
      };
      const joinedRoom = desiredRoomId
        ? await colyseusClient.joinById(desiredRoomId, joinPayload)
        : await colyseusClient.joinOrCreate("battle_room", joinPayload);

      setRoom(joinedRoom);
      setActiveRoomId(joinedRoom.roomId);
      setStatusMsg(`Joined room (${joinedRoom.roomId}). Waiting for at least 2 human players...`);

      joinedRoom.onMessage("room_meta", (meta: { roomId?: string }) => {
        if (meta?.roomId) setActiveRoomId(meta.roomId);
      });

      const syncAll = () => {
        const st: any = joinedRoom.state;
        if (!st) return;
        phaseRef.current = st.phase;
        setPhase(st.phase);
        setActiveScenario(st.scenario || "ffa");
        setTurnNumber(st.turnNumber);
        setTurnDeadlineMs(st.turnDeadlineMs ?? 0);
        setActiveSessionId(st.activeSessionId);
        setWinnerSessionId(st.winnerSessionId);
        const obsList: ArenaObstacleView[] = [];
        st.obstacles?.forEach((o: any) => obsList.push({ x: o.x, y: o.y }));
        setObstacles(obsList);
        const hazList: ArenaHazardView[] = [];
        st.hazards?.forEach((h: any) => hazList.push({ x: h.x, y: h.y, kind: h.kind }));
        setHazards(hazList);
        const pList: ArenaPlayerView[] = [];
        let foundWinnerName = st.winnerUsername || "";
        let playerIdx = 0;
        st.players?.forEach((p: any, sid: string) => {
          if (sid === st.winnerSessionId && p.username) {
            foundWinnerName = p.username;
          }
          const unlockedSlots =
            typeof p.unlockedPaintSlots === "number" ? p.unlockedPaintSlots : 0;
          pList.push({
            sessionId: sid,
            username: p.username,
            loadoutCode: p.loadoutCode || "interceptor",
            weaponCode: p.weaponCode || "mg",
            weaponSlot2: p.weaponSlot2 || "",
            maxWeaponRange: p.maxWeaponRange ?? 3,
            overlayUnlocked: Boolean(p.overlayUnlocked) || unlockedSlots > 0,
            unlockedPaintSlots: unlockedSlots,
            roofColors: [
              p.roofColor1 || DEFAULT_BLUE_TRIPLE[0],
              p.roofColor2 || DEFAULT_BLUE_TRIPLE[1],
              p.roofColor3 || DEFAULT_BLUE_TRIPLE[2],
            ],
            hoodColors: [
              p.hoodColor1 || DEFAULT_BLUE_TRIPLE[0],
              p.hoodColor2 || DEFAULT_BLUE_TRIPLE[1],
              p.hoodColor3 || DEFAULT_BLUE_TRIPLE[2],
            ],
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
            eliminated: p.eliminated,
            isActive: sid === st.activeSessionId,
            isSelf: sid === joinedRoom.sessionId,
            color: VEHICLE_PALETTE[playerIdx % VEHICLE_PALETTE.length],
          });
          playerIdx += 1;
        });
        setWinnerUsername(foundWinnerName);
        setPlayers(pList);

        const nowMyTurn = st.phase === "playing" && joinedRoom.sessionId === st.activeSessionId;
        if (nowMyTurn && !prevIsMyTurnRef.current) {
          clearPendingAttackTimer();
          pendingAttackRef.current = null;
          setAttackResult(null);
        }
        prevIsMyTurnRef.current = nowMyTurn;

        const pending = pendingAttackRef.current;
        if (pending) {
          const selfInList = pList.find((p) => p.isSelf);
          const targetInList = pList.find((p) => p.sessionId === pending.targetSessionId);
          if (targetInList) {
            const hpLoss = Math.max(0, pending.prevHp - targetInList.hp);
            const armorLoss = Math.max(0, pending.prevArmorTotal - getTotalArmor(targetInList));
            const tireLoss = Math.max(0, pending.prevTireHp - (targetInList.tireHp ?? 20));
            if (hpLoss > 0 || armorLoss > 0 || tireLoss > 0 || targetInList.eliminated) {
              pending.sawDamage = true;
              const stateDmg = hpLoss > 0 ? hpLoss : armorLoss > 0 ? armorLoss : tireLoss;
              if (stateDmg > 0) pending.damageAmount = stateDmg;
            }
          }
          if (selfInList?.hasAttacked) pending.hasStateUpdate = true;
          if (pending.logVerdict === "hit" || pending.sawDamage) {
            setAttackResult({
              targetSessionId: pending.targetSessionId,
              outcome: "hit",
              damage: pending.logDamage ?? pending.damageAmount,
            });
            if (pending.logVerdict !== null && pending.hasStateUpdate) {
              clearPendingAttackTimer();
              pendingAttackRef.current = null;
            }
          } else if (pending.logVerdict === "miss") {
            setAttackResult({
              targetSessionId: pending.targetSessionId,
              outcome: "miss",
              damage: null,
            });
            clearPendingAttackTimer();
            pendingAttackRef.current = null;
          } else if (pending.hasStateUpdate && attackTimerRef.current === null) {
            const targetId = pending.targetSessionId;
            attackTimerRef.current = window.setTimeout(() => {
              const current = pendingAttackRef.current;
              if (!current || current.targetSessionId !== targetId) return;
              setAttackResult({
                targetSessionId: current.targetSessionId,
                outcome: current.sawDamage || current.logVerdict === "hit" ? "hit" : "miss",
                damage: current.logDamage ?? current.damageAmount,
              });
              pendingAttackRef.current = null;
              attackTimerRef.current = null;
            }, 450);
          }
        }
      };

      joinedRoom.onStateChange(syncAll);
      joinedRoom.onMessage("error_msg", (err: { message: string }) => {
        if (pendingAttackRef.current) {
          clearPendingAttackTimer();
          pendingAttackRef.current = null;
          setAttackResult((prev) => (prev?.outcome === "pending" ? null : prev));
        }
        setStatusMsg(err.message);
      });
      joinedRoom.onMessage("battle_log", (entry: { message: string }) => {
        setStatusMsg("");
        setBattleLog((prev) => [entry.message, ...prev].slice(0, 30));
        const pending = pendingAttackRef.current;
        if (pending && Date.now() - pending.startedAt < 10000) {
          const parsed = parseAttackLog(entry.message);
          if (parsed.damage !== null) pending.logDamage = parsed.damage;
          if (parsed.verdict !== null) pending.logVerdict = parsed.verdict;
          if (pending.logVerdict === "hit" || pending.sawDamage) {
            setAttackResult({
              targetSessionId: pending.targetSessionId,
              outcome: "hit",
              damage: pending.logDamage ?? pending.damageAmount,
            });
            if (pending.hasStateUpdate) {
              clearPendingAttackTimer();
              pendingAttackRef.current = null;
            }
          } else if (pending.logVerdict === "miss") {
            setAttackResult({
              targetSessionId: pending.targetSessionId,
              outcome: "miss",
              damage: null,
            });
            clearPendingAttackTimer();
            pendingAttackRef.current = null;
          }
        }
      });
      joinedRoom.onLeave(() => {
        if (intentionalLeaveRef.current) return;
        clearPendingAttackTimer();
        pendingAttackRef.current = null;
        setDisconnected(true);
        if (phaseRef.current !== "finished") {
          setStatusMsg(
            "Disconnected from match server. Click New Game or Leave Match to return to the garage, or Leave to sign out."
          );
        }
      });
      syncAll();
    } catch (err: any) {
      console.error("joinBattle failed:", err);
      const errText = err?.message || String(err);
      if (desiredRoomId) {
        setStatusMsg(
          `Invite ${desiredRoomId} unavailable (${errText}). You can host a new match below.`
        );
      } else if (/already taken/i.test(errText)) {
        setNameFeedback({
          kind: "error",
          text: "That Driver Name is already taken. Please choose another.",
        });
        setStatusMsg("");
      } else if (/every 24 hours/i.test(errText)) {
        setNameFeedback({ kind: "error", text: errText });
        setStatusMsg("");
        void refreshGarageData(false);
      } else {
        setStatusMsg(`Connection failed: ${errText}`);
      }
    }
  }

  if (isSpectating) {
    return (
      <SpectatorView
        backLabel={session ? "Back to Garage" : "Back to Sign In"}
        onBack={closeSpectatorView}
      />
    );
  }

  if (!session) {
    return (
      <div
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 16,
        }}
      >
        <div style={{ ...cardStyle, width: "100%", maxWidth: 380, padding: 24 }}>
          <div style={{ marginBottom: 18 }}>
            <h2 style={{ margin: 0, fontSize: 22 }}>Car Battles</h2>
            <p style={{ margin: "4px 0 0", fontSize: 13, color: "#8b949e" }}>
              {inviteRoomId
                ? `Sign in to join invited room ${inviteRoomId}`
                : "Turn-Based PvP Arena — Sign in to enter the garage"}
            </p>
          </div>
          <label style={{ display: "block", fontSize: 12, color: "#8b949e", marginBottom: 4 }}>
            Email
          </label>
          <input
            type="email"
            placeholder="driver@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            style={{ display: "block", width: "100%", marginBottom: 12, padding: "10px 12px" }}
          />
          <label style={{ display: "block", fontSize: 12, color: "#8b949e", marginBottom: 4 }}>
            Password
          </label>
          <input
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            style={{ display: "block", width: "100%", marginBottom: 16, padding: "10px 12px" }}
          />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <button
              onClick={() => handleSignIn("signin")}
              style={{
                padding: "11px 14px",
                borderRadius: 8,
                border: "none",
                backgroundColor: "#238636",
                color: "#ffffff",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Sign In
            </button>
            <button
              onClick={() => handleSignIn("signup")}
              style={{
                padding: "11px 14px",
                borderRadius: 8,
                border: "1px solid #30363d",
                backgroundColor: "#21262d",
                color: "#e6edf3",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Sign Up
            </button>
          </div>
          <div
            style={{
              marginTop: 18,
              paddingTop: 14,
              borderTop: "1px solid #21262d",
              textAlign: "center",
            }}
          >
            <a
              href="?view=spectate"
              onClick={(e) => {
                e.preventDefault();
                openSpectatorView();
              }}
              style={{
                color: "#58a6ff",
                fontSize: 13,
                fontWeight: 600,
                textDecoration: "none",
              }}
            >
              Watch Live Matches (No Sign-In Required) →
            </a>
          </div>
          {statusMsg && (
            <p style={{ marginTop: 14, marginBottom: 0, fontSize: 13, color: "#ff7b72" }}>
              {statusMsg}
            </p>
          )}
        </div>
      </div>
    );
  }

  const normalizedInputName = normalizeDriverName(driverName);
  const driverNameLength = Array.from(driverName).length;
  const driverNameIsEmpty = normalizedInputName.length === 0;
  const driverNameOnlySpaces = driverName.length > 0 && normalizedInputName.length === 0;
  const hasSavedDriverName = savedDriverName !== "";
  const isNameLocked = hasSavedDriverName && !isEditingName;
  const isUnchangedFromSaved = hasSavedDriverName && normalizedInputName === savedDriverName;
  const cooldownRemainingMs = hasSavedDriverName ? Math.max(0, nextNameChangeMs - nowMs) : 0;
  const isNameOnCooldown = cooldownRemainingMs > 0;
  const cooldownLabel = formatCooldownRemaining(cooldownRemainingMs);
  const creditsBalance = garageProfile?.credits ?? 1000;
  const winsCount = garageProfile?.wins ?? 0;
  const selfPlayer = players.find((p) => p.isSelf);
  const allOpponents = players.filter((p) => !p.isSelf);
  const activeEnemies = allOpponents.filter((p) => !p.eliminated);
  const primaryEnemy = activeEnemies[0];
  const isMyTurn =
    !!room && !disconnected && phase === "playing" && room.sessionId === activeSessionId;
  const moveAvailable =
    isMyTurn && !!selfPlayer && !selfPlayer.eliminated && !selfPlayer.hasMoved;
  const maxWeaponRange = selfPlayer?.maxWeaponRange ?? garageVehicle?.maxWeaponRange ?? 3;
  const activeWeaponCode = selfPlayer?.weaponCode || garageVehicle?.weaponCode || "mg";
  const weaponShortName =
    WEAPON_SHORT_NAMES[activeWeaponCode] || activeWeaponCode.toUpperCase();
  const hasEnemyInRange =
    !!selfPlayer &&
    !selfPlayer.eliminated &&
    activeEnemies.some(
      (enemy) =>
        Math.abs(enemy.x - selfPlayer.x) + Math.abs(enemy.y - selfPlayer.y) <= maxWeaponRange
    );
  const attackAvailable =
    isMyTurn &&
    !!selfPlayer &&
    !selfPlayer.eliminated &&
    !selfPlayer.hasAttacked &&
    hasEnemyInRange;
  const noActionsLeft = isMyTurn && !moveAvailable && !attackAvailable;
  const atMaxSpeed = Boolean(
    selfPlayer && (selfPlayer.speed ?? 0) >= (selfPlayer.maxSpeed ?? 80)
  );
  const dropAmmo = selfPlayer?.dropAmmo ?? 0;
  const showPostGameButtons = phase === "finished" || disconnected;

  const savedChassis = (garageVehicle?.chassisCode || "interceptor") as ChassisCode;
  const isPreviewingDifferentChassis = previewChassis !== savedChassis;
  const activePreviewSpec = PREVIEW_CHASSIS_SPECS[previewChassis];
  const previewPalette = PREVIEW_CHASSIS_OVERLAY_COLORS[previewChassis];
  const displayArmor: [number, number, number, number, number, number] =
    isPreviewingDifferentChassis
      ? activePreviewSpec.armor
      : [
          garageVehicle?.frontArmor ?? 15,
          garageVehicle?.backArmor ?? 5,
          garageVehicle?.rightArmor ?? 10,
          garageVehicle?.leftArmor ?? 10,
          garageVehicle?.topArmor ?? 5,
          garageVehicle?.underArmor ?? 5,
        ];

  // Optional local-only arena preview (never mutates persisted server/DB state or player tile ring color)
  const boardPlayers: ArenaPlayerView[] =
    arenaPreviewEnabled && selfPlayer
      ? players.map((p) =>
          p.isSelf
            ? {
                ...p,
                loadoutCode: previewChassis,
                overlayUnlocked: true,
                unlockedPaintSlots: 6,
                roofColors: previewPalette,
                hoodColors: previewPalette,
              }
            : p
        )
      : players;

  const previewMods: Array<{ label: string; value: number }> = [];
  if (selfPlayer && primaryEnemy) {
    const dist = Math.abs(primaryEnemy.x - selfPlayer.x) + Math.abs(primaryEnemy.y - selfPlayer.y);
    if (dist <= 1) previewMods.push({ label: "dist", value: 1 });
    else if (dist >= 4) previewMods.push({ label: "dist", value: -1 });
  }
  if (selfPlayer) {
    let dmgMod = 0;
    const tiresBlown = selfPlayer.tiresBlown ?? 0;
    if (tiresBlown > 0) dmgMod -= tiresBlown;
    if (selfPlayer.hp < Math.ceil(selfPlayer.maxHp * 0.5)) dmgMod -= 1;
    if (dmgMod !== 0) previewMods.push({ label: "dmg", value: dmgMod });
    if (selfPlayer.lastTerrain === "oil") previewMods.push({ label: "oil", value: -2 });
    else if (selfPlayer.lastTerrain === "spikes") previewMods.push({ label: "spikes", value: -1 });
    else if (selfPlayer.lastTerrain === "boost") previewMods.push({ label: "boost", value: 1 });
  }
  const totalModValue = previewMods.reduce((sum, m) => sum + m.value, 0);
  const displayWinner =
    winnerUsername ||
    players.find((p) => p.sessionId === winnerSessionId)?.username ||
    "Driver";
  const tireColor = selfPlayer
    ? getConditionColor(selfPlayer.tireHp ?? 20, selfPlayer.maxTireHp ?? 20)
    : getConditionColor(20, 20);

  const renderHitMissBadge = (targetSessionId: string) => {
    if (!attackResult || attackResult.targetSessionId !== targetSessionId) return null;
    const isHit = attackResult.outcome === "hit";
    const isMiss = attackResult.outcome === "miss";
    const label = isHit
      ? attackResult.damage && attackResult.damage > 0
        ? `✓ HIT -${attackResult.damage}`
        : "✓ HIT"
      : isMiss
        ? "✗ MISS"
        : "...";
    return (
      <span
        style={{
          padding: "2px 6px",
          borderRadius: 5,
          fontSize: 10,
          fontWeight: 800,
          letterSpacing: 0.25,
          whiteSpace: "nowrap",
          flexShrink: 0,
          backgroundColor: isHit ? "#173b26" : isMiss ? "#3b2e13" : "#21262d",
          border: `1px solid ${isHit ? "#3fb950" : isMiss ? "#f0a52a" : "#30363d"}`,
          color: isHit ? "#7ee787" : isMiss ? "#f2cc60" : "#c9d1d9",
        }}
      >
        {label}
      </span>
    );
  };

  return (
    <div className="app-shell">
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 6,
          paddingBottom: 4,
          borderBottom: "1px solid #21262d",
          minWidth: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "baseline", gap: 5, minWidth: 0 }}>
          <h1 style={{ margin: 0, fontSize: 15, lineHeight: 1.1, whiteSpace: "nowrap" }}>
            Car Battles
          </h1>
          {!room && <span style={{ fontSize: 10, color: "#8b949e" }}>PvP</span>}
        </div>
        <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
          {room && activeRoomId && (
            <button
              type="button"
              onClick={() => void handleCopyInvite(activeRoomId)}
              style={{
                padding: "4px 6px",
                borderRadius: 6,
                border: "1px solid #388bfd",
                backgroundColor: "#132c4e",
                color: "#79c0ff",
                fontSize: 10,
                fontWeight: 700,
                whiteSpace: "nowrap",
                cursor: "pointer",
              }}
            >
              {copiedRoomId === activeRoomId ? "✓ Copied" : "Invite Link"}
            </button>
          )}
          {room && (
            <button
              onClick={handleLeaveMatch}
              style={{
                padding: "4px 6px",
                borderRadius: 6,
                border: "1px solid #f0a52a",
                backgroundColor: "#3b2e13",
                color: "#f2cc60",
                fontSize: 10,
                fontWeight: 700,
                whiteSpace: "nowrap",
                cursor: "pointer",
              }}
            >
              Leave Match
            </button>
          )}
          {!room && (
            <>
              <button
                onClick={handleLeaveGame}
                style={{
                  padding: "4px 6px",
                  borderRadius: 6,
                  border: "1px solid #30363d",
                  backgroundColor: "#161b22",
                  color: "#e6edf3",
                  fontSize: 10,
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                  cursor: "pointer",
                }}
              >
                Sign Out
              </button>
              <button
                onClick={handleDeleteAccount}
                style={{
                  padding: "4px 6px",
                  borderRadius: 6,
                  border: "1px solid #da3633",
                  backgroundColor: "#2d1215",
                  color: "#ff7b72",
                  fontSize: 10,
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                  cursor: "pointer",
                }}
              >
                Delete Account
              </button>
            </>
          )}
        </div>
      </header>

      {!room ? (
        <div
          className="lobby-card"
          style={{ ...cardStyle, padding: 18, display: "flex", flexDirection: "column", gap: 14 }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <div>
              <h2 style={{ margin: 0, fontSize: 17 }}>Garage</h2>
              <p style={{ margin: "3px 0 0", fontSize: 12, color: "#8b949e" }}>
                Save your unique Driver Name, inspect all 3 hulls, or host a match.
              </p>
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <span
                style={{
                  ...pillStyle,
                  backgroundColor: "#3b2e13",
                  borderColor: "#d29922",
                  color: "#f2cc60",
                  fontWeight: 800,
                }}
              >
                {creditsBalance.toLocaleString()} CR
              </span>
              <span style={pillStyle}>
                {winsCount} {winsCount === 1 ? "Win" : "Wins"}
              </span>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <strong>
                  Driver Name <span style={{ color: "#ff7b72" }}>*</span>
                </strong>
                {isNameLocked ? (
                  <span
                    style={{
                      padding: "1px 6px",
                      borderRadius: 999,
                      fontSize: 10,
                      fontWeight: 700,
                      backgroundColor: "#173b26",
                      border: "1px solid #2ea043",
                      color: "#7ee787",
                    }}
                  >
                    ✓ Saved
                  </span>
                ) : null}
              </div>
              {!isNameLocked && (
                <span style={{ fontSize: 11, color: "#8b949e" }}>
                  {driverNameLength}/{MAX_DRIVER_NAME_LENGTH}
                </span>
              )}
            </div>
            {isNameLocked ? (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  padding: "8px 12px",
                  borderRadius: 6,
                  backgroundColor: "#0d1117",
                  border: "1px solid #30363d",
                  minWidth: 0,
                }}
              >
                <span
                  style={{
                    fontSize: 14,
                    fontWeight: 700,
                    color: "#f0f6fc",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    minWidth: 0,
                  }}
                >
                  {savedDriverName}
                  <WinBadgeInline wins={winsCount} />
                </span>
                <button
                  type="button"
                  disabled={isNameOnCooldown}
                  onClick={handleStartEditDriverName}
                  style={{
                    padding: "6px 10px",
                    borderRadius: 6,
                    border: "1px solid #30363d",
                    backgroundColor: "#21262d",
                    color: isNameOnCooldown ? "#8b949e" : "#e6edf3",
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: isNameOnCooldown ? "not-allowed" : "pointer",
                  }}
                >
                  {isNameOnCooldown ? `Edit (${cooldownLabel})` : "Edit"}
                </button>
              </div>
            ) : (
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  ref={driverNameInputRef}
                  type="text"
                  required
                  aria-label="Driver Name"
                  maxLength={MAX_DRIVER_NAME_LENGTH}
                  placeholder="Choose a unique driver name"
                  value={driverName}
                  onChange={(e) => {
                    setDriverName(e.target.value);
                    if (nameFeedback) setNameFeedback(null);
                    if (statusMsg) setStatusMsg("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && hasSavedDriverName && !isSavingName) {
                      e.preventDefault();
                      handleCancelEditDriverName();
                    } else if (e.key === "Enter" && !driverNameIsEmpty && !isSavingName) {
                      e.preventDefault();
                      void handleSaveDriverNameClick();
                    }
                  }}
                  style={{
                    padding: "10px 12px",
                    flex: 1,
                    minWidth: 0,
                    borderColor:
                      driverNameOnlySpaces || nameFeedback?.kind === "error" ? "#da3633" : undefined,
                  }}
                />
                <button
                  type="button"
                  disabled={driverNameIsEmpty || isUnchangedFromSaved || isSavingName}
                  onClick={handleSaveDriverNameClick}
                  style={{
                    padding: "10px 11px",
                    borderRadius: 6,
                    border: "none",
                    backgroundColor: "#238636",
                    color: "#ffffff",
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  {isSavingName ? "Saving..." : hasSavedDriverName ? "Save" : "Save Name"}
                </button>
                {hasSavedDriverName && (
                  <button
                    type="button"
                    disabled={isSavingName}
                    onClick={handleCancelEditDriverName}
                    style={{
                      padding: "10px 10px",
                      borderRadius: 6,
                      border: "1px solid #30363d",
                      backgroundColor: "#21262d",
                      color: "#c9d1d9",
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    Cancel
                  </button>
                )}
              </div>
            )}
            {nameFeedback && (
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  color: nameFeedback.kind === "error" ? "#ff7b72" : "#7ee787",
                }}
              >
                {nameFeedback.text}
              </span>
            )}
          </div>

          <div
            style={{
              backgroundColor: "#0d1117",
              border: "1px solid #30363d",
              borderRadius: 8,
              padding: "10px 12px",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <strong style={{ fontSize: 12 }}>Hull Preview Switcher (UI Only)</strong>
              <label style={{ fontSize: 11, color: "#8b949e", display: "flex", alignItems: "center", gap: 4 }}>
                <input
                  type="checkbox"
                  checked={arenaPreviewEnabled}
                  onChange={(e) => setArenaPreviewEnabled(e.target.checked)}
                />
                Board preview
              </label>
            </div>
            {arenaPreviewEnabled && (
              <div style={{ fontSize: 10, color: "#79c0ff" }}>
                Board preview active (applies to in-match canvas; does not mutate saved vehicle).
              </div>
            )}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
              {(["interceptor", "bruiser", "scout"] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setPreviewChassis(code)}
                  style={{
                    padding: "5px 8px",
                    borderRadius: 6,
                    border: previewChassis === code ? "1px solid #58a6ff" : "1px solid #30363d",
                    backgroundColor: previewChassis === code ? "#132c4e" : "#21262d",
                    color: previewChassis === code ? "#79c0ff" : "#e6edf3",
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: "pointer",
                    textTransform: "capitalize",
                  }}
                >
                  {code}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <VehiclePreview
                size={84}
                spec={{
                  chassisCode: previewChassis,
                  facing: "E",
                  overlayUnlocked: true,
                  unlockedPaintSlots: 6,
                  roofColors: previewPalette,
                  hoodColors: previewPalette,
                  weaponCode: isPreviewingDifferentChassis
                    ? activePreviewSpec.weaponCode
                    : garageVehicle?.weaponCode || "mg",
                  weaponSlot2: isPreviewingDifferentChassis ? "" : garageVehicle?.weaponSlot2 || "",
                  bonusFrontArmor: isPreviewingDifferentChassis ? 0 : garageVehicle?.bonusFrontArmor ?? 0,
                  bonusBackArmor: isPreviewingDifferentChassis ? 0 : garageVehicle?.bonusBackArmor ?? 0,
                  bonusLeftArmor: isPreviewingDifferentChassis ? 0 : garageVehicle?.bonusLeftArmor ?? 0,
                  bonusRightArmor: isPreviewingDifferentChassis ? 0 : garageVehicle?.bonusRightArmor ?? 0,
                }}
              />
              <div style={{ display: "flex", flexDirection: "column", gap: 5, flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong style={{ fontSize: 13 }}>
                    {isPreviewingDifferentChassis
                      ? activePreviewSpec.name
                      : garageVehicle?.name || (garageLoading ? "Loading vehicle..." : "Rust Interceptor")}
                  </strong>
                  <span style={{ fontSize: 10, color: "#8b949e" }}>
                    Saved: {savedChassis}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: "#c9d1d9" }}>
                  <span style={{ color: "#7ee787", fontWeight: 700 }}>
                    {isPreviewingDifferentChassis ? activePreviewSpec.maxHp : garageVehicle?.maxHp ?? 100} HP
                  </span>
                  <span style={{ color: "#30363d", margin: "0 6px" }}>|</span>
                  <span>
                    Move {isPreviewingDifferentChassis ? activePreviewSpec.moveRange : garageVehicle?.moveRange ?? 3}
                  </span>
                  <span style={{ color: "#30363d", margin: "0 6px" }}>|</span>
                  <span>
                    {isPreviewingDifferentChassis
                      ? activePreviewSpec.weaponLabel
                      : garageVehicle?.weaponLabel || "Machine Gun (7+ on 2d, 1d)"}
                  </span>
                </div>
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                  <ArmorPill label="F" value={displayArmor[0]} maxValue={displayArmor[0]} />
                  <ArmorPill label="B" value={displayArmor[1]} maxValue={displayArmor[1]} />
                  <ArmorPill label="R" value={displayArmor[2]} maxValue={displayArmor[2]} />
                  <ArmorPill label="L" value={displayArmor[3]} maxValue={displayArmor[3]} />
                  <ArmorPill label="T" value={displayArmor[4]} maxValue={displayArmor[4]} />
                  <ArmorPill label="U" value={displayArmor[5]} maxValue={displayArmor[5]} />
                </div>
              </div>
            </div>
          </div>

          <PendingMatchesBrowser
            matches={pendingMatches}
            loading={pendingLoading}
            selectedInviteRoomId={inviteRoomId}
            disabledJoin={driverNameIsEmpty || isSavingName}
            copiedRoomId={copiedRoomId}
            onRefresh={() => void refreshPendingMatches()}
            onJoinRoom={(roomId) => void joinBattle(roomId)}
            onCopyInvite={(roomId) => void handleCopyInvite(roomId)}
            onClearInvite={clearInviteRoomId}
          />

          <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
            <strong>Scenario (2–4 Players)</strong>
            <select
              value={scenario}
              onChange={(e) => setScenario(e.target.value as "ffa" | "capture")}
              style={{ padding: "10px 12px" }}
            >
              <option value="ffa">Free-For-All (Last Car Standing)</option>
              <option value="capture">Center Zone Control (First to 5 Pts)</option>
            </select>
          </label>

          <button
            disabled={driverNameIsEmpty || isSavingName}
            onClick={() => void joinBattle()}
            style={{
              marginTop: 4,
              padding: "13px 16px",
              borderRadius: 8,
              border: "none",
              backgroundColor: "#f0a52a",
              color: "#11161d",
              fontSize: 15,
              fontWeight: 800,
              cursor: driverNameIsEmpty || isSavingName ? "not-allowed" : "pointer",
            }}
          >
            {inviteRoomId ? `Join Invited Room (${inviteRoomId})` : "Join 2–4 Player Battle Room"}
          </button>

          <div style={{ textAlign: "center" }}>
            <a
              href="?view=spectate"
              onClick={(e) => {
                e.preventDefault();
                openSpectatorView();
              }}
              style={{ color: "#58a6ff", fontSize: 12, fontWeight: 600, textDecoration: "none" }}
            >
              Watch Live Matches (Spectator) →
            </a>
          </div>
        </div>
      ) : (
        <>
          <div
            style={{
              display: "flex",
              flexWrap: "nowrap",
              overflowX: "auto",
              gap: 4,
              alignItems: "center",
              scrollbarWidth: "none",
              minWidth: 0,
            }}
          >
            <span style={pillStyle}>{activeScenario === "capture" ? "Zone" : "FFA"}</span>
            <span style={pillStyle}>T{turnNumber}</span>
            {phase === "playing" && !disconnected && turnDeadlineMs > 0 && (
              <span
                style={{
                  ...pillStyle,
                  borderColor: turnSecondsLeft <= 15 ? "#da3633" : "#30363d",
                  color: turnSecondsLeft <= 15 ? "#ff7b72" : "#e6edf3",
                }}
              >
                {turnSecondsLeft}s
              </span>
            )}
            <span
              style={{
                ...pillStyle,
                backgroundColor: isMyTurn ? "#173b26" : "#161b22",
                borderColor: isMyTurn ? "#2ea043" : "#30363d",
                color: isMyTurn ? "#7ee787" : "#8b949e",
              }}
            >
              {phase === "waiting"
                ? "Waiting"
                : phase === "finished"
                  ? "Finished"
                  : disconnected
                    ? "Offline"
                    : isMyTurn
                      ? "YOUR TURN!"
                      : "Opponent"}
            </span>
            <span style={{ ...pillStyle, marginLeft: "auto" }}>
              {weaponShortName} • Rng {maxWeaponRange}
            </span>
          </div>

          {phase === "finished" && (
            <div
              style={{
                ...cardStyle,
                backgroundColor: "#173b26",
                borderColor: "#2ea043",
                textAlign: "center",
                fontWeight: 800,
                fontSize: 14,
                color: "#7ee787",
              }}
            >
              Match Over! Winner:{" "}
              {winnerSessionId === room.sessionId ? `YOU WIN (${displayWinner})!` : displayWinner}
            </div>
          )}

          <div className="battle-layout">
            {selfPlayer && (
              <div
                className="battle-stats-area"
                style={{
                  ...cardStyle,
                  display: "grid",
                  gridTemplateColumns: "minmax(0, 1.15fr) minmax(0, 0.85fr)",
                  gap: 8,
                  alignItems: "center",
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 12, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}>
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: 3,
                        backgroundColor: selfPlayer.color || VEHICLE_PALETTE[0],
                        flexShrink: 0,
                      }}
                    />
                    <strong style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {selfPlayer.username}
                    </strong>
                    <WinBadgeInline wins={winsCount} />
                    <strong style={{ fontSize: 12, color: "#c9d1d9" }}>[{selfPlayer.facing}]</strong>
                    <strong style={{ color: "#7ee787", fontSize: 12 }}>{selfPlayer.hp} HP</strong>
                  </div>
                  <div style={{ color: "#c9d1d9" }}>
                    Spd: {selfPlayer.speed ?? 20}/{selfPlayer.maxSpeed ?? 80} | HS: {selfPlayer.handlingStatus ?? 3}/{selfPlayer.handlingClass ?? 3}
                  </div>
                  <div style={{ color: "#c9d1d9" }}>
                    Tires: <strong style={{ color: tireColor.text }}>{selfPlayer.tireHp ?? 20}/{selfPlayer.maxTireHp ?? 20}</strong> | Pts: {selfPlayer.score ?? 0}
                  </div>
                  <div style={{ fontSize: 11, color: "#8b949e" }}>
                    Mod: <strong>{previewMods.length > 0 ? formatSigned(totalModValue) : "0"}</strong>
                  </div>
                </div>
                <div style={{ display: "flex", justifyContent: "center", borderLeft: "1px solid #21262d", paddingLeft: 8 }}>
                  <MiniCarSchematic player={selfPlayer} />
                </div>
              </div>
            )}

            <div className="battle-board-area">
              <BattleCanvas
                gridWidth={10}
                gridHeight={10}
                obstacles={obstacles}
                hazards={hazards}
                players={boardPlayers}
                canMove={moveAvailable}
                onTileClick={(x, y) => {
                  if (!disconnected) room.send("move", { x, y });
                }}
                onInspectPlayer={(p) => setInspectedPlayer(p)}
              />
            </div>

            {inspectedPlayer && (
              <div
                style={{
                  ...cardStyle,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                  <VehiclePreview size={68} spec={inspectedPlayer} />
                  <div style={{ fontSize: 12, minWidth: 0 }}>
                    <strong>{inspectedPlayer.username}</strong> [{inspectedPlayer.facing || "E"}]
                    <div style={{ color: "#8b949e", fontSize: 11 }}>
                      {inspectedPlayer.loadoutCode || "interceptor"} • Wpn: {(inspectedPlayer.weaponCode || "mg").toUpperCase()}
                      {inspectedPlayer.weaponSlot2 ? ` + ${inspectedPlayer.weaponSlot2.toUpperCase()}` : ""}
                    </div>
                    <div style={{ color: "#c9d1d9", fontSize: 11 }}>
                      HP {inspectedPlayer.hp}/{inspectedPlayer.maxHp} • Armor F:{inspectedPlayer.frontArmor} B:{inspectedPlayer.backArmor} L:{inspectedPlayer.leftArmor} R:{inspectedPlayer.rightArmor}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectedPlayer(null)}
                  style={{
                    padding: "4px 8px",
                    borderRadius: 6,
                    border: "1px solid #30363d",
                    backgroundColor: "#21262d",
                    color: "#c9d1d9",
                    fontSize: 11,
                    cursor: "pointer",
                  }}
                >
                  Close
                </button>
              </div>
            )}

            <div className="battle-controls-area">
              <div style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: "#8b949e" }}>🎯 ENEMY TARGETS</div>
                {allOpponents.length === 0 ? (
                  <div style={{ fontSize: 12, color: "#8b949e" }}>
                    Waiting for opponents… Copy <strong>Invite Link</strong> above to invite friends.
                  </div>
                ) : (
                  allOpponents.map((enemy) => {
                    const dist = selfPlayer
                      ? Math.abs(enemy.x - selfPlayer.x) + Math.abs(enemy.y - selfPlayer.y)
                      : 99;
                    const inWeaponRange = dist <= maxWeaponRange;
                    const inRamRange = dist <= 2;
                    const enemyWins = (enemy as ArenaPlayerView & { wins?: number }).wins ?? 0;
                    if (enemy.eliminated) {
                      return (
                        <div key={enemy.sessionId} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#6e7681" }}>
                          <span>{enemy.username}<WinBadgeInline wins={enemyWins} /> (Eliminated)</span>
                          {renderHitMissBadge(enemy.sessionId)}
                        </div>
                      );
                    }
                    return (
                      <div key={enemy.sessionId} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, paddingTop: 4, borderTop: "1px solid #21262d" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0, fontSize: 12 }}>
                          <span style={{ width: 9, height: 9, borderRadius: 2, backgroundColor: enemy.color || VEHICLE_PALETTE[1], flexShrink: 0 }} />
                          <span style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{enemy.username}</span>
                          <WinBadgeInline wins={enemyWins} />
                          <span style={{ color: "#8b949e", fontSize: 11 }}>({enemy.hp}HP | {enemy.facing})</span>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          {renderHitMissBadge(enemy.sessionId)}
                          <button disabled={!isMyTurn || Boolean(selfPlayer?.hasAttacked) || !inWeaponRange} onClick={() => handleAttack(enemy)} style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid #da3633", backgroundColor: "#49191b", color: "#ff7b72", fontWeight: 700, fontSize: 11, cursor: "pointer" }}>
                            Attack
                          </button>
                          <button disabled={!isMyTurn || Boolean(selfPlayer?.hasMoved) || !inRamRange} onClick={() => room.send("ram", { targetSessionId: enemy.sessionId })} style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid #d29922", backgroundColor: "#3b2e13", color: "#f2cc60", fontWeight: 700, fontSize: 11, cursor: "pointer" }}>
                            Ram
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 6 }}>
                <span style={{ textAlign: "center", padding: "4px 6px", borderRadius: 999, fontSize: 11, fontWeight: 700, backgroundColor: moveAvailable ? "#132c4e" : "#161b22", border: `1px solid ${moveAvailable ? "#388bfd" : "#30363d"}`, color: moveAvailable ? "#79c0ff" : "#6e7681" }}>
                  {moveAvailable ? `✓ Move (${selfPlayer?.moveRange ?? 3} tiles)` : "Move Used"}
                </span>
                <span style={{ textAlign: "center", padding: "4px 6px", borderRadius: 999, fontSize: 11, fontWeight: 700, backgroundColor: attackAvailable ? "#49191b" : "#161b22", border: `1px solid ${attackAvailable ? "#da3633" : "#30363d"}`, color: attackAvailable ? "#ff7b72" : "#6e7681" }}>
                  {attackAvailable ? `✓ Attack (Rng ${maxWeaponRange})` : "Attack Used"}
                </span>
              </div>

              <div style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 5 }}>
                  <button disabled={!isMyTurn || atMaxSpeed} onClick={() => room.send("set_speed", { mode: "accel" })} style={{ padding: "6px 2px", borderRadius: 6, border: "1px solid #30363d", backgroundColor: "#21262d", color: "#e6edf3", fontSize: 11, cursor: "pointer" }}>Accel</button>
                  <button disabled={!isMyTurn} onClick={() => room.send("set_speed", { mode: "brake" })} style={{ padding: "6px 2px", borderRadius: 6, border: "1px solid #30363d", backgroundColor: "#21262d", color: "#e6edf3", fontSize: 11, cursor: "pointer" }}>Brake</button>
                  <button disabled={!isMyTurn || Boolean(selfPlayer?.hasDropped) || dropAmmo <= 0} onClick={() => room.send("drop_weapon", { kind: "oil" })} style={{ padding: "6px 2px", borderRadius: 6, border: "1px solid #30363d", backgroundColor: "#21262d", color: "#e6edf3", fontSize: 11, cursor: "pointer" }}>Oil ({dropAmmo})</button>
                  <button disabled={!isMyTurn || Boolean(selfPlayer?.hasDropped) || dropAmmo <= 0} onClick={() => room.send("drop_weapon", { kind: "spikes" })} style={{ padding: "6px 2px", borderRadius: 6, border: "1px solid #30363d", backgroundColor: "#21262d", color: "#e6edf3", fontSize: 11, cursor: "pointer" }}>Spikes ({dropAmmo})</button>
                </div>
                {showPostGameButtons ? (
                  <div className="post-game-actions">
                    <button onClick={handleNewGame} style={{ width: "100%", padding: "8px 12px", borderRadius: 7, border: "none", backgroundColor: "#f0a52a", color: "#11161d", fontWeight: 800, fontSize: 14, cursor: "pointer" }}>New Game</button>
                    <button onClick={handleLeaveGame} style={{ width: "100%", padding: "8px 12px", borderRadius: 7, border: "1px solid #da3633", backgroundColor: "#2d1215", color: "#ff7b72", fontWeight: 800, fontSize: 14, cursor: "pointer" }}>Leave</button>
                  </div>
                ) : (
                  <button disabled={!isMyTurn} onClick={() => room.send("end_turn")} style={{ width: "100%", padding: "8px 12px", borderRadius: 7, border: noActionsLeft ? "2px solid #ffffff" : "none", backgroundColor: "#f0a52a", color: "#11161d", fontWeight: 800, fontSize: 14, cursor: "pointer" }}>
                    End Turn →
                  </button>
                )}
              </div>

              <div style={{ ...cardStyle, fontSize: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong>Battle Log ({battleLog.length})</strong>
                  {battleLog.length > 1 && (
                    <button onClick={() => setLogExpanded((p) => !p)} style={{ fontSize: 11, padding: "2px 8px", borderRadius: 5, border: "1px solid #30363d", backgroundColor: "#21262d", color: "#c9d1d9", cursor: "pointer" }}>
                      {logExpanded ? "Hide ▲" : "History ▼"}
                    </button>
                  )}
                </div>
                {battleLog.length === 0 ? (
                  <div style={{ marginTop: 4, color: "#8b949e", fontSize: 11 }}>No combat events yet.</div>
                ) : logExpanded ? (
                  <div className="battle-log-list" style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 4, fontSize: 11 }}>
                    {battleLog.map((entry, idx) => (
                      <div key={idx} style={{ color: idx === 0 ? "#f0f6fc" : "#8b949e", borderBottom: "1px solid #21262d", paddingBottom: 3, overflowWrap: "anywhere" }}>
                        {entry}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div title={battleLog[0]} style={{ marginTop: 4, color: "#c9d1d9", fontSize: 11, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {battleLog[0]}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {statusMsg && (
        <div style={{ padding: "6px 10px", borderRadius: 6, backgroundColor: "#2d1215", border: "1px solid #da3633", color: "#ff7b72", fontSize: 12, fontWeight: 600, overflowWrap: "anywhere" }}>
          {statusMsg}
        </div>
      )}
    </div>
  );
}

export default App;