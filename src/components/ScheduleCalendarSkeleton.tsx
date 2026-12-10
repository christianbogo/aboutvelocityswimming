import { monthDays } from "@/lib/calendar-shared";
import { SkeletonStatus, SkeletonText } from "./collection/LoadingSkeleton";
import loading from "./collection/TimesLoading.module.css";
import styles from "./ScheduleCalendar.module.css";

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
// Reserve the typical practice-week density; these are decorative line counts,
// not events or inferred availability for any date.
const weekdayGroups = [[], [1, 1, 2, 1, 2], [1, 3, 2], [1, 1, 2, 1, 2], [1, 3, 2], [1, 3], [1]];

function AgendaSkeleton({ mobile = false }: { mobile?: boolean }) {
  return (
    <div className={`${mobile ? styles.mobileAgenda : styles.agenda} ${loading.pulse}`} aria-hidden="true">
      {Array.from({ length: mobile ? 1 : 4 }, (_, day) => (
        <div className={styles.agendaDay} key={day}>
          <div className={styles.agendaDate}>
            <SkeletonText width="1.5rem" />
            <SkeletonText width="1.8rem" height="1.8rem" />
          </div>
          <div className={styles.agendaEvents}>
            {Array.from({ length: 2 }, (_, event) => (
              <div className={`${styles.agendaGroup} ${styles.skeletonEvent}`} key={event}>
                <div className={styles.agendaEvent}>
                  <span className={styles.agendaTime}><SkeletonText width="75%" /></span>
                  <span className={styles.agendaDetails}>
                    <strong><SkeletonText width="8rem" /></strong>
                    <span><SkeletonText width="5rem" /></span>
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Reuses the loaded calendar's grid so an uncached month keeps its footprint. */
export function CalendarContentSkeleton({
  view = "month",
  dayCount = 35,
  selectedDay = false,
}: {
  view?: "month" | "agenda";
  dayCount?: number;
  selectedDay?: boolean;
}) {
  return (
    <>
      <SkeletonStatus>Finding your time in the water…</SkeletonStatus>
      {view === "month" ? (
        <>
          <div className={`${styles.monthGrid} ${loading.pulse}`} aria-hidden="true" data-loading-skeleton="schedule-month">
            {weekdays.map(day => <div className={styles.weekday} key={day}>{day}</div>)}
            {Array.from({ length: dayCount }, (_, index) => (
              <div className={styles.day} key={index}>
                <span className={styles.dayNumber}><SkeletonText width=".9rem" /></span>
                {weekdayGroups[index % 7].map((lines, group) => (
                  <div className={`${styles.eventRow} ${styles.skeletonEvent}`} key={group}>
                    <span className={styles.eventTime}><SkeletonText width="2.5rem" /></span>
                    {Array.from({ length: lines }, (_, line) => (
                      <span className={styles.event} key={line}><SkeletonText width={line % 2 ? "65%" : "80%"} /></span>
                    ))}
                  </div>
                ))}
              </div>
            ))}
          </div>
          {selectedDay ? <AgendaSkeleton mobile /> : null}
        </>
      ) : <AgendaSkeleton />}
    </>
  );
}

/** Initial route shell, with the same toolbar and responsive date picker. */
export default function ScheduleCalendarSkeleton({ month }: { month?: string }) {
  const dayCount = month ? monthDays(month).length : 35;
  return (
    <section className={styles.calendar} aria-label="Team calendar" aria-busy="true" data-loading-skeleton="schedule">
      <div className={`${styles.toolbar} ${loading.pulse}`} aria-hidden="true">
        <div className={styles.navigation}>
          <div className={styles.arrows}><button type="button" disabled>‹</button><button type="button" disabled>›</button></div>
          <h3 className={styles.skeletonMonth}><SkeletonText width="100%" /></h3>
          <button type="button" className={styles.today} disabled>Today</button>
        </div>
        <div className={styles.toolbarControls}>
          <div className={styles.filters}>
            <div className={styles.skeletonSearch}><SkeletonText width="65%" /></div>
          </div>
          <div className={styles.views}><button type="button" disabled>Month</button><button type="button" disabled>Agenda</button></div>
        </div>
      </div>
      <div className={`${styles.mobilePicker} ${loading.pulse}`} aria-hidden="true">
        <p className={styles.pickerHint}><SkeletonText width="15rem" /></p>
        <div className={styles.dateGrid}>
          {weekdays.map(day => <span className={styles.dateWeekday} key={day}>{day}</span>)}
          {Array.from({ length: dayCount }, (_, index) => (
            <div className={`${styles.dateButton} ${styles.skeletonDate}`} key={index}>
              <span><SkeletonText width=".85rem" /></span>
              <span className={styles.dateDots} />
            </div>
          ))}
        </div>
      </div>
      <CalendarContentSkeleton dayCount={dayCount} />
      <div className={styles.footer} aria-hidden="true">
        <div className={styles.legend}><span><i className={styles.practiceDot} />Practice &amp; team events</span><span><i className={styles.meetDot} />Meets</span><span><i className={styles.noticeDot} />Schedule notices</span></div>
        <p><SkeletonText width="15rem" /></p>
      </div>
    </section>
  );
}
