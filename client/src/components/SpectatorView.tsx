import { useEffect, useRef, useState } from "react";
import { Client, Room } from "@colyseus/sdk";
import {
  BattleCanvas,
  VEHICLE_PALETTE,
  type ArenaPlayerView,
  type ArenaObstacleView,
  type ArenaHazardView,
} from "./BattleCanvas";
import { getWinBadge } from "../lib/winBadge";

const SERVER_URL =
  (import.meta.env.VITE_GAME_SERVER_URL as string) || "http://localhost:2567";

const WEAPON_SHORT_NAMES: Record<string, string> = {
  mg: "MG",
  autocannon: "AC",
  rocket: "Rocket",
};

const DEFAULT_ROOF_COLORS: [string, string, string] = ["#3fb950", "#2ea043", "#1b3f36"];
const DEFAULT_HOOD_COLORS: [string, string, string] = ["#3fb950", "#58a6ff", "#11161d"];

function normalizeColorTriplet(
  raw: unknown,
  fallback: [string, string, string]
): [string, string, string] {
  if (!Array.isArray(raw) || raw.length !== 3) return fallback;
  const hexRegex = /^#[0-9a-fA-F]{6}$/;
  const out = raw.map((c, idx) =>
    typeof c === "string" && hexRegex.test(c) ? c : fallback[idx]
  );
  return [out[0], out[1], out[2]];
}

interface SpectatorPlayerSummary {
  username: string;
  wins?: number;
  eliminated: boolean;
}

interface MatchSummary {
  roomId: string;
  phase: "waiting" | "playing";
  scenario: string;
  turnNumber: number;
  playerCount: number;
  maxClients: number;
  players: SpectatorPlayerSummary[];
}

interface SpectatorArenaPlayer extends ArenaPlayerView {
  wins?: number;
}

interface MatchSnapshot {
  roomId: string;
  phase: "waiting" | "playing" | "finished";
  scenario: string;
  gridWidth: number;
  gridHeight: number;
  turnNumber: number;
  turnDeadlineMs: number;
  activeSessionId: string;
  winnerSessionId: string;
  winnerUsername: string;
  maxClients: number;
  obstacles: ArenaObstacleView[];
  hazards: ArenaHazardView[];
  players: SpectatorArenaPlayer[];
  battleLog: string[];
}

