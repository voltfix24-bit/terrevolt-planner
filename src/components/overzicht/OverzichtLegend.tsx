export function OverzichtLegend({ opdrachtgevers }: { opdrachtgevers: { naam: string; kleur: string }[] }) {
  const item = { display: "flex", alignItems: "center", gap: 6 } as const;
  return (
    <div
      data-testid="overzicht-legenda"
      style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 18px", paddingTop: 12, marginTop: 12, borderTop: "1px solid var(--ov-line)", fontSize: 12, color: "var(--ov-text3)" }}
    >
      {opdrachtgevers.map((o) => (
        <span key={o.naam} style={item}><span className="ov-dot" style={{ width: 8, height: 8, background: o.kleur }} />{o.naam}</span>
      ))}
      <span style={item}><span style={{ width: 18, height: 10, borderRadius: 4, background: "rgb(var(--fg-rgb) / 0.18)" }} />met monteur</span>
      <span style={item}><span style={{ width: 18, height: 10, borderRadius: 4, border: "1px solid var(--ov-text3)" }} />zonder monteur / extern (ongevuld)</span>
      <span style={item}><span style={{ width: 18, height: 10, borderRadius: 4, border: "1px dashed var(--ov-text3)" }} />concept / nog niet definitief</span>
      <span style={item}><span style={{ width: 18, height: 10, borderRadius: 4, border: "2px solid var(--ov-conflict)" }} />dubbel gepland / conflict</span>
      <span style={item}><span style={{ width: 18, height: 10, borderRadius: 4, border: "1px solid rgb(245 180 0 / 0.6)", background: "repeating-linear-gradient(135deg, rgb(245 180 0 / 0.35) 0 3px, transparent 3px 6px)" }} />afwezig</span>
      <span style={{ marginLeft: "auto" }}>Weekenden ingeklapt · klik op een blok voor details · dubbelklik of klik op de projectnaam opent het project</span>
    </div>
  );
}
