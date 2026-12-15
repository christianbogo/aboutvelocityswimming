import { useId, useState } from "react";
import { ChevronRight, ExternalLink } from "lucide-react";
import type { AthleteAssessment, CoachCourse, CourseComparison, EventAssessment, MeetDefinition, MeetEvent } from "@/lib/coach/types";
import { bestCourseGapPercent, CLOSE_PERCENT } from "@/lib/coach/calculate";
import { formatAthleteEventReport, type ReportTextOptions } from "@/lib/coach/report-text";
import CopyReportButton from "./CopyReportButton";
import { canEnter, date, eventState, sourceLink, time } from "./presentation";
import page from "./CoachPage.module.css";
import styles from "./AthleteDetail.module.css";

const courses = ["SCY", "LCM"] as const;
const chartLimit = 10;

interface CourseProps {
  course: CoachCourse;
  comparison?: CourseComparison;
  unavailable: boolean;
}

function CourseMargin({ course, comparison, unavailable, maximum }: CourseProps & { maximum: boolean }) {
  const gap = comparison?.gapMs;
  const percent = comparison?.gapPercent;
  const label = <span className={styles.courseLabel}>{course}</span>;
  if (unavailable || gap == null || percent == null) {
    return <span className={styles.margin}>
      {label}
      <span className={styles.missing}>{unavailable ? "Unavailable" : comparison?.cut ? "No time" : "No standard"}</span>
    </span>;
  }
  const tone = gap <= 0 ? maximum ? "dequalified" : "met" : percent <= CLOSE_PERCENT ? "close" : "outside";
  const width = Math.min(Math.abs(percent) / chartLimit, 1) * 50;
  return <span className={styles.margin} data-tone={tone}>
    {label}
    <span className={styles.track} aria-hidden="true">
      {gap !== 0 && <span className={styles.bar} data-side={gap < 0 ? "under" : "over"} style={{ width: `${width}%` }} />}
    </span>
    <span className={styles.value}>{gap === 0 ? "At cut" : `${time(Math.abs(gap))} ${gap < 0 ? "under" : "over"}`}</span>
  </span>;
}

function CourseDetails({ course, comparison, unavailable, event }: CourseProps & { event: MeetEvent }) {
  const { swim, cut, gapMs, gapPercent } = comparison ?? {};
  const code = swim?.eventCode ?? cut?.eventCode;
  const url = sourceLink(swim?.sourceUrl ?? null);
  return <div className={styles.courseDetails}>
    <strong>{course}</strong>
    {unavailable ? <p>Missing athlete or age details</p> : <>
      {code && Number(code.split("_")[0]) !== event.distance && <span>Via {code.replaceAll("_", " ")}</span>}
      <dl>
        <div><dt>Best</dt><dd>{swim ? time(swim.timeMs) : "No time"}</dd></div>
        <div><dt>Cut</dt><dd>{cut ? time(cut.timeMs) : "No standard"}</dd></div>
        {gapMs != null && gapPercent != null && <div><dt>Gap</dt><dd>
          {gapMs < 0 ? "−" : gapMs > 0 ? "+" : ""}{time(Math.abs(gapMs))} ({gapPercent > 0 ? "+" : ""}{gapPercent.toFixed(2)}%)
        </dd></div>}
      </dl>
      {swim && <p>
        <time dateTime={swim.date}>{date(swim.date)}</time> · {url
          ? <a href={url} target="_blank" rel="noreferrer">{swim.meetName} <ExternalLink size={12} aria-hidden="true" /></a>
          : swim.meetName}
      </p>}
    </>}
  </div>;
}

interface AthleteProps {
  row: AthleteAssessment;
  meet: MeetDefinition;
  copyOptions?: ReportTextOptions;
  statusLabel?: (event: EventAssessment) => string;
}

