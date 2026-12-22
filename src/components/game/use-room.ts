"use client";

import PartySocket from "partysocket";
import { useCallback, useEffect, useRef, useState } from "react";
import { toClientAction, type ClientMessage, type ServerMessage } from "@/game/protocol";
import type { GameAction } from "@/game/types";
import type { PlayerView } from "@/game/view";
import { getSecret, PARTYKIT_HOST } from "./identity";

export type ConnectionStatus = "connecting" | "open" | "reconnecting";

/**
 * Online play: connects to the room server, keeps your seat, and returns your
 * PlayerView. Same shape as practice mode, so the screens don't care which is which.
 */
export function useRoom(code: string, name: string) {
  const [view, setView] = useState<PlayerView | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const socket = useRef<PartySocket | null>(null);
  /** serverNow - Date.now(): countdowns follow the server's clock, not this device's. */
  const clockOffset = useRef(0);
  const nameRef = useRef(name);
  nameRef.current = name;

  useEffect(() => {
    const ws = new PartySocket({ host: PARTYKIT_HOST, room: code, query: { secret: getSecret() } });
    socket.current = ws;
    const send = (msg: ClientMessage) => ws.send(JSON.stringify(msg));

    ws.addEventListener("open", () => {
      setStatus("open");
      // (Re)claim a seat on every connect; the server treats a returning player as a rejoin.
      if (nameRef.current) send({ t: "join", name: nameRef.current });
    });
    ws.addEventListener("close", () => setStatus("reconnecting"));
    ws.addEventListener("message", (event) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg.t === "view") {
        clockOffset.current = msg.serverNow - Date.now();
        setView(msg.view);
      } else if (msg.t === "error") {
        setError(msg.message);
      }
    });
    return () => {
      ws.close();
      socket.current = null;
    };
  }, [code]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() + clockOffset.current), 250);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!error) return;
    const id = setTimeout(() => setError(null), 3500);
    return () => clearTimeout(id);
  }, [error]);

  const dispatch = useCallback((action: GameAction) => {
    const clientAction = toClientAction(action);
    if (clientAction) socket.current?.send(JSON.stringify({ t: "action", action: clientAction } satisfies ClientMessage));
  }, []);

  const join = useCallback((newName: string) => {
    socket.current?.send(JSON.stringify({ t: "join", name: newName } satisfies ClientMessage));
  }, []);

  return { view, status, error, now, dispatch, join };
}