interface Props {
  backLabel: string;
  onBack: () => void;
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

const cardStyle: React.CSSProperties = {
  backgroundColor: "#161b22",
  border: "1px solid #30363d",
  borderRadius: 10,
  padding: "8px 10px",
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

export function SpectatorView({ backLabel, onBack }: Props) {
  const [connState, setConnState] = useState<"connecting" | "connected" | "disconnected">(
    "connecting"
  );
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<MatchSnapshot | null>(null);
  const [notice, setNotice] = useState<string>("");
  const [turnSecondsLeft, setTurnSecondsLeft] = useState<number>(0);

  const roomRef = useRef<Room<any> | null>(null);
  const selectedRoomIdRef = useRef<string | null>(null);
  const mountedRef = useRef<boolean>(true);
  const intentionalCloseRef = useRef<boolean>(false);
  const connectSeqRef = useRef<number>(0);

  selectedRoomIdRef.current = selectedRoomId;

  function disconnectRoom() {
    intentionalCloseRef.current = true;
    const active = roomRef.current;
    roomRef.current = null;
    if (active) {
      try {
        active.removeAllListeners();
        void active.leave();
      } catch {
        // ignore close race
      }
    }
  }

  async function connectSpectator() {
    const seq = ++connectSeqRef.current;
    disconnectRoom();
    intentionalCloseRef.current = false;
    setConnState("connecting");
    setNotice("");

    try {
      const client = new Client(SERVER_URL);
      const joined = await client.joinOrCreate("spectator_room");

      if (!mountedRef.current || seq !== connectSeqRef.current || document.hidden) {
        try {
          await joined.leave();
        } catch {
          // ignore cleanup error
        }
        return;
      }

      roomRef.current = joined;
      setConnState("connected");

      joined.onMessage("matches_list", (payload: { matches?: MatchSummary[] }) => {
        if (!mountedRef.current) return;
        const incoming = Array.isArray(payload?.matches) ? payload.matches : [];
        setMatches(incoming.filter((m) => m.phase === "waiting" || m.phase === "playing"));
      });

      joined.onMessage("match_snapshot", (payload: { snapshot?: MatchSnapshot }) => {
        if (!mountedRef.current || !payload?.snapshot) return;
        if (selectedRoomIdRef.current === payload.snapshot.roomId) {
          setNotice("");
          const rawSnap = payload.snapshot;
          const normalizedPlayers: SpectatorArenaPlayer[] = (rawSnap.players || []).map(
            (p: any, idx: number) => ({
              sessionId: p.sessionId,
              username: p.username,
              wins: p.wins ?? 0,
              loadoutCode: p.loadoutCode || "interceptor",
              weaponCode: p.weaponCode || "mg",
              weaponSlot2: p.weaponSlot2 || "",
              maxWeaponRange: p.maxWeaponRange ?? 3,
              roofColors: normalizeColorTriplet(p.roofColors, DEFAULT_ROOF_COLORS),
              hoodColors: normalizeColorTriplet(p.hoodColors, DEFAULT_HOOD_COLORS),
              bonusFrontArmor: p.bonusFrontArmor ?? 0,
              bonusBackArmor: p.bonusBackArmor ?? 0,
              bonusRightArmor: p.bonusRightArmor ?? 0,
              bonusLeftArmor: p.bonusLeftArmor ?? 0,
              lastTerrain: p.lastTerrain || "none",
              facing: (p.facing as "N" | "E" | "S" | "W") || "E",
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
              isActive: Boolean(p.isActive),
              isSelf: false,
              color: VEHICLE_PALETTE[idx % VEHICLE_PALETTE.length],
            })
          );
          setSnapshot({ ...rawSnap, players: normalizedPlayers });
        }
      });

      joined.onMessage("match_not_found", (payload: { message?: string }) => {
        if (!mountedRef.current) return;
        setSelectedRoomId(null);
        setSnapshot(null);
        setNotice(payload?.message || "That match is no longer Waiting or In Progress.");
      });

      joined.onMessage("match_removed", (payload: { roomId?: string; message?: string }) => {
        if (!mountedRef.current) return;
        if (selectedRoomIdRef.current === payload?.roomId) {
          setNotice(payload?.message || "This match has closed.");
        }
      });

      joined.onLeave(() => {
        if (intentionalCloseRef.current || !mountedRef.current) return;
        roomRef.current = null;
        setConnState("disconnected");
        setNotice("Disconnected from live spectator feed.");
      });

      if (selectedRoomIdRef.current) {
        joined.send("watch_match", { roomId: selectedRoomIdRef.current });
      }
    } catch (err: any) {
      if (!mountedRef.current || seq !== connectSeqRef.current) return;
      setConnState("disconnected");
      setNotice(`Could not connect to live feed: ${err?.message || String(err)}`);
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    void connectSpectator();

    const handleVisibilityChange = () => {
      if (document.hidden) {
        disconnectRoom();
        if (mountedRef.current) {
          setConnState("disconnected");
        }
      } else if (mountedRef.current) {
        void connectSpectator();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      mountedRef.current = false;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      disconnectRoom();
    };
  }, []);

  useEffect(() => {
    if (!snapshot || snapshot.phase !== "playing" || !snapshot.turnDeadlineMs) {
      setTurnSecondsLeft(0);
      return;
    }
    const updateCountdown = () => {
      const remaining = Math.max(
        0,
        Math.ceil((snapshot.turnDeadlineMs - Date.now()) / 1000)
      );
      setTurnSecondsLeft(remaining);
    };
    updateCountdown();
    const interval = window.setInterval(updateCountdown, 500);
    return () => window.clearInterval(interval);
  }, [snapshot?.phase, snapshot?.turnDeadlineMs]);

  function handleWatchMatch(roomId: string) {
    setNotice("");
    setSnapshot(null);
    setSelectedRoomId(roomId);
    if (roomRef.current) {
      roomRef.current.send("watch_match", { roomId });
    } else {
      void connectSpectator();
    }
  }

  function handleBackToList() {
    setNotice("");
    setSelectedRoomId(null);
    setSnapshot(null);
    if (roomRef.current) {
      roomRef.current.send("unwatch_match");
    } else {
      void connectSpectator();
    }
  }

  const activePlayerName =
    snapshot?.players.find((p) => p.sessionId === snapshot.activeSessionId)?.username ||
    "Waiting";

  const displayWinner =
    snapshot?.winnerUsername ||
    snapshot?.players.find((p) => p.sessionId === snapshot.winnerSessionId)?.username ||
    "Driver";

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
        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          <h1 style={{ margin: 0, fontSize: 15, lineHeight: 1.1, whiteSpace: "nowrap" }}>
            Car Battles
          </h1>
          <span
            style={{
              padding: "1px 6px",
              borderRadius: 999,
              fontSize: 9,
              fontWeight: 800,
              letterSpacing: 0.4,
              backgroundColor: connState === "connected" ? "#173b26" : "#2d1215",
              border: `1px solid ${connState === "connected" ? "#2ea043" : "#da3633"}`,
              color: connState === "connected" ? "#7ee787" : "#ff7b72",
              whiteSpace: "nowrap",
            }}
          >
            {connState === "connected"
              ? "LIVE"
              : connState === "connecting"
                ? "SYNC…"
                : "OFFLINE"}
          </span>
        </div>

        <div style={{ display: "flex", gap: 5, flexShrink: 0 }}>
          {selectedRoomId && (
            <button
              onClick={handleBackToList}
              style={{
                padding: "4px 8px",
                borderRadius: 6,
                border: "1px solid #30363d",
                backgroundColor: "#21262d",
                color: "#e6edf3",
                fontSize: 11,
                fontWeight: 600,
                whiteSpace: "nowrap",
                cursor: "pointer",
              }}
            >
              ← All Matches
            </button>
          )}
          <button
            onClick={() => {
              disconnectRoom();
              onBack();
            }}
            style={{
              padding: "4px 8px",
              borderRadius: 6,
              border: "1px solid #30363d",
              backgroundColor: "#161b22",
              color: "#e6edf3",
              fontSize: 11,
              fontWeight: 600,
              whiteSpace: "nowrap",
              cursor: "pointer",
            }}
          >
            {backLabel}
          </button>
        </div>
      </header>

      {connState === "disconnected" && (
        <div
          style={{
            ...cardStyle,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
            backgroundColor: "#2d1215",
            borderColor: "#da3633",
            color: "#ff7b72",
            fontSize: 12,
          }}
        >
          <span>{notice || "Disconnected from live server."}</span>
          <button
            onClick={() => void connectSpectator()}
            style={{
              padding: "4px 10px",
              borderRadius: 6,
              border: "1px solid #f0a52a",
              backgroundColor: "#3b2e13",
              color: "#f2cc60",
              fontWeight: 700,
              fontSize: 11,
              flexShrink: 0,
              cursor: "pointer",
            }}
          >
            Reconnect
          </button>
        </div>
      )}

      {notice && connState !== "disconnected" && (
        <div
          style={{
            ...cardStyle,
            backgroundColor: "#3b2e13",
            borderColor: "#d29922",
            color: "#f2cc60",
            fontSize: 12,
            overflowWrap: "anywhere",
          }}
        >
          {notice}
        </div>
      )}

      {!selectedRoomId ? (
        <div
          className="lobby-card"
          style={{
            ...cardStyle,
            padding: 16,
            display: "flex",
            flexDirection: "column",
            gap: 10,
            maxWidth: 680,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 17 }}>
                Live Matches ({matches.length})
              </h2>
              <p style={{ margin: "3px 0 0", fontSize: 12, color: "#8b949e" }}>
                View-only spectator mode — showing Waiting &amp; In Progress games.
              </p>
            </div>
            <button
              onClick={() => {
                if (roomRef.current) {
                  roomRef.current.send("get_matches");
                } else {
                  void connectSpectator();
                }
              }}
              style={{
                padding: "4px 10px",
                borderRadius: 6,
                border: "1px solid #30363d",
                backgroundColor: "#21262d",
                color: "#c9d1d9",
                fontSize: 11,
                fontWeight: 600,
                flexShrink: 0,
                cursor: "pointer",
              }}
            >
              Refresh
            </button>
          </div>

          {matches.length === 0 ? (
            <div
              style={{
                padding: "20px 12px",
                textAlign: "center",
                border: "1px dashed #30363d",
                borderRadius: 8,
                color: "#8b949e",
                fontSize: 13,
              }}
            >
              {connState === "connecting"
                ? "Connecting to Car Battles live feed…"
                : "No Waiting or In Progress matches right now. Games will appear here automatically as soon as players join."}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {matches.map((match) => {
                const isPlaying = match.phase === "playing";
                return (
                  <div
                    key={match.roomId}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 10,
                      padding: "10px 12px",
                      borderRadius: 8,
                      backgroundColor: "#0d1117",
                      border: "1px solid #30363d",
                      minWidth: 0,
                    }}
                  >
                    <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0 }}>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" }}>
                        <span
                          style={{
                            ...pillStyle,
                            backgroundColor: isPlaying ? "#173b26" : "#132c4e",
                            borderColor: isPlaying ? "#2ea043" : "#388bfd",
                            color: isPlaying ? "#7ee787" : "#79c0ff",
                            fontSize: 10,
                          }}
                        >
                          {isPlaying ? "In Progress" : "Waiting"}
                        </span>
                        <span style={{ ...pillStyle, fontSize: 10 }}>
                          {match.scenario === "capture" ? "Zone" : "FFA"}
                        </span>
                        {isPlaying && (
                          <span style={{ ...pillStyle, fontSize: 10 }}>T{match.turnNumber}</span>
                        )}
                        <span style={{ ...pillStyle, fontSize: 10 }}>
                          {match.playerCount}/{match.maxClients} Players
                        </span>
                      </div>

                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          gap: "4px 10px",
                          fontSize: 12,
                          color: "#e6edf3",
                          minWidth: 0,
                        }}
                      >
                        {match.players.map((p, idx) => (
                          <span
                            key={`${match.roomId}-${idx}`}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 4,
                              color: p.eliminated ? "#6e7681" : "#e6edf3",
                              textDecoration: p.eliminated ? "line-through" : "none",
                            }}
                          >
                            <span
                              style={{
                                width: 8,
                                height: 8,
                                borderRadius: 2,
                                backgroundColor: VEHICLE_PALETTE[idx % VEHICLE_PALETTE.length],
                                flexShrink: 0,
                              }}
                            />
                            <span>{p.username}</span>
                            <WinBadgeInline wins={p.wins} />
                          </span>
                        ))}
                      </div>
                    </div>

                    <button
                      onClick={() => handleWatchMatch(match.roomId)}
                      style={{
                        padding: "8px 14px",
                        borderRadius: 7,
                        border: "none",
                        backgroundColor: "#f0a52a",
                        color: "#11161d",
                        fontWeight: 800,
                        fontSize: 12,
                        whiteSpace: "nowrap",
                        flexShrink: 0,
                        cursor: "pointer",
                      }}
                    >
                      Watch →
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : !snapshot ? (
        <div
          style={{
            ...cardStyle,
            padding: 20,
            textAlign: "center",
            color: "#8b949e",
            fontSize: 13,
          }}
        >
          Loading live match…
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
            <span style={pillStyle}>
              {snapshot.scenario === "capture" ? "Zone" : "FFA"}
            </span>
            <span style={pillStyle}>T{snapshot.turnNumber}</span>
            {snapshot.phase === "playing" && snapshot.turnDeadlineMs > 0 && (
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
                backgroundColor:
                  snapshot.phase === "playing"
                    ? "#173b26"
                    : snapshot.phase === "waiting"
                      ? "#132c4e"
                      : "#21262d",
                borderColor:
                  snapshot.phase === "playing"
                    ? "#2ea043"
                    : snapshot.phase === "waiting"
                      ? "#388bfd"
                      : "#30363d",
                color:
                  snapshot.phase === "playing"
                    ? "#7ee787"
                    : snapshot.phase === "waiting"
                      ? "#79c0ff"
                      : "#c9d1d9",
              }}
            >
              {snapshot.phase === "waiting"
                ? "Waiting"
                : snapshot.phase === "finished"
                  ? "Finished"
                  : `Turn: ${activePlayerName}`}
            </span>
            <span style={{ ...pillStyle, marginLeft: "auto" }}>
              {snapshot.players.length}/{snapshot.maxClients}
            </span>
          </div>

          {snapshot.phase === "finished" && (
            <div
              style={{
                ...cardStyle,
                backgroundColor: "#173b26",
                borderColor: "#2ea043",
                textAlign: "center",
                fontWeight: 800,
                fontSize: 13,
                color: "#7ee787",
              }}
            >
              Match Over! Winner: {displayWinner}
              <div style={{ fontSize: 11, fontWeight: 500, color: "#c9d1d9", marginTop: 2 }}>
                This match has ended and was removed from the live list.
              </div>
            </div>
          )}

          <div className="battle-layout">
            <div
              className="battle-stats-area"
              style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: 5 }}
            >
              <div
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  letterSpacing: 0.5,
                  color: "#8b949e",
                  display: "flex",
                  justifyContent: "space-between",
                }}
              >
                <span>DRIVERS (VIEW ONLY)</span>
                <span>{snapshot.phase === "playing" ? "LIVE" : snapshot.phase.toUpperCase()}</span>
              </div>

