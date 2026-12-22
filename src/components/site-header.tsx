import Link from "next/link";
import { ThemeToggle } from "@/components/theme";
import { Freshness } from "@/components/freshness";

export function Logo() {
  return (
    <span className="flex items-center gap-2 font-semibold tracking-tight">
      <svg viewBox="0 0 32 32" className="size-7" aria-hidden>
        <circle cx="16" cy="16" r="15" className="fill-primary" />
        <path d="M9 20.5V12m4.7 10V9.5m4.6 12.5V13m4.7 8V15.5" strokeWidth="2.6" strokeLinecap="round" className="stroke-primary-foreground" />
      </svg>
      <span className="text-lg">
        Spotify<span className="text-primary">Muse</span>
      </span>
    </span>
  );
}

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 h-16 border-b bg-background/80 backdrop-blur">
      <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-4 px-4">
        <Link href="/" aria-label="SpotifyMuse home">
          <Logo />
        </Link>
        <nav className="flex items-center gap-1 text-sm sm:gap-3">
          <Freshness />
          <Link href="/play" className="rounded-md px-2 py-1.5 font-medium text-primary hover:text-primary/80">
            Play
          </Link>
          <Link href="/compare" className="rounded-md px-2 py-1.5 text-muted-foreground hover:text-foreground">
            Compare
          </Link>
          <Link href="/status" className="rounded-md px-2 py-1.5 text-muted-foreground hover:text-foreground">
            Data
          </Link>
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}
