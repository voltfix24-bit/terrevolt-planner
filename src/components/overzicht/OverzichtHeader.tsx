import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";

export type OverzichtZoom = "3wkn" | "11wkn" | "kwartaal" | "jaar";

const ZOOM_OPTIONS: { value: OverzichtZoom; label: string }[] = [
  { value: "3wkn", label: "3 wkn" },
  { value: "11wkn", label: "11 wkn" },
  { value: "kwartaal", label: "Kwartaal" },
  { value: "jaar", label: "Jaar" },
];

export function OverzichtHeader({
  periode, zoom, onZoom, onVorigePeriode, onWeekTerug, onVandaag, onWeekVooruit, onVolgendePeriode, onInplannen, children,
}: {
  periode: string;
  zoom: OverzichtZoom;
  onZoom: (zoom: OverzichtZoom) => void;
  onVorigePeriode: () => void;
  onWeekTerug: () => void;
  onVandaag: () => void;
  onWeekVooruit: () => void;
  onVolgendePeriode: () => void;
  onInplannen: () => void;
  /** Filter en Gantt printen: bestaande onderdelen, hier alleen geplaatst. */
  children?: ReactNode;
}) {
  return (
    <header className="ov-header">
      <div style={{ flex: "1 1 260px", minWidth: 0 }}>
        <h1 className="ov-title">Overzicht</h1>
        <div className="ov-sub" data-testid="overzicht-periode">{periode}</div>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <div role="group" aria-label="Periode" className="ov-seg">
          {ZOOM_OPTIONS.map((o) => (
            <button key={o.value} type="button" aria-pressed={zoom === o.value} onClick={() => onZoom(o.value)}>
              {o.label}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button type="button" className="ov-btn ov-btn-icon" onClick={onVorigePeriode} aria-label="Vorige periode" title="Vorige periode">
            <ChevronsLeft className="h-[18px] w-[18px]" />
          </button>
          <button type="button" className="ov-btn ov-btn-icon" onClick={onWeekTerug} aria-label="Eén week terug" title="Eén week terug">
            <ChevronLeft className="h-[18px] w-[18px]" />
          </button>
          <button type="button" className="ov-btn" onClick={onVandaag} title="Ga naar huidige week">Vandaag</button>
          <button type="button" className="ov-btn ov-btn-icon" onClick={onWeekVooruit} aria-label="Eén week vooruit" title="Eén week vooruit">
            <ChevronRight className="h-[18px] w-[18px]" />
          </button>
          <button type="button" className="ov-btn ov-btn-icon" onClick={onVolgendePeriode} aria-label="Volgende periode" title="Volgende periode">
            <ChevronsRight className="h-[18px] w-[18px]" />
          </button>
        </div>
        {children}
        <button type="button" className="ov-btn ov-btn-primary" onClick={onInplannen}>Inplannen</button>
      </div>
    </header>
  );
}
