"use client";

import Link from "next/link";
import { ChevronDown, Pause, Play } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { StandardSet } from "@/features/swim-resources/types/schema";
import type { buildTeamOverview } from "./team-data";
import { athleteHref, Counts, SwimList } from "./TeamReportParts";
import s from "./TeamHighlights.module.css";

type Props = {
  leaders: ReturnType<typeof buildTeamOverview>["leaders"];
  sets: StandardSet[];
};

const msPerPixel = 50;

function shuffledPlaces(length: number) {
  const places = Array.from({ length }, (_, i) => i);
  for (let i = length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [places[i], places[j]] = [places[j], places[i]];
  }
  return places;
}

export default function TeamHighlights({ leaders, sets }: Props) {
  return (
    <section aria-labelledby="team-highlights" className={s.section}>
      <HighlightsRow key={leaders.length} leaders={leaders} sets={sets} />
    </section>
  );
}

function HighlightsRow({ leaders, sets }: Props) {
  const [places, setPlaces] = useState(() => shuffledPlaces(leaders.length));
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [visible, setVisible] = useState(false);
  const [step, setStep] = useState(0);
  const viewport = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const row = viewport.current;
    if (!row) return;

    const scrollCards = (event: WheelEvent) => {
      if (
        !event.cancelable ||
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        Math.abs(event.deltaX) >= Math.abs(event.deltaY)
      )
        return;

      const unit =
        event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
            ? row.clientWidth
            : 1;
      const start = row.scrollLeft;
      const end = row.scrollWidth - row.clientWidth;
      row.scrollLeft = Math.max(0, Math.min(end, start + event.deltaY * unit));
      // Only intercept scrolling when the cards can move in this direction.
      if (row.scrollLeft !== start) event.preventDefault();
    };

    row.addEventListener("wheel", scrollCards, { passive: false });
    return () => row.removeEventListener("wheel", scrollCards);
  }, []);

  useEffect(() => {
    const row = viewport.current;
    if (!row || leaders.length < 2 || !row.animate) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const measure = () => {
      const cards = row.firstElementChild!.children;
      const width =
        cards[1].getBoundingClientRect().left -
        cards[0].getBoundingClientRect().left;
      // The remaining cards must fill the viewport while the first wraps.
      setStep(
        !motion.matches && width * (leaders.length - 1) >= row.clientWidth
          ? width
          : 0,
      );
    };
    const resize = new ResizeObserver(measure);
    const visibility = new IntersectionObserver(([entry]) =>
      setVisible(entry.isIntersecting),
    );
    resize.observe(row);
    visibility.observe(row);
    motion.addEventListener("change", measure);
    return () => {
      resize.disconnect();
      visibility.disconnect();
      motion.removeEventListener("change", measure);
    };
  }, [leaders.length]);

  useLayoutEffect(() => {
    const row = viewport.current;
    if (!row || !visible || !step || paused || hovered) return;

    // Animate a single card at a time. Move the departed card to the end
    // without duplicating links or controls. Hand off to native scroll on pause.
    const offset = Math.max(0, row.scrollLeft);
    const skipped = Math.floor(offset / step);
    if (skipped) {
      row.scrollLeft = offset % step;
      setPlaces([...places.slice(skipped), ...places.slice(0, skipped)]);
      return;
    }
    const animation = row.firstElementChild!.animate(
      [{ transform: "translateX(0)" }, { transform: `translateX(-${step}px)` }],
      { duration: step * msPerPixel, fill: "forwards" },
    );
    animation.currentTime = offset * msPerPixel;
    row.scrollLeft = 0;
    animation.onfinish = () => {
      setPlaces(([first, ...rest]) => [...rest, first]);
    };
    return () => {
      const distance = Number(animation.currentTime) / msPerPixel;
      animation.onfinish = null;
      animation.cancel();
      row.scrollLeft += distance % step;
    };
  }, [places, visible, step, paused, hovered]);

  return (
    <>
      <div className={s.heading}>
        <h2 id="team-highlights">Athlete Highlights</h2>
        {step > 0 && (
          <button
            type="button"
            aria-label={paused ? "Resume highlights" : "Pause highlights"}
            onClick={() => setPaused(!paused)}
          >
            {paused ? <Play size={14} /> : <Pause size={14} />}
            {paused ? "Resume" : "Pause"}
          </button>
        )}
      </div>
      {!leaders.length ? (
        <p className={s.empty}>No swims for linked competitive athletes yet.</p>
      ) : (
        <div
          className={s.viewport}
          ref={viewport}
          onPointerEnter={(event) => setHovered(event.pointerType === "mouse")}
          onPointerLeave={() => setHovered(false)}
          onTouchStart={() => setPaused(true)}
          onFocus={({ target }) => {
            setPaused(true);
            if (target.matches(":focus-visible")) {
              // Reveal the full card after its transform becomes native scroll.
              requestAnimationFrame(() =>
                target.closest("article")?.scrollIntoView({
                  inline: "nearest",
                  block: "nearest",
                }),
              );
            }
          }}
        >
          <div className={s.track}>
            {places.map((place) => (
              <HighlightCard
                key={leaders[place].id}
                athlete={leaders[place]}
                place={place}
                sets={sets}
              />
            ))}
          </div>
        </div>
      )}
    </>
  );
}

const HighlightCard = memo(function HighlightCard({
  athlete,
  place,
  sets,
}: {
  athlete: Props["leaders"][number];
  place: number;
  sets: StandardSet[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <article className={s.card}>
      <div className={s.identity}>
        <span className={s.place}>#{place + 1}</span>
        <div>
          <Link href={athleteHref(athlete.athleteId!)}>{athlete.name}</Link>
          <small>{athlete.group}</small>
        </div>
      </div>
      <div className={s.ranks}>
        <Counts counts={athlete.counts} />
      </div>
      <SwimList
        races={athlete.highlights.slice(0, 3).map(({ event }) => event.race)}
        sets={sets}
      />
      <details
        className={s.expand}
        onToggle={(event) => setOpen(event.currentTarget.open)}
      >
        <summary>
          All event bests <ChevronDown size={15} />
        </summary>
        {open && <SwimList races={athlete.bests} sets={sets} />}
      </details>
    </article>
  );
});
