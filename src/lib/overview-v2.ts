// Pure weergave-afleidingen voor het desktop-Overzicht (geen data, geen state).

export const WEEK_GAP = 10;

const NL_MAAND_KORT = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
const NL_MAAND_LANG = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
const NL_DAG_KORT = ["zo", "ma", "di", "wo", "do", "vr", "za"];

// ---------- Geometrie: weekend als smalle kolom tussen weken ----------
export function slotLeft(index: number, cellW: number, gap: number, perGroup = 5): number {
  return index * cellW + (gap > 0 ? Math.floor(index / perGroup) * gap : 0);
}
export function gridWidth(count: number, cellW: number, gap: number, perGroup = 5): number {
  if (count <= 0) return 0;
  return slotLeft(count - 1, cellW, gap, perGroup) + cellW;
}
export function spanWidth(start: number, end: number, cellW: number, gap: number, perGroup = 5): number {
  return slotLeft(end, cellW, gap, perGroup) + cellW - slotLeft(start, cellW, gap, perGroup);
}
/** Sleepafstand in pixels → hele werkdagen; een week is 5 cellen plus één weekendkolom. */
export function pxToDayDelta(dx: number, cellW: number, gap: number, perGroup = 5): number {
  const pitch = cellW + gap / perGroup;
  if (pitch <= 0) return 0;
  const days = Math.round(dx / pitch);
  return days === 0 ? 0 : days;
}
export function dayDeltaToPx(days: number, cellW: number, gap: number, perGroup = 5): number {
  return days * cellW + Math.trunc(days / perGroup) * gap;
}

// ---------- Namen en labels ----------
export function voornaam(naam: string): string {
  return naam.trim().split(/\s+/)[0] ?? "";
}

/** "Lammerenhof 14 - Zevenaar" → locatie + plaats; codes tussen haakjes vallen weg. */
export function splitLocatie(naam: string | null | undefined): { locatie: string; plaats: string } {
  const clean = (naam ?? "").replace(/\s*[([][^)\]]*[)\]]\s*$/, "").trim();
  if (!clean) return { locatie: "", plaats: "" };
  const dash = clean.lastIndexOf(" - ");
  const comma = clean.lastIndexOf(", ");
  const at = Math.max(dash, comma);
  if (at <= 0) return { locatie: clean, plaats: "" };
  const sepLen = at === dash ? 3 : 2;
  return { locatie: clean.slice(0, at).trim(), plaats: clean.slice(at + sepLen).trim() };
}

/** Eén dag krijgt een herkenbare kluscode; langere blokken behouden de locatie. */
export function blokLabel(naam: string | null | undefined, dagen: number): string {
  const { locatie, plaats } = splitLocatie(naam);
  if (dagen <= 1) return (locatie || plaats || "Klus").replace(/[^\p{L}\p{N}]/gu, "").slice(0, 3).toUpperCase();
  if (dagen >= 3) return plaats ? `${locatie} · ${plaats}` : locatie;
  return locatie || plaats || "Klus";
}

// ---------- Opdrachtgeverkleur ----------
const VASTE_KLEUREN: Array<[string, string]> = [
  ["gelder", "#B42336"],
  ["circet", "#00637C"],
  ["heijmans", "#A95700"],
  ["nh montage", "#464B55"],
  ["hanab", "#00416E"],
];
const RESERVE_KLEUREN = ["#F5C4A1", "#B8E08A", "#F2E08A", "#8FD3E8", "#E3A9E0", "#C7B299"];
export const KLEUR_ZONDER_OPDRACHTGEVER = "#9DB8D6";

export function opdrachtgeverKleur(naam: string | null | undefined): string {
  const n = (naam ?? "").trim().toLowerCase();
  if (!n) return KLEUR_ZONDER_OPDRACHTGEVER;
  for (const [needle, hex] of VASTE_KLEUREN) if (n.includes(needle)) return hex;
  let hash = 0;
  for (let i = 0; i < n.length; i++) hash = (hash * 31 + n.charCodeAt(i)) >>> 0;
  return RESERVE_KLEUREN[hash % RESERVE_KLEUREN.length];
}

/** "#ED93B1" → "237 147 177", bruikbaar als rgb(var / alpha). */
export function hexToTriplet(hex: string): string {
  const h = hex.replace("#", "");
  return `${parseInt(h.slice(0, 2), 16)} ${parseInt(h.slice(2, 4), 16)} ${parseInt(h.slice(4, 6), 16)}`;
}

