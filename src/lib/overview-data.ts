import { supabase } from "@/integrations/supabase/client";

export const OVERVIEW_PAGE_SIZE = 500;

/** Advance by the actual response length: the server cap may be below our page size. */
export async function readAllOverviewPages<T>(
  readPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  signal: AbortSignal,
): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    if (signal.aborted) throw new DOMException("Read aborted", "AbortError");
    const result = await readPage(rows.length, rows.length + OVERVIEW_PAGE_SIZE - 1);
    if (signal.aborted) throw new DOMException("Read aborted", "AbortError");
    if (result.error) throw result.error;
    if (!result.data) throw new Error("Geen geldig antwoord bij het laden van het overzicht");
    if (result.data.length === 0) return rows;
    rows.push(...result.data);
  }
}

/** Publish only a complete snapshot; no partial results and no writes. */
export async function fetchOverviewSnapshot(targetJaar: number, signal: AbortSignal) {
  const [projecten, weken, activiteiten, cellen, monteurs, celMonteurs, feestdagen, afwezigheid, opdrachtgevers] = await Promise.all([
    readAllOverviewPages((from, to) => supabase.from("projecten")
      .select("id, case_nummer, station_naam, status, jaar, created_at, gsu_datum, geu_datum, bouwkundig_benodigd, bouwkundig_dagen, asbest_benodigd, asbest_dagen, planning_sort_order, planning_sort_bucket, opdrachtgever_id")
      .order("created_at", { ascending: true }).order("id").range(from, to).abortSignal(signal), signal),
    readAllOverviewPages((from, to) => supabase.from("project_weken")
      .select("id, project_id, week_nr, jaar, positie").order("id").range(from, to).abortSignal(signal), signal),
    readAllOverviewPages((from, to) => supabase.from("project_activiteiten")
      .select("id, project_id, naam, capaciteit_type, positie").order("id").range(from, to).abortSignal(signal), signal),
    readAllOverviewPages((from, to) => supabase.from("planning_cellen")
      .select("id, activiteit_id, week_id, dag_index, kleur_code").not("kleur_code", "is", null)
      .order("id").range(from, to).abortSignal(signal), signal),
    readAllOverviewPages((from, to) => supabase.from("monteurs")
      .select("id, naam, type, aanwijzing_ms, aanwijzing_ls, werkdagen").eq("actief", true)
      .order("type", { ascending: false }).order("naam", { ascending: true }).order("id").range(from, to).abortSignal(signal), signal),
    readAllOverviewPages((from, to) => supabase.from("cel_monteurs")
      .select("cel_id, monteur_id").order("id").range(from, to).abortSignal(signal), signal),
    readAllOverviewPages((from, to) => supabase.from("feestdagen")
      .select("datum, naam").in("jaar", [targetJaar - 1, targetJaar, targetJaar + 1])
      .order("id").range(from, to).abortSignal(signal), signal),
    readAllOverviewPages((from, to) => supabase.from("monteur_afwezigheid")
      .select("monteur_id, datum_van, datum_tot, type, omschrijving").order("id").range(from, to).abortSignal(signal), signal),
    readAllOverviewPages((from, to) => supabase.from("opdrachtgevers")
      .select("id, naam").order("naam", { ascending: true }).order("id").range(from, to).abortSignal(signal), signal),
  ]);
  return { projecten, weken, activiteiten, cellen, monteurs, celMonteurs, feestdagen, afwezigheid, opdrachtgevers };
}
export type OverviewSnapshot = Awaited<ReturnType<typeof fetchOverviewSnapshot>>;
