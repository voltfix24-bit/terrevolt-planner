import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildProjectCellDates } from "./project-overview-sort";
import { fetchProjectenSnapshot, projectenPlanningGroup } from "./projecten-data";

const fixture = vi.hoisted(() => ({
  rows: {} as Record<string, any[]>,
  calls: [] as { table: string; from: number; to: number; orders: string[]; selection: string }[],
  fail: null as { table: string; from: number } | null,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      let from = 0;
      let to = 499;
      let selection = "";
      const orders: string[] = [];
      const query = {
        select: (columns: string) => { selection = columns; return query; },
        not: () => query,
        order: (key: string) => { orders.push(key); return query; },
        range: (start: number, end: number) => { from = start; to = end; return query; },
        abortSignal: async (signal: AbortSignal) => {
          if (signal.aborted) throw new DOMException("Read aborted", "AbortError");
          fixture.calls.push({ table, from, to, orders: [...orders], selection });
          if (fixture.fail?.table === table && fixture.fail.from === from) {
            return { data: null, error: new Error("Gedeeltelijke pagina mislukt") };
          }
          return { data: (fixture.rows[table] ?? []).slice(from, to + 1), error: null };
        },
      };
      return query;
    },
  },
}));

const project = (id: string, station_naam: string, status = "gepland") => ({
  id,
  case_nummer: `case-${id}`,
  station_naam,
  status,
  created_at: "2026-12-17T00:00:00Z",
});

const week = (id: string, project_id: string, jaar: number, week_nr: number) => ({
  id,
  project_id,
  jaar,
  week_nr,
});

const cell = (id: string, activiteit_id: string, week_id: string, dag_index = 0) => ({
  id,
  activiteit_id,
  week_id,
  dag_index,
  kleur_code: "c5",
});

const amsterdamDate = (ms: number) => new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Amsterdam",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
}).format(new Date(ms));

function populateNamedFixturesBeyondFirstPage() {
  fixture.rows.projecten = [
    project("schobbertsweg", "Schobbertsweg"),
    project("bolderik", "Bolderik"),
    project("lammerenhof", "Lammerenhof"),
    project("waterlandsweg", "Waterlandsweg", "on_hold"),
    project("snijdersplaats-original", "Snijdersplaats"),
    project("snijdersplaats-empty-duplicate", "Snijdersplaats"),
  ];
  fixture.rows.opdrachtgevers = [];

  const namedWeeks = [
    week("zz-schobbertsweg-49", "schobbertsweg", 2026, 49),
    week("zz-schobbertsweg-50", "schobbertsweg", 2026, 50),
    week("zz-bolderik-01", "bolderik", 2027, 1),
    week("zz-lammerenhof-02", "lammerenhof", 2027, 2),
    week("zz-snijdersplaats-03", "snijdersplaats-original", 2027, 3),
    week("zz-snijdersplaats-04", "snijdersplaats-original", 2027, 4),
    week("zz-snijdersplaats-05", "snijdersplaats-original", 2027, 5),
    week("zz-waterlandsweg-52", "waterlandsweg", 2026, 52),
    week("zz-snijdersplaats-empty-52", "snijdersplaats-empty-duplicate", 2026, 52),
  ];
  fixture.rows.project_weken = [
    ...Array.from({ length: 1001 }, (_, index) => week(`early-week-${index}`, "unrelated", 2026, 1)),
    ...namedWeeks,
  ];

  const namedActivities = [
    "schobbertsweg",
    "bolderik",
    "lammerenhof",
    "snijdersplaats-original",
    "waterlandsweg",
    "snijdersplaats-empty-duplicate",
  ].map((project_id) => ({ id: `zz-activity-${project_id}`, project_id }));
  fixture.rows.project_activiteiten = [
    ...Array.from({ length: 1001 }, (_, index) => ({ id: `early-activity-${index}`, project_id: "unrelated" })),
    ...namedActivities,
  ];

  const snijdersplaatsCells = [
    ...[0, 1, 2, 3, 4].map((day) => cell(`zz-snijdersplaats-03-${day}`, "zz-activity-snijdersplaats-original", "zz-snijdersplaats-03", day)),
    ...[0, 1, 2, 3, 4].map((day) => cell(`zz-snijdersplaats-04-${day}`, "zz-activity-snijdersplaats-original", "zz-snijdersplaats-04", day)),
    ...[0, 1, 2, 3].map((day) => cell(`zz-snijdersplaats-05-${day}`, "zz-activity-snijdersplaats-original", "zz-snijdersplaats-05", day)),
  ];
  fixture.rows.planning_cellen = [
    ...Array.from({ length: 1001 }, (_, index) => cell(`early-cell-${index}`, "early-activity-0", "early-week-0")),
    cell("zz-schobbertsweg-49-cell", "zz-activity-schobbertsweg", "zz-schobbertsweg-49", 0),
    cell("zz-schobbertsweg-50-cell", "zz-activity-schobbertsweg", "zz-schobbertsweg-50", 4),
    cell("zz-bolderik-cell", "zz-activity-bolderik", "zz-bolderik-01", 4),
    cell("zz-lammerenhof-cell", "zz-activity-lammerenhof", "zz-lammerenhof-02", 4),
    ...snijdersplaatsCells,
  ];
}

