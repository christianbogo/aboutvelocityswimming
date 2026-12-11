import type { AthleteAssessment, CourseComparison, MeetDefinition, MeetEvent } from "@/lib/coach/types";
import { bestCourseGapPercent } from "@/lib/coach/calculate";
import { formatAthleteEventReport, type ReportTextOptions } from "@/lib/coach/report-text";
import CopyReportButton from "./CopyReportButton";
import { Info } from "lucide-react";
import { canEnter, date, eventState, isClose, sourceLink, time } from "./presentation";
import styles from "./CoachPage.module.css";

function CourseCells({ comparison, event, unavailable }: { comparison?: CourseComparison; event: MeetEvent; unavailable: boolean }) {
  const swim = comparison?.swim;
  const cut = comparison?.cut;
  const gap = comparison?.gapMs;
  const percent = comparison?.gapPercent;
  const comparedCode = swim?.eventCode ?? cut?.eventCode;
  const alternate = comparedCode && Number(comparedCode.split("_")[0]) !== event.distance;
  const url = sourceLink(swim?.sourceUrl ?? null);
  const hasGap = !unavailable && gap != null && percent != null;
  const gapText = hasGap ? `${gap > 0 ? "+" : gap < 0 ? "−" : ""}${time(Math.abs(gap))}` : "—";
  const percentText = hasGap ? `${percent > 0 ? "+" : ""}${percent.toFixed(2)}%` : "—";
  return <><td className={styles.courseCell}>
    {unavailable ? <><span>Unavailable</span><small>Missing athlete or age details</small></> : <>
    <div className={styles.courseReading}>
    <div className={styles.courseTime}><strong>{swim ? time(swim.timeMs) : "No time"}</strong><span>{cut ? `cut ${time(cut.timeMs)}` : "No standard"}</span></div>
    <div className={styles.courseMeta}>{hasGap && <span className={styles.courseGap} data-ahead={gap <= 0}>
      {gapText} <span>({percentText})</span>
    </span>}
    {swim && <details className={styles.resultSource}><summary aria-label={`Result details: ${date(swim.date)}`} title={`Result from ${date(swim.date)}`}><Info size={13} aria-hidden="true" /></summary><div><p>{date(swim.date)} · {swim.meetName}</p>{url && <a href={url} target="_blank" rel="noreferrer">Result source</a>}</div></details>}</div>
    </div>
    {alternate && <small>Via {comparedCode.replaceAll("_", " ")}</small>}
    </>}
  </td>
    <td className={styles.gapColumn} data-ahead={hasGap && gap <= 0}>{gapText}</td>
    <td className={styles.gapColumn} data-ahead={hasGap && gap <= 0}>{percentText}</td>
  </>;
}

export default function AthleteDetail({ row, meet, percent, copyOptions }: {
  row: AthleteAssessment; meet: MeetDefinition; percent: number; copyOptions: ReportTextOptions;
}) {
  const maximum = meet.rules.qualificationMode === "maximum";
  const events = meet.events.flatMap(event => {
    const assessment = row.events.find(item => item.eventId === event.id);
    return assessment && assessment.status !== "age-ineligible" ? [{ event, assessment }] : [];
  }).sort((a, b) => (bestCourseGapPercent(a.assessment) ?? Infinity) - (bestCourseGapPercent(b.assessment) ?? Infinity));
  return <div className={styles.detail}>
    {row.meetExclusion && <section className={styles.notice} aria-label="Meet eligibility">
      <h3>{row.meetExclusion.status === "excluded" ? "Ineligible for this meet" : "Meet eligibility unavailable"}</h3>
      <p>{row.meetExclusion.reason}</p>
      {row.meetExclusion.matches.map(({ swim, cut }) => <p key={`${swim.id}:${cut.eventCode}`}>{swim.eventCode.replaceAll("_", " ")} · {time(swim.timeMs)} · exclusion cut {time(cut.timeMs)} · {date(swim.date)}</p>)}
    </section>}
    <p className={styles.detailLegend}>Best course percentage first · − under cut · + over cut</p>
    <div className={styles.scroll}><table className={styles.detailTable}>
      <thead><tr><th scope="col">Event</th><th scope="col">SCY <span>Short course yards</span></th>
        <th scope="col" className={styles.gapColumn} aria-label="Time away from SCY cut">Time away</th><th scope="col" className={styles.gapColumn} aria-label="Percent away from SCY cut">% away</th>
        <th scope="col">LCM <span>Long course meters</span></th>
        <th scope="col" className={styles.gapColumn} aria-label="Time away from LCM cut">Time away</th><th scope="col" className={styles.gapColumn} aria-label="Percent away from LCM cut">% away</th>
      </tr></thead>
      <tbody>{events.map(({ event, assessment }) => {
        const state = eventState(assessment, percent, maximum, meet.state === "standards-published", meet.rules.bonusLimit > 0);
        return <tr key={event.id}>
          <th scope="row"><div className={styles.eventIdentity}><div className={styles.eventName}><CopyReportButton iconOnly label={`Copy event ${event.label}`} getText={() => formatAthleteEventReport(meet, row, event.id, copyOptions)} title={`Copy ${row.athlete.name}’s ${event.label} breakdown`} /><span>{event.label}</span></div>
            <span className={styles.badge} data-status={state}>{state}</span>
            {assessment.bonusEligible && isClose(assessment, percent) && <span className={styles.badge} data-status="Bonus eligible">Bonus eligible</span>}
          </div>
            {!maximum && assessment.bonusEligible && assessment.entrySwim && assessment.entrySwim.id !== assessment.swim?.id && <small>Bonus entry {time(assessment.entrySwim.timeMs)} {assessment.entrySwim.eventCode.replaceAll("_", " ")}</small>}
            {maximum && canEnter(assessment, true) && <small>{assessment.entrySwim ? `Entry ${time(assessment.entrySwim.timeMs)} ${assessment.entrySwim.eventCode.replaceAll("_", " ")}` : "Estimate needed"}</small>}
          </th>
          <CourseCells comparison={assessment.courseComparisons?.SCY} event={event} unavailable={assessment.status === "unknown"} />
          <CourseCells comparison={assessment.courseComparisons?.LCM} event={event} unavailable={assessment.status === "unknown"} />
        </tr>;
      })}</tbody>
    </table></div>
  </div>;
}
