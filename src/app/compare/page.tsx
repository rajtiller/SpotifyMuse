import type { Metadata } from "next";
import { CompareTool } from "@/components/compare-tool";

export const metadata: Metadata = { title: "Compare" };

export default function ComparePage() {
  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Compare</h1>
        <p className="mt-1 text-muted-foreground">Put artists or songs side by side.</p>
      </div>
      <CompareTool />
    </div>
  );
}
