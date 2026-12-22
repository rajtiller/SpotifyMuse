import type { Metadata } from "next";
import { PlayHome } from "@/components/game/play-home";

export const metadata: Metadata = { title: "Play", description: "A party game about real Spotify numbers: get closest to win." };

export default function PlayPage() {
  return <PlayHome />;
}
