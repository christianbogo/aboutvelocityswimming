import { eventLabel } from "@/components/collection/times-data";

/** Compact display name; the full athlete name remains available to callers. */
export function shortAthleteName(name: string): string {
  const normalized = name.trim().replace(/\s+/g, " ");
  const comma = normalized.indexOf(",");
  const parts = normalized.split(" ");
  const given = comma >= 0 ? normalized.slice(comma + 1).trim().split(" ")[0] : parts[0];
  const surname = comma >= 0 ? normalized.slice(0, comma).trim().split(" ").at(-1) : parts.length > 1 ? parts.at(-1) : "";
  if (!given || !surname) return given || normalized.replace(/,/g, "").trim();
  return `${given} ${Array.from(surname)[0].toLocaleUpperCase()}.`;
}

/** Whole hundreds use one unit per hundred; other distances stay literal. */
export function shorthandEventLabel(event: string): string {
  const match = /^([1-9]\d*)_(FR|BK|BR|FL|IM)$/.exec(event);
  if (!match) return eventLabel(event);
  const distance = Number(match[1]);
  return `${distance % 100 === 0 ? distance / 100 : distance}${match[2]}`;
}
