export type MatchPhase = "waiting" | "playing" | "finished";

export interface SpectatorPlayerView {
  sessionId: string;
  username: string;
  wins: number;
  loadoutCode: string;
  weaponCode: string;
  maxWeaponRange: number;
  lastTerrain: string;
  facing: string;
  crashStatus: string;
  score: number;
  x: number;
  y: number;
  speed: number;
  maxSpeed: number;
  handlingClass: number;
  handlingStatus: number;
  hp: number;
  maxHp: number;
  moveRange: number;
  tireHp: number;
  maxTireHp: number;
  tiresBlown: number;
  dropAmmo: number;
  frontArmor: number;
  backArmor: number;
  rightArmor: number;
  leftArmor: number;
  topArmor: number;
  underArmor: number;
  maxFrontArmor: number;
  maxBackArmor: number;
  maxRightArmor: number;
  maxLeftArmor: number;
  maxTopArmor: number;
  maxUnderArmor: number;
  hasMoved: boolean;
  hasAttacked: boolean;
  hasDropped: boolean;
  eliminated: boolean;
  isActive: boolean;
  isSelf: boolean;
}

export interface MatchSummary {
  roomId: string;
  phase: "waiting" | "playing";
  isLocked: boolean;
  scenario: string;
  turnNumber: number;
  playerCount: number;
  maxClients: number;
  players: Array<{ username: string; wins: number; eliminated: boolean }>;
}

export interface MatchSnapshot {
  roomId: string;
  phase: MatchPhase;
  isLocked?: boolean;
  scenario: string;
  gridWidth: number;
  gridHeight: number;
  turnNumber: number;
  turnDeadlineMs: number;
  activeSessionId: string;
  winnerSessionId: string;
  winnerUsername: string;
  maxClients: number;
  obstacles: Array<{ x: number; y: number }>;
  hazards: Array<{ x: number; y: number; kind: string }>;
  players: SpectatorPlayerView[];
  battleLog: string[];
}

export type RegistryEvent =
  | { type: "list_updated" }
  | { type: "snapshot"; roomId: string; snapshot: MatchSnapshot }
  | { type: "removed"; roomId: string };

type RegistryListener = (event: RegistryEvent) => void;

const MAX_LOG_ENTRIES = 50;

const snapshots = new Map<string, MatchSnapshot>();
const logBuffers = new Map<string, string[]>();
const lastSummarySignatures = new Map<string, string>();
const listeners = new Set<RegistryListener>();

function emit(event: RegistryEvent) {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch (err) {
      console.error("matchRegistry listener error:", err);
    }
  }
}

function buildSummarySignature(snapshot: MatchSnapshot): string {
  const playerSig = snapshot.players
    .map((p) => `${p.username}:${p.wins}:${p.eliminated ? 1 : 0}`)
    .join(",");
  return `${snapshot.phase}|${snapshot.isLocked ? 1 : 0}|${snapshot.scenario}|${snapshot.turnNumber}|${snapshot.players.length}|${playerSig}`;
}

export function subscribeMatchRegistry(listener: RegistryListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function appendMatchLog(roomId: string, message: string) {
  const prev = logBuffers.get(roomId) || [];
  logBuffers.set(roomId, [message, ...prev].slice(0, MAX_LOG_ENTRIES));
}

export function getMatchLogs(roomId: string): string[] {
  return logBuffers.get(roomId) || [];
}

export function updateMatchSnapshot(snapshotWithoutLog: Omit<MatchSnapshot, "battleLog">) {
  const fullSnapshot: MatchSnapshot = {
    ...snapshotWithoutLog,
    isLocked: Boolean(snapshotWithoutLog.isLocked),
    battleLog: [...getMatchLogs(snapshotWithoutLog.roomId)],
  };

  snapshots.set(fullSnapshot.roomId, fullSnapshot);

  const nextSig = buildSummarySignature(fullSnapshot);
  const prevSig = lastSummarySignatures.get(fullSnapshot.roomId);
  if (nextSig !== prevSig) {
    lastSummarySignatures.set(fullSnapshot.roomId, nextSig);
    emit({ type: "list_updated" });
  }

  emit({ type: "snapshot", roomId: fullSnapshot.roomId, snapshot: fullSnapshot });
}

export function removeMatch(roomId: string) {
  const existed = snapshots.delete(roomId);
  logBuffers.delete(roomId);
  lastSummarySignatures.delete(roomId);
  if (existed) {
    emit({ type: "removed", roomId });
    emit({ type: "list_updated" });
  }
}

export function getActiveMatchSummaries(): MatchSummary[] {
  const list: MatchSummary[] = [];
  for (const snap of snapshots.values()) {
    if (snap.players.length === 0) continue;
    if (snap.phase !== "waiting" && snap.phase !== "playing") continue;
    list.push({
      roomId: snap.roomId,
      phase: snap.phase,
      isLocked: Boolean(snap.isLocked),
      scenario: snap.scenario,
      turnNumber: snap.turnNumber,
      playerCount: snap.players.length,
      maxClients: snap.maxClients,
      players: snap.players.map((p) => ({
        username: p.username,
        wins: p.wins ?? 0,
        eliminated: p.eliminated,
      })),
    });
  }

  list.sort((a, b) => {
    if (a.phase !== b.phase) {
      return a.phase === "playing" ? -1 : 1;
    }
    return b.turnNumber - a.turnNumber;
  });

  return list;
}

export function getMatchSnapshot(roomId: string): MatchSnapshot | null {
  return snapshots.get(roomId) || null;
}