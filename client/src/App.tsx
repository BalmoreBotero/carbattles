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
import { SpectatorView } from "./components/SpectatorView";

const SERVER_URL =
  (import.meta.env.VITE_GAME_SERVER_URL as string) || "http://localhost:2567";
const API_BASE_URL = SERVER_URL.replace(/^ws:/i, "http:")
  .replace(/^wss:/i, "https:")
  .replace(/\/+$/, "");

const MAX_DRIVER_NAME_LENGTH = 16;

const WEAPON_SHORT_NAMES: Record<string, string> = {
  mg: "MG",
  autocannon: "AC",
  rocket: "Rocket",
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

function getIsSpectateFromUrl(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("view") === "spectate";
}

// Allows any characters; trims outer whitespace and rejects empty/spaces-only names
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

  sessionRef.current = session;

  function openSpectatorView() {
    window.history.pushState({}, "", `${window.location.pathname}?view=spectate`);
    setIsSpectating(true);
  }

  function closeSpectatorView() {
    window.history.pushState({}, "", window.location.pathname);
    setIsSpectating(false);
  }

  function clearPendingAttackTimer() {
    if (attackTimerRef.current !== null) {
      window.clearTimeout(attackTimerRef.current);
      attackTimerRef.current = null;
    }
  }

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
      if (veh) setGarageVehicle(veh);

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
          // ignore storage errors in restricted webviews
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
    setRoom(null);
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
        // ignore errors when leaving an already-closed room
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

  // Load saved Driver Name, 24h cooldown state, 1000 starting credits, and 1 free starter vehicle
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

  // Local browser-only clock update for the 24h Driver Name cooldown display (zero server polling)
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

  // Verify uniqueness + 24h cooldown and save Driver Name persistently via PATCH /api/profile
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
        // ignore storage errors in restricted webviews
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
          // ignore storage errors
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
      prevTireHp: enemy.tireHp,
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

  async function joinBattle() {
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

    // Verify uniqueness & persist if not yet saved or if edited before joining
    let verifiedDriverName = savedDriverName;
    if (!savedDriverName || cleanedInput !== savedDriverName) {
      const saved = await persistDriverName(cleanedInput, false);
      if (!saved) return;
      verifiedDriverName = saved;
    } else if (isEditingName) {
      setIsEditingName(false);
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
      setStatusMsg(`Connecting to ${SERVER_URL}...`);
      const colyseusClient = new Client(SERVER_URL);
      const joinedRoom = await colyseusClient.joinOrCreate("battle_room", {
        accessToken: session.access_token,
        driverName: verifiedDriverName,
        scenario,
      });

      setRoom(joinedRoom);
      setStatusMsg(`Joined room (${joinedRoom.roomId}). Waiting for at least 2 human players...`);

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
          pList.push({
            sessionId: sid,
            username: p.username,
            loadoutCode: p.loadoutCode || "interceptor",
            weaponCode: p.weaponCode || "mg",
            maxWeaponRange: p.maxWeaponRange ?? 3,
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
            const tireLoss = Math.max(0, pending.prevTireHp - targetInList.tireHp);

            if (hpLoss > 0 || armorLoss > 0 || tireLoss > 0 || targetInList.eliminated) {
              pending.sawDamage = true;
              const stateDmg = hpLoss > 0 ? hpLoss : armorLoss > 0 ? armorLoss : tireLoss;
              if (stateDmg > 0) {
                pending.damageAmount = stateDmg;
              }
            }
          }

          if (selfInList?.hasAttacked) {
            pending.hasStateUpdate = true;
          }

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
              if (current.sawDamage || current.logVerdict === "hit") {
                setAttackResult({
                  targetSessionId: current.targetSessionId,
                  outcome: "hit",
                  damage: current.logDamage ?? current.damageAmount,
                });
              } else {
                setAttackResult({
                  targetSessionId: current.targetSessionId,
                  outcome: "miss",
                  damage: null,
                });
              }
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
          if (parsed.damage !== null) {
            pending.logDamage = parsed.damage;
          }
          if (parsed.verdict !== null) {
            pending.logVerdict = parsed.verdict;
          }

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
      if (/already taken/i.test(errText)) {
        setNameFeedback({
          kind: "error",
          text: "That Driver Name is already taken. Please choose another.",
        });
        setStatusMsg("");
      } else if (/every 24 hours/i.test(errText)) {
        setNameFeedback({
          kind: "error",
          text: errText,
        });
        setStatusMsg("");
        void refreshGarageData(false);
      } else {
        setStatusMsg(`Connection failed: ${errText}`);
      }
    }
  }

  // PUBLIC SPECTATOR VIEW (NO SIGN-IN REQUIRED)
  if (isSpectating) {
    return (
      <SpectatorView
        backLabel={session ? "Back to Garage" : "Back to Sign In"}
        onBack={closeSpectatorView}
      />
    );
  }

  // SIGN-IN SCREEN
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
              Turn-Based PvP Arena — Sign in to enter the garage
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

          <nav
            aria-label="Site links"
            style={{
              marginTop: 12,
              display: "flex",
              justifyContent: "center",
              gap: 14,
              fontSize: 12,
              color: "#8b949e",
            }}
          >
            <a href="/about/" style={{ color: "#8b949e", textDecoration: "none" }}>
              About
            </a>
            <a href="/privacy/" style={{ color: "#8b949e", textDecoration: "none" }}>
              Privacy
            </a>
            <a href="/support/" style={{ color: "#8b949e", textDecoration: "none" }}>
              Support
            </a>
          </nav>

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
  const atMaxSpeed = Boolean(selfPlayer && selfPlayer.speed >= selfPlayer.maxSpeed);
  const dropAmmo = selfPlayer?.dropAmmo ?? 0;
  const showPostGameButtons = phase === "finished" || disconnected;

  const previewMods: Array<{ label: string; value: number }> = [];
  if (selfPlayer && primaryEnemy) {
    const dist = Math.abs(primaryEnemy.x - selfPlayer.x) + Math.abs(primaryEnemy.y - selfPlayer.y);
    if (dist <= 1) previewMods.push({ label: "dist", value: 1 });
    else if (dist >= 4) previewMods.push({ label: "dist", value: -1 });
  }
  if (selfPlayer) {
    let dmgMod = 0;
    if (selfPlayer.tiresBlown > 0) dmgMod -= selfPlayer.tiresBlown;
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
    ? getConditionColor(selfPlayer.tireHp, selfPlayer.maxTireHp)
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
      {/* COMPACT SINGLE-ROW HEADER */}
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
        </div>
      </header>

      {!room ? (
        /* CENTERED GARAGE / MATCH SETUP CARD */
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
                Save your unique Driver Name and enter battle.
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

          {/* UNIQUE PERSISTENT DRIVER NAME FIELD (LOCKED WITH 24H COOLDOWN AFTER SAVE) */}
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
                ) : hasSavedDriverName ? (
                  <span
                    style={{
                      padding: "1px 6px",
                      borderRadius: 999,
                      fontSize: 10,
                      fontWeight: 700,
                      backgroundColor: "#132c4e",
                      border: "1px solid #388bfd",
                      color: "#79c0ff",
                    }}
                  >
                    Editing
                  </span>
                ) : !driverNameIsEmpty ? (
                  <span
                    style={{
                      padding: "1px 6px",
                      borderRadius: 999,
                      fontSize: 10,
                      fontWeight: 700,
                      backgroundColor: "#3b2e13",
                      border: "1px solid #d29922",
                      color: "#f2cc60",
                    }}
                  >
                    Unsaved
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
                  title={savedDriverName}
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
                </span>
                <button
                  type="button"
                  disabled={isNameOnCooldown}
                  title={
                    isNameOnCooldown
                      ? `Driver Name can be changed once every 24 hours (${cooldownLabel} left)`
                      : "Edit Driver Name"
                  }
                  onClick={handleStartEditDriverName}
                  style={{
                    padding: "6px 10px",
                    borderRadius: 6,
                    border: "1px solid #30363d",
                    backgroundColor: "#21262d",
                    color: isNameOnCooldown ? "#8b949e" : "#e6edf3",
                    fontSize: 11,
                    fontWeight: 600,
                    whiteSpace: "nowrap",
                    flexShrink: 0,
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
                  aria-required="true"
                  aria-invalid={driverNameOnlySpaces || nameFeedback?.kind === "error"}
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
                      if (isUnchangedFromSaved) {
                        handleCancelEditDriverName();
                      } else {
                        void handleSaveDriverNameClick();
                      }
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
                    whiteSpace: "nowrap",
                    cursor:
                      driverNameIsEmpty || isUnchangedFromSaved || isSavingName
                        ? "not-allowed"
                        : "pointer",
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
                      whiteSpace: "nowrap",
                      cursor: isSavingName ? "not-allowed" : "pointer",
                    }}
                  >
                    Cancel
                  </button>
                )}
              </div>
            )}

            {nameFeedback ? (
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  color: nameFeedback.kind === "error" ? "#ff7b72" : "#7ee787",
                }}
              >
                {nameFeedback.text}
              </span>
            ) : isNameLocked && isNameOnCooldown ? (
              <span style={{ fontSize: 11, color: "#8b949e" }}>
                24h rename cooldown active — next Driver Name edit available in {cooldownLabel}.
              </span>
            ) : isNameLocked ? (
              <span style={{ fontSize: 11, color: "#8b949e" }}>
                Reserved on your account across matches and disconnects. Click Edit to rename (24h cooldown per change).
              </span>
            ) : driverNameOnlySpaces ? (
              <span style={{ fontSize: 11, color: "#ff7b72", fontWeight: 600 }}>
                Driver Name cannot be only spaces.
              </span>
            ) : driverNameIsEmpty ? (
              <span style={{ fontSize: 11, color: "#f2cc60" }}>
                Required. Must be unique across all drivers (1–{MAX_DRIVER_NAME_LENGTH} characters).
              </span>
            ) : (
              <span style={{ fontSize: 11, color: "#8b949e" }}>
                {isUnchangedFromSaved
                  ? "Type a new Driver Name or click Cancel to keep your current name."
                  : "Click Save to verify availability and reserve this Driver Name (locks changes for 24h)."}
              </span>
            )}
          </div>

          {/* OWNED FREE STARTER VEHICLE CARD */}
          <div
            style={{
              backgroundColor: "#0d1117",
              border: "1px solid #30363d",
              borderRadius: 8,
              padding: "10px 12px",
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                <span
                  style={{
                    width: 11,
                    height: 11,
                    borderRadius: 3,
                    backgroundColor: garageVehicle?.primaryColor || "#3fb950",
                    border: "1px solid #8b949e",
                    flexShrink: 0,
                  }}
                />
                <strong style={{ fontSize: 13 }}>
                  {garageVehicle?.name || (garageLoading ? "Loading vehicle..." : "Rust Interceptor")}
                </strong>
              </div>
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  padding: "2px 6px",
                  borderRadius: 999,
                  backgroundColor: "#161b22",
                  border: "1px solid #30363d",
                  color: "#8b949e",
                }}
              >
                Active Vehicle
              </span>
            </div>

            <div style={{ fontSize: 12, color: "#c9d1d9" }}>
              <span style={{ color: "#7ee787", fontWeight: 700 }}>
                {garageVehicle?.maxHp ?? 100} HP
              </span>
              <span style={{ color: "#30363d", margin: "0 6px" }}>|</span>
              <span>Move {garageVehicle?.moveRange ?? 3}</span>
              <span style={{ color: "#30363d", margin: "0 6px" }}>|</span>
              <span>HC {garageVehicle?.handlingClass ?? 3}</span>
              <span style={{ color: "#30363d", margin: "0 6px" }}>|</span>
              <span>Tires {garageVehicle?.tireHp ?? 20}</span>
            </div>

            <div style={{ fontSize: 11, color: "#c9d1d9" }}>
              <span style={{ color: "#8b949e" }}>Top Mount 1:</span>{" "}
              <strong>{garageVehicle?.weaponLabel || "Machine Gun (7+ on 2d, 1d)"}</strong>
              {garageVehicle?.weaponSlot2Label && (
                <>
                  {" "}
                  • <span style={{ color: "#8b949e" }}>Mount 2:</span>{" "}
                  <strong>{garageVehicle.weaponSlot2Label}</strong>
                </>
              )}
            </div>

            <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ fontSize: 11, color: "#8b949e", marginRight: 2 }}>Armor:</span>
              <ArmorPill
                label="F"
                value={garageVehicle?.frontArmor ?? 15}
                maxValue={garageVehicle?.frontArmor ?? 15}
              />
              <ArmorPill
                label="B"
                value={garageVehicle?.backArmor ?? 5}
                maxValue={garageVehicle?.backArmor ?? 5}
              />
              <ArmorPill
                label="R"
                value={garageVehicle?.rightArmor ?? 10}
                maxValue={garageVehicle?.rightArmor ?? 10}
              />
              <ArmorPill
                label="L"
                value={garageVehicle?.leftArmor ?? 10}
                maxValue={garageVehicle?.leftArmor ?? 10}
              />
              <ArmorPill
                label="T"
                value={garageVehicle?.topArmor ?? 5}
                maxValue={garageVehicle?.topArmor ?? 5}
              />
              <ArmorPill
                label="U"
                value={garageVehicle?.underArmor ?? 5}
                maxValue={garageVehicle?.underArmor ?? 5}
              />
            </div>
          </div>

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
            onClick={joinBattle}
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
            Join 2–4 Player Battle Room
          </button>

          <nav
            aria-label="Site links"
            style={{
              marginTop: 6,
              display: "flex",
              justifyContent: "center",
              gap: 14,
              fontSize: 12,
              color: "#8b949e",
            }}
          >
            <a href="/about/" style={{ color: "#8b949e", textDecoration: "none" }}>
              About
            </a>
            <a href="/privacy/" style={{ color: "#8b949e", textDecoration: "none" }}>
              Privacy
            </a>
            <a href="/support/" style={{ color: "#8b949e", textDecoration: "none" }}>
              Support
            </a>
          </nav>
        </div>
      ) : (
        /* ACTIVE MATCH HUD */
        <>
          {/* 1. SINGLE-LINE TOP STATUS PILL BAR */}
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
            <span style={pillStyle}>
              {activeScenario === "capture" ? "Zone" : "FFA"}
            </span>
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

          {/* MATCH OVER BANNER */}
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

          {/* RESPONSIVE GRID: 1-column on mobile/portrait tablet, 2-column (Board | Sidebar) at 840px+ */}
          <div className="battle-layout">
            {/* 2. COMPACT SPLIT PLAYER STATS CARD */}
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
                        display: "inline-block",
                        flexShrink: 0,
                      }}
                    />
                    <strong
                      title={selfPlayer.username}
                      style={{
                        fontSize: 13,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                        minWidth: 0,
                      }}
                    >
                      {selfPlayer.username}
                    </strong>
                    <strong style={{ fontSize: 12, color: "#c9d1d9", flexShrink: 0 }}>
                      [{selfPlayer.facing}]
                    </strong>
                    <strong style={{ color: "#7ee787", fontSize: 12, flexShrink: 0 }}>
                      {selfPlayer.hp} HP
                    </strong>
                  </div>
                  <div style={{ color: "#c9d1d9" }}>
                    <span style={{ color: "#8b949e" }}>Spd:</span> {selfPlayer.speed}/{selfPlayer.maxSpeed}
                    <span style={{ color: "#30363d", margin: "0 5px" }}>|</span>
                    <span style={{ color: "#8b949e" }}>HS:</span> {selfPlayer.handlingStatus}/{selfPlayer.handlingClass}
                  </div>
                  <div style={{ color: "#c9d1d9" }}>
                    <span style={{ color: "#8b949e" }}>Tires:</span>{" "}
                    <strong style={{ color: tireColor.text }}>
                      {selfPlayer.tireHp}/{selfPlayer.maxTireHp}
                    </strong>
                    <span style={{ color: "#30363d", margin: "0 5px" }}>|</span>
                    <span style={{ color: "#8b949e" }}>Pts:</span> {selfPlayer.score}
                    {selfPlayer.crashStatus !== "none" && (
                      <span style={{ color: "#ff7b72", fontWeight: 700, marginLeft: 5 }}>
                        ({selfPlayer.crashStatus.toUpperCase()})
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 11, color: "#8b949e" }}>
                    Mod:{" "}
                    <strong
                      style={{
                        color:
                          totalModValue < 0
                            ? "#ff7b72"
                            : totalModValue > 0
                              ? "#7ee787"
                              : "#c9d1d9",
                      }}
                    >
                      {previewMods.length > 0 ? formatSigned(totalModValue) : "0"}
                    </strong>
                    {previewMods.length > 0 && (
                      <span> ({previewMods.map((m) => m.label).join(", ")})</span>
                    )}
                  </div>
                </div>

                <div
                  style={{
                    display: "flex",
                    justifyContent: "center",
                    borderLeft: "1px solid #21262d",
                    paddingLeft: 8,
                    minWidth: 0,
                  }}
                >
                  <MiniCarSchematic player={selfPlayer} />
                </div>
              </div>
            )}

            {/* CENTERED VIEWPORT-SCALED PIXIJS ARENA */}
            <div className="battle-board-area">
              <BattleCanvas
                gridWidth={10}
                gridHeight={10}
                obstacles={obstacles}
                hazards={hazards}
                players={players}
                canMove={moveAvailable}
                onTileClick={(x, y) => {
                  if (!disconnected) room.send("move", { x, y });
                }}
              />
            </div>

            {/* TARGETS, BADGES, CONTROLS & LOG */}
            <div className="battle-controls-area">
              {/* 3. CONDENSED 4-PLAYER ENEMY TARGETS CARD */}
              <div style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: 0.5, color: "#8b949e" }}>
                  🎯 ENEMY TARGETS
                </div>

                {allOpponents.length === 0 ? (
                  <div style={{ fontSize: 12, color: "#8b949e" }}>
                    Waiting for opponents to join...
                  </div>
                ) : (
                  allOpponents.map((enemy) => {
                    const dist = selfPlayer
                      ? Math.abs(enemy.x - selfPlayer.x) + Math.abs(enemy.y - selfPlayer.y)
                      : 99;
                    const inWeaponRange = dist <= maxWeaponRange;
                    const inRamRange = dist <= 2;

                    if (enemy.eliminated) {
                      return (
                        <div
                          key={enemy.sessionId}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 6,
                            paddingTop: 3,
                            borderTop: "1px solid #21262d",
                            color: "#6e7681",
                            fontSize: 12,
                            minWidth: 0,
                          }}
                        >
                          <span
                            style={{
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {enemy.username} (Eliminated)
                          </span>
                          {renderHitMissBadge(enemy.sessionId)}
                        </div>
                      );
                    }

                    return (
                      <div
                        key={enemy.sessionId}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 6,
                          paddingTop: 4,
                          borderTop: "1px solid #21262d",
                          minWidth: 0,
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 5,
                            minWidth: 0,
                            fontSize: 12,
                          }}
                        >
                          <span
                            style={{
                              width: 9,
                              height: 9,
                              borderRadius: 2,
                              backgroundColor: enemy.color || VEHICLE_PALETTE[1],
                              flexShrink: 0,
                            }}
                          />
                          <span
                            title={enemy.username}
                            style={{
                              fontWeight: 600,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {enemy.username}
                          </span>
                          <span style={{ color: "#8b949e", whiteSpace: "nowrap", fontSize: 11, flexShrink: 0 }}>
                            ({enemy.hp}HP | {enemy.facing})
                          </span>
                        </div>

                        <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                          {renderHitMissBadge(enemy.sessionId)}
                          <button
                            disabled={!isMyTurn || Boolean(selfPlayer?.hasAttacked) || !inWeaponRange}
                            onClick={() => handleAttack(enemy)}
                            style={{
                              padding: "4px 8px",
                              minHeight: 28,
                              borderRadius: 6,
                              border: "1px solid #da3633",
                              backgroundColor: "#49191b",
                              color: "#ff7b72",
                              fontWeight: 700,
                              fontSize: 11,
                              cursor: "pointer",
                            }}
                          >
                            Attack
                          </button>
                          <button
                            disabled={!isMyTurn || Boolean(selfPlayer?.hasMoved) || !inRamRange}
                            onClick={() => room.send("ram", { targetSessionId: enemy.sessionId })}
                            style={{
                              padding: "4px 8px",
                              minHeight: 28,
                              borderRadius: 6,
                              border: "1px solid #d29922",
                              backgroundColor: "#3b2e13",
                              color: "#f2cc60",
                              fontWeight: 700,
                              fontSize: 11,
                              cursor: "pointer",
                            }}
                          >
                            Ram
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* 4. STREAMLINED SIDE-BY-SIDE TURN STATUS BADGES */}
              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 6, minWidth: 0 }}>
                <span
                  style={{
                    textAlign: "center",
                    padding: "4px 6px",
                    borderRadius: 999,
                    fontSize: 11,
                    fontWeight: 700,
                    backgroundColor: moveAvailable ? "#132c4e" : "#161b22",
                    border: `1px solid ${moveAvailable ? "#388bfd" : "#30363d"}`,
                    color: moveAvailable ? "#79c0ff" : "#6e7681",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {moveAvailable ? `✓ Move (${selfPlayer?.moveRange ?? 3} tiles)` : "Move Used"}
                </span>
                <span
                  style={{
                    textAlign: "center",
                    padding: "4px 6px",
                    borderRadius: 999,
                    fontSize: 11,
                    fontWeight: 700,
                    backgroundColor: attackAvailable
                      ? "#49191b"
                      : attackResult?.outcome === "hit"
                        ? "#173b26"
                        : attackResult?.outcome === "miss"
                          ? "#3b2e13"
                          : "#161b22",
                    border: `1px solid ${
                      attackAvailable
                        ? "#da3633"
                        : attackResult?.outcome === "hit"
                          ? "#3fb950"
                          : attackResult?.outcome === "miss"
                            ? "#f0a52a"
                            : "#30363d"
                    }`,
                    color: attackAvailable
                      ? "#ff7b72"
                      : attackResult?.outcome === "hit"
                        ? "#7ee787"
                        : attackResult?.outcome === "miss"
                          ? "#f2cc60"
                          : "#6e7681",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {attackAvailable
                    ? `✓ Attack (Rng ${maxWeaponRange})`
                    : attackResult?.outcome === "hit"
                      ? attackResult.damage && attackResult.damage > 0
                        ? `✓ HIT (-${attackResult.damage}) • Attack Used`
                        : "✓ HIT • Attack Used"
                      : attackResult?.outcome === "miss"
                        ? "✗ MISS • Attack Used"
                        : !hasEnemyInRange && isMyTurn && !selfPlayer?.hasAttacked
                          ? `Out of Range (${maxWeaponRange})`
                          : "Attack Used"}
                </span>
              </div>

              {/* 5. COMPACT ACTION CONTROLS CARD */}
              <div style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 5 }}>
                  <button
                    disabled={!isMyTurn || atMaxSpeed}
                    onClick={() => room.send("set_speed", { mode: "accel" })}
                    style={{
                      padding: "6px 2px",
                      minHeight: 32,
                      borderRadius: 6,
                      border: "1px solid #30363d",
                      backgroundColor: "#21262d",
                      color: "#e6edf3",
                      fontWeight: 600,
                      fontSize: 11,
                      cursor: "pointer",
                    }}
                  >
                    Accel
                  </button>
                  <button
                    disabled={!isMyTurn}
                    onClick={() => room.send("set_speed", { mode: "brake" })}
                    style={{
                      padding: "6px 2px",
                      minHeight: 32,
                      borderRadius: 6,
                      border: "1px solid #30363d",
                      backgroundColor: "#21262d",
                      color: "#e6edf3",
                      fontWeight: 600,
                      fontSize: 11,
                      cursor: "pointer",
                    }}
                  >
                    Brake
                  </button>
                  <button
                    disabled={!isMyTurn || Boolean(selfPlayer?.hasDropped) || dropAmmo <= 0}
                    onClick={() => room.send("drop_weapon", { kind: "oil" })}
                    style={{
                      padding: "6px 2px",
                      minHeight: 32,
                      borderRadius: 6,
                      border: "1px solid #30363d",
                      backgroundColor: "#21262d",
                      color: "#e6edf3",
                      fontWeight: 600,
                      fontSize: 11,
                      cursor: "pointer",
                    }}
                  >
                    Oil ({dropAmmo})
                  </button>
                  <button
                    disabled={!isMyTurn || Boolean(selfPlayer?.hasDropped) || dropAmmo <= 0}
                    onClick={() => room.send("drop_weapon", { kind: "spikes" })}
                    style={{
                      padding: "6px 2px",
                      minHeight: 32,
                      borderRadius: 6,
                      border: "1px solid #30363d",
                      backgroundColor: "#21262d",
                      color: "#e6edf3",
                      fontWeight: 600,
                      fontSize: 11,
                      cursor: "pointer",
                    }}
                  >
                    Spikes ({dropAmmo})
                  </button>
                </div>

                {showPostGameButtons ? (
                  <div className="post-game-actions">
                    <button
                      onClick={handleNewGame}
                      style={{
                        width: "100%",
                        padding: "8px 12px",
                        minHeight: 36,
                        borderRadius: 7,
                        border: "none",
                        backgroundColor: "#f0a52a",
                        color: "#11161d",
                        fontWeight: 800,
                        fontSize: 14,
                        cursor: "pointer",
                      }}
                    >
                      New Game
                    </button>
                    <button
                      onClick={handleLeaveGame}
                      style={{
                        width: "100%",
                        padding: "8px 12px",
                        minHeight: 36,
                        borderRadius: 7,
                        border: "1px solid #da3633",
                        backgroundColor: "#2d1215",
                        color: "#ff7b72",
                        fontWeight: 800,
                        fontSize: 14,
                        cursor: "pointer",
                      }}
                    >
                      Leave
                    </button>
                  </div>
                ) : (
                  <button
                    disabled={!isMyTurn}
                    onClick={() => room.send("end_turn")}
                    style={{
                      width: "100%",
                      padding: "8px 12px",
                      minHeight: 36,
                      borderRadius: 7,
                      border: noActionsLeft ? "2px solid #ffffff" : "none",
                      backgroundColor: "#f0a52a",
                      color: "#11161d",
                      fontWeight: 800,
                      fontSize: 14,
                      cursor: "pointer",
                    }}
                  >
                    End Turn →
                  </button>
                )}
              </div>

              {/* 6. 2-LINE COLLAPSIBLE BATTLE LOG CARD */}
              <div style={{ ...cardStyle, fontSize: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                  <strong>Battle Log ({battleLog.length})</strong>
                  {battleLog.length > 1 && (
                    <button
                      onClick={() => setLogExpanded((prev) => !prev)}
                      style={{
                        fontSize: 11,
                        padding: "2px 8px",
                        borderRadius: 5,
                        border: "1px solid #30363d",
                        backgroundColor: "#21262d",
                        color: "#c9d1d9",
                        cursor: "pointer",
                        flexShrink: 0,
                      }}
                    >
                      {logExpanded ? "Hide ▲" : "History ▼"}
                    </button>
                  )}
                </div>

                {battleLog.length === 0 ? (
                  <div
                    className="battle-log-preview"
                    style={{ marginTop: 4, color: "#8b949e", fontSize: 11 }}
                  >
                    No combat events yet.
                  </div>
                ) : logExpanded ? (
                  <div
                    className="battle-log-list"
                    style={{
                      marginTop: 6,
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                      fontSize: 11,
                    }}
                  >
                    {battleLog.map((entry, idx) => (
                      <div
                        key={idx}
                        style={{
                          color: idx === 0 ? "#f0f6fc" : "#8b949e",
                          borderBottom: "1px solid #21262d",
                          paddingBottom: 3,
                          overflowWrap: "anywhere",
                        }}
                      >
                        {entry}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div
                    title={battleLog[0]}
                    className="battle-log-preview"
                    style={{ marginTop: 4, color: "#c9d1d9", fontSize: 11 }}
                  >
                    {battleLog[0]}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {statusMsg && (
        <div
          style={{
            padding: "6px 10px",
            borderRadius: 6,
            backgroundColor: "#2d1215",
            border: "1px solid #da3633",
            color: "#ff7b72",
            fontSize: 12,
            fontWeight: 600,
            overflowWrap: "anywhere",
          }}
        >
          {statusMsg}
        </div>
      )}
    </div>
  );
}

export default App;