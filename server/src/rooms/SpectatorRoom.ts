import { Room, Client } from "colyseus";
import {
  getActiveMatchSummaries,
  getMatchSnapshot,
  subscribeMatchRegistry,
  type RegistryEvent,
} from "../lib/matchRegistry";

export class SpectatorRoom extends Room {
  maxClients = 50;
  private watchingBySession = new Map<string, string>();
  private unsubscribeRegistry: (() => void) | null = null;

  onCreate() {
    this.unsubscribeRegistry = subscribeMatchRegistry((event: RegistryEvent) => {
      if (event.type === "list_updated") {
        const matches = getActiveMatchSummaries();
        for (const client of this.clients) {
          // Only push list refreshes to viewers currently browsing the match list
          if (!this.watchingBySession.has(client.sessionId)) {
            client.send("matches_list", { matches });
          }
        }
        return;
      }

      if (event.type === "snapshot") {
        for (const client of this.clients) {
          if (this.watchingBySession.get(client.sessionId) === event.roomId) {
            client.send("match_snapshot", { snapshot: event.snapshot });
          }
        }
        return;
      }

      if (event.type === "removed") {
        for (const client of this.clients) {
          if (this.watchingBySession.get(client.sessionId) === event.roomId) {
            this.watchingBySession.delete(client.sessionId);
            client.send("match_removed", {
              roomId: event.roomId,
              message: "This match has closed and been removed from the live list.",
            });
          }
        }
      }
    });

    this.onMessage("get_matches", (client: Client) => {
      client.send("matches_list", { matches: getActiveMatchSummaries() });
    });

    this.onMessage("watch_match", (client: Client, payload: { roomId?: string }) => {
      const roomId = typeof payload?.roomId === "string" ? payload.roomId.trim() : "";
      const snapshot = roomId ? getMatchSnapshot(roomId) : null;

      if (!snapshot || (snapshot.phase !== "waiting" && snapshot.phase !== "playing")) {
        this.watchingBySession.delete(client.sessionId);
        client.send("match_not_found", {
          roomId,
          message: "That match is no longer Waiting or In Progress.",
        });
        client.send("matches_list", { matches: getActiveMatchSummaries() });
        return;
      }

      this.watchingBySession.set(client.sessionId, roomId);
      client.send("match_snapshot", { snapshot });
    });

    this.onMessage("unwatch_match", (client: Client) => {
      this.watchingBySession.delete(client.sessionId);
      client.send("matches_list", { matches: getActiveMatchSummaries() });
    });
  }

  onJoin(client: Client) {
    client.send("matches_list", { matches: getActiveMatchSummaries() });
  }

  onLeave(client: Client) {
    this.watchingBySession.delete(client.sessionId);
  }

  onDispose() {
    if (this.unsubscribeRegistry) {
      this.unsubscribeRegistry();
      this.unsubscribeRegistry = null;
    }
    this.watchingBySession.clear();
  }
}