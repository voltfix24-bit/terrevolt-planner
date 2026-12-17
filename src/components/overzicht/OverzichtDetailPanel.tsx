import { X } from "lucide-react";
import { Avatar } from "./Avatar";

export interface OverzichtDetail {
  wanneer: string;
  titel: string;
  kleur: string;
  meta: string;
  conflictTitel: string;
  conflicten: string[];
  vrijRegel: string;
  monteurs: { id: string; naam: string; dagen: string }[];
  routeUrl: string | null;
}

/** Alleen-lezen: toont het aangeklikte blok en wijzigt niets in de planning. */
export function OverzichtDetailPanel({ detail, onOpenProject, onSluiten }: {
  detail: OverzichtDetail | null;
  onOpenProject: () => void;
  onSluiten: () => void;
}) {
  return (
    <aside
      aria-label="Details"
      className="ov-card"
      style={{ flex: "0 0 340px", width: 340, maxWidth: 360, padding: 20, boxSizing: "border-box", display: "flex", flexDirection: "column", gap: 16, position: "sticky", top: 16, maxHeight: "calc(100vh - 32px)", overflowY: "auto" }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          {detail ? (
            <>
              <div style={{ fontSize: 13, color: "var(--ov-text3)" }}>{detail.wanneer}</div>
              <h2 style={{ margin: "4px 0 0", fontSize: 20, fontWeight: 800, lineHeight: 1.25, color: "var(--ov-text)", overflowWrap: "anywhere" }}>{detail.titel}</h2>
              <div style={{ fontSize: 13, color: "var(--ov-text2)", marginTop: 6, display: "flex", alignItems: "baseline", gap: 6 }}>
                <span className="ov-dot" style={{ width: 8, height: 8, background: detail.kleur }} />
                <span style={{ overflowWrap: "anywhere" }}>{detail.meta}</span>
              </div>
            </>
          ) : (
            <>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "var(--ov-text)" }}>Details</h2>
              <div style={{ fontSize: 13, color: "var(--ov-text3)", marginTop: 6 }}>Klik op een blok in de tijdlijn om de details te zien.</div>
            </>
          )}
        </div>
        <button type="button" onClick={onSluiten} aria-label="Details sluiten" title="Details sluiten" className="ov-btn ov-btn-icon" style={{ width: 32, height: 32, borderRadius: 9, background: "transparent" }}>
          <X className="h-4 w-4" />
        </button>
      </div>

      {detail && detail.conflicten.length > 0 && (
        <div role="note" style={{ background: "rgb(229 72 77 / 0.14)", border: "1px solid rgb(229 72 77 / 0.5)", borderRadius: 14, padding: 14 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, fontWeight: 700, color: "var(--ov-conflict-text)" }}>
            <span aria-hidden className="ov-bang" style={{ width: 18, height: 18, fontSize: 12 }}>!</span>
            {detail.conflictTitel}
          </div>
          {detail.conflicten.map((regel, i) => (
            <div key={i} style={{ fontSize: 14, color: "var(--ov-text)", marginTop: 8, lineHeight: 1.45 }}>{regel}</div>
          ))}
          <div style={{ fontSize: 13, color: "var(--ov-text2)", marginTop: 8 }}>{detail.vrijRegel}</div>
        </div>
      )}

      {detail && (
        <div>
          <div style={{ fontSize: 13, color: "var(--ov-text3)", marginBottom: 8 }}>Monteurs op deze klus</div>
          {detail.monteurs.length === 0 ? (
            <div style={{ fontSize: 14, color: "var(--ov-text2)" }}>Nog geen monteur ingepland.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {detail.monteurs.map((m) => (
                <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <Avatar naam={m.naam} size={30} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 14, color: "var(--ov-text)" }}>{m.naam}</div>
                    <div style={{ fontSize: 12, color: "var(--ov-text3)" }}>{m.dagen}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {detail && (
        <div style={{ display: "flex", gap: 8, marginTop: "auto" }}>
          <button type="button" className="ov-btn ov-btn-soft" style={{ flex: 1 }} onClick={onOpenProject}>Open project</button>
          {detail.routeUrl && (
            <a className="ov-btn ov-btn-outline" style={{ flex: 1, textDecoration: "none" }} href={detail.routeUrl} target="_blank" rel="noopener noreferrer">Route</a>
          )}
        </div>
      )}
    </aside>
  );
}
