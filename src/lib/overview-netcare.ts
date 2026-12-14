import { getMondayOfWeek } from "./planning-types";

// Exact source activities only: neither task colour nor site title implies NetCare.
const VOLTAGE_BY_ACTIVITY: Readonly<Record<string, string>> = {
  "NetCare / schakelen LS": "LS",
  "NetCare / schakelen MS": "MS",
  "NetCare / niveau afstemmen": "Niveau nog af te stemmen",
};

export interface NetCareProject {
  id: string;
  case_nummer: string | null;
  station_naam: string | null;
  opdrachtgever_id: string | null;
}

export interface NetCareDay {
  projectId: string;
  site: string;
  caseNumber: string;
  date: string;
  year: number;
  week: number;
  day: number;
  voltages: string[];
}

/** One read-only marker per project/date, also used by the ordinary mobile overview. */
export function netCareDayForActivities(
  project: NetCareProject, opdrachtgever: string | undefined,
  pair: { jaar: number; wnr: number; dag: number }, activities: readonly string[],
): NetCareDay | null {
  if (opdrachtgever !== "Circet" || !project.case_nummer?.startsWith("CIRCET-SNZ-")) return null;
  if (!Number.isInteger(pair.dag) || pair.dag < 0 || pair.dag > 4) return null;
  const voltages = [...new Set(activities.flatMap(name =>
    Object.prototype.hasOwnProperty.call(VOLTAGE_BY_ACTIVITY, name) ? [VOLTAGE_BY_ACTIVITY[name]] : [],
  ))].sort((a, b) => a.localeCompare(b, "nl"));
  if (!voltages.length) return null;
  const date = getMondayOfWeek(pair.wnr, pair.jaar);
  date.setDate(date.getDate() + pair.dag);
  const ymd = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  return { projectId: project.id, site: project.station_naam || project.case_nummer,
    caseNumber: project.case_nummer, date: ymd, year: pair.jaar, week: pair.wnr, day: pair.dag, voltages };
}

export function buildNetCareDays(
  projects: readonly NetCareProject[],
  activities: readonly { id: string; project_id: string | null; naam: string }[],
  cells: readonly { activiteit_id: string | null; week_id: string | null; dag_index: number; kleur_code: string | null }[],
  weeks: readonly { id: string; project_id: string | null; jaar: number; week_nr: number }[],
  opdrachtgevers: readonly { id: string; naam: string }[],
): NetCareDay[] {
  const projectById = new Map(projects.map(p => [p.id, p]));
  const activityById = new Map(activities.map(a => [a.id, a]));
  const weekById = new Map(weeks.map(w => [w.id, w]));
  const names = new Map(opdrachtgevers.map(o => [o.id, o.naam]));
  const grouped = new Map<string, { project: NetCareProject; pair: { jaar: number; wnr: number; dag: number }; activities: string[] }>();
  for (const cell of cells) {
    if (!cell.kleur_code || !cell.activiteit_id || !cell.week_id) continue;
    const activity = activityById.get(cell.activiteit_id);
    const week = weekById.get(cell.week_id);
    if (!activity?.project_id || !week || week.project_id !== activity.project_id) continue;
    const project = projectById.get(activity.project_id);
    if (!project || !Object.prototype.hasOwnProperty.call(VOLTAGE_BY_ACTIVITY, activity.naam)) continue;
    const key = `${project.id}|${week.jaar}-${week.week_nr}-${cell.dag_index}`;
    const entry = grouped.get(key) ?? { project, pair: { jaar: week.jaar, wnr: week.week_nr, dag: cell.dag_index }, activities: [] };
    entry.activities.push(activity.naam);
    grouped.set(key, entry);
  }
  return [...grouped.values()].flatMap(({ project, pair, activities }) => {
    const day = netCareDayForActivities(project, names.get(project.opdrachtgever_id ?? ""), pair, activities);
    return day ? [day] : [];
  }).sort((a, b) => a.date.localeCompare(b.date) || a.site.localeCompare(b.site, "nl") || a.projectId.localeCompare(b.projectId));
}

/** Zoom aggregates markers, never dates: the detail retains every exact site/date. */
export function netCareBySlot(days: readonly NetCareDay[], projectIds: ReadonlySet<string>, slots: readonly { index: number; pairs: readonly { jaar: number; wnr: number; dag: number }[] }[]): Map<number, NetCareDay[]> {
  const slotByDay = new Map(slots.flatMap(slot => slot.pairs.map(p => [`${p.jaar}-${p.wnr}-${p.dag}`, slot.index] as const)));
  const result = new Map<number, NetCareDay[]>();
  for (const day of days) {
    if (!projectIds.has(day.projectId)) continue;
    const index = slotByDay.get(`${day.year}-${day.week}-${day.day}`);
    if (index === undefined) continue;
    const entries = result.get(index) ?? [];
    entries.push(day);
    result.set(index, entries);
  }
  return result;
}

export function netCareDetail(day: NetCareDay): string {
  const date = new Date(`${day.date}T12:00:00`).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
  // These source cells have no confirmed time or published slot field.
  return `${date} · ${day.site} · ${day.caseNumber} · NetCare · ${day.voltages.join(" / ")} · Tijd nog af te stemmen`;
}