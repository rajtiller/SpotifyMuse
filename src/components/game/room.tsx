"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Game } from "./game";
import { getSavedName, isValidCode, normalizeCode, saveName } from "./identity";
import { useRoom } from "./use-room";

export function Room({ rawCode }: { rawCode: string }) {
  const code = normalizeCode(rawCode);
  const [name, setName] = useState<string | null>(null);
  useEffect(() => setName(getSavedName()), []);

  if (!isValidCode(code)) return <Centered>That isn&apos;t a valid room code.</Centered>;
  if (name === null) return null;
  if (!name) return <NameGate code={code} onDone={setName} />;
  return <OnlineRoom code={code} name={name} />;
}

function OnlineRoom({ code, name }: { code: string; name: string }) {
  const router = useRouter();
  const { view, status, error, now, dispatch } = useRoom(code, name);
  const [inviteUrl, setInviteUrl] = useState("");
  useEffect(() => setInviteUrl(`${window.location.origin}/play/${code}`), [code]);

  if (!view) return <Centered>{status === "connecting" ? `Joining room ${code}…` : "Can't reach the game server. Retrying…"}</Centered>;
  const banner = status !== "open" ? "Connection lost. Reconnecting…" : !view.isPlayer ? "Joining…" : null;
  return (
    <Game
      view={view}
      dispatch={dispatch}
      now={now}
      error={error}
      banner={banner}
      inviteUrl={inviteUrl}
      onQuit={() => {
        dispatch({ type: "LEAVE", playerId: view.viewerId, now: Date.now() });
        router.push("/play");
      }}
    />
  );
}

function NameGate({ code, onDone }: { code: string; onDone: (name: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <div className="mx-auto flex max-w-sm flex-col gap-4 px-5 py-16 text-center">
      <h1 className="text-3xl font-semibold tracking-tight">Join room {code}</h1>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!value.trim()) return;
          saveName(value);
          onDone(value.trim());
        }}
      >
        <input
          autoFocus
          value={value}
          maxLength={20}
          autoComplete="nickname"
          onChange={(e) => setValue(e.target.value)}
          placeholder="Your name"
          aria-label="Your name"
          className="h-11 rounded-md border bg-background px-3 text-center text-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <Button size="lg" disabled={!value.trim()}>
          Join
        </Button>
      </form>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-[60dvh] max-w-sm flex-col items-center justify-center gap-4 px-5 text-center text-muted-foreground">
      <p>{children}</p>
      <Link href="/play" className="text-sm underline underline-offset-4">
        Back
      </Link>
    </div>
  );
}
