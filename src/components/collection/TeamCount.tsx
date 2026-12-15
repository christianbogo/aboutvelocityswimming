"use client";

import { useEffect, useRef } from "react";
import styles from "./TeamCount.module.css";

const number = new Intl.NumberFormat("en-US");
const durationMs = 1100;

// One observer and animation frame for the bar, total and all six ranks.
export function useTeamCountAnimation() {
  const countsRef = useRef<HTMLDListElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const counts =
      countsRef.current?.querySelectorAll<HTMLSpanElement>("[data-team-count]");
    if (!counts?.length || typeof IntersectionObserver === "undefined") return;
    const fill = fillRef.current;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    // Keep already-visible numbers steady on hydration or a direct link.
    if (
      motion.matches ||
      counts[0].getBoundingClientRect().top < window.innerHeight
    )
      return;

    const draw = (fraction: number) => {
      if (fill)
        fill.style.transform = fraction === 1 ? "" : `scaleX(${fraction})`;
      counts.forEach((digits) => {
        const value = Number(digits.dataset.teamCount);
        const text =
          fraction === 1 || !value
            ? ""
            : number.format(Math.round(value * fraction));
        if (digits.textContent !== text) digits.textContent = text;
      });
    };

    let frame: number;
    let start: number | undefined;
    const tick = (now: number) => {
      start ??= now;
      const progress = Math.min(1, (now - start) / durationMs);
      draw(1 - (1 - progress) ** 2);
      if (progress < 1) frame = requestAnimationFrame(tick);
      else motion.removeEventListener("change", finish);
    };

    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      frame = requestAnimationFrame(tick);
    });
    function finish() {
      observer.disconnect();
      cancelAnimationFrame(frame);
      motion.removeEventListener("change", finish);
      draw(1);
    }

    draw(0);
    observer.observe(counts[0]);
    motion.addEventListener("change", finish);
    return finish;
  }, []);

  return { countsRef, fillRef };
}

export default function TeamCount({ value }: { value: number }) {
  // The real value stays in the accessibility tree and reserves the final width.
  return (
    <span className={styles.count}>
      <span
        className={styles.digits}
        data-team-count={value}
        aria-hidden="true"
      />
      <span>{number.format(value)}</span>
    </span>
  );
}
