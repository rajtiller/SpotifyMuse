import type { Metadata } from "next";
import { Room } from "@/components/game/room";

export const metadata: Metadata = { title: "Game room" };

export default async function RoomPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <Room rawCode={code} />;
}
