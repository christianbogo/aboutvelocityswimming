import { browserClient } from "@/lib/supabase/client";
import { withUpdateHold } from "@/lib/update-safety";

export type StandardVisibility = {
  standard_id: string;
  visible: boolean;
};

export const STANDARD_VISIBILITY_EVENT = "velocity-standard-visibility-changed";
export const STANDARD_VISIBILITY_STORAGE_KEY = "velocity-standard-visibility";

export function isStandardVisible(
  id: string,
  rows: readonly StandardVisibility[],
) {
  return rows.find((row) => row.standard_id === id)?.visible ?? true;
}

export async function loadStandardVisibility(signal?: AbortSignal) {
  const query = browserClient()
    .from("standards_public_visibility")
    .select("standard_id,visible");
  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  if (error)
    throw new Error("Website visibility settings are unavailable. Please try again.");
  return data ?? [];
}

export function saveStandardVisibility(standardId: string, visible: boolean) {
  return withUpdateHold(async (): Promise<StandardVisibility> => {
    const { data, error } = await browserClient()
      .from("standards_public_visibility")
      .upsert({ standard_id: standardId, visible }, { onConflict: "standard_id" })
      .select("standard_id,visible")
      .single();
    if (error || !data) {
      if (error?.code === "42501")
        throw new Error("Admin access is required to change website settings.");
      throw new Error("Could not confirm this change. Reload settings before trying again.");
    }
    window.dispatchEvent(new Event(STANDARD_VISIBILITY_EVENT));
    try {
      // Refresh another open Standards tab after a confirmed save.
      localStorage.setItem(STANDARD_VISIBILITY_STORAGE_KEY, String(Date.now()));
    } catch {
      // Storage can be unavailable; the shared setting was still saved.
    }
    return data;
  });
}
