import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { netCareDetail, type NetCareDay } from "@/lib/overview-netcare";

/** Text only; stop row navigation and drag initiation, including on touch screens. */
export function NetCareMarker({ days, compact = false }: { days: readonly NetCareDay[]; compact?: boolean }) {
  if (!days.length) return null;
  const label = days.map(netCareDetail).join("; ");
  return <Popover>
    <PopoverTrigger asChild>
      <button type="button" aria-label={label} title={label} data-netcare-marker="true"
        onPointerDown={e => e.stopPropagation()} onMouseDown={e => e.stopPropagation()}
        onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}
        className={`relative z-10 inline-flex ${compact ? "h-4" : "h-6"} min-w-6 items-center justify-center rounded-sm bg-transparent text-[11px] font-bold text-muted-foreground hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring`}>
        N
      </button>
    </PopoverTrigger>
    <PopoverContent className="max-h-72 max-w-[calc(100vw-2rem)] overflow-y-auto p-3 text-xs" style={{ animation: "none" }} onClick={e => e.stopPropagation()}>
      <p className="mb-2 font-semibold">NetCare · geplande datums</p>
      <ul className="space-y-2">{days.map(day => <li key={`${day.projectId}-${day.date}`}>{netCareDetail(day)}</li>)}</ul>
    </PopoverContent>
  </Popover>;
}