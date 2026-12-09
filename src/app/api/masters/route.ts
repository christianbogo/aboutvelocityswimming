import { parseMastersQuery } from "@/features/swimming/domain/masters-records";
import { readMasters } from "@/lib/masters/records-server";
import { requestDiagnostics } from "@/lib/request-diagnostics";

export async function GET(request: Request) {
  const diagnostic = requestDiagnostics("masters", request);
  let query;
  try {
    query = parseMastersQuery(new URL(request.url).searchParams);
  } catch (error) {
    return diagnostic.response(
      {
        error:
          error instanceof Error ? error.message : "Invalid Masters filters.",
      },
      400,
    );
  }
  try {
    return diagnostic.response(
      await diagnostic.step("read", () => readMasters(query)),
      200,
      { "Cache-Control": "no-store" },
    );
  } catch (error) {
    diagnostic.failure(query.kind, error);
    return diagnostic.response(
      { error: "We couldn’t load these Masters results. Please try again." },
      503,
      { "Cache-Control": "no-store", "Retry-After": "1" },
    );
  }
}
