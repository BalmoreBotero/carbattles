import { Room, Client } from "colyseus";
import {
  getActiveMatchSummaries,
  getMatchSnapshot,
  subscribeMatchRegistry,
  type MatchSummary,
} from "../lib/matchRegistry";

export interface PendingMatchSummary extends MatchSummary {
  inviteUrlPath: string;
  isJoinable: boolean;
}

export class SpectatorRoom extends Room {
  private watchedRoomId: string | null = null;
  private unsubscribeRegistry: (() => void) | null = null;

  private buildPendingMatches(): PendingMatchSummary[] {
    return getActiveMatchSummaries()
      .filter((m) => !m.isLocked && m.playerCount < m.maxClients)
      .map((m) => ({
        ...m,
        inviteUrlPath: `/?invite=${encodeURIComponent(m.roomId)}`,
        isJoinable: true,
      }));
  }

  private sendLists(client?: Client) {
    const allMatches = getActiveMatchSummaries();
    const pendingMatches = this.buildPendingMatches();
    if (client) {
      client.send("matches_list", { matches: allMatches });
      client.send("pending_matches_list", { matches: pendingMatches });
      return;
    }
    this.broadcast("matches_list", { matches: allMatches });
    this.broadcast("pending_matches_list", { matches: pendingMatches });
  }

  private sendSnapshotFor(client: Client, roomId: string) {
    const snap = getMatchSnapshot(roomId);
    if (!snap || (snap.phase !== "waiting" && snap.phase !== "playing")) {
      client.send("match_not_found", {
        roomId,
        message: "That match is no longer Waiting or In Progress.",
      });
      return;
    }
    client.send("match_snapshot", { snapshot: snap });
  }

  onCreate() {
    this.onMessage("get_matches", (client: Client) => {
      this.sendLists(client);
      if (this.watchedRoomId) {
        this.sendSnapshotFor(client, this.watchedRoomId);
      }
    });

    this.onMessage("get_pending_matches", (client: Client) => {
      client.send("pending_matches_list", { matches: this.buildPendingMatches() });
    });

    this.onMessage("check_invite", (client: Client, payload: { roomId?: string }) => {
      const roomId = typeof payload?.roomId === "string" ? payload.roomId.trim() : "";
      if (!roomId) {
        client.send("invite_status", {
          roomId: "",
          valid: false,
          message: "Missing invite room code.",
        });
        return;
      }
      const snap = getMatchSnapshot(roomId);
      if (!snap) {
        client.send("invite_status", {
          roomId,
          valid: false,
          message: "Invite expired or match no longer exists.",
        });
        return;
      }
      if (snap.isLocked || snap.phase === "finished") {
        client.send("invite_status", {
          roomId,
          valid: false,
          message: "This match has already locked or finished.",
        });
        return;
      }
      if (snap.players.length >= snap.maxClients) {
        client.send("invite_status", {
          roomId,
          valid: false,
          message: "This match is already full (4/4 players).",
        });
        return;
      }
      client.send("invite_status", {
        roomId,
        valid: true,
        scenario: snap.scenario,
        playerCount: snap.players.length,
        maxClients: snap.maxClients,
        message: `Invite ready (${snap.players.length}/${snap.maxClients} players).`,
      });
    });

    this.onMessage("watch_match", (client: Client, payload: { roomId?: string }) => {
      const roomId = typeof payload?.roomId === "string" ? payload.roomId.trim() : "";
      if (!roomId) return;
      this.watchedRoomId = roomId;
      this.sendSnapshotFor(client, roomId);
    });

    this.onMessage("unwatch_match", () => {
      this.watchedRoomId = null;
    });

    this.unsubscribeRegistry = subscribeMatchRegistry((event) => {
      if (event.type === "list_updated") {
        this.sendLists();
        return;
      }
      if (event.type === "snapshot" && this.watchedRoomId === event.roomId) {
        this.broadcast("match_snapshot", { snapshot: event.snapshot });
        return;
      }
      if (event.type === "removed" && this.watchedRoomId === event.roomId) {
        this.broadcast("match_removed", {
          roomId: event.roomId,
          message: "This match has ended or closed.",
        });
      }
    });
  }

  onJoin(client: Client) {
    this.sendLists(client);
  }

  onDispose() {
    if (this.unsubscribeRegistry) {
      this.unsubscribeRegistry();
      this.unsubscribeRegistry = null;
    }
  }
}