"use client";

import type { RecordKind } from "@/lib/results/types";
import s from "./DataManager.module.css";

type Option = readonly [string, string];
type Filter = {
  key: string;
  label: string;
  options?: readonly Option[];
  type?: "text" | "date" | "number";
  placeholder?: string;
};

const gender: Filter = {
  key: "gender",
  label: "Gender",
  options: [
    ["F", "Female"],
    ["M", "Male"],
    ["X", "Mixed"],
  ],
};
const course: Filter = {
  key: "course",
  label: "Course",
  options: [
    ["SCY", "Short course yards"],
    ["LCM", "Long course meters"],
    ["SCM", "Short course meters"],
  ],
};
const dates: Filter[] = [
  { key: "startDate", label: "From date", type: "date" },
  { key: "endDate", label: "Through date", type: "date" },
];
const raceFilters: Filter[] = [
  course,
  gender,
  {
    key: "stroke",
    label: "Stroke",
    options: [
      ["FR", "Freestyle"],
      ["BK", "Backstroke"],
      ["BR", "Breaststroke"],
      ["FL", "Butterfly"],
      ["IM", "Medley"],
    ],
  },
  {
    key: "distance",
    label: "Distance",
    options: [25, 50, 100, 200, 400, 500, 800, 1000, 1500, 1650].map(
      (value) => [String(value), String(value)] as const,
    ),
  },
  {
    key: "round",
    label: "Round",
    options: [
      ["F", "Finals"],
      ["P", "Prelims"],
      ["S", "Semifinals"],
      ["TT", "Time trial"],
    ],
  },
  {
    key: "status",
    label: "Result status",
    options: [
      ["OK", "Timed result"],
      ["DQ", "Disqualified"],
      ["DFS", "Declared false start"],
      ["NS", "No show"],
      ["DNF", "Did not finish"],
      ["SCR", "Scratched"],
    ],
  },
  {
    key: "official",
    label: "Official status",
    options: [
      ["true", "Official"],
      ["false", "Unofficial"],
    ],
  },
  ...dates,
];
const filtersByKind: Record<RecordKind, Filter[]> = {
  swim: raceFilters,
  relay: raceFilters.map((filter) =>
    filter.key === "stroke"
      ? {
          ...filter,
          options: [
            ["FR", "Freestyle"],
            ["IM", "Medley"],
          ],
        }
      : filter.key === "distance"
        ? {
            ...filter,
            options: [100, 200, 400, 800].map(
              (value) => [String(value), String(value)] as const,
            ),
          }
        : filter,
  ),
  athlete: [
    gender,
    {
      key: "status",
      label: "Roster status",
      options: [
        ["active", "Active"],
        ["inactive", "Inactive"],
        ["taking_break", "Taking a break"],
        ["alumni", "Alumni"],
      ],
    },
    {
      key: "birthYear",
      label: "Birth year",
      type: "number",
      placeholder: "Any year",
    },
    {
      key: "hasBirthday",
      label: "Birthday",
      options: [
        ["true", "Recorded"],
        ["false", "Missing"],
      ],
    },
  ],
  meet: [
    { key: "location", label: "Location", placeholder: "Any location" },
    ...dates,
    {
      key: "hasSanction",
      label: "Sanction number",
      options: [
        ["true", "Recorded"],
        ["false", "Missing"],
      ],
    },
  ],
  standard: [
    {
      key: "category",
      label: "Standard category",
      options: [
        ["motivational", "Motivational"],
        ["championship", "Championship"],
      ],
    },
    {
      key: "governingBody",
      label: "Governing body",
      placeholder: "Any organization",
    },
    { key: "seasonYears", label: "Season years", placeholder: "Any season" },
    course,
    gender,
    {
      key: "validity",
      label: "Validity",
      options: [
        ["current", "Current"],
        ["upcoming", "Upcoming"],
        ["expired", "Expired"],
      ],
    },
  ],
};

export default function RecordFilters({
  kind,
  values,
  onChange,
}: {
  kind: RecordKind;
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
}) {
  return (
    <div className={s.filters} role="group" aria-label="Record filters">
      {filtersByKind[kind].map(({ key, label, options, type, placeholder }) => (
        <label key={key}>
          {label}
          {options ? (
            <select
              value={values[key] ?? ""}
              onChange={(event) => onChange(key, event.target.value)}
            >
              <option value="">All</option>
              {options.map(([value, title]) => (
                <option key={value} value={value}>
                  {title}
                </option>
              ))}
            </select>
          ) : (
            <input
              type={type ?? "text"}
              placeholder={placeholder}
              value={values[key] ?? ""}
              min={
                type === "number"
                  ? 1900
                  : key === "endDate"
                    ? values.startDate
                    : undefined
              }
              max={key === "startDate" ? values.endDate : undefined}
              step={type === "number" ? 1 : undefined}
              onChange={(event) => onChange(key, event.target.value)}
            />
          )}
        </label>
      ))}
    </div>
  );
}
