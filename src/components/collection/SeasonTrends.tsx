"use client";

import { useId, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { StandardSet } from "@/features/swim-resources/types/schema";
import { MotivationalRankIcon } from "./MotivationalRankIcon";
import { motivationalRanks } from "./motivational-ranks";
import { pointsForRank } from "./rank-points";
import {
  competitiveGroups,
  seasonTimeline,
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

function gainAt(timeline: SeasonSnapshot[], index: number, metric: Metric) {
  return timeline[index][metric] - (timeline[index - 1]?.[metric] ?? 0);
}

export default function SeasonTrends({
  data,
  sets,
  allowGroups = true,
}: {
  data: TeamData;
  sets: StandardSet[];
  allowGroups?: boolean;
}) {
  const [selectedGroup, setGroup] = useState("");
  const group = allowGroups ? selectedGroup : "";
  const timeline = useMemo(
    () =>
      seasonTimeline(
        data,
        sets,
        group
          ? data.roster.filter((member) => member.group === group)
          : data.roster,
      ),
    [data, sets, group],
  );
  return (
    <SeasonView
      seasonStart={data.seasonStart}
      timeline={timeline}
      group={group}
      onGroupChange={allowGroups ? setGroup : undefined}
    />
  );
}

export function SeasonView({
  seasonStart,
  timeline,
  group = "",
  onGroupChange,
}: {
  seasonStart: string;
  timeline: SeasonSnapshot[];
  group?: string;
  onGroupChange?: (group: string) => void;
}) {
  const [metric, setMetric] = useState<Metric>("points");
  const start = Number(seasonStart.slice(0, 4));

  return (
    <section className={s.section} aria-labelledby="season-trends">
      <div className={s.heading}>
        <h2 id="season-trends">
          Season Trends{" "}
          <small>
            {start}–{String(start + 1).slice(-2)}
          </small>
        </h2>
        {onGroupChange && (
          <select
            aria-label="Training group"
            value={group}
            onChange={(event) => onGroupChange(event.target.value)}
          >
            <option value="">All groups</option>
            {competitiveGroups.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        )}
      </div>
      {onGroupChange && (
        <p className={s.explanation}>
          Velocity counts each swimmer’s highest rank this season in each event
          and course. When a swimmer moves up a rank, the team earns the
          difference in points.
        </p>
      )}
      {timeline.at(-1)?.total ? (
        <SeasonStandings
          key={seasonStart + group}
          timeline={timeline}
          scope={group || "Whole team"}
          metric={metric}
          onMetric={setMetric}
        />
      ) : (
        <p className={s.empty}>No ranked swims this season.</p>
      )}
    </section>
  );
}

function SeasonStandings({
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
  const [preview, setPreview] = useState<number | null>(null);
  const tooltipId = useId();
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

  function seek(next: number) {
    setPosition(next === last ? null : next);
    setPreview(next);
  }

  return (
    <div
      className={s.panel}
      onBlur={() => setPreview(null)}
      onKeyDown={(event) => {
        if (event.key === "Escape") setPreview(null);
      }}
    >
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
            preview={preview}
            onPreview={setPreview}
            tooltipId={tooltipId}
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
              <span className={s.weight}>
                {pointsForRank(tier)} {pointsForRank(tier) === 1 ? "pt" : "pts"}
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
          <input
            type="range"
            min={0}
            max={last}
            value={index}
            aria-label="Season date"
            aria-valuetext={`${date}, ${number.format(snapshot.points)} ${units("points", snapshot.points)}, ${number.format(snapshot.total)} ${units("total", snapshot.total)}`}
            aria-describedby={
              preview === index && gainAt(timeline, index, metric) > 0
                ? tooltipId
                : undefined
            }
            onFocus={() => setPreview(index)}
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
        <p className={s.singleDate}>
          <time dateTime={snapshot.date}>{date}</time>
          {snapshot.meets[metric].length > 0 &&
            ` · ${snapshot.meets[metric].join(", ")}`}
        </p>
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
  preview,
  onPreview,
  tooltipId,
}: {
  timeline: SeasonSnapshot[];
  metric: Metric;
  index: number;
  scope: string;
  onSeek: (index: number) => void;
  preview: number | null;
  onPreview: (index: number | null) => void;
  tooltipId: string;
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
  const gain = (i: number) => gainAt(timeline, i, metric);
  const increases = timeline.flatMap((_, i) => (gain(i) > 0 ? [i] : []));
  const targetWidth = 12;
  const targetPadding = 7;
  const active =
    preview !== null && timeline[preview] && gain(preview) > 0 ? preview : null;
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
      tabIndex={-1}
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
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        role="img"
        aria-label={`${scope} ${metricName} from ${fullDate.format(first)} to ${fullDate.format(first + duration)}. ${number.format(selected[metric])} on ${fullDate.format(Date.parse(selected.date))}.`}
      >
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
      {increases.map((i, position) => {
        const frame = timeline[i];
        const prev = increases[position - 1];
        const next = increases[position + 1];
        // Consecutive meet days can be less than two pixels apart horizontally.
        // Split adjacent touch targets vertically at the lower third of each rise.
        const rise = (100 * gain(i)) / ceiling;
        const above =
          next != null && x[next] - x[i] < targetWidth
            ? Math.min(targetPadding, (100 * gain(next)) / ceiling / 3)
            : targetPadding;
        const below =
          prev != null && x[i] - x[prev] < targetWidth
            ? -Math.min(targetPadding, rise / 3)
            : targetPadding;
        const height = rise + above + below;
        return (
          <span
            key={frame.date}
            data-meet-gain={frame.date}
            className={s.gain}
            aria-hidden="true"
            data-active={active === i}
            style={{
              left: `${x[i]}%`,
              width: `min(24px, ${targetWidth}%)`,
              top: `${y(frame[metric]) - above}%`,
              height: `${height}%`,
            }}
            onMouseEnter={() => onPreview(i)}
            onMouseLeave={() => onPreview(null)}
            onClick={(event) => {
              event.stopPropagation();
              onSeek(i);
            }}
          >
            <span style={{ top: `${(100 * above) / height}%` }} />
          </span>
        );
      })}
      {active !== null && (
        <div
          id={tooltipId}
          role="tooltip"
          className={s.tooltip}
          style={{
            left: `clamp(0px, ${x[active]}% - var(--width) / 2, 100% - var(--width))`,
            top: `${y(timeline[active][metric])}%`,
            transform:
              y(timeline[active][metric]) < 45
                ? "translateY(12px)"
                : "translateY(calc(-100% - 12px))",
          }}
        >
          <span>
            {fullDate.format(Date.parse(timeline[active].date))} · +
            {number.format(gain(active))} {units(metric, gain(active))}
          </span>
          {timeline[active].meets[metric].map((meet) => (
            <strong key={meet}>{meet}</strong>
          ))}
        </div>
      )}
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