beforeEach(() => {
  fixture.rows = {};
  fixture.calls = [];
  fixture.fail = null;
});

describe("Projecten complete planning reads", () => {
  it("loads named fixtures beyond 1000 weeks, activities and cells and keeps genuine empty cases empty", async () => {
    populateNamedFixturesBeyondFirstPage();

    const snapshot = await fetchProjectenSnapshot(new AbortController().signal);
    expect(snapshot.weken.length).toBeGreaterThan(1000);
    expect(snapshot.activiteiten.length).toBeGreaterThan(1000);
    expect(snapshot.cellen.length).toBeGreaterThan(1000);
    expect(snapshot.projecten.map((item) => item.id)).toEqual(expect.arrayContaining([
      "snijdersplaats-original",
      "snijdersplaats-empty-duplicate",
      "waterlandsweg",
    ]));

    const dates = buildProjectCellDates(snapshot.weken, snapshot.activiteiten, snapshot.cellen);
    expect(dates.get("schobbertsweg")).toHaveLength(2);
    expect(amsterdamDate(dates.get("bolderik")![0])).toBe("08/01/2027");
    expect(amsterdamDate(dates.get("lammerenhof")![0])).toBe("15/01/2027");
    expect(dates.get("snijdersplaats-original")).toHaveLength(14);
    expect(dates.has("waterlandsweg")).toBe(false);
    expect(dates.has("snijdersplaats-empty-duplicate")).toBe(false);

    const today = new Date(2026, 11, 17);
    today.setHours(0, 0, 0, 0);
    const todayMs = today.getTime();
    expect(projectenPlanningGroup(dates.get("schobbertsweg"), todayMs)).toBe("verleden");
    expect(projectenPlanningGroup(dates.get("bolderik"), todayMs)).toBe("binnenkort");
    expect(projectenPlanningGroup(dates.get("lammerenhof"), todayMs)).toBe("later");
    expect(projectenPlanningGroup(dates.get("snijdersplaats-original"), todayMs)).toBe("later");
    expect(projectenPlanningGroup(dates.get("waterlandsweg"), todayMs)).toBe("geen");
    expect(projectenPlanningGroup(dates.get("snijdersplaats-empty-duplicate"), todayMs)).toBe("geen");

    expect(fixture.calls.every((call) => call.orders.at(-1) === "id")).toBe(true);
    expect(fixture.calls.filter((call) => call.table === "planning_cellen").every((call) => call.selection.includes("id"))).toBe(true);
    expect(fixture.calls.filter((call) => call.table === "project_weken").map((call) => call.from)).toEqual([0, 500, 1000, 1010]);
  });

  it("keeps a valid cell beyond 1000 cells as a growth regression", async () => {
    fixture.rows.project_weken = [week("week-target", "target", 2027, 1)];
    fixture.rows.project_activiteiten = [{ id: "activity-target", project_id: "target" }];
    fixture.rows.planning_cellen = [
      ...Array.from({ length: 1001 }, (_, index) => cell(`early-cell-${index}`, "missing-activity", "missing-week")),
      cell("zz-target-cell", "activity-target", "week-target", 4),
    ];

    const snapshot = await fetchProjectenSnapshot(new AbortController().signal);
    const dates = buildProjectCellDates(snapshot.weken, snapshot.activiteiten, snapshot.cellen);
    expect(snapshot.cellen).toHaveLength(1002);
    expect(dates.get("target")).toHaveLength(1);
    expect(amsterdamDate(dates.get("target")![0])).toBe("08/01/2027");
  });

  it("rejects the whole snapshot when a later week page fails", async () => {
    populateNamedFixturesBeyondFirstPage();
    fixture.fail = { table: "project_weken", from: 500 };

    await expect(fetchProjectenSnapshot(new AbortController().signal)).rejects.toThrow("Gedeeltelijke pagina mislukt");
  });
});
