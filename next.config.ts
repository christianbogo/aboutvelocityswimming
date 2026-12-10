import type { NextConfig } from "next";
import {
  PHASE_DEVELOPMENT_SERVER,
  PHASE_PRODUCTION_BUILD,
} from "next/constants";

export default function nextConfig(phase: string): NextConfig {
  // The build wrapper creates one identity for every Next build worker.
  // Generating a UUID here is unsafe: Next evaluates this config more than once.
  const version =
    phase === PHASE_DEVELOPMENT_SERVER
      ? "development"
      : (process.env.VELOCITY_BUILD_ID ?? "development");
  return {
    async redirects() {
      // Config redirects run before the Tools authentication proxy, so existing
      // public-page bookmarks also work for visitors who are signed out.
      return [
        { source: "/tools/records", destination: "/records", permanent: true },
        { source: "/tools/masters", destination: "/records?team=masters", permanent: true },
        { source: "/tools/standards", destination: "/standards", permanent: true },
        {
          source: "/tools/swim-resources/standards/:kind(usa|champ)",
          destination: "/standards",
          permanent: true,
        },
        {
          source: "/tools/times",
          has: [{ type: "query", key: "view", value: "records" }],
          destination: "/records",
          permanent: true,
        },
        {
          source: "/tools/times",
          has: [{ type: "query", key: "view", value: "standards" }],
          destination: "/standards",
          permanent: true,
        },
      ];
    },
    async headers() {
      return [
        {
          // Only generated, content-hashed photos are immutable. Originals may change.
          source: "/assets/photos/optimized/:path*",
          headers: [
            {
              key: "Cache-Control",
              value: "public, max-age=31536000, immutable",
            },
          ],
        },
      ];
    },
    env: { NEXT_PUBLIC_VELOCITY_BUILD_ID: version },
    generateBuildId: async () => {
      // Unlike next typegen, a real build invokes this callback.
      if (phase === PHASE_PRODUCTION_BUILD && !process.env.VELOCITY_BUILD_ID) {
        throw new Error(
          "Use npm run build so all build workers share one website version.",
        );
      }
      return version;
    },
    // Required by the schedule calendar: bundling Temporal breaks node-ical.
    serverExternalPackages: ["node-ical"],
    distDir:
      process.env.VELOCITY_TEST_BUILD === "true"
        ? ".next-velocity-test"
        : ".next",
    // Local evidence, exports and credentials must never enter a frontend release.
    outputFileTracingExcludes: {
      "/*": [
        "./backups/**/*",
        "./db_*.json",
        "./export.csv",
        "./scripts/**/serviceAccountKey*.json",
        "./.env*",
        "./supabase/.env*",
        "./scripts/legacy-firebase/**/*",
        "./firebase/**/*",
        "./assets/photos/**/*",
      ],
    },
  };
}
