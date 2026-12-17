export interface OverzichtKpiData {
  bezetting: { pct: number; gepland: number; totaal: number };
  dubbel: { aantal: number; tekst: string };
  vrij: { totaal: number; tekst: string };
  projecten: { aantal: number; metMonteurs: number; perOpdrachtgever: { naam: string; kleur: string; aantal: number }[] };
}

export function OverzichtKpis({ data, onToonEersteConflict }: { data: OverzichtKpiData; onToonEersteConflict: () => void }) {
  const { bezetting, dubbel, vrij, projecten } = data;
  const heeftConflict = dubbel.aantal > 0;
  return (
    <section aria-label="Wat vraagt aandacht" className="ov-kpis">
      <div className="ov-kpi" data-testid="kpi-bezetting">
        <div className="ov-kpi-label">Bezetting</div>
        <div className="ov-kpi-row">
          <span className="ov-kpi-num">{bezetting.pct}%</span>
          <span className="ov-kpi-sub">{bezetting.gepland} van {bezetting.totaal} mandagen</span>
        </div>
        <div style={{ height: 6, borderRadius: 3, background: "var(--ov-track)", marginTop: 10, overflow: "hidden" }}>
          <div style={{ height: 6, width: `${Math.min(100, bezetting.pct)}%`, background: "var(--ov-primary)" }} />
        </div>
      </div>
      <div className={`ov-kpi${heeftConflict ? " ov-kpi-conflict" : ""}`} data-testid="kpi-dubbel">
        <div className="ov-kpi-label">Dubbel gepland</div>
        <div className="ov-kpi-row">
          <span className="ov-kpi-num" style={{ color: heeftConflict ? "var(--ov-conflict-text)" : "var(--ov-ok-text)" }}>{dubbel.aantal}</span>
          <span className="ov-kpi-sub">{dubbel.aantal === 1 ? "monteur" : "monteurs"}</span>
        </div>
        <button type="button" className="ov-kpi-link" disabled={!heeftConflict} onClick={onToonEersteConflict}>
          {heeftConflict ? dubbel.tekst : "Geen conflicten"}
        </button>
      </div>
      <div className="ov-kpi" data-testid="kpi-vrij">
        <div className="ov-kpi-label">Vrije capaciteit</div>
        <div className="ov-kpi-row">
          <span className="ov-kpi-num">{vrij.totaal}</span>
          <span className="ov-kpi-sub">mandagen</span>
        </div>
        <div className="ov-kpi-text">{vrij.tekst}</div>
      </div>
      <div className="ov-kpi" data-testid="kpi-projecten">
        <div className="ov-kpi-label">Projecten in beeld</div>
        <div className="ov-kpi-row">
          <span className="ov-kpi-num">{projecten.aantal}</span>
          <span className="ov-kpi-sub">waarvan {projecten.metMonteurs} met monteurs</span>
        </div>
        <div className="ov-kpi-text" style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px" }}>
          {projecten.perOpdrachtgever.map((o) => (
            <span key={o.naam} style={{ whiteSpace: "nowrap" }}>
              <span className="ov-dot" style={{ width: 8, height: 8, background: o.kleur, marginRight: 6 }} />
              {o.naam} {o.aantal}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
