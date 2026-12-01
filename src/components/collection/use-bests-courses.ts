"use client";

import {
  timesUrl,
  type TimesInput,
} from "@/features/swimming/domain/times-query";
import { useDebouncedSearch, useTimes } from "./use-times";

import { bestsCourses } from "./times-courses";

function useCourseBests(url: string | null, debounce: boolean) {
  const delayed = useDebouncedSearch(url ?? "");
  const pending = debounce && Boolean(url) && delayed !== url;
  const query = useTimes(pending ? null : url);
  return { ...query, loading: pending || query.loading };
}

/** Keep course reads independent and parallel, with no cross-course time conversion. */
export function useBestsCourses(
  athleteId: string | undefined,
  selectedCourse: string,
  enabled: boolean,
  filters: TimesInput = {},
  debounce = false,
) {
  function url(course: string) {
    return athleteId &&
      enabled &&
      (selectedCourse === "ALL" || selectedCourse === course)
      ? timesUrl("my_times", {
          ...filters,
          athleteId,
          course,
          rankPeriod: "all",
        })
      : null;
  }
  const scy = useCourseBests(url("SCY"), debounce);
  const lcm = useCourseBests(url("LCM"), debounce);
  const scm = useCourseBests(url("SCM"), debounce);
  return bestsCourses
    .map((course, index) => {
      const query = [scy, lcm, scm][index];
      const data = query.data?.myTimes;
      return {
        ...query,
        course,
        details:
          data?.period === "all" && data.athleteId === athleteId
            ? data
            : undefined,
      };
    })
    .filter(
      ({ course }) => selectedCourse === "ALL" || selectedCourse === course,
    );
}
