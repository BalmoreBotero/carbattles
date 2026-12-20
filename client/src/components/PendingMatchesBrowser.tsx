import { VEHICLE_PALETTE } from "./BattleCanvas";
import { getWinBadge } from "../lib/winBadge";

export interface PendingMatchItem {
  roomId: string;
  phase: "waiting" | "playing";
  isLocked?: boolean;
  scenario: string;
  turnNumber: number;
  playerCount: number;
  maxClients: number;
  inviteUrlPath: string;
  isJoinable: boolean;
  players: Array<{ username: string; wins?: number; eliminated: boolean }>;
}

interface Props {
  matches: PendingMatchItem[];
  loading: boolean;
  selectedInviteRoomId: string;
  disabledJoin: boolean;
  copiedRoomId: string | null;
  onRefresh: () => void;
  onJoinRoom: (roomId: string) => void;
  onCopyInvite: (roomId: string) => void;
  onClearInvite: () => void;
}

function WinBadgeInline({ wins }: { wins?: number | null }) {
  const badge = getWinBadge(wins);
  if (badge.tier === "none") return null;
  return (
    <span title={badge.label} aria-label={badge.label} style={{ marginLeft: 3 }}>
      {badge.icon}
    </span>
  );
}

export function PendingMatchesBrowser({
  matches,
  loading,
  selectedInviteRoomId,
  disabledJoin,
  copiedRoomId,
  onRefresh,
  onJoinRoom,
  onCopyInvite,
  onClearInvite,
}: Props) {
  return (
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
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 8,
        }}
      >
        <div>
          <strong style={{ fontSize: 13 }}>Open Pending Matches ({matches.length})</strong>
          <div style={{ fontSize: 11, color: "#8b949e" }}>
            Join an open lobby directly or share a linkable invite.
          </div>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          style={{
            padding: "4px 9px",
            borderRadius: 6,
            border: "1px solid #30363d",
            backgroundColor: "#21262d",
            color: "#c9d1d9",
            fontSize: 11,
            fontWeight: 600,
            cursor: "pointer",
            flexShrink: 0,
          }}
        >
          {loading ? "Syncing…" : "Refresh"}
        </button>
      </div>

      {selectedInviteRoomId && (
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
            padding: "7px 9px",
            borderRadius: 6,
            backgroundColor: "#132c4e",
            border: "1px solid #388bfd",
            fontSize: 11,
            color: "#79c0ff",
          }}
        >
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            Invite link active: <strong>{selectedInviteRoomId}</strong>
          </span>
          <button
            type="button"
            onClick={onClearInvite}
            style={{
              padding: "2px 7px",
              borderRadius: 5,
              border: "1px solid #388bfd",
              backgroundColor: "#0d1117",
              color: "#c9d1d9",
              fontSize: 10,
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            Clear
          </button>
        </div>
      )}

      {matches.length === 0 ? (
        <div
          style={{
            padding: "12px 10px",
            textAlign: "center",
            border: "1px dashed #30363d",
            borderRadius: 6,
            color: "#8b949e",
            fontSize: 12,
          }}
        >
          No open waiting rooms right now. Click <strong>Join 2–4 Player Battle Room</strong> below to host one.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {matches.map((m) => {
            const isSelected = selectedInviteRoomId === m.roomId;
            return (
              <div
                key={m.roomId}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                  padding: "8px 10px",
                  borderRadius: 7,
                  backgroundColor: "#161b22",
                  border: `1px solid ${isSelected ? "#58a6ff" : "#30363d"}`,
                  minWidth: 0,
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" }}>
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
                      Open
                    </span>
                    <span style={{ fontSize: 10, color: "#c9d1d9", fontWeight: 600 }}>
                      {m.scenario === "capture" ? "Zone" : "FFA"}
                    </span>
                    <span style={{ fontSize: 10, color: "#8b949e" }}>
                      {m.playerCount}/{m.maxClients}
                    </span>
                    <code style={{ fontSize: 10, color: "#8b949e" }}>{m.roomId}</code>
                  </div>
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "2px 8px",
                      fontSize: 11,
                      color: "#e6edf3",
                    }}
                  >
                    {m.players.map((p, idx) => (
                      <span key={`${m.roomId}-${idx}`} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <span
                          style={{
                            width: 7,
                            height: 7,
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

                <div style={{ display: "flex", gap: 5, flexShrink: 0 }}>
                  <button
                    type="button"
                    onClick={() => onCopyInvite(m.roomId)}
                    style={{
                      padding: "5px 8px",
                      borderRadius: 6,
                      border: "1px solid #30363d",
                      backgroundColor: "#21262d",
                      color: "#c9d1d9",
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {copiedRoomId === m.roomId ? "✓ Copied" : "Invite Link"}
                  </button>
                  <button
                    type="button"
                    disabled={disabledJoin || !m.isJoinable}
                    onClick={() => onJoinRoom(m.roomId)}
                    style={{
                      padding: "5px 10px",
                      borderRadius: 6,
                      border: "none",
                      backgroundColor: "#f0a52a",
                      color: "#11161d",
                      fontSize: 11,
                      fontWeight: 800,
                      cursor: disabledJoin ? "not-allowed" : "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    Join
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}