function EventRow({ event, assessment, meet, row, copyOptions, statusLabel }: AthleteProps & { event: MeetEvent; assessment: EventAssessment }) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const maximum = meet.rules.qualificationMode === "maximum";
  const state = eventState(assessment, maximum, meet.state === "standards-published", meet.rules.bonusLimit > 0);
  const name = /^(\d+)\s+(.+)$/.exec(event.label);
  const readings = courses.map(course => ({
    course, comparison: assessment.courseComparisons?.[course], unavailable: assessment.status === "unknown",
  }));

  return <li className={styles.event}>
    <div className={styles.row}>
      <button type="button" className={styles.summary} aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpanded(!expanded)}>
        <span className={styles.name}>
          <ChevronRight size={16} aria-hidden="true" />
          {name ? <><span className={styles.distance}>{name[1]}</span>{" "}<span>{name[2]}</span></> : event.label}
        </span>
        {statusLabel && <span className={styles.outcome} data-status={assessment.status}>{statusLabel(assessment)}</span>}
        {readings.map(reading => <CourseMargin key={reading.course} {...reading} maximum={maximum} />)}
      </button>
      {copyOptions && <CopyReportButton iconOnly label={`Copy event ${event.label}`} getText={() => formatAthleteEventReport(meet, row, event.id, copyOptions)} title={`Copy ${row.athlete.name}’s ${event.label} breakdown`} />}
    </div>
    <div className={styles.details} id={detailsId} hidden={!expanded}>
      {expanded && <>
        <div className={styles.status}>
          {!statusLabel && <span className={page.badge} data-status={state}>{state}</span>}
          {assessment.bonusEligible && (statusLabel || assessment.status === "close") && <span className={page.badge} data-status="Bonus eligible">Bonus eligible</span>}
          {!maximum && assessment.bonusEligible && assessment.entrySwim && assessment.entrySwim.id !== assessment.swim?.id && <p>Bonus entry {time(assessment.entrySwim.timeMs)} {assessment.entrySwim.eventCode.replaceAll("_", " ")}</p>}
          {maximum && canEnter(assessment, true) && <p>{assessment.entrySwim ? `Entry ${time(assessment.entrySwim.timeMs)} ${assessment.entrySwim.eventCode.replaceAll("_", " ")}` : "Estimate needed"}</p>}
          {event.day && <p>{date(event.day)}</p>}
        </div>
        {readings.map(reading => <CourseDetails key={reading.course} {...reading} event={event} />)}
      </>}
    </div>
  </li>;
}

export default function AthleteDetail(props: AthleteProps) {
  const { row, meet } = props;
  const events = meet.events.flatMap(event => {
    const assessment = row.events.find(item => item.eventId === event.id);
    return assessment && assessment.status !== "age-ineligible" ? [{ event, assessment }] : [];
  }).sort((a, b) => bestCourseGapPercent(a.assessment) - bestCourseGapPercent(b.assessment));

  return <div className={styles.detail} data-copy={!!props.copyOptions} data-outcomes={!!props.statusLabel}>
    {row.meetExclusion && <section className={page.notice} aria-label="Meet eligibility">
      <h3>{row.meetExclusion.status === "excluded" ? "Ineligible for this meet" : "Meet eligibility unavailable"}</h3>
      <p>{row.meetExclusion.reason}</p>
      {row.meetExclusion.matches.map(({ swim, cut }) => <p key={`${swim.id}:${cut.eventCode}`}>{swim.eventCode.replaceAll("_", " ")} · {time(swim.timeMs)} · exclusion cut {time(cut.timeMs)} · {date(swim.date)}</p>)}
    </section>}
    {events.length ? <>
      <div className={styles.headings} aria-hidden="true">
        <span>Event</span>
        {props.statusLabel && <span>Status</span>}
        <span>SCY <span>Short course yards</span></span>
        <span>LCM <span>Long course meters</span></span>
      </div>
      <ol className={styles.events} aria-label="Event comparisons">
        {events.map(item => <EventRow key={item.event.id} {...item} {...props} />)}
      </ol>
    </> : <p className={styles.legend}>No events for this age group.</p>}
  </div>;
}
