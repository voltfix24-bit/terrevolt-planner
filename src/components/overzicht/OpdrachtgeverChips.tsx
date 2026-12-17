export interface OpdrachtgeverChip { id: string; naam: string; kleur: string; aantal: number; gepland: number }

/** Zet alleen het bestaande opdrachtgeverfilter; geen eigen filterlogica. */
export function OpdrachtgeverChips({ chips, actiefId, onKies }: { chips: OpdrachtgeverChip[]; actiefId: string; onKies: (id: string) => void }) {
  return (
    <section aria-label="Opdrachtgevers" style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
      <button type="button" className="ov-chip" aria-pressed={actiefId === ""} onClick={() => onKies("")}>Alle projecten</button>
      {chips.map((c) => (
        <button key={c.id} type="button" className="ov-chip" aria-pressed={actiefId === c.id} onClick={() => onKies(actiefId === c.id ? "" : c.id)}>
          <span className="ov-dot" style={{ width: 8, height: 8, background: c.kleur }} />
          {c.naam} · {c.aantal}
          {c.gepland > 0 && c.gepland !== c.aantal && <span style={{ color: "var(--ov-text3)" }}>({c.gepland} gepland)</span>}
        </button>
      ))}
    </section>
  );
}
