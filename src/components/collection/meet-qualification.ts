import { isCalendarDate } from "@/features/swim-resources/lib/domain/date";
import type { Race } from "@/features/swimming/domain/times";
import { buildMeetReport, coachToday } from "@/lib/coach/calculate";
import type {
  AthleteAssessment,
  CoachSwim,
  Gender,
  MeetDefinition,
} from "@/lib/coach/types";
import { eligibleTeamRace } from "./team-data";

/** Preserve the local race day even if a timestamp's offset crosses midnight. */
function raceDay(value: string) {
  const day = value.slice(0, 10);
  if (!isCalendarDate(day)) return null;
  if (
    value !== day &&
    (!/[T ]/.test(value[10]) || !Number.isFinite(Date.parse(value)))
  )
    return null;
  return day;
}

function validAge(age?: number | null): age is number {
  return age != null && Number.isInteger(age) && age > 0 && age <= 99;
}

function subtractYears(day: string, years: number) {
  const date = new Date(day);
  const month = date.getUTCMonth();
  date.setUTCFullYear(date.getUTCFullYear() - years);
  // PostgreSQL clamps February 29 to February 28 in non-leap years.
  if (date.getUTCMonth() !== month) date.setUTCDate(0);
  return date.getTime();
}

function ageOn(day: string, birth: number) {
  const date = new Date(birth).toISOString().slice(0, 10);
  return (
    Number(day.slice(0, 4)) -
    Number(date.slice(0, 4)) -
    Number(day.slice(5) < date.slice(5))
  );
}

/** Match Coach's age bounds. Recorded ages can refer to day one or race day. */
function meetAge(day: string, history: Race[], ageAtMeet?: number) {
  if (validAge(ageAtMeet))
    return { age: ageAtMeet, ageMin: ageAtMeet, ageMax: ageAtMeet };

  let earliest = -Infinity;
  let latest = Infinity;
  for (const { ageAtSwim, meetStartDate, meetEndDate, date } of history) {
    if (
      !validAge(ageAtSwim) ||
      !isCalendarDate(meetStartDate) ||
      !isCalendarDate(meetEndDate) ||
      meetStartDate > date ||
      date > meetEndDate
    )
      continue;
    const lower = subtractYears(meetStartDate, ageAtSwim + 1) + 86_400_000;
    earliest = Math.max(earliest, lower);
    latest = Math.min(latest, subtractYears(date, ageAtSwim));
  }
  if (earliest > latest || latest > Date.parse(day))
    return { age: null, ageMin: null, ageMax: null };

  const ageMin = ageOn(day, latest);
  const ageMax = ageOn(day, earliest);
  return { age: ageMin === ageMax ? ageMin : null, ageMin, ageMax };
}

/** Assess one swimmer using the complete Times history, without a Coach roster. */
export function assessTimesMeet(
  meet: MeetDefinition,
  athlete: { id: string; name: string },
  races: Race[],
  today = coachToday(),
  ageAtMeet?: number,
): AthleteAssessment {
  const history: (Race & { gender: Gender })[] = [];
  for (const race of races) {
    const { gender, relayLeg } = race;
    if (
      !athlete.id ||
      race.athleteId !== athlete.id ||
      !eligibleTeamRace(race) ||
      race.moderationInherited ||
      race.official === false ||
      race.resultType === "relay" ||
      (relayLeg != null &&
        (relayLeg !== 1 || race.resultOrigin !== "relay_leadoff")) ||
      (gender !== "M" && gender !== "F") ||
      !["SCY", "SCM", "LCM"].includes(race.course) ||
      !/^[1-9]\d*_(FR|BK|BR|FL|IM)$/.test(race.event)
    )
      continue;
    const date = raceDay(race.date);
    if (date && date <= today) history.push({ ...race, gender, date });
  }
  const categories = new Set(history.map((race) => race.gender));
  const swims: CoachSwim[] = history.map((race) => ({
    id: race.id,
    athleteId: race.athleteId,
    eventCode: `${race.event}_${race.course}`,
    gender: race.gender,
    timeMs: race.time,
    date: race.date,
    meetName: race.meet,
    officialAssumed: race.official == null,
    sourceUrl: null,
  }));
  const report = buildMeetReport(
    meet,
    {
      athletes: [
        {
          id: athlete.id,
          athleteId: athlete.id,
          name: athlete.name,
          group: "",
          gender: categories.size === 1 ? history[0].gender : null,
          ...meetAge(meet.startDate, history, ageAtMeet),
        },
      ],
      swims,
      // Coach applies each window independently, including alternate distances.
      exclusionSwims: swims,
      latestSwimDate: null,
    },
    today,
  );
  return report.athletes[0];
}
