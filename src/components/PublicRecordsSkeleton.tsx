"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { RecordsBoard } from "@/components/collection/TeamRecords";
import { SkeletonStatus, SkeletonText } from "@/components/collection/LoadingSkeleton";
import selectionStyles from "@/components/collection/TimesSelectionDropdown.module.css";
import loadingStyles from "@/components/collection/TimesLoading.module.css";
import { defaultRecordsSelection, readRecordsLocation, type RecordsView } from "@/lib/records/url-state";
import type { RecordsSelection } from "@/lib/records/types";
import pageStyles from "./PublicRecords.module.css";
import hallStyles from "./RecordsHallOfFame.module.css";
import s from "./PublicRecordsSkeleton.module.css";

const emptyRecords = { club: null, masters: null, mastersWenatchee: null, mastersAll: null };
const emptyRaces: never[] = [];
const emptyNames = new Map<string, string>();
const keepSelection = () => {};

function FilterPlaceholder({ label }: { label: string }) {
  return (
    <div className={selectionStyles.dropdown}>
      <div className={`${selectionStyles.selection} ${s.filter}`}>
        <span className={selectionStyles.selectionLabel}>{label}</span>
        <span className={selectionStyles.selectionValue}>
          <SkeletonText width="65%" height="0.85em" />
          <SkeletonText width={12} height={8} />
        </span>
      </div>
    </div>
  );
}

function HallOfFamePlaceholder() {
  return (
    <div className={`${hallStyles.hall} ${loadingStyles.pulse}`}>
      {["USA Swimming", "US Masters"].map((program) => (
        <section key={program} className={hallStyles.program}>
          <h2>{program}</h2>
          <div className={hallStyles.boards}>
            {["Women", "Men"].map((gender) => (
              <section key={gender} className={hallStyles.board}>
                <h3>{gender}</h3>
                <table className={hallStyles.table}>
                  <thead><tr><th>#</th><th>Athlete</th><th>Records</th></tr></thead>
                  <tbody>
                    {Array.from({ length: 10 }, (_, index) => (
                      <tr key={index}>
                        <td className={hallStyles.rank}><SkeletonText width="1rem" /></td>
                        <th><SkeletonText width={index % 3 === 0 ? "80%" : "65%"} /></th>
                        <td className={hallStyles.count}><SkeletonText width="1.5rem" /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** The static fallback reserves the usual club layout before URL state is ready. */
function RecordsPlaceholder({
  view = "club",
  selection = defaultRecordsSelection("club"),
  stage = "route",
}: {
  view?: RecordsView;
  selection?: RecordsSelection;
  stage?: "route" | "data";
}) {
  const masters = view === "masters";
  return (
    <div
      className={`${pageStyles.content} ${s.content}`}
      data-loading-skeleton="public-records"
      data-records-view={view}
      data-records-loading-stage={stage}
      aria-busy="true"
    >
      <SkeletonStatus>Loading team records…</SkeletonStatus>
      <div aria-hidden="true">
        <div className={`${selectionStyles.filterPanel} ${pageStyles.filters} ${masters ? pageStyles.mastersFilters : ""} ${loadingStyles.pulse}`} data-records-filter-skeleton="">
          <FilterPlaceholder label="View" />
          {masters && <FilterPlaceholder label="Masters group" />}
          <FilterPlaceholder label="Course" />
          <FilterPlaceholder label={masters && selection.relay ? "Relay age group" : "Age group"} />
          <FilterPlaceholder label="Record type" />
          <div className={pageStyles.genderFilter}><FilterPlaceholder label="Gender" /></div>
          {!masters && (
            <div className={pageStyles.collegeFilter}><SkeletonText width="8rem" height="1.25rem" /></div>
          )}
        </div>
        {view === "hall-of-fame" ? <HallOfFamePlaceholder /> : (
          <div className={s.board}>
            <RecordsBoard
              publicView
              loading
              ready={false}
              masters={masters}
              mastersGroup={selection.mastersGroup}
              races={emptyRaces}
              names={emptyNames}
              selection={selection}
              onSelectionChange={keepSelection}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function SelectedRecordsPlaceholder() {
  const params = useSearchParams();
  const location = readRecordsLocation(params, emptyRecords);
  return <RecordsPlaceholder {...location} />;
}

export default function PublicRecordsSkeleton({
  location,
}: {
  location?: { view: RecordsView; selection: RecordsSelection };
} = {}) {
  // The page resolves its request URL before starting the cached board read,
  // so shared Hall of Fame/Masters links get the correct data-wait layout.
  if (location) return <RecordsPlaceholder {...location} stage="data" />;
  return (
    <Suspense fallback={<RecordsPlaceholder />}>
      <SelectedRecordsPlaceholder />
    </Suspense>
  );
}
