import type { GameAction, Question, Resolution, SongPool } from "./types";
import type { PlayerView } from "./view";

/** Actions a client may send. The server fills in playerId and now itself. */
export const CLIENT_ACTION_TYPES = [
  "LEAVE",
  "UPDATE_SETTINGS",
  "REMOVE_PLAYER",
  "START_GAME",
  "SUBMIT",
  "REMOVE_ENTRY",
  "SET_DONE",
  "SKIP_PHASE",
  "NEXT_ROUND",
  "BACK_TO_LOBBY",
] as const satisfies readonly GameAction["type"][];

type ClientActionType = (typeof CLIENT_ACTION_TYPES)[number];
type StripServerFields<A> = A extends unknown ? Omit<A, "playerId" | "now"> : never;
export type ClientAction = StripServerFields<Extract<GameAction, { type: ClientActionType }>>;

export type ClientMessage = { t: "join"; name: string } | { t: "action"; action: ClientAction };

export type ServerMessage = { t: "view"; view: PlayerView; serverNow: number } | { t: "error"; message: string };

/** GET /parties/main/:room, used to check a code before joining. */
export interface RoomInfo {
  exists: boolean;
  phase: PlayerView["phase"] | null;
  playerCount: number;
}

export const MAX_MESSAGE_BYTES = 4096;

/** The website's game API, called by the room server. */
export interface QuestionsRequest {
  count: number;
  kinds: Question["kind"][];
  pool?: SongPool;
}
export interface QuestionsResponse {
  questions: Question[];
}
export interface ResolveRequest {
  question: Question;
  guesses: { playerId: string; entry: number; text: string; pickId?: string }[];
}
export interface ResolveResponse {
  resolutions: Resolution[];
}

/** Public id derived from the browser's private secret. Others see the id, never the secret. */
export async function playerIdFromSecret(secret: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`sm:${secret}`));
  return Array.from(new Uint8Array(bytes).slice(0, 9), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function toClientAction(action: GameAction): ClientAction | null {
  if (!(CLIENT_ACTION_TYPES as readonly string[]).includes(action.type)) return null;
  const { playerId: _p, now: _n, ...rest } = action as GameAction & { playerId?: string; now?: number };
  return rest as ClientAction;
}
