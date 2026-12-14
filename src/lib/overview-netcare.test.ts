import { describe, expect, it } from "vitest";
import { buildNetCareDays, netCareBySlot, netCareDayForActivities, netCareDetail } from "./overview-netcare";

const projects = [
  { id: "veld", case_nummer: "CIRCET-SNZ-0204405", station_naam: "Veldlaan 1", opdrachtgever_id: "circet" },
  { id: "klaver", case_nummer: "CIRCET-SNZ-2000247", station_naam: "Klaverblad", opdrachtgever_id: "circet" },
  { id: "beemd", case_nummer: "CIRCET-SNZ-0204563", station_naam: "Beemd 1", opdrachtgever_id: "circet" },
  { id: "other", case_nummer: "CIRCET-SNZ-other", station_naam: "Ander project", opdrachtgever_id: "other" },
];
const names = [{ id: "circet", naam: "Circet" }, { id: "other", naam: "Van Gelder" }];
const weeks = [
  { id: "v8", project_id: "veld", jaar: 2027, week_nr: 8 },
  { id: "k14", project_id: "klaver", jaar: 2027, week_nr: 14 },
  { id: "b14", project_id: "beemd", jaar: 2027, week_nr: 14 },
  { id: "o8", project_id: "other", jaar: 2027, week_nr: 8 },
];
const activities = [
  { id: "vls", project_id: "veld", naam: "NetCare / schakelen LS" },
  { id: "vms", project_id: "veld", naam: "NetCare / schakelen MS" },
  { id: "cold", project_id: "veld", naam: "Koude werkzaamheden" },
  { id: "warm", project_id: "veld", naam: "Warme werkzaamheden" },
  { id: "civil", project_id: "veld", naam: "Civiel" },
  { id: "kls", project_id: "klaver", naam: "NetCare / schakelen LS" },
  { id: "bls", project_id: "beemd", naam: "NetCare / schakelen LS" },
  { id: "ols", project_id: "other", naam: "NetCare / schakelen LS" },
];
const cell = (activity: string, week: string, day: number, color = "c2") => ({ activiteit_id: activity, week_id: week, dag_index: day, kleur_code: color });
const cells = [cell("vls", "v8", 3), cell("vms", "v8", 3), cell("vls", "v8", 3),
  cell("vls", "v8", 4), cell("cold", "v8", 4, "c1"), cell("warm", "v8", 0), cell("civil", "v8", 1),
  cell("kls", "k14", 2), cell("bls", "b14", 2), cell("ols", "o8", 3)];
const build = () => buildNetCareDays(projects, activities, cells, weeks, names);

describe("exact NetCare overview projection", () => {
  it("merges Veldlaan 1 on 25 February into one N containing LS and MS without mutating input", () => {
    const before = JSON.stringify({ projects, activities, cells, weeks, names });
    const days = build().filter(day => day.projectId === "veld" && day.date === "2027-02-25");
    expect(days).toHaveLength(1);
    expect(days[0].voltages).toEqual(["LS", "MS"]);
    expect(JSON.stringify({ projects, activities, cells, weeks, names })).toBe(before);
  });
  it("retains 26 February despite the cold-labelled companion", () => {
    expect(build().find(day => day.date === "2027-02-26")?.voltages).toEqual(["LS"]);
  });
  it("excludes ordinary warm, civil-only dates and non-Circet projects", () => {
    expect(build().map(day => `${day.projectId}:${day.date}`)).toEqual([
      "veld:2027-02-25", "veld:2027-02-26", "beemd:2027-04-07", "klaver:2027-04-07",
    ]);
    expect(netCareDayForActivities({ ...projects[0], case_nummer: "OTHER" }, "Circet", { jaar: 2027, wnr: 8, dag: 3 }, ["NetCare / schakelen LS"])).toBeNull();
    expect(netCareDayForActivities(projects[0], "Circet", { jaar: 2027, wnr: 8, dag: 3 }, ["Warme werkzaamheden NetCare", "netcare / schakelen LS"])).toBeNull();
  });
  it("keeps Klaverblad and Beemd 1 distinct at the exact 7 April slot when collapsed", () => {
    const slots = Array.from({ length: 5 }, (_, dag) => ({ index: dag, pairs: [{ jaar: 2027, wnr: 14, dag }] }));
    const grouped = netCareBySlot(build(), new Set(["klaver", "beemd"]), slots);
    expect([...grouped.keys()]).toEqual([2]);
    expect(grouped.get(2)?.map(day => [day.site, day.date])).toEqual([["Beemd 1", "2027-04-07"], ["Klaverblad", "2027-04-07"]]);
    expect(netCareBySlot(build(), new Set(["klaver"]), slots).get(2)).toHaveLength(1);
  });
  it("week and month zoom preserve exact dates, sites and ISO year in details", () => {
    const pairs = Array.from({ length: 5 }, (_, dag) => ({ jaar: 2027, wnr: 8, dag }));
    const week = netCareBySlot(build(), new Set(["veld"]), [{ index: 0, pairs }]);
    expect(week.get(0)?.map(day => day.date)).toEqual(["2027-02-25", "2027-02-26"]);
    const month = netCareBySlot(build(), new Set(["klaver", "beemd"]), [{ index: 0, pairs: [{ jaar: 2027, wnr: 14, dag: 2 }, { jaar: 2027, wnr: 15, dag: 2 }] }]);
    expect(month.get(0)?.map(day => netCareDetail(day))).toEqual([
      expect.stringContaining("7 april 2027 · Beemd 1"), expect.stringContaining("7 april 2027 · Klaverblad"),
    ]);
    expect(netCareBySlot(build(), new Set(["veld"]), [{ index: 0, pairs: [{ jaar: 2026, wnr: 8, dag: 3 }] }]).size).toBe(0);
  });
  it("displays unknown voltage and unconfirmed time honestly, including on mobile", () => {
    const day = netCareDayForActivities(projects[0], "Circet", { jaar: 2027, wnr: 8, dag: 3 }, ["NetCare / niveau afstemmen", "NetCare / schakelen LS"])!;
    expect(day.voltages).toEqual(["LS", "Niveau nog af te stemmen"]);
    expect(netCareDetail(day)).toContain("Tijd nog af te stemmen");
    expect(netCareDetail(day)).not.toMatch(/\d{1,2}:\d{2}|vastgezet|slot bevestigd/i);
  });
  it("ignores invalid days, unplanned cells and mismatched project/week links", () => {
    expect(buildNetCareDays(projects, activities, [cell("vls", "v8", 5), cell("vls", "v8", -1), cell("vls", "v8", 1.5), cell("vls", "k14", 3), { ...cell("vls", "v8", 3), kleur_code: null }], weeks, names)).toEqual([]);
  });
});