              {snapshot.players.map((p, idx) => {
                const color = VEHICLE_PALETTE[idx % VEHICLE_PALETTE.length];
                const weaponKey = (p.weaponCode || "mg").toLowerCase();
                const weapon = WEAPON_SHORT_NAMES[weaponKey] || weaponKey.toUpperCase();
                return (
                  <div
                    key={p.sessionId}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 6,
                      paddingTop: 4,
                      borderTop: "1px solid #21262d",
                      opacity: p.eliminated ? 0.55 : 1,
                      fontSize: 11,
                      minWidth: 0,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}>
                      <span
                        style={{
                          width: 9,
                          height: 9,
                          borderRadius: 2,
                          backgroundColor: color,
                          flexShrink: 0,
                        }}
                      />
                      <strong
                        title={p.username}
                        style={{
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {p.username}
                      </strong>
                      <WinBadgeInline wins={p.wins} />
                      {p.isActive && snapshot.phase === "playing" && !p.eliminated && (
                        <span
                          style={{
                            fontSize: 9,
                            fontWeight: 800,
                            padding: "1px 4px",
                            borderRadius: 4,
                            backgroundColor: "#173b26",
                            border: "1px solid #2ea043",
                            color: "#7ee787",
                            flexShrink: 0,
                          }}
                        >
                          ACTING
                        </span>
                      )}
                    </div>

                    <div
                      style={{
                        color: p.eliminated ? "#ff7b72" : "#c9d1d9",
                        whiteSpace: "nowrap",
                        flexShrink: 0,
                      }}
                    >
                      {p.eliminated
                        ? "Eliminated"
                        : `${p.hp}HP | ${weapon} | ${p.speed ?? 20}mph | ${p.score ?? 0}pt`}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="battle-board-area">
              <BattleCanvas
                gridWidth={snapshot.gridWidth}
                gridHeight={snapshot.gridHeight}
                obstacles={snapshot.obstacles}
                hazards={snapshot.hazards}
                players={snapshot.players}
                canMove={false}
                onTileClick={() => {}}
              />
            </div>

            <div className="battle-controls-area">
              <div style={{ ...cardStyle, fontSize: 12 }}>
                <div style={{ marginBottom: 6 }}>
                  <strong>Battle Log ({snapshot.battleLog.length})</strong>
                </div>

                {snapshot.battleLog.length === 0 ? (
                  <div style={{ color: "#8b949e", fontSize: 11 }}>
                    No combat events yet.
                  </div>
                ) : (
                  <div
                    className="battle-log-list"
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 5,
                      fontSize: 11,
                      maxHeight: 280,
                    }}
                  >
                    {snapshot.battleLog.map((entry, idx) => (
                      <div
                        key={idx}
                        style={{
                          color: idx === 0 ? "#f0f6fc" : "#8b949e",
                          borderBottom: "1px solid #21262d",
                          paddingBottom: 4,
                          overflowWrap: "anywhere",
                          lineHeight: 1.35,
                        }}
                      >
                        {entry}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default SpectatorView;