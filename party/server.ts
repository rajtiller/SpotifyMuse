import { routePartykitRequest, Server, type Connection, type ConnectionContext, type WSMessage } from "partyserver";
import { applyAction, createGame } from "../src/game/engine";
import {
  CLIENT_ACTION_TYPES,
  MAX_MESSAGE_BYTES,
  playerIdFromSecret,
  type ClientMessage,
  type QuestionsResponse,
  type ResolveResponse,
  type RoomInfo,
  type ServerMessage,
} from "../src/game/protocol";
import type { GameAction, GameState } from "../src/game/types";
import { viewFor } from "../src/game/view";

interface ConnState {
  playerId: string;
}

/** How long a dropped connection keeps its seat before the player counts as away. */
const RECONNECT_GRACE_MS = 8_000;
const STORAGE_KEY = "game";
/** A room nobody has been in for this long is cleared, so its code can be used again. */
const IDLE_RESET_MS = 2 * 60 * 60 * 1000;
const API_TIMEOUT_MS = 20_000;

/**
 * One instance per room code (a Cloudflare Durable Object). It owns the game
 * state, runs the pure reducer in src/game/engine.ts, and sends each connection
 * only what that player may see. Questions and answer checks come from the
 * SpotifyMuse website (env.SITE_URL), which has the kworb data.
 */
export class Main extends Server<Env> {
  private game!: GameState;
  private phaseTimer: ReturnType<typeof setTimeout> | null = null;
  private awayTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** "gameId:what" of the website request in flight, so each is made once. */
  private pending: string | null = null;

