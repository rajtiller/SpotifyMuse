import { needsLookup, parseAmount, scoreRound } from "./scoring";
import {
  DEFAULT_SETTINGS,
  MAX_PLAYERS,
  QUESTION_KINDS,
  ROUND_OPTIONS,
  SECONDS_OPTIONS,
  type ActionResult,
  type GameAction,
  type GameState,
  type Player,
  type Resolution,
  type Settings,
} from "./types";

export const MAX_NAME = 20;
export const MAX_ANSWER = 100;
/** Grace after the timer for answers already on their way. */
const LATE_MS = 400;

export function createGame(roomCode: string): GameState {
  return {
    roomCode,
    phase: "lobby",
    hostId: null,
    players: [],
    settings: { ...DEFAULT_SETTINGS, kinds: [...DEFAULT_SETTINGS.kinds] },
    questions: [],
    roundIndex: 0,
    phaseEndsAt: null,
    submissions: {},
    history: [],
    notice: null,
    gameId: 0,
  };
}

const ok = (state: GameState): ActionResult => ({ ok: true, state });
const fail = (error: string): ActionResult => ({ ok: false, error });

export const cleanName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);

/** The game reducer. Pure: the server supplies `now` and every random choice comes from the questions it loaded. */
export function applyAction(state: GameState, action: GameAction): ActionResult {
  switch (action.type) {
    case "JOIN": {
      const name = cleanName(action.name);
      if (!name) return fail("Enter a name.");
      const existing = state.players.find((p) => p.id === action.playerId);
      if (existing) {
        const players = state.players.map((p) => (p.id === action.playerId ? { ...p, name, isConnected: true } : p));
        return ok(withHost({ ...state, players }));
      }
      if (state.players.length >= MAX_PLAYERS) {
        // Make room by dropping someone who left.
        const gone = state.players.find((p) => !p.isConnected);
        if (!gone) return fail(`This room is full (${MAX_PLAYERS} players).`);
        state = { ...state, players: state.players.filter((p) => p.id !== gone.id) };
      }
      if (state.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) return fail(`Someone here is already called ${name}.`);
      const player: Player = { id: action.playerId, name, isConnected: true, score: 0, joinedAt: action.now };
      return ok(withHost({ ...state, players: [...state.players, player] }));
    }

    case "LEAVE": {
      if (!state.players.some((p) => p.id === action.playerId)) return ok(state);
      // In the lobby a leaver is removed; mid-game they keep their score but stop counting.
      const players =
        state.phase === "lobby" || state.phase === "over"
          ? state.players.filter((p) => p.id !== action.playerId)
          : state.players.map((p) => (p.id === action.playerId ? { ...p, isConnected: false } : p));
      return ok(maybeAdvance(withHost({ ...state, players, hostId: state.hostId === action.playerId ? null : state.hostId }), action.now));
    }

    case "SET_CONNECTED": {
      const p = state.players.find((x) => x.id === action.playerId);
      if (!p || p.isConnected === action.isConnected) return ok(state);
      const players = state.players.map((x) => (x.id === action.playerId ? { ...x, isConnected: action.isConnected } : x));
      return ok(maybeAdvance(withHost({ ...state, players }), action.now));
    }

    case "UPDATE_SETTINGS": {
      if (state.hostId !== action.playerId) return fail("Only the host can change settings.");
      if (state.phase !== "lobby" && state.phase !== "over") return fail("Settings can't change mid-game.");
      const s = action.settings;
      const next: Settings = { ...state.settings };
      if (s.rounds !== undefined && ROUND_OPTIONS.includes(s.rounds)) next.rounds = s.rounds;
      if (s.seconds !== undefined && SECONDS_OPTIONS.includes(s.seconds)) next.seconds = s.seconds;
      if (Array.isArray(s.kinds)) {
        const kinds = QUESTION_KINDS.map((k) => k.kind).filter((k) => s.kinds!.includes(k));
        if (!kinds.length) return fail("Pick at least one kind of question.");
        next.kinds = kinds;
      }
      return ok({ ...state, settings: next });
    }

    case "REMOVE_PLAYER": {
      if (state.hostId !== action.playerId) return fail("Only the host can remove players.");
      if (action.targetId === action.playerId) return fail("You can't remove yourself.");
      return ok(maybeAdvance({ ...state, players: state.players.filter((p) => p.id !== action.targetId) }, action.now));
    }

    case "START_GAME": {
      if (state.hostId !== action.playerId) return fail("Only the host can start.");
      if (state.phase !== "lobby" && state.phase !== "over") return fail("The game has already started.");
      return ok({
        ...state,
        phase: "loading",
        gameId: state.gameId + 1,
        notice: null,
        questions: [],
        history: [],
        submissions: {},
        roundIndex: 0,
        phaseEndsAt: null,
        players: state.players.filter((p) => p.isConnected).map((p) => ({ ...p, score: 0 })),
      });
    }

    case "QUESTIONS_LOADED": {
      if (state.phase !== "loading" || action.gameId !== state.gameId) return ok(state);
      if (!action.questions.length) return ok({ ...state, phase: "lobby", notice: "Couldn't make any questions. Try again." });
      return ok({
        ...state,
        questions: action.questions.slice(0, state.settings.rounds),
        roundIndex: 0,
        phase: "answering",
        submissions: {},
        phaseEndsAt: action.now + state.settings.seconds * 1000,
      });
    }

    case "QUESTIONS_FAILED": {
      if (state.phase !== "loading" || action.gameId !== state.gameId) return ok(state);
      return ok({ ...state, phase: "lobby", notice: action.message });
    }

    case "SUBMIT": {
      if (state.phase !== "answering") return fail("Answers are closed.");
      if (!state.players.some((p) => p.id === action.playerId)) return fail("Join the game to answer.");
      if (state.phaseEndsAt && action.now > state.phaseEndsAt + LATE_MS) return fail("Time's up.");
      const text = action.text.replace(/\s+/g, " ").trim().slice(0, MAX_ANSWER);
      const q = state.questions[state.roundIndex];
      const submissions = { ...state.submissions };
      if (!text) {
        delete submissions[action.playerId];
      } else {
        let value: number | undefined;
        if (!needsLookup(q)) {
          const v = parseAmount(text);
          if (v == null) return fail(q.unit === "year" ? "Enter a year, like 2019." : "Enter a number, like 1.5B or 850M.");
          value = v;
        }
        const pickId = typeof action.pickId === "string" && action.pickId.length <= 64 ? action.pickId : undefined;
        submissions[action.playerId] = { text, pickId, value, at: action.now };
      }
      return ok(maybeAdvance({ ...state, submissions }, action.now));
    }

    case "SKIP_PHASE": {
      if (state.hostId !== action.playerId) return fail("Only the host can do that.");
      if (state.phase !== "answering") return ok(state);
      return ok(endAnswering(state, action.now));
    }

    case "TICK": {
      if (state.phase === "answering" && state.phaseEndsAt && action.now >= state.phaseEndsAt) return ok(endAnswering(state, action.now));
      return ok(state);
    }

    case "RESOLVED": {
      if (state.phase !== "judging" || action.gameId !== state.gameId || action.roundIndex !== state.roundIndex) return ok(state);
      return ok(reveal(state, action.resolutions));
    }

    case "NEXT_ROUND": {
      if (state.hostId !== action.playerId) return fail("Only the host can move on.");
      if (state.phase !== "reveal") return ok(state);
      if (state.roundIndex + 1 >= state.questions.length) return ok({ ...state, phase: "over", phaseEndsAt: null });
      return ok({
        ...state,
        phase: "answering",
        roundIndex: state.roundIndex + 1,
        submissions: {},
        phaseEndsAt: action.now + state.settings.seconds * 1000,
      });
    }

    case "BACK_TO_LOBBY": {
      if (state.hostId !== action.playerId) return fail("Only the host can do that.");
      return ok({
        ...state,
        phase: "lobby",
        questions: [],
        history: [],
        submissions: {},
        roundIndex: 0,
        phaseEndsAt: null,
        gameId: state.gameId + 1,
        players: state.players.filter((p) => p.isConnected).map((p) => ({ ...p, score: 0 })),
      });
    }
  }
}

