import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, ArrowRight, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Eye, EyeOff, GripVertical, PanelLeftClose, PanelLeftOpen, Printer, RotateCcw, SlidersHorizontal } from "lucide-react";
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
  initialen,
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

// ============== Constants ==============
const SIDEBAR_W = 260;
const SIDEBAR_W_COLLAPSED = 48;
const ROW_H_MONTEUR = 52;
const ROW_H_PROJECT = 60;
const ROW_H_ACTIVITEIT = 36;
const ROW_H_GROUP = 44;
const GROUP_CONTROLS_H = 30;
const HEADER_H = 56;
const DAYS_PER_WEEK = 5;
const PILL_H_MONTEUR = 26;
const PILL_H_PROJECT = 22;

// Border tokens — applied to EVERY cell so the raster is always visible
const BORDER_CELL_RIGHT = "1px solid rgb(var(--fg-rgb) / 0.06)";
const BORDER_CELL_BOTTOM = "1px solid rgb(var(--fg-rgb) / 0.04)";
const BORDER_GROUP_RIGHT = "1px solid rgb(var(--fg-rgb) / 0.12)";
const BG_CURRENT_GROUP = "rgba(16,185,129,0.02)";
const BG_TODAY = "rgba(16,185,129,0.04)";

// Scale config
type Scale = "maand" | "kwartaal" | "jaar";

const SCALE_OPTIONS: { value: Scale; label: string }[] = [
  { value: "maand", label: "Maand" },
  { value: "kwartaal", label: "Kwartaal" },
  { value: "jaar", label: "Jaar" },
];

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
      return { bg: "var(--status-gepland-bg)", text: "var(--status-gepland-fg)", label: "Gepland" };
    case "in_uitvoering":
      return { bg: "var(--status-uitvoering-bg)", text: "var(--status-uitvoering-fg)", label: "In uitvoering" };
    case "on_hold":
      return { bg: "rgb(var(--fg-rgb) / 0.12)", text: "rgb(var(--fg-rgb) / 0.65)", label: "On hold" };
    case "afgerond":
      return { bg: "rgb(var(--fg-rgb) / 0.15)", text: "rgb(var(--fg-rgb) / 0.6)", label: "Afgerond" };
    case "concept":
    default:
      return { bg: "rgb(var(--fg-rgb) / 0.15)", text: "rgb(var(--fg-rgb) / 0.7)", label: "Concept" };
  }
}

function msBadgeStyle(ms: string | null): React.CSSProperties | null {
  if (!ms) return null;
  if (ms === "AVP") return { background: "var(--ms-avp-bg)", color: "var(--ms-avp-fg)" };
  if (ms === "VP") return { background: "var(--ms-vp-bg)", color: "var(--ms-vp-fg)" };
  if (ms === "VOP") return { background: "rgb(var(--fg-rgb) / 0.15)", color: "rgb(var(--fg-rgb) / 0.7)" };
  return { background: "rgb(var(--fg-rgb) / 0.15)", color: "rgb(var(--fg-rgb) / 0.7)" };
}

function colorHexFor(code: string): string {
  const map: Record<string, string> = {
    c1: "#00642f", c2: "#fdcb35", c3: "#1a4a2e", c4: "#0f766e",
    c5: "#1d4ed8", c6: "#dc2626", c7: "#9333ea", c8: "#ea580c",
    c9: "#0891b2", c10: "#65a30d", c11: "#be185d", c12: "#78716c",
  };
  return map[code] ?? "#888888";
}

