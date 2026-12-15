"use client";

import { lazy, Suspense, type ReactNode } from "react";
import { useAuth } from "@/features/auth/context";
import type { PublicTeamProgress } from "@/features/swimming/domain/team";
import { canAccessToolsPath } from "@/lib/tools-access";
import Hero from "../Hero";
import TeamGoalDetails from "./TeamGoalDetails";

// The homepage never needs to load the roster or standards for guests.
const TeamPage = lazy(() => import("./TeamPage"));

export default function HomeTeam({
  progress,
  children,
}: {
  progress: PublicTeamProgress;
  children?: ReactNode;
}) {
  const { user, loading } = useAuth();
  const verified = !loading && user && canAccessToolsPath("/tools/team", user);
  const summary = (
    <>
      <Hero home progress={progress}>
        {children}
      </Hero>
      <TeamGoalDetails progress={progress} guest={!loading && !verified} />
    </>
  );
  return (
    <section id="team" aria-label="Team">
      {verified ? (
        <Suspense fallback={summary}>
          <TeamPage key={user.uid} homeProgress={progress}>
            {children}
          </TeamPage>
        </Suspense>
      ) : (
        summary
      )}
    </section>
  );
}
