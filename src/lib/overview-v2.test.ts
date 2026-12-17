import { describe, expect, it } from "vitest";
import {
  blokLabel, dayDeltaToPx, formatDagSpans, formatPeriode, formatWeekRange, gridWidth, opdrachtgeverKleur,
  pxToDayDelta, slotLeft, spanWidth, splitLocatie, splitSegmentsByFlag, statusSamenvatting, vrijeCapaciteit,
} from "./overview-v2";

describe("weekend-geometrie", () => {
  it("plaatst na elke 5 werkdagen één smalle weekendkolom", () => {
    expect(slotLeft(0, 44, 10)).toBe(0);
    expect(slotLeft(4, 44, 10)).toBe(176);
    expect(slotLeft(5, 44, 10)).toBe(230);
    expect(gridWidth(15, 44, 10)).toBe(15 * 44 + 20);
    expect(spanWidth(3, 6, 44, 10)).toBe(4 * 44 + 10);
    expect(gridWidth(12, 70, 0)).toBe(840);
  });
  it("rekent een sleepafstand om naar hetzelfde aantal werkdagen als zonder weekendkolom", () => {
    for (const days of [-12, -5, -1, 0, 1, 3, 5, 7, 10, 15]) {
      expect(pxToDayDelta(dayDeltaToPx(days, 44, 10), 44, 10)).toBe(days);
      expect(pxToDayDelta(days * 44, 44, 0)).toBe(days);
    }
    expect(pxToDayDelta(20, 44, 10)).toBe(0);
  });
});

describe("bloklabel uit de projectnaam", () => {
  it("splitst locatie en plaats en laat codes tussen haakjes weg", () => {
    expect(splitLocatie("Lammerenhof 14 - Zevenaar")).toEqual({ locatie: "Lammerenhof 14", plaats: "Zevenaar" });
    expect(splitLocatie("Zanderskamp 1, Doesburg")).toEqual({ locatie: "Zanderskamp 1", plaats: "Doesburg" });
    expect(splitLocatie("Clakenweg 102a (7 001 639)")).toEqual({ locatie: "Clakenweg 102a", plaats: "" });
    expect(splitLocatie(null)).toEqual({ locatie: "", plaats: "" });
  });
  it("toont een klusnaam en voor één dag een korte kluscode", () => {
    expect(blokLabel("Lammerenhof 14 - Zevenaar", 3)).toBe("Lammerenhof 14 · Zevenaar");
    expect(blokLabel("Lammerenhof 14 - Zevenaar", 2)).toBe("Lammerenhof 14");
    expect(blokLabel("Lammerenhof 14 - Zevenaar", 1)).toBe("LAM");
    expect(blokLabel("Zanderskamp 1, Doesburg", 1)).toBe("ZAN");
    expect(blokLabel("Bolderik", 1)).toBe("BOL");
    expect(blokLabel(null, 1)).toBe("KLU");
    expect(blokLabel("Clakenweg 102a (7 001 639)", 2)).toBe("Clakenweg 102a");
  });
});

describe("opdrachtgeverkleur", () => {
  it("koppelt de vaste kleuren op naam", () => {
    expect(opdrachtgeverKleur("van Gelder")).toBe("#B42336");
    expect(opdrachtgeverKleur("Circet")).toBe("#00637C");
    expect(opdrachtgeverKleur("Heijmans")).toBe("#A95700");
    expect(opdrachtgeverKleur("NH Montage")).toBe("#464B55");
    expect(opdrachtgeverKleur("Hanab Distribution B.V.")).toBe("#00416E");
  });
  it("geeft een nieuwe opdrachtgever steeds dezelfde reservekleur", () => {
    const kleur = opdrachtgeverKleur("Nieuwe Klant BV");
    expect(kleur).toMatch(/^#[0-9A-F]{6}$/i);
    expect(opdrachtgeverKleur("nieuwe klant bv")).toBe(kleur);
    expect(["#B42336", "#00637C", "#A95700", "#464B55", "#00416E"]).not.toContain(kleur);
  });
});

describe("datums", () => {
  it("vat aaneengesloten werkdagen samen, ook over het weekend", () => {
    const d = (day: number) => new Date(2027, 0, day);
    expect(formatDagSpans([d(12)])).toBe("di 12 jan");
    expect(formatDagSpans([d(15), d(18), d(19)])).toBe("vr 15 – di 19 jan");
    expect(formatDagSpans([d(21), d(11), d(12)])).toBe("ma 11 – di 12 jan, do 21 jan");
  });
  it("schrijft de periode en de weekkop zoals in het ontwerp", () => {
    expect(formatPeriode(new Date(2027, 0, 11), new Date(2027, 0, 29), 2, 4)).toBe("11 – 29 januari 2027 · week 2 t/m 4");
    expect(formatPeriode(new Date(2026, 11, 28), new Date(2027, 0, 8), 53, 1)).toBe("28 december 2026 – 8 januari 2027 · week 53 t/m 1");
    expect(formatWeekRange(new Date(2027, 0, 11), new Date(2027, 0, 15))).toBe("11–15 jan");
  });
});

describe("blokken en tegels", () => {
  it("splitst een blok waar 'met monteur' wisselt", () => {
    expect(splitSegmentsByFlag([{ startSlot: 0, endSlot: 4 }], new Set([0, 1, 4]))).toEqual([
      { startSlot: 0, endSlot: 1, flag: true },
      { startSlot: 2, endSlot: 3, flag: false },
      { startSlot: 4, endSlot: 4, flag: true },
    ]);
  });
  it("vat statussen samen in vaste volgorde", () => {
    expect(statusSamenvatting(["concept", "gepland", "gepland", null, "on_hold"])).toBe("2 gepland · 2 concept · 1 on hold");
  });
  it("telt vrije mandagen en kiest de top 3", () => {
    const monteurs = [{ id: "a", naam: "Anna" }, { id: "b", naam: "Bas" }, { id: "c", naam: "Cor" }, { id: "d", naam: "Dirk" }];
    const result = vrijeCapaciteit(monteurs, new Map([["a", 2], ["b", 9], ["c", 5], ["d", 7]]));
    expect(result.totaal).toBe(23);
    expect(result.top.map((r) => r.naam)).toEqual(["Bas", "Dirk", "Cor"]);
  });
});
