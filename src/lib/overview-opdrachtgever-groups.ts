export interface OverviewGroupedProject {
  id: string;
  opdrachtgever_id: string | null;
}

export interface OverviewOpdrachtgever {
  id: string;
  naam: string;
}

export interface OverviewProjectGroup<T extends OverviewGroupedProject> {
  id: string;
  naam: string;
  projects: T[];
}

export const UNASSIGNED_GROUP_ID = "__geen_opdrachtgever__";

/**
 * Groepeer de al gefilterde en gesorteerde projecten zonder hun volgorde binnen
 * een opdrachtgever te wijzigen. Onbekende/nieuwe id's krijgen automatisch een
 * eigen groep; projecten zonder opdrachtgever blijven onderaan bij elkaar.
 */
export function groupOverviewProjects<T extends OverviewGroupedProject>(
  projects: readonly T[],
  opdrachtgevers: readonly OverviewOpdrachtgever[],
): OverviewProjectGroup<T>[] {
  const names = new Map(opdrachtgevers.map((og) => [og.id, og.naam]));
  const groups = new Map<string, OverviewProjectGroup<T>>();

  for (const project of projects) {
    const id = project.opdrachtgever_id || UNASSIGNED_GROUP_ID;
    const naam = project.opdrachtgever_id
      ? names.get(project.opdrachtgever_id) ?? "Onbekende opdrachtgever"
      : "Geen opdrachtgever";
    const group = groups.get(id) ?? { id, naam, projects: [] };
    group.projects.push(project);
    groups.set(id, group);
  }

  return [...groups.values()].sort((a, b) => {
    if (a.id === UNASSIGNED_GROUP_ID) return 1;
    if (b.id === UNASSIGNED_GROUP_ID) return -1;
    return a.naam.localeCompare(b.naam, "nl", { sensitivity: "base" }) || a.id.localeCompare(b.id);
  });
}

export interface OverviewSlotSegment {
  startSlot: number;
  endSlot: number;
}

/** Bundel gevulde kolommen tot aaneengesloten balken binnen de zichtbare planning. */
export function contiguousSlotSegments(
  filledSlots: ReadonlySet<number>,
  slotCount: number,
): OverviewSlotSegment[] {
  const segments: OverviewSlotSegment[] = [];
  let current: OverviewSlotSegment | null = null;

  for (let index = 0; index < slotCount; index += 1) {
    if (filledSlots.has(index)) {
      if (current) current.endSlot = index;
      else {
        current = { startSlot: index, endSlot: index };
        segments.push(current);
      }
    } else {
      current = null;
    }
  }
  return segments;
}

/** Eén ingeklapte groepsbalk gebruikt de unie van alle onderliggende projectbalken. */
export function combinedProjectSlots(
  projectIds: readonly string[],
  projectSlots: ReadonlyMap<string, ReadonlySet<number>>,
): Set<number> {
  const combined = new Set<number>();
  for (const projectId of projectIds) {
    for (const slot of projectSlots.get(projectId) ?? []) combined.add(slot);
  }
  return combined;
}

export function parseCollapsedOverviewGroups(raw: string | null): Set<string> {
  if (!raw) return new Set();
  try {
    const parsed: unknown = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}
