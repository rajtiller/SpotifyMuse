import { Suspense } from "react";
import { AskExperience } from "@/components/ask-experience";

export default function Home() {
  return (
    <Suspense>
      <AskExperience />
    </Suspense>
  );
}