function hexToRgba(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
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

  const [projecten, setProjecten] = useState<Project[]>([]);
  const [weken, setWeken] = useState<Week[]>([]);
  const [activiteiten, setActiviteiten] = useState<Activiteit[]>([]);
  const [cellen, setCellen] = useState<Cel[]>([]);
  const [monteurs, setMonteurs] = useState<Monteur[]>([]);
  const [celMonteurs, setCelMonteurs] = useState<CelMonteur[]>([]);
  const [feestdagen, setFeestdagen] = useState<{ datum: string; naam: string }[]>([]);
  const [afwezigheid, setAfwezigheid] = useState<{ monteur_id: string; datum_van: string; datum_tot: string; type: string; omschrijving: string | null }[]>([]);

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
  const [opdrachtgevers, setOpdrachtgevers] = useState<Opdrachtgever[]>([]);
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
    const padding = 48;
    return Math.max(400, viewportW - appSidebar - sidebarPx - padding);
  }, [viewportW, sidebarCollapsed]);

  // For "maand": each week = 5 days × cellW. Min 4, max 26 weeks.
  const weeksToShow = useMemo(() => {
    if (scale !== "maand") return 5;
    const weekPx = DAYS_PER_WEEK * CELL_W_BY_SCALE.maand;
    return Math.max(4, Math.min(26, Math.floor(availableGridWidth / weekPx)));
  }, [scale, availableGridWidth]);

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
    if (scale !== "jaar") return CELL_W_BY_SCALE[scale];
    // Approximate available width = viewport minus sidebar minus app chrome.
    const available = Math.max(0, viewportW - SIDEBAR_W - 280);
    const ideal = available / 12;
    return Math.round(Math.min(110, Math.max(70, ideal)));
  }, [scale, viewportW]);
  const totalGridWidth = slots.length * cellW;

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

  // ====== Fetch all data once (gedeelde fetch voor initial + focus) ======
  const fetchAllData = useCallback(async (targetJaar: number, signal?: AbortSignal) => {
    const [pRes, wRes, aRes, cRes, mRes, cmRes, fRes, afwRes, oRes] = await Promise.all([
      supabase
        .from("projecten")
        .select("id, case_nummer, station_naam, status, jaar, created_at, gsu_datum, geu_datum, bouwkundig_benodigd, bouwkundig_dagen, asbest_benodigd, asbest_dagen, planning_sort_order, planning_sort_bucket, opdrachtgever_id")
        .order("created_at", { ascending: true }),
      supabase.from("project_weken").select("id, project_id, week_nr, jaar, positie"),
      supabase.from("project_activiteiten").select("id, project_id, naam, capaciteit_type, positie"),
      // Alleen cellen die echt gevuld zijn (kleur_code != null) — lege cellen worden nooit gerenderd op Overzicht.
      supabase
        .from("planning_cellen")
        .select("id, activiteit_id, week_id, dag_index, kleur_code")
        .not("kleur_code", "is", null),
      supabase
        .from("monteurs")
        .select("id, naam, type, aanwijzing_ms, aanwijzing_ls, werkdagen")
        .eq("actief", true)
        .order("type", { ascending: false })
        .order("naam", { ascending: true }),
      supabase.from("cel_monteurs").select("cel_id, monteur_id"),
      supabase
        .from("feestdagen")
        .select("datum, naam")
        .in("jaar", [targetJaar - 1, targetJaar, targetJaar + 1]),
      supabase
        .from("monteur_afwezigheid")
        .select("monteur_id, datum_van, datum_tot, type, omschrijving"),
      supabase.from("opdrachtgevers").select("id, naam").order("naam", { ascending: true }),
    ]);
    if (signal?.aborted) return;
    setProjecten((pRes.data ?? []) as Project[]);
    setWeken((wRes.data ?? []) as Week[]);
    setActiviteiten((aRes.data ?? []) as Activiteit[]);
    setCellen((cRes.data ?? []) as Cel[]);
    setMonteurs((mRes.data ?? []) as Monteur[]);
    setCelMonteurs((cmRes.data ?? []) as CelMonteur[]);
    setFeestdagen((fRes.data ?? []) as { datum: string; naam: string }[]);
    setAfwezigheid((afwRes.data ?? []) as { monteur_id: string; datum_van: string; datum_tot: string; type: string; omschrijving: string | null }[]);
    setOpdrachtgevers((oRes.data ?? []) as Opdrachtgever[]);
  }, []);

  // Initial load + her-fetch wanneer jaar wijzigt
  useEffect(() => {
    const controller = new AbortController();
    void fetchAllData(jaar, controller.signal);
    return () => controller.abort();
  }, [jaar, fetchAllData]);

  // Re-fetch wanneer het venster/tab focus krijgt (zo zien we wijzigingen vanuit Plannen direct)
  useEffect(() => {
    const onFocus = () => { void fetchAllData(jaar); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [jaar, fetchAllData]);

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
  const teamCapPct = useMemo(() => {
    if (monteurs.length === 0) return 0;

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
    if (totalPossible === 0) return 0;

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

    return Math.round((planned.size / totalPossible) * 100);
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
    const localCellW = CELL_W_BY_SCALE.maand;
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
      const days = Math.round(dx / localCellW);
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

  // ============== Render helpers ==============
  const renderHeader = () => {
    // Two header rows: group labels (week / month / year) and slot labels (day/week/month)
    // Determine grouping
    const groups: { key: string; label: string; startSlot: number; endSlot: number; isCurrent: boolean }[] = [];
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      const last = groups[groups.length - 1];
      if (last && last.key === s.groupKey) last.endSlot = i;
      else groups.push({ key: s.groupKey, label: s.groupLabel, startSlot: i, endSlot: i, isCurrent: s.isCurrentGroup });
    }

    return (
      <div style={{ width: totalGridWidth + cellW }}>
        {/* Group row */}
        <div className="flex" style={{ height: 28 }}>
          {groups.map((g) => {
            const w = (g.endSlot - g.startSlot + 1) * cellW;
            return (
              <div
                key={g.key}
                className="flex items-center justify-center gap-1.5"
                style={{
                  width: w,
                  borderRight: BORDER_GROUP_RIGHT,
                  borderBottom: BORDER_CELL_BOTTOM,
                  background: g.isCurrent ? "rgba(16,185,129,0.06)" : "transparent",
                }}
              >
                <span className="text-[11px] font-semibold text-foreground truncate px-1">
                  {g.label}
                </span>
                {g.isCurrent && (
                  <span
                    style={{
                      background: "rgba(16,185,129,0.2)",
                      color: "#10b981",
                      fontSize: 8,
                      fontWeight: 700,
                      padding: "1px 5px",
                      borderRadius: 999,
                      letterSpacing: 0.5,
                    }}
                  >
                    NU
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {/* Slot label row */}
        <div className="flex" style={{ height: 28 }}>
          {slots.map((s) => {
            const isCurrent = s.isCurrentGroup;
            const isLastGroup = s.isLastInGroup;
            const isFeest = s.isFeestdag;
            const bg = isFeest
              ? "rgba(167,139,250,0.18)"
              : s.isToday
                ? BG_TODAY
                : isCurrent
                  ? BG_CURRENT_GROUP
                  : undefined;
            const labelColor = isFeest ? "#c4b5fd" : undefined;
            return (
              <div
                key={s.index}
                title={isFeest ? s.feestdagNaam : undefined}
                className="flex flex-col items-center justify-center"
                style={{
                  width: cellW,
                  borderRight: isLastGroup ? BORDER_GROUP_RIGHT : BORDER_CELL_RIGHT,
                  borderBottom: BORDER_CELL_BOTTOM,
                  borderTop: isFeest ? "2px solid rgba(167,139,250,0.6)" : undefined,
                  background: bg,
                }}
              >
                <span
                  className="text-[9px] font-bold uppercase tracking-wider"
                  style={{ color: labelColor ?? "hsl(var(--muted-foreground))" }}
                >
                  {s.primaryLabel}
                </span>
                {s.secondaryLabel && (
                  <span
                    className="text-[9px] tabular-nums"
                    style={{ color: labelColor ?? "hsl(var(--muted-foreground) / 0.7)" }}
                  >
                    {s.secondaryLabel}
                  </span>
                )}
                {s.isToday && (
                  <div
                    style={{
                      width: 4, height: 4, borderRadius: "50%",
                      background: "#10b981", marginTop: 2,
                    }}
                  />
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

  return (
    <div className="font-sans">
      <style>{`
        .overzicht-scroll::-webkit-scrollbar { height: 4px; width: 4px; }
        .overzicht-scroll::-webkit-scrollbar-track { background: transparent; }
        .overzicht-scroll::-webkit-scrollbar-thumb {
          background: rgb(var(--fg-rgb) / 0.1);
          border-radius: 10px;
        }
        .overzicht-scroll::-webkit-scrollbar-thumb:hover {
          background: rgba(16,185,129,0.3);
        }
      `}</style>
      {/* Page header */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-display text-xl md:text-3xl font-bold tracking-tight text-foreground">
          Overzicht
        </h1>
        <div className="flex items-center gap-2 md:gap-3">
          {/* Mobile-only filter button */}
          <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}>
            <SheetTrigger asChild>
              <button
                type="button"
                className="md:hidden relative flex items-center gap-1.5 rounded-md border px-2.5 h-8 text-xs font-semibold"
                style={{
                  borderColor: activeFilterCount > 0 ? "rgba(16,185,129,0.4)" : "rgb(var(--fg-rgb) / 0.12)",
                  background: activeFilterCount > 0 ? "rgba(16,185,129,0.12)" : "rgb(var(--fg-rgb) / 0.04)",
                  color: activeFilterCount > 0 ? "#10b981" : "rgb(var(--fg-rgb) / 0.85)",
                }}
                aria-label="Filters openen"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Filter
                {activeFilterCount > 0 && (
                  <span
                    className="ml-0.5 inline-flex items-center justify-center rounded-full text-[10px] font-bold tabular-nums"
                    style={{
                      minWidth: 16, height: 16, padding: "0 4px",
                      background: "#10b981", color: "var(--surface-solid)",
                    }}
                  >
                    {activeFilterCount}
                  </span>
                )}
              </button>
            </SheetTrigger>
            <SheetContent
              side="bottom"
              className="border-t"
              style={{
                backgroundColor: "rgb(var(--surface-rgb) / 0.98)",
                borderColor: "rgb(var(--fg-rgb) / 0.1)",
                color: "rgb(var(--fg-rgb) / 0.9)",
                maxHeight: "80vh",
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

          <div
            className="flex items-center gap-2"
            style={{
              background: "rgba(16,185,129,0.15)",
              border: "1px solid rgba(16,185,129,0.3)",
              color: "#10b981",
              fontSize: 11,
              fontWeight: 700,
              padding: "5px 10px",
              borderRadius: 999,
              whiteSpace: "nowrap",
            }}
          >
            <span
              style={{
                width: 8, height: 8, borderRadius: 999,
                background: "#10b981",
                boxShadow: "0 0 6px rgba(16,185,129,0.6)",
              }}
            />
            {teamCapPct}% CAP.
          </div>
        </div>
      </div>

      {/* Verlof-conflict waarschuwing */}
      {verlofConflicten.length > 0 && (
        <div
          className="mb-3 rounded-lg border"
          style={{
            borderColor: "rgba(245,158,11,0.45)",
            background: "rgba(245,158,11,0.08)",
          }}
        >
          <button
            type="button"
            onClick={() => setVerlofWaarschuwingOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" style={{ color: "#f59e0b" }} />
              <span className="text-xs md:text-sm font-semibold text-foreground">
                {verlofConflicten.reduce((n, c) => n + c.items.length, 0)} planning-conflict
                {verlofConflicten.reduce((n, c) => n + c.items.length, 0) === 1 ? "" : "en"} met verlof
                <span className="ml-1 font-normal text-muted-foreground">
                  ({verlofConflicten.length} project{verlofConflicten.length === 1 ? "" : "en"})
                </span>
              </span>
            </div>
            <ChevronDown
              className="h-4 w-4 text-muted-foreground transition-transform"
              style={{ transform: verlofWaarschuwingOpen ? "rotate(180deg)" : "rotate(0)" }}
            />
          </button>
          {verlofWaarschuwingOpen && (
            <div className="px-3 pb-3 pt-1 space-y-2">
              {verlofConflicten.map((c) => (
                <div
                  key={c.projectId}
                  className="rounded-md border bg-background/40 px-2.5 py-2"
                  style={{ borderColor: "rgba(245,158,11,0.25)" }}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => navigate(`/plannen?project=${c.projectId}`)}
                      className="text-xs md:text-sm font-semibold text-foreground hover:underline"
                      title="Open in Plannen"
                    >
                      {c.projectLabel}
                    </button>
                    <span className="text-[11px] text-muted-foreground">
                      eerste conflict:{" "}
                      <span className="font-semibold text-foreground">
                        {c.eersteDatum.toLocaleDateString("nl-NL", {
                          weekday: "short",
                          day: "2-digit",
                          month: "short",
                        })}
                      </span>
                    </span>
                  </div>
                  <ul className="mt-1.5 space-y-0.5">
                    {c.items.map((it, i) => (
                      <li
                        key={i}
                        className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] md:text-xs text-foreground/85"
                      >
                        <span
                          className="inline-block h-1.5 w-1.5 rounded-full"
                          style={{ background: "#f59e0b" }}
                        />
                        <span className="font-medium">{it.monteurNaam}</span>
                        <span className="text-muted-foreground">op</span>
                        <span className="font-semibold tabular-nums">
                          {it.datum.toLocaleDateString("nl-NL", {
                            weekday: "short",
                            day: "2-digit",
                            month: "short",
                          })}
                        </span>
                        <span className="text-muted-foreground">— activiteit</span>
                        <span className="font-medium">{it.activiteitNaam}</span>
                        <span
                          className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
                          style={{
                            background: "rgba(245,158,11,0.18)",
                            color: "#b45309",
                          }}
                        >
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
        <div
          className="mb-3 rounded-lg border"
          style={{
            borderColor: "rgba(245,158,11,0.45)",
            background: "rgba(245,158,11,0.08)",
          }}
        >
          <button
            type="button"
            onClick={() => setRangeWaarschuwingOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" style={{ color: "#f59e0b" }} />
              <span className="text-xs md:text-sm font-semibold text-foreground">
                {planningRangeWarnings.length} project
                {planningRangeWarnings.length === 1 ? "" : "en"} met planning buiten veilig venster
                <span className="ml-1 font-normal text-muted-foreground">
                  (te brede project_weken-range)
                </span>
              </span>
            </div>
            <ChevronDown
              className="h-4 w-4 text-muted-foreground transition-transform"
              style={{ transform: rangeWaarschuwingOpen ? "rotate(180deg)" : "rotate(0)" }}
            />
          </button>
          {rangeWaarschuwingOpen && (
            <div className="px-3 pb-3 pt-1 space-y-2">
              {planningRangeWarnings.map((c) => (
                <div
                  key={c.projectId}
                  className="rounded-md border bg-background/40 px-2.5 py-2"
                  style={{ borderColor: "rgba(245,158,11,0.25)" }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => navigate(`/plannen?project=${c.projectId}`)}
                      className="text-xs md:text-sm font-semibold text-foreground hover:underline"
                      title="Open in Plannen"
                    >
                      {c.projectLabel}
                    </button>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-muted-foreground tabular-nums">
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
                  <ul className="mt-1 list-disc pl-5 text-[11px] text-amber-800/85 dark:text-amber-200/85">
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


      {/* Navigator + scale selector */}
      <div
        className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
        style={{
          borderColor: "rgb(var(--fg-rgb) / 0.08)",
          background: "rgb(var(--surface-rgb) / 0.6)",
        }}
      >
        <div className="flex items-center gap-1 md:gap-2">
          <button
            type="button"
            onClick={shiftLeft}
            className="hidden md:flex h-7 w-7 items-center justify-center rounded hover:bg-fg/[0.06] text-muted-foreground hover:text-foreground"
            title="Vorige periode"
          >
            <ChevronsLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => shiftWeek(-1)}
            className="flex h-7 w-7 items-center justify-center rounded hover:bg-fg/[0.06] text-muted-foreground hover:text-foreground"
            title="Eén week terug"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="text-xs md:text-sm font-semibold text-foreground tabular-nums min-w-[110px] md:min-w-[140px] text-center">
            {navigatorLabel}
          </span>

          <button
            type="button"
            onClick={() => shiftWeek(1)}
            className="flex h-7 w-7 items-center justify-center rounded hover:bg-fg/[0.06] text-muted-foreground hover:text-foreground"
            title="Eén week vooruit"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={shiftRight}
            className="hidden md:flex h-7 w-7 items-center justify-center rounded hover:bg-fg/[0.06] text-muted-foreground hover:text-foreground"
            title="Volgende periode"
          >
            <ChevronsRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              const iso = getCurrentISOWeek();
              setJaar(iso.year);
              setStartWeek(iso.week);
            }}
            className="flex h-7 items-center justify-center rounded px-2 md:px-3 text-xs font-semibold transition-colors"
            style={{
              background: "rgba(16,185,129,0.12)",
              color: "#10b981",
              border: "1px solid rgba(16,185,129,0.2)",
              marginLeft: 4,
            }}
            title="Ga naar huidige week"
          >
            Vandaag
          </button>
        </div>
        <button
          type="button"
          onClick={() => setSidebarCollapsed((v) => !v)}
          className="hidden md:flex h-7 items-center gap-1.5 rounded-md border border-fg/10 bg-fg/[0.03] px-2.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-fg/[0.06] hover:text-foreground"
          title={sidebarCollapsed ? "Projectkolom uitklappen" : "Projectkolom inklappen voor meer weken"}
          aria-label={sidebarCollapsed ? "Projectkolom uitklappen" : "Projectkolom inklappen"}
        >
          {sidebarCollapsed ? (
            <>
              <PanelLeftOpen className="h-3.5 w-3.5" />
              <span>Projecten tonen</span>
            </>
          ) : (
            <>
              <PanelLeftClose className="h-3.5 w-3.5" />
              <span>Meer weken</span>
            </>
          )}
        </button>
      </div>

      {/* Main grid container — sticky header + scrollable body */}
      <div style={{ position: "relative" }}>
        {/* Floating week scroll buttons */}
        <button
          type="button"
          onClick={() => shiftWeek(-1)}
          title="Eén week terug"
          aria-label="Eén week terug"
          className="group hidden md:flex absolute top-1/2 -translate-y-1/2 z-40 items-center justify-center rounded-full border shadow-lg transition-all hover:scale-110"
          style={{
            left: -16,
            width: 36,
            height: 36,
            borderColor: "rgb(var(--fg-rgb) / 0.12)",
            background: "rgb(var(--surface-rgb) / 0.92)",
            backdropFilter: "blur(8px)",
            WebkitBackdropFilter: "blur(8px)",
            color: "rgb(var(--fg-rgb) / 0.85)",
          }}
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <button
          type="button"
          onClick={() => shiftWeek(1)}
          title="Eén week vooruit"
          aria-label="Eén week vooruit"
          className="group hidden md:flex absolute top-1/2 -translate-y-1/2 z-40 items-center justify-center rounded-full border shadow-lg transition-all hover:scale-110"
          style={{
            right: -16,
            width: 36,
            height: 36,
            borderColor: "rgb(var(--fg-rgb) / 0.12)",
            background: "rgb(var(--surface-rgb) / 0.92)",
            backdropFilter: "blur(8px)",
            WebkitBackdropFilter: "blur(8px)",
            color: "rgb(var(--fg-rgb) / 0.85)",
          }}
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      <div
        id="overzicht-grid-root"
        className="rounded-lg border"
        style={{
          borderColor: "rgb(var(--fg-rgb) / 0.08)",
          background: "rgb(var(--surface-rgb) / 0.4)",
          height: "calc(100vh - 200px)",
          minHeight: 400,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {/* ====== Sticky top header bar ====== */}
        <div
          style={{
            flexShrink: 0,
            display: "flex",
            zIndex: 30,
            borderBottom: "1px solid rgb(var(--fg-rgb) / 0.06)",
            backgroundColor: "rgb(var(--surface-rgb) / 0.95)",
            backdropFilter: "blur(12px)",
            WebkitBackdropFilter: "blur(12px)",
          }}
        >
          {/* Sidebar-aligned spacer */}
          <div
            style={{
              width: sidebarW,
              flexShrink: 0,
              height: HEADER_H,
              borderRight: "1px solid rgb(var(--fg-rgb) / 0.08)",
              transition: "width 0.2s ease",
            }}
          />
          {/* Horizontally-scrollable header (week/day labels) */}
          <div
            ref={headerScrollRef}
            className="overzicht-scroll no-scrollbar"
            style={{ flex: 1, overflowX: "auto", overflowY: "hidden" }}
            onScroll={(e) => syncScroll("header", e.currentTarget.scrollLeft)}
          >
            {renderHeader()}
          </div>
          {/* Right "Beschikbaar" header column removed — vrije dagen badge is now shown under monteur naam in the left sidebar. */}
        </div>

        {/* ====== Scrollable body (vertical) ====== */}
        <div
          style={{
            flex: 1,
            overflowY: "auto",
            overflowX: "auto",
            minHeight: 0,
          }}
          className="overzicht-scroll"
        >
        <div style={{ display: "flex" }}>
          {/* ====== Fixed left sidebar ====== */}
          <div
            style={{
              width: sidebarW,
              flexShrink: 0,
              transition: "width 0.2s ease",
            }}
          >
            {/* Medewerkers section toggle */}
            <button
              type="button"
              onClick={() => setMedewerkersOpen((o) => !o)}
              className="flex w-full items-center gap-2 px-3 hover:bg-fg/[0.04]"
              style={{
                height: 32,
                borderRight: "1px solid rgb(var(--fg-rgb) / 0.08)",
                borderBottom: "1px solid rgb(var(--fg-rgb) / 0.06)",
                background: "rgb(var(--fg-rgb) / 0.02)",
              }}
            >
              <ChevronRight
                className="h-3 w-3 text-muted-foreground"
                style={{
                  transform: medewerkersOpen ? "rotate(90deg)" : "rotate(0deg)",
                  transition: "transform 0.2s ease",
                }}
              />
              <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                Medewerkers
              </span>
              <span className="ml-auto text-[10px] font-semibold text-muted-foreground tabular-nums">
                {totalMonteurs}
              </span>
            </button>

            <div
              style={{
                maxHeight: medewerkersOpen ? 2000 : 0,
                opacity: medewerkersOpen ? 1 : 0,
                overflow: "hidden",
                transition: "max-height 0.2s ease, opacity 0.15s ease",
              }}
            >
              {/* Schakelmonteurs label */}
              {schakelMonteurs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSchakelOpen((o) => !o)}
                  className="flex w-full items-center gap-2 hover:bg-fg/[0.04]"
                  style={{
                    height: 28,
                    paddingLeft: 16,
                    borderRight: "1px solid rgb(var(--fg-rgb) / 0.08)",
                    borderBottom: "1px solid rgb(var(--fg-rgb) / 0.04)",
                    background: "rgb(var(--fg-rgb) / 0.02)",
                  }}
                >
                  <ChevronRight
                    className="h-3 w-3 text-muted-foreground"
                    style={{
                      transform: schakelOpen ? "rotate(90deg)" : "rotate(0deg)",
                      transition: "transform 0.2s ease",
                    }}
                  />
                  <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                    Schakelmonteurs
                  </span>
                  <span className="ml-auto pr-3 text-[10px] font-semibold text-muted-foreground tabular-nums">
                    {schakelMonteurs.length}
                  </span>
                </button>
              )}
              <div
                style={{
                  maxHeight: schakelOpen ? 2000 : 0,
                  opacity: schakelOpen ? 1 : 0,
                  overflow: "hidden",
                  transition: "max-height 0.2s ease, opacity 0.15s ease",
                }}
              >
                {schakelMonteurs.map((m) => (
                  <MonteurSidebarRow
                    key={m.id}
                    monteur={m}
                    collapsed={sidebarCollapsed}
                    vrijeDagen={monteurVrijeDagen.get(m.id) ?? visibleWeeks.size * 5}
                  />
                ))}
              </div>

              {/* Montagemonteurs label */}
              {montageMonteurs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setMontageOpen((o) => !o)}
                  className="flex w-full items-center gap-2 hover:bg-fg/[0.04]"
                  style={{
                    height: 28,
                    paddingLeft: 16,
                    borderRight: "1px solid rgb(var(--fg-rgb) / 0.08)",
                    borderBottom: "1px solid rgb(var(--fg-rgb) / 0.04)",
                    background: "rgb(var(--fg-rgb) / 0.02)",
                  }}
                >
                  <ChevronRight
                    className="h-3 w-3 text-muted-foreground"
                    style={{
                      transform: montageOpen ? "rotate(90deg)" : "rotate(0deg)",
                      transition: "transform 0.2s ease",
                    }}
                  />
                  <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                    Montagemonteurs
                  </span>
                  <span className="ml-auto pr-3 text-[10px] font-semibold text-muted-foreground tabular-nums">
                    {montageMonteurs.length}
                  </span>
                </button>
              )}
              <div
                style={{
                  maxHeight: montageOpen ? 2000 : 0,
                  opacity: montageOpen ? 1 : 0,
                  overflow: "hidden",
                  transition: "max-height 0.2s ease, opacity 0.15s ease",
                }}
              >
                {montageMonteurs.map((m) => (
                  <MonteurSidebarRow
                    key={m.id}
                    monteur={m}
                    collapsed={sidebarCollapsed}
                    vrijeDagen={monteurVrijeDagen.get(m.id) ?? visibleWeeks.size * 5}
                  />
                ))}
              </div>

              {monteurs.length === 0 && (
                <div
                  style={{
                    padding: "16px 12px",
                    borderRight: "1px solid rgb(var(--fg-rgb) / 0.08)",
                    borderBottom: "1px solid rgb(var(--fg-rgb) / 0.04)",
                  }}
                  className="text-xs italic text-muted-foreground"
                >
                  Voeg monteurs toe op de Capaciteit pagina
                </div>
              )}
            </div>

            {/* Visual separator between medewerkers en projecten */}
            <div
              style={{
                height: 8,
                background: "transparent",
                borderRight: "1px solid rgb(var(--fg-rgb) / 0.08)",
                borderTop: "2px solid rgb(var(--fg-rgb) / 0.06)",
                marginTop: 4,
              }}
            />

            {/* Projecten section header */}
            {(() => {
              const allExpanded =
                visibleProjecten.length > 0 &&
                visibleProjecten.every((p) => expandedProjects.has(p.id));
              const toggleAllProjects = () => {
                if (allExpanded) {
                  setExpandedProjects(new Set());
                } else {
                  setExpandedProjects(new Set(visibleProjecten.map((p) => p.id)));
                }
              };
              return (
                <div
                  className="flex w-full items-center gap-2"
                  style={{
                    height: 32,
                    paddingLeft: 12,
                    paddingTop: 4,
                    borderRight: "1px solid rgb(var(--fg-rgb) / 0.08)",
                    borderBottom: "1px solid rgb(var(--fg-rgb) / 0.06)",
                    background: "rgb(var(--fg-rgb) / 0.03)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setProjectenOpen((o) => !o)}
                    className="flex flex-1 items-center gap-2 hover:bg-fg/[0.05]"
                    style={{ height: "100%", marginLeft: -12, paddingLeft: 12 }}
                  >
                    <ChevronRight
                      className="h-3 w-3 text-muted-foreground"
                      style={{
                        transform: projectenOpen ? "rotate(90deg)" : "rotate(0deg)",
                        transition: "transform 0.2s ease",
                      }}
                    />
                    {!sidebarCollapsed && (
                      <>
                        <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                          Projecten
                        </span>
                        <span className="ml-auto text-[10px] font-semibold text-muted-foreground tabular-nums">
                          {visibleProjecten.length}
                        </span>
                      </>
                    )}
                  </button>
                  {!sidebarCollapsed && visibleProjecten.length > 0 && (
                    <button
                      type="button"
                      onClick={toggleAllProjects}
                      className="text-[10px] font-semibold transition-colors hover:text-foreground"
                      style={{
                        color: "rgb(var(--fg-rgb) / 0.4)",
                        padding: "2px 8px",
                        borderRadius: 4,
                        border: "1px solid rgb(var(--fg-rgb) / 0.1)",
                        background: "rgb(var(--fg-rgb) / 0.03)",
                        marginRight: 12,
                      }}
                      title={allExpanded ? "Alles inklappen" : "Alles uitklappen"}
                    >
                      {allExpanded ? "Inklappen" : "Uitklappen"}
                    </button>
                  )}
                  {!sidebarCollapsed && (
                    <button
                      type="button"
                      onClick={resetAllManualSort}
                      className="flex items-center gap-1 text-[10px] font-semibold transition-colors hover:text-foreground"
                      style={{
                        color: "rgb(var(--fg-rgb) / 0.4)",
                        padding: "2px 6px",
                        borderRadius: 4,
                        border: "1px solid rgb(var(--fg-rgb) / 0.1)",
                        background: "rgb(var(--fg-rgb) / 0.03)",
                        marginRight: 12,
                      }}
                      title="Handmatige volgorde wissen (per bucket)"
                    >
                      <RotateCcw className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })()}

            {!sidebarCollapsed && groupedProjecten.length > 0 && (
              <div
                className="flex items-center gap-1 px-2"
                style={{
                  height: GROUP_CONTROLS_H,
                  borderRight: "1px solid rgb(var(--fg-rgb) / 0.08)",
                  borderBottom: "1px solid rgb(var(--fg-rgb) / 0.06)",
                  background: "rgb(var(--fg-rgb) / 0.015)",
                }}
              >
                <button
                  type="button"
                  onClick={() => setCollapsedOpdrachtgeverGroups(new Set())}
                  className="flex-1 rounded px-1.5 py-1 text-[9px] font-semibold text-muted-foreground hover:bg-fg/[0.05] hover:text-foreground"
                >
                  Alles uitklappen
                </button>
                <button
                  type="button"
                  onClick={() => setCollapsedOpdrachtgeverGroups(new Set(groupedProjecten.map((group) => group.id)))}
                  className="flex-1 rounded px-1.5 py-1 text-[9px] font-semibold text-muted-foreground hover:bg-fg/[0.05] hover:text-foreground"
                >
                  Alles inklappen
                </button>
              </div>
            )}

            <div
              style={{
                maxHeight: projectenOpen ? 99999 : 0,
                opacity: projectenOpen ? 1 : 0,
                overflow: "hidden",
                transition: "max-height 0.25s ease, opacity 0.15s ease",
              }}
            >
              {visibleProjecten.length === 0 && (
                <div
                  style={{
                    padding: "16px 12px",
                    borderRight: "1px solid rgb(var(--fg-rgb) / 0.08)",
                  }}
                  className="text-xs italic text-muted-foreground"
                >
                  Maak een project aan op de Projecten pagina
                </div>
              )}

              {projectDisplayItems.map((item) => {
                if (item.type === "group") {
                  const group = item.group;
                  const collapsed = collapsedOpdrachtgeverGroups.has(group.id);
                  return (
                    <button
                      key={`group-${group.id}`}
                      type="button"
                      onClick={() => toggleOpdrachtgeverGroup(group.id)}
                      aria-expanded={!collapsed}
                      data-group-id={group.id}
                      data-group-side="labels"
                      aria-label={`${group.naam}: ${collapsed ? "uitklappen" : "inklappen"}`}
                      title={`${group.naam} — ${group.projects.length} ${group.projects.length === 1 ? "project" : "projecten"}`}
                      className="flex w-full items-center gap-2 pr-3 text-left hover:bg-fg/[0.05]"
                      style={{
                        height: ROW_H_GROUP,
                        paddingLeft: sidebarCollapsed ? 8 : 10,
                        borderRight: "1px solid rgb(var(--fg-rgb) / 0.08)",
                        borderBottom: "1px solid hsl(var(--primary) / 0.18)",
                        borderLeft: "3px solid hsl(var(--primary))",
                        background: "hsl(var(--primary) / 0.08)",
                      }}
                    >
                      <ChevronRight
                        className="h-3.5 w-3.5 shrink-0 text-primary"
                        style={{
                          transform: collapsed ? "rotate(0deg)" : "rotate(90deg)",
                          transition: "transform 0.2s ease",
                        }}
                      />
                      {!sidebarCollapsed && (
                        <span className="min-w-0 flex-1 truncate text-[10px] font-extrabold uppercase tracking-wider text-foreground">
                          {group.naam}
                        </span>
                      )}
                      <span className="ml-auto shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[9px] font-bold tabular-nums text-primary">
                        {sidebarCollapsed ? group.projects.length : `${group.projects.length} ${group.projects.length === 1 ? "project" : "projecten"}`}
                      </span>
                    </button>
                  );
                }

                const p = item.project;
                const expanded = expandedProjects.has(p.id);
                const sc = statusColor(p.status);
                const acts = activiteitenByProject.get(p.id) ?? [];
                return (
                  <div
                    key={p.id}
                    data-project-id={p.id}
                    data-project-side="labels"
                    onDragOver={(e) => handleProjectDragOver(e, p.id)}
                    onDrop={(e) => handleProjectDrop(e, p.id)}
                    onDragEnd={handleProjectDragEnd}
                    style={{
                      outline: dragOverProjectId === p.id ? "2px dashed hsl(var(--primary))" : "none",
                      outlineOffset: -2,
                      opacity: dragProjectId === p.id ? 0.5 : 1,
                    }}
                  >
                    {/* Project header sidebar */}
                    <div
                      onClick={() => navigateToProject(p.id)}
                      title={`${p.case_nummer ?? "—"}${p.station_naam ? ` — ${p.station_naam}` : ""}`}
                      className="group relative flex cursor-pointer items-center gap-1.5 pr-2 hover:bg-fg/[0.03]"
                      style={{
                        height: ROW_H_PROJECT,
                        paddingLeft: sidebarCollapsed ? 12 : 14,
                        paddingRight: sidebarCollapsed ? 8 : 50,
                        borderRight: "1px solid rgb(var(--fg-rgb) / 0.08)",
                        borderBottom: "1px solid rgb(var(--fg-rgb) / 0.04)",
                        borderLeft: (() => {
                          switch (p.status) {
                            case "gepland": return "3px solid #feb300";
                            case "in_uitvoering": return "3px solid #10b981";
                            case "afgerond": return "3px solid rgb(var(--fg-rgb) / 0.3)";
                            case "concept":
                            default: return "3px dashed rgb(var(--fg-rgb) / 0.2)";
                          }
                        })(),
                      }}
                    >
                      {!sidebarCollapsed && (
                        <span
                          draggable
                          onDragStart={(e) => {
                            e.stopPropagation();
                            handleProjectDragStart(e, p.id);
                          }}
                          onClick={(e) => e.stopPropagation()}
                          title="Sleep om volgorde te wijzigen (alleen binnen dezelfde status/categorie)"
                          className="flex h-5 w-4 shrink-0 cursor-grab items-center justify-center text-muted-foreground opacity-0 transition-opacity group-hover:opacity-60 hover:opacity-100 active:cursor-grabbing"
                        >
                          <GripVertical className="h-3.5 w-3.5" />
                        </span>
                      )}
                      {sidebarCollapsed ? (
                        <>
                          {/* Status dot */}
                          <span
                            className="mx-auto shrink-0 rounded-full"
                            style={{
                              width: 10,
                              height: 10,
                              background: sc.bg,
                            }}
                          />
                          {/* Optional 4-char case number, very small */}
                          <span
                            className="absolute inset-x-0 bottom-0.5 text-center font-display text-[8px] font-bold tabular-nums"
                            style={{ color: "#10b981" }}
                          >
                            {(p.case_nummer ?? "").slice(0, 4)}
                          </span>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleExpand(p.id);
                            }}
                            className="flex h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-fg/[0.08]"
                          >
                            <ChevronRight
                              className="h-3 w-3 text-muted-foreground"
                              style={{
                                transform: expanded ? "rotate(90deg)" : "rotate(0deg)",
                                transition: "transform 0.2s ease",
                              }}
                            />
                          </button>
                          <div style={{ overflow: "hidden", flex: 1, minWidth: 0, filter: hiddenProjectIds.has(p.id) ? "blur(4px)" : undefined, transition: "filter 0.15s ease" }}>
                            {/* Top row: case nummer chip + status pill */}
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 6,
                                marginBottom: 2,
                              }}
                            >
                              {p.case_nummer && (
                                <span
                                  className="text-primary"
                                  style={{
                                    fontSize: 9,
                                    fontWeight: 700,
                                    letterSpacing: "0.08em",
                                    padding: "1px 5px",
                                    borderRadius: 3,
                                    background: "hsl(var(--primary) / 0.10)",
                                    border: "1px solid hsl(var(--primary) / 0.22)",
                                    fontFamily: "Manrope, ui-sans-serif, system-ui, sans-serif",
                                    whiteSpace: "nowrap",
                                    fontVariantNumeric: "tabular-nums",
                                    minWidth: 0,
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                  }}
                                >
                                  {p.case_nummer}
                                </span>
                              )}
                              <span
                                className="ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wider"
                                style={{ background: sc.bg, color: sc.text }}
                              >
                                {sc.label}
                              </span>
                            </div>
                            {/* Station naam — primary identifier */}
                            <p
                              className="text-foreground"
                              style={{
                                fontSize: 13,
                                fontWeight: 600,
                                fontFamily: "Manrope, ui-sans-serif, system-ui, sans-serif",
                                whiteSpace: "nowrap",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                maxWidth: sidebarW - 92,
                                lineHeight: 1.2,
                              }}
                              title={p.station_naam ?? ""}
                            >
                              {p.station_naam ?? "—"}
                            </p>
                            {/* GSU / GEU + optional BK/AS badges */}
                            {(p.gsu_datum || p.geu_datum || p.bouwkundig_benodigd === "ja" || p.asbest_benodigd === "ja") && (
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 6,
                                  marginTop: 3,
                                  flexWrap: "nowrap",
                                  overflow: "hidden",
                                }}
                              >
                                {(p.gsu_datum || p.geu_datum) && (
                                  <span
                                    title={`GSU ${p.gsu_datum ?? "?"} → GEU ${p.geu_datum ?? "?"}`}
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      gap: 3,
                                      fontSize: 9.5,
                                      fontWeight: 600,
                                      color: "rgb(var(--fg-rgb) / 0.55)",
                                      fontFamily: "Manrope, ui-sans-serif, system-ui, sans-serif",
                                      whiteSpace: "nowrap",
                                      letterSpacing: "0.02em",
                                      fontVariantNumeric: "tabular-nums",
                                    }}
                                  >
                                    <span style={{ color: "rgb(var(--fg-rgb) / 0.35)", fontSize: 8, fontWeight: 700, letterSpacing: "0.06em" }}>GSU</span>
                                    <span>{formatDateShort(p.gsu_datum)}</span>
                                    <span style={{ color: "rgb(var(--fg-rgb) / 0.25)" }}>→</span>
                                    <span style={{ color: "rgb(var(--fg-rgb) / 0.35)", fontSize: 8, fontWeight: 700, letterSpacing: "0.06em" }}>GEU</span>
                                    <span>{formatDateShort(p.geu_datum)}</span>
                                  </span>
                                )}
                                {p.bouwkundig_benodigd === "ja" && (
                                  <span
                                    title={`Bouwkundige werkzaamheden${p.bouwkundig_dagen ? ` — ${p.bouwkundig_dagen}d` : ""}`}
                                    style={{
                                      fontSize: 9,
                                      fontWeight: 700,
                                      letterSpacing: "0.04em",
                                      padding: "1px 4px",
                                      borderRadius: 3,
                                      background: "rgba(254,179,0,0.10)",
                                      color: "rgba(254,179,0,0.85)",
                                      border: "1px solid rgba(254,179,0,0.25)",
                                      whiteSpace: "nowrap",
                                      fontFamily: "Manrope, ui-sans-serif, system-ui, sans-serif",
                                    }}
                                  >
                                    BK{p.bouwkundig_dagen ? ` ${p.bouwkundig_dagen}d` : ""}
                                  </span>
                                )}
                                {p.asbest_benodigd === "ja" && (
                                  <span
                                    title={`Asbestsanering${p.asbest_dagen ? ` — ${p.asbest_dagen}d` : ""}`}
                                    style={{
                                      fontSize: 9,
                                      fontWeight: 700,
                                      letterSpacing: "0.04em",
                                      padding: "1px 4px",
                                      borderRadius: 3,
                                      background: "hsl(var(--destructive) / 0.12)",
                                      color: "hsl(var(--destructive))",
                                      border: "1px solid hsl(var(--destructive) / 0.35)",
                                      whiteSpace: "nowrap",
                                      fontFamily: "Manrope, ui-sans-serif, system-ui, sans-serif",
                                    }}
                                  >
                                    AS{p.asbest_dagen ? ` ${p.asbest_dagen}d` : ""}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </>
                      )}
                      {/* Eye toggle: tijdelijk verbergen (lokaal opgeslagen) */}
                      {!sidebarCollapsed && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleProjectHidden(p.id);
                          }}
                          title={hiddenProjectIds.has(p.id)
                            ? "Tekst weer leesbaar maken"
                            : "Tekst onleesbaar maken (alleen voor jou — project blijft op zijn plek)"}
                          aria-label={hiddenProjectIds.has(p.id) ? "Tekst weer leesbaar maken" : "Tekst onleesbaar maken"}
                          className="absolute right-6 top-1/2 -translate-y-1/2 flex h-6 w-6 items-center justify-center rounded hover:bg-fg/[0.08] transition-opacity"
                          style={{
                            opacity: hiddenProjectIds.has(p.id) ? 0.7 : 0,
                            color: hiddenProjectIds.has(p.id) ? "#10b981" : "rgb(var(--fg-rgb) / 0.55)",
                          }}
                          onMouseEnter={(e) => { e.currentTarget.style.opacity = "1"; }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.opacity = hiddenProjectIds.has(p.id) ? "0.7" : "0";
                          }}
                        >
                          {hiddenProjectIds.has(p.id)
                            ? <EyeOff className="h-3.5 w-3.5" />
                            : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      )}
                      {/* Hover arrow indicator (positioned absolutely so it doesn't affect layout) */}
                      {!sidebarCollapsed && (
                        <ArrowRight
                          className="pointer-events-none absolute right-1.5 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-40"
                          aria-hidden
                        />
                      )}
                    </div>

                    {/* Activiteit sidebar rows */}
                    {!sidebarCollapsed && expanded &&
                      acts.map((a, ai) => {
                        const capDotColor =
                          a.capaciteit_type === "schakel"
                            ? "#feb300"
                            : a.capaciteit_type === "montage"
                              ? "#378add"
                              : "rgb(var(--fg-rgb) / 0.2)";
                        const isLastAct = ai === acts.length - 1;
                        return (
                          <div
                            key={a.id}
                            onClick={() => navigateToProject(p.id)}
                            className="flex cursor-pointer items-center gap-2 pr-2 hover:bg-fg/[0.03]"
                            style={{
                              paddingLeft: 30,
                              height: ROW_H_ACTIVITEIT,
                              borderRight: "1px solid rgb(var(--fg-rgb) / 0.08)",
                              borderBottom: isLastAct
                                ? "2px solid rgb(var(--fg-rgb) / 0.06)"
                                : "1px solid rgb(var(--fg-rgb) / 0.03)",
                              background: "rgb(var(--fg-rgb) / 0.015)",
                            }}
                          >
                            <span
                              className="shrink-0"
                              style={{
                                width: 6, height: 6, borderRadius: "50%",
                                background: capDotColor,
                              }}
                            />
                            <span className="truncate text-[11px] text-foreground/90" title={a.naam}>
                              {a.naam}
                            </span>
                          </div>
                        );
                      })}
                    {/* Visual separator between expanded projects — sidebar side.
                        Always rendered when expanded so heights stay aligned with the
                        grid side, including sidebarCollapsed and acts.length === 0. */}
                    {expanded && (
                      <div
                        aria-hidden
                        style={{
                          height: 8,
                          width: "100%",
                          boxSizing: "border-box",
                          background: "rgb(var(--fg-rgb) / 0.02)",
                          borderRight: "1px solid rgb(var(--fg-rgb) / 0.08)",
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* ====== Single horizontally-scrollable right area (synced with header) ====== */}
          <div
            ref={bodyScrollRef}
            className="overzicht-scroll"
            style={{ flex: 1, overflowX: "auto", paddingRight: cellW }}
            onScroll={(e) => syncScroll("body", e.currentTarget.scrollLeft)}
          >

            {/* Medewerkers toggle row spacer (matches sidebar 32px) */}
            <div
              style={{
                height: 32,
                width: totalGridWidth,
                borderBottom: "1px solid rgb(var(--fg-rgb) / 0.06)",
                background: "rgb(var(--fg-rgb) / 0.02)",
              }}
            />

            <div
              style={{
                maxHeight: medewerkersOpen ? 4000 : 0,
                opacity: medewerkersOpen ? 1 : 0,
                overflow: "hidden",
                transition: "max-height 0.2s ease, opacity 0.15s ease",
              }}
            >
              {schakelMonteurs.length > 0 && (
                <div
                  style={{
                    height: 28, width: totalGridWidth,
                    borderBottom: "1px solid rgb(var(--fg-rgb) / 0.04)",
                    background: "rgb(var(--fg-rgb) / 0.02)",
                  }}
                />
              )}
              <div
                style={{
                  maxHeight: schakelOpen ? 4000 : 0,
                  opacity: schakelOpen ? 1 : 0,
                  overflow: "hidden",
                  transition: "max-height 0.2s ease, opacity 0.15s ease",
                }}
              >
                {schakelMonteurs.map((m) => (
                  <MonteurCellsRow
                    key={m.id}
                    monteur={m}
                    segments={monteurSegments(m.id)}
                    verlofSegments={verlofSegmentsByMonteur.get(m.id) ?? []}
                    projectById={projectById}
                    slots={slots}
                    cellW={cellW}
                    scale={scale}
                    totalGridWidth={totalGridWidth}
                    onProjectClick={navigateToProject}
                    onConceptClick={navigateToProjectConcept}
                  />
                ))}
              </div>
              {montageMonteurs.length > 0 && (
                <div
                  style={{
                    height: 28, width: totalGridWidth,
                    borderBottom: "1px solid rgb(var(--fg-rgb) / 0.04)",
                    background: "rgb(var(--fg-rgb) / 0.02)",
                  }}
                />
              )}
              <div
                style={{
                  maxHeight: montageOpen ? 4000 : 0,
                  opacity: montageOpen ? 1 : 0,
                  overflow: "hidden",
                  transition: "max-height 0.2s ease, opacity 0.15s ease",
                }}
              >
                {montageMonteurs.map((m) => (
                  <MonteurCellsRow
                    key={m.id}
                    monteur={m}
                    segments={monteurSegments(m.id)}
                    verlofSegments={verlofSegmentsByMonteur.get(m.id) ?? []}
                    projectById={projectById}
                    slots={slots}
                    cellW={cellW}
                    scale={scale}
                    totalGridWidth={totalGridWidth}
                    onProjectClick={navigateToProject}
                    onConceptClick={navigateToProjectConcept}
                  />
                ))}
              </div>
              {monteurs.length === 0 && (
                <div style={{ height: 60, width: totalGridWidth }} />
              )}
            </div>

            {/* Visual separator between medewerkers en projecten (matches sidebar) */}
            <div
              style={{
                height: 8,
                width: totalGridWidth,
                background: "transparent",
                borderTop: "2px solid rgb(var(--fg-rgb) / 0.06)",
                marginTop: 4,
              }}
            />

            {/* Projecten section header spacer */}
            <div
              style={{
                height: 32, width: totalGridWidth,
                paddingTop: 4,
                borderBottom: "1px solid rgb(var(--fg-rgb) / 0.06)",
                background: "rgb(var(--fg-rgb) / 0.03)",
              }}
            />
            {!sidebarCollapsed && groupedProjecten.length > 0 && (
              <div
                aria-hidden
                style={{
                  height: GROUP_CONTROLS_H,
                  width: totalGridWidth,
                  borderBottom: "1px solid rgb(var(--fg-rgb) / 0.06)",
                  background: "rgb(var(--fg-rgb) / 0.015)",
                }}
              />
            )}

            <div
              style={{
                maxHeight: projectenOpen ? 99999 : 0,
                opacity: projectenOpen ? 1 : 0,
                overflow: "hidden",
                transition: "max-height 0.25s ease, opacity 0.15s ease",
              }}
            >
              {visibleProjecten.length === 0 && (
                <div style={{ height: 60, width: totalGridWidth }} />
              )}

              {projectDisplayItems.map((item) => {
                if (item.type === "group") {
                  const group = item.group;
                  const collapsed = collapsedOpdrachtgeverGroups.has(group.id);
                  const summarySegments = contiguousSlotSegments(
                    combinedProjectSlots(group.projects.map((project) => project.id), projectSlotsFilled),
                    slots.length,
                  );
                  const plannedCount = group.projects.filter((project) => (projectSlotsFilled.get(project.id)?.size ?? 0) > 0).length;
                  return (
                    <button
                      key={`group-${group.id}`}
                      type="button"
                      onClick={() => toggleOpdrachtgeverGroup(group.id)}
                      aria-expanded={!collapsed}
                      data-group-id={group.id}
                      data-group-side="planning"
                      aria-label={`${group.naam} in de planning: ${collapsed ? "uitklappen" : "inklappen"}`}
                      title={collapsed
                        ? `${group.naam}: ${plannedCount} van ${group.projects.length} projecten met planning in de zichtbare periode`
                        : `${group.naam} inklappen`}
                      className="relative block text-left hover:bg-fg/[0.02]"
                      style={{
                        width: totalGridWidth,
                        height: ROW_H_GROUP,
                        borderBottom: "1px solid hsl(var(--primary) / 0.18)",
                        background: "hsl(var(--primary) / 0.04)",
                      }}
                    >
                      <EmptyCellsRow slots={slots} cellW={cellW} rowHeight={ROW_H_GROUP} />
                      {collapsed && summarySegments.map((segment, index) => {
                        const left = segment.startSlot * cellW + 2;
                        const width = (segment.endSlot - segment.startSlot + 1) * cellW - 4;
                        return (
                          <span
                            key={index}
                            data-group-summary={group.id}
                            className="absolute flex items-center justify-center overflow-hidden whitespace-nowrap px-2 text-[9px] font-bold tabular-nums"
                            style={{
                              left,
                              width,
                              top: (ROW_H_GROUP - 20) / 2,
                              height: 20,
                              borderRadius: 4,
                              background: "hsl(var(--primary) / 0.78)",
                              color: "hsl(var(--primary-foreground))",
                              border: "1px solid hsl(var(--primary))",
                            }}
                          >
                            {width > 56 ? `${plannedCount}/${group.projects.length} gepland` : ""}
                          </span>
                        );
                      })}
                    </button>
                  );
                }

                const p = item.project;
                const expanded = expandedProjects.has(p.id);
                const sc = statusColor(p.status);
                const segs = projectSegments(p.id);
                const acts = activiteitenByProject.get(p.id) ?? [];
                const conflictSet = projectSlotConflicts.get(p.id);
                return (
                  <div key={p.id} data-project-id={p.id} data-project-side="planning" style={{ filter: hiddenProjectIds.has(p.id) ? "blur(4px)" : undefined, transition: "filter 0.15s ease" }}>
                    {/* Project bar row */}
                    <div
                      onClick={(e) => {
                        if (dragMovedRef.current) {
                          e.preventDefault();
                          e.stopPropagation();
                          dragMovedRef.current = false;
                          return;
                        }
                        navigateToProject(p.id);
                      }}
                      onMouseDown={(e) => startProjectDrag(e, p.id)}
                      className="relative hover:bg-fg/[0.02]"
                      style={{
                        width: totalGridWidth,
                        height: ROW_H_PROJECT,
                        borderBottom: "1px solid rgb(var(--fg-rgb) / 0.04)",
                        cursor: scale === "maand" ? "grab" : "pointer",
                        userSelect: "none",
                      }}
                      title={
                        scale === "maand"
                          ? "Klik = open project · Sleep horizontaal = hele planning verschuiven (1 dag)"
                          : undefined
                      }
                    >
                      <EmptyCellsRow slots={slots} cellW={cellW} rowHeight={ROW_H_PROJECT} />
                      {(() => {
                        const isDragging = drag?.projectId === p.id;
                        const dragDx = isDragging ? drag!.dx : 0;
                        const snappedDays =
                          isDragging && scale === "maand"
                            ? Math.round(dragDx / CELL_W_BY_SCALE.maand)
                            : 0;
                        const snappedPx = snappedDays * (scale === "maand" ? CELL_W_BY_SCALE.maand : 0);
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
                              {segs.map((s, i) => {
                                const isJaar = scale === "jaar";
                                const left = s.startSlot * cellW + (isJaar ? 3 : 2);
                                const width =
                                  (s.endSlot - s.startSlot + 1) * cellW -
                                  (isJaar ? 6 : 4);
                                const segHasConflict =
                                  !!conflictSet &&
                                  [...Array(s.endSlot - s.startSlot + 1)].some((_, off) =>
                                    conflictSet.has(s.startSlot + off),
                                  );
                                const pillTop = isJaar
                                  ? 11
                                  : (ROW_H_PROJECT - PILL_H_PROJECT) / 2;
                                const pillHeight = isJaar
                                  ? ROW_H_PROJECT - 22
                                  : PILL_H_PROJECT;
                                const isConcept = p.status === "concept" && !segHasConflict;
                                const pillBg = segHasConflict
                                  ? "#ef4444"
                                  : isConcept
                                    ? "transparent"
                                    : isJaar
                                      ? "var(--status-gepland-bg)"
                                      : sc.bg;
                                return (
                                  <div
                                    key={i}
                                    className="absolute flex items-center justify-center px-2"
                                    style={{
                                      left, width,
                                      top: pillTop,
                                      height: pillHeight,
                                      background: pillBg,
                                      opacity: segHasConflict ? 0.95 : isConcept ? 1 : isJaar ? 1 : 0.85,
                                      borderRadius: 4,
                                      border: isConcept ? "2px dashed rgb(var(--fg-rgb) / 0.15)" : undefined,
                                      color: segHasConflict
                                        ? "#ffffff"
                                        : isConcept
                                          ? "rgb(var(--fg-rgb) / 0.55)"
                                          : isJaar
                                            ? "var(--status-gepland-fg)"
                                            : sc.text,
                                      fontSize: isConcept ? 9 : 10,
                                      fontWeight: 700,
                                      letterSpacing: isConcept ? "0.1em" : undefined,
                                      textTransform: isConcept ? "uppercase" : undefined,
                                      overflow: "hidden", whiteSpace: "nowrap",
                                      boxShadow: segHasConflict
                                        ? "0 0 0 1px rgba(239,68,68,0.7), 0 0 8px rgba(239,68,68,0.4)"
                                        : undefined,
                                    }}
                                    title={
                                      segHasConflict
                                        ? "Conflict: monteur dubbel ingepland, op verlof of vrije dag"
                                        : p.status === "on_hold"
                                          ? "On hold: planning blijft staan maar telt niet mee als capaciteitsreservering"
                                          : undefined
                                    }
                                  >
                                    {segHasConflict && (
                                      <span
                                        className="mr-1 inline-flex h-3.5 w-3.5 items-center justify-center rounded-full"
                                        style={{ background: "rgba(0,0,0,0.25)", fontSize: 9 }}
                                      >
                                        !
                                      </span>
                                    )}
                                    {isConcept
                                      ? (width > 60 ? "CONCEPT" : "")
                                      : (width > (isJaar ? 50 : 80) && (p.case_nummer ?? ""))}
                                  </div>
                                );
                              })}
                              {/* Standalone conflict markers (no status bar covers them) */}
                              {conflictSet && [...conflictSet]
                                .filter((sl) => !segs.some((s) => sl >= s.startSlot && sl <= s.endSlot))
                                .map((sl) => (
                                  <div
                                    key={`cf-${sl}`}
                                    className="absolute flex items-center justify-center"
                                    style={{
                                      left: sl * cellW + 2,
                                      width: cellW - 4,
                                      top: (ROW_H_PROJECT - PILL_H_PROJECT) / 2,
                                      height: PILL_H_PROJECT,
                                      background: "#ef4444",
                                      opacity: 0.95,
                                      borderRadius: 4,
                                      color: "#ffffff",
                                      fontSize: 11, fontWeight: 700,
                                      boxShadow: "0 0 0 1px rgba(239,68,68,0.7), 0 0 8px rgba(239,68,68,0.4)",
                                    }}
                                    title="Conflict: monteur dubbel ingepland, op verlof of vrije dag"
                                  >
                                    !
                                  </div>
                                ))}
                            </div>
                            {isDragging && Math.abs(snappedDays) >= 1 && (
                              <div
                                className="absolute pointer-events-none"
                                style={{
                                  top: 4,
                                  right: 8,
                                  background: "rgba(0,0,0,0.7)",
                                  color: "#fff",
                                  fontSize: 11,
                                  fontWeight: 700,
                                  padding: "2px 8px",
                                  borderRadius: 4,
                                }}
                              >
                                {snappedDays > 0 ? `+${snappedDays}` : snappedDays} dag
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </div>

                    {/* Activiteit cell rows — only for THIS project's activiteiten */}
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
                            monteurById={new Map(monteurs.map((mm) => [mm.id, mm]))}
                            dayConflictMonteurs={dayConflictMonteurs}
                            dayConflictReasons={dayConflictReasons}
                            slots={slots}
                            cellW={cellW}
                            totalGridWidth={totalGridWidth}
                            isLast={a === acts[acts.length - 1]}
                            onClick={() => navigateToProject(p.id)}
                            opacity={hasData ? 1 : 0.35}
                          />
                        );
                      })}
                    {/* Visual separator between expanded projects — grid side.
                        Always rendered when expanded so heights match the sidebar. */}
                    {expanded && (
                      <div
                        aria-hidden
                        style={{
                          width: totalGridWidth,
                          height: 8,
                          boxSizing: "border-box",
                          background: "rgb(var(--fg-rgb) / 0.02)",
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* ====== Right "Beschikbaar" column removed — vrije dagen badge now lives under monteur naam in the left sidebar. ====== */}
        </div>
        </div>
      </div>
      </div>

    </div>
  );
}

// ============== Sub-components ==============

// (BeschikbaarCell removed — vrije dagen badge is now rendered inside MonteurSidebarRow.)


function MonteurSidebarRow({
  monteur,
  collapsed = false,
  vrijeDagen,
}: {
  monteur: Monteur;
  collapsed?: boolean;
  vrijeDagen?: number;
}) {
  const isSchakel = monteur.type === "schakelmonteur";
  const ms = monteur.aanwijzing_ms;
  const msStyle = msBadgeStyle(ms);

  // Vrije dagen badge style
  const vd = vrijeDagen ?? -1;
  const vdStyle: React.CSSProperties =
    vd === 0
      ? {
          background: "rgba(254,179,0,0.2)",
          color: "#feb300",
          border: "1px solid rgba(254,179,0,0.3)",
        }
      : vd > 0 && vd <= 3
        ? {
            background: "rgba(254,179,0,0.15)",
            color: "#feb300",
            border: "1px solid rgba(254,179,0,0.25)",
          }
        : {
            background: "rgba(16,185,129,0.12)",
            color: "#10b981",
            border: "1px solid rgba(16,185,129,0.2)",
          };
  const vdLabel = vd === 0 ? "Vol" : `${vd}d vrij`;

  return (
    <div
      className="flex items-center gap-2"
      title={collapsed ? monteur.naam : undefined}
      style={{
        height: ROW_H_MONTEUR,
        paddingLeft: collapsed ? 0 : 12,
        paddingRight: collapsed ? 0 : 12,
        justifyContent: collapsed ? "center" : undefined,
        borderRight: "1px solid rgb(var(--fg-rgb) / 0.08)",
        borderBottom: "1px solid rgb(var(--fg-rgb) / 0.04)",
      }}
    >
      <div
        className="flex shrink-0 items-center justify-center"
        title={collapsed ? undefined : monteur.naam}
        style={{
          width: 28,
          height: 28,
          borderRadius: 8,
          background: isSchakel ? "rgba(251,191,36,0.1)" : "rgba(59,130,246,0.1)",
          color: isSchakel ? "#feb300" : "#378add",
          border: isSchakel
            ? "1px solid rgba(251,191,36,0.2)"
            : "1px solid rgba(59,130,246,0.2)",
          fontSize: 9,
          fontWeight: 900,
        }}
      >
        {initialen(monteur.naam)}
      </div>
      {!collapsed && (
        <>
          <div style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 }}>
            <span
              className="truncate text-[13px] font-semibold text-foreground"
              style={{ maxWidth: 160, lineHeight: 1.15 }}
              title={monteur.naam}
            >
              {monteur.naam}
            </span>
            {vd >= 0 && (
              <span
                style={{
                  ...vdStyle,
                  fontSize: 9,
                  fontWeight: 700,
                  fontFamily: "Manrope, ui-sans-serif, system-ui, sans-serif",
                  padding: "1px 7px",
                  borderRadius: 999,
                  display: "inline-block",
                  marginTop: 2,
                  whiteSpace: "nowrap",
                  alignSelf: "flex-start",
                }}
              >
                {vdLabel}
              </span>
            )}
          </div>
          {ms && msStyle && (
            <span
              className="ml-auto shrink-0"
              title={ms}
              style={{
                ...msStyle,
                fontSize: 8, fontWeight: 700,
                padding: "1px 4px", borderRadius: 3,
              }}
            >
              {ms}
            </span>
          )}
        </>
      )}
    </div>
  );
}

// Renders a row of empty raster cells (always visible borders)
function EmptyCellsRow({
  slots, cellW, rowHeight,
}: { slots: Slot[]; cellW: number; rowHeight: number }) {
  return (
    <div className="flex" style={{ width: slots.length * cellW, height: rowHeight }}>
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
            borderRight: s.isLastInGroup ? BORDER_GROUP_RIGHT : BORDER_CELL_RIGHT,
            borderBottom: BORDER_CELL_BOTTOM,
            background: s.isToday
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

function MonteurCellsRow({
  monteur,
  segments,
  verlofSegments,
  projectById,
  slots,
  cellW,
  scale,
  totalGridWidth,
  onProjectClick,
  onConceptClick,
}: {
  monteur: Monteur;
  segments: { startSlot: number; endSlot: number; projectId: string | null; projectIds: string[]; dubbel: boolean }[];
  verlofSegments: { startSlot: number; endSlot: number; items: { type: string; omschrijving: string | null }[] }[];
  projectById: Map<string, Project>;
  slots: Slot[];
  cellW: number;
  scale: Scale;
  totalGridWidth: number;
  onProjectClick: (id: string) => void;
  onConceptClick: (id: string) => void;
}) {
  const topPad = (ROW_H_MONTEUR - PILL_H_MONTEUR) / 2;
  const isJaar = scale === "jaar";
  return (
    <div
      className="relative"
      style={{
        height: ROW_H_MONTEUR,
        width: totalGridWidth,
      }}
    >
      {/* Background raster */}
      <EmptyCellsRow slots={slots} cellW={cellW} rowHeight={ROW_H_MONTEUR} />

      {/* Verlof / afwezigheid — diagonale arcering achter de planning */}
      {verlofSegments.map((v, i) => {
        const left = v.startSlot * cellW + 1;
        const width = (v.endSlot - v.startSlot + 1) * cellW - 2;
        const typeLabel = Array.from(new Set(v.items.map((it) => it.type))).join(" / ");
        const detail = v.items
          .map((it) => (it.omschrijving ? `${it.type} — ${it.omschrijving}` : it.type))
          .join("\n");
        return (
          <div
            key={`verlof-bg-${i}`}
            className="absolute pointer-events-none"
            style={{
              left,
              width,
              top: 2,
              bottom: 2,
              background:
                "repeating-linear-gradient(135deg, rgba(245,158,11,0.18) 0 6px, rgba(245,158,11,0.05) 6px 12px)",
              border: "1px solid rgba(245,158,11,0.45)",
              borderRadius: 4,
            }}
            title={`${monteur.naam} — ${typeLabel}\n${detail}`}
          />
        );
      })}

      {/* Verlof — labelbalkje onderaan met tekst */}
      {verlofSegments.map((v, i) => {
        const left = v.startSlot * cellW + 1;
        const width = (v.endSlot - v.startSlot + 1) * cellW - 2;
        const typeLabel = Array.from(new Set(v.items.map((it) => it.type))).join(" / ");
        const detail = v.items
          .map((it) => (it.omschrijving ? `${it.type} — ${it.omschrijving}` : it.type))
          .join("\n");
        return (
          <div
            key={`verlof-lbl-${i}`}
            className="absolute flex items-center justify-center"
            style={{
              left,
              width,
              bottom: 2,
              height: 12,
              background: "rgba(245,158,11,0.85)",
              color: "#1a1a1a",
              fontSize: 9,
              fontWeight: 700,
              letterSpacing: "0.04em",
              textTransform: "uppercase",
              borderRadius: 3,
              overflow: "hidden",
              whiteSpace: "nowrap",
              padding: "0 4px",
              zIndex: 2,
            }}
            title={`${monteur.naam} — ${typeLabel}\n${detail}`}
          >
            {width > 28 ? typeLabel : "•"}
          </div>
        );
      })}

      {segments.map((s, i) => {
        const left = s.startSlot * cellW;
        const width = (s.endSlot - s.startSlot + 1) * cellW;
        if (s.dubbel) {
          return (
            <HoverCard key={i} openDelay={120}>
              <HoverCardTrigger asChild>
                <div
                  className="absolute flex cursor-pointer items-center justify-center"
                  style={{
                    left: left + 2, width: width - 4,
                    top: topPad, height: PILL_H_MONTEUR,
                    background: "#ef4444",
                    borderRadius: 4,
                    color: "white", fontWeight: 700, fontSize: 12,
                  }}
                >
                  !
                </div>
              </HoverCardTrigger>
              <HoverCardContent className="w-auto" side="top">
                <div className="space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Dubbel gepland
                  </div>
                  {s.projectIds.map((pid) => {
                    const p = projectById.get(pid);
                    return (
                      <div key={pid} className="text-xs">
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
        const p = s.projectId ? projectById.get(s.projectId) : null;

        // ===== Jaar scale: pill spans the full month column(s) =====
        // Each segment is already a maximal consecutive span (gaps split
        // segments), so the segment's first column always has a "previous
        // month not planned" left-edge and its last column a "next month
        // not planned" right-edge → fully rounded.
        const isConcept = !!p && p.status === "concept";
        if (isJaar) {
          const projCount = s.projectIds.length;
          const label =
            projCount > 1 ? `${projCount} proj.` : (p?.case_nummer ?? "");
          return (
            <div
              key={i}
              onClick={() =>
                s.projectId &&
                (isConcept
                  ? onConceptClick(s.projectId)
                  : onProjectClick(s.projectId))
              }
              className="absolute flex cursor-pointer items-center justify-center"
              title={
                projCount > 1
                  ? s.projectIds
                      .map((pid) => projectById.get(pid)?.case_nummer ?? pid.slice(0, 6))
                      .join(", ")
                  : p?.case_nummer
                    ? `${p.case_nummer} — ${p.station_naam ?? ""}${isConcept ? " · concept-reservering · klik voor concept-status" : " · klik voor planning"}`
                    : ""
              }
              style={{
                left: left + 3,
                width: width - 6,
                top: 8,
                bottom: 8,
                height: ROW_H_MONTEUR - 16,
                background: isConcept ? "rgba(16,185,129,0.08)" : "rgba(16,185,129,0.85)",
                color: isConcept ? "#10b981" : "var(--surface-solid)",
                fontSize: 9,
                fontWeight: 700,
                borderRadius: 4,
                border: isConcept ? "1.5px dashed rgba(16,185,129,0.7)" : undefined,
                textShadow: isConcept ? "0 0 6px rgba(16,185,129,0.35)" : undefined,
                overflow: "hidden",
                whiteSpace: "nowrap",
                padding: "0 4px",
              }}
            >
              {label}
            </div>
          );
        }

        return (
          <div
            key={i}
            onClick={() =>
              s.projectId &&
              (isConcept
                ? onConceptClick(s.projectId)
                : onProjectClick(s.projectId))
            }
            className="absolute flex cursor-pointer items-center justify-center"
            title={p?.case_nummer ? `${p.case_nummer} — ${p.station_naam ?? ""}${isConcept ? " · concept-reservering · klik voor concept-status" : " · klik voor planning"}` : ""}
            style={{
              left: left + 2, width: width - 4,
              top: topPad, height: PILL_H_MONTEUR,
              background: isConcept ? "rgba(16,185,129,0.08)" : "rgba(16,185,129,0.85)",
              color: isConcept ? "#10b981" : "var(--surface-solid)",
              fontSize: 9, fontWeight: 700,
              borderRadius: 4,
              border: isConcept ? "1.5px dashed rgba(16,185,129,0.7)" : undefined,
              textShadow: isConcept ? "0 0 6px rgba(16,185,129,0.35)" : undefined,
              overflow: "hidden", whiteSpace: "nowrap",
              padding: "0 4px",
            }}
          >
            {p?.case_nummer ?? ""}
          </div>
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
  dayConflictMonteurs,
  dayConflictReasons,
  slots,
  cellW,
  totalGridWidth,
  isLast: isLastRow,
  onClick,
  opacity = 1,
}: {
  activiteit: Activiteit;
  dayCelMap: Map<string, Cel> | undefined;
  monteurIdsByCel: Map<string, string[]>;
  monteurById: Map<string, Monteur>;
  dayConflictMonteurs: Map<string, Set<string>>;
  dayConflictReasons: Map<string, Map<string, "dubbel" | "verlof" | "vrije_dag">>;
  slots: Slot[];
  cellW: number;
  totalGridWidth: number;
  isLast: boolean;
  onClick: () => void;
  opacity?: number;
}) {
  return (
    <div
      onClick={onClick}
      className="flex cursor-pointer hover:bg-fg/[0.03]"
      style={{
        width: totalGridWidth,
        height: ROW_H_ACTIVITEIT,
        borderBottom: isLastRow
          ? "2px solid rgb(var(--fg-rgb) / 0.06)"
          : "1px solid rgb(var(--fg-rgb) / 0.03)",
        background: "rgb(var(--fg-rgb) / 0.015)",
        opacity,
      }}
    >
      {slots.map((s) => {
        // Aggregate over all (wnr,d) pairs in this slot
        let firstColorHex: string | null = null;
        let aggMonteurIds = new Set<string>();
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
        const todayBg = s.isToday && !firstColorHex ? BG_TODAY : undefined;
        const groupBg = s.isCurrentGroup && !firstColorHex && !s.isToday ? BG_CURRENT_GROUP : undefined;

        return (
          <div
            key={s.index}
            className="relative"
            data-grid-cell="activiteit"
            data-slot={s.index}
            data-today={s.isToday ? "1" : "0"}
            data-current-group={s.isCurrentGroup ? "1" : "0"}
            data-last-in-group={s.isLastInGroup ? "1" : "0"}
            data-has-conflict={hasConflict ? "1" : "0"}
            data-has-color={firstColorHex ? "1" : "0"}
            style={{
              width: cellW,
              height: ROW_H_ACTIVITEIT,
              borderRight: s.isLastInGroup ? BORDER_GROUP_RIGHT : BORDER_CELL_RIGHT,
              borderBottom: BORDER_CELL_BOTTOM,
              background: hasConflict
                ? "rgba(239,68,68,0.18)"
                : firstColorHex
                  ? hexToRgba(firstColorHex, 0.45)
                  : (todayBg ?? groupBg),
              borderLeft: hasConflict
                ? "2px solid #ef4444"
                : firstColorHex
                  ? `2px solid ${firstColorHex}`
                  : undefined,
              boxShadow: hasConflict
                ? "inset 0 0 0 1px rgba(239,68,68,0.55)"
                : undefined,
            }}
            title={
              hasConflict
                ? `Conflict: ${conflictMids
                    .map((mid) => {
                      const naam = monteurById.get(mid)?.naam ?? "?";
                      const r = conflictReasonsByMid.get(mid);
                      return `${naam} (${r === "verlof" ? "verlof" : r === "vrije_dag" ? "vrije dag" : "dubbel ingepland"})`;
                    })
                    .join(", ")}`
                : undefined
            }
          >
            {hasConflict && (
              <div
                className="absolute right-0.5 top-0.5 flex h-3 w-3 items-center justify-center rounded-full"
                style={{
                  background: "#ef4444", color: "#fff",
                  fontSize: 8, fontWeight: 700, lineHeight: 1,
                }}
              >
                !
              </div>
            )}
            {monteurIds.length > 0 && (
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="flex">
                  {monteurIds.slice(0, 2).map((mid, idx) => {
                    const m = monteurById.get(mid);
                    if (!m) return null;
                    const isS = m.type === "schakelmonteur";
                    return (
                      <div
                        key={mid}
                        className="flex items-center justify-center rounded-full"
                        style={{
                          width: 16, height: 16,
                          background: isS ? "var(--schakel-bg)" : "var(--monteur-bg)",
                          color: isS ? "var(--schakel-fg)" : "var(--monteur-fg)",
                          fontSize: 6, fontWeight: 700,
                          border: "1px solid rgb(var(--surface-rgb) / 0.5)",
                          marginLeft: idx === 0 ? 0 : -4,
                        }}
                        title={m.naam}
                      >
                        {initialen(m.naam)}
                      </div>
                    );
                  })}
                  {monteurIds.length > 2 && (
                    <div
                      className="flex items-center justify-center rounded-full"
                      style={{
                        width: 16, height: 16,
                        background: "rgb(var(--fg-rgb) / 0.55)",
                        color: "var(--surface-solid)",
                        fontSize: 6, fontWeight: 700,
                        border: "1px solid rgb(var(--surface-rgb) / 0.5)",
                        marginLeft: -4,
                      }}
                      title={`+${monteurIds.length - 2} meer`}
                    >
                      +{monteurIds.length - 2}
                    </div>
                  )}
                </div>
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
        <Button type="button" variant="outline" size="sm" disabled={busy} className="h-8 font-display font-semibold">
          <Printer className="h-4 w-4" /> Gantt printen
        </Button>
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

