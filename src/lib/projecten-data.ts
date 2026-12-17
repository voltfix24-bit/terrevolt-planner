import { supabase } from "@/integrations/supabase/client";
import { readAllOverviewPages } from "./overview-data";

export type ProjectenPlanningGroup = "deze_week" | "binnenkort" | "later" | "verleden" | "geen";

const DAY_MS = 86_400_000;

/** Bestaande Projecten-groepering: 7 dagen, 28 dagen, later, verleden of geen planning. */
export function projectenPlanningGroup(
  dates: number[] | undefined,
  todayMs: number,
): ProjectenPlanningGroup {
  if (!dates || dates.length === 0) return "geen";
  const nextFuture = dates.find((date) => date >= todayMs);
  if (nextFuture == null) return "verleden";
  if (nextFuture < todayMs + 7 * DAY_MS) return "deze_week";
  if (nextFuture < todayMs + 28 * DAY_MS) return "binnenkort";
  return "later";
}

/** Leest een volledige, alleen-lezen momentopname; gedeeltelijke pagina's worden nooit teruggegeven. */
export async function fetchProjectenSnapshot(signal: AbortSignal) {
  const [projecten, opdrachtgevers, weken, activiteiten, cellen] = await Promise.all([
    readAllOverviewPages((from, to) => supabase.from("projecten")
      .select("*").order("created_at", { ascending: false }).order("id")
      .range(from, to).abortSignal(signal), signal),
    readAllOverviewPages((from, to) => supabase.from("opdrachtgevers")
      .select("id, naam").order("positie").order("id")
      .range(from, to).abortSignal(signal), signal),
    readAllOverviewPages((from, to) => supabase.from("project_weken")
      .select("id, project_id, jaar, week_nr").order("id")
      .range(from, to).abortSignal(signal), signal),
    readAllOverviewPages((from, to) => supabase.from("project_activiteiten")
      .select("id, project_id").order("id")
      .range(from, to).abortSignal(signal), signal),
    readAllOverviewPages((from, to) => supabase.from("planning_cellen")
      .select("id, activiteit_id, week_id, dag_index").not("kleur_code", "is", null).order("id")
      .range(from, to).abortSignal(signal), signal),
  ]);

  return { projecten, opdrachtgevers, weken, activiteiten, cellen };
}