/** The earliest-joined connected player hosts. */
function withHost(state: GameState): GameState {
  const host = state.players.find((p) => p.id === state.hostId && p.isConnected);
  if (host) return state;
  const next = [...state.players].filter((p) => p.isConnected).sort((a, b) => a.joinedAt - b.joinedAt)[0];
  return { ...state, hostId: next?.id ?? state.hostId ?? null };
}

/** Ends answering early once every connected player has answered. */
function maybeAdvance(state: GameState, now: number): GameState {
  if (state.phase !== "answering") return state;
  const active = state.players.filter((p) => p.isConnected);
  if (active.length && active.every((p) => state.submissions[p.id])) return endAnswering(state, now);
  return state;
}

function endAnswering(state: GameState, _now: number): GameState {
  const q = state.questions[state.roundIndex];
  if (needsLookup(q) && Object.keys(state.submissions).length) return { ...state, phase: "judging", phaseEndsAt: null };
  return reveal({ ...state, phaseEndsAt: null }, []);
}

function reveal(state: GameState, resolutions: Resolution[] | null): GameState {
  const q = state.questions[state.roundIndex];
  // Everyone in the room is scored, so a missed answer shows as zero.
  const ids = state.players.filter((p) => p.isConnected || state.submissions[p.id]).map((p) => p.id);
  const results = scoreRound(q, state.submissions, resolutions, ids);
  const pts = new Map(results.map((r) => [r.playerId, r.points]));
  return {
    ...state,
    phase: "reveal",
    phaseEndsAt: null,
    players: state.players.map((p) => ({ ...p, score: p.score + (pts.get(p.id) ?? 0) })),
    history: [...state.history, { index: state.roundIndex, question: q, results }],
  };
}
