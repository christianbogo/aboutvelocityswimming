import { TimesHighlightsSkeleton } from "./TimesHighlights";
import { SkeletonStatus, SkeletonText } from "./LoadingSkeleton";
import { strokeColumns, compareEvents, eventColumn } from "./event-layout";
import { timesEvents } from "@/features/swimming/domain/times";
import type { MyTimesEvent } from "@/features/swimming/domain/times-query";
import grid from "./TimeStandards.module.css";
import times from "./TimesDatabase.module.css";
import loading from "./TimesLoading.module.css";
import s from "./MyTimes.module.css";
import selection from "./TimesSelectionDropdown.module.css";
import { bestsCourses, courseNames } from "./times-courses";

export function MyTimesPageSkeleton() {
  return (
    <main className={times.page} aria-busy="true">
      <div className={`${times.content} ${times.myTimesContent}`}>
        <section
          className={`${grid.page} ${s.page}`}
          aria-label="Times"
          aria-busy="true"
        >
          <MyTimesSkeleton />
        </section>
      </div>
    </main>
  );
}

export default function MyTimesSkeleton({
  view = "highlights",
  course = "ALL",
  events,
  full = true,
}: {
  view?: "highlights" | "bests-grid" | "history" | "race" | "meet-analysis";
  course?: string;
  events?: MyTimesEvent[];
  full?: boolean;
}) {
  const eventKeys = (
    events?.map(({ event }) => event) ?? timesEvents(course)
  ).filter((event) => !event.startsWith("25_"));
  return (
    <>
      <SkeletonStatus>Loading athlete times…</SkeletonStatus>
      <div
        className={`${s.skeletonLayout} ${loading.pulse}`}
        data-loading-skeleton="my-times"
        aria-hidden="true"
      >
        {full && (
          <>
            <div className={`${selection.filterPanel} ${s.filters}`}>
              {[
                "View",
                "Athlete",
                ...(view === "meet-analysis" ? [] : ["Course"]),
                ...(view === "highlights" || view === "bests-grid"
                  ? ["Best times from"]
                  : []),
              ].map((label) => (
                <div
                  className={`${selection.dropdown} ${selection.skeletonFilter}`}
                  key={label}
                >
                  <span className={selection.selectionLabel}>{label}</span>
                  <SkeletonText width={label === "Athlete" ? "10ch" : "14ch"} />
                </div>
              ))}
              {view !== "meet-analysis" && (
                <span className={s.collegeFilter}>
                  <SkeletonText width="8rem" height="1.5rem" />
                </span>
              )}
            </div>
          </>
        )}
        {view === "history" || view === "race" || view === "meet-analysis" ? (
          <div className={s.historySkeleton}>
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index}>
                <SkeletonText width="14ch" />
                <SkeletonText width="7ch" />
                <SkeletonText width="20ch" />
              </div>
            ))}
          </div>
        ) : view === "highlights" ? (
          <TimesHighlightsSkeleton />
        ) : course === "ALL" ? (
          <div className={s.courseGrids}>
            {bestsCourses.map((item) => (
              <div key={item} className={s.courseGrid}>
                <h2 className={s.courseHeading}>
                  {courseNames[item]} <span>{item}</span>
                </h2>
                <MyTimesSkeleton view="bests-grid" course={item} full={false} />
              </div>
            ))}
          </div>
        ) : (
          <div className={grid.grid}>
            {strokeColumns.map(([stroke, heading, title]) => {
              const cards = eventKeys
                .filter((key) => eventColumn(key) === stroke)
                .sort(compareEvents);
              return (
                <section key={stroke} className={grid.column}>
                  <h2 title={title}>{heading}</h2>
                  {!cards.length && (
                    <p className={s.noEvents}>
                      <SkeletonText width="7ch" />
                    </p>
                  )}
                  {cards.map((event) => (
                    <div
                      key={event}
                      className={`${grid.chip} ${s.card} ${s.skeletonCard}`}
                      data-loading-card=""
                    >
                      <span className={s.cardHeader}>
                        <span className={s.cardHeading}>
                          <span className={grid.distance}>
                            {event.split("_")[0]}{" "}
                            {stroke === "DST" ? "Free" : heading}
                          </span>
                        </span>
                        <span className={s.rankIcon}>
                          <SkeletonText
                            width="100%"
                            height="100%"
                            style={{ borderRadius: 6 }}
                          />
                        </span>
                      </span>
                      <strong>
                        <SkeletonText width="6ch" />
                      </strong>
                      <span className={s.raceDate}>
                        <SkeletonText width="8ch" />{" "}
                        <span className={s.swimAge}>
                          <SkeletonText width="6ch" />
                        </span>
                      </span>
                      <span className={s.teamRank}>
                        <SkeletonText width="7ch" />
                      </span>
                    </div>
                  ))}
                </section>
              );
            })}
          </div>
        )}
        {full && (
          <p className={s.explainer}>
            <SkeletonText width="98%" />
            <SkeletonText width="91%" />
            <SkeletonText width="68%" />
          </p>
        )}
      </div>
    </>
  );
}
