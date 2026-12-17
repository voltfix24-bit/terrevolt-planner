# Roadmap

## Overzicht — opdrachtgeverkleur en kluslabels
- [x] Altijd korte kluslabels, gedeeld kleurenpalet en duidelijke concept/extern-legenda
- [x] Selectie tussen monteurs en projecten koppelen, opdrachtgeverwerk uitlichten
- [x] Tests en alleen-lezen browsercontrole (296 tests; labels, linkerrand, wederzijdse selectie en Van Gelder-kleur gecontroleerd; geen planningswijzigingen)

## Overzicht (desktop) — nieuwe interface
- [x] Fase 1: eigen kleuren licht/donker, kop met periodeknoppen (3 wkn, 11 wkn, Kwartaal, Jaar), KPI-tegels, meldingen en monteur-tijdlijn met weekendkolom
- [x] Fase 2: projectensectie met opdrachtgeverrijen, dagbelasting, statuspillen, gevulde/gestippelde/conflictblokken en activiteitregels met avatars
- [x] Fase 3: alleen-lezen detailpaneel (sluitbaar), legenda, opdrachtgeverchips en afwerking
- [x] Pure tests voor geometrie, labels, kleuren en tegels; volledige suite en browsercontrole met echte data, alleen lezen (296 tests; 1440/1600px licht en donker; links/rechts 0px verschil bij 57 projecten, ook met ingeklapte projectkolom; slepen tot en met de bevestiging en daar geannuleerd; geen schrijfverzoeken)
- [ ] Open, wacht op keuze: afwezigheidsband in de monteurrij verschijnt niet (bestaande weeksleutel zonder jaar); menubalk links navy in licht thema vraagt een wijziging buiten deze pagina

## Projecten — volledige planning laden
- [x] Alle projecten, opdrachtgevers, weken, activiteiten en gekleurde cellen deterministisch gepagineerd laden
- [x] Alleen volledige snapshots publiceren, met Nederlandse foutmelding en opnieuw proberen zonder valse lege planning
- [x] Gerichte regressietests, volledige suite, automatische build en synthetische desktop-QA (285 tests; >1000 weken/activiteiten/cellen, latere-paginafout en retry, benoemde cases en echte lege records; bestaande 7/28-daagse groepering behouden; login en REST volledig gesimuleerd, geen database of hoofdversie geraakt)

## Overzicht — subtiele NetCare N
- [x] Alleen expliciete NetCare-activiteiten als unieke project/datum-markering, zonder gegevenswijzigingen
- [x] Exacte datums/niveaus in projectrijen, ingeklapte groepen en bestaande mobiele dagkaarten
- [x] Gerichte regressietests, volledige suite, typecheck/build en browser-QA op /overzicht (282 tests; desktop 1280×1800 en mobiel 390×844 met tijdelijke netwerkfixtures, >1000 rijen en cap 137; 25/26 februari en aparte locaties 7 april inclusief inklappen; echte brongegevens uitsluitend gelezen, betrokken cases ontbreken in dit draft; week-/maandaggregatie pure tests omdat bestaande zoomkeuze niet zichtbaar is)

## Overzicht — volledig en veilig laden
- [x] Deterministische paginering en complete snapshots zonder gegevenswijzigingen
- [x] Foutmelding, herladen en geïsoleerde jaar-/focuslezingen
- [x] Synthetische regressietests, browserfixture en typecheck/build (274 tests geslaagd; volledige build en automatische typecheck OK; >1000 weken/taken/cellen/ploegkoppelingen, lagere servercap, eerste/tweede-paginafout, focus/retry, accountscheiding, post-edit refresh en ISO-jaargrens gecontroleerd; browser uitsluitend netwerkfixtures, geen datawrites)
- [x] Per-case Plannen alleen read-only geïnspecteerd: weken/taken per project gefilterd, cellen/ploegen per week-/cel-id, nog zonder paginering; theoretisch cap-risico bij >1000 per case, geen bewezen verlies in deze route; niet gewijzigd of geopend vanwege bestaande schrijfhandelingen bij laden

## Desktop Gantt — opdrachtgevergroepen
- [x] Automatische groepering, projecttellers en bewaarde klapproepen
- [x] Gelijk geschakelde linkerrijden en Gantt-planning met samenvattende groepsbalken
- [x] Uniforme uitlijning zonder herhaalde opdrachtgeversnamen
- [x] Pure regressietests, volledige tests, build en desktop browser-QA (264 tests; typecheck/build OK; echte data op 2538px en 1440px: 6 groepen, 56 uitgelijnde projecten, persistentie na reload, samenvattende balken, werkzaamheden en smalle projectkolom gecontroleerd; code-review schoon)

## Jaarwisseling planningoverzicht
- [x] Doorlopende ISO-weken met het juiste jaar voor datums, planning en capaciteit
- [x] Regressietests en browsercontrole van week 53 naar week 1 (245 tests geslaagd; automatische build OK; echte desktopweergave: 1 januari alleen in week 53, week 1 begint 4 januari 2027; geen paginafouten)

