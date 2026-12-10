"use client";

import { Suspense } from "react";
import TimeStandards, {
  TimeStandardsSkeleton,
  useTimeStandardsSelection,
} from "./TimeStandards";
import { useStandards } from "./use-standards";
import s from "./StandardsPage.module.css";

function StandardsHeading() {
  return <h1 className="sr-only">Time standards</h1>;
}

export function StandardsSkeleton() {
  return (
    <main className={s.page} data-standards-page="" aria-busy="true">
      <div className={s.content}>
        <StandardsHeading />
        <TimeStandardsSkeleton />
      </div>
    </main>
  );
}

export default function StandardsPage() {
  return (
    <Suspense fallback={<StandardsSkeleton />}>
      <StandardsContent />
    </Suspense>
  );
}

function StandardsContent() {
  const standards = useStandards(true, true, true);
  const selection = useTimeStandardsSelection(standards.sets);
  return (
    <main className={s.page} data-standards-page="">
      <div className={s.content}>
        <StandardsHeading />
        <TimeStandards query={standards} state={selection} />
      </div>
    </main>
  );
}
