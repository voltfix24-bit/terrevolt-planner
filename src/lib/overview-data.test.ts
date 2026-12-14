import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchOverviewSnapshot, readAllOverviewPages } from "./overview-data";
import { consecutiveIsoWeeks } from "./planning-types";

const fixture = vi.hoisted(() => ({ rows: {} as Record<string, any[]>, calls: [] as any[], fail: false }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: (table: string) => {
  let start = 0, end = 499;
  const orders: string[] = [];
  const q = {
    select: () => q, eq: () => q, not: () => q,
    in: (_key: string, years: number[]) => { fixture.calls.push({ years }); return q; },
    order: (key: string) => { orders.push(key); return q; },
    range: (from: number, to: number) => { start = from; end = to; return q; },
    abortSignal: async (signal: AbortSignal) => {
      if (signal.aborted) throw new DOMException("Read aborted", "AbortError");
      fixture.calls.push({ table, start, end, orders });
      return fixture.fail && table === "project_weken" && start === 500
        ? { data: null, error: new Error("page two failed") }
        : { data: (fixture.rows[table] ?? []).slice(start, end + 1), error: null };
    },
  }; return q;
} } }));

beforeEach(() => { fixture.rows = {}; fixture.calls = []; fixture.fail = false; });
describe("complete overview reads", () => {
  it("loads >1000 weeks and late activities, filled cells and crews for weeks 2–5 across the ISO boundary", async () => {
    const lateWeeks = consecutiveIsoWeeks(2026, 53, 6).map((w, i) => ({ id: `late-${i}`, project_id: "case-example", ...w }));
    fixture.rows.project_weken = [...Array.from({ length: 1001 }, (_, i) => ({ id: `early-${i}` })), ...lateWeeks];
    fixture.rows.project_activiteiten = [...Array.from({ length: 1001 }, (_, i) => ({ id: `activity-${i}` })), { id: "late-task", project_id: "case-example" }];
    fixture.rows.planning_cellen = [...Array.from({ length: 1001 }, (_, i) => ({ id: `cell-${i}` })), ...lateWeeks.map(w => ({ id: `cell-${w.id}`, activiteit_id: "late-task", week_id: w.id, dag_index: 0, kleur_code: "montage" }))];
    fixture.rows.cel_monteurs = [...Array.from({ length: 1001 }, (_, i) => ({ cel_id: `early-cell-${i}` })), ...lateWeeks.map(w => ({ cel_id: `cell-${w.id}`, monteur_id: "crew-example" }))];
    const snapshot = await fetchOverviewSnapshot(2027, new AbortController().signal);
    expect(snapshot.weken).toHaveLength(1007);
    for (const nr of [2, 3, 4, 5]) {
      const week = snapshot.weken.find(w => w.jaar === 2027 && w.week_nr === nr)!;
      const cell = snapshot.cellen.find(c => c.week_id === week.id)!;
      expect(snapshot.activiteiten.find(a => a.id === cell.activiteit_id)?.project_id).toBe("case-example");
      expect(snapshot.celMonteurs.find(cm => cm.cel_id === cell.id)?.monteur_id).toBe("crew-example");
    }
    expect(fixture.calls.filter(c => c.table).every(c => c.orders.at(-1) === "id")).toBe(true);
    expect(fixture.calls).toContainEqual({ years: [2026, 2027, 2028] });
  });
  it("rejects the entire snapshot on a second-page failure", async () => {
    fixture.rows.project_weken = Array.from({ length: 600 }, (_, id) => ({ id }));
    fixture.fail = true;
    await expect(fetchOverviewSnapshot(2026, new AbortController().signal)).rejects.toThrow("page two failed");
  });
  it("continues after short server-capped pages until a successful empty read", async () => {
    const source = Array.from({ length: 1106 }, (_, id) => ({ id }));
    const read = vi.fn(async (from: number) => ({ data: source.slice(from, from + 137), error: null }));
    expect(await readAllOverviewPages(read, new AbortController().signal)).toEqual(source);
    expect(read.mock.calls.map(c => c[0])).toEqual([0, 137, 274, 411, 548, 685, 822, 959, 1096, 1106]);
  });
  it("never accepts an aborted page or issues the next page", async () => {
    const controller = new AbortController();
    const read = vi.fn(async () => { controller.abort(); return { data: [{ id: 1 }], error: null }; });
    await expect(readAllOverviewPages(read, controller.signal)).rejects.toThrow();
    expect(read).toHaveBeenCalledTimes(1);
  });
});
