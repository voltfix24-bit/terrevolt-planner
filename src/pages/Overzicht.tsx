import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, ChevronDown, ChevronLeft, ChevronRight, Eye, EyeOff, GripVertical, ListTree, PanelLeftClose, PanelLeftOpen, Printer, RotateCcw, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { toast } from "sonner";
import {
  exportGanttPDF,
  type GanttExportMode,
  type GanttMonteurWeergave,
  type GanttPrintLayout,
} from "@/lib/gantt-export";
import { supabase } from "@/integrations/supabase/client";
import {
  DAG_LABELS,
  addIsoWeeks,
  consecutiveIsoWeeks,
  formatDate,
  getMondayOfWeek,
  weekDeltaIso,
} from "@/lib/planning-types";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";
import { useConfirm, describeShift } from "@/components/ConfirmDialog";
import { setAuditLabel } from "@/lib/audit";
import { normalizeProjectWeeks } from "@/lib/project-weken";
import { buildProjectCellDates, compareOverviewProjects, computeBucketClient, planningCategory } from "@/lib/project-overview-sort";
import {
  combinedProjectSlots,
  contiguousSlotSegments,
  groupOverviewProjects,
  parseCollapsedOverviewGroups,
  type OverviewProjectGroup,
} from "@/lib/overview-opdrachtgever-groups";
import { assessPlanningRange, type PlanningWeek } from "@/lib/planning-safety";
import { PlanningCleanupButton } from "@/components/PlanningCleanupButton";
import { useOverviewData } from "@/hooks/use-overview-data";
import { PageLoader } from "@/components/Loaders";
import { NetCareMarker } from "@/components/NetCareMarker";
import { buildNetCareDays, netCareBySlot } from "@/lib/overview-netcare";
import {
  WEEK_GAP, blokLabel, dayDeltaToPx, formatDagSpans, formatPeriode, formatWeekRange, gridWidth, hexToTriplet,
  opdrachtgeverKleur, pxToDayDelta, routeUrl, slotLeft, spanWidth, splitLocatie, splitSegmentsByFlag,
  statusSamenvatting, voornaam, vrijeCapaciteit,
} from "@/lib/overview-v2";
import { Avatar } from "@/components/overzicht/Avatar";
import { OverzichtHeader, type OverzichtZoom } from "@/components/overzicht/OverzichtHeader";
import type { OverzichtKpiData } from "@/components/overzicht/OverzichtKpis";
import { OverzichtDetailPanel, type OverzichtDetail } from "@/components/overzicht/OverzichtDetailPanel";
import { OverzichtLegend } from "@/components/overzicht/OverzichtLegend";
import { OpdrachtgeverChips, type OpdrachtgeverChip } from "@/components/overzicht/OpdrachtgeverChips";
import "./overzicht-v2.css";

// ============== Constants ==============
const SIDEBAR_W = 260;
const SIDEBAR_W_COLLAPSED = 48;
const ROW_H_MONTEUR = 52;
const ROW_H_PROJECT = 80;
const ROW_H_ACTIVITEIT = 36;
const ROW_H_GROUP = 48;
const GROUP_CONTROLS_H = 40;
const HEADER_H = 56;
const SEC_H = 40;
const SUB_H = 32;
const PROJ_H = 44;
const DETAIL_PANEL_W = 360;
const DAYS_PER_WEEK = 5;
const PILL_H_MONTEUR = 34;
const PILL_H_PROJECT = 26;

// Alleen weergave: welk blok in het detailpaneel staat. Wijzigt niets in de planning.
type SelectedBlock =
  | { kind: "monteur"; monteurId: string; projectIds: string[]; startSlot: number; endSlot: number }
  | { kind: "project"; projectId: string; startSlot: number; endSlot: number };

// Border tokens — applied to EVERY cell so the raster is always visible
const BORDER_CELL_RIGHT = "1px solid var(--ov-line)";
const BG_CURRENT_GROUP = "rgb(24 168 74 / 0.03)";
const BG_TODAY = "rgb(24 168 74 / 0.10)";

// Scale config
type Scale = "maand" | "kwartaal" | "jaar";

const CELL_W_BY_SCALE: Record<Scale, number> = {
  maand: 44,
  kwartaal: 52,
  jaar: 64,
};

const NL_MONTHS = [
  "Jan", "Feb", "Mrt", "Apr", "Mei", "Jun",
  "Jul", "Aug", "Sep", "Okt", "Nov", "Dec",
];
const NL_MONTHS_LONG = [
  "Januari", "Februari", "Maart", "April", "Mei", "Juni",
  "Juli", "Augustus", "September", "Oktober", "November", "December",
];


// Compact date-range formatter for the project card subtitle.
// Examples: "12 mei → 20 mei", "12 mei → 3 jun '25", "vanaf 12 mei", "tot 20 mei".
function formatDateRangeShort(from: string | null, to: string | null): string {
  const parse = (s: string | null): Date | null => {
    if (!s) return null;
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
  };
  const fmt = (d: Date, withYear: boolean) =>
    `${d.getDate()} ${NL_MONTHS[d.getMonth()].toLowerCase()}${withYear ? ` '${String(d.getFullYear()).slice(2)}` : ""}`;
  const a = parse(from);
  const b = parse(to);
  if (!a && !b) return "";
  if (a && !b) return `vanaf ${fmt(a, false)}`;
  if (!a && b) return `tot ${fmt(b, false)}`;
  const sameYear = a!.getFullYear() === b!.getFullYear();
  const currentYear = new Date().getFullYear();
  const showYearA = !sameYear;
  const showYearB = !sameYear || a!.getFullYear() !== currentYear;
  return `${fmt(a!, showYearA)} → ${fmt(b!, showYearB)}`;
}

// Short single-date formatter: "12 mei" or "12 mei '25" if not current year.
function formatDateShort(s: string | null): string {
  if (!s) return "—";
  const d = new Date(s);
  if (isNaN(d.getTime())) return "—";
  const currentYear = new Date().getFullYear();
  const withYear = d.getFullYear() !== currentYear;
  return `${d.getDate()} ${NL_MONTHS[d.getMonth()].toLowerCase()}${withYear ? ` '${String(d.getFullYear()).slice(2)}` : ""}`;
}

type Status = "concept" | "gepland" | "in_uitvoering" | "on_hold" | "afgerond";

interface Project {
  id: string;
  case_nummer: string | null;
  station_naam: string | null;
  status: Status | null;
  jaar: number | null;
  created_at: string | null;
  gsu_datum: string | null;
  geu_datum: string | null;
  bouwkundig_benodigd: string | null;
  bouwkundig_dagen: number | null;
  asbest_benodigd: string | null;
  asbest_dagen: number | null;
  planning_sort_order: number | null;
  planning_sort_bucket: string | null;
  opdrachtgever_id: string | null;
}

interface Opdrachtgever {
  id: string;
  naam: string;
}

// LocalStorage keys for client-side "hide project" preferences.
const LS_HIDDEN_PROJECTS = "overzicht.hiddenProjectIds";
const LS_SHOW_HIDDEN = "overzicht.showHidden";
const LS_FILTER_OPDRACHTGEVER = "overzicht.filterOpdrachtgeverId";
const LS_COLLAPSED_GROUPS = "overzicht.collapsedOpdrachtgeverIds";

function loadCollapsedGroups(): Set<string> {
  if (typeof window === "undefined") return new Set();
  return parseCollapsedOverviewGroups(window.localStorage.getItem(LS_COLLAPSED_GROUPS));
}

function loadHiddenSet(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(LS_HIDDEN_PROJECTS);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((x): x is string => typeof x === "string")) : new Set();
  } catch {
    return new Set();
  }
}

interface Week {
  id: string;
  project_id: string | null;
  week_nr: number;
  jaar: number;
  positie: number;
}

interface Activiteit {
  id: string;
  project_id: string | null;
  naam: string;
  capaciteit_type: string | null;
  positie: number | null;
}

interface Cel {
  id: string;
  activiteit_id: string | null;
  week_id: string | null;
  dag_index: number;
  kleur_code: string | null;
}

interface Monteur {
  id: string;
  naam: string;
  type: string;
  aanwijzing_ms: string | null;
  aanwijzing_ls: string | null;
  werkdagen: number[] | null;
}

interface CelMonteur {
  cel_id: string | null;
  monteur_id: string | null;
}

// One column in the grid (a "slot"). A slot covers one or more (week_nr, dag_index) pairs.
interface Slot {
  index: number;
  // (week_nr, dag_index) pairs covered by this slot
  pairs: Array<{ jaar: number; wnr: number; dag: number }>;
  // header info
  primaryLabel: string;       // e.g. "MA" / "Wk 18" / "Mei"
  secondaryLabel?: string;    // e.g. "27/4" / "" / ""
  // group label that this slot belongs to (e.g. week label for maand, month label for kwartaal/jaar)
  groupLabel: string;
  // groupKey is shared across slots in the same group (so we render the group header once)
  groupKey: string;
  // is this the last slot of its visible group? (-> stronger right border)
  isLastInGroup: boolean;
  // tint hints
  isCurrentGroup: boolean;
  isToday: boolean;
  // feestdag (NL) — only relevant for "maand" scale where each slot is a single day
  isFeestdag?: boolean;
  feestdagNaam?: string;
}

// ============== Helpers ==============
function dayKey(jaar: number, week_nr: number, dag_index: number): string {
  return `${jaar}-${week_nr}-${dag_index}`;
}

function dateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getCurrentISOWeek(): { week: number; year: number } {
  const now = new Date();
  const target = new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()),
  );
  const dayNr = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNr + 3);
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  const firstDayNr = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNr + 3);
  const week =
    1 +
    Math.round(
      (target.getTime() - firstThursday.getTime()) /
        (7 * 24 * 3600 * 1000),
    );
  return { week, year: target.getUTCFullYear() };
}

function isoWeekOf(d: Date): { week: number; year: number } {
  const target = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNr = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNr + 3);
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  const firstDayNr = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNr + 3);
  const week =
    1 +
    Math.round(
      (target.getTime() - firstThursday.getTime()) / (7 * 24 * 3600 * 1000),
    );
  return { week, year: target.getUTCFullYear() };
}

function statusColor(status: Status | null): { bg: string; text: string; label: string } {
  switch (status) {
    case "gepland":
      return { bg: "var(--ov-pill-gepland-bg)", text: "var(--ov-pill-gepland-fg)", label: "Gepland" };
    case "in_uitvoering":
      return { bg: "var(--ov-pill-gepland-bg)", text: "var(--ov-pill-gepland-fg)", label: "In uitvoering" };
    case "on_hold":
      return { bg: "var(--ov-pill-hold-bg)", text: "var(--ov-pill-hold-fg)", label: "On hold" };
    case "afgerond":
      return { bg: "var(--ov-pill-done-bg)", text: "var(--ov-pill-done-fg)", label: "Afgerond" };
    case "concept":
    default:
      return { bg: "var(--ov-pill-concept-bg)", text: "var(--ov-pill-concept-fg)", label: "Concept" };
  }
}

function colorHexFor(code: string): string {
  const map: Record<string, string> = {
    c1: "#00642f", c2: "#fdcb35", c3: "#1a4a2e", c4: "#0f766e",
    c5: "#1d4ed8", c6: "#dc2626", c7: "#9333ea", c8: "#ea580c",
    c9: "#0891b2", c10: "#65a30d", c11: "#be185d", c12: "#78716c",
  };
  return map[code] ?? "#888888";
}

// Number of ISO weeks for a year (52 or 53). Approximation: 52 unless year contains a Thursday on Dec 31 or Jan 1.
function weeksInYear(year: number): number {
  const d = new Date(year, 11, 28);
  // ISO week of Dec 28 is always last week of year
  const tmp = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNr = (tmp.getUTCDay() + 6) % 7;
  tmp.setUTCDate(tmp.getUTCDate() - dayNr + 3);
  const firstThursday = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 4));
  const firstDayNr = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNr + 3);
  return 1 + Math.round((tmp.getTime() - firstThursday.getTime()) / (7 * 24 * 3600 * 1000));
}

// Quarter (1..4) for an ISO week_nr (approximate, based on Monday's month)
function quarterOfWeek(wnr: number, jaar: number): number {
  const monday = getMondayOfWeek(wnr, jaar);
  return Math.floor(monday.getMonth() / 3) + 1;
}

// First week_nr of a quarter q (1..4)
function firstWeekOfQuarter(q: number, jaar: number): number {
  const wkCount = weeksInYear(jaar);
  for (let w = 1; w <= wkCount; w++) {
    if (quarterOfWeek(w, jaar) === q) return w;
  }
  return 1;
}

