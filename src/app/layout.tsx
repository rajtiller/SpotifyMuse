import type { Metadata, Viewport } from "next";
import "./globals.css";
import { ThemeProvider } from "@/components/theme";
import { SiteHeader } from "@/components/site-header";
import { TooltipProvider } from "@/components/ui/tooltip";

export const metadata: Metadata = {
  title: { default: "SpotifyMuse — Spotify stats, answered", template: "%s · SpotifyMuse" },
  description: "Ask natural-language questions about Spotify streams, charts and monthly listeners. Answers are sourced from kworb.net.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#141a17" },
    { media: "(prefers-color-scheme: light)", color: "#f9fbfa" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-dvh">
        <ThemeProvider>
          <TooltipProvider delayDuration={150}>
            <SiteHeader />
            <main>{children}</main>
            <footer className="mx-auto max-w-6xl px-4 py-10 text-center text-xs text-muted-foreground">
              SpotifyMuse answers from public data published by{" "}
              <a href="https://kworb.net/spotify/" className="underline underline-offset-2 hover:text-foreground" target="_blank" rel="noreferrer">
                kworb.net
              </a>
              . Not affiliated with Spotify or kworb.
            </footer>
          </TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
