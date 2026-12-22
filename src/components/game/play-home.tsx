"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { RoomInfo } from "@/game/protocol";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CODE_LENGTH, getSavedName, isValidCode, newRoomCode, normalizeCode, roomHttpUrl, saveName } from "./identity";

async function fetchRoom(code: string): Promise<RoomInfo> {
  const res = await fetch(roomHttpUrl(code));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export function PlayHome() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"create" | "join" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setName(getSavedName()), []);

  const needName = () => {
    if (name.trim()) {
      saveName(name);
      return false;
    }
    setError("Enter your name first.");
    return true;
  };

  const create = async () => {
    if (needName()) return;
    setBusy("create");
    setError(null);
    try {
      let room = newRoomCode();
      for (let i = 0; i < 5 && (await fetchRoom(room)).exists; i++) room = newRoomCode();
      router.push(`/play/${room}`);
    } catch {
      setError("Can't reach the game server. Try again in a moment.");
      setBusy(null);
    }
  };

  const join = async (e: React.FormEvent) => {
    e.preventDefault();
    if (needName()) return;
    if (!isValidCode(code)) return setError(`Room codes are ${CODE_LENGTH} letters.`);
    setBusy("join");
    setError(null);
    try {
      if (!(await fetchRoom(code)).exists) {
        setError(`No room called ${code}. Check the code with your host.`);
        setBusy(null);
        return;
      }
      router.push(`/play/${code}`);
    } catch {
      setError("Can't reach the game server. Try again in a moment.");
      setBusy(null);
    }
  };

  return (
    <div className="mx-auto flex max-w-md flex-col gap-6 px-4 py-10">
      <header className="text-center">
        <h1 className="text-4xl font-semibold tracking-tight">
          Closest <span className="text-primary">Wins</span>
        </h1>
        <p className="mt-2 text-muted-foreground">A party game about real Spotify numbers. Name a song, guess a number, get closest.</p>
      </header>

      <Card className="flex flex-col gap-5 p-5">
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Your name
          <input
            value={name}
            autoFocus={!name}
            maxLength={20}
            autoComplete="nickname"
            onChange={(e) => setName(e.target.value)}
            placeholder="What should friends call you?"
            className="h-11 w-full rounded-md border bg-background px-3 text-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </label>
        <div className="flex flex-col gap-2">
          <Button size="lg" onClick={create} disabled={busy !== null}>
            {busy === "create" ? "Creating…" : "Create a room"}
          </Button>
          <button type="button" onClick={create} disabled={busy !== null} className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
            No one around? Create a room and play solo
          </button>
        </div>
        <div className="flex items-center gap-3 text-xs tracking-widest text-muted-foreground uppercase">
          <span className="h-px flex-1 bg-border" />
          or join one
          <span className="h-px flex-1 bg-border" />
        </div>
        <form onSubmit={join} className="flex gap-2">
          <input
            value={code}
            onChange={(e) => setCode(normalizeCode(e.target.value))}
            placeholder="CODE"
            aria-label="Room code"
            autoCapitalize="characters"
            autoComplete="off"
            className="h-11 w-full min-w-0 rounded-md border bg-background px-3 text-center font-mono text-lg tracking-[0.4em] outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <Button size="lg" variant="outline" disabled={busy !== null || code.length !== CODE_LENGTH}>
            {busy === "join" ? "…" : "Join"}
          </Button>
        </form>
        {error && (
          <p role="alert" className="text-center text-sm text-negative">
            {error}
          </p>
        )}
      </Card>

      <section className="text-sm text-muted-foreground">
        <h2 className="mb-1 font-semibold text-foreground">How to play</h2>
        <ol className="list-decimal space-y-1 pl-5">
          <li>Each round asks something about real Spotify numbers, like “Name a song with as close to 2B streams as you can”.</li>
          <li>Everyone answers privately before the timer runs out. For songs and artists you can list as many as you like, and only your best one counts.</li>
          <li>Answers are looked up in kworb.net&apos;s data. Usually the closest answer wins the most points (100, 75, 55…); year rounds score by how close you are.</li>
          <li>Some rounds say “without going over” or “without going under”: land on the wrong side and you score nothing.</li>
        </ol>
      </section>
    </div>
  );
}