// ============== Page ==============
export default function Overzicht() {
  const navigate = useNavigate();
  const confirmShift = useConfirm();

  const initialIso = useMemo(() => getCurrentISOWeek(), []);
  const [jaar, setJaar] = useState<number>(initialIso.year);
  const [scale, setScale] = useState<Scale>("maand");
  const [startWeek, setStartWeek] = useState<number>(initialIso.week);
  // Alleen weergave: zoom binnen de maand-schaal, detailpaneel en geselecteerd blok.
  const [zoom, setZoom] = useState<"3wkn" | "11wkn">("11wkn");
  const [panelOpen, setPanelOpen] = useState(true);
  const [selected, setSelected] = useState<SelectedBlock | null>(null);
  const [highlightOpdrachtgeverId, setHighlightOpdrachtgeverId] = useState<string | null>(null);
  // De selectie wijst naar vakjes van de zichtbare periode; bij bladeren of zoomen vervalt ze.
  useEffect(() => { setSelected(null); }, [startWeek, jaar, scale, zoom]);

  const { snapshot, error: loadError, isFetching, refresh, refreshAfterEdit } = useOverviewData(jaar);
  const projecten = (snapshot?.projecten ?? []) as Project[];
  const weken = (snapshot?.weken ?? []) as Week[];
  const activiteiten = (snapshot?.activiteiten ?? []) as Activiteit[];
  const cellen = (snapshot?.cellen ?? []) as Cel[];
  const monteurs = (snapshot?.monteurs ?? []) as Monteur[];
  const celMonteurs = (snapshot?.celMonteurs ?? []) as CelMonteur[];
  const feestdagen = snapshot?.feestdagen ?? [];
  const afwezigheid = snapshot?.afwezigheid ?? [];
  const opdrachtgevers = (snapshot?.opdrachtgevers ?? []) as Opdrachtgever[];
  const netCareDays = useMemo(() => buildNetCareDays(projecten, activiteiten, cellen, weken, opdrachtgevers), [projecten, activiteiten, cellen, weken, opdrachtgevers]);

  const [medewerkersOpen, setMedewerkersOpen] = useState(true);
  const [schakelOpen, setSchakelOpen] = useState(true);
  const [montageOpen, setMontageOpen] = useState(true);
  const [projectenOpen, setProjectenOpen] = useState(true);
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(new Set());
  const [collapsedOpdrachtgeverGroups, setCollapsedOpdrachtgeverGroups] = useState<Set<string>>(() => loadCollapsedGroups());
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 768 : false,
  );
  const sidebarW = sidebarCollapsed ? SIDEBAR_W_COLLAPSED : SIDEBAR_W;

  // Mobile filter panel
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterProjectId, setFilterProjectId] = useState<string>("");
  const [filterMonteurId, setFilterMonteurId] = useState<string>("");
  const [filterStatus, setFilterStatus] = useState<string>("");
  const [filterOpdrachtgeverId, setFilterOpdrachtgeverId] = useState<string>(() =>
    typeof window !== "undefined" ? window.localStorage.getItem(LS_FILTER_OPDRACHTGEVER) ?? "" : "",
  );
  const [hiddenProjectIds, setHiddenProjectIds] = useState<Set<string>>(() => loadHiddenSet());
  const [showHidden, setShowHidden] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.localStorage.getItem(LS_SHOW_HIDDEN) === "1" : false,
  );

  // Persist hide/filter preferences to localStorage.
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(LS_HIDDEN_PROJECTS, JSON.stringify([...hiddenProjectIds]));
  }, [hiddenProjectIds]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(LS_SHOW_HIDDEN, showHidden ? "1" : "0");
  }, [showHidden]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (filterOpdrachtgeverId) {
      window.localStorage.setItem(LS_FILTER_OPDRACHTGEVER, filterOpdrachtgeverId);
    } else {
      window.localStorage.removeItem(LS_FILTER_OPDRACHTGEVER);
    }
  }, [filterOpdrachtgeverId]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(LS_COLLAPSED_GROUPS, JSON.stringify([...collapsedOpdrachtgeverGroups]));
  }, [collapsedOpdrachtgeverGroups]);

  const toggleProjectHidden = useCallback((projectId: string) => {
    setHiddenProjectIds((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  }, []);

  const hiddenCount = useMemo(() => {
    // Only count hidden projects that still exist in the dataset.
    let n = 0;
    for (const p of projecten) if (hiddenProjectIds.has(p.id)) n++;
    return n;
  }, [projecten, hiddenProjectIds]);

  const activeFilterCount =
    (filterProjectId ? 1 : 0) +
    (filterMonteurId ? 1 : 0) +
    (filterStatus ? 1 : 0) +
    (filterOpdrachtgeverId ? 1 : 0);
  const clearFilters = () => {
    setFilterProjectId("");
    setFilterMonteurId("");
    setFilterStatus("");
    setFilterOpdrachtgeverId("");
  };

  // Scroll sync between sticky header and vertically-scrolling body
  const headerScrollRef = useRef<HTMLDivElement>(null);
  const bodyScrollRef = useRef<HTMLDivElement>(null);
  const scrollLock = useRef(false);
  const syncScroll = useCallback((source: "header" | "body", left: number) => {
    if (scrollLock.current) return;
    scrollLock.current = true;
    if (source !== "header" && headerScrollRef.current) {
      headerScrollRef.current.scrollLeft = left;
    }
    if (source !== "body" && bodyScrollRef.current) {
      bodyScrollRef.current.scrollLeft = left;
    }
    requestAnimationFrame(() => {
      scrollLock.current = false;
    });
  }, []);

  // Reset horizontal scroll to 0 when the visible week range changes,
  // so the first slot is never clipped (header and body stay aligned).
  useEffect(() => {
    if (headerScrollRef.current) headerScrollRef.current.scrollLeft = 0;
    if (bodyScrollRef.current) bodyScrollRef.current.scrollLeft = 0;
  }, [startWeek, jaar, scale]);

  const currentISO = useMemo(() => getCurrentISOWeek(), []);

  // Track viewport width so the grid can fill available horizontal space.
  const [viewportW, setViewportW] = useState<number>(
    typeof window !== "undefined" ? window.innerWidth : 1280,
  );
  useEffect(() => {
    const onResize = () => setViewportW(window.innerWidth);
    const onNav = () => setViewportW((w) => w + (Math.random() < 0.5 ? 0.0001 : -0.0001));
    window.addEventListener("resize", onResize);
    window.addEventListener("nav-resize", onNav);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("nav-resize", onNav);
    };
  }, []);

  // Auto-fit number of weeks/slots to the available horizontal width so
  // the grid always fills the viewport (no empty whitespace after last col).
  const availableGridWidth = useMemo(() => {
    const sidebarPx = sidebarCollapsed ? SIDEBAR_W_COLLAPSED : SIDEBAR_W;
    // Read actual nav width from CSS variable set by AppLayout (collapsed=64, expanded=220)
    let appSidebar = 220;
    if (typeof window !== "undefined") {
      const navVar = getComputedStyle(document.documentElement).getPropertyValue("--nav-w").trim();
      const parsed = parseInt(navVar, 10);
      if (!Number.isNaN(parsed) && parsed > 0) appSidebar = parsed;
    }
    // Paginamarge (2×32) + kaartmarge (2×20) + scrollbalk, plus het detailpaneel als dat open staat.
    const padding = 64 + 40 + 8 + (panelOpen ? DETAIL_PANEL_W : 0);
    return Math.max(400, viewportW - appSidebar - sidebarPx - padding);
  }, [viewportW, sidebarCollapsed, panelOpen]);

  // For "maand": each week = 5 days × cellW. Min 4, max 26 weeks.
  const weeksToShow = useMemo(() => {
    if (scale !== "maand") return 5;
    if (zoom === "3wkn") return 3;
    const weekPx = DAYS_PER_WEEK * CELL_W_BY_SCALE.maand + WEEK_GAP;
    return Math.max(4, Math.min(26, Math.floor(availableGridWidth / weekPx)));
  }, [scale, zoom, availableGridWidth]);

  // For "kwartaal": each slot = cellW. Min 8, max 26 weeks.
  const kwartaalWeeks = useMemo(() => {
    if (scale !== "kwartaal") return 13;
    return Math.max(8, Math.min(26, Math.ceil(availableGridWidth / CELL_W_BY_SCALE.kwartaal)));
  }, [scale, availableGridWidth]);

  // Feestdagen lookup (datum YYYY-MM-DD → naam)
  const feestdagMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of feestdagen) m.set(f.datum, f.naam);
    return m;
  }, [feestdagen]);

  // ====== Build slots based on scale ======
  const slots = useMemo<Slot[]>(() => {
    const out: Slot[] = [];
    const todayWeek = currentISO.week;
    const todayYear = currentISO.year;
    const now = new Date();
    const todayDow = (now.getDay() + 6) % 7;

    if (scale === "maand") {
      // weeksToShow weeks × 5 days (auto-fit to viewport)
      for (const week of consecutiveIsoWeeks(jaar, startWeek, weeksToShow)) {
        const wnr = week.week_nr;
        const monday = getMondayOfWeek(wnr, week.jaar);
        const isCurrentWeek = wnr === todayWeek && week.jaar === todayYear;
        const groupKey = `wk-${week.jaar}-${wnr}`;
        const groupLabel = `Wk ${wnr}`;
        for (let d = 0; d < DAYS_PER_WEEK; d++) {
          const date = new Date(monday);
          date.setDate(monday.getDate() + d);
          const isToday = isCurrentWeek && d === todayDow && todayDow <= 4;
          const dStr = dateKey(date);
          const fNaam = feestdagMap.get(dStr);
          out.push({
            index: out.length,
            pairs: [{ jaar: week.jaar, wnr, dag: d }],
            primaryLabel: DAG_LABELS[d],
            secondaryLabel: formatDate(date),
            groupLabel,
            groupKey,
            isLastInGroup: d === DAYS_PER_WEEK - 1,
            isCurrentGroup: isCurrentWeek,
            isToday,
            isFeestdag: !!fNaam,
            feestdagNaam: fNaam,
          });
        }
      }
    } else if (scale === "kwartaal") {
      // Auto-fit weeks; group by month of the week's Monday
      for (const week of consecutiveIsoWeeks(jaar, startWeek, kwartaalWeeks)) {
        const wnr = week.week_nr;
        const monday = getMondayOfWeek(wnr, week.jaar);
        const monthIdx = monday.getMonth();
        const groupKey = `mo-${monday.getFullYear()}-${monthIdx}`;
        const groupLabel = `${NL_MONTHS_LONG[monthIdx]} ${monday.getFullYear()}`;
        const pairs: Array<{ jaar: number; wnr: number; dag: number }> = [];
        for (let d = 0; d < DAYS_PER_WEEK; d++) pairs.push({ jaar: week.jaar, wnr, dag: d });
        // Last in group = next slot has different month
        // We'll patch isLastInGroup after the loop.
        const isCurrentWeek = wnr === todayWeek && week.jaar === todayYear;
        out.push({
          index: out.length,
          pairs,
          primaryLabel: `Wk ${wnr}`,
          secondaryLabel: formatDate(monday),
          groupLabel,
          groupKey,
          isLastInGroup: false,
          isCurrentGroup: isCurrentWeek,
          isToday: false,
        });
      }
    } else {
      // jaar: 12 months
      for (let m = 0; m < 12; m++) {
        // Collect all (wnr, d) pairs whose Monday is in this month
        const pairs: Array<{ jaar: number; wnr: number; dag: number }> = [];
        const wkCount = weeksInYear(jaar);
        for (let w = 1; w <= wkCount; w++) {
          const monday = getMondayOfWeek(w, jaar);
          if (monday.getMonth() === m && monday.getFullYear() === jaar) {
            for (let d = 0; d < DAYS_PER_WEEK; d++) pairs.push({ jaar, wnr: w, dag: d });
          }
        }
        const isCurrentMonth = jaar === todayYear && new Date().getMonth() === m;
        out.push({
          index: out.length,
          pairs,
          primaryLabel: NL_MONTHS[m],
          secondaryLabel: `${jaar}`,
          groupLabel: `${jaar}`,
          groupKey: `yr-${jaar}`,
          isLastInGroup: m === 11,
          isCurrentGroup: isCurrentMonth,
          isToday: false,
        });
      }
    }

    // Patch isLastInGroup for kwartaal
    if (scale === "kwartaal") {
      for (let i = 0; i < out.length; i++) {
        const next = out[i + 1];
        out[i].isLastInGroup = !next || next.groupKey !== out[i].groupKey;
      }
    }
    return out;
  }, [scale, startWeek, jaar, currentISO, weeksToShow, kwartaalWeeks, feestdagMap]);

  // (cellW for jaar uses viewport-derived width; declared below)

  const cellW = useMemo(() => {
    if (scale === "maand" && zoom === "3wkn") {
      // 3 weken vullen de beschikbare breedte (daglabels passen dan in het vakje).
      return Math.max(40, Math.floor((availableGridWidth - 2 * WEEK_GAP) / (3 * DAYS_PER_WEEK)));
    }
    if (scale !== "jaar") return CELL_W_BY_SCALE[scale];
    // Twaalf maanden vullen de beschikbare breedte.
    return Math.floor(Math.min(110, Math.max(70, availableGridWidth / 12)));
  }, [scale, viewportW, zoom, availableGridWidth]);
  const totalGridWidth = gridWidth(slots.length, cellW, scale === "maand" ? WEEK_GAP : 0);

  const visibleWeeks = useMemo(() => {
    const weeks = new Map<string, { jaar: number; week_nr: number }>();
    for (const sl of slots) for (const p of sl.pairs) {
      weeks.set(`${p.jaar}-${p.wnr}`, { jaar: p.jaar, week_nr: p.wnr });
    }
    return weeks;
  }, [slots]);

  // dayKey -> slotIndex (for fast lookup of which column a (wnr,dag) belongs to)
  const dayKeyToSlot = useMemo(() => {
    const m = new Map<string, number>();
    for (const sl of slots) {
      for (const p of sl.pairs) m.set(dayKey(p.jaar, p.wnr, p.dag), sl.index);
    }
    return m;
  }, [slots]);

  // Existing editor callbacks refresh the same complete, year-keyed read.
  const fetchAllData = useCallback(async (_targetJaar: number) => {
    await refreshAfterEdit();
  }, [refreshAfterEdit]);

  // Maps
  const projectById = useMemo(() => {
    const m = new Map<string, Project>();
    for (const p of projecten) m.set(p.id, p);
    return m;
  }, [projecten]);

  const activiteitById = useMemo(() => {
    const m = new Map<string, Activiteit>();
    for (const a of activiteiten) m.set(a.id, a);
    return m;
  }, [activiteiten]);

  const weekById = useMemo(() => {
    const m = new Map<string, Week>();
    for (const w of weken) m.set(w.id, w);
    return m;
  }, [weken]);

  // Cellen van projecten met status "on hold": planning blijft zichtbaar,
  // maar telt niet mee als capaciteitsreservering of conflict.
  const onHoldCelIds = useMemo(() => {
    const ids = new Set<string>();
    for (const c of cellen) {
      if (!c.activiteit_id) continue;
      const act = activiteitById.get(c.activiteit_id);
      const pid = act?.project_id;
      if (!pid) continue;
      if (projectById.get(pid)?.status === "on_hold") ids.add(c.id);
    }
    return ids;
  }, [cellen, activiteitById, projectById]);

  // Set van cel-id's die in een relevant jaar (huidig jaar ± 2) vallen.
  // Voorkomt dat we bij grote historische datasets duizenden oude cellen meenemen
  // in slot/segment-berekeningen. Visuele output verandert hierdoor niet.
  const relevantCelIds = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const relevantWeekIds = new Set<string>();
    for (const w of weken) {
      if (Math.abs(jaar - currentYear) <= 2) {
        relevantWeekIds.add(w.id);
      }
    }
    const ids = new Set<string>();
    for (const c of cellen) {
      if (c.week_id && relevantWeekIds.has(c.week_id)) ids.add(c.id);
    }
    return ids;
  }, [cellen, weken, jaar]);

  const monteurIdsByCel = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const cm of celMonteurs) {
      if (!cm.cel_id || !cm.monteur_id) continue;
      if (!relevantCelIds.has(cm.cel_id)) continue;
      const arr = m.get(cm.cel_id) ?? [];
      arr.push(cm.monteur_id);
      m.set(cm.cel_id, arr);
    }
    return m;
  }, [celMonteurs, relevantCelIds]);

  // monteurId → dayKey → Set<project_id>
  const monteurDayProjects = useMemo(() => {
    const m = new Map<string, Map<string, Set<string>>>();
    for (const c of cellen) {
      if (!relevantCelIds.has(c.id)) continue;
      if (onHoldCelIds.has(c.id)) continue;
      if (!c.activiteit_id || !c.week_id || !c.kleur_code) continue;
      const w = weekById.get(c.week_id);
      if (!w) continue;
      if (!visibleWeeks.has(`${w.jaar}-${w.week_nr}`)) continue;
      const act = activiteitById.get(c.activiteit_id);
      if (!act?.project_id) continue;
      const monteurIds = monteurIdsByCel.get(c.id) ?? [];
      if (!monteurIds.length) continue;
      const k = dayKey(w.jaar, w.week_nr, c.dag_index);
      for (const mid of monteurIds) {
        let byDay = m.get(mid);
        if (!byDay) { byDay = new Map(); m.set(mid, byDay); }
        let projs = byDay.get(k);
        if (!projs) { projs = new Set(); byDay.set(k, projs); }
        projs.add(act.project_id);
      }
    }
    return m;
  }, [cellen, weekById, activiteitById, monteurIdsByCel, visibleWeeks, relevantCelIds, onHoldCelIds, jaar]);

  // dayKey → Set<monteurId> double-booked on that day
  // dayKey → monteurId → reden ("dubbel" | "verlof" | "vrije_dag")
  // Merge dubbele inplanning + verlof-conflicten in één map.
  const dayConflictReasons = useMemo(() => {
    const m = new Map<string, Map<string, "dubbel" | "verlof" | "vrije_dag">>();
    // 1) Dubbel ingepland (≥2 projecten op dezelfde dag)
    for (const [mid, byDay] of monteurDayProjects.entries()) {
      for (const [k, projs] of byDay.entries()) {
        if (projs.size > 1) {
          let inner = m.get(k);
          if (!inner) { inner = new Map(); m.set(k, inner); }
          inner.set(mid, "dubbel");
        }
      }
    }
    // 2) Ingepland op een verlofdag van die monteur, of op een vaste vrije dag
    const monteurMap = new Map(monteurs.map((mm) => [mm.id, mm]));
    for (const [mid, byDay] of monteurDayProjects.entries()) {
      const periods = afwezigheid.filter((a) => a.monteur_id === mid);
      const mont = monteurMap.get(mid);
      const wd = mont?.werkdagen && mont.werkdagen.length ? mont.werkdagen : [1, 2, 3, 4, 5];
      for (const k of byDay.keys()) {
        // k = "weekNr-dagIndex"
        const [yearStr, wnrStr, dagStr] = k.split("-");
        const wnr = Number(wnrStr);
        const dag = Number(dagStr);
        const monday = getMondayOfWeek(wnr, Number(yearStr));
        const d = new Date(monday);
        d.setDate(monday.getDate() + dag);
        const y = d.getFullYear();
        const mo = String(d.getMonth() + 1).padStart(2, "0");
        const da = String(d.getDate()).padStart(2, "0");
        const ymd = `${y}-${mo}-${da}`;
        const onLeave = periods.length ? periods.some((p) => ymd >= p.datum_van && ymd <= p.datum_tot) : false;
        const werkdagNr = dag + 1; // 0=MA → 1
        const isVrijeDag = !wd.includes(werkdagNr);
        if (onLeave || isVrijeDag) {
          let inner = m.get(k);
          if (!inner) { inner = new Map(); m.set(k, inner); }
          // dubbel niet overschrijven; verlof prioriteit boven vrije_dag
          if (!inner.has(mid)) {
            inner.set(mid, onLeave ? "verlof" : "vrije_dag");
          }
        }
      }
    }
    return m;
  }, [monteurDayProjects, afwezigheid, monteurs, jaar]);

  // dayKey → Set<monteurId> met conflict (dubbel of verlof) — backwards-compat
  const dayConflictMonteurs = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const [k, inner] of dayConflictReasons.entries()) {
      m.set(k, new Set(inner.keys()));
    }
    return m;
  }, [dayConflictReasons]);

  // project_id → dayKey → activiteit_id → cel
  const projectDayActivities = useMemo(() => {
    const m = new Map<string, Map<string, Map<string, Cel>>>();
    for (const c of cellen) {
      if (!c.activiteit_id || !c.week_id || !c.kleur_code) continue;
      const w = weekById.get(c.week_id);
      if (!w) continue;
      if (!visibleWeeks.has(`${w.jaar}-${w.week_nr}`)) continue;
      const act = activiteitById.get(c.activiteit_id);
      if (!act?.project_id) continue;
      const k = dayKey(w.jaar, w.week_nr, c.dag_index);
      let byDay = m.get(act.project_id);
      if (!byDay) { byDay = new Map(); m.set(act.project_id, byDay); }
      let byAct = byDay.get(k);
      if (!byAct) { byAct = new Map(); byDay.set(k, byAct); }
      byAct.set(c.activiteit_id, c);
    }
    return m;
  }, [cellen, weekById, activiteitById, visibleWeeks, jaar]);

  // activiteit_id → dayKey → cel
  const activiteitDayCel = useMemo(() => {
    const m = new Map<string, Map<string, Cel>>();
    for (const c of cellen) {
      if (!c.activiteit_id || !c.week_id || !c.kleur_code) continue;
      const w = weekById.get(c.week_id);
      if (!w) continue;
      if (!visibleWeeks.has(`${w.jaar}-${w.week_nr}`)) continue;
      const k = dayKey(w.jaar, w.week_nr, c.dag_index);
      let byDay = m.get(c.activiteit_id);
      if (!byDay) { byDay = new Map(); m.set(c.activiteit_id, byDay); }
      byDay.set(k, c);
    }
    return m;
  }, [cellen, weekById, visibleWeeks, jaar]);

  const activiteitenByProject = useMemo(() => {
    const m = new Map<string, Activiteit[]>();
    for (const a of activiteiten) {
      if (!a.project_id) continue;
      const arr = m.get(a.project_id) ?? [];
      arr.push(a);
      m.set(a.project_id, arr);
    }
    for (const arr of m.values()) arr.sort((a, b) => (a.positie ?? 0) - (b.positie ?? 0));
    return m;
  }, [activiteiten]);

  // Zichtbare datumrange (op basis van slots) voor GSU/GEU-fallback
  const visibleDateRange = useMemo(() => {
    let min: Date | null = null;
    let max: Date | null = null;
    for (const s of slots) {
      for (const p of s.pairs) {
        const monday = getMondayOfWeek(p.wnr, p.jaar);
        const d = new Date(monday);
        d.setDate(monday.getDate() + p.dag);
        if (!min || d < min) min = d;
        if (!max || d > max) max = d;
      }
    }
    return { min, max };
  }, [slots, jaar]);

  // Visible projects: toon ALLE projecten zodat niets stilletjes verdwijnt.
  // Sortering (zie src/lib/project-overview-sort.ts):
  //   1. status: in_uitvoering → gepland → concept → afgerond
  //   2. planning-categorie: future → past → none
  //   3. handmatige sortering (planning_sort_order, alleen geldig binnen huidige bucket)
  //   4. eerstvolgende datum / GSU / case_nummer
  const projectCellDates = useMemo(
    () => buildProjectCellDates(weken, activiteiten, cellen),
    [weken, activiteiten, cellen],
  );
  const todayMs = useMemo(() => {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
  }, []);
  const projectBuckets = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of projecten) {
      m.set(p.id, computeBucketClient(p, projectCellDates.get(p.id), todayMs));
    }
    return m;
  }, [projecten, projectCellDates, todayMs]);
  const visibleProjecten = useMemo(() => {
    const sorted = [...projecten].sort((a, b) =>
      compareOverviewProjects(a, b, projectCellDates, todayMs),
    );
    return sorted.filter((p) => {
      if (filterProjectId && p.id !== filterProjectId) return false;
      if (filterStatus && (p.status ?? "concept") !== filterStatus) return false;
      if (filterOpdrachtgeverId && p.opdrachtgever_id !== filterOpdrachtgeverId) return false;
      return true;
    });
  }, [projecten, projectCellDates, todayMs, filterProjectId, filterStatus, filterOpdrachtgeverId]);

  const groupedProjecten = useMemo(
    () => groupOverviewProjects(visibleProjecten, opdrachtgevers),
    [visibleProjecten, opdrachtgevers],
  );
  const projectDisplayItems = useMemo<Array<
    | { type: "group"; group: OverviewProjectGroup<Project> }
    | { type: "project"; project: Project }
  >>(() => {
    const items: Array<
      | { type: "group"; group: OverviewProjectGroup<Project> }
      | { type: "project"; project: Project }
    > = [];
    for (const group of groupedProjecten) {
      items.push({ type: "group", group });
      if (!collapsedOpdrachtgeverGroups.has(group.id)) {
        for (const project of group.projects) items.push({ type: "project", project });
      }
    }
    return items;
  }, [groupedProjecten, collapsedOpdrachtgeverGroups]);

  // ====== Handmatige sortering (drag & drop binnen dezelfde bucket) ======
  const [dragProjectId, setDragProjectId] = useState<string | null>(null);
  const [dragOverProjectId, setDragOverProjectId] = useState<string | null>(null);

  const handleProjectDragStart = (e: React.DragEvent, projectId: string) => {
    setDragProjectId(projectId);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", projectId);
  };
  const handleProjectDragOver = (e: React.DragEvent, overId: string) => {
    if (!dragProjectId || dragProjectId === overId) return;
    const a = projectBuckets.get(dragProjectId);
    const b = projectBuckets.get(overId);
    if (!a || a !== b) return; // andere bucket → geen drop toegestaan
    if (projectById.get(dragProjectId)?.opdrachtgever_id !== projectById.get(overId)?.opdrachtgever_id) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dragOverProjectId !== overId) setDragOverProjectId(overId);
  };
  const handleProjectDragEnd = () => {
    setDragProjectId(null);
    setDragOverProjectId(null);
  };
  const handleProjectDrop = async (e: React.DragEvent, beforeProjectId: string) => {
    e.preventDefault();
    const movedId = dragProjectId;
    setDragProjectId(null);
    setDragOverProjectId(null);
    if (!movedId || movedId === beforeProjectId) return;
    const bucketA = projectBuckets.get(movedId);
    const bucketB = projectBuckets.get(beforeProjectId);
    if (!bucketA || bucketA !== bucketB) {
      toast.error("Slepen tussen statussen of planning-categorieën is niet toegestaan.");
      return;
    }
    if (projectById.get(movedId)?.opdrachtgever_id !== projectById.get(beforeProjectId)?.opdrachtgever_id) {
      toast.error("Slepen tussen opdrachtgevers is niet toegestaan.");
      return;
    }
    try {
      const { error } = await supabase.rpc("reorder_project_in_overview", {
        p_project_id: movedId,
        p_before_project_id: beforeProjectId,
        p_after_project_id: null,
      });
      if (error) throw error;
      toast.success("Volgorde bijgewerkt.");
      await fetchAllData(jaar);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(`Volgorde niet opgeslagen: ${msg}`);
      await fetchAllData(jaar);
    }
  };

  const resetAllManualSort = async () => {
    const buckets = Array.from(new Set(projecten.map((p) => p.planning_sort_bucket).filter(Boolean) as string[]));
    if (buckets.length === 0) {
      toast("Geen handmatige sortering om te resetten.");
      return;
    }
    try {
      for (const b of buckets) {
        const { error } = await supabase.rpc("reset_overview_manual_sort", { p_bucket: b });
        if (error) throw error;
      }
      toast.success("Handmatige sortering gewist.");
      await fetchAllData(jaar);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(`Reset mislukt: ${msg}`);
    }
  };

  const schakelMonteurs = useMemo(
    () =>
      monteurs.filter(
        (m) => m.type === "schakelmonteur" && (!filterMonteurId || m.id === filterMonteurId),
      ),
    [monteurs, filterMonteurId],
  );
  const montageMonteurs = useMemo(
    () =>
      monteurs.filter(
        (m) => m.type === "montagemonteur" && (!filterMonteurId || m.id === filterMonteurId),
      ),
    [monteurs, filterMonteurId],
  );

  // ====== Aggregate to slot level ======

  // monteurId → slotIndex → Set<project_id>
  const monteurSlotProjects = useMemo(() => {
    const m = new Map<string, Map<number, Set<string>>>();
    for (const [mid, byDay] of monteurDayProjects.entries()) {
      for (const [k, projs] of byDay.entries()) {
        const si = dayKeyToSlot.get(k);
        if (si === undefined) continue;
        let bySlot = m.get(mid);
        if (!bySlot) { bySlot = new Map(); m.set(mid, bySlot); }
        let set = bySlot.get(si);
        if (!set) { set = new Set(); bySlot.set(si, set); }
        for (const p of projs) set.add(p);
      }
    }
    return m;
  }, [monteurDayProjects, dayKeyToSlot]);

  // monteurId → Set<slotIndex> waar deze monteur op minstens één dag écht
  // dubbel staat (≥2 projecten op dezelfde dag). Alleen díe slots tonen we
  // als "dubbel gepland" — niet slots die meerdere projecten bevatten over
  // verschillende dagen (kwartaal/jaar weergave).
  const monteurSlotDubbel = useMemo(() => {
    const m = new Map<string, Set<number>>();
    for (const [k, mids] of dayConflictMonteurs.entries()) {
      const si = dayKeyToSlot.get(k);
      if (si === undefined) continue;
      for (const mid of mids) {
        let s = m.get(mid);
        if (!s) { s = new Set(); m.set(mid, s); }
        s.add(si);
      }
    }
    return m;
  }, [dayConflictMonteurs, dayKeyToSlot]);

  // project_id → slotIndex → boolean (any cel that slot)
  const projectSlotsFilled = useMemo(() => {
    const m = new Map<string, Set<number>>();
    for (const [pid, byDay] of projectDayActivities.entries()) {
      for (const k of byDay.keys()) {
        const si = dayKeyToSlot.get(k);
        if (si === undefined) continue;
        let set = m.get(pid);
        if (!set) { set = new Set(); m.set(pid, set); }
        set.add(si);
      }
    }
    return m;
  }, [projectDayActivities, dayKeyToSlot]);

  // project_id → Set<slotIndex> with conflicts
  const projectSlotConflicts = useMemo(() => {
    // For each cel, check if any of its monteurs is double-booked on that day → mark its slot
    const m = new Map<string, Set<number>>();
    for (const c of cellen) {
      if (!c.activiteit_id || !c.week_id || !c.kleur_code) continue;
      if (onHoldCelIds.has(c.id)) continue;
      const w = weekById.get(c.week_id);
      if (!w) continue;
      if (!visibleWeeks.has(`${w.jaar}-${w.week_nr}`)) continue;
      const k = dayKey(w.jaar, w.week_nr, c.dag_index);
      const si = dayKeyToSlot.get(k);
      if (si === undefined) continue;
      const act = activiteitById.get(c.activiteit_id);
      if (!act?.project_id) continue;
      const conflictSet = dayConflictMonteurs.get(k);
      if (!conflictSet || conflictSet.size === 0) continue;
      const mids = monteurIdsByCel.get(c.id) ?? [];
      const has = mids.some((mid) => conflictSet.has(mid));
      if (!has) continue;
      let s = m.get(act.project_id);
      if (!s) { s = new Set(); m.set(act.project_id, s); }
      s.add(si);
    }
    return m;
  }, [cellen, weekById, activiteitById, dayConflictMonteurs, monteurIdsByCel, dayKeyToSlot, visibleWeeks, onHoldCelIds, jaar]);

  // Team capaciteit % (planned monteur-days vs total possible monteur-days in visible range)
  // Excludes feestdagen consistently (both in possible and planned).
  const teamCap = useMemo(() => {
    if (monteurs.length === 0) return { pct: 0, planned: 0, total: 0 };

    // Build the list of working days (MA-VR, excl. feestdagen) in the visible period
    const dates: string[] = [];
    if (scale === "maand" || scale === "kwartaal") {
      for (const week of visibleWeeks.values()) {
        const monday = getMondayOfWeek(week.week_nr, week.jaar);
        for (let d = 0; d < 5; d++) {
          const date = new Date(monday);
          date.setDate(monday.getDate() + d);
          const dk = dateKey(date);
          if (!feestdagMap.has(dk)) dates.push(dk);
        }
      }
    } else {
      const wkCount = weeksInYear(jaar);
      for (let week = 1; week <= wkCount; week++) {
        const monday = getMondayOfWeek(week, jaar);
        for (let d = 0; d < 5; d++) {
          const date = new Date(monday);
          date.setDate(monday.getDate() + d);
          if (date.getFullYear() === jaar) {
            const dk = dateKey(date);
            if (!feestdagMap.has(dk)) dates.push(dk);
          }
        }
      }
    }

    const totalPossible = monteurs.length * dates.length;
    if (totalPossible === 0) return { pct: 0, planned: 0, total: 0 };

    // Unieke monteur+datum combinaties die ingepland zijn (skip feestdagen)
    const planned = new Set<string>();
    for (const cel of cellen) {
      if (!cel.week_id) continue;
      if (onHoldCelIds.has(cel.id)) continue;
      const week = weekById.get(cel.week_id);
      if (!week) continue;
      if (!visibleWeeks.has(`${week.jaar}-${week.week_nr}`)) continue;
      const monday = getMondayOfWeek(week.week_nr, week.jaar);
      const date = new Date(monday);
      date.setDate(monday.getDate() + cel.dag_index);
      const dk = dateKey(date);
      if (feestdagMap.has(dk)) continue;
      const mids = monteurIdsByCel.get(cel.id) ?? [];
      for (const mid of mids) planned.add(`${mid}-${dk}`);
    }

    return { pct: Math.round((planned.size / totalPossible) * 100), planned: planned.size, total: totalPossible };
  }, [monteurs, visibleWeeks, scale, jaar, cellen, monteurIdsByCel, weekById, feestdagMap, onHoldCelIds]);

  // Vrije dagen per monteur in zichtbare periode
  // (werkdagen exclusief feestdagen − dagen met inplanning op niet-feestdagen)
  const monteurVrijeDagen = useMemo(() => {
    const map = new Map<string, number>();
    // Tel alle werkdagen (MA-VR) in zichtbare weken die geen feestdag zijn
    const workingDateKeys = new Set<string>();
    for (const week of visibleWeeks.values()) {
      const monday = getMondayOfWeek(week.week_nr, week.jaar);
      for (let d = 0; d < 5; d++) {
        const date = new Date(monday);
        date.setDate(monday.getDate() + d);
        const dStr = dateKey(date);
        if (!feestdagMap.has(dStr)) workingDateKeys.add(dayKey(week.jaar, week.week_nr, d));
      }
    }
    const totalDays = workingDateKeys.size;
    for (const m of monteurs) {
      const planned = new Set<string>();
      for (const cel of cellen) {
        if (!cel.week_id) continue;
        if (onHoldCelIds.has(cel.id)) continue;
        const week = weekById.get(cel.week_id);
        if (!week) continue;
        if (!visibleWeeks.has(`${week.jaar}-${week.week_nr}`)) continue;
        const key = dayKey(week.jaar, week.week_nr, cel.dag_index);
        if (!workingDateKeys.has(key)) continue;
        const mids = monteurIdsByCel.get(cel.id) ?? [];
        if (mids.includes(m.id)) planned.add(key);
      }
      map.set(m.id, totalDays - planned.size);
    }
    return map;
  }, [monteurs, visibleWeeks, cellen, weekById, monteurIdsByCel, jaar, feestdagMap, onHoldCelIds]);

  const toggleExpand = (id: string) => {
    setExpandedProjects((prev) => {
      const s = new Set(prev);
      if (s.has(id)) s.delete(id);
      else s.add(id);
      return s;
    });
  };

  const toggleOpdrachtgeverGroup = (id: string) => {
    setCollapsedOpdrachtgeverGroups((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const navigateToProject = (id: string) => {
    navigate(`/plannen?project=${id}`);
  };
  const navigateToProjectConcept = (id: string) => {
    navigate(`/projecten/${id}#concept-planning`);
  };

  // ====== Drag-shift project planning (op project-balk) ======
  const [drag, setDrag] = useState<{ projectId: string; dx: number } | null>(null);
  const dragMovedRef = useRef(false);

  // Verschuif (jaar, week_nr, dag_index) met N werkdagen, met correcte ISO-jaargrenzen.
  const shiftDay = (week: Week, dag_index: number, deltaDays: number) => {
    const total = dag_index + deltaDays;
    const weekDelta = Math.floor(total / 5);
    const newDag = ((total % 5) + 5) % 5;
    const shifted = addIsoWeeks(week.jaar, week.week_nr, weekDelta);
    return { jaar: shifted.jaar, week_nr: shifted.week_nr, dag_index: newDag };
  };

  const shiftProjectPlanning = useCallback(
    async (projectId: string, deltaDays: number) => {
      if (deltaDays === 0) return;
      const acts = activiteitenByProject.get(projectId) ?? [];
      const actIds = new Set(acts.map((a) => a.id));
      const projectCellen = cellen.filter(
        (c) => c.activiteit_id && actIds.has(c.activiteit_id),
      );
      if (projectCellen.length === 0) {
        toast.info("Geen planning om te verschuiven");
        return;
      }

      const project = projecten.find((p) => p.id === projectId);
      const naam = project?.station_naam ?? project?.case_nummer ?? "project";
      const ok = await confirmShift({
        title: `Hele planning van "${naam}" verschuiven?`,
        description: `${projectCellen.length} planning-cellen worden ${Math.abs(deltaDays)} dag${Math.abs(deltaDays) === 1 ? "" : "en"} ${deltaDays > 0 ? "vooruit" : "terug"} verschoven. Deze wijziging wordt vooraf bevestigd en gelogd, en er wordt een snapshot van de huidige planning gemaakt zodat een planner/manager hem desnoods kan herstellen. De Undo-knop in de bovenbalk draait deze bulkactie níet terug.`,
        confirmText: "Verschuiven",
        destructive: true,
      });
      if (!ok) return;
      await setAuditLabel(`Project "${naam}": ${deltaDays > 0 ? "+" : ""}${deltaDays} dag`);
      // Snapshot van huidige planning vóór de bulkwijziging — basis voor herstel
      // door planner/manager via planning_restore_snapshots.
      try {
        const { error: snapErr } = await supabase.rpc("snapshot_project_planning", {
          p_project_id: projectId,
          p_label: `pre-shift Overzicht delta=${deltaDays}`,
          p_reason: `Bulk-shift project "${naam}" via Overzicht`,
        });
        if (snapErr) throw snapErr;
        toast.success("Snapshot gemaakt — planner/manager kan deze later herstellen");
      } catch (e) {
        console.error("snapshot_project_planning failed", e);
        toast.error("Kon geen snapshot maken — bulkactie afgebroken");
        return;
      }


      const weekIdByKey = new Map<string, string>();
      let maxPos = -1;
      for (const w of weken) {
        if (w.project_id === projectId) {
          weekIdByKey.set(`${w.jaar}-${w.week_nr}`, w.id);
          if (w.positie > maxPos) maxPos = w.positie;
        }
      }

      const updates: { id: string; jaar: number; week_nr: number; dag_index: number }[] = [];
      const needed = new Map<string, { jaar: number; week_nr: number }>();
      for (const c of projectCellen) {
        if (!c.week_id) continue;
        const w = weekById.get(c.week_id);
        if (!w) continue;
        const n = shiftDay(w, c.dag_index, deltaDays);
        updates.push({ id: c.id, ...n });
        const key = `${n.jaar}-${n.week_nr}`;
        if (!weekIdByKey.has(key)) needed.set(key, { jaar: n.jaar, week_nr: n.week_nr });
      }
      const rangeWeeks = [
        ...weken.filter((w) => w.project_id === projectId).map((w) => ({ jaar: w.jaar, week_nr: w.week_nr })),
        ...needed.values(),
      ].sort((a, b) => a.jaar - b.jaar || a.week_nr - b.week_nr);
      if (rangeWeeks.length > 1) {
        const first = rangeWeeks[0];
        const last = rangeWeeks[rangeWeeks.length - 1];
        const span = Math.max(0, weekDeltaIso(first.jaar, first.week_nr, last.jaar, last.week_nr));
        for (let i = 0; i <= span; i++) {
          const w = addIsoWeeks(first.jaar, first.week_nr, i);
          const key = `${w.jaar}-${w.week_nr}`;
          if (!weekIdByKey.has(key)) needed.set(key, w);
        }
      }

      if (needed.size > 0) {
        const teMaken = [...needed.values()]
          .sort((a, b) => a.jaar - b.jaar || a.week_nr - b.week_nr)
          .map((w, i) => ({
            project_id: projectId,
            jaar: w.jaar,
            week_nr: w.week_nr,
            positie: maxPos + 1 + i,
          }));
        const { data: ingev, error: e1 } = await supabase
          .from("project_weken")
          .insert(teMaken)
          .select("id, jaar, week_nr");
        if (e1) {
          toast.error("Aanmaken weken mislukt");
          return;
        }
        (ingev ?? []).forEach((w) => {
          weekIdByKey.set(`${w.jaar}-${w.week_nr}`, w.id as string);
        });

        // Nieuwe weken zijn ingevoegd met positie = maxPos + 1 + i, wat de
        // chronologische volgorde kan breken (bv. wanneer de planning
        // achteruit verschuift). Herstel direct de invariant
        // positie == chronologische index, zonder week_id van cellen aan te raken.
        await normalizeProjectWeeks(projectId);
      }

      const results = await Promise.all(
        updates.map((u) =>
          supabase
            .from("planning_cellen")
            .update({
              week_id: weekIdByKey.get(`${u.jaar}-${u.week_nr}`)!,
              dag_index: u.dag_index,
            })
            .eq("id", u.id),
        ),
      );
      const failed = results.filter((r) => r.error).length;
      if (failed > 0) {
        toast.error(`${failed} update(s) mislukt — ververs de pagina`);
      } else {
        toast.success(
          `Planning ${deltaDays > 0 ? "+" : ""}${deltaDays} dag verschoven`,
        );
      }
      await fetchAllData(jaar);
    },
    [activiteitenByProject, cellen, weken, weekById, fetchAllData, jaar, projecten, confirmShift],
  );

  const startProjectDrag = (e: React.MouseEvent, projectId: string) => {
    if (e.button !== 0) return;
    if (scale !== "maand") {
      // Alleen op maand-schaal (1 cel = 1 dag) is dag-precisie zinvol.
      return;
    }
    e.preventDefault();
    dragMovedRef.current = false;
    const startX = e.clientX;
    setDrag({ projectId, dx: 0 });

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      if (Math.abs(dx) > 3) dragMovedRef.current = true;
      setDrag({ projectId, dx });
    };
    const onUp = (ev: MouseEvent) => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      const dx = ev.clientX - startX;
      setDrag(null);
      // Zelfde aantal werkdagen als voorheen; alleen de celbreedte en weekendkolom tellen mee.
      const days = pxToDayDelta(dx, cellW, WEEK_GAP);
      if (Math.abs(days) >= 1) {
        void shiftProjectPlanning(projectId, days);
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // ====== Monteur segments (consecutive slots same project) ======
  type MonteurSeg = { startSlot: number; endSlot: number; projectId: string | null; projectIds: string[]; dubbel: boolean };
  const monteurSegments = useCallback(
    (monteurId: string): MonteurSeg[] => {
      const bySlot = monteurSlotProjects.get(monteurId);
      if (!bySlot) return [];
      const dubbelSlots = monteurSlotDubbel.get(monteurId);
      const segs: MonteurSeg[] = [];
      let cur: MonteurSeg | null = null;
      const flush = () => { if (cur) segs.push(cur); cur = null; };
      for (let i = 0; i < slots.length; i++) {
        const projs = bySlot.get(i);
        if (!projs || projs.size === 0) { flush(); continue; }
        // Alleen écht dubbel als deze monteur op minstens één dag binnen
        // dit slot ≥2 projecten op dezelfde dag heeft.
        if (dubbelSlots?.has(i)) {
          flush();
          segs.push({
            startSlot: i, endSlot: i,
            projectId: null,
            projectIds: Array.from(projs),
            dubbel: true,
          });
          continue;
        }
        // Meerdere projecten in een slot zonder dag-conflict (bv. ma project A,
        // vr project B in kwartaal-weergave) → toon als één pill van het eerste
        // project, zodat het niet ten onrechte rood wordt.
        const pid = Array.from(projs)[0];
        if (cur && !cur.dubbel && cur.projectId === pid && cur.endSlot === i - 1) {
          cur.endSlot = i;
        } else {
          flush();
          cur = { startSlot: i, endSlot: i, projectId: pid, projectIds: Array.from(projs), dubbel: false };
        }
      }
      flush();
      // Defensive: only return segments fully within the visible slot range,
      // so a "phantom" pill can never bleed in/out at the grid edges.
      return segs.filter(
        (s) => s.startSlot >= 0 && s.endSlot < slots.length && s.endSlot >= s.startSlot,
      );
    },
    [monteurSlotProjects, monteurSlotDubbel, slots.length],
  );



  // ====== Verlof / afwezigheid segments per monteur (voor verlofbalk) ======
  type VerlofItem = { type: string; omschrijving: string | null };
  type VerlofSeg = { startSlot: number; endSlot: number; items: VerlofItem[] };
  const verlofSegmentsByMonteur = useMemo(() => {
    const result = new Map<string, VerlofSeg[]>();
    const bySlotPerMonteur = new Map<string, Map<number, VerlofItem[]>>();
    for (const a of afwezigheid) {
      if (!a.datum_van || !a.datum_tot) continue;
      const start = new Date(a.datum_van + "T00:00:00");
      const end = new Date(a.datum_tot + "T00:00:00");
      if (isNaN(start.getTime()) || isNaN(end.getTime())) continue;
      const cursor = new Date(start);
      while (cursor <= end) {
        const dow = (cursor.getDay() + 6) % 7; // 0=MA..6=ZO
        if (dow <= 4) {
          const { week } = isoWeekOf(cursor);
          const idx = dayKeyToSlot.get(`${week}-${dow}`);
          if (idx !== undefined) {
            let perMid = bySlotPerMonteur.get(a.monteur_id);
            if (!perMid) {
              perMid = new Map();
              bySlotPerMonteur.set(a.monteur_id, perMid);
            }
            const existing = perMid.get(idx) ?? [];
            if (
              !existing.some(
                (it) => it.type === a.type && it.omschrijving === a.omschrijving,
              )
            ) {
              existing.push({ type: a.type, omschrijving: a.omschrijving });
            }
            perMid.set(idx, existing);
          }
        }
        cursor.setDate(cursor.getDate() + 1);
      }
    }
    for (const [mid, perSlot] of bySlotPerMonteur) {
      const sorted = [...perSlot.keys()].sort((x, y) => x - y);
      const segs: VerlofSeg[] = [];
      let cur: VerlofSeg | null = null;
      for (const idx of sorted) {
        const items = perSlot.get(idx)!;
        if (cur && cur.endSlot === idx - 1) {
          cur.endSlot = idx;
          for (const it of items) {
            if (
              !cur.items.some(
                (c) => c.type === it.type && c.omschrijving === it.omschrijving,
              )
            ) {
              cur.items.push(it);
            }
          }
        } else {
          if (cur) segs.push(cur);
          cur = { startSlot: idx, endSlot: idx, items: [...items] };
        }
      }
      if (cur) segs.push(cur);
      result.set(mid, segs);
    }
    return result;
  }, [afwezigheid, dayKeyToSlot]);

  // ====== Verlof-conflicten: ingeplande activiteiten op verlofdagen ======
  type VerlofConflict = {
    projectId: string;
    projectLabel: string;
    items: {
      activiteitId: string;
      activiteitNaam: string;
      monteurId: string;
      monteurNaam: string;
      datum: Date;
      verlofType: string;
      verlofOmschrijving: string | null;
    }[];
    eersteDatum: Date;
  };
  const verlofConflicten = useMemo<VerlofConflict[]>(() => {
    if (!afwezigheid.length || !cellen.length) return [];
    const monteurMap = new Map(monteurs.map((m) => [m.id, m]));
    // per (project, activiteit, monteur) → earliest conflict entry
    const earliest = new Map<
      string,
      {
        projectId: string;
        activiteitId: string;
        activiteitNaam: string;
        monteurId: string;
        monteurNaam: string;
        datum: Date;
        verlofType: string;
        verlofOmschrijving: string | null;
      }
    >();
    for (const c of cellen) {
      const w = c.week_id ? weekById.get(c.week_id) : undefined;
      if (!w) continue;
      if (!visibleWeeks.has(`${w.jaar}-${w.week_nr}`)) continue;
      const act = c.activiteit_id ? activiteitById.get(c.activiteit_id) : undefined;
      if (!act || !act.project_id) continue;
      const mids = monteurIdsByCel.get(c.id) ?? [];
      if (!mids.length) continue;
      const monday = getMondayOfWeek(w.week_nr, w.jaar);
      const d = new Date(monday);
      d.setDate(monday.getDate() + c.dag_index);
      const y = d.getFullYear();
      const mo = String(d.getMonth() + 1).padStart(2, "0");
      const da = String(d.getDate()).padStart(2, "0");
      const ymd = `${y}-${mo}-${da}`;
      for (const mid of mids) {
        const leave = afwezigheid.find(
          (a) => a.monteur_id === mid && ymd >= a.datum_van && ymd <= a.datum_tot,
        );
        if (!leave) continue;
        const key = `${act.project_id}|${act.id}|${mid}`;
        const existing = earliest.get(key);
        if (!existing || d < existing.datum) {
          earliest.set(key, {
            projectId: act.project_id,
            activiteitId: act.id,
            activiteitNaam: act.naam,
            monteurId: mid,
            monteurNaam: monteurMap.get(mid)?.naam ?? "?",
            datum: new Date(d),
            verlofType: leave.type,
            verlofOmschrijving: leave.omschrijving,
          });
        }
      }
    }
    const byProject = new Map<string, VerlofConflict>();
    for (const e of earliest.values()) {
      const p = projectById.get(e.projectId);
      const label =
        (p?.case_nummer ? p.case_nummer + " · " : "") +
        (p?.station_naam ?? "—");
      let bucket = byProject.get(e.projectId);
      if (!bucket) {
        bucket = {
          projectId: e.projectId,
          projectLabel: label,
          items: [],
          eersteDatum: e.datum,
        };
        byProject.set(e.projectId, bucket);
      }
      bucket.items.push(e);
      if (e.datum < bucket.eersteDatum) bucket.eersteDatum = e.datum;
    }
    const out = [...byProject.values()];
    for (const b of out) b.items.sort((x, y) => x.datum.getTime() - y.datum.getTime());
    out.sort((a, b) => a.eersteDatum.getTime() - b.eersteDatum.getTime());
    return out;
  }, [
    afwezigheid,
    cellen,
    monteurIdsByCel,
    weekById,
    activiteitById,
    projectById,
    monteurs,
    visibleWeeks,
    jaar,
  ]);

  const [verlofWaarschuwingOpen, setVerlofWaarschuwingOpen] = useState(true);

  // ====== Planning-range waarschuwingen (project_weken buiten veilige periode) ======
  type RangeWarn = {
    projectId: string;
    projectLabel: string;
    rangeWeeks: number;
    weekCount: number;
    firstDate: Date | null;
    lastDate: Date | null;
    reasons: string[];
  };
  const planningRangeWarnings = useMemo<RangeWarn[]>(() => {
    if (!weken.length || !projecten.length) return [];
    const byProj = new Map<string, PlanningWeek[]>();
    for (const w of weken) {
      const arr = byProj.get(w.project_id);
      if (arr) arr.push({ jaar: w.jaar, week_nr: w.week_nr });
      else byProj.set(w.project_id, [{ jaar: w.jaar, week_nr: w.week_nr }]);
    }
    const out: RangeWarn[] = [];
    for (const p of projecten) {
      const ws = byProj.get(p.id);
      if (!ws || !ws.length) continue;
      const a = assessPlanningRange(ws);
      if (a.status !== "blocked") continue;
      out.push({
        projectId: p.id,
        projectLabel:
          (p.case_nummer ? p.case_nummer + " · " : "") +
          (p.station_naam ?? "—"),
        rangeWeeks: a.rangeWeeks,
        weekCount: a.weekCount,
        firstDate: a.firstDate,
        lastDate: a.lastDate,
        reasons: a.reasons,
      });
    }
    out.sort((a, b) => b.rangeWeeks - a.rangeWeeks);
    return out;
  }, [weken, projecten]);
  const [rangeWaarschuwingOpen, setRangeWaarschuwingOpen] = useState(true);




  // ====== Project bar segments (consecutive filled slots) ======
  const projectSegments = useCallback(
    (projectId: string): { startSlot: number; endSlot: number }[] =>
      contiguousSlotSegments(projectSlotsFilled.get(projectId) ?? new Set(), slots.length),
    [projectSlotsFilled, slots.length],
  );

  // ====== Navigator label & shift ======
  const navigatorLabel = useMemo(() => {
    if (scale === "maand") {
      const firstWnr = startWeek;
      const lastWeek = addIsoWeeks(jaar, startWeek, weeksToShow - 1);
      const lastWnr = lastWeek.week_nr;
      const firstMonday = getMondayOfWeek(firstWnr, jaar);
      const lastMonday = getMondayOfWeek(lastWnr, lastWeek.jaar);

      const fM = firstMonday.getMonth();
      const fY = firstMonday.getFullYear();
      const lM = lastMonday.getMonth();
      const lY = lastMonday.getFullYear();

      const rangePart = `Wk ${firstWnr}–${lastWnr}`;
      if (fM === lM && fY === lY) {
        return `${NL_MONTHS_LONG[fM]} ${fY} · ${rangePart}`;
      }
      if (fY === lY) {
        return `${NL_MONTHS_LONG[fM]} – ${NL_MONTHS_LONG[lM]} ${fY} · ${rangePart}`;
      }
      return `${NL_MONTHS_LONG[fM]} ${fY} – ${NL_MONTHS_LONG[lM]} ${lY} · ${rangePart}`;
    }
    if (scale === "kwartaal") {
      const q = quarterOfWeek(startWeek, jaar);
      return `Q${q} ${jaar}`;
    }
    return `${jaar}`;
  }, [scale, startWeek, jaar, weeksToShow]);

  const shiftLeft = () => {
    if (scale === "maand") {
      const step = Math.max(1, weeksToShow - 1);
      const next = startWeek - step;
      if (next < 1) {
        setJaar(jaar - 1);
        setStartWeek(weeksInYear(jaar - 1) + next);
      } else {
        setStartWeek(next);
      }
    } else if (scale === "kwartaal") {
      const q = quarterOfWeek(startWeek, jaar);
      if (q === 1) {
        setJaar(jaar - 1);
        setStartWeek(firstWeekOfQuarter(4, jaar - 1));
      } else {
        setStartWeek(firstWeekOfQuarter(q - 1, jaar));
      }
    } else {
      setJaar(jaar - 1);
      setStartWeek(1);
    }
  };

  const shiftRight = () => {
    if (scale === "maand") {
      const wkCount = weeksInYear(jaar);
      const step = Math.max(1, weeksToShow - 1);
      const next = startWeek + step;
      if (next > wkCount) {
        setJaar(jaar + 1);
        setStartWeek(next - wkCount);
      } else {
        setStartWeek(next);
      }
    } else if (scale === "kwartaal") {
      const q = quarterOfWeek(startWeek, jaar);
      if (q === 4) {
        setJaar(jaar + 1);
        setStartWeek(firstWeekOfQuarter(1, jaar + 1));
      } else {
        setStartWeek(firstWeekOfQuarter(q + 1, jaar));
      }
    } else {
      setJaar(jaar + 1);
      setStartWeek(1);
    }
  };

  // Spring exact één week vooruit/achteruit, ongeacht de huidige schaal.
  const shiftWeek = (delta: number) => {
    const next = startWeek + delta;
    if (next < 1) {
      const prevYear = jaar - 1;
      setJaar(prevYear);
      setStartWeek(weeksInYear(prevYear) + next);
    } else {
      const wkCount = weeksInYear(jaar);
      if (next > wkCount) {
        setJaar(jaar + 1);
        setStartWeek(next - wkCount);
      } else {
        setStartWeek(next);
      }
    }
  };

  // Wisselen van schaal mag startWeek/jaar niet verschuiven — de huidige
  // periode blijft in beeld; alleen de zoom verandert.
  const onScaleChange = (s: Scale) => {
    setScale(s);
  };

  // ============== Weergave-afleidingen (alleen presentatie, geen datalogica) ==============
  const weekGap = scale === "maand" ? WEEK_GAP : 0;
  const sx = (index: number) => slotLeft(index, cellW, weekGap);
  const sw = (start: number, end: number) => spanWidth(start, end, cellW, weekGap);

  const monteurById = useMemo(() => new Map(monteurs.map((mm) => [mm.id, mm])), [monteurs]);
  const opdrachtgeverNaamById = useMemo(() => new Map(opdrachtgevers.map((o) => [o.id, o.naam])), [opdrachtgevers]);
  const kleurVoorProject = useCallback((pid: string | null | undefined) => {
    const p = pid ? projectById.get(pid) : undefined;
    return opdrachtgeverKleur(p?.opdrachtgever_id ? opdrachtgeverNaamById.get(p.opdrachtgever_id) : null);
  }, [projectById, opdrachtgeverNaamById]);

  // slotIndex → dagen (dayKey + datum) in dat vakje
  const slotDays = useMemo(() => slots.map((sl) => sl.pairs.map((p) => {
    const monday = getMondayOfWeek(p.wnr, p.jaar);
    const date = new Date(monday);
    date.setDate(monday.getDate() + p.dag);
    return { k: dayKey(p.jaar, p.wnr, p.dag), date };
  })), [slots]);

  const periodWorkdays = useMemo(() => {
    const keys = new Set<string>();
    for (const days of slotDays) for (const d of days) if (!feestdagMap.has(dateKey(d.date))) keys.add(d.k);
    return keys.size;
  }, [slotDays, feestdagMap]);

  // project_id → Set<slotIndex> waar minstens één monteur op staat (gevuld vs. gestippeld blok)
  const projectSlotsWithMonteur = useMemo(() => {
    const m = new Map<string, Set<number>>();
    for (const [pid, byDay] of projectDayActivities.entries()) {
      for (const [k, byAct] of byDay.entries()) {
        const si = dayKeyToSlot.get(k);
        if (si === undefined) continue;
        let has = false;
        for (const cel of byAct.values()) if ((monteurIdsByCel.get(cel.id) ?? []).length > 0) { has = true; break; }
        if (!has) continue;
        let set = m.get(pid);
        if (!set) { set = new Set(); m.set(pid, set); }
        set.add(si);
      }
    }
    return m;
  }, [projectDayActivities, dayKeyToSlot, monteurIdsByCel]);

  const dateOfDayKey = useCallback((k: string) => {
    const [y, w, d] = k.split("-").map(Number);
    const monday = getMondayOfWeek(w, y);
    const date = new Date(monday);
    date.setDate(monday.getDate() + d);
    return date;
  }, []);

  // Dubbel geplande monteurs in de zichtbare periode (zelfde bron als de celmarkering).
  const dubbelPerMonteur = useMemo(() => {
    const perMid = new Map<string, { k: string; date: Date }[]>();
    for (const [k, inner] of dayConflictReasons.entries()) {
      if (dayKeyToSlot.get(k) === undefined) continue;
      for (const [mid, reason] of inner.entries()) {
        if (reason !== "dubbel" || !monteurById.has(mid)) continue;
        const arr = perMid.get(mid) ?? [];
        arr.push({ k, date: dateOfDayKey(k) });
        perMid.set(mid, arr);
      }
    }
    const rows = [...perMid.entries()].map(([mid, days]) => ({
      mid, days: days.sort((a, b) => a.date.getTime() - b.date.getTime()),
    }));
    rows.sort((a, b) => a.days[0].date.getTime() - b.days[0].date.getTime());
    return rows;
  }, [dayConflictReasons, dayKeyToSlot, dateOfDayKey, monteurById]);

  const kpiData = useMemo<OverzichtKpiData>(() => {
    const dubbelTekst = dubbelPerMonteur.slice(0, 2)
      .map((r) => `${voornaam(monteurById.get(r.mid)?.naam ?? "?")} ${formatDagSpans(r.days.map((d) => d.date))}`)
      .join(" · ") + (dubbelPerMonteur.length > 2 ? ` · +${dubbelPerMonteur.length - 2}` : "");
    const vrij = vrijeCapaciteit(monteurs, monteurVrijeDagen);
    const inBeeld = visibleProjecten.filter((p) => (projectSlotsFilled.get(p.id)?.size ?? 0) > 0);
    const inBeeldIds = new Set(inBeeld.map((p) => p.id));
    return {
      bezetting: { pct: teamCap.pct, gepland: teamCap.planned, totaal: teamCap.total },
      dubbel: { aantal: dubbelPerMonteur.length, tekst: dubbelTekst },
      vrij: { totaal: vrij.totaal, tekst: vrij.top.map((r) => `${voornaam(r.naam)} ${r.dagen} d`).join(" · ") },
      projecten: {
        aantal: inBeeld.length,
        metMonteurs: inBeeld.filter((p) => (projectSlotsWithMonteur.get(p.id)?.size ?? 0) > 0).length,
        perOpdrachtgever: groupedProjecten
          .map((g) => ({ naam: g.naam, kleur: opdrachtgeverKleur(opdrachtgeverNaamById.get(g.id)), aantal: g.projects.filter((p) => inBeeldIds.has(p.id)).length }))
          .filter((g) => g.aantal > 0),
      },
    };
  }, [dubbelPerMonteur, monteurById, monteurs, monteurVrijeDagen, visibleProjecten, projectSlotsFilled, projectSlotsWithMonteur, groupedProjecten, opdrachtgeverNaamById, teamCap]);

  const opdrachtgeverChips = useMemo<OpdrachtgeverChip[]>(() => opdrachtgevers
    .map((o) => {
      const eigen = projecten.filter((p) => p.opdrachtgever_id === o.id);
      return { id: o.id, naam: o.naam, kleur: opdrachtgeverKleur(o.naam), aantal: eigen.length, gepland: eigen.filter((p) => p.status === "gepland").length };
    })
    .filter((c) => c.aantal > 0)
    .sort((a, b) => b.aantal - a.aantal || a.naam.localeCompare(b.naam, "nl")), [opdrachtgevers, projecten]);

  const selectBlock = useCallback((sel: SelectedBlock) => {
    setSelected(sel);
    setHighlightOpdrachtgeverId(null);
    const pid = sel.kind === "monteur" ? sel.projectIds[0] : sel.projectId;
    const oid = projectById.get(pid)?.opdrachtgever_id;
    if (oid) setCollapsedOpdrachtgeverGroups((previous) => {
      if (!previous.has(oid)) return previous;
      const next = new Set(previous);
      next.delete(oid);
      return next;
    });
    setProjectenOpen(true);
    setPanelOpen(true);
  }, [projectById]);

  const toonEersteConflict = () => {
    const first = dubbelPerMonteur[0];
    if (!first) return;
    const slot = dayKeyToSlot.get(first.days[0].k);
    if (slot === undefined) return;
    selectBlock({
      kind: "monteur", monteurId: first.mid,
      projectIds: [...(monteurSlotProjects.get(first.mid)?.get(slot) ?? [])],
      startSlot: slot, endSlot: slot,
    });
  };

  // Detailpaneel: alleen lezen, afgeleid uit bestaande maps.
  const selectedProjectId = selected ? (selected.kind === "monteur" ? selected.projectIds[0] : selected.projectId) : undefined;
  const detail = useMemo<OverzichtDetail | null>(() => {
    if (!selected || !selectedProjectId || slots.length === 0) return null;
    // Vakje niet meer in beeld (bijv. minder weken doordat het paneel opent): niets tonen.
    if (selected.endSlot >= slots.length) return null;
    const p = projectById.get(selectedProjectId);
    if (!p) return null;
    const start = Math.max(0, Math.min(selected.startSlot, slots.length - 1));
    const end = Math.max(start, Math.min(selected.endSlot, slots.length - 1));
    const range: { k: string; date: Date }[] = [];
    for (let i = start; i <= end; i++) range.push(...(slotDays[i] ?? []));
    if (range.length === 0) return null;

    const byDay = projectDayActivities.get(p.id);
    const perMonteur = new Map<string, { k: string; date: Date }[]>();
    const plannedDays: { k: string; date: Date }[] = [];
    for (const d of range) {
      const byAct = byDay?.get(d.k);
      if (!byAct) continue;
      plannedDays.push(d);
      const seen = new Set<string>();
      for (const cel of byAct.values()) {
        for (const mid of monteurIdsByCel.get(cel.id) ?? []) {
          if (seen.has(mid)) continue;
          seen.add(mid);
          const arr = perMonteur.get(mid) ?? [];
          arr.push(d);
          perMonteur.set(mid, arr);
        }
      }
    }
    let blockDays = selected.kind === "monteur"
      ? range.filter((d) => monteurDayProjects.get(selected.monteurId)?.get(d.k)?.has(p.id))
      : plannedDays;
    if (blockDays.length === 0) blockDays = plannedDays.length ? plannedDays : range;
    const first = blockDays[0].date;
    const last = blockDays[blockDays.length - 1].date;
    const wanneer = `${first.getTime() === last.getTime() ? formatDagSpans([first]) : `${formatDagSpans([first])} – ${formatDagSpans([last])}`} · ${blockDays.length} ${blockDays.length === 1 ? "dag" : "dagen"}`;

    const conflictMids = selected.kind === "monteur" ? [selected.monteurId] : [...perMonteur.keys()].filter((mid) => monteurById.has(mid));
    const regels: string[] = [];
    let heeftDubbel = false;
    for (const mid of conflictMids) {
      const naam = voornaam(monteurById.get(mid)?.naam ?? "?");
      // Monteurblok: alle dagen in het vakje waarop deze monteur is ingepland (in week-/maandvakjes
      // kan het conflict op een dag van een ander project in hetzelfde vakje liggen).
      const eigenDagen = selected.kind === "monteur"
        ? range.filter((d) => (monteurDayProjects.get(mid)?.get(d.k)?.size ?? 0) > 0)
        : (perMonteur.get(mid) ?? []);
      const dubbelMet = new Map<string, Date[]>();
      const dubbelElders = new Map<string, { ids: string[]; dates: Date[] }>();
      const verlof: Date[] = [];
      const vrijeDag: Date[] = [];
      for (const d of eigenDagen) {
        const reden = dayConflictReasons.get(d.k)?.get(mid);
        if (!reden) continue;
        if (reden === "dubbel") {
          const dagProjecten = [...(monteurDayProjects.get(mid)?.get(d.k) ?? [])];
          if (dagProjecten.includes(p.id)) {
            for (const other of dagProjecten) {
              if (other === p.id) continue;
              const arr = dubbelMet.get(other) ?? [];
              arr.push(d.date);
              dubbelMet.set(other, arr);
            }
          } else {
            const key = [...dagProjecten].sort().join("|");
            const entry = dubbelElders.get(key) ?? { ids: dagProjecten, dates: [] };
            entry.dates.push(d.date);
            dubbelElders.set(key, entry);
          }
        } else if (reden === "verlof") verlof.push(d.date);
        else vrijeDag.push(d.date);
      }
      const projectNaam = (id: string) => {
        const other = projectById.get(id);
        return hiddenProjectIds.has(id) ? "een ander project" : (other?.station_naam ?? other?.case_nummer ?? "een ander project");
      };
      for (const { ids, dates } of dubbelElders.values()) {
        heeftDubbel = true;
        regels.push(`${naam} staat ${formatDagSpans(dates)} dubbel op ${ids.map(projectNaam).join(" en ")}.`);
      }
      for (const [otherId, dates] of dubbelMet) {
        heeftDubbel = true;
        const other = projectById.get(otherId);
        const otherNaam = projectNaam(otherId);
        regels.push(`${naam} staat ${formatDagSpans(dates)} ook op ${otherNaam}.${other?.status === "on_hold" ? " Dat project staat on hold." : ""}`);
      }
      if (verlof.length) regels.push(`${naam} is afwezig op ${formatDagSpans(verlof)}.`);
      if (vrijeDag.length) regels.push(`${formatDagSpans(vrijeDag)} is een vaste vrije dag van ${naam}.`);
    }

    const vrijeMonteurs = monteurs.filter((m) => {
      const wd = m.werkdagen && m.werkdagen.length ? m.werkdagen : [1, 2, 3, 4, 5];
      const perioden = afwezigheid.filter((a) => a.monteur_id === m.id);
      return blockDays.every((d) => {
        if ((monteurDayProjects.get(m.id)?.get(d.k)?.size ?? 0) > 0) return false;
        const dow = (d.date.getDay() + 6) % 7;
        if (!wd.includes(dow + 1)) return false;
        const ymd = dateKey(d.date);
        return !perioden.some((a) => ymd >= a.datum_van && ymd <= a.datum_tot);
      });
    });

    const verborgen = hiddenProjectIds.has(p.id);
    const loc = splitLocatie(p.station_naam);
    const bestemming = `${loc.locatie} ${loc.plaats}`.trim();
    const opdrachtgeverNaam = p.opdrachtgever_id ? opdrachtgeverNaamById.get(p.opdrachtgever_id) : null;
    return {
      wanneer,
      titel: verborgen ? "Onleesbaar gemaakt project" : (p.station_naam ?? p.case_nummer ?? "—"),
      kleur: opdrachtgeverKleur(opdrachtgeverNaam),
      meta: verborgen
        ? statusColor(p.status).label
        : `${opdrachtgeverNaam ?? "Geen opdrachtgever"} · case ${p.case_nummer ?? "—"} · ${statusColor(p.status).label}`,
      conflictTitel: heeftDubbel ? "Dubbel gepland" : "Conflict",
      conflicten: regels,
      vrijRegel: vrijeMonteurs.length
        ? `Vrij in die periode: ${vrijeMonteurs.map((m) => voornaam(m.naam)).join(", ")}`
        : "Niemand is die dagen volledig vrij.",
      monteurs: (() => {
        // Alleen actieve monteurs zijn geladen; niet-actieve staan samen op één regel.
        const bekend = [...perMonteur.entries()]
          .filter(([mid]) => monteurById.has(mid))
          .map(([mid, days]) => ({ id: mid, naam: monteurById.get(mid)!.naam, dagen: formatDagSpans(days.map((d) => d.date)) }))
          .sort((a, b) => a.naam.localeCompare(b.naam, "nl"));
        const onbekend = [...perMonteur.entries()].filter(([mid]) => !monteurById.has(mid));
        if (onbekend.length) {
          bekend.push({
            id: "niet-actief",
            naam: `${onbekend.length} niet-actieve monteur${onbekend.length === 1 ? "" : "s"}`,
            dagen: formatDagSpans(onbekend.flatMap(([, days]) => days.map((d) => d.date))),
          });
        }
        return bekend;
      })(),
      routeUrl: !verborgen && bestemming ? routeUrl(bestemming) : null,
    };
  }, [selected, selectedProjectId, slots.length, slotDays, projectById, projectDayActivities, monteurIdsByCel, monteurDayProjects, dayConflictReasons, monteurById, monteurs, afwezigheid, hiddenProjectIds, opdrachtgeverNaamById]);

  const openSelectedProject = () => {
    if (!selected || !selectedProjectId) return;
    if (selected.kind === "monteur" && projectById.get(selectedProjectId)?.status === "concept") navigateToProjectConcept(selectedProjectId);
    else navigateToProject(selectedProjectId);
  };

  const zoomValue: OverzichtZoom = scale === "maand" ? zoom : scale;
  const onZoomChange = (z: OverzichtZoom) => {
    if (z === "3wkn" || z === "11wkn") {
      setZoom(z);
      onScaleChange("maand");
    } else onScaleChange(z);
  };
  const periodeTekst = scale === "maand"
    ? formatPeriode(visibleDateRange.min, visibleDateRange.max, startWeek, addIsoWeeks(jaar, startWeek, weeksToShow - 1).week_nr)
    : navigatorLabel;

  // ============== Render helpers ==============
  const gapBefore = (index: number) => (weekGap > 0 && index > 0 && index % DAYS_PER_WEEK === 0 ? weekGap : 0);

  const renderHeader = () => {
    // Twee rijen: groep (week / maand / jaar) en vakje (dag / week / maand)
    const groups: { key: string; label: string; startSlot: number; endSlot: number; isCurrent: boolean }[] = [];
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      const last = groups[groups.length - 1];
      if (last && last.key === s.groupKey) last.endSlot = i;
      else groups.push({ key: s.groupKey, label: s.groupLabel, startSlot: i, endSlot: i, isCurrent: s.isCurrentGroup });
    }
    const isMaand = scale === "maand";
    return (
      <div style={{ width: totalGridWidth }}>
        <div className="flex" style={{ height: 28 }}>
          {groups.map((g, gi) => {
            const w = (g.endSlot - g.startSlot + 1) * cellW;
            const a = slotDays[g.startSlot]?.[0]?.date;
            const lastDays = slotDays[g.endSlot] ?? [];
            const b = lastDays[lastDays.length - 1]?.date;
            return (
              <div
                key={g.key}
                className="flex items-center gap-1.5"
                style={{ width: w, marginLeft: isMaand && gi > 0 ? weekGap : 0, paddingLeft: 4, overflow: "hidden", whiteSpace: "nowrap" }}
              >
                <span style={{ fontSize: 13, fontWeight: 700, color: "var(--ov-text)" }}>
                  {isMaand ? g.label.replace("Wk", "Week") : g.label}
                </span>
                {isMaand && a && b && w >= 150 && (
                  <span style={{ fontSize: 13, color: "var(--ov-text3)" }}>{formatWeekRange(a, b)}</span>
                )}
                {g.isCurrent && (
                  <span style={{ background: "rgb(24 168 74 / 0.2)", color: "var(--ov-ok-text)", fontSize: 9, fontWeight: 700, padding: "1px 6px", borderRadius: 999, letterSpacing: 0.5 }}>
                    NU
                  </span>
                )}
              </div>
            );
          })}
        </div>
        <div className="flex" style={{ height: 28 }}>
          {slots.map((s) => {
            const isFeest = s.isFeestdag;
            const color = isFeest ? "#A78BFA" : s.isToday ? "var(--ov-ok-text)" : "var(--ov-text3)";
            const dayNr = slotDays[s.index]?.[0]?.date.getDate();
            return (
              <div
                key={s.index}
                title={isFeest ? s.feestdagNaam : undefined}
                className="flex flex-col items-center justify-center"
                style={{
                  width: cellW,
                  marginLeft: gapBefore(s.index),
                  borderTop: isFeest ? "2px solid rgba(167,139,250,0.7)" : undefined,
                  background: isFeest ? "rgba(167,139,250,0.16)" : s.isToday ? BG_TODAY : undefined,
                  borderRadius: 6,
                  color,
                  fontWeight: s.isToday ? 700 : 400,
                  lineHeight: 1.1,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                }}
              >
                {isMaand ? (
                  cellW >= 56
                    ? <span style={{ fontSize: 12 }}>{s.primaryLabel.toLowerCase()} {dayNr}</span>
                    : <>
                        <span style={{ fontSize: 10 }}>{s.primaryLabel.toLowerCase()}</span>
                        <span style={{ fontSize: 11, fontVariantNumeric: "tabular-nums" }}>{dayNr}</span>
                      </>
                ) : (
                  <>
                    <span style={{ fontSize: 11, fontWeight: 600 }}>{s.primaryLabel}</span>
                    {s.secondaryLabel && <span style={{ fontSize: 10, fontVariantNumeric: "tabular-nums" }}>{s.secondaryLabel}</span>}
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  // ============== Render ==============
  const totalMonteurs = monteurs.length;
  const LINE = "1px solid var(--ov-line)";
  const chevron = (open: boolean, size = 16, color = "var(--ov-text2)") => (
    <ChevronRight
      aria-hidden
      style={{ width: size, height: size, flex: "none", color, transform: open ? "rotate(90deg)" : "rotate(0deg)", transition: "transform 0.2s ease" }}
    />
  );

  if (!snapshot) return <div className="overzicht-v2">
    <h1 className="ov-title">Overzicht</h1>
    {loadError ? <div role="alert" className="ov-notice" style={{ padding: 14, fontSize: 14, borderColor: "rgb(229 72 77 / 0.5)", background: "rgb(229 72 77 / 0.12)" }}>
      <p style={{ marginBottom: 10 }}>Overzicht niet geladen. De planning kon niet volledig worden opgehaald.</p>
      <button type="button" className="ov-btn ov-btn-outline" disabled={isFetching} onClick={() => void refresh()}>Opnieuw proberen</button>
    </div> : <PageLoader label="Overzicht laden" />}
  </div>;

  const renderMonteurGroup = (label: string, list: Monteur[], open: boolean, toggle: () => void) => (
    <>
      {list.length > 0 && (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="ov-rowhover flex w-full items-center gap-2"
          style={{ height: SUB_H, paddingLeft: sidebarCollapsed ? 14 : 4, paddingRight: 12, borderBottom: LINE }}
        >
          {chevron(open, 14, "var(--ov-text3)")}
          {!sidebarCollapsed && <span className="ov-sectionlabel">{label}</span>}
          {!sidebarCollapsed && <span className="ml-auto" style={{ fontSize: 12, color: "var(--ov-text3)", fontVariantNumeric: "tabular-nums" }}>{list.length}</span>}
        </button>
      )}
      <div style={{ maxHeight: open ? 4000 : 0, opacity: open ? 1 : 0, overflow: "hidden", transition: "max-height 0.2s ease, opacity 0.15s ease" }}>
        {list.map((m) => (
          <MonteurSidebarRow
            key={m.id}
            monteur={m}
            collapsed={sidebarCollapsed}
            vrijeDagen={monteurVrijeDagen.get(m.id) ?? periodWorkdays}
            totaalDagen={periodWorkdays}
          />
        ))}
      </div>
    </>
  );

  const renderMonteurGroupCells = (list: Monteur[], open: boolean) => (
    <>
      {list.length > 0 && <div style={{ height: SUB_H, width: totalGridWidth, borderBottom: LINE }} />}
      <div style={{ maxHeight: open ? 4000 : 0, opacity: open ? 1 : 0, overflow: "hidden", transition: "max-height 0.2s ease, opacity 0.15s ease" }}>
        {list.map((m) => (
          <MonteurCellsRow
            key={m.id}
            monteur={m}
            segments={monteurSegments(m.id)}
            verlofSegments={verlofSegmentsByMonteur.get(m.id) ?? []}
            projectById={projectById}
            hiddenProjectIds={hiddenProjectIds}
            slots={slots}
            cellW={cellW}
            gap={weekGap}
            scale={scale}
            totalGridWidth={totalGridWidth}
            vrijeDagen={monteurVrijeDagen.get(m.id) ?? periodWorkdays}
            kleurVoorProject={kleurVoorProject}
            selectedStart={selected?.kind === "monteur" && selected.monteurId === m.id ? selected.startSlot : -1}
            highlightedProjectIds={new Set(highlightOpdrachtgeverId ? projecten.filter((p) => p.opdrachtgever_id === highlightOpdrachtgeverId).map((p) => p.id) : selectedProjectId ? [selectedProjectId] : [])}
            onSelect={(seg) => selectBlock({ kind: "monteur", monteurId: m.id, projectIds: seg.projectIds, startSlot: seg.startSlot, endSlot: seg.endSlot })}
            onProjectClick={navigateToProject}
            onConceptClick={navigateToProjectConcept}
          />
        ))}
      </div>
    </>
  );

  const allExpanded = visibleProjecten.length > 0 && visibleProjecten.every((p) => expandedProjects.has(p.id));
  const toggleAllProjects = () => {
    if (allExpanded) setExpandedProjects(new Set());
    else setExpandedProjects(new Set(visibleProjecten.map((p) => p.id)));
  };
  const verlofConflictCount = verlofConflicten.reduce((n, c) => n + c.items.length, 0);

  return (
    <div className="overzicht-v2">
      {loadError && <div role="alert" className="ov-notice flex flex-wrap items-center justify-between gap-2" style={{ padding: "10px 14px", fontSize: 14, borderColor: "rgb(229 72 77 / 0.5)", background: "rgb(229 72 77 / 0.12)" }}>
        <span>Overzicht niet vernieuwd — je ziet de laatst volledig geladen planning.</span>
        <button type="button" className="ov-btn ov-btn-outline" style={{ height: 36 }} disabled={isFetching} onClick={() => void refresh()}>Opnieuw proberen</button>
      </div>}

      <OverzichtHeader
        periode={periodeTekst}
        zoom={zoomValue}
        onZoom={onZoomChange}
        onVorigePeriode={shiftLeft}
        onWeekTerug={() => shiftWeek(-1)}
        onVandaag={() => {
          const iso = getCurrentISOWeek();
          setJaar(iso.year);
          setStartWeek(iso.week);
        }}
        onWeekVooruit={() => shiftWeek(1)}
        onVolgendePeriode={shiftRight}
        onInplannen={() => navigate("/plannen")}
      >
        <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}>
          <SheetTrigger asChild>
            <button type="button" className="ov-btn ov-btn-outline" aria-label="Filters openen"
              style={activeFilterCount > 0 ? { borderColor: "var(--ov-primary)" } : undefined}>
              <SlidersHorizontal className="h-4 w-4" />
              Filter
              {activeFilterCount > 0 && (
                <span className="inline-flex items-center justify-center rounded-full tabular-nums"
                  style={{ minWidth: 18, height: 18, padding: "0 5px", fontSize: 11, fontWeight: 700, background: "var(--ov-primary)", color: "var(--ov-primary-ink)" }}>
                  {activeFilterCount}
                </span>
              )}
            </button>
          </SheetTrigger>
          <SheetContent
            side="right"
            className="w-[380px] max-w-[92vw] overflow-y-auto border-l"
            style={{
              backgroundColor: "rgb(var(--surface-rgb) / 0.98)",
              borderColor: "rgb(var(--fg-rgb) / 0.1)",
              color: "rgb(var(--fg-rgb) / 0.9)",
            }}
          >
            <SheetHeader>
              <SheetTitle style={{ color: "rgb(var(--fg-rgb) / 0.95)" }}>
                Planning filteren
              </SheetTitle>
            </SheetHeader>
            <div className="mt-4 flex flex-col gap-4">
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-muted-foreground">
                Project
                <select
                  value={filterProjectId}
                  onChange={(e) => setFilterProjectId(e.target.value)}
                  className="h-10 rounded-md border bg-fg/[0.04] px-3 text-sm text-foreground"
                  style={{ borderColor: "rgb(var(--fg-rgb) / 0.12)" }}
                >
                  <option value="">Alle projecten</option>
                  {[...projecten]
                    .sort((a, b) =>
                      (a.case_nummer ?? a.station_naam ?? "").localeCompare(
                        b.case_nummer ?? b.station_naam ?? "",
                      ),
                    )
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {(p.case_nummer ? p.case_nummer + " · " : "") +
                          (p.station_naam ?? "—")}
                      </option>
                    ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-muted-foreground">
                Monteur
                <select
                  value={filterMonteurId}
                  onChange={(e) => setFilterMonteurId(e.target.value)}
                  className="h-10 rounded-md border bg-fg/[0.04] px-3 text-sm text-foreground"
                  style={{ borderColor: "rgb(var(--fg-rgb) / 0.12)" }}
                >
                  <option value="">Alle monteurs</option>
                  {[...monteurs]
                    .sort((a, b) => a.naam.localeCompare(b.naam))
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.naam} ({m.type === "schakelmonteur" ? "Schakel" : "Montage"})
                      </option>
                    ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-muted-foreground">
                Status
                <select
                  value={filterStatus}
                  onChange={(e) => setFilterStatus(e.target.value)}
                  className="h-10 rounded-md border bg-fg/[0.04] px-3 text-sm text-foreground"
                  style={{ borderColor: "rgb(var(--fg-rgb) / 0.12)" }}
                >
                  <option value="">Alle statussen</option>
                  <option value="concept">Concept</option>
                  <option value="gepland">Gepland</option>
                  <option value="in_uitvoering">In uitvoering</option>
                  <option value="on_hold">On hold</option>
                  <option value="afgerond">Afgerond</option>
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-muted-foreground">
                Opdrachtgever
                <select
                  value={filterOpdrachtgeverId}
                  onChange={(e) => setFilterOpdrachtgeverId(e.target.value)}
                  className="h-10 rounded-md border bg-fg/[0.04] px-3 text-sm text-foreground"
                  style={{ borderColor: "rgb(var(--fg-rgb) / 0.12)" }}
                >
                  <option value="">Alle opdrachtgevers</option>
                  {opdrachtgevers.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.naam}
                    </option>
                  ))}
                </select>
              </label>
              <div
                className="flex items-center justify-between gap-3 rounded-md border px-3 py-2.5"
                style={{ borderColor: "rgb(var(--fg-rgb) / 0.12)", background: "rgb(var(--fg-rgb) / 0.04)" }}
              >
                <div className="flex flex-col">
                  <span className="text-xs font-semibold text-foreground">
                    Onleesbaar gemaakte projecten
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {hiddenCount === 0
                      ? "Geen projecten onleesbaar"
                      : `${hiddenCount} project${hiddenCount === 1 ? "" : "en"} onleesbaar — klik op het oogje in de lijst om te herstellen`}
                  </span>
                </div>
                {hiddenCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setHiddenProjectIds(new Set())}
                    className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold"
                    style={{
                      borderColor: "rgba(16,185,129,0.4)",
                      background: "rgba(16,185,129,0.12)",
                      color: "#10b981",
                    }}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Alles herstellen
                  </button>
                )}
              </div>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={clearFilters}
                  disabled={activeFilterCount === 0}
                  className="flex-1 h-10 rounded-md border text-sm font-semibold disabled:opacity-40"
                  style={{
                    borderColor: "rgb(var(--fg-rgb) / 0.12)",
                    background: "rgb(var(--fg-rgb) / 0.04)",
                    color: "rgb(var(--fg-rgb) / 0.85)",
                  }}
                >
                  Wissen
                </button>
                <button
                  type="button"
                  onClick={() => setFiltersOpen(false)}
                  className="flex-1 h-10 rounded-md text-sm font-bold"
                  style={{ background: "#10b981", color: "var(--surface-solid)" }}
                >
                  Toepassen
                </button>
              </div>
            </div>
          </SheetContent>
        </Sheet>

        <GanttPrintMenu
          projecten={projecten}
          opdrachtgevers={opdrachtgevers}
          actiefOpdrachtgeverId={filterOpdrachtgeverId}
          weken={weken}
          activiteiten={activiteiten}
          cellen={cellen}
          monteurs={monteurs}
          celMonteurs={celMonteurs}
          jaar={jaar}
          feestdagen={feestdagMap}
        />
      </OverzichtHeader>

      {/* Verlof-conflict waarschuwing */}
      {verlofConflicten.length > 0 && (
        <div className="ov-notice">
          <button
            type="button"
            onClick={() => setVerlofWaarschuwingOpen((v) => !v)}
            aria-expanded={verlofWaarschuwingOpen}
            className="flex w-full items-center justify-between gap-2 px-4 text-left"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" style={{ color: "var(--ov-warn)" }} />
              <span style={{ fontSize: 14, fontWeight: 600, color: "var(--ov-text)" }}>
                {verlofConflictCount} planning-conflict{verlofConflictCount === 1 ? "" : "en"} met verlof
                <span style={{ marginLeft: 6, fontWeight: 400, color: "var(--ov-text3)" }}>
                  ({verlofConflicten.length} project{verlofConflicten.length === 1 ? "" : "en"})
                </span>
              </span>
            </div>
            <ChevronDown
              className="h-4 w-4 transition-transform"
              style={{ color: "var(--ov-text3)", transform: verlofWaarschuwingOpen ? "rotate(180deg)" : "rotate(0)" }}
            />
          </button>
          {verlofWaarschuwingOpen && (
            <div className="px-4 pb-3 pt-1 space-y-2">
              {verlofConflicten.map((c) => (
                <div key={c.projectId} className="rounded-lg px-3 py-2" style={{ background: "var(--ov-card)", border: "1px solid rgb(245 180 0 / 0.3)" }}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => navigate(`/plannen?project=${c.projectId}`)}
                      className="hover:underline"
                      style={{ fontSize: 14, fontWeight: 600, color: "var(--ov-text)", minHeight: 32, textAlign: "left" }}
                      title="Open in Plannen"
                    >
                      {c.projectLabel}
                    </button>
                    <span style={{ fontSize: 12, color: "var(--ov-text3)" }}>
                      eerste conflict:{" "}
                      <span style={{ fontWeight: 600, color: "var(--ov-text)" }}>
                        {c.eersteDatum.toLocaleDateString("nl-NL", { weekday: "short", day: "2-digit", month: "short" })}
                      </span>
                    </span>
                  </div>
                  <ul className="mt-1 space-y-0.5">
                    {c.items.map((it, i) => (
                      <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-0.5" style={{ fontSize: 13, color: "var(--ov-text2)" }}>
                        <span className="ov-dot" style={{ width: 6, height: 6, background: "var(--ov-warn)" }} />
                        <span style={{ fontWeight: 600, color: "var(--ov-text)" }}>{it.monteurNaam}</span>
                        <span>op</span>
                        <span className="tabular-nums" style={{ fontWeight: 600, color: "var(--ov-text)" }}>
                          {it.datum.toLocaleDateString("nl-NL", { weekday: "short", day: "2-digit", month: "short" })}
                        </span>
                        <span>— activiteit</span>
                        <span style={{ fontWeight: 600, color: "var(--ov-text)" }}>{it.activiteitNaam}</span>
                        <span className="ov-pill" style={{ background: "var(--ov-pill-hold-bg)", color: "var(--ov-pill-hold-fg)", textTransform: "uppercase" }}>
                          {it.verlofType}
                          {it.verlofOmschrijving ? ` · ${it.verlofOmschrijving}` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Planning-range waarschuwing: projecten met project_weken buiten veilige periode */}
      {planningRangeWarnings.length > 0 && (
        <div className="ov-notice">
          <button
            type="button"
            onClick={() => setRangeWaarschuwingOpen((v) => !v)}
            aria-expanded={rangeWaarschuwingOpen}
            className="flex w-full items-center justify-between gap-2 px-4 text-left"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" style={{ color: "var(--ov-warn)" }} />
              <span style={{ fontSize: 14, fontWeight: 600, color: "var(--ov-text)" }}>
                {planningRangeWarnings.length} project
                {planningRangeWarnings.length === 1 ? "" : "en"} met planning buiten veilig venster
                <span style={{ marginLeft: 6, fontWeight: 400, color: "var(--ov-text3)" }}>
                  (te brede project_weken-range)
                </span>
              </span>
            </div>
            <ChevronDown
              className="h-4 w-4 transition-transform"
              style={{ color: "var(--ov-text3)", transform: rangeWaarschuwingOpen ? "rotate(180deg)" : "rotate(0)" }}
            />
          </button>
          {rangeWaarschuwingOpen && (
            <div className="px-4 pb-3 pt-1 space-y-2">
              {planningRangeWarnings.map((c) => (
                <div key={c.projectId} className="rounded-lg px-3 py-2" style={{ background: "var(--ov-card)", border: "1px solid rgb(245 180 0 / 0.3)" }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => navigate(`/plannen?project=${c.projectId}`)}
                      className="hover:underline"
                      style={{ fontSize: 14, fontWeight: 600, color: "var(--ov-text)", minHeight: 32, textAlign: "left" }}
                      title="Open in Plannen"
                    >
                      {c.projectLabel}
                    </button>
                    <div className="flex items-center gap-2">
                      <span className="tabular-nums" style={{ fontSize: 12, color: "var(--ov-text3)" }}>
                        {c.firstDate?.toISOString().slice(0, 10)} →{" "}
                        {c.lastDate?.toISOString().slice(0, 10)} · {c.weekCount} weken · range{" "}
                        {c.rangeWeeks}
                      </span>
                      <PlanningCleanupButton
                        projectId={c.projectId}
                        projectLabel={c.projectLabel}
                        onApplied={() => void fetchAllData(jaar)}
                      />
                    </div>
                  </div>
                  <ul className="mt-1 list-disc pl-5" style={{ fontSize: 12, color: "var(--ov-warn-text)" }}>
                    {c.reasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div style={{ display: "flex", gap: 20, alignItems: "flex-start" }}>
      <section aria-label="Planning" className="ov-card" style={{ flex: "1 1 0", minWidth: 0, padding: "18px 20px 16px", boxSizing: "border-box" }}>
      {/* Tijdlijn — vaste kop + scrollbaar raster */}
      <div style={{ position: "relative" }}>
        {/* Zwevende week-scrollknoppen */}
        <button
          type="button"
          onClick={() => shiftWeek(-1)}
          title="Eén week terug"
          aria-label="Eén week terug (tijdlijn)"
          className="ov-hover absolute top-1/2 -translate-y-1/2 z-40 flex items-center justify-center rounded-full shadow-lg"
          style={{ left: -18, width: 36, height: 36, border: "1px solid var(--ov-edge)", background: "var(--ov-surface)", color: "var(--ov-text)" }}
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <button
          type="button"
          onClick={() => shiftWeek(1)}
          title="Eén week vooruit"
          aria-label="Eén week vooruit (tijdlijn)"
          className="ov-hover absolute top-1/2 -translate-y-1/2 z-40 flex items-center justify-center rounded-full shadow-lg"
          style={{ right: -18, width: 36, height: 36, border: "1px solid var(--ov-edge)", background: "var(--ov-surface)", color: "var(--ov-text)" }}
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      <div
        id="overzicht-grid-root"
        style={{ maxHeight: "calc(100vh - 110px)", minHeight: 320, display: "flex", flexDirection: "column", overflow: "hidden" }}
      >
        {/* ====== Vaste kop ====== */}
        <div style={{ flexShrink: 0, display: "flex", zIndex: 30, borderBottom: LINE, background: "var(--ov-card)" }}>
          <div
            className="flex items-end justify-between gap-2"
            style={{ width: sidebarW, flexShrink: 0, height: HEADER_H, paddingBottom: 8, paddingRight: sidebarCollapsed ? 0 : 10, transition: "width 0.2s ease" }}
          >
            {!sidebarCollapsed && <span style={{ fontSize: 13, color: "var(--ov-text3)" }}>Monteur</span>}
            <button
              type="button"
              onClick={() => setSidebarCollapsed((v) => !v)}
              className="ov-btn ov-btn-sm"
              style={sidebarCollapsed ? { width: 40, padding: 0 } : undefined}
              title={sidebarCollapsed ? "Projectkolom uitklappen" : "Projectkolom inklappen voor meer weken"}
              aria-label={sidebarCollapsed ? "Projectkolom uitklappen" : "Projectkolom inklappen"}
            >
              {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <><PanelLeftClose className="h-4 w-4" /><span>Meer weken</span></>}
            </button>
          </div>
          <div
            ref={headerScrollRef}
            className="overzicht-scroll no-scrollbar"
            style={{ flex: 1, overflowX: "auto", overflowY: "hidden" }}
            onScroll={(e) => syncScroll("header", e.currentTarget.scrollLeft)}
          >
            {renderHeader()}
          </div>
        </div>

        {/* ====== Scrollbaar raster ====== */}
        <div style={{ flex: 1, overflowY: "auto", overflowX: "auto", minHeight: 0 }} className="overzicht-scroll">
        <div style={{ display: "flex" }}>
          {/* ====== Linkerkolom ====== */}
          <div style={{ width: sidebarW, flexShrink: 0, transition: "width 0.2s ease" }}>
            <button
              type="button"
              onClick={() => setMedewerkersOpen((o) => !o)}
              aria-expanded={medewerkersOpen}
              className="ov-rowhover flex w-full items-center gap-2"
              style={{ height: SEC_H, paddingLeft: sidebarCollapsed ? 14 : 4, paddingRight: 12, borderBottom: LINE }}
            >
              {chevron(medewerkersOpen)}
              {!sidebarCollapsed && <span className="ov-sectionlabel">Medewerkers</span>}
              {!sidebarCollapsed && <span className="ov-count">{totalMonteurs}</span>}
            </button>

            <div style={{ maxHeight: medewerkersOpen ? 8000 : 0, opacity: medewerkersOpen ? 1 : 0, overflow: "hidden", transition: "max-height 0.2s ease, opacity 0.15s ease" }}>
              {renderMonteurGroup("Schakelmonteurs", schakelMonteurs, schakelOpen, () => setSchakelOpen((o) => !o))}
              {renderMonteurGroup("Montagemonteurs", montageMonteurs, montageOpen, () => setMontageOpen((o) => !o))}
              {monteurs.length === 0 && (
                <div style={{ height: 60, padding: "0 12px", display: "flex", alignItems: "center", fontSize: 13, fontStyle: "italic", color: "var(--ov-text3)" }}>
                  Voeg monteurs toe op de Capaciteit pagina
                </div>
              )}
            </div>

            {/* Scheiding tussen medewerkers en projecten */}
            <div style={{ height: 14, borderBottom: "2px solid var(--ov-line)" }} />

            {/* Projecten-kop */}
            <div className="flex w-full items-center gap-1" style={{ height: PROJ_H, borderBottom: LINE }}>
              <button
                type="button"
                onClick={() => setProjectenOpen((o) => !o)}
                aria-expanded={projectenOpen}
                aria-label="Projecten in- of uitklappen"
                className="ov-rowhover flex flex-1 items-center gap-2"
                style={{ height: "100%", paddingLeft: sidebarCollapsed ? 14 : 4, minWidth: 0 }}
              >
                {chevron(projectenOpen)}
                {!sidebarCollapsed && <span className="ov-sectionlabel">Projecten</span>}
                {!sidebarCollapsed && <span className="ov-count" data-testid="projecten-aantal">{visibleProjecten.length}</span>}
              </button>
              {!sidebarCollapsed && visibleProjecten.length > 0 && (
                <button
                  type="button"
                  onClick={toggleAllProjects}
                  className="ov-btn ov-btn-sm"
                  title={allExpanded ? "Werkzaamheden van alle projecten inklappen" : "Werkzaamheden van alle projecten uitklappen"}
                  aria-label={allExpanded ? "Werkzaamheden inklappen" : "Werkzaamheden uitklappen"}
                >
                  <ListTree className="h-4 w-4" />
                </button>
              )}
              {!sidebarCollapsed && (
                <button
                  type="button"
                  onClick={resetAllManualSort}
                  className="ov-btn ov-btn-sm"
                  title="Handmatige volgorde wissen (per bucket)"
                  aria-label="Volgorde resetten"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
              )}
            </div>

            {!sidebarCollapsed && groupedProjecten.length > 0 && (
              <div className="flex items-center gap-1" style={{ height: GROUP_CONTROLS_H, borderBottom: LINE }}>
                <button type="button" onClick={() => setCollapsedOpdrachtgeverGroups(new Set())} className="ov-btn ov-btn-sm">
                  Alles uitklappen
                </button>
                <button
                  type="button"
                  onClick={() => setCollapsedOpdrachtgeverGroups(new Set(groupedProjecten.map((group) => group.id)))}
                  className="ov-btn ov-btn-sm"
                >
                  Alles inklappen
                </button>
              </div>
            )}

            <div style={{ maxHeight: projectenOpen ? 99999 : 0, opacity: projectenOpen ? 1 : 0, overflow: "hidden", transition: "max-height 0.25s ease, opacity 0.15s ease" }}>
              {visibleProjecten.length === 0 && (
                <div style={{ height: 60, padding: "0 12px", display: "flex", alignItems: "center", fontSize: 13, fontStyle: "italic", color: "var(--ov-text3)" }}>
                  Maak een project aan op de Projecten pagina
                </div>
              )}

              {projectDisplayItems.map((item) => {
                if (item.type === "group") {
                  const group = item.group;
                  const collapsed = collapsedOpdrachtgeverGroups.has(group.id);
                  const kleur = opdrachtgeverKleur(opdrachtgeverNaamById.get(group.id));
                  return (
                    <button
                      key={`group-${group.id}`}
                      type="button"
                      onClick={() => { toggleOpdrachtgeverGroup(group.id); setHighlightOpdrachtgeverId(group.id); setSelected(null); }}
                      aria-expanded={!collapsed}
                      data-group-id={group.id}
                      data-group-side="labels"
                      data-highlighted={highlightOpdrachtgeverId === group.id ? "1" : "0"}
                      aria-label={`${group.naam}: ${collapsed ? "uitklappen" : "inklappen"}`}
                      title={`${group.naam} — ${group.projects.length} ${group.projects.length === 1 ? "project" : "projecten"}`}
                      className="ov-hover flex w-full items-center gap-2 text-left"
                      style={{ height: ROW_H_GROUP, paddingLeft: sidebarCollapsed ? 6 : 6, paddingRight: 10, borderBottom: LINE, background: "var(--ov-row-group)", boxShadow: highlightOpdrachtgeverId === group.id ? `inset 3px 0 ${kleur}` : undefined }}
                    >
                      {chevron(!collapsed)}
                      <span className="ov-dot" style={{ width: 10, height: 10, background: kleur }} />
                      {!sidebarCollapsed && (
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate" style={{ fontSize: 14, fontWeight: 700, color: "var(--ov-text)" }}>{group.naam}</span>
                          <span className="truncate" style={{ fontSize: 12, color: "var(--ov-text3)" }} title={statusSamenvatting(group.projects.map((project) => project.status))}>
                            {statusSamenvatting(group.projects.map((project) => project.status))}
                          </span>
                        </span>
                      )}
                      {!sidebarCollapsed && <span className="ov-count" title={`${group.projects.length} ${group.projects.length === 1 ? "project" : "projecten"}`}>{group.projects.length}</span>}
                    </button>
                  );
                }

                const p = item.project;
                const expanded = expandedProjects.has(p.id);
                const sc = statusColor(p.status);
                const acts = activiteitenByProject.get(p.id) ?? [];
                const isHidden = hiddenProjectIds.has(p.id);
                const meta = [
                  p.gsu_datum || p.geu_datum ? `GSU ${formatDateShort(p.gsu_datum)} → GEU ${formatDateShort(p.geu_datum)}` : "",
                  p.bouwkundig_benodigd === "ja" ? `bouwkundig${p.bouwkundig_dagen ? ` ${p.bouwkundig_dagen}d` : ""}` : "",
                  p.asbest_benodigd === "ja" ? `asbest${p.asbest_dagen ? ` ${p.asbest_dagen}d` : ""}` : "",
                ].filter(Boolean).join(" · ");
                return (
                  <div
                    key={p.id}
                    data-project-id={p.id}
                    data-project-side="labels"
                    data-highlighted={selectedProjectId === p.id ? "1" : "0"}
                    onDragOver={(e) => handleProjectDragOver(e, p.id)}
                    onDrop={(e) => handleProjectDrop(e, p.id)}
                    onDragEnd={handleProjectDragEnd}
                    style={{
                      outline: dragOverProjectId === p.id ? "2px dashed var(--ov-primary)" : "none",
                      outlineOffset: -2,
                      opacity: dragProjectId === p.id ? 0.5 : 1,
                    }}
                  >
                    <div
                      onClick={() => navigateToProject(p.id)}
                      title={isHidden ? undefined : `${p.case_nummer ?? "—"}${p.station_naam ? ` — ${p.station_naam}` : ""}`}
                      className="ov-rowhover group relative flex cursor-pointer items-center gap-1.5"
                      style={{
                        height: ROW_H_PROJECT,
                        paddingLeft: sidebarCollapsed ? 0 : 4,
                        paddingRight: sidebarCollapsed ? 0 : 34,
                        borderBottom: LINE,
                        background: selectedProjectId === p.id ? `rgb(${hexToTriplet(kleurVoorProject(p.id))} / var(--ov-tint))` : undefined,
                      }}
                    >
                      {sidebarCollapsed ? (
                        <span className="flex w-full flex-col items-center gap-1">
                          <span className="ov-dot" style={{ width: 10, height: 10, background: sc.text }} />
                          <span className="ov-mono" style={{ fontSize: 9, color: "var(--ov-text3)" }}>{(p.case_nummer ?? "").slice(0, 4)}</span>
                        </span>
                      ) : (
                        <>
                          <span
                            draggable
                            onDragStart={(e) => {
                              e.stopPropagation();
                              handleProjectDragStart(e, p.id);
                            }}
                            onClick={(e) => e.stopPropagation()}
                            title="Sleep om volgorde te wijzigen (alleen binnen dezelfde status/categorie)"
                            className="flex shrink-0 cursor-grab items-center justify-center opacity-0 transition-opacity group-hover:opacity-70 hover:opacity-100 active:cursor-grabbing"
                            style={{ width: 14, height: 24, color: "var(--ov-text3)" }}
                          >
                            <GripVertical className="h-3.5 w-3.5" />
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleExpand(p.id);
                            }}
                            aria-expanded={expanded}
                            aria-label={expanded ? "Werkzaamheden inklappen" : "Werkzaamheden uitklappen"}
                            className="ov-rowhover flex shrink-0 items-center justify-center rounded"
                            style={{ width: 24, height: 24, marginLeft: -4 }}
                          >
                            {chevron(expanded, 14, acts.length ? "var(--ov-text2)" : "var(--ov-edge)")}
                          </button>
                          <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0, filter: isHidden ? "blur(4px)" : undefined, transition: "filter 0.15s ease" }}>
                            <span style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                              {p.case_nummer && (
                                <span className="ov-mono truncate" style={{ fontSize: 11, color: "var(--ov-text3)", minWidth: 0 }}>{p.case_nummer.replace(/^CIRCET-/, "")}</span>
                              )}
                              <span className="ov-pill" style={{ background: sc.bg, color: sc.text }}>{sc.label}</span>
                            </span>
                            <span className="ov-name2" style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.3, marginTop: 2, color: "var(--ov-text)", overflowWrap: "anywhere" }}>
                              {p.station_naam ?? "—"}
                            </span>
                            {meta && (
                              <span className="truncate" style={{ fontSize: 11, color: "var(--ov-text3)", marginTop: 1 }} title={meta}>{meta}</span>
                            )}
                          </div>
                        </>
                      )}
                      {/* Oogje: tekst onleesbaar maken (lokaal opgeslagen) */}
                      {!sidebarCollapsed && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleProjectHidden(p.id);
                          }}
                          title={isHidden
                            ? "Tekst weer leesbaar maken"
                            : "Tekst onleesbaar maken (alleen voor jou — project blijft op zijn plek)"}
                          aria-label={isHidden ? "Tekst weer leesbaar maken" : "Tekst onleesbaar maken"}
                          className={`ov-rowhover absolute right-0 top-1/2 -translate-y-1/2 flex items-center justify-center rounded-lg transition-opacity focus-visible:opacity-100 group-hover:opacity-100 ${isHidden ? "opacity-80" : "opacity-0"}`}
                          style={{ width: 32, height: 32, color: isHidden ? "var(--ov-primary)" : "var(--ov-text3)" }}
                        >
                          {isHidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      )}
                    </div>

                    {/* Werkzaamheden */}
                    {!sidebarCollapsed && expanded &&
                      acts.map((a) => {
                        const heeftMonteur = [...(activiteitDayCel.get(a.id)?.values() ?? [])].some((cel) => (monteurIdsByCel.get(cel.id) ?? []).length > 0);
                        return (
                          <div
                            key={a.id}
                            onClick={() => navigateToProject(p.id)}
                            className="ov-rowhover flex cursor-pointer items-center gap-2"
                            style={{ paddingLeft: 44, paddingRight: 10, height: ROW_H_ACTIVITEIT, background: "var(--ov-row-act)", filter: isHidden ? "blur(4px)" : undefined }}
                          >
                            <span className="ov-dot" style={{ width: 6, height: 6, background: heeftMonteur ? kleurVoorProject(p.id) : "var(--ov-edge)" }} />
                            <span className="truncate" style={{ fontSize: 12, color: "var(--ov-text2)" }} title={a.naam}>{a.naam}</span>
                          </div>
                        );
                      })}
                    {/* Scheiding onder een uitgeklapt project — altijd even hoog als rechts. */}
                    {expanded && <div aria-hidden style={{ height: 8, width: "100%", background: "var(--ov-row-act)", borderBottom: LINE }} />}
                  </div>
                );
              })}
            </div>
          </div>

          {/* ====== Rechts: horizontaal scrollbaar raster (gelijk met de kop) ====== */}
          <div
            ref={bodyScrollRef}
            className="overzicht-scroll"
            style={{ flex: 1, overflowX: "auto" }}
            onScroll={(e) => syncScroll("body", e.currentTarget.scrollLeft)}
          >
            <div style={{ height: SEC_H, width: totalGridWidth, borderBottom: LINE }} />

            <div style={{ maxHeight: medewerkersOpen ? 8000 : 0, opacity: medewerkersOpen ? 1 : 0, overflow: "hidden", transition: "max-height 0.2s ease, opacity 0.15s ease" }}>
              {renderMonteurGroupCells(schakelMonteurs, schakelOpen)}
              {renderMonteurGroupCells(montageMonteurs, montageOpen)}
              {monteurs.length === 0 && <div style={{ height: 60, width: totalGridWidth }} />}
            </div>

            <div style={{ height: 14, width: totalGridWidth, borderBottom: "2px solid var(--ov-line)" }} />
            <div style={{ height: PROJ_H, width: totalGridWidth, borderBottom: LINE }} />
            {!sidebarCollapsed && groupedProjecten.length > 0 && (
              <div aria-hidden style={{ height: GROUP_CONTROLS_H, width: totalGridWidth, borderBottom: LINE }} />
            )}

            <div style={{ maxHeight: projectenOpen ? 99999 : 0, opacity: projectenOpen ? 1 : 0, overflow: "hidden", transition: "max-height 0.25s ease, opacity 0.15s ease" }}>
              {visibleProjecten.length === 0 && <div style={{ height: 60, width: totalGridWidth }} />}

              {projectDisplayItems.map((item) => {
                if (item.type === "group") {
                  const group = item.group;
                  const collapsed = collapsedOpdrachtgeverGroups.has(group.id);
                  const kleur = opdrachtgeverKleur(opdrachtgeverNaamById.get(group.id));
                  const summarySegments = contiguousSlotSegments(
                    combinedProjectSlots(group.projects.map((project) => project.id), projectSlotsFilled),
                    slots.length,
                  );
                  const plannedCount = group.projects.filter((project) => (projectSlotsFilled.get(project.id)?.size ?? 0) > 0).length;
                  const load = slots.map((sl) => group.projects.reduce((n, project) => n + (projectSlotsFilled.get(project.id)?.has(sl.index) ? 1 : 0), 0));
                  return (
                    <div
                      key={`group-${group.id}`}
                      onClick={() => { toggleOpdrachtgeverGroup(group.id); setHighlightOpdrachtgeverId(group.id); setSelected(null); }}
                      data-group-id={group.id}
                      data-group-side="planning"
                      data-highlighted={highlightOpdrachtgeverId === group.id ? "1" : "0"}
                      title={`${group.naam}: ${plannedCount} van ${group.projects.length} projecten met planning in de zichtbare periode`}
                      aria-label={`Aantal projecten per dag voor ${group.naam}`}
                      className="relative block cursor-pointer text-left"
                      style={{ width: totalGridWidth, height: ROW_H_GROUP, borderBottom: LINE, background: "var(--ov-row-group)", boxShadow: highlightOpdrachtgeverId === group.id ? `inset 3px 0 ${kleur}` : undefined }}
                    >
                      {load.map((n, index) => n > 0 && (
                        <span
                          key={index}
                          className="absolute flex flex-col items-center justify-end"
                          style={{ left: sx(index), width: cellW, bottom: collapsed ? 7 : 3, gap: 2 }}
                        >
                          {cellW >= 26 && <span style={{ fontSize: 11, lineHeight: 1, color: "var(--ov-text3)", fontVariantNumeric: "tabular-nums" }}>{n}</span>}
                          <span style={{ width: "60%", height: Math.min(20, 4 + n * 4), borderRadius: "3px 3px 0 0", background: kleur, opacity: 0.75 }} />
                        </span>
                      ))}
                      {collapsed && summarySegments.map((segment, index) => (
                        <span
                          key={`sum-${index}`}
                          data-group-summary={group.id}
                          className="absolute"
                          title={`${plannedCount}/${group.projects.length} gepland`}
                          style={{ left: sx(segment.startSlot) + 2, width: sw(segment.startSlot, segment.endSlot) - 4, bottom: 2, height: 4, borderRadius: 2, background: kleur }}
                        />
                      ))}
                      {collapsed && [...netCareBySlot(netCareDays, new Set(group.projects.map(project => project.id)), slots)].map(([index, days]) => (
                        <div key={`netcare-${index}`} className="absolute top-0" style={{ left: sx(index) + (cellW - 24) / 2 }}>
                          <NetCareMarker days={days} compact />
                        </div>
                      ))}
                    </div>
                  );
                }

                const p = item.project;
                const expanded = expandedProjects.has(p.id);
                const segs = projectSegments(p.id);
                const acts = activiteitenByProject.get(p.id) ?? [];
                const conflictSet = projectSlotConflicts.get(p.id);
                const monteurSlots = projectSlotsWithMonteur.get(p.id) ?? EMPTY_SLOT_SET;
                const pieces = splitSegmentsByFlag(segs, monteurSlots);
                const triplet = hexToTriplet(kleurVoorProject(p.id));
                const isSelectedProject = selectedProjectId === p.id;
                const selectProjectRange = (startSlot: number, endSlot: number) =>
                  selectBlock({ kind: "project", projectId: p.id, startSlot, endSlot });
                return (
                  <div key={p.id} data-project-id={p.id} data-project-side="planning" data-highlighted={isSelectedProject ? "1" : "0"} style={{ filter: hiddenProjectIds.has(p.id) ? "blur(4px)" : undefined, transition: "filter 0.15s ease" }}>
                    {/* Projectbalk */}
                    <div
                      onClick={(e) => {
                        if (dragMovedRef.current) {
                          e.preventDefault();
                          e.stopPropagation();
                          dragMovedRef.current = false;
                          return;
                        }
                        if (segs.length) selectProjectRange(segs[0].startSlot, segs[segs.length - 1].endSlot);
                        else selectProjectRange(0, Math.max(0, slots.length - 1));
                      }}
                      onDoubleClick={() => navigateToProject(p.id)}
                      onMouseDown={(e) => startProjectDrag(e, p.id)}
                      className="ov-rowhover relative"
                      style={{
                        width: totalGridWidth,
                        height: ROW_H_PROJECT,
                        borderBottom: LINE,
                        cursor: scale === "maand" ? "grab" : "pointer",
                        userSelect: "none",
                      }}
                      title={
                        scale === "maand"
                          ? "Klik = details · Dubbelklik = open project · Sleep horizontaal = hele planning verschuiven (1 dag)"
                          : "Klik = details · Dubbelklik = open project"
                      }
                    >
                      <EmptyCellsRow slots={slots} cellW={cellW} gap={weekGap} rowHeight={ROW_H_PROJECT} />
                      {[...netCareBySlot(netCareDays, new Set([p.id]), slots)].map(([index, days]) => (
                        <div key={`netcare-${index}`} className="absolute bottom-0" style={{ left: sx(index) + (cellW - 24) / 2 }}>
                          <NetCareMarker days={days} />
                        </div>
                      ))}
                      {(() => {
                        const isDragging = drag?.projectId === p.id;
                        const dragDx = isDragging ? drag!.dx : 0;
                        const snappedDays = isDragging && scale === "maand" ? pxToDayDelta(dragDx, cellW, weekGap) : 0;
                        const snappedPx = dayDeltaToPx(snappedDays, cellW, weekGap);
                        const top = (ROW_H_PROJECT - PILL_H_PROJECT) / 2;
                        return (
                          <>
                            <div
                              style={{
                                position: "absolute",
                                inset: 0,
                                transform: `translateX(${isDragging ? snappedPx : 0}px)`,
                                transition: isDragging ? "none" : "transform 120ms ease-out",
                                pointerEvents: "none",
                              }}
                            >
                              {pieces.map((s, i) => {
                                const segHasConflict =
                                  !!conflictSet &&
                                  [...Array(s.endSlot - s.startSlot + 1)].some((_, off) => conflictSet.has(s.startSlot + off));
                                const isSel = isSelectedProject;
                                return (
                                  <div
                                    key={i}
                                    data-project-block={s.flag ? "monteur" : "leeg"}
                                    data-conflict={segHasConflict ? "1" : "0"}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (dragMovedRef.current) { dragMovedRef.current = false; return; }
                                      selectProjectRange(s.startSlot, s.endSlot);
                                    }}
                                    className="ov-block"
                                    style={{
                                      left: sx(s.startSlot) + 1,
                                      width: sw(s.startSlot, s.endSlot) - 2,
                                      top,
                                      height: PILL_H_PROJECT,
                                      borderRadius: 8,
                                      justifyContent: "center",
                                      pointerEvents: "auto",
                                      cursor: "inherit",
                                      opacity: p.status === "on_hold" ? 0.65 : 1,
                                      background: s.flag ? `rgb(${triplet} / var(--ov-tint-strong))` : "transparent",
                                      border: segHasConflict
                                        ? "2px solid var(--ov-conflict)"
                                        : `1px ${p.status === "concept" ? "dashed" : "solid"} rgb(${triplet} / var(--ov-tint-border))`,
                                      boxShadow: isSel ? "0 0 0 2px var(--ov-text)" : undefined,
                                    }}
                                    title={
                                      segHasConflict
                                        ? "Conflict: monteur dubbel ingepland, op verlof of vrije dag"
                                        : p.status === "on_hold"
                                          ? "On hold: planning blijft staan maar telt niet mee als capaciteitsreservering"
                                          : s.flag ? "Met monteur" : "Zonder monteur / extern"
                                    }
                                  >
                                    {segHasConflict && <span aria-label="conflict" className="ov-bang" style={{ width: 16, height: 16, fontSize: 11 }}>!</span>}
                                  </div>
                                );
                              })}
                              {/* Losse conflictmarkering (geen balk eronder) */}
                              {conflictSet && [...conflictSet]
                                .filter((sl) => !segs.some((s) => sl >= s.startSlot && sl <= s.endSlot))
                                .map((sl) => (
                                  <div
                                    key={`cf-${sl}`}
                                    className="ov-block"
                                    style={{ left: sx(sl) + 1, width: cellW - 2, top, height: PILL_H_PROJECT, borderRadius: 8, justifyContent: "center", border: "2px solid var(--ov-conflict)" }}
                                    title="Conflict: monteur dubbel ingepland, op verlof of vrije dag"
                                  >
                                    <span className="ov-bang" style={{ width: 16, height: 16, fontSize: 11 }}>!</span>
                                  </div>
                                ))}
                            </div>
                            {isDragging && Math.abs(snappedDays) >= 1 && (
                              <div
                                className="absolute pointer-events-none"
                                style={{ top: 4, right: 8, background: "rgba(0,0,0,0.75)", color: "#fff", fontSize: 12, fontWeight: 700, padding: "2px 8px", borderRadius: 6 }}
                              >
                                {snappedDays > 0 ? `+${snappedDays}` : snappedDays} dag
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </div>

                    {/* Werkzaamheden — alleen van dit project */}
                    {expanded &&
                      acts.map((a) => {
                        const dayMap = activiteitDayCel.get(a.id);
                        const hasData = !!dayMap && slots.some((sl) => {
                          for (const p2 of sl.pairs) {
                            if (dayMap.has(dayKey(p2.jaar, p2.wnr, p2.dag))) return true;
                          }
                          return false;
                        });
                        return (
                          <ActiviteitCellsRow
                            key={a.id}
                            activiteit={a}
                            dayCelMap={dayMap}
                            monteurIdsByCel={monteurIdsByCel}
                            monteurById={monteurById}
                            dayConflictReasons={dayConflictReasons}
                            slots={slots}
                            cellW={cellW}
                            gap={weekGap}
                            totalGridWidth={totalGridWidth}
                            triplet={triplet}
                            onSelectSlot={(slot) => selectProjectRange(slot, slot)}
                            onOpen={() => navigateToProject(p.id)}
                            opacity={hasData ? 1 : 0.45}
                          />
                        );
                      })}
                    {expanded && <div aria-hidden style={{ width: totalGridWidth, height: 8, background: "var(--ov-row-act)", borderBottom: LINE }} />}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        </div>
      </div>
      </div>
      <OverzichtLegend opdrachtgevers={groupedProjecten.map((g) => ({ naam: g.naam, kleur: opdrachtgeverKleur(opdrachtgeverNaamById.get(g.id)) }))} />
      </section>

      {panelOpen && (
        <OverzichtDetailPanel detail={detail} onOpenProject={openSelectedProject} onSluiten={() => setPanelOpen(false)} />
      )}
      </div>

      <OpdrachtgeverChips chips={opdrachtgeverChips} actiefId={filterOpdrachtgeverId} onKies={(id) => { setFilterOpdrachtgeverId(id); setHighlightOpdrachtgeverId(id || null); setSelected(null); }} />
    </div>
  );
}

// ============== Sub-components ==============

const EMPTY_SLOT_SET: ReadonlySet<number> = new Set<number>();

function MonteurSidebarRow({
  monteur,
  collapsed = false,
  vrijeDagen,
  totaalDagen,
}: {
  monteur: Monteur;
  collapsed?: boolean;
  vrijeDagen: number;
  totaalDagen: number;
}) {
  const ms = monteur.aanwijzing_ms;
  const bezet = Math.max(0, totaalDagen - vrijeDagen);
  const pct = totaalDagen > 0 ? Math.min(100, Math.round((bezet / totaalDagen) * 100)) : 0;
  const vdLabel = vrijeDagen <= 0 ? "Vol" : `${vrijeDagen}d vrij`;
  const tip = `${monteur.naam}${ms ? ` · ${ms}` : ""} · ${bezet} van ${totaalDagen} dagen ingepland · ${vdLabel}`;

  return (
    <div
      className="flex items-center"
      data-monteur-row={monteur.id}
      title={tip}
      style={{
        height: ROW_H_MONTEUR,
        gap: 10,
        paddingRight: collapsed ? 0 : 12,
        justifyContent: collapsed ? "center" : undefined,
        borderBottom: "1px solid var(--ov-line)",
      }}
    >
      <Avatar naam={monteur.naam} size={34} title={tip} />
      {!collapsed && (
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="truncate" style={{ fontSize: 14, fontWeight: 600, color: "var(--ov-text)", lineHeight: 1.2 }}>
            {monteur.naam}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4 }}>
            {ms && <span className="ov-badge" title={`Aanwijzing MS: ${ms}`}>{ms}</span>}
            <div style={{ flex: 1, height: 4, borderRadius: 2, background: "var(--ov-track)", overflow: "hidden" }}>
              <div style={{ height: 4, width: `${pct}%`, background: vrijeDagen <= 0 ? "var(--ov-warn)" : "var(--ov-text3)" }} />
            </div>
            <span style={{ fontSize: 12, color: "var(--ov-text3)", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
              {bezet}/{totaalDagen} d
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

// Leeg raster (altijd zichtbare lijnen); het weekend is een smalle kolom tussen de weken.
function EmptyCellsRow({
  slots, cellW, rowHeight, gap = 0,
}: { slots: Slot[]; cellW: number; rowHeight: number; gap?: number }) {
  return (
    <div className="flex" style={{ height: rowHeight }}>
      {slots.map((s) => (
        <div
          key={s.index}
          data-grid-cell="empty"
          data-slot={s.index}
          data-today={s.isToday ? "1" : "0"}
          data-current-group={s.isCurrentGroup ? "1" : "0"}
          data-last-in-group={s.isLastInGroup ? "1" : "0"}
          style={{
            width: cellW,
            height: rowHeight,
            flex: "none",
            marginLeft: gap > 0 && s.index > 0 && s.index % DAYS_PER_WEEK === 0 ? gap : 0,
            borderLeft: BORDER_CELL_RIGHT,
            borderRight: gap > 0 && s.isLastInGroup ? BORDER_CELL_RIGHT : undefined,
            background: s.isFeestdag
              ? "rgba(167,139,250,0.10)"
              : s.isToday
                ? BG_TODAY
                : s.isCurrentGroup
                  ? BG_CURRENT_GROUP
                  : "transparent",
          }}
        />
      ))}
    </div>
  );
}

type MonteurSegment = { startSlot: number; endSlot: number; projectId: string | null; projectIds: string[]; dubbel: boolean };

function MonteurCellsRow({
  monteur,
  segments,
  verlofSegments,
  projectById,
  hiddenProjectIds,
  slots,
  cellW,
  gap,
  scale,
  totalGridWidth,
  vrijeDagen,
  kleurVoorProject,
  selectedStart,
  highlightedProjectIds,
  onSelect,
  onProjectClick,
  onConceptClick,
}: {
  monteur: Monteur;
  segments: MonteurSegment[];
  verlofSegments: { startSlot: number; endSlot: number; items: { type: string; omschrijving: string | null }[] }[];
  projectById: Map<string, Project>;
  hiddenProjectIds: Set<string>;
  slots: Slot[];
  cellW: number;
  gap: number;
  scale: Scale;
  totalGridWidth: number;
  vrijeDagen: number;
  kleurVoorProject: (projectId: string | null | undefined) => string;
  selectedStart: number;
  highlightedProjectIds: Set<string>;
  onSelect: (segment: MonteurSegment) => void;
  onProjectClick: (id: string) => void;
  onConceptClick: (id: string) => void;
}) {
  const topPad = (ROW_H_MONTEUR - PILL_H_MONTEUR) / 2;
  const isMaand = scale === "maand";
  const left = (i: number) => slotLeft(i, cellW, gap);
  const width = (a: number, b: number) => spanWidth(a, b, cellW, gap);
  const open = (s: MonteurSegment) => {
    const pid = s.projectId ?? s.projectIds[0];
    if (!pid) return;
    if (projectById.get(pid)?.status === "concept") onConceptClick(pid);
    else onProjectClick(pid);
  };
  return (
    <div
      className="relative"
      data-monteur-cells={monteur.id}
      style={{ height: ROW_H_MONTEUR, width: totalGridWidth, borderBottom: "1px solid var(--ov-line)" }}
    >
      <EmptyCellsRow slots={slots} cellW={cellW} gap={gap} rowHeight={ROW_H_MONTEUR} />

      {segments.length === 0 && verlofSegments.length === 0 && (
        <div className="absolute" style={{ left: 12, top: 0, height: ROW_H_MONTEUR, display: "flex", alignItems: "center", fontSize: 13, color: "var(--ov-text3)", pointerEvents: "none", whiteSpace: "nowrap" }}>
          Vrij hele periode · {vrijeDagen} {vrijeDagen === 1 ? "dag" : "dagen"} beschikbaar
        </div>
      )}

      {/* Afwezigheid — gearceerde band achter de planning, met label onderaan */}
      {verlofSegments.map((v, i) => {
        const typeLabel = Array.from(new Set(v.items.map((it) => it.type))).join(" / ");
        const detail = v.items
          .map((it) => (it.omschrijving ? `${it.type} — ${it.omschrijving}` : it.type))
          .join("\n");
        const w = width(v.startSlot, v.endSlot) - 2;
        return (
          <div
            key={`verlof-${i}`}
            className="absolute"
            data-afwezig="1"
            style={{
              left: left(v.startSlot) + 1,
              width: w,
              top: 3,
              bottom: 3,
              background: "repeating-linear-gradient(135deg, rgb(245 180 0 / 0.22) 0 6px, rgb(245 180 0 / 0.06) 6px 12px)",
              border: "1px solid rgb(245 180 0 / 0.5)",
              borderRadius: 8,
              display: "flex",
              alignItems: "flex-end",
              justifyContent: "center",
              overflow: "hidden",
            }}
            title={`${monteur.naam} — ${typeLabel}\n${detail}`}
          >
            <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--ov-warn-text)", whiteSpace: "nowrap", lineHeight: "12px" }}>
              {w > 28 ? typeLabel : "•"}
            </span>
          </div>
        );
      })}

      {segments.map((s, i) => {
        const selected = selectedStart === s.startSlot || s.projectIds.some((id) => highlightedProjectIds.has(id));
        const w = width(s.startSlot, s.endSlot) - 2;
        const base: React.CSSProperties = {
          left: left(s.startSlot) + 1,
          width: w,
          top: topPad,
          height: PILL_H_MONTEUR,
          boxShadow: selected ? "0 0 0 2px var(--ov-text)" : undefined,
          zIndex: 3,
        };
        if (s.dubbel) {
          const triplet = hexToTriplet(kleurVoorProject(s.projectIds[0]));
          return (
            <HoverCard key={i} openDelay={120}>
              <HoverCardTrigger asChild>
                <button
                  type="button"
                  data-monteur-block="dubbel"
                  data-highlighted={selected ? "1" : "0"}
                  aria-label={`${monteur.naam}: dubbel gepland`}
                  onClick={() => onSelect(s)}
                  onDoubleClick={() => open(s)}
                  className="ov-block"
                  style={{ ...base, justifyContent: "flex-start", padding: "0 3px", gap: 2, fontSize: 10, background: `rgb(${triplet} / var(--ov-tint))`, border: "2px solid var(--ov-conflict)" }}
                >
                  <span aria-hidden className="ov-bang" style={{ width: 12, height: 12, fontSize: 10 }}>!</span>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{s.projectIds.map((id) => hiddenProjectIds.has(id) ? "…" : blokLabel(projectById.get(id)?.station_naam, 1)).join("/")}</span>
                </button>
              </HoverCardTrigger>
              <HoverCardContent className="w-auto" side="top">
                <div className="space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Dubbel gepland
                  </div>
                  {s.projectIds.map((pid) => {
                    const p = projectById.get(pid);
                    return (
                      <div key={pid} className="text-xs" style={{ filter: hiddenProjectIds.has(pid) ? "blur(4px)" : undefined }}>
                        <span style={{ color: "#10b981", fontWeight: 700 }}>
                          {p?.case_nummer ?? pid.slice(0, 6)}
                        </span>{" "}
                        <span className="text-muted-foreground">
                          {p?.station_naam ?? ""}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </HoverCardContent>
            </HoverCard>
          );
        }
        const primaryProjectId = s.projectId ?? s.projectIds[0];
        const p = primaryProjectId ? projectById.get(primaryProjectId) : null;
        const isConcept = !!p && p.status === "concept";
        const hidden = !!primaryProjectId && hiddenProjectIds.has(primaryProjectId);
        const kleur = kleurVoorProject(primaryProjectId);
        const triplet = hexToTriplet(kleur);
        const projCount = s.projectIds.length;
        const dagen = isMaand ? s.endSlot - s.startSlot + 1 : w >= 130 ? 3 : w >= 70 ? 2 : 1;
        const label = projCount > 1
          ? s.projectIds.map((id) => hiddenProjectIds.has(id) ? "…" : blokLabel(projectById.get(id)?.station_naam, 1)).join("/")
          : blokLabel(p?.station_naam, w < 100 ? 1 : dagen);
        const tip = hidden
          ? "Onleesbaar gemaakt project"
          : projCount > 1
            ? s.projectIds.map((pid) => (hiddenProjectIds.has(pid) ? "onleesbaar" : `${projectById.get(pid)?.case_nummer ?? ""} — ${projectById.get(pid)?.station_naam ?? "Klus"}`)).join(", ")
            : p?.case_nummer || p?.station_naam
              ? `${p?.case_nummer ?? ""} — ${p?.station_naam ?? ""}${isConcept ? " · concept-reservering" : ""} · klik voor details, dubbelklik om te openen`
              : "";
        return (
          <button
            key={i}
            type="button"
            data-monteur-block="project"
            data-project-id={s.projectId ?? s.projectIds[0]}
            data-highlighted={selected ? "1" : "0"}
            aria-label={hidden ? `${monteur.naam}: onleesbaar gemaakt project` : `${monteur.naam}: ${p?.station_naam ?? p?.case_nummer ?? "project"}`}
            onClick={() => onSelect(s)}
            onDoubleClick={() => open(s)}
            className="ov-block"
            title={tip}
            style={{
              ...base,
              background: `rgb(${triplet} / var(--ov-tint))`,
              border: `1px ${isConcept ? "dashed" : "solid"} rgb(${triplet} / 0.35)`,
              borderLeft: `3px ${isConcept ? "dashed" : "solid"} ${kleur}`,
              justifyContent: "flex-start",
              padding: w < 60 ? "0 2px" : "0 5px",
              fontSize: w < 60 ? 9 : 12,
              gap: 0,
            }}
          >
            {label && (
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", filter: hidden ? "blur(4px)" : undefined }}>{label}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function ActiviteitCellsRow({
  activiteit,
  dayCelMap,
  monteurIdsByCel,
  monteurById,
  dayConflictReasons,
  slots,
  cellW,
  gap,
  totalGridWidth,
  triplet,
  onSelectSlot,
  onOpen,
  opacity = 1,
}: {
  activiteit: Activiteit;
  dayCelMap: Map<string, Cel> | undefined;
  monteurIdsByCel: Map<string, string[]>;
  monteurById: Map<string, Monteur>;
  dayConflictReasons: Map<string, Map<string, "dubbel" | "verlof" | "vrije_dag">>;
  slots: Slot[];
  cellW: number;
  gap: number;
  totalGridWidth: number;
  triplet: string;
  onSelectSlot: (slot: number) => void;
  onOpen: () => void;
  opacity?: number;
}) {
  const avatar = cellW >= 40 ? 19 : 16;
  return (
    <div
      onDoubleClick={onOpen}
      className="flex cursor-pointer"
      data-activiteit-row={activiteit.id}
      style={{ width: totalGridWidth, height: ROW_H_ACTIVITEIT, background: "var(--ov-row-act)", opacity }}
    >
      {slots.map((s) => {
        // Alle (week, dag)-paren in dit vakje samen
        let firstColorHex: string | null = null;
        const aggMonteurIds = new Set<string>();
        let hasConflict = false;
        const conflictMids: string[] = [];
        const conflictReasonsByMid = new Map<string, "dubbel" | "verlof" | "vrije_dag">();

        for (const p of s.pairs) {
          const cel = dayCelMap?.get(dayKey(p.jaar, p.wnr, p.dag));
          if (!cel) continue;
          if (cel.kleur_code && !firstColorHex) firstColorHex = colorHexFor(cel.kleur_code);
          const mids = monteurIdsByCel.get(cel.id) ?? [];
          for (const mid of mids) aggMonteurIds.add(mid);
          const reasons = dayConflictReasons.get(dayKey(p.jaar, p.wnr, p.dag));
          if (reasons) {
            for (const mid of mids) {
              const r = reasons.get(mid);
              if (r) {
                hasConflict = true;
                if (!conflictMids.includes(mid)) conflictMids.push(mid);
                // verlof prio over dubbel als beide voorkomen op verschillende dagen
                if (!conflictReasonsByMid.has(mid) || r === "verlof") {
                  conflictReasonsByMid.set(mid, r);
                }
              }
            }
          }
        }

        const monteurIds = Array.from(aggMonteurIds);
        const bekendeIds = monteurIds.filter((mid) => monteurById.has(mid));
        const namen = bekendeIds.map((mid) => monteurById.get(mid)!.naam);
        const shown = bekendeIds.length > 2 ? bekendeIds.slice(0, 1) : bekendeIds;
        const meer = bekendeIds.length - shown.length;
        const conflictTip = hasConflict
          ? `Conflict: ${conflictMids
              .map((mid) => {
                const naam = monteurById.get(mid)?.naam ?? "?";
                const r = conflictReasonsByMid.get(mid);
                return `${naam} (${r === "verlof" ? "verlof" : r === "vrije_dag" ? "vrije dag" : "dubbel ingepland"})`;
              })
              .join(", ")}`
          : undefined;

        return (
          <div
            key={s.index}
            className="relative flex items-center justify-center"
            data-grid-cell="activiteit"
            data-slot={s.index}
            data-today={s.isToday ? "1" : "0"}
            data-current-group={s.isCurrentGroup ? "1" : "0"}
            data-last-in-group={s.isLastInGroup ? "1" : "0"}
            data-has-conflict={hasConflict ? "1" : "0"}
            data-has-color={firstColorHex ? "1" : "0"}
            onClick={firstColorHex ? () => onSelectSlot(s.index) : undefined}
            style={{
              width: cellW,
              flex: "none",
              height: ROW_H_ACTIVITEIT,
              marginLeft: gap > 0 && s.index > 0 && s.index % DAYS_PER_WEEK === 0 ? gap : 0,
              borderLeft: BORDER_CELL_RIGHT,
              borderRight: gap > 0 && s.isLastInGroup ? BORDER_CELL_RIGHT : undefined,
              background: s.isToday ? BG_TODAY : undefined,
            }}
          >
            {firstColorHex && (
              <div
                aria-label={`${activiteit.naam}: ${namen.length ? namen.join(" en ") : "zonder monteur"}${hasConflict ? ", conflict" : ""}`}
                title={conflictTip ?? (namen.length ? namen.join(", ") : "Zonder monteur / extern")}
                style={{
                  height: 26,
                  width: cellW - 4,
                  borderRadius: 7,
                  boxSizing: "border-box",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 2,
                  overflow: "hidden",
                  background: monteurIds.length ? `rgb(${triplet} / var(--ov-tint-strong))` : "transparent",
                  border: hasConflict
                    ? "2px solid var(--ov-conflict)"
                    : monteurIds.length
                      ? `1px solid rgb(${triplet} / var(--ov-tint-border))`
                      : "1px dashed var(--ov-edge)",
                  // Activiteitkleur uit Plannen blijft zichtbaar als smalle streep onderaan.
                  boxShadow: `inset 0 -3px 0 ${firstColorHex}`,
                }}
              >
                {shown.map((mid) => {
                  const m = monteurById.get(mid);
                  if (!m) return null;
                  return <Avatar key={mid} naam={m.naam} size={avatar} conflict={conflictMids.includes(mid)} />;
                })}
                {meer > 0 && (
                  <span
                    style={{ fontSize: 10, fontWeight: 700, color: "var(--ov-text2)" }}
                    title={`+${meer} meer: ${namen.slice(shown.length).join(", ")}`}
                  >
                    +{meer}
                  </span>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}


/* ===================== Gantt Print Menu ===================== */

interface GanttPrintMenuProps {
  projecten: Project[];
  opdrachtgevers: Opdrachtgever[];
  actiefOpdrachtgeverId: string;
  weken: Week[];
  activiteiten: Activiteit[];
  cellen: Cel[];
  monteurs: Monteur[];
  celMonteurs: CelMonteur[];
  jaar: number;
  feestdagen: Map<string, string>;
}

function GanttPrintMenu({
  projecten,
  opdrachtgevers,
  actiefOpdrachtgeverId,
  weken,
  activiteiten,
  cellen,
  monteurs,
  celMonteurs,
  jaar,
  feestdagen,
}: GanttPrintMenuProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [monteurWeergave, setMonteurWeergave] = useState<GanttMonteurWeergave>("initialen");
  const [exportMode, setExportMode] = useState<GanttExportMode>("opdrachtgever");
  const [opdrachtgeverId, setOpdrachtgeverId] = useState("");
  const [printLayout, setPrintLayout] = useState<GanttPrintLayout>("standaard");
  // selectie van week-nummers; lege set = alle weken
  const [selWeeks, setSelWeeks] = useState<Set<number>>(new Set());
  const [toonDetails, setToonDetails] = useState(false);
  const [uitgeslotenProjecten, setUitgeslotenProjecten] = useState<Set<string>>(new Set());
  const [verbergLegeWeken, setVerbergLegeWeken] = useState(false);

  const opdrachtgeverNaamById = useMemo(
    () => new Map(opdrachtgevers.map((item) => [item.id, item.naam] as const)),
    [opdrachtgevers],
  );

  const selecteerbareProjecten = useMemo(
    () => exportMode === "opdrachtgever"
      ? projecten.filter((project) => opdrachtgeverId && project.opdrachtgever_id === opdrachtgeverId)
      : projecten,
    [exportMode, opdrachtgeverId, projecten],
  );

  const gekozenProjecten = useMemo(
    () => selecteerbareProjecten.filter((project) => !uitgeslotenProjecten.has(project.id)),
    [selecteerbareProjecten, uitgeslotenProjecten],
  );

  const zonderOpdrachtgeverCount = useMemo(
    () => gekozenProjecten.filter((project) => !project.opdrachtgever_id).length,
    [gekozenProjecten],
  );

  const periodeGeinitialiseerd = useRef(false);
  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) return;
    const nextClientId = actiefOpdrachtgeverId || "";
    setExportMode("opdrachtgever");
    setOpdrachtgeverId(nextClientId);
    setUitgeslotenProjecten(new Set());
    if (!periodeGeinitialiseerd.current && beschikbareWeken.length > 0) {
      periodeGeinitialiseerd.current = true;
      presetVolgende(8);
    }
  };

  const handleModeChange = (mode: GanttExportMode) => {
    setExportMode(mode);
    setUitgeslotenProjecten(new Set());
  };

  const handleOpdrachtgeverChange = (id: string) => {
    setOpdrachtgeverId(id);
    setUitgeslotenProjecten(new Set());
  };

  // Unieke week-nummers uit alle projecten, gesorteerd
  const beschikbareWeken = useMemo(() => {
    const seen = new Set<number>();
    weken.filter((week) => week.jaar === jaar).forEach((week) => seen.add(week.week_nr));
    return Array.from(seen).sort((a, b) => a - b);
  }, [weken, jaar]);

  // Huidig ISO-weeknummer (voor presets)
  const huidigeWeek = useMemo(() => {
    const d = new Date();
    const target = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const dayNr = (target.getUTCDay() + 6) % 7;
    target.setUTCDate(target.getUTCDate() - dayNr + 3);
    const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
    const diff = (target.getTime() - firstThursday.getTime()) / 86400000;
    return 1 + Math.round((diff - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  }, []);

  // Range-selectors: van/tot week (default = volledige beschikbare reeks)
  const minWeek = beschikbareWeken[0] ?? 1;
  const maxWeek = beschikbareWeken[beschikbareWeken.length - 1] ?? 52;
  const huidigeRange = useMemo(() => {
    if (selWeeks.size === 0) return { van: minWeek, tot: maxWeek };
    const reeel = Array.from(selWeeks).filter((w) => beschikbareWeken.includes(w));
    if (reeel.length === 0) return { van: minWeek, tot: minWeek };
    return { van: Math.min(...reeel), tot: Math.max(...reeel) };
  }, [selWeeks, beschikbareWeken, minWeek, maxWeek]);

  const zetRange = (van: number, tot: number) => {
    const lo = Math.min(van, tot);
    const hi = Math.max(van, tot);
    const inRange = beschikbareWeken.filter((w) => w >= lo && w <= hi);
    if (inRange.length === 0) {
      setSelWeeks(new Set([-1]));
      return;
    }
    if (inRange.length === beschikbareWeken.length) {
      setSelWeeks(new Set());
      return;
    }
    setSelWeeks(new Set(inRange));
  };

  const presetVolgende = (n: number) => {
    const start = beschikbareWeken.find((w) => w >= huidigeWeek) ?? beschikbareWeken[0];
    if (start === undefined) return;
    const idx = beschikbareWeken.indexOf(start);
    const slice = beschikbareWeken.slice(idx, idx + n);
    if (slice.length === 0) return;
    zetRange(slice[0], slice[slice.length - 1]);
  };

  const toggleWeek = (n: number) =>
    setSelWeeks((prev) => {
      // start vanaf "alles geselecteerd" als prev leeg is; negeer sentinel-waarden (zoals -1 van "Geen")
      const base =
        prev.size === 0
          ? new Set(beschikbareWeken)
          : new Set(Array.from(prev).filter((w) => beschikbareWeken.includes(w)));
      if (base.has(n)) base.delete(n);
      else base.add(n);
      if (base.size === beschikbareWeken.length) return new Set();
      if (base.size === 0) return new Set([-1]); // niets geselecteerd
      return base;
    });

  const run = () => {
    setBusy(true);
    try {
      // Filter sentinel-waarden (-1 = "Geen") en alleen week-nrs die echt bestaan
      const gekozenWeken =
        selWeeks.size === 0
          ? beschikbareWeken
          : Array.from(selWeeks)
              .filter((w) => beschikbareWeken.includes(w))
              .sort((a, b) => a - b);
      if (gekozenWeken.length === 0) {
        toast.error("Geen weken beschikbaar");
        return;
      }

      if (gekozenProjecten.length === 0) {
        toast.error("Selecteer minimaal één project");
        return;
      }
      if (exportMode === "opdrachtgever") {
        if (!opdrachtgeverId) {
          toast.error("Kies eerst een opdrachtgever");
          return;
        }
        if (gekozenProjecten.some((project) => project.opdrachtgever_id !== opdrachtgeverId)) {
          toast.error("Export geblokkeerd: de projectselectie hoort niet volledig bij deze opdrachtgever");
          return;
        }
      }
      const projIdSet = new Set(gekozenProjecten.map((p) => p.id));

      // weken-tabel → lookup id → week_nr
      const weekIdToNr = new Map<string, number>();
      weken.filter((week) => week.jaar === jaar).forEach((week) => weekIdToNr.set(week.id, week.week_nr));

      // activiteit_id → project_id (via activiteiten-tabel)
      const actIdToProj = new Map<string, string>();
      activiteiten.forEach((a) => {
        if (a.project_id) actIdToProj.set(a.id, a.project_id);
      });

      // monteurs per cel
      const monteursPerCel = new Map<string, string[]>();
      celMonteurs.forEach((cm) => {
        if (!cm.cel_id || !cm.monteur_id) return;
        const arr = monteursPerCel.get(cm.cel_id) ?? [];
        arr.push(cm.monteur_id);
        monteursPerCel.set(cm.cel_id, arr);
      });

      const weekNrSet = new Set(gekozenWeken);
      const ganttCellen = cellen
        .map((c) => {
          const wnr = c.week_id ? weekIdToNr.get(c.week_id) : undefined;
          const projectId = c.activiteit_id ? actIdToProj.get(c.activiteit_id) : undefined;
          if (wnr === undefined || projectId === undefined || !c.activiteit_id) return null;
          if (!weekNrSet.has(wnr) || !projIdSet.has(projectId)) return null;
          return {
            project_id: projectId,
            activiteit_id: c.activiteit_id,
            week_nr: wnr,
            dag_index: c.dag_index,
            kleur_code: c.kleur_code,
            monteur_ids: monteursPerCel.get(c.id) ?? [],
          };
        })
        .filter((x): x is NonNullable<typeof x> => !!x);

      let printWeken = gekozenWeken;
      if (verbergLegeWeken) {
        const gevuld = new Set(ganttCellen.map((c) => c.week_nr));
        printWeken = gekozenWeken.filter((w) => gevuld.has(w));
        if (printWeken.length === 0) {
          toast.error("Geen geplande weken voor deze selectie");
          return;
        }
      }
      // weken → {week_nr, jaar}; jaar nemen we uit de pagina-state.
      const ganttWeken = printWeken.map((wnr) => ({ week_nr: wnr, jaar }));

      const ganttProjecten = gekozenProjecten.map((p) => ({
        id: p.id,
        case_nummer: p.case_nummer,
        station_naam: p.station_naam,
        wv_naam: null,
        opdrachtgever_id: p.opdrachtgever_id,
        opdrachtgever_naam: p.opdrachtgever_id ? opdrachtgeverNaamById.get(p.opdrachtgever_id) ?? null : null,
      }));

      const ganttActiviteiten = activiteiten
        .filter((a) => !!a.project_id && projIdSet.has(a.project_id))
        .map((a) => ({
          id: a.id,
          project_id: a.project_id as string,
          naam: a.naam,
          positie: a.positie,
        }));

      const ganttMonteurs = monteurs.map((m) => ({ id: m.id, naam: m.naam }));

      exportGanttPDF({
        titel: exportMode === "opdrachtgever"
          ? `Projectplanning — ${opdrachtgeverNaamById.get(opdrachtgeverId) ?? "Opdrachtgever"}`
          : "Intern planningsoverzicht",
        weken: ganttWeken,
        projecten: ganttProjecten,
        activiteiten: ganttActiviteiten,
        monteurs: ganttMonteurs,
        cellen: ganttCellen,
        monteurWeergave,
        feestdagen,
        exportMode,
        opdrachtgeverId: exportMode === "opdrachtgever" ? opdrachtgeverId : undefined,
        opdrachtgeverNaam: exportMode === "opdrachtgever" ? opdrachtgeverNaamById.get(opdrachtgeverId) : undefined,
        printLayout,
      });
      setOpen(false);
    } catch (e) {
      console.error(e);
      toast.error(e instanceof Error ? e.message : "Print mislukt");
    } finally {
      setBusy(false);
    }
  };

  const gekozenWekenLijst = selWeeks.size === 0 ? beschikbareWeken : beschikbareWeken.filter((week) => selWeeks.has(week));
  const gekozenWeekCount = gekozenWekenLijst.length;
  const selectieLabel = gekozenWeekCount === 0
    ? "geen weken"
    : `${selWeeks.size === 0 ? "alle weken · " : ""}${gekozenWeekCount === 1 ? `week ${gekozenWekenLijst[0]}` : `week ${gekozenWekenLijst[0]}–${gekozenWekenLijst[gekozenWeekCount - 1]}`}${gekozenWeekCount > 1 && gekozenWekenLijst[gekozenWeekCount - 1] - gekozenWekenLijst[0] + 1 !== gekozenWeekCount ? ` (${gekozenWeekCount} wk)` : ""}`;
  const pageBlocks = Math.max(1, Math.ceil(gekozenWeekCount / ({ detail: 4, standaard: 6, compact: 8 }[printLayout])));
  const opdrachtgeverNaam = opdrachtgeverNaamById.get(opdrachtgeverId);
  const canExport = !busy && gekozenProjecten.length > 0 && gekozenWeekCount > 0 && (exportMode === "intern" || Boolean(opdrachtgeverId));

  const SectionTitle = ({ children }: { children: ReactNode }) => (
    <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">{children}</h3>
  );
  const Segment = <T extends string>({ value, options, onChange }: { value: T; options: Array<{ value: T; label: string; sub?: string }>; onChange: (value: T) => void }) => (
    <div className={`grid gap-1 rounded-md bg-muted p-1 ${options.length === 2 ? "grid-cols-2" : "grid-cols-1 sm:grid-cols-3"}`}>
      {options.map((option) => (
        <Button key={option.value} type="button" variant={value === option.value ? "default" : "ghost"} className="h-auto min-h-9 flex-col gap-0.5 whitespace-normal px-2 py-1.5" onClick={() => onChange(option.value)}>
          <span>{option.label}</span>{option.sub && <span className="text-[10px] font-normal opacity-75">{option.sub}</span>}
        </Button>
      ))}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <button type="button" disabled={busy} className="ov-btn ov-btn-outline">
          <Printer className="h-4 w-4" /> Gantt printen
        </button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[92vh] w-[calc(100vw-1rem)] max-w-[820px] flex-col gap-0 overflow-hidden p-0 sm:rounded-lg">
        <DialogHeader className="border-b px-5 py-4 pr-12 text-left">
          <DialogTitle>Gantt printen</DialogTitle>
          <DialogDescription>Stel een veilige, leesbare A3-uitdraai samen.</DialogDescription>
        </DialogHeader>
        <div className="overflow-y-auto px-5 py-4">
          <div className="grid gap-5 lg:grid-cols-2">
            <section>
              <SectionTitle>Exporttype</SectionTitle>
              <Segment<GanttExportMode> value={exportMode} onChange={handleModeChange} options={[
                { value: "opdrachtgever", label: "Opdrachtgever", sub: "Eén klant, veilig gefilterd" },
                { value: "intern", label: "Intern", sub: "Alle opdrachtgevers mogelijk" },
              ]} />
            </section>

            <section>
              <SectionTitle>{exportMode === "opdrachtgever" ? "Opdrachtgever" : "Interne selectie"}</SectionTitle>
              {exportMode === "opdrachtgever" ? (
                <>
                  <select value={opdrachtgeverId} onChange={(event) => handleOpdrachtgeverChange(event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground">
                    <option value="">Kies een opdrachtgever…</option>
                    {opdrachtgevers.map((opdrachtgever) => <option key={opdrachtgever.id} value={opdrachtgever.id}>{opdrachtgever.naam}</option>)}
                  </select>
                  {!opdrachtgeverId && <p className="mt-2 text-xs text-destructive">Kies een opdrachtgever om projecten te selecteren en de export te openen.</p>}
                </>
              ) : (
                <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                  Projecten worden in de uitdraai per opdrachtgever gegroepeerd.
                  {zonderOpdrachtgeverCount > 0 && ` ${zonderOpdrachtgeverCount} geselecteerd zonder opdrachtgever.`}
                </p>
              )}
            </section>

            <section className="lg:col-span-2">
              <div className="flex items-center justify-between"><SectionTitle>Periode</SectionTitle><Button type="button" variant="link" className="h-auto p-0 text-xs" onClick={() => setSelWeeks(new Set())}>Alle weken</Button></div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[4, 8, 12].map((count) => <Button key={count} type="button" variant="outline" size="sm" onClick={() => presetVolgende(count)}>Volgende {count} wk</Button>)}
                <Button type="button" variant="outline" size="sm" onClick={() => zetRange(huidigeWeek, maxWeek)}>Vanaf nu</Button>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <label className="text-xs text-muted-foreground">Van<select value={huidigeRange.van} onChange={(event) => zetRange(Number(event.target.value), huidigeRange.tot)} className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground">{beschikbareWeken.map((week) => <option key={week} value={week}>Week {week}</option>)}</select></label>
                <label className="text-xs text-muted-foreground">Tot en met<select value={huidigeRange.tot} onChange={(event) => zetRange(huidigeRange.van, Number(event.target.value))} className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground">{beschikbareWeken.map((week) => <option key={week} value={week}>Week {week}</option>)}</select></label>
              </div>
              <Button type="button" variant="link" className="mt-2 h-auto p-0 text-xs" onClick={() => setToonDetails((value) => !value)}>{toonDetails ? "Fijnafstemming verbergen" : "Fijnafstemming per week"}</Button>
              {toonDetails && <div className="mt-2 grid max-h-28 grid-cols-3 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-6">{beschikbareWeken.map((week) => <label key={week} className="flex cursor-pointer items-center gap-1.5 rounded px-1 py-1 text-xs hover:bg-muted"><Checkbox checked={selWeeks.size === 0 || selWeeks.has(week)} onCheckedChange={() => toggleWeek(week)} />W{week}</label>)}</div>}
            </section>

            <section>
              <div className="flex items-center justify-between"><SectionTitle>Projecten ({gekozenProjecten.length}/{selecteerbareProjecten.length})</SectionTitle><div className="flex gap-1"><Button type="button" variant="link" className="h-auto p-0 text-xs" onClick={() => setUitgeslotenProjecten(new Set())}>Alle</Button><Button type="button" variant="link" className="h-auto p-0 text-xs" onClick={() => setUitgeslotenProjecten(new Set(selecteerbareProjecten.map((project) => project.id)))}>Geen</Button></div></div>
              <div className="h-48 overflow-y-auto rounded-md border p-2">
                {selecteerbareProjecten.length === 0 ? <p className="p-3 text-center text-xs text-muted-foreground">{exportMode === "opdrachtgever" && !opdrachtgeverId ? "Kies eerst een opdrachtgever." : "Geen projecten beschikbaar."}</p> : selecteerbareProjecten.map((project) => (
                  <label key={project.id} className="flex cursor-pointer items-start gap-2 rounded px-2 py-1.5 hover:bg-muted">
                    <Checkbox checked={!uitgeslotenProjecten.has(project.id)} onCheckedChange={() => setUitgeslotenProjecten((previous) => { const next = new Set(previous); if (next.has(project.id)) next.delete(project.id); else next.add(project.id); return next; })} />
                    <span className="min-w-0 flex-1 text-xs"><span className="block truncate font-medium text-foreground">{[project.case_nummer, project.station_naam].filter(Boolean).join(" · ") || "Naamloos project"}</span>{exportMode === "intern" && <span className="block truncate text-[10px] text-muted-foreground">{project.opdrachtgever_id ? opdrachtgeverNaamById.get(project.opdrachtgever_id) ?? "Onbekende opdrachtgever" : "Geen opdrachtgever"}</span>}</span>
                  </label>
                ))}
              </div>
            </section>

            <section>
              <SectionTitle>Weergave / printindeling</SectionTitle>
              <p className="mb-1.5 text-xs text-muted-foreground">Weken per A3-pagina</p>
              <Segment<GanttPrintLayout> value={printLayout} onChange={setPrintLayout} options={[
                { value: "detail", label: "Detail", sub: "4 weken" }, { value: "standaard", label: "Standaard", sub: "6 weken" }, { value: "compact", label: "Compact", sub: "8 weken" },
              ]} />
              <p className="mb-1.5 mt-4 text-xs text-muted-foreground">Monteurs</p>
              <Segment<GanttMonteurWeergave> value={monteurWeergave} onChange={setMonteurWeergave} options={[
                { value: "geen", label: "Geen" }, { value: "initialen", label: "Initialen" }, { value: "namen", label: "Initialen + namenlijst" },
              ]} />
              <label className="mt-4 flex cursor-pointer items-center gap-2 text-xs"><Checkbox checked={verbergLegeWeken} onCheckedChange={(checked) => setVerbergLegeWeken(checked === true)} />Lege weken niet weergeven</label>
            </section>
          </div>
        </div>
        <div className="border-t bg-muted/30 px-5 py-4">
          <div className="mb-3 text-xs text-muted-foreground">
            <strong className="text-foreground">{exportMode === "opdrachtgever" ? opdrachtgeverNaam ?? "Nog geen opdrachtgever" : "Intern planningsoverzicht"}</strong>
            {` · ${gekozenProjecten.length} projecten · ${selectieLabel} · A3 liggend · ${pageBlocks} weekblok${pageBlocks === 1 ? "" : "ken"}`}
          </div>
          <div className="flex justify-end"><Button type="button" onClick={run} disabled={!canExport}><Printer className="h-4 w-4" /> Open print-preview</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

