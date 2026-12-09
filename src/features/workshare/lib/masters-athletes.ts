export interface MastersAthleteMatch {
  id: string;
  name: string;
  teamName: string;
}

/** Staff lookup for the independently stored Masters career. */
export async function searchMastersAthletes(query: string, signal?: AbortSignal) {
  const response = await fetch(`/api/workshare/athletes?mastersSearch=${encodeURIComponent(query)}`, {
    cache: "no-store",
    signal,
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Masters search unavailable.");
  return body.data as MastersAthleteMatch[];
}