  async onStart() {
    const saved = await this.ctx.storage.get<GameState>(STORAGE_KEY);
    this.game = saved ?? createGame(this.name.toUpperCase());
    for (const p of this.game.players) if (p.isConnected) this.markAwaySoon(p.id);
    if (saved && (await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + IDLE_RESET_MS);
    this.afterChange(false);
  }

  async onConnect(conn: Connection<ConnState>, ctx: ConnectionContext) {
    const secret = new URL(ctx.request.url).searchParams.get("secret") ?? "";
    if (secret.length < 16 || secret.length > 128) {
      conn.close(4000, "Missing player secret");
      return;
    }
    const playerId = await playerIdFromSecret(secret);
    conn.setState({ playerId });
    void this.ctx.storage.deleteAlarm();
    this.cancelAway(playerId);
    const existing = this.game.players.find((p) => p.id === playerId);
    if (existing && !existing.isConnected) this.apply({ type: "JOIN", playerId, name: existing.name, now: Date.now() });
    this.sendView(conn);
  }

  onMessage(sender: Connection<ConnState>, raw: WSMessage) {
    const playerId = sender.state?.playerId;
    if (!playerId || typeof raw !== "string" || raw.length > MAX_MESSAGE_BYTES) return;
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    let action: GameAction | null = null;
    if (msg?.t === "join" && typeof msg.name === "string") {
      action = { type: "JOIN", playerId, name: msg.name, now: Date.now() };
    } else if (msg?.t === "action" && msg.action && (CLIENT_ACTION_TYPES as readonly string[]).includes(msg.action.type)) {
      // The server, not the client, decides who is acting and when.
      action = { ...msg.action, playerId, now: Date.now() } as GameAction;
    }
    if (!action) return;
    const error = this.apply(action);
    if (error) send(sender, { t: "error", message: error });
  }

  onClose(conn: Connection<ConnState>) {
    const playerId = conn.state?.playerId;
    if (playerId && !this.isOnline(playerId)) this.markAwaySoon(playerId);
    if (this.connectionCount() === 0) void this.ctx.storage.setAlarm(Date.now() + IDLE_RESET_MS);
  }

  async onAlarm() {
    if (this.connectionCount() > 0) return;
    await this.ctx.storage.delete(STORAGE_KEY);
    this.game = createGame(this.name.toUpperCase());
    for (const t of this.awayTimers.values()) clearTimeout(t);
    this.awayTimers.clear();
    this.schedulePhaseEnd();
  }

  /** GET /parties/main/:room — lets the join form check a code exists. */
  async onRequest(req: Request) {
    if (req.method !== "GET") return new Response("Method not allowed", { status: 405 });
    const info: RoomInfo = {
      exists: this.game.players.length > 0,
      phase: this.game.players.length ? this.game.phase : null,
      playerCount: this.game.players.filter((p) => p.isConnected).length,
    };
    return Response.json(info, { headers: { "Access-Control-Allow-Origin": "*" } });
  }

  // -------------------------------------------------------------------------

  private apply(action: GameAction): string | null {
    const result = applyAction(this.game, action);
    if (!result.ok) return result.error;
    if (result.state !== this.game) {
      this.game = result.state;
      this.afterChange(true);
    }
    return null;
  }

  private afterChange(persist: boolean) {
    if (persist) void this.ctx.storage.put(STORAGE_KEY, this.game);
    for (const conn of this.getConnections<ConnState>()) this.sendView(conn);
    this.schedulePhaseEnd();
    this.callWebsite();
  }

  /** Loads questions when a game starts, and checks named songs/artists when a round ends. */
  private callWebsite() {
    const g = this.game;
    if (g.phase === "loading") {
      const key = `${g.gameId}:questions`;
      if (this.pending === key) return;
      this.pending = key;
      void this.post<QuestionsResponse>("/api/game/questions", { count: g.settings.rounds, kinds: g.settings.kinds, pool: g.settings.pool ?? "all" })
        .then((r) => this.apply({ type: "QUESTIONS_LOADED", gameId: g.gameId, questions: r.questions, now: Date.now() }))
        .catch(() =>
          this.apply({ type: "QUESTIONS_FAILED", gameId: g.gameId, message: "Couldn't load questions from SpotifyMuse. Try again.", now: Date.now() }),
        )
        .finally(() => this.pending === key && (this.pending = null));
    } else if (g.phase === "judging") {
      const key = `${g.gameId}:judge:${g.roundIndex}`;
      if (this.pending === key) return;
      this.pending = key;
      const roundIndex = g.roundIndex;
      const guesses = Object.entries(g.submissions).flatMap(([playerId, s]) =>
        (s.entries ?? [{ text: s.text, pickId: s.pickId }]).map((e, entry) => ({ playerId, entry, text: e.text, pickId: e.pickId })),
      );
      void this.post<ResolveResponse>("/api/game/judge", { question: g.questions[roundIndex], guesses })
        .then((r) => this.apply({ type: "RESOLVED", gameId: g.gameId, roundIndex, resolutions: r.resolutions, now: Date.now() }))
        .catch(() => this.apply({ type: "RESOLVED", gameId: g.gameId, roundIndex, resolutions: null, now: Date.now() }))
        .finally(() => this.pending === key && (this.pending = null));
    }
  }

  /** POST to the website, trying twice. */
  private async post<T>(path: string, body: unknown): Promise<T> {
    const url = `${(this.env.SITE_URL || "http://localhost:3000").replace(/\/$/, "")}${path}`;
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(API_TIMEOUT_MS),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as T;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }

  private sendView(conn: Connection<ConnState>) {
    const playerId = conn.state?.playerId;
    if (!playerId) return;
    send(conn, { t: "view", view: viewFor(this.game, playerId), serverNow: Date.now() });
  }

  private schedulePhaseEnd() {
    if (this.phaseTimer) clearTimeout(this.phaseTimer);
    this.phaseTimer = null;
    const endsAt = this.game.phase === "answering" ? this.game.phaseEndsAt : null;
    if (!endsAt) return;
    this.phaseTimer = setTimeout(() => this.apply({ type: "TICK", now: Date.now() }), Math.max(0, endsAt - Date.now()) + 50);
  }

  private connectionCount() {
    let n = 0;
    for (const _ of this.getConnections()) n++;
    return n;
  }

  private isOnline(playerId: string) {
    for (const c of this.getConnections<ConnState>()) if (c.state?.playerId === playerId) return true;
    return false;
  }

  private markAwaySoon(playerId: string) {
    this.cancelAway(playerId);
    this.awayTimers.set(
      playerId,
      setTimeout(() => {
        this.awayTimers.delete(playerId);
        if (!this.isOnline(playerId)) this.apply({ type: "SET_CONNECTED", playerId, isConnected: false, now: Date.now() });
      }, RECONNECT_GRACE_MS),
    );
  }

  private cancelAway(playerId: string) {
    const t = this.awayTimers.get(playerId);
    if (t) clearTimeout(t);
    this.awayTimers.delete(playerId);
  }
}

function send(conn: Connection<ConnState>, msg: ServerMessage) {
  conn.send(JSON.stringify(msg));
}

/** Worker entry: hands /parties/main/:code to that room's Durable Object. */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET" } });
    }
    return (await routePartykitRequest(request, env)) ?? new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
