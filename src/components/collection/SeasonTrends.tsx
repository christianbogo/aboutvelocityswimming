"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import type { StandardSet } from "@/features/swim-resources/types/schema";
import { MotivationalRankIcon } from "./MotivationalRankIcon";
import { motivationalRanks } from "./motivational-ranks";
import {
  competitiveGroups,
  seasonTimeline,
  uniqueAthletes,
  type SeasonSnapshot,
  type TeamData,
} from "./team-data";
import s from "./SeasonTrends.module.css";

const number = new Intl.NumberFormat("en-US");
const shortDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const fullDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
type Metric = "points" | "total";

function units(key: Metric, count: number) {
  const unit = key === "points" ? "point" : "ranked event";
  return count === 1 ? unit : `${unit}s`;
}

export default function SeasonTrends({
  data,
  sets,
}: {
  data: TeamData;
  sets: StandardSet[];
}) {
  const [group, setGroup] = useState("");
  const [athlete, setAthlete] = useState("");
  const [metric, setMetric] = useState<Metric>("points");
  const swimmers = useMemo(
    () =>
      uniqueAthletes(
        data.roster.filter(
          (member) => member.athleteId && (!group || member.group === group),
        ),
      ).sort((a, b) => a.name.localeCompare(b.name)),
    [data.roster, group],
  );
  const selected = swimmers.find((member) => member.athleteId === athlete);
  const timeline = useMemo(
    () => seasonTimeline(data, sets, selected ? [selected] : swimmers),
    [data, sets, selected, swimmers],
  );
  const start = Number(data.seasonStart.slice(0, 4));
  const scope = selected?.name ?? (group || "Whole team");

  return (
    <section className={s.section} aria-labelledby="season-trends">
      <div className={s.heading}>
        <h2 id="season-trends">
          Season Trends{" "}
          <small>
            {start}–{String(start + 1).slice(-2)}
          </small>
        </h2>
        <div className={s.filters}>
          <select
            aria-label="Training group"
            value={group}
            onChange={(event) => {
              setGroup(event.target.value);
              setAthlete("");
            }}
          >
            <option value="">All groups</option>
            {competitiveGroups.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
          <select
            aria-label="Athlete"
            value={selected?.athleteId ?? ""}
            disabled={!swimmers.length}
            onChange={(event) => setAthlete(event.target.value)}
          >
            <option value="">All athletes</option>
            {swimmers.map((member) => (
              <option key={member.id} value={member.athleteId!}>
                {member.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      {timeline.at(-1)?.total ? (
        <SeasonReplay
          key={JSON.stringify([data.seasonStart, group, selected?.athleteId])}
          timeline={timeline}
          scope={scope}
          metric={metric}
          onMetric={setMetric}
        />
      ) : (
        <p className={s.empty}>No ranked swims this season.</p>
      )}
    </section>
  );
}

function SeasonReplay({
  timeline,
  scope,
  metric,
  onMetric,
}: {
  timeline: SeasonSnapshot[];
  scope: string;
  metric: Metric;
  onMetric: (metric: Metric) => void;
}) {
  const [position, setPosition] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const last = timeline.length - 1;
  const index = Math.min(position ?? last, last);
  const snapshot = timeline[index];
  const date = fullDate.format(Date.parse(snapshot.date));
  const maximum = useMemo(
    () =>
      Math.max(
        ...timeline.map((frame) => Math.max(...Object.values(frame.counts))),
      ),
    [timeline],
  );

  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(
      () => {
        if (index + 1 >= last) {
          setPlaying(false);
          setPosition(null);
        } else {
          setPosition(index + 1);
        }
      },
      Math.max(300, Math.min(1100, 16000 / last)),
    );
    return () => window.clearTimeout(timer);
  }, [playing, index, last]);

  function seek(next: number) {
    setPlaying(false);
    setPosition(next === last ? null : next);
  }

  const action = playing ? "Pause" : index === last ? "Replay" : "Play";
  return (
    <div className={s.panel}>
      <div className={s.charts}>
        <div className={s.history}>
          <div className={s.metrics} role="group" aria-label="Season chart">
            {(["points", "total"] as const).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={metric === key}
                onClick={() => onMetric(key)}
              >
                <strong>{number.format(snapshot[key])}</strong>{" "}
                {units(key, snapshot[key])}
              </button>
            ))}
          </div>
          <SeasonChart
            timeline={timeline}
            metric={metric}
            index={index}
            scope={scope}
            onSeek={seek}
          />
        </div>
        <figure
          className={s.bars}
          aria-label={`${scope} rank counts on ${date}`}
        >
          {motivationalRanks.map(({ name, tier, color }) => (
            <div key={tier} className={s.bar}>
              <span>
                <MotivationalRankIcon tier={tier} size={19} decorative />
                {name}
              </span>
              <div className={s.track}>
                <div
                  style={{
                    width: `${(100 * snapshot.counts[tier]) / maximum}%`,
                    backgroundColor: color,
                  }}
                />
              </div>
              <strong>{number.format(snapshot.counts[tier])}</strong>
            </div>
          ))}
        </figure>
      </div>
      {last > 0 ? (
        <div className={s.controls}>
          <button
            type="button"
            className={s.play}
            aria-label={`${action} season`}
            onClick={() => {
              if (index === last) setPosition(0);
              setPlaying(!playing);
            }}
          >
            {playing ? (
              <Pause size={14} fill="currentColor" />
            ) : (
              <Play size={14} fill="currentColor" />
            )}
            <span>{action}</span>
          </button>
          <input
            type="range"
            min={0}
            max={last}
            value={index}
            aria-label="Season date"
            aria-valuetext={`${date}, ${number.format(snapshot.points)} ${units("points", snapshot.points)}, ${number.format(snapshot.total)} ${units("total", snapshot.total)}`}
            onChange={(event) => seek(Number(event.target.value))}
          />
          <div className={s.date}>
            <button
              type="button"
              aria-label="Previous date"
              disabled={index === 0}
              onClick={() => seek(index - 1)}
            >
              <ChevronLeft size={17} />
            </button>
            <time dateTime={snapshot.date}>{date}</time>
            <button
              type="button"
              aria-label="Next date"
              disabled={index === last}
              onClick={() => seek(index + 1)}
            >
              <ChevronRight size={17} />
            </button>
          </div>
        </div>
      ) : (
        <time className={s.singleDate} dateTime={snapshot.date}>
          {date}
        </time>
      )}
    </div>
  );
}

function SeasonChart({
  timeline,
  metric,
  index,
  scope,
  onSeek,
}: {
  timeline: SeasonSnapshot[];
  metric: Metric;
  index: number;
  scope: string;
  onSeek: (index: number) => void;
}) {
  const gradient = useId();
  const first = Date.parse(timeline[0].date);
  const latest = timeline[timeline.length - 1];
  const duration = Date.parse(latest.date) - first;
  const peak = latest[metric];
  const unit = Math.pow(10, Math.floor(Math.log10(peak / 4)));
  const step = Math.max(1, Math.ceil(peak / 4 / unit) * unit);
  const intervals = Math.ceil(peak / step);
  const ceiling = step * intervals;
  const x = timeline.map(({ date }) =>
    duration ? ((Date.parse(date) - first) / duration) * 100 : 50,
  );
  const y = (value: number) => 100 - (100 * value) / ceiling;
  const selected = timeline[index];
  const metricName = metric === "points" ? "rank points" : "ranked events";
  const ticks =
    duration === 0
      ? [0.5]
      : duration < 4 * 86400000
        ? [0, 1]
        : [0, 0.25, 0.5, 0.75, 1];

  // Keep the line flat between swims. A promotion takes effect on the swim date.
  function path(values: number[]) {
    return values
      .map((value, i) => (i ? `H${x[i]}V${y(value)}` : `M${x[i]} ${y(value)}`))
      .join("");
  }
  const line = path(timeline.map((frame) => frame[metric]));
  const baseline = "V100H0Z";
  const layers =
    metric === "total"
      ? motivationalRanks
          .map((rank, i) => ({
            color: rank.color,
            d:
              path(
                timeline.map(({ counts }) =>
                  motivationalRanks
                    .slice(0, i + 1)
                    .reduce((sum, { tier }) => sum + counts[tier], 0),
                ),
              ) + baseline,
          }))
          .reverse()
      : [];

  return (
    <div
      className={s.plot}
      role="img"
      aria-label={`${scope} ${metricName} from ${fullDate.format(first)} to ${fullDate.format(first + duration)}. ${number.format(selected[metric])} on ${fullDate.format(Date.parse(selected.date))}.`}
      onClick={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        const target = ((event.clientX - bounds.left) / bounds.width) * 100;
        onSeek(
          x.reduce(
            (closest, value, i) =>
              Math.abs(value - target) < Math.abs(x[closest] - target)
                ? i
                : closest,
            0,
          ),
        );
      }}
    >
      {Array.from({ length: intervals + 1 }, (_, i) => (
        <div
          key={i}
          className={s.gridLine}
          style={{ bottom: `${(100 * i) / intervals}%` }}
        >
          <span>{number.format(i * step)}</span>
        </div>
      ))}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {metric === "points" ? (
          <>
            <defs>
              <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="var(--accent)" stopOpacity="0.23" />
                <stop offset="1" stopColor="var(--accent)" stopOpacity="0.03" />
              </linearGradient>
            </defs>
            <path d={line + baseline} fill={`url(#${gradient})`} />
            <path
              d={line}
              stroke="var(--accent)"
              strokeWidth="2.5"
              fill="none"
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
          </>
        ) : (
          layers.map(({ color, d }) => <path key={color} d={d} fill={color} />)
        )}
      </svg>
      <div className={s.future} style={{ left: `${x[index]}%` }} />
      <span
        className={s.marker}
        style={{ left: `${x[index]}%`, top: `${y(selected[metric])}%` }}
      />
      <div className={s.dates}>
        {ticks.map((tick) => (
          <span key={tick} style={{ left: `${tick * 100}%` }}>
            {shortDate.format(first + tick * duration)}
          </span>
        ))}
      </div>
    </div>
  );
}
