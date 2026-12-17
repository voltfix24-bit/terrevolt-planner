# Overzicht (desktop): nieuwe interface, alle functies blijven

## Doel
De desktop-Overzichtpagina krijgt het uiterlijk van het aangeleverde ontwerp (kop, vier KPI-tegels, tijdlijnkaart met monteurs en projecten, detailpaneel, filterchips). Gegevens, berekeningen, opslag en gedrag blijven zoals ze nu zijn.

## Vaste regels
- Geen databasewijzigingen (geen migraties, tabellen, kolommen, RLS, functies).
- Bestaande state, hooks en handlers blijven de bron; alleen JSX en styling veranderen.
- Nieuwe cijfers (tegels, detailpaneel, dagbelasting) komen uit gegevens die de pagina al heeft.
- Niet aangeraakt: mobiel, Plannen, Projecten, Capaciteit, Activiteiten, Instellingen, `AppSidebar`, de globale variabelen in `index.css`.
- Testen is alleen kijken: geen testaccounts, geen wijzigingen in planningsdata.
- Alle bestaande tests blijven groen.

## Fasering

### Fase 1 — thema, kop, KPI-tegels, monteur-tijdlijn
- Wrapper `.overzicht-v2` met eigen kleurvariabelen, lichte en donkere set volgens `data-theme` / `.dark`.
- Lettertypes Plus Jakarta Sans en IBM Plex Mono, alleen binnen de wrapper.
- Kop: titel, periodetekst, periodegroep (3 wkn · 11 wkn · Kwartaal · Jaar), ‹‹ ‹ Vandaag › ››, Filter, Gantt printen, Inplannen (naar `/plannen`).
- Vier tegels: Bezetting, Dubbel gepland, Vrije capaciteit, Projecten in beeld.
- Meldingen (verlofconflict, planning-range met `PlanningCleanupButton`) als inklapbare balken boven de tijdlijn.
- Tijdlijnkaart: weekkop "Week 2 11–15 jan" met dagen, weekend als smalle kolom, monteurrijen met avatar, naam, AVP/VOP, bezettingsbalkje en "x/y d", blokken in opdrachtgeverkleur met stip en label, rode rand en "!" bij conflict.
- Nieuwe zoom 3 wkn.

### Fase 2 — projectensectie
- Kopregel "PROJECTEN n" met Alles uitklappen / Alles inklappen.
- Opdrachtgeverrij: chevron, stip, naam, statussamenvatting, belastingsbalkje met aantal per dag; ingeklapt blijft de samenvattende balk.
- Projectregel: casenummer mono, statuspil, naam op 2 regels, meta (GSU→GEU, bouwkundig, asbest), oogje, sleepgreep.
- Blokken: gevuld met monteur, gestippeld zonder monteur/extern, rood bij conflict; NetCare-markering blijft.
- Activiteitregels met avatars per dag (bij meer dan 2: eerste plus "+n"), rood bij conflict.

### Fase 3 — detailpaneel, legenda, chips, afwerking
- Detailpaneel rechts (300–360 px), alleen-lezen: datums, titel, opdrachtgever · case · status, conflictbox met "Vrij in die periode", monteurs op de klus, Open project, Route.
- Klik = selecteren, dubbelklik = project openen, slepen = slepen.
- Legenda onderaan de kaart, filterchips per opdrachtgever onder de pagina.
- Licht/donker nalopen, klikdoelen ≥ 32 px, hoofdknoppen 40–44 px, toetsenbordfocus.

## Checklist: waar komt wat

| Functie | Plek in de nieuwe interface |
|---|---|
| ‹‹ ‹ › ›› en Vandaag | Kop rechts, naast de periodegroep; zelfde handlers |
| Horizontaal scrollen, zwevende week-scrollknoppen | In de tijdlijnkaart, links/rechts over het raster |
| 3 wkn / 11 wkn / Kwartaal / Jaar | Eén knopgroep in de kop; 11 wkn is standaard |
| Meer weken / projectkolom in- en uitklappen | Knop in de kolomkop "Monteur" van de kaart |
| Teamcapaciteit "x% CAP." | Tegel Bezetting (percentage, "x van y mandagen", balk) |
| Verlofconflict- en range-waarschuwing + `PlanningCleanupButton` | Inklapbare meldingen tussen tegels en kaart |
| Conflictmarkering in cellen (dubbel, verlof, vrije dag) | Rode rand + "!" op blok/cel; tooltip met reden blijft |
| Monteurgroepen inklapbaar | Groepskop MEDEWERKERS / SCHAKELMONTEURS / MONTAGEMONTEURS met chevron |
| AVP/VOP, "Xd vrij", afwezigheid, feestdagen, tooltips, "+N meer" | Monteurrij: badge en "x/y d" onder de naam, "Xd vrij" in tooltip; afwezigheid/feestdag als gearceerde band in het raster |
| Projectensectie inklapbaar | Chevron voor "PROJECTEN n" |
| Opdrachtgevergroepen inklapbaar (onthouden) | Opdrachtgeverrij; zelfde opslag |
| Alles uitklappen / Alles inklappen | Naast "PROJECTEN n" |
| Uitklappen naar activiteiten met monteurs per dag | Chevron op de projectregel; avatars per dag |
| Project verbergen / verborgen tonen | Oogje op de projectregel (bij hover/focus), schakelaar in Filter |
| Handmatige volgorde slepen en resetten | Sleepgreep op de projectregel; "Volgorde resetten" naast Alles inklappen |
| GSU→GEU, bouwkundig, asbest | Metaregel onder de projectnaam |
| NetCare-markering | Ongewijzigde marker op project- en groepsrij |
| Status | Statuspil naast het casenummer |
| Balken slepen (Maand) met bevestiging en audit | Op projectblokken in 3 wkn en 11 wkn; zelfde bevestiging en audit |
| Filterpaneel | Knop Filter in de kop, paneel onder de kop |
| Doorklikken naar Plannen / concept | Projectnaam links, dubbelklik op blok, "Open project" in paneel |
| Gantt printen | Secundaire knop in de kop; menu en export ongewijzigd |
| Ongedaan maken | Blijft op de huidige plek en werking |
| Laden en fout met "Opnieuw proberen" | In de nieuwe stijl, zelfde status en knop |
| Licht en donker | Twee variabelensets op de wrapper |

