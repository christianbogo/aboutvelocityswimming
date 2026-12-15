import { mastersResultDate as raceDateLabel } from "@/features/swimming/domain/masters-records";

export { raceDateLabel };

type DatedResult = Parameters<typeof raceDateLabel>[0];

const shortDate = new Intl.DateTimeFormat("en-US", {
  month: "numeric",
  day: "numeric",
  year: "2-digit",
  timeZone: "UTC",
});

export function raceDateKey(race: DatedResult) {
  return race.datePrecision === "meet"
    ? `${(race.meetStartDate || race.date).slice(0, 10)}/${race.meetEndDate?.slice(0, 10) ?? ""}`
    : race.date.slice(0, 10);
}

export default function RaceDate({
  race,
  compact,
}: {
  race: DatedResult;
  compact?: boolean;
}) {
  // A range cannot be represented by a single HTML time value.
  if (race.datePrecision === "meet") return <span>{raceDateLabel(race)}</span>;
  const day = race.date.slice(0, 10);
  const date = new Date(`${day}T12:00:00Z`);
  if (!Number.isFinite(date.valueOf())) return <>Date unavailable</>;
  return (
    <time dateTime={day}>
      {compact ? shortDate.format(date) : raceDateLabel(race)}
    </time>
  );
}
