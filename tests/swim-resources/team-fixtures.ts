import type { Race } from "@/components/collection/times-data";
import type { StandardSet } from "@/features/swim-resources/types/schema";

export const tiers = ["B", "BB", "A", "AA", "AAA", "AAAA"];
export const sets: StandardSet[] = [
  {
    id: "standard",
    name: "Motivational",
    governingBody: "USA_Swimming",
    category: "motivational",
    standardType: "age-group",
    seasonYears: "2025–2028",
    effectiveDate: "2025-01-01",
    expirationDate: "2028-12-31",
    cuts: Object.fromEntries(
      ["SCY", "LCM"].map((course) => [
        course,
        {
          F: {
            "13-14": {
              [`100_FR_${course}`]: {
                cutsByTier: tiers.map((tierName, index) => ({
                  tierName,
                  timeMs: 100000 - index * 10000,
                  timeDisplay: "",
                })),
              },
            },
          },
        },
      ]),
    ),
  },
];
export function swim(
  id: string,
  time: number,
  overrides: Partial<Race> = {},
): Race {
  return {
    id,
    time,
    athleteId: "one",
    date: "2026-11-01",
    event: "100_FR",
    course: "SCY",
    status: "OK",
    round: "F",
    team: "velocity-swimming",
    gender: "F",
    ageAtSwim: 14,
    official: true,
    relay: false,
    meetId: "meet",
    meet: "Meet",
    ...overrides,
  };
}