## Desktop Gantt — chronologische volgorde en logo
- [x] Pure exportsortering binnen bestaande opdrachtgevergroepen
- [x] Bestaand TerreVolt-beeldmerk in iedere printheader
- [x] Regressietests, volledige tests en echte desktop-printpreview QA (242 tests; automatische typecheck/build OK; van Gelder week 40–49 in Chromium light/dark en WebKit: chronologisch, 4 A3-pagina's, logo op iedere pagina, header 68px ongewijzigd, uitsluitend van Gelder)

## Mobiele signalen en visuele inhoud — fase 3
- [x] Uitzonderingenbalk, eigen amber afwezigheidssignaal en activiteitcellen
- [x] Gedeelde dagkop, conceptbadge en conceptmandagen
- [x] Vrij-op-dagfilter, eerlijke capaciteit en vrije ruimte komende weken
- [x] Latente overlap on hold, case-context en week-/dagovergangen
- [x] Pure regressietests, volledige tests en QA op 360/390px en desktop (235 tests; automatische typecheck/build OK; uitzonderingen met tijdelijke browserfixtures, tikdoelen en on-hold-detail gecontroleerd zonder opgeslagen data te wijzigen)

- [x] Build client-safe external/internal Gantt export selection.
- [x] Replace the compact print popover with a responsive export dialog.
- [x] Add deterministic A3 week and row pagination with explicit page numbers.
- [x] Add printable day dates, opdrachtgever grouping and monteur name legends.
- [x] Show opdrachtgever subtly in expanded overview project rows.
- [x] Add focused unit tests and verify desktop/mobile UI, typecheck and build.
- [x] Add mobile bottom navigation and safe-area spacing.
- [x] Build mobile Today, Cases, global Planning, case-detail and Capacity read views.
- [x] Guard planning drag/fill/week mutations and replace the mobile editor with a read-only route.
- [x] Add mobile aggregation tests and run mobile/desktop QA.
- [x] Align mobile capacity with werkdagen, afwezigheid and feestdagen, then revalidate mobile views.

## Mobiel ronde 2
- [x] Read-only consistentie (geen Undo, sidebar zonder beheer, beheerroutes desktop-only)
- [x] /plannen?project= context + doelweek
- [x] Case-detail: unieke werkdagen, dagblokken, week-accordion
- [x] Capaciteit: plannedAvailable/free, onbeschikbaar ingepland, conflicten
- [x] Vandaag: dynamische titel, dag-capaciteit, weekcontext
- [x] Per monteur-weergave
- [x] Swipe dagen/weken
- [x] Gedeelde cache + "Bijgewerkt" + vernieuwen
- [x] PWA (manifest, iconen, guarded service worker zonder datacache)
- [x] Cases: filters wissen, volgende/afgelopen datum

## Compacte mobiele weekkalenders
- [x] Centrale actieve planningfilter en geblokkeerde on-hold context
- [x] Compacte casekalender en monteurkalender met uitklapdetails
- [x] Capaciteit standaard weekkalender; komende weken behouden
- [x] Vandaag en case-detail consequent on-hold behandelen
- [x] Regressietests en mobiele/desktop browsercontrole

## Mobiele UX-audit verbeterronde
- [x] Vandaag: eerstvolgende actieve planning (?week=)
- [x] Case-context zonder planning, on-hold detail opgeschoond
- [x] Dagcellen: 11px, operationele kleuren + legenda
- [x] Eenheden monteurs/mandagen, mobiele labels Vandaag/Cases/Planning/Capaciteit
- [x] Mobiele Cases-lijst met zoeken en inklapbare filters
- [x] Vrije monteurs gebundeld, secties in Capaciteit, monteurzoek
- [x] Sticky weekbalk met actualiteit; Komende weken -> weekkalender

## Mobiele betrouwbaarheid — fase 1
- [x] Gedeelde foutgate en actualiteit in mobiele topbar
- [x] Ondubbelzinnige beschikbaarheid en contrastrijke teksttokens
- [x] Synchrone mobiele detectie, titels/zoeken en Cases-secties
- [x] Licht manifest, architectuurregels, volledige tests en mobiele QA

## Mobiele structuur en navigatie — fase 2
- [x] Signaaltokens met opacity-ondersteuning
- [x] Planning alleen per case, gedeelde week en URL-staat
- [x] Accountpaneel en contextbewuste terugnavigatie
- [x] Kruislinks, monteurfocus en geordend case-detail
- [x] Vandaag: komende week in weekend, cases eerst en vrije namen
- [x] Pure helpertests, volledige tests en mobiele/desktop QA (215 tests; automatische typecheck/build OK; 390×844 zonder overflow; amber rand en heen/terug-context gecontroleerd)
