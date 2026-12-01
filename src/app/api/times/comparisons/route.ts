import { parseComparisonQuery } from "@/features/swimming/domain/athlete-comparisons";
import { readAthleteComparisons } from "@/lib/times/comparisons";
import { requestDiagnostics } from "@/lib/request-diagnostics";

export async function GET(request: Request) {
  const diagnostic = requestDiagnostics("athlete-comparisons", request);
  let selection;
  try {
    selection = parseComparisonQuery(new URL(request.url).searchParams);
  } catch (error) {
    return diagnostic.response(
      { error: error instanceof Error ? error.message : "Invalid selection." },
      400,
    );
  }
  try {
    const result = await diagnostic.step("snapshot", () =>
      readAthleteComparisons(
        selection.athleteId,
        selection.course,
        request.signal,
      ),
    );
    return diagnostic.response(result);
  } catch (error) {
    diagnostic.failure("snapshot", error);
    return diagnostic.response(
      { error: "Comparisons are unavailable right now. Please try again." },
      503,
      { "Retry-After": "60" },
    );
  }
}
