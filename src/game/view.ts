import { listing } from "./engine";
import type { Entry, GameState, Phase, Player, Question, RoundResult, Settings } from "./types";

/** A question as players see it before the reveal: no answer, no best pick. */
export type PublicQuestion = Omit<Question, "answer" | "best">;

export interface PlayerView {
  roomCode: string;
  viewerId: string;
  isPlayer: boolean;
  isHost: boolean;
  phase: Phase;
  /** answered: has at least one answer in; count: how many listed; done: pressed "I'm done". */
  players: (Player & { answered: boolean; count: number; done: boolean })[];
  /** This round collects a list of songs/artists. */
  listing: boolean;
  hostId: string | null;
  settings: Settings;
  roundIndex: number;
  roundCount: number;
  phaseEndsAt: number | null;
  question: PublicQuestion | null;
  /** Your own answer this round. */
  mySubmission: { text: string; pickId?: string; entries: Entry[]; done: boolean } | null;
  /** The round just revealed (reveal) or every round (game over). */
  lastRound: RoundResult | null;
  history: RoundResult[];
  notice: string | null;
}

export function hideAnswer(q: Question): PublicQuestion {
  const { answer: _a, best: _b, ...rest } = q;
  return rest;
}

/** Everything one player may see. Other players' answers stay hidden until the reveal. */
export function viewFor(state: GameState, viewerId: string): PlayerView {
  const q = state.questions[state.roundIndex] ?? null;
  const inRound = state.phase === "answering" || state.phase === "judging" || state.phase === "reveal";
  const sub = state.submissions[viewerId];
  return {
    roomCode: state.roomCode,
    viewerId,
    isPlayer: state.players.some((p) => p.id === viewerId),
    isHost: state.hostId === viewerId,
    phase: state.phase,
    players: state.players.map((p) => {
      const s = inRound ? state.submissions[p.id] : undefined;
      return { ...p, answered: !!s, count: s?.entries?.length ?? (s ? 1 : 0), done: !!s?.done };
    }),
    listing: inRound && listing(state),
    hostId: state.hostId,
    settings: state.settings,
    roundIndex: state.roundIndex,
    roundCount: state.questions.length,
    phaseEndsAt: state.phaseEndsAt,
    question: q && inRound ? hideAnswer(q) : null,
    mySubmission: sub && inRound ? { text: sub.text, pickId: sub.pickId, entries: sub.entries ?? [], done: !!sub.done } : null,
    lastRound: state.phase === "reveal" ? (state.history[state.history.length - 1] ?? null) : null,
    history: state.phase === "over" ? state.history : [],
    notice: state.notice,
  };
}