// ---------- Datums ----------
function dagLabel(d: Date): string {
  return `${NL_DAG_KORT[d.getDay()]} ${d.getDate()}`;
}
function isVolgendeWerkdag(a: Date, b: Date): boolean {
  const next = new Date(a.getFullYear(), a.getMonth(), a.getDate() + 1);
  while (next.getDay() === 0 || next.getDay() === 6) next.setDate(next.getDate() + 1);
  return next.getFullYear() === b.getFullYear() && next.getMonth() === b.getMonth() && next.getDate() === b.getDate();
}
/** Aaneengesloten werkdagen samengevat: "ma 18 – vr 22 jan, di 26 jan". */
export function formatDagSpans(dates: Date[]): string {
  const sorted = [...dates].sort((a, b) => a.getTime() - b.getTime());
  const spans: Array<[Date, Date]> = [];
  for (const d of sorted) {
    const last = spans[spans.length - 1];
    if (last && last[1].getTime() === d.getTime()) continue;
    if (last && isVolgendeWerkdag(last[1], d)) last[1] = d;
    else spans.push([d, d]);
  }
  return spans
    .map(([a, b]) => {
      if (a.getTime() === b.getTime()) return `${dagLabel(a)} ${NL_MAAND_KORT[a.getMonth()]}`;
      if (a.getMonth() === b.getMonth()) return `${dagLabel(a)} – ${dagLabel(b)} ${NL_MAAND_KORT[b.getMonth()]}`;
      return `${dagLabel(a)} ${NL_MAAND_KORT[a.getMonth()]} – ${dagLabel(b)} ${NL_MAAND_KORT[b.getMonth()]}`;
    })
    .join(", ");
}

/** "11 – 29 januari 2027 · week 2 t/m 4" */
export function formatPeriode(min: Date | null, max: Date | null, eersteWeek: number, laatsteWeek: number): string {
  if (!min || !max) return "";
  const weken = eersteWeek === laatsteWeek ? `week ${eersteWeek}` : `week ${eersteWeek} t/m ${laatsteWeek}`;
  const eind = `${max.getDate()} ${NL_MAAND_LANG[max.getMonth()]} ${max.getFullYear()}`;
  let begin = `${min.getDate()}`;
  if (min.getFullYear() !== max.getFullYear()) begin += ` ${NL_MAAND_LANG[min.getMonth()]} ${min.getFullYear()}`;
  else if (min.getMonth() !== max.getMonth()) begin += ` ${NL_MAAND_LANG[min.getMonth()]}`;
  return `${begin} – ${eind} · ${weken}`;
}

/** "11–15 jan" voor de weekkop. */
export function formatWeekRange(a: Date, b: Date): string {
  if (a.getMonth() === b.getMonth()) return `${a.getDate()}–${b.getDate()} ${NL_MAAND_KORT[b.getMonth()]}`;
  return `${a.getDate()} ${NL_MAAND_KORT[a.getMonth()]} – ${b.getDate()} ${NL_MAAND_KORT[b.getMonth()]}`;
}

// ---------- Blokken ----------
export interface SlotSegment { startSlot: number; endSlot: number }
/** Splitst aaneengesloten blokken waar "met monteur" wisselt, zodat gevuld en gestippeld naast elkaar kunnen staan. */
export function splitSegmentsByFlag(segments: SlotSegment[], flagged: ReadonlySet<number>): Array<SlotSegment & { flag: boolean }> {
  const out: Array<SlotSegment & { flag: boolean }> = [];
  for (const seg of segments) {
    let cur: (SlotSegment & { flag: boolean }) | null = null;
    for (let i = seg.startSlot; i <= seg.endSlot; i++) {
      const flag = flagged.has(i);
      if (cur && cur.flag === flag) cur.endSlot = i;
      else {
        if (cur) out.push(cur);
        cur = { startSlot: i, endSlot: i, flag };
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

// ---------- Tegels ----------
const STATUS_VOLGORDE = ["in_uitvoering", "gepland", "concept", "on_hold", "afgerond"];
const STATUS_TEKST: Record<string, string> = {
  in_uitvoering: "in uitvoering", gepland: "gepland", concept: "concept", on_hold: "on hold", afgerond: "afgerond",
};
/** "13 gepland · 2 concept" */
export function statusSamenvatting(statussen: Array<string | null | undefined>): string {
  const counts = new Map<string, number>();
  for (const s of statussen) counts.set(s ?? "concept", (counts.get(s ?? "concept") ?? 0) + 1);
  return STATUS_VOLGORDE.filter((s) => counts.has(s)).map((s) => `${counts.get(s)} ${STATUS_TEKST[s]}`).join(" · ");
}

export function vrijeCapaciteit(monteurs: Array<{ id: string; naam: string }>, vrijeDagen: ReadonlyMap<string, number>) {
  const rows = monteurs.map((m) => ({ naam: m.naam, dagen: Math.max(0, vrijeDagen.get(m.id) ?? 0) }));
  const totaal = rows.reduce((sum, r) => sum + r.dagen, 0);
  const top = [...rows].sort((a, b) => b.dagen - a.dagen || a.naam.localeCompare(b.naam, "nl")).slice(0, 3);
  return { totaal, top };
}

export function routeUrl(bestemming: string): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(bestemming)}`;
}