## Bestanden
- `src/pages/Overzicht.tsx` — JSX en styling; state, effecten en handlers blijven hier en ongewijzigd.
- Nieuw `src/pages/overzicht-v2.css` — variabelen en klassen onder `.overzicht-v2`.
- Nieuw `src/components/overzicht/`: `OverzichtHeader`, `OverzichtKpis`, `OverzichtDetailPanel`, `OverzichtLegend`, `OpdrachtgeverChips`, `Avatar` — alleen weergave, krijgen waarden en handlers als props.
- Nieuw `src/lib/overview-v2.ts` + test — pure afleidingen: initialen, bloklabel, opdrachtgeverkleur, tegelcijfers, dagbelasting, weekend-geometrie.
- `index.html` — twee lettertypes toevoegen.
- `src/lib/overview-data.ts` — alleen als keuze 1 hieronder wordt goedgekeurd.
- `AGENTS.md`, `roadmap.md`, memory — afspraken en voortgang bijwerken.

## Keuzes om te bevestigen
1. **Adres voor label en Route.** De pagina laadt nu alleen de projectnaam (bijv. "Lammerenhof 14 - Zevenaar"); straat, postcode en plaats staan wel in de projecten (plaats bij 48 van 55, straat bij 34 van 55) maar worden niet opgehaald. Voorstel: deze drie velden toevoegen aan de bestaande projectenvraag (geen nieuwe vraag, geen databasewijziging). Zonder akkoord: label en Route op basis van de projectnaam.
2. **Opdrachtgeverkleur.** In de gegevens staat geen kleur per opdrachtgever. De vijf opgegeven kleuren worden op naam gekoppeld; een nieuwe opdrachtgever krijgt automatisch een vaste kleur uit een reservepalet.
3. **11 wkn.** Blijft de huidige automatische breedte: het aantal weken volgt de schermbreedte (4–26), ook als de knop "11 wkn" heet. Het detailpaneel neemt 300–360 px; het krijgt een sluitkruisje zodat de tijdlijn de volle breedte kan gebruiken.
4. **Statussen "In uitvoering" en "Afgerond"** staan niet in het ontwerp: In uitvoering krijgt de groene pil, Afgerond een neutrale grijze.
5. **Tegel Dubbel gepland** telt monteurs met dubbele planning; verlof- en vrije-dagconflicten blijven in de melding en in de cellen.
6. **Bij een niet-doorklikbaar tijdvak** (Kwartaal/Jaar) toont het paneel de periode van het vakje.

## Technische details
- **3 wkn**: zelfde `maand`-schaal en slotopbouw, met een vast aantal van 3 weken en een celbreedte die het raster vult; een weergavekeuze naast `scale`, geen nieuwe datalogica. Slepen werkt daardoor ook in 3 wkn.
- **Weekendkolom**: 10 px tussen weken. Posities en de omrekening van sleepafstand naar werkdagen gaan via één pure, geteste helper; `shiftDay`, bevestiging en audit krijgen hetzelfde aantal dagen als nu.
- **Bezetting**: de bestaande `teamCapPct`-berekening levert naast het percentage ook teller en noemer; formule ongewijzigd.
- **Dubbel gepland / detailpaneel**: uit `monteurSlotDubbel`, `dayConflictReasons`, `monteurDayProjects`, `onHoldCelIds`; "Vrij in die periode" uit `monteurSlotProjects` en afwezigheid.
- **Vrije capaciteit**: uit `monteurVrijeDagen`. **Projecten in beeld / chips**: uit `visibleProjecten`, `groupedProjecten`, `projectSlotsFilled`; chips zetten `filterOpdrachtgeverId`.
- **Gedeelde rijreeks** `projectDisplayItems` blijft de enige bron voor linker- en rechterzijde.
- **Route**: opent `https://www.google.com/maps/dir/?api=1&destination=…` in een nieuw tabblad.
- **Selectie**: één nieuwe UI-state `selectedBlock` (monteur/project + dagbereik); wijzigt niets in de planning.

## Controle per fase
- Nieuwe tests voor de pure helpers; volledige testsuite en build groen.
- Browsercontrole op `/overzicht` (1440 en 2538 px, licht en donker), alleen lezen: elk punt van de checklist nalopen, links en rechts uitgelijnd, geen paginafouten. Slepen-met-bevestiging wordt tot en met de bevestigingsvraag gecontroleerd en daar geannuleerd.
