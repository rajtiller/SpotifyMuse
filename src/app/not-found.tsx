import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-24 text-center">
      <h1 className="text-2xl font-semibold">Not found</h1>
      <p className="text-muted-foreground">SpotifyMuse has no data for that page.</p>
      <Button asChild>
        <Link href="/">Ask a question</Link>
      </Button>
    </div>
  );
}
