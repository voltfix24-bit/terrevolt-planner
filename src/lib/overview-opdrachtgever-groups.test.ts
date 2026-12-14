import { describe, expect, it } from "vitest";
import {
  UNASSIGNED_GROUP_ID,
  combinedProjectSlots,
  contiguousSlotSegments,
  groupOverviewProjects,
  parseCollapsedOverviewGroups,
} from "./overview-opdrachtgever-groups";

const customers = [
  { id: "vg", naam: "Van Gelder" },
  { id: "ci", naam: "Circet" },
  { id: "hm", naam: "Heijmans" },
];

describe("groepering planningsoverzicht", () => {
  it("maakt automatisch groepen per opdrachtgever en sorteert de groepsnamen", () => {
    const groups = groupOverviewProjects([
      { id: "p1", opdrachtgever_id: "vg" },
      { id: "p2", opdrachtgever_id: "hm" },
      { id: "p3", opdrachtgever_id: "ci" },
    ], customers);
    expect(groups.map((group) => group.naam)).toEqual(["Circet", "Heijmans", "Van Gelder"]);
  });

  it("behoudt de bestaande projectvolgorde binnen iedere groep zonder input te muteren", () => {
    const projects = [
      { id: "later", opdrachtgever_id: "vg" },
      { id: "eerder", opdrachtgever_id: "vg" },
      { id: "andere", opdrachtgever_id: "ci" },
    ];
    const snapshot = structuredClone(projects);
    const groups = groupOverviewProjects(projects, customers);
    expect(groups.find((group) => group.id === "vg")?.projects.map((p) => p.id)).toEqual(["later", "eerder"]);
    expect(projects).toEqual(snapshot);
  });

  it("geeft een nieuwe opdrachtgever automatisch een eigen groep", () => {
    const groups = groupOverviewProjects([{ id: "p1", opdrachtgever_id: "nieuw" }], customers);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ id: "nieuw", naam: "Onbekende opdrachtgever" });
  });

  it("bundelt projecten zonder opdrachtgever onderaan", () => {
    const groups = groupOverviewProjects([
      { id: "zonder", opdrachtgever_id: null },
      { id: "met", opdrachtgever_id: "vg" },
    ], customers);
    expect(groups.at(-1)).toMatchObject({ id: UNASSIGNED_GROUP_ID, naam: "Geen opdrachtgever" });
  });
});

describe("samenvattende groepsplanning", () => {
  it("combineert geplande datums van alle onderliggende projecten", () => {
    const slots = combinedProjectSlots(["a", "b"], new Map([
      ["a", new Set([1, 2])],
      ["b", new Set([2, 4])],
    ]));
    expect([...slots].sort((a, b) => a - b)).toEqual([1, 2, 4]);
  });

  it("maakt aaneengesloten balken en splitst bij een lege kolom", () => {
    expect(contiguousSlotSegments(new Set([0, 1, 2, 5, 99, -1]), 7)).toEqual([
      { startSlot: 0, endSlot: 2 },
      { startSlot: 5, endSlot: 5 },
    ]);
  });
});

describe("bewaarde groepsstatus", () => {
  it("leest alleen geldige opgeslagen groep-id's", () => {
    expect([...parseCollapsedOverviewGroups('["vg","hm"]')]).toEqual(["vg", "hm"]);
    expect(parseCollapsedOverviewGroups("kapot").size).toBe(0);
    expect(parseCollapsedOverviewGroups('{"vg":true}').size).toBe(0);
  });
});
