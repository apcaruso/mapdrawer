# Roadmap del fork: da generatore a strumento di disegno

## Visione

- L'app si apre su una mappa **vuota, solo oceano**.
- Si **disegna** tutto: terra, rilievi, laghi, fiumi, biomi, stati e province, città, strade, etichette, marker.
- Lo strumento attivo è sempre visibile, si cambia con un tasto, il risultato si vede subito, ogni azione si annulla con Ctrl+Z.
  Nessuna "modalità" che spegne i layer o rigenera dati.
- I generatori procedurali restano, ma come **assistenti**: si lanciano su richiesta, su un'area o una selezione
  ("genera fiumi qui", "riempi di villaggi questo stato", "suggerisci un nome"), e rispettano ciò che è stato disegnato.

---

## Avanzamento

| Step | Stato | Note |
| --- | --- | --- |
| 0 — Setup e baseline | ✅ | Niente repo GitHub (scelta dell'utente). Baseline in `perf-baseline.json`, sonda in `scripts/perf-probe.mjs` |
| 1 — Mondo vuoto | ✅ | Vedi sotto |
| 2 — ToolManager, palette, storia globale | ✅ | Vedi sotto. Barra opzioni contestuale rinviata allo Step 3, ispettore allo Step 6 |
| 3 — Terreno live | ✅ | Vedi sotto |
| 4 — Mappa fisica | ✅ | Vedi sotto |
| 5 — Mappa politica | ✅ | Vedi sotto |
| 6 — Città, strade, etichette, marker | ✅ | Vedi sotto |
| 7 — Fluidità | ✅ | Vedi sotto |
| 7.1 — Correzioni dalla prova d'uso | ✅ | Disegnare le nazioni e cambiare vista. Vedi sotto |
| 8 — Generatori come assistenti | ❌ scartato | Decisione dell'utente: è uno strumento per disegnare, la generazione non serve |
| 9 — Rifinitura | in corso | Priorità: workflow fluido e nessun bug invalidante. Vedi sotto |
| 10 — Zoom continuo fino alle città | fatto | Fasi 0 e 1 fatte: misure su mappa popolata e tratti proporzionali alla modifica. Fase 2 fatta: motore a tasselli, con mare, terre, altimetria, costa, confini, rilievo, fiumi e strade, e zoom fluido, che durante il gesto scala la mappa già disegnata senza ricalcolare i livelli della pagina; lo spostamento prepara in anticipo ciò che sta per entrare nella vista. Fase 3 fatta: zoom continuo fino a un metro per pixel, con icone, nomi e tratti fermi sullo schermo. Fase 4 fatta: costa, laghi e fiumi che si fanno più fini da vicino, e tra una città e l'altra boschi, campi, villaggi e rilievo ombreggiato. Fase 5 fatta: ogni città ha la sua pianta sulla mappa, fino alle singole case, al posto del riquadro di Watabou. Fase 6 fatta: quartieri, vie, mura ed edifici notevoli si disegnano a mano, e il resto della città si dispone attorno. Poi un motore solo: tutta la mappa su un'unica superficie della scheda grafica, e le montagne mostrate dal rilievo del terreno invece che da disegnini. Vedi sotto |

Lingua dell'interfaccia: **inglese**. Moduli nascosti: economia (beni, mercati, produzione, commercio), militare, journeys.

### Cosa fa lo Step 1

- `options.map.graph.stable` (opzionale, salvato nel `.map`): `Pack.generate()` tiene ogni cella della griglia 1:1.
- `src/generators/blank-world.ts`: `BlankWorldPipeline` (oceano piatto a `h = 10`, clima, biomi, collezioni vuote,
  catalogo dei beni conservato).
- `src/components/blank-map.ts`: `newBlankMap(request)` e l'avvio `blankMapOnLoad()`.
  Default: 30.000 celle, zona "Northern temperate".
- `options.app.onLoad` accetta `"blank"` (nuovo default). `"lastSaved"` senza mappa salvata ripiega sulla mappa vuota.
- `src/controllers/new-map-dialog.ts`: F2, i pulsanti "New Map" e l'omnibar aprono un dialog Blank ocean / Random world / Load.
  Il link con `?seed=` genera ancora la mappa casuale.
- `src/components/hidden-modules.ts`: toglie layer, preset, pulsanti, comandi e scorciatoie dei moduli nascosti.
  Il codice e i dati restano, quindi le mappe casuali e i file `.map` sono invariati.
- Test: `blank-world.test.ts` (grafo stabile e pipeline). `test-setup.ts` ha uno storage in memoria per Node ≥ 25.
- Fix: Charts Overview non disegna più grafici NaN quando non ci sono dati.

### Cosa fa lo Step 2

- **`src/components/undo-history.ts` (`UndoHistory`)**: storia globale.
  - Ogni azione dichiara i domini che tocca: array per cella come `cells.state`, oppure collezioni come `states`
    o `burgs` nello stesso JSON del `.map`.
  - La storia conserva solo le differenze, fino a 100 passi o 64 MB.
  - Prima di annullare controlla che la mappa sia ancora quella lasciata dal passo. Se nel frattempo qualcosa l'ha
    modificata fuori dalla storia (un editor, una rigenerazione), rifiuta l'annullamento e lo dice, invece di
    corrompere i dati.
  - Si azzera quando cambia il mondo (nuova mappa o caricamento).
- **`src/components/tools/tool-manager.ts` (`ToolManager`)**: un solo strumento attivo, con Select come base.
  I cambi avvengono in fila, e uno strumento che si chiude da solo (dialog chiuso) torna a Select.
- **`src/components/tools/drawing-tools.ts`**: gli strumenti, come adattatori sugli editor esistenti.

  | Gruppo | Strumenti |
  | --- | --- |
  | Selezione | Select |
  | Politica | States, Provinces, Cultures, Religions (pittura) |
  | Natura | Biomes, River |
  | Luoghi | Burg, Route, Label, Marker |

  Gli strumenti di piazzamento restano attivi finché non se ne sceglie un altro.
- **`src/components/tools/tool-palette.ts`**: la palette fissa a sinistra, con Annulla e Ripeti.
  I comandi Tools/omnibar "Add burg/label/marker/route" e "Draw river" ora attivano lo strumento corrispondente.
- **PaintEditor**: chiudere il dialog o cambiare strumento **applica** (Cancel scarta). L'applicazione diventa un passo
  della storia. Gli editor espongono `paint(onClose)`, così la pittura si apre anche senza il loro dialog.
- **Creatori** di città, etichette e marker: `addAt(point)` riusabile. Città, etichette, marker, rotte e fiumi creati
  finiscono nella storia.
- **Tastiera**:

  | Tasti | Azione |
  | --- | --- |
  | V S P C R G W U O T K | Strumenti |
  | Alt + lettera | Mostra o nasconde un layer (prima bastava la lettera) |
  | Ctrl/Cmd + Z | Annulla: prima il passo interno dello strumento (l'ultima pennellata), poi la storia globale |
  | Ctrl/Cmd + Shift + Z, Ctrl + Y | Ripeti |
  | Esc | Select |
- **Test**: `undo-history.test.ts` e `tool-manager.test.ts`.
  L'e2e `lakes-layer` è stato aggiornato ad Alt + Q.

**Limiti noti dello Step 2**
- Le modifiche fatte negli editor (rinomina, cancella, rigenera) non entrano ancora nella storia. Dopo una di queste
  modifiche, Annulla rifiuta i passi precedenti invece di romperli.
- (Risolto nello Step 5: su una mappa vuota gli stati si creano al volo dal pannello di pittura.)
- Il tipo di marker è quello già scelto nel Markers Overview.

### Cosa fa lo Step 3

- **`src/generators/terrain.ts` (`Terrain`)**: cambia le altezze sul posto, sul grafo stabile.
  - Le celle "ancorate" non possono finire sott'acqua: città e centri di stati, province, culture e religioni.
  - Ricostruisce isole, laghi e oceani conservandone nomi e note. Ogni nuova feature riceve un nome dal proprio seme.
  - Rimappa gli id delle feature in città (`feature`, `port`) e rotte.
  - Ricalcola temperatura e precipitazioni, e i biomi delle **sole celle toccate**: i biomi dipinti altrove restano.
  - Toglie stato, provincia, cultura, religione e popolazione alla terra sommersa.
  - `resync()` ricostruisce i dati derivati dopo un Annulla.
- **`src/controllers/terrain-tools.ts` (`TerrainTools`)**: gli strumenti.

  | Tasto | Strumento | Cosa fa |
  | --- | --- | --- |
  | B | Pennello terra | Trasforma l'acqua in pianura con una leggera variazione d'altezza |
  | E | Pennello mare | Sommerge la terra; dentro un continente crea laghi |
  | L | Lazo | Riempie di terra la forma chiusa disegnata; con Alt, o scegliendo Sea, la scava in mare |
  | H | Alza | Crea colline e montagne |
  | D | Abbassa | Abbassa il terreno |
  | F | Leviga | Ammorbidisce i pendii |

  - Durante il tratto c'è un'anteprima colorata per altezza. A fine tratto si ha un commit e **un passo di Annulla**.
  - Il bordo dei pennelli terra e mare ha un'irregolarità regolabile (rumore legato alle coordinate, quindi tratti
    vicini combaciano).
  - Alza, Abbassa e Leviga accendono il layer heightmap.
- **`src/components/tools/tool-options.ts`**: la barra opzioni in alto (dimensione, forza, irregolarità, terra/mare
  per il lazo). I tasti `[` `]` `+` `−` e Shift+trascina cambiano la dimensione del pennello.
- **Mappe casuali**: al primo strumento di terreno compare la proposta di conversione.
  - La conversione è un ricampionamento identico (`Resample.process`) sul grafo stabile, ad almeno 20k celle.
  - Stati, città, rotte, fiumi e il resto vengono portati sopra.
  - Non è annullabile, e il dialog lo dice.
- **Fix al ricampionamento**, utile anche per Transform e Submap: due città che finiscono nella stessa cella non vengono
  più cancellate, la seconda va nella cella di terra libera più vicina. Su una mappa casuale di prova si perdevano
  26 città su 736; ora nessuna.
- Il popup di aggiornamento dell'originale (novità, Discord, Patreon) è disattivato. Palette e barra opzioni si
  nascondono durante lo splash di caricamento.
- **Test**: `terrain.test.ts` (6 casi).

**Misure dello Step 3** (prova in Chromium headless: continente, 2 isole, lago, crinale e isola col lazo in 13 passi,
13 Annulla fino all'oceano vuoto, 13 Ripeti fino alla mappa identica)

| Celle | Commit di un tratto, frame incluso |
| --- | --- |
| 30k | 32–100 ms |
| 50k | 47–125 ms |

| Altro | Valore |
| --- | --- |
| Conversione di una mappa casuale da 10k | ~1,4 s |

I limiti dello Step 3 (fiumi che non seguono il terreno, rilievo fermo, nessuna catena montuosa) sono risolti nello
Step 4.

### Cosa fa lo Step 4

- **Fiume (W)**: si trascina dalla sorgente alla foce.
  - **`src/generators/drawn-rivers.ts` (`DrawnRivers`)** trasforma il tratto in una catena di celle adiacenti. Ogni cella
    è ancorata al passaggio del tratto, quindi il fiume segue la mano.
  - Il fiume parte sulla terra, si ferma alla prima cella d'acqua (la foce) o al primo fiume incontrato (diventa
    affluente) e taglia i cappi.
  - Un tratto rilasciato fino a 3 celle prima di un fiume o della costa viene **agganciato** e arriva fin lì.
  - La portata cresce verso valle, quindi il fiume si allarga. La larghezza è regolabile dalla barra opzioni.
  - Gli ancoraggi diventano i punti di controllo dell'editor dei fiumi già esistente.
- **Fiumi che seguono il terreno**: `DrawnRivers.trimDrowned()` gira a ogni modifica della costa.
  - Un fiume finisce alla prima cella sommersa e parte dalla prima cella di terra, se la sorgente è affondata.
  - Se gli restano meno di 2 celle di terra viene rimosso.
  - Una modifica lontana non lo tocca.
  - Fiumi e `cells.r` sono nei domini della storia, quindi Annulla li rimette com'erano.
- **Catena montuosa (M)**: si disegna la linea del crinale.
  - Il rilievo è massimo sulla linea, decresce lungo la larghezza, ha profilo frastagliato e si assottiglia alle
    estremità.
  - Forza = altezza, larghezza dalla barra opzioni. Sopra il mare crea un arco di isole.
- **Rilievo**: `Relief.regenerateCells(cells)` rigenera le icone **solo nelle celle modificate** dal terreno o
  attraversate da un nuovo fiume. Altrove le icone, anche quelle messe a mano, restano.
- **Icone di rilievo (I)**: apre l'editor del rilievo direttamente nel pennello di piazzamento.
- **`src/components/map-freehand.ts`**: il tratto a mano libera condiviso da lazo, catena montuosa e fiume, con
  Space+trascina per spostare la mappa.
- Icone della palette: Alza → freccia su, Catena montuosa → montagna.
- **Test**: `drawn-rivers.test.ts` (9 casi: tracciato, cappi, sorgente in mare, affluenti, aggancio, accorciamento,
  rimozione).

**Prova nel browser** su mappa vuota: continente, catena montuosa fino ad altezza 98, fiume dalle montagne al mare,
affluente agganciato. Risultati:
- 7600 icone di rilievo generate, nessuna sopra un fiume;
- una modifica lontana lascia i fiumi intatti;
- una baia scavata attraverso il fiume lo accorcia da 60 a 18 celle, e Annulla lo riporta a 60;
- l'editor dei fiumi si apre con i 60 punti di controllo.

Tempi di commit: catena montuosa 65 ms, fiume 15 ms.

**Limiti noti dello Step 4**
- Le icone piazzate a mano con l'editor del rilievo non entrano nella storia.
- I biomi "automatici da clima" su un'area sono rinviati agli assistenti (Step 8); i biomi si possono già dipingere.
- I ghiacci restano nell'editor esistente, senza uno strumento nella palette.

### Cosa fa lo Step 5

- **Pittura live**: per stati, province, culture, religioni e biomi ogni tratto viene applicato quando finisce ed è
  **un passo di Annulla**. Confini, etichette e statistiche si aggiornano a fine tratto. Non c'è più Apply/Cancel, solo
  Done.
- **Secchiello (Fill)**: un clic riempie l'area contigua dello stesso colore sulla stessa terra, per esempio un'isola
  intera. Alt+clic fa lo stesso con il pennello.
- **"+" (nuovo)** nel pannello: si clicca sulla mappa e si continua a dipingere con il nuovo elemento.
  - **stato**: la capitale è un borgo esistente o uno nuovo;
  - **provincia**: su terra di uno stato;
  - **cultura** e **religione**: il centro.
  - La creazione riusa la logica degli editor, estratta in `createStateAt` e `createProvinceAt`, oppure i generatori
    (`Cultures.add`, `Religions.add`). Ogni creazione è un passo di Annulla.
- **Rinomina inline** dell'elemento selezionato (per uno stato è il nome breve: la forma si aggiunge da sola; tolta nello
  Step 9).
- **Espandi**: ogni regione cresce nella terra libera che raggiunge prima, per la via più economica (bioma, rilievo).
  - Gli stati vanno nella terra neutrale, le culture nelle wildlands, le religioni nella terra senza religione, le
    province nella terra del proprio stato.
  - Non attraversa il mare. L'algoritmo è un Dijkstra multi-sorgente in `src/generators/region-growth.ts`.
- **Colori distinti**: i nuovi stati, culture e religioni ricevono il pastello della tavolozza più lontano da quelli in
  uso (`getDistinctColor`).
- **PaintEditor** ha nuove opzioni: `live`, `fill`, `create`, `rename`, `actions`. Senza di esse si comporta come
  prima, e i suoi 16 test restano validi.
- **Test**: `region-growth.test.ts` (3) e `colorUtils.test.ts` (3).

**Prova nel browser** su mappa vuota (continente e isola, 3 stati creati col "+", un tratto ciascuno, isola col
secchiello, poi Espandi):

| Azione | Tempo |
| --- | --- |
| Creare uno stato | 45–68 ms |
| Un tratto, confini ed etichette compresi | 31–48 ms |
| Secchiello sull'isola | 30 ms |
| Espandi su tutto il continente | ~135 ms |

- Nessuna cella neutrale rimasta.
- Rinomina e Annulla/Ripeti funzionano.
- Nessun errore.

**Limiti noti dello Step 5**
- Lo stato si crea dalla capitale; non c'è uno stato "senza capitale".
- "Genera province per uno stato" resta agli assistenti dello Step 8.
- La pittura delle zone resta nel vecchio modo (Apply/Cancel).

### Cosa fa lo Step 6

- **Città (U)**: un clic piazza la città, poi compare un **campo nome sulla mappa** con il nome proposto già
  selezionato. Invio o un altro clic confermano, Esc tiene la proposta.
  - Il tipo (town di default, oppure Auto, city, village…) si sceglie dalla barra opzioni.
  - Le strade automatiche verso la nuova città sono **spente** di default; "Roads" le riaccende.
- **Strada (O)**: si trascina lungo il percorso (`src/generators/drawn-routes.ts`).
  - Strade e sentieri restano sulla terra, le rotte marittime sull'acqua.
  - Un estremo disegnato vicino a una città (fino a 3 celle) la raggiunge.
  - Il tipo si sceglie tra i gruppi di strada.
- **Etichetta (T)**: un clic crea un'etichetta dritta, un trascinamento un'etichetta che **segue la curva** disegnata.
  - Il testo si scrive subito nel campo sulla mappa.
  - L'arco di un'etichetta dritta si adatta al testo.
- **Marker (K)**: il tipo si sceglie dal menu della barra opzioni, con l'icona.
- **Trascina per spostare**, nell'interazione di default (Select). Città, etichette di città, etichette libere e marker
  seguono il puntatore. Ogni spostamento è un passo di Annulla; un clic senza movimento apre ancora l'editor.
  `Burgs.relocate()` è ora condiviso con l'editor della città.
- **Rendering incrementale**: aggiungere o rinominare ridisegna la sola etichetta (`getLabelData` e `redrawLabel`),
  non tutte. `removeLabel` è disponibile.
- **Test**: `drawn-routes.test.ts` (4).

**Misure** (20 città di fila con clic reali, mappa casuale da circa 700 città)

| | Prima | Dopo |
| --- | --- | --- |
| Mediana per clic, frame incluso | 128 ms | 50 ms |
| Massimo per clic | 168 ms | 81 ms |

Del tempo JavaScript che resta, circa 16 ms sono la copia delle città per Annulla e 5 ms il ridisegno delle icone.

**Limiti noti dello Step 6**
- Nello stile di default una "town" è un puntino e il suo nome compare solo da zoom 2.
- Le città disegnate partono con popolazione minima, perché la terra disegnata non ha popolazione. Il calcolo della
  popolazione spetta agli assistenti (Step 8).
- Le etichette degli stati si spostano ancora dal loro editor.
- I nomi dei marker non si scrivono inline.

### Cosa fa lo Step 7

**Metodo.** Le misure vanno fatte con rasterizzazione GPU: `node scripts/perf-probe.mjs --gpu`, con Chrome for Testing in
`CHROMIUM_PATH`.
- La rasterizzazione software di Chromium headless gonfia i costi di disegno di molte volte e porta a conclusioni
  sbagliate.
- La fluidità si misura in **ms per aggiornamento della vista** (durata del gesto / passi) più i task lunghi. Gli fps
  ingannano, perché una pagina occupata mostra molti frame in cui non si è mosso nulla.

**Risultato di partenza (con GPU).**
- Una mappa con i layer di default si muove già a 60 fps.
- Lo scatto viene da due layer specifici, trovati spegnendone uno alla volta:
  - **Rilievo**: le ~7600 icone erano `<use>` di `<symbol>`, ognuna con la propria trasformazione e il proprio
    ritaglio. A **ogni** aggiornamento della pagina, anche un suggerimento al passaggio del mouse, Chrome doveva
    riorganizzarle tutte in livelli (*Layerize*): 180 ms per volta.
  - **Coordinate**: a ogni frame di spostamento il reticolo veniva ricalcolato per l'intera mappa e ricreato da zero
    (percorso e circa 190 etichette).

**Correzioni.**
- `draw-relief-icons.ts`: sullo schermo le icone visibili sono **un'unica immagine SVG**, nitida perché vettoriale.
  - Con l'editor del rilievo aperto (`setReliefEditing`) e nelle esportazioni (`renderTo`) restano elementi singoli.
  - La nuova immagine sostituisce la vecchia solo dopo il caricamento, quindi niente sfarfallii.
- `draw-coordinates.ts`: il reticolo si ricostruisce solo quando cambiano zoom, mappa o stile. Durante lo spostamento
  si muovono solo le due righe di etichette, con due trasformazioni.
- `scripts/perf-probe.mjs`: opzione `--gpu` e misura del movimento della mappa.
- Test: caso nuovo in `draw-coordinates.dom.test.ts`; quel file ora importa il modello delle opzioni e passa anche da
  solo.

**Misure** (ms per aggiornamento, GPU, mappa da 10k celle)

| Scenario | Prima | Dopo |
| --- | --- | --- |
| Mouse o spostamento a vista intera, con rilievo | 199 ms (187 task lunghi) | **17 ms (0)** |
| Spostamento a vista intera, 18 layer accesi | 57 ms | **17 ms** |
| Spostamento da zoomati, con coordinate | 80 ms (20 task lunghi) | **59 ms (0)** |
| Layer di default, tutti i gesti | 17–67 ms | invariato (già fluido) |

**Provato e scartato.**
- *Trasformazione CSS composta durante i gesti*: è un grande guadagno solo con rasterizzazione software. Con la GPU
  lo zoom diventa più lento (62 contro 23 ms), perché Chrome ridisegna comunque il layer quando la scala cambia.
- *Nascondere il rilievo durante i movimenti* (visibility o display): il costo non era il disegno durante il gesto
  ma la riorganizzazione dei livelli a ogni aggiornamento, risolta con l'immagine unica.
- *Rimandare i ridisegni a una pausa del gesto*: con frame lenti il timer scattava a metà gesto e innescava un circolo
  vizioso.

**Limiti noti dello Step 7**
- Su mappe pesanti (texture, heightmap e biomi con maschere, emblemi) lo spostamento da zoomati resta limitato dalla
  GPU, intorno ai 60 ms per aggiornamento. Il preset Performance "Speed" aiuta lo zoom indietro (102 → 67 ms).
- Un tratto di terreno su mappe da 50k celle costa ancora 50–125 ms. Servirebbe una marcatura incrementale delle
  feature, al posto di quella completa a ogni modifica della costa.
- I test DOM `draw-texture` e `label-groups` falliscono anche sul master originale in questo ambiente (manca il globale
  `options`): non sono stati toccati.

### Cosa fa lo Step 7.1 (correzioni dalla prova d'uso)

**Problemi segnalati.**
- *Disegnare le nazioni non funziona.* Con S e un trascinamento non succedeva nulla. La lista conteneva solo
  "Neutrals", già selezionato, e dipingere con Neutrals su terra neutrale non cambia nulla. Per creare uno stato
  bisognava trovare un piccolo "+" senza etichetta.
- *Non si capisce come passare dalla mappa fisica a quella politica.* Le viste esistevano solo come preset nella
  scheda Layers delle opzioni. La mappa vuota partiva con il preset politico, quindi la terra appena disegnata
  restava bianca.

**Correzioni nell'editor di pittura** (`paint-editor.ts`), valide per stati, province, culture e religioni.
- Se non esiste ancora nulla, l'editor parte in modalità **New**, con il suggerimento "No state yet: click on land…".
  - Un clic fonda lo stato.
  - Un **trascinamento** lo fonda dove inizia e dipinge subito la sua terra.
  - Se il fondatore rifiuta (ad esempio si parte dal mare), il tratto non dipinge.
- Il pulsante "+" è diventato **"+ New state"** (o province, culture, religion), accanto a Brush e Fill.
- All'apertura è selezionato un elemento vero, mai l'elemento che cancella (Neutrals, No zone…).
  - L'editor ricorda l'ultimo elemento usato per ciascun tipo, finché non si crea o carica un'altra mappa.
- La lista si rilegge dopo ogni annulla/ripeti: uno stato tolto da un annulla non resta selezionabile.
- Al passaggio del mouse:
  - sopra un elemento si vede il suo nome;
  - sopra terra libera, o in modalità New, resta visibile cosa fare, invece di "No assignment".

**Viste della mappa** (`map-views.ts`, `tools/view-switcher.ts`).
- In basso a sinistra c'è sempre la barra **Physical · Political · Provinces · Cultures · Religions · Biomes**.
  - Ogni vista è un insieme di layer.
  - Fiumi, laghi, città, strade, etichette e marker restano in tutte le viste.
- **La vista segue lo strumento.**
  - Gli strumenti del terreno portano a Physical.
  - States porta a Political, Provinces a Provinces, e così via.
  - Durante l'uso di uno strumento si può cambiare vista a mano: la scelta resta finché non si prende un altro
    strumento.
- La mappa vuota parte in vista Physical: la terra disegnata si vede subito colorata per altitudine.
- La vista politica non include il rilievo: le icone generate su tutta la terra coprivano i colori degli stati.

**Altre correzioni.**
- **Religioni.** Fondare una religione animista o non teista mandava in errore il generatore di nomi: la religione
  non ha divinità, ma il codice chiamava comunque `deity.split`. Era un bug del codice originale.
- **Religioni con lo strumento.** Dipingere religioni dalla palette disegnava i centri delle religioni, che
  appartengono all'editor, e andava in errore senza l'editor aperto.
- **Palette su schermi bassi.** La palette non esce più dallo schermo e non copre il pulsante delle opzioni: scorre
  invece di tagliarsi.
- **Menu principale.** Si apre accanto alla palette invece che sotto, e resta sopra la barra delle opzioni dello
  strumento quando la finestra è stretta. La palette pubblica il suo bordo destro in `--tool-palette-right`; anche la
  barra delle viste lo usa.
- **Test.** Nuovi `map-views.test.ts`, più cinque casi in `paint-editor.test.ts`. Due casi vecchi si aspettavano
  "Neutrals" selezionato all'apertura e sono stati aggiornati.

### Cosa fa lo Step 9 (in corso): prova d'uso completa

**Metodo.** Una sonda Playwright rifà un'intera sessione da utente nuovo, con screenshot a ogni passo:
- terreno: terra, mare, lasso, catena montuosa, alza, abbassa, ammorbidisci;
- natura: fiume, biomi, icone del rilievo;
- politica: stati, province, culture, religioni;
- luoghi: città, strade, etichette, marker;
- selezione degli elementi, viste, annulla/ripeti, nuova mappa.

Una seconda sonda incrocia gli strumenti: modifica la costa sopra dati politici, fa catene di annulla e selezioni.
Dopo ogni passo controlla che i dati restino coerenti: città su terra e nella loro cella, stati con capitale, niente
celle d'acqua con stato, fiumi e strade solo sul loro terreno.

**Trovato e corretto.**
- **Icone del rilievo (I).** Il pennello partiva senza icona e non piazzava nulla ("Please select an icon").
  - Inoltre, sulla terra disegnata le icone automatiche (foreste, erba) coprono tutto e la spaziatura vietava ogni
    nuova icona.
  - Ora parte con la prima icona del set, e l'icona dipinta sostituisce quelle diverse sotto il pennello.
  - Ogni tratto, aggiunta o rimozione, è un passo di Annulla.
- **Clic sulla mappa.** Dallo Step 7 il rilievo è un'unica immagine, che intercettava tutti i clic sulla terra.
  - I fiumi non erano più cliccabili, e qualunque clic apriva l'editor del rilievo.
  - Ora l'immagine lascia passare i clic. Un'icona si trova dai dati solo se sotto il puntatore non c'è altro da
    aprire.
- **Strade sul mare.** Abbassare la terra sotto una strada la lasciava sull'acqua. Ora la strada si spezza nei tratti
  rimasti sul suo terreno (`DrawnRoutes.trimDrowned`), come i fiumi. Lo stesso vale per le rotte marittime
  coperte da nuova terra.
  - I pennelli del terreno salvano nella storia anche la rete delle strade (`cells.routes`) e ridisegnano le strade.
- **Finestre sopra la palette.** L'editor delle città, quello del rilievo e gli altri editor originali si aprivano in
  alto a sinistra, coprendo gli strumenti. Ora una finestra che si apre sopra la palette si sposta accanto, dopo aver
  applicato la posizione ricordata.
- **Città invisibili.** Una "town" piazzata a vista intera non mostrava il nome: il gruppo lo mostra solo da zoom 2.
  Su una nuova mappa vuota i nomi di capitali, città e town si vedono dalla prima vista. Villaggi e borghi restano
  legati allo zoom.

- **Annulla che cancellava tutto.** Se la mappa non corrispondeva più all'ultimo passo, la storia veniva svuotata per
  intero. Bastava aprire l'editor degli stati, delle province, delle culture o delle religioni: ricontano le
  statistiche (area, celle, città, popolazione) dentro i dati.
  - Ora il confronto ignora quelle statistiche.
  - Una vera modifica fatta in un editor (rinomina, colore…) diventa un passo a sé, "Edits made in a dialog", e
    Ctrl+Z annulla prima quella, poi prosegue.
  - Ripeti, se la mappa è cambiata dopo un annulla, scarta solo il ramo da ripetere.
  - Eliminare con il tasto Canc (città, marker, etichette…) è un passo di Annulla vero, "Delete", in ordine
    cronologico.
- **Lavoro perso al riavvio.** L'app partiva sempre da una mappa vuota, e dopo 15 minuti il salvataggio automatico
  sovrascriveva l'ultima mappa salvata nel browser con quella vuota.
  - Ora all'avvio riapre l'ultima mappa salvata, e parte vuota solo se non ce n'è nessuna.
  - Le opzioni già salvate nel browser vengono migrate una volta sola. Una scelta esplicita di "Start a blank map"
    fatta dopo resta.
- **Salvare mentre si dipinge.** Con uno strumento di pittura attivo il salvataggio, anche quello automatico, era
  bloccato ("EDIT mode"). La pittura applica ogni tratto quando finisce, quindi ora si può salvare.
  - Salvare non chiude più lo strumento attivo.
  - Il pennello e le sovrimpressioni non finiscono più nel file.

- **Colore di stati, province, culture e religioni.** Nella finestra di pittura il riquadro del colore era disattivato.
  Ora un clic apre il selettore di colore e cambia il colore dell'elemento selezionato, con la mappa aggiornata a ogni
  scelta.
  - Tutte le scelte fatte in un'apertura del selettore sono un solo passo di Annulla. La storia ora sa unire i passi
    consecutivi con la stessa chiave (`merge`).
  - Esc chiude il selettore, che prima restava aperto e bloccava i clic.
- **Il nome di uno stato è quello che si scrive.** Cambiare il testo dell'etichetta e poi ridipingere riportava il nome
  vecchio con la forma, per esempio "Duchy of …": il tratto rifà l'etichetta da capo.
  - Niente più forme: un nuovo stato non riceve "Duchy of", "Kingdom of"…, e rinominarlo dal pannello di pittura,
    dall'editor degli stati o dall'etichetta toglie la forma (`States.rename`).
  - Il testo scritto nell'etichetta rinomina lo stato; "|" spezza solo le righe.
  - L'editor degli stati non ha più la colonna Form, e il dialogo del nome ha un solo campo.
  - ~~Le mappe disegnate prima mostrano ancora il nome con la forma, finché non si rinomina lo stato.~~ Superato dal
    punto seguente.
- **Nessuno stato è più un ducato.** La forma tornava da tre strade: le mappe salvate prima, "Regenerate states" e la
  provincia resa indipendente.
  - `defineStateForms` sceglie solo il governo (`form`, che decide tasse ed eserciti) e non scrive più "Duchy of…" nel
    nome.
  - Al caricamento uno stato salvato con la forma la perde (`States.dropForm`). Perde anche il testo dell'etichetta,
    se era proprio il vecchio nome completo. Un testo scritto a mano resta.
- **Nemmeno le province hanno una forma** ("County", "Province", "Colony"…). Una provincia si chiama col suo nome
  (`Provinces.rename`), sia generata sia creata a mano, divisa da uno stato o fatta da uno stato unito.
  - L'editor delle province non ha più la colonna Form. Il dialogo del nome ha un solo campo, ed è un passo di Annulla.
  - Al caricamento le province salvate con la forma la perdono.
  - Gli export CSV di stati e province non hanno più le colonne Full Name e Form.
  - Codice morto tolto: gli stemmi delle province e la cavalleria delle "Horde" guardavano la forma.
- **La costa si colora fino al bordo.** La costa disegnata è frastagliata e sporge oltre i lati delle celle fino a ~2
  unità. Il colore di stati, province, culture, religioni e biomi arrivava solo a 1,5 unità dai lati, col tratto
  `waterGap`, quindi a volte restava un pezzetto di terra scoperta.
  - Sotto le campiture ora c'è la **riva** (`getShores`, path `*-shore`): le celle d'acqua lungo la costa, tagliate a
    spicchi dal centro. Ogni spicchio prende il colore della terra al di là del suo lato. La maschera della terra lo
    taglia sulla costa vera, quindi non esce in mare e in uno stretto non invade la sponda di fronte.
  - Sonda sui punti peggiori di una mappa generata: 253 pixel di terra scoperta prima, 0 dopo. Sui confini tra stati
    lungo la costa l'immagine resta identica.
  - Costo: ~3 ms in più per ridisegnare un layer su 6k celle (~1000 celle d'acqua costiere). Spostamento e zoom sono
    invariati, 17–18 ms per aggiornamento.
  - Ricolorare o rimuovere un'area sul posto (diplomazia, culture, religioni, province) ora tocca anche la riva e il
    tratto (`recolorFillPaths`, `removeFillPaths`). Prima il tratto di culture e religioni restava del colore vecchio.
- **Piccoli difetti dalla stessa prova.**
  - Una cultura creata a mano non aveva la forma dello scudo e segnalava un errore a ogni stemma.
  - La colonna Treasury dell'editor degli stati, che appartiene all'economia nascosta, mostrava "NaN". Ora è
    nascosta di default.

**Verificato e lasciato com'è.**
- Abbassare la terra sotto una capitale lascia la sua cella sopra l'acqua, con un avviso. È voluto: città e centri
  sono "ancorati".
- Strade e fiumi a vista intera sono larghi un pixel e difficili da cliccare, come nell'originale.
- L'editor heightmap originale (Tools → Heightmap) in modalità *Erase* rigenera i dati a caso alla chiusura. La
  finestra lo avverte esplicitamente prima di scegliere, e solo quella modalità offre template e conversione da
  immagine.

### Cosa fa lo Step 10 (in corso): zoom continuo fino alle città, Fasi 0 e 1

**Obiettivo.** Zoomare dalla mappa intera fino alle città come in una mappa online: una sola mappa, con il dettaglio
che cresce man mano. Il piano ha sette fasi:
0. misure su una mappa popolata;
1. modifiche che costano quanto il tratto e non quanto la mappa;
2. motore a tasselli: i layer pesanti dipinti su canvas nei worker e mostrati come immagini, l'SVG per etichette,
   icone e strumenti;
3. zoom profondo, fino a 1 m per pixel;
4. dettaglio regionale;
5. città generate dentro la mappa;
6. città disegnabili.

Qui sono fatte le Fasi 0 e 1.

**Metodo (Fase 0).** `node scripts/perf-probe.mjs --populated [densità]`.
- Genera una mappa casuale con seme fisso (4242) e la converte per il disegno come fa l'app, con il pennello terra.
  A densità 8: 50.091 celle, 821 città, 24 stati, 348 fiumi, 803 strade, 10.575 icone di rilievo.
- **Tratto.** Cinque tratti del pennello terra dalla costa verso il mare (56–193 celle cambiate), mediana degli ultimi
  quattro. Riporta il gestore del rilascio, le sue parti (dati e ridisegno, layer per layer) e la CPU del thread
  principale divisa per tipo di lavoro (script, stile, layout, paint…), letta da una traccia del browser.
- **Vista.** I quattro gesti di sempre in vista politica e fisica, in ms di thread principale per aggiornamento.
- La mappa è la stessa a ogni esecuzione, quindi prima e dopo si confrontano.

**Cosa costava** (dal profilo, riga per riga).
- **Rilievo.** L'immagine unica dello Step 7 veniva ricostruita per intero a ogni tratto e a ogni passo di zoom. Il
  browser ne ricalcolava gli stili: circa 320 ms per tratto e 130–140 ms per passo di zoom nella vista fisica.
- **Layer non toccati.** Ogni tratto che attraversava la costa ridisegnava anche stati, province, confini, culture,
  religioni, fiumi e strade, cambiati o no.
- **Arrotondamento.** I tracciati venivano prima scritti con tutti i decimali e poi arrotondati con una regex.
- **Annulla.** Ogni tratto che toccava la costa copiava in JSON tutte le città, e copiava gli array con `Array.from`.
- **Marcatura di isole e laghi.** A ogni anello di distanza dalla costa scorreva tutte le celle.

**Correzioni.**
- **Rilievo a tasselli** (`relief-tiles.ts`, `draw-relief-icons.ts`). Le icone sono divise in fasce orizzontali e
  ogni fascia in tasselli, tagliati dove nessuna icona attraversa il taglio: l'ordine di disegno resta quello di
  prima.
  - Ogni tassello è un'immagine SVG identificata dal suo contenuto. Un tratto rifà solo i tasselli le cui icone sono
    cambiate, e lo zoom non ne rifà nessuno.
  - I tasselli hanno bordi su unità intere: con misure frazionarie il browser stira l'immagine.
  - Editor del rilievo ed esportazioni usano ancora gli elementi singoli.
- **Solo i layer toccati** (`terrain-tools.ts`). Un tratto che non attraversa la costa ridisegna altimetria, biomi e
  rilievo. Se la attraversa, anche oceano, terre, laghi e costa. Stati e culture, fiumi e strade si ridisegnano solo
  se il tratto li ha cambiati (`TerrainEdit.claimsChanged`, `riversChanged`, `routesChanged`).
- **Altimetria per livelli** (`draw-heightmap.ts`). Si ritracciano solo i livelli compresi tra la vecchia e la nuova
  altezza delle celle cambiate. Gli altri tracciati, e i loro elementi nella pagina, restano quelli di prima.
- **Terre emerse sul posto** (`draw-landmass.ts`, `coastline-generator.ts`). La costa frastagliata di ogni isola è in
  cache finché il suo contorno non cambia, e nella pagina si riscrive solo il tracciato delle isole cambiate.
- **Tracciati arrotondati alla fonte** (`roundedLine` in `pathUtils.ts`): `d3.line().digits(1)` al posto della regex,
  per oceano, altimetria, fiumi e strade.
- **Dati.** La marcatura di isole e laghi avanza da una frontiera invece di scorrere tutte le celle. I biomi si
  ricalcolano solo sulle celle cambiate (`Biomes.defineCells`). Le icone di rilievo lontane dal tratto si tengono
  senza cercare la loro cella.
- **Annulla** (`undo-history.ts`). Delle città si registra solo la colonna dei porti (`burgs.port`), non più l'elenco
  intero. Gli array di celle si copiano con `slice`.

**Bug corretto: Annulla e Ripeti dopo un tratto sulla costa.** Dopo un annulla, `Terrain.resync` rinumerava di nuovo
i riferimenti a isole e laghi che la storia aveva appena rimesso a posto. Il passo precedente non combaciava più:
comparivano passi "Edits made in a dialog" mai fatti (15 annulla per 10 tratti) e Ripeti si rifiutava. Ora 10 tratti
sono 10 passi, e dopo Ripeti i dati sono identici a quelli dopo i tratti.

**Misure** (container cloud a 4 core, Chromium headless senza GPU: valgono i ms di CPU del thread principale, non
la rasterizzazione).

| Tratto del pennello terra, mappa popolata da 50k celle | Prima | Dopo |
| --- | --- | --- |
| Gestore del rilascio (JavaScript) | 378 ms | **153–161 ms** |
| — di cui ridisegno dei layer | 216 ms | 78 ms |
| — di cui marcatura di isole e laghi | 56 ms | 31 ms |
| Thread principale in tutto, fino al frame | 956 ms | **233 ms** |
| — di cui stili | 318 ms | 17 ms |
| — di cui layout, pre-paint e paint | 219 ms | 36 ms |

| Passo di zoom (thread principale per aggiornamento) | Prima | Dopo |
| --- | --- | --- |
| Vista fisica, zoom avanti | 294 ms | **73–77 ms** |
| Vista fisica, zoom indietro | 301 ms | **103–105 ms** |
| Vista politica, zoom avanti | 82 ms | 78–92 ms (invariato) |
| Vista politica, zoom indietro | 115 ms | 114–120 ms (invariato) |

Lo spostamento non cambia: 9–10 ms a vista intera, 16–21 ms da zoomati.

**Verifiche.**
- Dieci tratti con tutti gli strumenti del terreno, sul codice di prima e su quello nuovo: i dati finali sono
  identici (celle, città, strade, fiumi, isole, rilievo, stati).
- I tracciati disegnati hanno la stessa struttura e differiscono al più di 0,1 unità di mappa, per l'arrotondamento
  fatto da d3 invece che dalla regex. Le coste sono identiche byte per byte.
- Dopo ogni tratto l'altimetria aggiornata per livelli è uguale a un ridisegno completo, e le terre emerse aggiornate
  sul posto a una ricostruzione.
- Rilievo: nel confronto tra immagini con la versione di prima la differenza massima è di 16 livelli su 255 a vista
  intera; a zoom 6 al più due pixel superano i 24.
- Test nuovi: `relief-tiles.test.ts`, `draw-heightmap.test.ts`, più casi in `undo-history`, `terrain`,
  `coastline-generator` e `relief-generator`.

**Provato e non fatto.**
- *La mappa che ignora il puntatore durante i gesti* (`pointer-events: none` sul contenuto). Toglie la ricerca
  dell'elemento sotto il puntatore: da 21–27 a 3–4 ms per passo di zoom. Ma i pennelli ascoltano il mouse proprio lì, e
  un tratto iniziato subito dopo la rotella sposterebbe la mappa invece di disegnare.
  - Metà di quel costo viene da oceano, terre e altimetria, che la Fase 2 porta su canvas.
- *Altimetria e marcatura ancora più incrementali* (un anello alla volta, numeri delle isole stabili). Sono
  ottimizzazioni dell'SVG che la Fase 2 sostituisce.

**Limiti noti: i criteri di uscita della Fase 1 non sono ancora raggiunti.**
- Il tratto doveva scendere sotto 100 ms: qui il gestore ne impiega circa 155. Restano lavori grandi quanto la
  mappa: i livelli bassi dell'altimetria, la marcatura di isole e laghi, gli anelli dell'oceano.
- Il passo di zoom in vista politica doveva scendere sotto 16 ms: è fermo a 80–120 ms. Lo compongono la ricerca
  sotto il puntatore (21–28 ms), il layout (13–20 ms), gli stili (10–20 ms) e il ridisegno della parte visibile.
- Le misure con GPU non sono state fatte: il container non ne ha una. Vanno prese con
  `node scripts/perf-probe.mjs --populated --gpu` su un computer vero. Lo stesso vale per la prova di Canvas 2D contro
  WebGL, che decide l'ultimo passo del motore a tasselli.
- Dopo un Annulla nome e gruppo delle isole toccate vengono ricalcolati invece che ripristinati: le isole non sono
  nella storia. Era così anche prima.

### Cosa fa lo Step 10, Fase 2 (in corso): motore a tasselli

**Cosa c'è.** Il motore, e i layer che lo usano: gli anelli del mare, le terre emerse, l'altimetria e, dai passi
più sotto, la linea di costa, i confini e il rilievo. Gli altri layer pesanti (stati, fiumi, strade, laghi,
ghiacci) sono ancora forme SVG.

**Come funziona** (`src/renderers/tiles/`).
- **Tasselli.** La mappa è tagliata in quadrati da 512 pixel, un livello per ogni raddoppio dello zoom
  (`tile-grid.ts`). Il livello 0 copre tutta la mappa e resta sempre: fa da sfondo dove i tasselli fini non sono
  ancora pronti. Ogni tassello sborda di 1 pixel sui vicini, così non si vedono giunzioni.
- **Chi dipinge.** Il renderer del layer non scrive più i tracciati nella pagina: li descrive (`Tiles.show`) come
  contorni e riempimenti in ordine. Un gruppo di worker li dipinge su canvas (`tile-worker.ts`, `tile-painter.ts`)
  e restituisce un'immagine PNG. Il thread principale non rasterizza nulla.
- **Dove si vedono.** Le immagini stanno dentro il gruppo SVG del layer, non su un canvas sotto la mappa come
  diceva il piano. Così l'ordine dei layer, l'opacità, i filtri e tutto il resto dell'app restano quelli di prima,
  e la migrazione si fa un layer alla volta.
- **Maschere.** La maschera delle terre è dipinta dentro il tassello (isole, meno i laghi), quindi il browser non
  la ricalcola a ogni fotogramma. Con un filtro sul gruppo la maschera resta al browser.
- **Modifiche.** A ogni ridisegno il motore confronta il tracciato nuovo con il vecchio (`path-geometry.ts`) e
  trova il riquadro in cui differiscono, anche se il contorno parte da un altro punto. Si ridipingono solo i
  tasselli che quel riquadro tocca. Un tratto del pennello ne rifà 2 per layer: uno di base e uno della vista.
- **Zoom.** Mentre la scala si muove non si chiede nulla di nuovo: si stira ciò che c'è. Il livello giusto si
  prende quando lo zoom si ferma (80 ms e un fotogramma), e ogni 400 ms durante un volo lungo. I tasselli pronti
  entrano a gruppi, e il livello vecchio resta sotto finché il nuovo non è completo.
- **Quando torna alle forme.** Con i tasselli spenti, nell'editor dell'altimetria, con un filtro sulle terre, se i
  worker non partono o se il browser non ha `OffscreenCanvas`. Il layer si ridisegna come prima.
- **File.** Esportazioni SVG, PNG e JPEG ricevono le forme, non le immagini. Il salvataggio `.map` non contiene
  tasselli.
- **Opzione.** Options → Performance → "Base layers": As images (predefinito) o As shapes.

**Anelli del mare stabili** (`ocean-generator.ts`). Gli anelli tengono un punto ogni *n*, contando dall'inizio
dell'anello: un tratto spostava il conteggio e cambiava l'anello su mezza mappa. Ora il conteggio riparte ai
vertici scelti dal loro numero, e l'anello cambia solo vicino al tratto. La forma degli anelli è leggermente
diversa da prima su ogni mappa.

**Bug corretto: esportare la vista corrente con il rilievo acceso.** Dalla Fase 1 l'esportazione PNG o JPEG della
vista corrente falliva con un errore di selettore, per le immagini a tasselli del rilievo nella copia. Ora la copia
riceve le icone come elementi (`ViewportLayers.renderRasterTo`).

**Misure** (stesso container: 4 core, Chromium headless, rasterizzazione software senza GPU).

Zoom continuo di 2 secondi con la rotella, vista fisica. Fotogrammi mostrati e CPU per fotogramma.

| Solo mare, terre e altimetria visibili | Tasselli | Forme |
| --- | --- | --- |
| 10k celle, zoom avanti | 49 fotogrammi, raster 76 ms, thread principale 20 ms | 40, 94 ms, 24 ms |
| 10k celle, zoom indietro | 57, 64 ms, 17 ms | 57, 70 ms, 17 ms |
| 50k celle, zoom avanti | 45, 75 ms, 25 ms | 29, 129 ms, 37 ms |
| 50k celle, zoom indietro | 54, 64 ms, 24 ms | 42, 104 ms, 23 ms |

- Con i tasselli il costo non cresce con la mappa: 75 ms a 50k celle come a 10k. Con le forme sale da 94 a 129.
- Con tutti i layer della vista fisica la differenza quasi sparisce: a 50k celle 301 contro 416 ms di raster per
  fotogramma in avanti, 330 contro 349 indietro. Il resto del tempo è degli altri layer, ancora SVG.

| Tratto del pennello terra, 50k celle | Tasselli | Forme |
| --- | --- | --- |
| Gestore del rilascio | 210 ms | 173–207 ms |
| — di cui ridisegno dei layer | 106 ms | 84–92 ms |

- Il ridisegno costa 10–20 ms in più: il confronto dei tracciati (6–10 ms) e l'invio ai worker.
- Un tassello costa al worker 1–8 ms di pittura e 7–20 ms di codifica PNG (7–29 KB), e al thread principale circa
  3,5 ms quando viene mostrato. Dopo uno zoom la vista è completa in 0,6–1,3 s, fino a 2,1 s a densità 2.

**Verifiche.**
- Confronto tra immagini con le forme, a vista intera, zoom 4 e zoom 12, e dopo tre tratti del pennello:
  differiscono solo pixel isolati sui bordi, al più 222 su 1,3 milioni oltre 24 livelli su 255. I tasselli hanno i
  bordi sfumati e l'SVG no.
- Zoom, spostamento, volo, cambio di colori e filtri, layer spento e riacceso, editor dell'altimetria, mappa
  rigenerata, salva e ricarica, tasselli spenti: nessun errore, e il layer torna ai tasselli quando può.
- Esportazioni e salvataggio non contengono immagini né attributi del motore.
- La build di produzione include il worker e mostra i tasselli.
- Test nuovi: `path-geometry.test.ts`, `tile-grid.test.ts`, `tile-painter.test.ts`.
- `node scripts/perf-probe.mjs --populated --shapes` misura con i tasselli spenti, per il confronto.

**Limiti noti.**
- **Senza GPU non si vede il guadagno vero.** Qui il browser rasterizza con la CPU, e stirare immagini costa quasi
  quanto riempire tracciati. Con una GPU le immagini sono rettangoli già pronti: è lì che i tasselli devono
  rendere, e non è misurato.
- **Tre layer non bastano.** Con lo zoom "Sharp" lo zoom con tutti i layer accesi resta com'era, finché non
  passano ai tasselli anche stati, confini, fiumi, strade, laghi e costa. Lo zoom fluido, qui sotto, toglie il
  ridisegno dal gesto; i tasselli servono ancora a rendere veloce l'atterraggio.
- **Troppe immagini su schermi densi.** Ogni layer ha i suoi tasselli: a zoom profondo sono circa 100 immagini a
  densità 1 e 264 a densità 2 (Retina). Ognuna costa al thread principale quando entra. Rimedi: un solo tassello per più
  layer vicini, tasselli più grandi sugli schermi densi.
- **Codifica PNG.** È la parte più lenta del worker. Non blocca la pagina, ma ritarda il dettaglio.
- **Primo tratto che divide un'isola.** Le isole vengono rinumerate e la costa frastagliata di alcune cambia, come
  prima: si ridipingono 8–9 tasselli su 21 invece di 2.
- **Durante uno zoom lungo la vista è sfocata** fino al prossimo aggiornamento (al più 400 ms). Con lo zoom
  fluido, qui sotto, i tasselli nuovi entrano all'atterraggio.

### Cosa fa lo Step 10, Fase 2: zoom fluido

**Il problema.** A ogni fotogramma di uno zoom o di uno spostamento il browser ridisegnava tutta la mappa: sulla
mappa politica da 50k celle circa mezzo secondo di rasterizzazione per fotogramma. I tasselli alleggeriscono tre
layer, ma finché gli altri sono SVG il fotogramma resta lento.

**Cosa cambia** (`src/components/zoom.ts`, `public/index.css`). Durante il gesto la mappa non viene più
ridisegnata: il browser muove quella già disegnata, come un'immagine.
- **Spostamento.** Il gruppo `#viewbox` è un livello a sé del compositore. Spostarlo non ridisegna nulla: il
  browser disegna solo le strisce nuove che entrano nello schermo.
- **Zoom.** Uno zoom in volo scala l'intero `#map` con una trasformazione CSS: la mappa resta quella disegnata per
  la vista di partenza, ingrandita o rimpicciolita. Quando il gesto finisce (**atterraggio**) si scrive la vista
  vera su `#viewbox`, si toglie la trasformazione e la mappa viene disegnata una volta, nitida.
- **Quanto si stira.** Ingrandita oltre 4 volte l'immagine è troppo sfocata, e rimpicciolita oltre 2 i dintorni
  da disegnare alla scala vecchia diventano troppi: in quei casi si atterra a metà volo e si riparte.
- **Cosa resta fermo.** La barra della scala e la legenda stanno dentro `#map`: durante il volo se ne mostra una
  copia ferma sopra la mappa (all'inizio ricevevano la trasformazione inversa: vedi "pagina ferma a riposo e volo
  senza ricalcoli"). La vignetta copre tutto lo schermo: sfuma via durante il volo e torna all'atterraggio.
- **Cosa aspetta l'atterraggio.** Barra della scala, dimensione delle etichette, icone ed etichette della vista
  (`ViewportLayers`), tasselli nuovi. Ognuno farebbe ridisegnare la mappa a metà volo.
- **Puntatore.** d3 legge la posizione del puntatore attraverso `#map`, che durante il volo è scalato: la sua
  `getScreenCTM` toglie la scala, e il punto sotto il cursore resta fermo. Il resto dell'app legge la posizione
  attraverso `#viewbox` e riceve già quella giusta.
- **Rotella lenta.** Se un fotogramma dura più di 150 ms d3 considera finito il gesto mentre i passi della rotella
  sono ancora in coda. L'atterraggio aspetta il fotogramma dopo: se arrivano altri passi il volo continua.
- **Copie della mappa.** Salvataggio ed esportazioni atterrano prima di copiare (`landZoom`), così il file non
  contiene mai la mappa scalata.
- **Finestra della mappa più piccola della finestra del browser.** L'immagine scalata uscirebbe dal riquadro o
  ne mostrerebbe i dintorni vuoti: gli zoom vengono disegnati a ogni passo, come prima.
- **Opzione.** Options → Performance → "Zooming": Smooth (predefinito) o Sharp on every step, che è il
  comportamento di prima, senza livelli.

**Cosa ho imparato dal browser** (Chromium).
- Un gruppo SVG reso livello (`will-change: transform`) si sposta gratis, ma viene ridisegnato a ogni cambio della
  sua scala, anche con un'animazione del compositore. Solo l'elemento `svg` esterno si scala senza ridisegno.
- Accendere o spegnere `will-change` o `overflow` ridisegna tutto una volta. Per questo restano sempre accesi, e
  non solo durante il gesto.
- ~~Con `will-change` sull'`svg` la mappa torna comunque nitida all'atterraggio, perché cambia la scala del
  gruppo.~~ **Sbagliato**: tornava nitida solo se all'atterraggio cambiava anche la dimensione del livello. Vedi
  "rilievo a tasselli e atterraggio nitido" più sotto.

**Misure** (stesso container: 4 core, Chromium headless, rasterizzazione software senza GPU, 1440×900). Rotella
continua per 2 secondi, da scala 1 a 10 e ritorno, più 1,5 secondi dopo. Fotogrammi mostrati e CPU di
rasterizzazione in tutto.

> **Correzione.** La colonna Smooth di questa tabella è troppo ottimista. In parte è stata misurata su una mappa
> che dopo l'atterraggio restava disegnata a una scala più bassa, cioè sfocata, e quindi costava meno. Inoltre i
> fotogrammi di entrambe le colonne sono gonfiati: la schermata di caricamento, invisibile ma ancora animata,
> ne faceva produrre 60 al secondo anche a mappa ferma. I numeri giusti, con l'atterraggio sempre nitido e senza
> quei fotogrammi, sono nella sezione "rilievo a tasselli e atterraggio nitido".

| Gesto | Smooth | Sharp (com'era) |
| --- | --- | --- |
| Politica 50k, zoom avanti | 201 fotogrammi, 0,6–0,8 s | 23, 7,7 s, e a fine misura è ancora a scala 7 |
| Politica 50k, zoom indietro | 111–138, 4,0–4,7 s | 26, 12,8 s, non ancora arrivato |
| Fisica 50k, zoom avanti | 182, 1,8 s | 24, 9,3 s, ancora a scala 6 |
| Fisica 50k, zoom indietro | 129, 5,2 s | 24, 10,1 s, non ancora arrivato |
| Politica 10k, zoom avanti | 188, 1,6 s | 30, 7,9 s |
| Politica 10k, zoom indietro | 169, 3,8 s | 30, 9,5 s |
| Politica 50k, spostamento di 600 px a scala 4 | 182, 1,8 s | 57, 5,6 s |
| Fisica 50k, stesso spostamento | 75–83, 5,6–5,8 s | 59, 5,9 s |

- In volo i fotogrammi sono 60 al secondo: il costo che resta è quello degli atterraggi.
- Lo zoom indietro guadagna meno: ogni dimezzamento atterra, e ogni atterraggio costa un disegno intero.
- Lo spostamento sulla vista fisica guadagna poco. Lì ogni pezzo nuovo che entra nello schermo costa caro (23 ms
  per un quadrato da 256 pixel a scala 4, contro 1–3 ms sulla politica) per l'ombra della costa e il rilievo.
- Nei secondi dopo aver fissato una vista il lavoro in sottofondo è simile a prima: 0,6 s contro 1,8 sulla
  politica, 2,7 contro 1,9 sulla fisica a scala 4.

**Verifiche.**
- A riposo l'immagine è la stessa con Smooth e con Sharp: su 1,3 milioni di pixel, al più 588 differiscono di più
  di 24 livelli su 255 (il tratteggio delle rotte); gli altri di 1 o 2 livelli.
- Durante il gesto il punto sotto il cursore non si sposta (0 pixel, misurato a ogni fotogramma).
- Salvataggio durante un volo, passaggio a Sharp durante un volo, editor dell'altimetria, densità 2, finestra della
  mappa ridotta e ripristinata, scenari dei tasselli: nessun errore, e a fine gesto non restano stili sulla mappa.
- Test nuovi in `zoom.test.ts` (11) e `performance.test.ts`.

**Limiti noti.**
- **Sfocato in volo.** Fino a 4 volte in avanti, finché non ti fermi. Icone ed etichette della vista compaiono
  all'atterraggio, non durante.
- **L'atterraggio costa un disegno intero**, come un fotogramma di prima. Dopo un volo lungo si vede come una
  breve attesa prima del nitido. Cala quando costa, rilievo, stati e fiumi passano ai tasselli.
- **Misurato solo su Chromium e senza GPU.** Su Firefox e Safari il risultato a riposo è lo stesso per
  costruzione, ma il guadagno non è verificato.
- **Testo.** Dentro un livello il browser può disegnare le etichette senza il subpixel del testo (su Windows).
- **Memoria.** Il browser tiene disegnati anche i dintorni della vista, entro il suo limite.

### Cosa fa lo Step 10, Fase 2: costa e confini a tasselli

**Perché questi due.** Ho misurato quanto costa ogni layer in un ridisegno completo (50k celle, vista politica,
zoom "Sharp", CPU di rasterizzazione; ogni disegno ha un costo fisso di 55–60 ms).

| Layer | Scala 1 | Scala 4 |
| --- | --- | --- |
| Tutto, prima | 368 ms | 517 ms |
| Costa | 70 | 303 |
| Confini | 114 | 152 |
| Stati | 143 | 99 |
| Fiumi | 97 | 73 |
| Strade | 87 | 87 |
| Laghi | 77 | 75 |
| Ghiacci | 68 | 82 |
| Etichette | 59 | 104 |
| Tutto, dopo | 290 | 253 |
| Costa, dopo | 79 | 81 |
| Confini, dopo | 76 | 85 |

Sulla vista fisica: tutto 403 e 544 ms, il rilievo 279 e 149, la costa 56 e 244. Da zoomati la costa era da sola
più di metà del disegno: il browser segue tutto il contorno di un continente anche se se ne vede un pezzo.

**Cosa cambia.**
- **Linee nei tasselli** (`tile-painter.ts`). Oltre ai riempimenti il pittore traccia linee con colore, spessore,
  opacità, tratteggio, estremità e giunti come li vuole SVG. Lo stile si legge dal gruppo del layer
  (`line-style.ts`); se ha qualcosa che il canvas non sa rifare uguale (tratto a motivo, `vector-effect`, limite dei
  giunti diverso da 4) il layer resta a forme.
- **Solo il pezzo che serve** (`path-geometry.ts`). Tracciare un contorno lungo costa 11–17 ms a tassello, per
  quanto piccolo sia il tassello. I contorni lunghi sono divisi in tratti da 24 segmenti con il loro riquadro, e
  ogni tassello traccia solo i tratti che lo toccano. Le linee tratteggiate si tracciano intere, perché il
  tratteggio conta dall'inizio della linea.
- **Forme sotto, invisibili** (`public/index.css`). Le forme SVG di costa e confini restano nel gruppo, nascoste ma
  trovabili dal puntatore (`data-tiles-hit`). Editor, note e selezioni le trovano come prima, e opacità e filtri
  del gruppo li applica ancora SVG alle immagini.
- **Modifiche.** Un tratto del pennello sulla costa ridipinge 3 tasselli della costa su 16, come per le terre.

**Bug corretto: aloni da zoomati.** Dove il livello fine è dipinto, quello grosso sotto viene ritagliato con un
tracciato a buchi. Chromium ignora i buchi se il rettangolo esterno è enorme in pixel (era ±10 milioni di unità): a
scala 4 il livello grosso si vedeva sotto il fine, con bordi molli su mare e terre e un alone sulle linee. Ora il
rettangolo è la mappa più un margine.

**Misure** (stesso container, senza GPU).
- Un ridisegno completo a scala 4 passa da 517 a 253 ms, a scala 1 da 368 a 290.
- Tempo per avere la vista completa dopo un salto di zoom: a scala 2 da 2,98 a 0,87 s, tornando a scala 1 da 2,90 a
  0,18 s; a scala 4–16 è simile (0,2–0,6 s).
- **Il gesto intero non cambia in modo misurabile.** (Numeri presi prima della correzione dell'atterraggio
  sfocato: vedi la sezione più sotto.) Rotella continua per 2 secondi con lo zoom fluido, politica 50k: in avanti 191–200 fotogrammi e 0,70–0,74 s di raster (con le linee a forme 202–208 e 0,60–0,87); indietro
  108–159 e 4,1–4,5 s (110–136 e 3,8–4,5). Le differenze stanno dentro la variazione tra una prova e l'altra. Gli
  atterraggi dello zoom indietro avvengono a scale basse, dove pesano stati, fiumi, laghi, ghiacci e rilievo.
- Ogni layer a tasselli costa ancora 11–25 ms sopra il costo fisso, per comporre le sue immagini.
- Trovare l'elemento sotto il puntatore costa come prima: 1,2 ms a riposo, 17 ms subito dopo un cambio di scala.

**Verifiche.**
- Confronto con le linee SVG a vista intera, zoom 4 e zoom 12: con l'SVG senza antialias (com'è di norma) cambiano
  solo i pixel lungo le linee; con l'antialias acceso 23, 129 e 1.861 pixel oltre 24 livelli su 255.
- Colore, spessore, tratteggio, ombra, spessore zero, layer spento e riacceso, editor dell'altimetria, tasselli
  spenti, salva e ricarica, mappa nuova, pennello sulla costa con Annulla e Ripeti: nessun errore.
- Esportazioni SVG e PNG e salvataggio `.map` contengono le forme visibili, senza immagini né attributi del motore.
- Test nuovi: `line-style.test.ts`, e casi nuovi in `path-geometry`, `tile-painter` e `draw-coastline`.

**Limiti noti.**
- **Il guadagno è nel singolo disegno, non ancora nel gesto.** Servono a tasselli anche stati, fiumi, laghi,
  ghiacci, strade e rilievo.
- **Un'immagine per layer costa.** Senza GPU ogni layer a tasselli aggiunge il suo costo di composizione. Passo
  successivo: dipingere più layer vicini nello stesso tassello.
- **Le forme nascoste restano nella pagina.** Non vengono disegnate, ma il browser le attraversa quando cerca
  l'elemento sotto il puntatore.

### Cosa fa lo Step 10, Fase 2: rilievo a tasselli e atterraggio nitido

**Rilievo dipinto dai worker.** Il rilievo era il layer più caro della vista fisica: 279 ms per disegno a scala 1.
Le sue icone erano già immagini SVG a fasce (Fase 1), ma il browser ne ridisegnava il contenuto vettoriale a ogni
cambio di scala. Ora le dipinge il motore a tasselli.
- **Simboli come comandi di disegno** (`symbol-drawing.ts`). Un worker non ha l'SVG. Il thread principale legge
  ogni simbolo una volta e lo traduce in riempimenti e linee: tracciati, poligoni, cerchi, ellissi, rettangoli
  anche arrotondati, colori, spessori, estremità, giunti, tratteggi, trasformazioni e opacità. Tutti i 95 simboli
  del rilievo si leggono. Un simbolo con qualcosa di non previsto (testo, sfumature, filtri) lascia il rilievo alle
  immagini SVG di prima.
- **Icone nei tasselli** (`icon-list.ts`, `icon-painter.ts`). Il layer consegna l'elenco delle icone: simbolo,
  posto e dimensione. Il worker tiene di ogni simbolo poche immagini già pronte (lati da 8 a 256 pixel) e le
  incolla; un'icona più grande di 256 pixel sul tassello viene disegnata dai suoi contorni, quindi resta nitida a
  qualunque zoom.
- **Modifiche.** Il motore confronta l'elenco vecchio con il nuovo e ridipinge solo i tasselli vicini alle icone
  aggiunte o tolte: 2 o 3 su 17 per un tratto dello strumento Raise, pronti entro un terzo di secondo.
- **Quando torna com'era.** Nell'editor del rilievo e nei file le icone sono elementi, come prima. Con i tasselli
  spenti o con un simbolo non leggibile restano le immagini SVG della Fase 1.

**Bug corretto: mappa sfocata dopo lo zoom fluido.** Chromium tiene un livello segnato `will-change: transform`
alla scala a cui l'ha disegnato l'ultima volta, e lo ridisegna alla scala giusta solo se cambia la dimensione del
livello (`cc/layers/picture_layer_impl.cc`). Dopo un atterraggio la mappa tornava nitida solo quando cambiava
anche la dimensione, di solito per le etichette. Con le etichette spente, o con soli layer a tasselli, restava
disegnata alla scala di partenza e ingrandita: sfocata. Con tutti i layer accesi poteva restare un po' più morbida
del dovuto.
- **Rimedio** (`zoom.ts`, `public/index.css`). A ogni atterraggio l'attributo `data-zoom-landed` su `<html>`
  toglie il segnale per due fotogrammi: il browser ridisegna la mappa alla scala nuova, e `will-change: opacity`
  tiene i livelli nel frattempo. L'attributo sta fuori dalla mappa, quindi non entra in salvataggi ed esportazioni.
- **Nitidezza misurata** (contrasto medio tra pixel vicini, zoom diretto contro zoom a passi): solo terreno 3,29 e
  3,29, tutti i layer 4,01 e 4,01. Prima del rimedio il solo terreno a passi dava 1,43, e tutti i layer 3,87.
- **Le misure dello zoom fluido di prima erano troppo buone.** Una mappa disegnata a scala più bassa costa meno
  da spostare e da atterrare. I numeri onesti sono qui sotto.

**Misure** (stesso container: 4 core, Chromium headless, rasterizzazione software senza GPU, 1440×900, 50k celle,
tasselli accesi).

Rotella continua per 2 secondi, da scala 1 a 10 e ritorno, più 1,5 secondi dopo; spostamento di 600 pixel a scala
4. Fotogrammi mostrati e CPU di rasterizzazione in tutto.

| Gesto | Smooth | Sharp |
| --- | --- | --- |
| Politica, zoom avanti | 84 fotogrammi, 2,5 s | 24, 7,5 s |
| Politica, zoom indietro | 71, 5,2 s | 24, 7,9 s |
| Fisica, zoom avanti | 88, 3,1 s | 27, 7,7 s |
| Fisica, zoom indietro | 79, 5,6 s | 24, 7,3 s |
| Politica, spostamento | 25–39, 3,9–5,8 s | 21, 5,1 s |
| Fisica, spostamento | 50, 4,3 s | 27, 5,3 s |

- **Correzione.** Questa tabella sostituisce quella pubblicata con il rilievo (158 contro 32 fotogrammi per lo zoom
  avanti sulla politica, 118 contro 94 per lo spostamento). Quei conteggi erano gonfiati in entrambe le colonne:
  la schermata di caricamento, sfumata ma ancora nella pagina, faceva produrre al browser 60 fotogrammi al secondo
  anche a mappa ferma (vedi la sezione seguente). I numeri qui sopra sono presi con quel difetto corretto e con
  nient'altro di animato. I secondi di rasterizzazione erano giusti.
- Lo zoom fluido mostra circa 3 volte i fotogrammi dello zoom Sharp, con un terzo del lavoro in avanti e due terzi
  indietro.
- Nello spostamento il vantaggio dello zoom fluido è piccolo sulla politica e netto sulla fisica. Le misure dello
  spostamento oscillano molto da una prova all'altra (da 25 a 39 fotogrammi sulla stessa mappa). Sono di prima
  dell'anticipo: vedi "spostamento con anticipo".

Un ridisegno completo della vista fisica, CPU di rasterizzazione per fotogramma:

| | Scala 1 | Scala 4 |
| --- | --- | --- |
| Tutto, con i tasselli | 219–269 ms | 201–284 ms |
| Tutto, tasselli spenti | 489–654 | 538–585 |
| Rilievo, tasselli del motore | 55 | 55 |
| Rilievo, immagini SVG (Fase 1) | 280 | 172 |

**Verifiche.**
- Ogni simbolo del rilievo a tre dimensioni, da solo su fondo bianco, a tasselli e come elementi SVG: stesse
  forme, colori e tratteggi. Lo spessore delle linee è uguale (misurato su una riga di pixel: 10 e 12 pixel in
  entrambi). I tasselli hanno i bordi sfumati; gli elementi SVG no, com'è di norma nell'app.
- Tratti dello strumento Raise con Annulla e Ripeti: i tasselli lasciati dalle modifiche sono uguali, pixel per
  pixel, a quelli dipinti da zero.
- Editor del rilievo aperto e chiuso, icona aggiunta e tolta, layer spento e riacceso, cambio di set di icone,
  editor dell'altimetria, tasselli spenti e riaccesi, salva e ricarica, mappa nuova, simbolo non leggibile e
  simbolo mancante: nessun errore, e il rilievo torna ai tasselli quando può.
- Esportazione PNG e SVG: le icone sono elementi (3.462 nella vista, 9.259 sulla mappa intera), senza immagini
  né attributi del motore. Il `.map` salva i dati del rilievo, come prima.
- Test nuovi: `symbol-drawing.test.ts` (legge anche tutti i simboli di `index.html`), `icon-list.test.ts`,
  `icon-painter.test.ts`, casi nuovi in `tile-painter.test.ts` e `zoom.test.ts`.

**Limiti noti.**
- **Lo spostamento resta caro.** Da 4 a 6 secondi di rasterizzazione per 600 pixel a scala 4, con o senza zoom
  fluido. È il costo dei layer ancora SVG e della composizione dei tasselli senza GPU.
- **Icone piccole leggermente più morbide.** Sono immagini riscalate: a vista intera i tratti scuri coprono circa
  il 10% in meno che con gli elementi senza antialias.
- **Due fotogrammi senza segnale a ogni atterraggio.** In quei due fotogrammi il browser ridisegna i livelli della
  mappa: è il costo dell'atterraggio nitido.
- **Stati, fiumi, laghi, ghiacci e strade** sono ancora SVG. Un layer costa 55–95 ms per disegno, di cui 55 fissi.

### Cosa fa lo Step 10, Fase 2: pagina ferma a riposo e volo senza ricalcoli

Tre difetti trovati misurando il thread principale, non la rasterizzazione. Su Chromium ogni fotogramma in cui
cambia qualcosa che il browser non sa spostare da solo costa un ricalcolo dei livelli di tutta la pagina
(`PaintArtifactCompositor::Update`): circa 3 ms a 1440×900 con una mappa da 50k celle, 8–9 ms a 2560×1440, e
cresce più in fretta del numero di etichette a schermo.

**La pagina lavorava anche da ferma.** La schermata di caricamento sfumava a opacità 0 ma restava nella pagina,
con la rosa che gira e i tre puntini che lampeggiano. Un'animazione CSS che non si vede fa comunque produrre un
fotogramma 60 volte al secondo, ognuno con un ricalcolo completo.
- **Rimedio** (`loading.ts`). Finita la sfumatura la schermata esce dalla pagina (`display: none`), e ci rientra
  quando serve.
- **Misura** (50k celle, politica, scala 4, 3 secondi senza toccare nulla): thread principale occupato per 1,1 s
  su 3 prima, 0,26 s dopo. Quel che resta è il bagliore del pulsante delle opzioni, che si vede ed è voluto: si
  spegne alla prima apertura del pannello, e da lì la pagina ferma non produce più fotogrammi.
- **Effetto sulle misure.** Tutti i conteggi di fotogrammi presi finora contavano anche questi. La tabella dei
  gesti nella sezione del rilievo è stata rifatta.

**Ogni fotogramma di spostamento o di zoom ricalcolava i livelli.** Tre cause, tre rimedi (`zoom.ts`,
`public/index.css`).
- **Elemento non animato.** Chromium sposta un livello da solo, senza ricalcolo, soltanto se l'elemento ha
  un'animazione della trasformazione in corso. `#map` e `#viewbox` portano ora un'animazione in pausa che non
  aggiunge nulla alla trasformazione (`markMapMoving`): non chiede fotogrammi e non cambia ciò che si vede. Solo
  su Chromium: sugli altri browser il trucco non è provato, e la mappa resta com'era.
- **Area scorrevole.** La mappa ingrandita dallo zoom in volo allargava l'area a cui la pagina può scorrere, e il
  browser ridipingeva lo sfondo del documento a ogni fotogramma. Con lo zoom fluido `#map` è `position: fixed`:
  una scatola fissa non allarga nulla.
- **Scala grafica e legenda.** Stanno dentro la mappa, quindi lo zoom in volo le ingrandirebbe. Prima venivano
  rimpicciolite al contrario a ogni fotogramma, e il loro testo veniva impaginato e ridipinto ogni volta. Ora
  durante il volo se ne mostra una copia ferma sopra la mappa (`#mapHeld`) e la pagina nasconde gli originali
  (`data-map-pictured`). La copia sta fuori dalla mappa: non entra in salvataggi ed esportazioni, che comunque
  fanno prima atterrare lo zoom.
- **Misure** (50k celle, politica, 1440×900). Spostamento della mappa per 60 fotogrammi senza altro lavoro:
  ricalcolo dei livelli da 183–190 ms a 0; a 2560×1440 da 499–571 ms a 0–11 ms. Zoom vero con la rotella, dal
  primo passo al primo atterraggio: thread principale da 590 ms a 192 ms per 73 fotogrammi (da 8 a 2,6 ms
  l'uno). Nitidezza dopo l'atterraggio invariata (3,29, 3,81 e 4,01).

**Difetto corretto: mappa più piccola della finestra.** Con una finestra della mappa più piccola di quella del
browser lo zoom avanti in volo ingrandiva tutta la scatola, che usciva dal suo riquadro fino all'atterraggio. Ora
in quel caso lo zoom disegna ogni passo, in entrambi i versi.

**Verifiche.** Scala grafica e legenda prima, durante e dopo il volo: stessa posizione e stesso aspetto.
Salvataggio durante il volo, passaggio a Sharp in volo, editor dell'altimetria, finestra della mappa ridotta e
riportata a tutto schermo: nessun errore, nessuna copia rimasta. Test nuovi in `zoom.test.ts`,
`performance.test.ts` e `loading.test.ts`.

**Limiti noti.**
- **Lo spostamento resta il gesto debole.** Sulla vista politica il thread principale spende 25–60 ms per
  fotogramma ad aggiornare icone, etichette, strade e fiumi che entrano nella vista: vedi "spostamento con
  anticipo", qui sotto.
- **Il bagliore del pulsante delle opzioni** tiene la pagina a 60 fotogrammi leggeri al secondo finché il pannello
  non viene aperto una volta.
- **Durante il volo la scala grafica e la legenda non rispondono al puntatore.** Tornano a farlo all'atterraggio.

### Cosa fa lo Step 10, Fase 2: spostamento con anticipo

**Il problema.** Icone, etichette, strade e fiumi stanno nella pagina solo per la vista, con 80 pixel di margine.
Durante uno spostamento la vista arrivava al bordo di quel margine ogni 40 pixel circa, e ogni volta gli elementi
venivano aggiornati. L'aggiornamento in sé costa 5–13 ms. Il costo vero viene subito dopo: tocca il livello grande
della mappa, il browser ne ridisegna buona parte, e il thread principale resta fermo 200–300 ms ad aspettarlo. Su
600 pixel di spostamento a scala 4 gli aggiornamenti erano 12.

**Rimedio** (`viewport-renderer.ts`). Mentre la mappa si sposta il margine si allunga di 480 pixel nel verso del
movimento, e solo in quello: dietro resta a 80, di lato cresce quanto il movimento è obliquo. Finito il gesto
torna a 80 pixel tutto intorno. Il costo di un aggiornamento cresce poco con quanti elementi cambia, quindi
conviene farne pochi: sugli stessi 600 pixel ora sono 2. Vale con lo zoom fluido e con quello nitido, e solo se
il ridisegno della vista è continuo.

**Misure** (50k celle, 1440×900, 600 pixel a scala 4 in 60 passi, zoom fluido, rasterizzazione software):

| | Senza anticipo | Con l'anticipo |
|---|---|---|
| Politica: fotogrammi mostrati | 32 | 58 |
| Politica: rasterizzazione in tutto | 4,9 s | 1,5–2,0 s |
| Politica: thread principale in tutto | 1,5 s | 0,4–0,6 s |
| Politica: intervallo tra fotogrammi, 9 su 10 entro | 256 ms | 36–37 ms |
| Politica: intervallo più lungo | 308 ms | 269–289 ms |
| Fisica: fotogrammi mostrati | 54 | 63 |
| Fisica: rasterizzazione in tutto | 3,2 s | 1,4 s |
| Fisica: intervallo tra fotogrammi, 9 su 10 entro | 108 ms | 37 ms |
| Fisica: intervallo più lungo | 191 ms | 234 ms |

- La sonda manda un passo ogni 33 ms: 60 fotogrammi circa sono il suo tetto.
- Con lo zoom nitido lo stesso gesto mostra 23 fotogrammi sulla politica e 32 sulla fisica, con 4,8 e 5,1 s di
  rasterizzazione: lì ogni passo ridisegna comunque tutta la mappa.
- Varianti scartate. Margine più largo tutto intorno (512 pixel): stessi fotogrammi, ma più elementi nella pagina
  e ricalcolo dei livelli da 0,5–0,7 s per gesto. Anticipo che cresce con la distanza percorsa: più aggiornamenti
  e stesse pause.

**Verifiche.** Durante uno spostamento obliquo di 200 pixel le etichette nella pagina passano da 75 a 165, e
tornano a 71 all'atterraggio; i tasselli non aumentano durante il gesto. Cambio di verso a metà gesto, zoom
nitido, tasti freccia: margini giusti, nessun errore. Test nuovi in `viewport-renderer.test.ts`.

**Limiti noti.**
- **Restano due pause per gesto, da 230 a 290 ms.** L'anticipo ne riduce il numero, non la durata. Circa metà
  di ogni pausa viene dai fiumi che entrano nella vista (forme lunghe, che fanno ridisegnare un'area grande),
  poco dalle strade, nulla dalle etichette. Il rimedio è portare fiumi e strade ai tasselli.
- **Un cambio di verso brusco** trova preparato solo il margine di 80 pixel da quel lato, come prima.

### Cosa fa lo Step 10, Fase 2: fiumi e strade a tasselli, aggiornamenti che toccano solo ciò che cambia

**Il problema.** Misurato che cosa costa al browser un aggiornamento degli elementi della vista, layer per layer
(50k celle, politica, scala 4, mappa ferma, entrano gli elementi di 480 pixel in più): quante piastrelle del
livello della mappa ridisegna, e in quanto tempo di rasterizzazione.

| Layer | Prima | Dopo |
|---|---|---|
| Fiumi (33 elementi) | 60 piastrelle, 450–750 ms | 0 |
| Icone delle città (103) | 47, 478 ms | 21, 80–95 ms |
| Strade (82) | 24, 160 ms | 0 |
| Etichette e segnalini (216) | in un livello a parte, 6 ms | uguale |
| Tutti insieme | 100, 630 ms | 61, 89 ms |

60 piastrelle sono tutta la mappa in vista e i suoi dintorni. Le cause:
- **Fiumi.** Il gruppo dei fiumi ha la maschera delle terre. Ogni fiume che entra o esce cambia il riquadro del
  gruppo, e il browser ridisegna tutto ciò che la maschera copre. Senza maschera le piastrelle sono 18, con le
  forme non visibili nessuna.
- **Icone delle città.** Ogni aggiornamento riscriveva tutte le icone della vista, anche quelle rimaste.
- **Strade.** Una strada che entra fa ridisegnare tutto il suo riquadro, che per una strada lunga è grande.

**Rimedi.**
- **Fiumi a tasselli** (`draw-rivers.ts`). Ogni fiume è un riempimento, e la maschera delle terre è dipinta nei
  tasselli: il gruppo non ne ha più una. Le forme dei fiumi in vista restano nel gruppo, non visibili, perché il
  puntatore le trovi (`hit: "fill"`). Il fiume aperto nell'editor è una forma sopra i tasselli, che lo lasciano
  fuori: segue il trascinamento subito, e resta una forma finché i tasselli non lo mostrano di nuovo. Il contorno
  rosso dall'elenco dei fiumi e i colori dei bacini funzionano come prima. Con un filtro i fiumi restano forme.
- **Strade a tasselli** (`draw-routes.ts`). Le strade di ogni gruppo sono una linea sola nei tasselli del gruppo,
  con il suo tratteggio; le forme in vista restano per il puntatore. La strada aperta nell'editor e quella in
  disegno nel creatore sono forme sopra i tasselli, come il fiume. Un gruppo con filtro o maschera resta a forme.
  Gli elenchi dei gruppi di strade leggono solo i figli di `#routes`: dentro ogni gruppo ora c'è anche il gruppo
  dei tasselli.
- **Icone delle città** (`draw-burg-icons.ts`). Un'icona che resta tiene il suo elemento: si toccano solo quelle
  che entrano, escono o cambiano. Gruppi cambiati o attributi lasciati da altri fanno riscrivere tutto, come prima.
- **I tasselli seguono l'anticipo** (`viewport-renderer.ts`, `tiles.ts`). Con l'anticipo gli aggiornamenti sono
  rari, e i tasselli venivano chiesti solo lì: una striscia poteva restare sfocata fino all'aggiornamento dopo.
  Ora i tasselli sono chiesti per tutto ciò che l'anticipo prepara, e quelli fuori vista compaiono insieme quando
  sono tutti pronti: ogni gruppo di tasselli mostrato fa ridisegnare la vista una volta.

**Come cambia l'aspetto.** I tasselli sfumano i bordi, le forme no. I fiumi sottili, che a vista intera erano
puntini scuri, sono linee continue e più chiare. Le strade hanno i trattini negli stessi punti, con i bordi
sfumati.

**Misure** (stessi gesti di prima, zoom fluido, da 2 a 4 prove l'una):

| | Solo anticipo | Con fiumi, strade e icone |
|---|---|---|
| Spostamento, politica: fotogrammi mostrati | 58 | 59–61 |
| Spostamento, politica: rasterizzazione | 1,5–2,0 s | 1,4–2,0 s |
| Spostamento, politica: intervallo più lungo | 269–289 ms | 270–462 ms |
| Spostamento, fisica: fotogrammi mostrati | 63 | 54–57 |
| Spostamento, fisica: rasterizzazione | 1,4 s | 1,3–1,6 s |
| Spostamento, fisica: intervallo più lungo | 234 ms | 306–353 ms |
| Zoom indietro, politica: fotogrammi, rasterizzazione | 68–71, 5,0–5,5 s | 83–88, 4,7–4,8 s |
| Zoom avanti, politica: fotogrammi, rasterizzazione | 84–89, 2,5–2,8 s | 87, 2,8–3,3 s |

- **Lo zoom indietro guadagna**: circa un quinto di fotogrammi in più, e il thread principale scende da 2,2 a
  1,7–2,0 s.
- **Lo spostamento intero non migliora su questa macchina, e la pausa più lunga si allunga.** Con i soli fiumi a
  tasselli era a 57–62 fotogrammi e 194–239 ms. Ogni layer portato ai tasselli toglie lavoro agli aggiornamenti e
  ne aggiunge ai tasselli: più immagini da dipingere e da mostrare a ogni tratto di anticipo. Qui i processori
  sono 4 e i tre worker che dipingono tolgono tempo al browser mentre ridisegna (con un worker solo le pause
  all'aggiornamento scendono da 138–246 a 95–169 ms), e ogni gruppo di tasselli mostrato ridisegna la vista.
  Con più processori e una GPU il conto è diverso, e non è misurato.

**Verifiche** (50k celle, tasselli accesi).
- Tasselli contro forme, stessa vista: differenze solo lungo i bordi dei fiumi (2.384 pixel su 1,3 milioni oltre
  24 livelli su 255 a scala 4, nessuno a scala 12).
- Il puntatore trova il fiume sotto i tasselli, e il clic apre l'editor. Durante il trascinamento di un punto di
  controllo il corso cambia subito e i tasselli non vengono ridipinti; alla chiusura il fiume torna ai tasselli
  senza sparire.
- Contorno dall'elenco, bacini accesi e spenti, colore cambiato, filtro messo e tolto, layer spento e riacceso,
  editor dell'altimetria: nessun errore, e l'immagine torna identica pixel per pixel.
- Salvataggio `.map` e copia della mappa intera per l'esportazione: tutti i 607 fiumi come forme visibili, con la
  maschera, senza tasselli né attributi del motore.
- Strade: tasselli e forme hanno i trattini negli stessi punti (differenze solo sui bordi: 4.475 pixel su 1,3
  milioni oltre 24 livelli a scala 4). Clic su una strada, trascinamento di un punto di controllo, chiusura
  dell'editor, strada in disegno, contorno dall'elenco, colore di un gruppo, filtro messo e tolto, layer spento e
  riacceso, editor dell'altimetria: nessun errore, e l'immagine torna identica. I gruppi offerti dall'editor sono
  i tre di prima. Salvataggio e copia per l'esportazione: 1.124 strade come forme, senza tasselli.
- Test nuovi in `draw-rivers.test.ts`, `draw-routes.test.ts`, `draw-burg-icons.test.ts`, `tile-painter.test.ts`,
  `viewport-renderer.test.ts`.

**Limiti noti.**
- **Ogni gruppo di tasselli mostrato fa ancora ridisegnare la vista.** Dove compare un tassello fine il livello
  di base va nascosto, e il ritaglio che lo fa copre tutta la mappa: cambiarlo ridisegna tutto. Ora succede una
  volta per tratto di anticipo, non a ogni arrivo. *Risolto nella sezione seguente.*
- **Troppi tasselli per cella.** Ogni gruppo ha i suoi: 13 immagini per cella sulla politica. Confini, strade e
  costa stanno uno sopra l'altro senza nulla in mezzo, e potrebbero stare nello stesso tassello: 7 immagini
  diventerebbero 1. È il passo che dovrebbe far guadagnare lo spostamento.
- **Mentre i tasselli arrivano**, ognuno costa al thread principale un ricalcolo dei livelli: circa 2 ms per
  fotogramma di spostamento, contro 0,4 di prima.
- **Il fiume o la strada aperti nell'editor** sono forme senza sfumatura dei bordi: appaiono un po' più netti
  degli altri.
- **Difetto trovato e non corretto.** Scrivere lo stile delle etichette da zoomati riporta le etichette alla
  grandezza di scala 1 fino allo zoom successivo. Non dipende da questo lavoro.

### Cosa fa lo Step 10, Fase 2: uno spostamento che non ridisegna la vista

**Il problema.** Uno spostamento aveva due o tre pause da 270 a 460 ms: a ogni gruppo di tasselli mostrato
(190–290 ms) e a ogni aggiornamento degli elementi della vista (260–340 ms). In ognuna il browser ridisegnava
tutta la mappa in vista: 35 piastrelle da 7 a 14 ms l'una, per pochi elementi cambiati.

**Le cause**, lette nel codice di Chromium (`cc/base/invalidation_region.cc`, `pending_layer.cc`) e confermate
con prove:
- **Il ritaglio.** Il livello di base era nascosto sotto i tasselli fini da un ritaglio grande quanto la mappa.
  Cambiare un ritaglio fa ridisegnare tutto ciò che copre.
- **Più di 256 cambi in un fotogramma.** Per ogni livello il browser tiene al massimo 256 rettangoli da
  ridisegnare; oltre, ridisegna il riquadro che li contiene tutti, cioè la vista. Un aggiornamento con anticipo
  ne faceva circa 270 nel livello della mappa: 125 pezzi di tassello nuovi, 29 tolti, 116 icone di città. Provato
  limitando i pezzi nuovi: fino a 100 le piastrelle ridisegnate sono 11, da 115 in su sono 35.
- **Un pezzo lontano dagli altri diventa un livello a sé.** Il browser unisce in un livello solo i pezzi vicini.
  Un tassello che compare lontano dal resto diventa un livello, e tutto ciò che gli sta sopra lo segue: a scala 3,
  dopo uno spostamento, i livelli erano 42 invece di 7.

**Rimedi.**
- **Nessun ritaglio** (`tiles.ts`, `tile-grid.ts`). Di ogni tassello si mostra ciò che i livelli sopra lasciano
  in vista: l'immagine intera, oppure i suoi pezzi attorno al riquadro coperto (`getSeen`). Vale anche per il
  livello di base.
- **Un livello copre per riquadri completi** (`getCover`). Ciò che un livello nasconde è il più grande riquadro
  di tasselli tutti mostrati, uno solo. Un tassello fuori dal riquadro aspetta nascosto che la sua riga o la sua
  colonna sia completa. Così attorno a un riquadro i pezzi sono al più quattro per tassello di sotto, e non uno
  per cella vuota.
- **Due elementi grandi quanto tutti i tasselli** in ogni gruppo (`place`), senza riempimento: tengono i tasselli
  del gruppo nello stesso livello del browser, dovunque compaiano. Sono grandi quanto la griglia del livello di
  base, che sporge oltre i bordi della mappa.
- **Le icone delle città in un livello loro** (`index.css`, `Tiles.anchor`). Entrano ed escono a centinaia, e a
  zoom basso sono tutte quelle della vista. Nel loro livello ridisegnarle costa poco, in quello della mappa fa
  superare il limite. Anche lì un elemento grande quanto i tasselli le tiene insieme: senza, erano 44 livelli.

**Come cambia l'aspetto.** A riposo nulla. Mentre i tasselli di un livello nuovo arrivano, compaiono a riquadri
che crescono per righe e colonne intere, non uno alla volta.

**Misure** (stessi gesti di prima, zoom fluido; 2 prove per lo spostamento, da 10 a 11 per lo zoom, alternate
tra il codice di prima e questo):

| | Prima | Dopo |
|---|---|---|
| Spostamento, politica: intervallo più lungo | 270–462 ms | 75–77 ms |
| Spostamento, politica: rasterizzazione | 1,4–2,0 s | 0,24 s |
| Spostamento, politica: fotogrammi mostrati | 59–61 | 63 |
| Spostamento, fisica: intervallo più lungo | 306–353 ms | 63–74 ms |
| Spostamento, fisica: rasterizzazione | 1,3–1,6 s | 0,17–0,21 s |
| Spostamento, fisica: fotogrammi mostrati | 54–57 | 62–63 |
| Zoom avanti, politica: rasterizzazione | 2,0–3,4 s | 1,6–2,9 s |
| Zoom avanti, politica: attesa più lunga | 239–305 ms | 224–360 ms |
| Zoom indietro, politica: rasterizzazione | 3,7–5,3 s | 3,4–6,0 s |
| Zoom indietro, politica: attesa più lunga | 204–415 ms, a metà 283 | 295–520 ms, a metà 410 |

- **Lo spostamento mostra un fotogramma per ogni movimento del puntatore** (63 è il tetto della prova), con
  intervalli di 33 ms a metà e 35–40 al novantesimo percentile. Il livello della mappa ridisegna 33 piastrelle in
  tutto il gesto, contro 35 a ogni pausa di prima.
- **Trascinamento lento di 100 pixel, un aggiornamento solo** (politica): l'attesa più lunga passa da 267–330 a
  44–45 ms a scala 4. A scala 3 è di 118 ms (231 senza il livello delle icone), a scala 8 di 52 ms.
- **Lo zoom avanti tiene il ritmo e disegna meno.** In volo arriva allo schermo un'immagine nuova per ogni scatto
  di rotella, prima e dopo (57–58 e 59 nel gesto). I fotogrammi contati scendono da 85–91 a 73–85: quelli in più
  erano la stessa immagine mostrata di nuovo mentre il browser finiva di ridisegnare la vista dopo un
  atterraggio, cosa che ora finisce prima (370 ms di rasterizzazione dopo il primo atterraggio, contro 680).
- **Lo zoom indietro ha la pausa più lunga più spesso sui 400 ms che sui 300** nelle prove alternate, a lavoro
  totale uguale; in quattro prove successive sullo stesso codice è stata di 245–373 ms. La pausa è lunga quando
  un atterraggio in volo capita mentre i worker dipingono un livello intermedio: con 4 processori il browser
  disegna la vista a metà velocità (20 ms a piastrella invece di 10). Che un livello sia chiesto in volo dipende
  dal caso, nel codice di prima come in questo: 80 ms senza scatti di rotella valgono come zoom fermo, e sotto
  carico gli scatti arrivano alla pagina a gruppi, con vuoti più lunghi. In una prova i worker dipingono da 70 a
  225 tasselli durante il gesto, in un'altra 10.
- **Corretti insieme due difetti dei tasselli in volo** (`update` in `tiles.ts`). I 400 ms previsti per seguire
  un volo lungo non scattavano: ogni controllo dello zoom fermo li azzerava. E i tasselli dipinti durante un
  volo, che aspettano un atterraggio per comparire, erano buttati se il livello cambiava prima: lavoro perso.
  Ora a un atterraggio in volo i tasselli sono chiesti per il livello della vista, se non è più grossolano di
  quello chiesto prima e sono passati 400 ms, e quelli già dipinti restano finché il livello nuovo non è
  completo. Nello zoom avanti di prova, da scala 1 a 10, all'arrivo si vedono subito i 12 tasselli del livello
  intermedio, e quello finale è completo dopo 750 ms. Prima dipendeva dal caso se il livello intermedio fosse
  chiesto in volo (2 prove su 3) e se facesse in tempo a comparire. Attese agli atterraggi, 3 prove alternate:
  al primo 165–172 ms contro 166–256, all'ultimo 278–315 contro 234–293. Lo zoom indietro resta com'era.

**Verifiche** (50k celle, tasselli accesi).
- Tasselli contro forme, stessa vista, a scala 1, 3, 4 e 12, a riposo e dopo uno spostamento: da 495 a 2.337
  pixel su 1,3 milioni oltre 64 livelli su 255, sparsi lungo i bordi. Nessuna cella vuota o doppia.
- Zoom con i worker rallentati di 250 ms (4→8, 8→4, 4→2,2, 2,2→4): nelle immagini prese mentre i livelli si
  scambiano, il riquadro peggiore di 12.000 pixel differisce da quello finale in 516. Nessuna area vuota o doppia.
- Livelli del browser dopo uno spostamento, a scala 3 e 4: 7, come a riposo.
- Icone delle città dopo uno zoom animato avanti e indietro: nitide, uguali a quelle disegnate da ferme.
- Zoom, volo, cambi di stile, editor dell'altimetria, mappa nuova, salvataggio e caricamento, tasselli spenti,
  fiumi e strade negli editor: nessun errore, e i cambi di stile tornano identici pixel per pixel. Salvataggio
  `.map` e copia per l'esportazione: senza tasselli né elementi del motore.
- Test nuovi in `tile-grid.test.ts` e `draw-burg-icons.test.ts`.

**Limiti noti.**
- **Il limite di 256 resta, per fotogramma.** I gruppi a tasselli sono 10 sulla politica: una riga e una colonna
  nuove nello stesso fotogramma arrivano a circa 200 cambi. Un tassello solo per confini, strade e costa (7
  gruppi in 1) allontana il limite. *Fatto in parte nella sezione seguente: da 10 a 6.*
- **I worker che dipingono rallentano il browser che disegna**, dove i processori sono pochi: un atterraggio
  che capita mentre arrivano tasselli dura fino al doppio. Succede alla fine di ogni zoom, e in volo quando la
  rotella fa una pausa oltre gli 80 ms. Il rimedio è avere meno da dipingere: un tassello solo per i layer vicini.
- **Restano pause di 65–80 ms agli aggiornamenti**, lavoro del thread principale: i segnalini sono ancora
  riscritti tutti ogni volta. *Fatto in seguito: è toccato solo ciò che cambia.*
- **Il livello di etichette e segnalini** cambia riquadro a ogni aggiornamento ed è ridisegnato intero. Costa
  poco (piastrelle da 0,2 ms).
- **Nessuna misura con una GPU.**

### Cosa fa lo Step 10, Fase 2: un tassello per i gruppi vicini

**Il problema.** Sulla mappa politica i gruppi mostrati a tasselli erano 10, sette dei quali di sole linee:
confini di stato e di provincia, strade, sentieri, rotte, costa del mare e dei laghi. Ognuno aveva i suoi
tasselli: per ogni cella della vista sette immagini quasi vuote da dipingere, caricare e disegnare. Prova fatta
prima di cominciare, con sei dei sette gruppi non mostrati: a un atterraggio di zoom indietro una piastrella del
browser costa 4,6–6,2 ms invece di 10–12.

**Rimedio** (`tiles.ts`, `tile-sharing.ts`). I gruppi vicini dello stesso layer, senza nulla disegnato in mezzo,
condividono i tasselli: uno per i due confini, uno per strade, sentieri e rotte, uno per le due coste. Sulla
politica le immagini per cella scendono da 10 a 6.
- **Dove stanno i tasselli** (`compose`). Nel gruppo meno trasparente. L'opacità di un gruppo attenua tutto ciò
  che contiene, quindi gli altri gruppi sono dipinti più tenui di quanto manca: opacità propria divisa per quella
  del gruppo che ospita (`getFade`).
- **Chi resta da solo** (`canShare`). Un gruppo con filtro, maschera, ritaglio, trasformazione o fusione, uno a
  icone e uno dipinto sotto una maschera: il loro aspetto non si ottiene dentro un altro gruppo. Con lo stile
  *night* i confini di stato hanno un filtro e le strade una maschera: i tasselli sono 6 invece di 8.
- **I gruppi cambiano compagnia senza svuotare la vista** (`share`). A ogni disegno e a ogni cambio di stile i
  gruppi sotto lo stesso genitore sono divisi di nuovo in file di vicini. Una fila tiene i tasselli di uno dei
  suoi gruppi, che restano in vista finché non sono ridipinti.
- **Fra layer diversi no.** Un tassello solo per tutti e sette toglierebbe altre 2 immagini per cella, ma
  spegnere un layer lascerebbe le sue linee in vista per 0,3–0,5 s, il tempo di ridipingere i tasselli comuni.

**Come cambia l'aspetto.** Dove le linee di due gruppi si incrociano, quella sopra copre quella sotto: prima,
con le opacità sotto 1, quella sotto traspariva. Tasselli separati contro condivisi, stessa vista a scala 1, 3,
4 e 12: nessun pixel oltre 24 livelli su 255, e 1, 10, 1 e 9 pixel oltre 8.

**Misure** (stessi gesti di prima, politica, zoom fluido; 3 prove per lo zoom e 2 per lo spostamento, alternate
tra il codice di prima e questo):

| | Prima | Dopo |
|---|---|---|
| Zoom avanti da scala 1 a 10: tasselli dipinti | 320 | 192 |
| Zoom avanti: rasterizzazione | 1,8–2,6 s | 1,1–1,6 s |
| Zoom avanti: attesa al primo atterraggio | 177–190 ms | 153–171 ms |
| Zoom avanti: attesa all'ultimo atterraggio | 289–334 ms | 261–340 ms |
| Zoom avanti: livello finale completo dopo il gesto | 750 ms | 600 ms |
| Zoom indietro: rasterizzazione | 3,8–5,4 s | 3,3–4,4 s |
| Zoom indietro: pausa più lunga fra due immagini nuove | 294–440 ms | 252–315 ms |
| Zoom indietro: lavoro del thread principale | 1,7–2,4 s | 1,3–1,9 s |
| Spostamento: rasterizzazione | 260–333 ms | 209–226 ms |
| Spostamento: lavoro del thread principale per i fotogrammi | 677–736 ms | 582–644 ms |

- **Al primo atterraggio dello zoom avanti** il livello della mappa ridisegna le stesse 36 piastrelle in
  226–259 ms invece di 280–290.
- **Lo spostamento mostra gli stessi fotogrammi** (62–64): era già al tetto della prova. Scende il lavoro per
  mostrarli, di cui il ricalcolo dei livelli del browser da 182–212 a 128–149 ms.
- **Il tempo di arrivo del livello finale** è letto ogni 150 ms, in una prova per parte.

**Verifiche** (50k celle, tasselli accesi).
- Tasselli contro forme con gli stili *default*, *night*, *darkSeas*, *clean*, *ancient* e *watercolor*: gli
  stessi pixel diversi dei tasselli separati (per *default* 1.692 contro 1.688 oltre 64 livelli).
- Opacità di un gruppo alzata sopra quella del vicino: i tasselli passano nel gruppo. Abbassata: tornano. Un
  filtro sui sentieri: tornano forme, e strade e rotte, non più vicine, hanno un tassello a testa. Tolto il
  filtro: di nuovo uno per tutti e tre. Ogni volta tasselli e forme coincidono come prima.
- Confini e costa spenti e riaccesi, editor dell'altimetria, tasselli spenti e riaccesi, mappa nuova,
  salvataggio e caricamento, editor di fiumi e strade, esportazione: nessun errore. Salvataggio `.map` e copia per
  l'esportazione senza tasselli.
- Zoom con i worker rallentati: nelle immagini prese mentre i livelli si scambiano, il riquadro peggiore di
  12.000 pixel differisce da quello finale in 516, come prima. Nessuna area vuota o doppia.
- Test nuovi in `tile-sharing.test.ts`.

**Limiti noti.**
- **Cambiare l'opacità di un gruppo che condivide ridipinge i tasselli** (0,3–0,5 s). Da solo, il gruppo cambia
  all'istante.
- **Un gruppo che lascia la fila** (prende un filtro, è tolto) resta nei tasselli finché non sono ridipinti.
- **La strada in modifica**, mostrata come forma, può stare sotto le linee di un altro gruppo quando i tasselli
  sono in un gruppo che viene dopo il suo.
- **La pausa dello zoom indietro dipende ancora dal caso**: è lunga quando un atterraggio capita mentre i worker
  dipingono. Ora dipingono il 40% in meno.
- **Nessuna misura con una GPU.**

### Cosa fa lo Step 10, Fase 2: ghiacci, laghi e stati a tasselli

**Il problema.** A ogni ridisegno della vista (ogni fotogramma di uno spostamento, ogni atterraggio di uno zoom)
il browser ridisegna da capo i gruppi rimasti forme SVG. Misura del costo di un ridisegno intero della vista
ferma, politica, 50k celle, un gruppo tolto alla volta: 210–243 ms di rasterizzazione, di cui
- **l'ombra dei ghiacci** (`filter` su `#ice`) circa 50 ms, il 22%, anche senza ghiaccio in vista: il filtro
  lavora su tutta la vista;
- **la maschera dei laghi** (`mask` su `#lakes`) 20–25 ms, il 10%;
- **gli stati** 20–40 ms, fra riempimenti e maschera della terra;
- **le opacità** dei gruppi di confini, strade, ghiacci e laghi 13–25 ms in tutto;
- **aloni ed etichette** quasi nulla.

**Rimedio.** I tre gruppi passano a tasselli, e i tasselli portano dentro il filtro e la maschera del gruppo,
che il browser non applica più.
- **Ghiacci** (`draw-ice.ts`). Una forma sola per tutti i pezzi, riempita e contornata. I poligoni restano nel
  gruppo, non visti, per il puntatore. Con l'editor dei ghiacci aperto tornano forme: l'editor sposta i poligoni
  stessi. Alla chiusura restano in vista finché i tasselli non li mostrano (`data-shaped`).
- **L'ombra dipinta dai worker** (`ShadowOp`, `filter-style.ts`). Un filtro è riconosciuto come ombra se sfoca
  l'alfa di ciò che filtra, lo sposta o no, e ci mette sopra l'originale: i tre `dropShadow` dell'app. Il
  tassello è dipinto più largo di quanto l'ombra arriva e poi ritagliato, così l'ombra di ciò che sta nel
  tassello accanto cade anche in questo. Un altro filtro lascia il gruppo a forme.
- **Laghi** (`draw-lakes.ts`). Un insieme di tasselli per gruppo di laghi, con l'ombra del gruppo e il taglio
  della maschera dell'acqua dipinti dentro (`getWaterCover`). La maschera viene tolta dal layer quando nessun
  gruppo è rimasto a forme (regola `:has` in `index.css`). Un gruppo con le increspature resta a forme.
- **Stati** (`draw-states.ts`). I riempimenti nell'ordine in cui il gruppo li disegna, tagliati dalla maschera
  della terra dipinta dentro. Le forme restano nel gruppo senza riempimento: gli aloni sono ritagliati su di
  loro. L'editor della diplomazia, che ricolora le forme, richiama `tileStates`.
- **Stati con un filtro.** Uno che legge l'alfa (ombra, contorno) lascia gli stati a forme: nei tasselli i
  riempimenti sono sfumati al bordo, e fra due stati vicini l'ombra si vedrebbe come una riga scura. Un altro
  (*splotch* dello stile *cinderwood*) lavora sui tasselli, con la maschera lasciata al gruppo perché viene dopo.
- **Difetto già presente, corretto.** Chiudendo l'editor della diplomazia gli stati tenevano i colori delle
  relazioni: `Layers.show` non ridisegna un layer già acceso. Ora sono ridisegnati.

**Misure** (politica, 50k celle, zoom fluido, prove alternate tra il codice di prima e questo).

| | Prima | Dopo |
|---|---|---|
| Un ridisegno della vista ferma a scala 1: rasterizzazione | 211–242 ms | 163–181 ms |
| Lo stesso a scala 3 | 205–239 ms | 133–167 ms |
| Lo stesso a scala 10 | 202–282 ms | 142–150 ms |
| Zoom avanti da scala 1 a 10: attesa al primo atterraggio | 159–165 ms | 84–132 ms |
| Zoom avanti: attesa all'ultimo atterraggio | 248–285 ms | 200–234 ms |
| Zoom avanti: pausa più lunga fra due immagini nuove | 221–231 ms | 143–198 ms |
| Zoom avanti: rasterizzazione | 1,4–1,7 s | 1,5–1,7 s |
| Zoom avanti: lavoro del thread principale per i fotogrammi | 589–654 ms | 706–880 ms |
| Zoom indietro: rasterizzazione | 3,6–4,8 s | 2,4–2,8 s |
| Zoom indietro: attese agli atterraggi | 185–304 ms | 107–209 ms |
| Zoom indietro: pausa più lunga fra due immagini nuove | 274–339 ms | 170–182 ms |
| Zoom indietro: fotogrammi mostrati | 62–77 | 83–93 |
| Zoom indietro: lavoro del thread principale per i fotogrammi | 1,7–2,2 s | 1,2–1,4 s |
| Spostamento: fotogrammi mostrati | 62 | 62–64 |
| Spostamento: rasterizzazione | 193–196 ms | 199–223 ms |
| Spostamento: lavoro del thread principale per i fotogrammi | 614–625 ms | 685–782 ms |

- **A un atterraggio il livello della mappa costa meno della metà**: nello zoom indietro da 31–41 piastrelle
  in 307–550 ms a 22–65 in 111–202 ms.
- **Lo spostamento paga i tasselli in più.** Stessi fotogrammi (62–64 è il tetto della prova), ma il thread
  principale lavora il 15–20% in più: circa 6 ms a fotogramma invece di 5. Il ricalcolo dei livelli del browser
  passa da 143–163 a 193–253 ms in tutto il gesto. Con i tre gruppi riportati a forme nello stesso codice
  torna a 618 e 158 ms. Viene da stati e laghi, che hanno tasselli da far arrivare lungo il gesto; i ghiacci,
  fuori vista, non pesano. Con i tasselli già al loro posto la differenza è 492 ms contro 419.
- **Lo zoom avanti** paga lo stesso lavoro in più del thread principale, e ha le attese più corte.

**Verifiche** (50k celle, tasselli accesi).
- **Ghiacci.** Tasselli e forme coincidono salvo la sfumatura dei bordi e un'ombra più morbida. Il clic trova
  il pezzo e apre l'editor; trascinato, il pezzo segue; chiuso l'editor tornano i tasselli. Riempimento
  cambiato, filtro tolto, ombra più larga: ridipinti. Filtro *splotch*: forme. Pezzo aggiunto e tolto.
- **Laghi.** Tasselli contro forme a scala 1, 5 e 14: nessun pixel oltre 64 livelli su 255. Il clic trova il
  lago. Lago passato a un altro gruppo, a un gruppo nuovo, gruppo rinominato e tolto: i tasselli seguono.
  Increspature accese: quel gruppo a forme e la maschera di nuovo sul layer. Ombra dello stile dipinta.
- **Stati.** Tasselli contro forme a scala 1, 4 e 12, con e senza aloni: nessun pixel oltre 64 livelli. Colori
  della diplomazia nei tasselli come nelle forme, e colori propri al ritorno. Stato ricolorato, opacità, filtri.
- **Per tutti e tre.** Layer spento e riacceso, editor dell'altimetria, salvataggio `.map` e copia per
  l'esportazione senza tasselli né segni.
- **Il resto.** Le prove di tasselli, strade, linee, fiumi, esportazione e scambio dei livelli con i worker
  rallentati: nessun errore, riquadro peggiore 516 pixel su 12.000 come prima sulla fisica, 155 sulla politica.
  Nove stili, tasselli contro
  forme: gli stessi pixel oltre 64 livelli di prima (*default* 1.704 contro 1.692, *night* 1.323 contro 1.335,
  *light* 3.848 contro 3.835, *darkSeas* 18.565 contro 18.577).
- Test nuovi in `filter-style.test.ts`, `tile-painter.test.ts` e `tile-sharing.test.ts`.

**Limiti noti.**
- **L'ombra dei tasselli è più morbida** di quella SVG, che l'app disegna senza sfumare i bordi.
- **Solo le ombre sono dipinte.** Con un altro filtro ghiacci e laghi restano forme, con il costo di prima.
- **Un gruppo di laghi con le increspature** resta a forme e riporta la maschera sul layer. *Fatto in seguito: anche
  le increspature sono a tasselli.*
- **I gruppi di laghi non condividono i tasselli**: ognuno porta la sua maschera.
- **Dopo un cambio di gruppo di un lago** i tasselli seguono in 0,3–0,5 s.
- **Lo spostamento costa di più al thread principale**, come nelle misure. *Fatto nella sezione seguente: ora
  costa meno di prima di questo passo.*
- **Le opacità dei gruppi** costano ancora 13–25 ms a ridisegno: si possono dipingere nei tasselli. *Scartato in
  seguito: guadagno del 10% e righe visibili fra i tasselli.*
- **Ai livelli profondi** il margine per l'ombra cresce con lo zoom: va limitato prima della Fase 3.
- **Nessuna misura con una GPU.**

### Cosa fa lo Step 10, Fase 2: tasselli caricati fuori dalla pagina

**Il problema.** Con ghiacci, laghi e stati a tasselli lo spostamento faceva lavorare il thread principale il
15–20% in più. Contati i cambi della pagina durante il gesto: ogni gruppo ne fa pochi e uguali (11 immagini, 5
pezzi), ma i fotogrammi toccati erano 35 invece di 19. Ogni tassello dipinto entrava nella pagina appena
arrivato, nascosto, per essere caricato. A ogni elemento aggiunto il browser ricalcola i livelli della mappa,
anche se l'elemento non si vede.

**Rimedio** (`present` e `showReady` in `tiles.ts`). L'immagine si carica prima di entrare nella pagina, ed
entra con le altre pronte nello stesso fotogramma in cui diventa visibile. Che un'immagine SVG si carichi fuori
dalla pagina è provato una volta, al primo tassello, con un'immagine di un pixel (`tryOffPage`): finché la
prova non riesce, e in un browser dove non riesce, i tasselli si caricano nella pagina come prima.

**Come cambia l'aspetto.** Nulla. A riposo la stessa immagine dell'ultimo commit a scala 1, 3, 4 e 12: al più
126 pixel diversi, entro 8 livelli su 255. Prova a parte: un'immagine caricata fuori dalla pagina e messa al
posto di un'altra compare nel fotogramma successivo, 13 fotogrammi su 13 senza vuoti.

**Misure** (politica dove non è detto altro, zoom fluido; 7 prove per lo zoom e 3 per lo spostamento, alternate
tra l'ultimo commit e questo codice):

| | Prima | Dopo |
|---|---|---|
| Spostamento: fotogrammi in cui i tasselli cambiano la pagina | 35 | 2 |
| Spostamento: lavoro del thread principale per i fotogrammi | 669–849 ms | 456–522 ms |
| Spostamento: di cui ricalcolo dei livelli del browser | 199–261 ms | 35–38 ms |
| Spostamento, fisica: lavoro del thread principale per i fotogrammi | 705–922 ms | 502–513 ms |
| Spostamento: fotogrammi mostrati | 63–64 | 62–63 |
| Spostamento: rasterizzazione | 170–189 ms | 207–226 ms |
| Zoom avanti: lavoro del thread principale per i fotogrammi | 700–1035 ms, a metà 955 | 549–702 ms, a metà 665 |
| Zoom indietro: lavoro del thread principale per i fotogrammi | 1,2–1,7 s, a metà 1,56 | 1,0–1,5 s, a metà 1,22 |
| Zoom avanti: attesa al primo atterraggio | 88–198 ms, a metà 123 | 97–221 ms, a metà 124 |
| Zoom avanti: attesa all'ultimo atterraggio | 181–277 ms, a metà 215 | 199–306 ms, a metà 245 |
| Zoom indietro: attese agli atterraggi | 113–297 ms, a metà 177 | 122–304 ms, a metà 160 |
| Zoom indietro: pausa più lunga fra due immagini nuove | 198–260 ms | 182–239 ms |

- **Lo spostamento ora costa meno di prima dei ghiacci, laghi e stati a tasselli**, quando era a 614–625 ms.
- **L'ultimo atterraggio dello zoom avanti** è più lungo di 30 ms a metà, dentro la dispersione delle prove. Lì
  le immagini del livello finale entrano tutte nello stesso fotogramma.

**Verifiche** (50k celle, tasselli accesi). Zoom con i worker rallentati su fisica e politica: riquadro
peggiore 516 e 155 pixel su 12.000, come prima, nessuna area vuota. Tasselli contro forme a riposo e dopo uno
spostamento: gli stessi numeri di prima. Le prove di tasselli, linee, fiumi, strade, ghiacci, laghi, stati ed
esportazione: nessun errore.

**Limiti noti.**
- **Provato su Chromium.** In un browser che non carica un'immagine SVG fuori dalla pagina resta il modo di
  prima, senza guadagno.
- **Nessuna misura con una GPU.**

### Cosa fa lo Step 10, Fase 2: province, culture, religioni e biomi a tasselli

**Il problema.** Nelle viste province, culture, religioni e biomi le aree erano ancora forme SVG tagliate dalla
maschera della terra: a ogni ridisegno della vista il browser le ridisegnava da capo, come faceva con gli stati.
In più, con gli stati a tasselli, il pennello degli stati mostrava per un attimo il colore di prima al rilascio:
l'anteprima spariva subito, i tasselli seguivano dopo.

**Rimedio.** Le cinque viste ad aree passano dallo stesso codice (`isoline-fills.ts`).
- **`drawFillPaths`** mette le aree nel loro gruppo e le mostra a tasselli. Le forme restano nel gruppo senza
  riempimento: gli editor le leggono, e gli aloni degli stati sono ritagliati su di loro.
- **`describeFills`** descrive ai worker ciò che il gruppo disegna: ogni area riempita nel suo ordine, il
  contorno che il gruppo dà a tutte (culture e religioni), le righe che chiudono i vuoti con tratteggio e
  terminali del gruppo, e il taglio della maschera della terra.
- **Un'area ricolorata o tolta sul posto** (`recolorFillPaths`, `removeFillPaths`) rifà i tasselli da sola, una
  volta per tutte le aree cambiate insieme. L'editor della diplomazia non richiama più nulla.
- **Il contorno che un editor dà a un'area** (riga puntata negli editor di culture, religioni, province e biomi)
  resta una forma e si vede sopra i tasselli, tagliato dalla terra (regole in `index.css`).
- **Giunzioni** (`joined` in `tile-painter.ts`). Due riempimenti sfumati affiancati coprono ciascuno metà dei
  pixel di confine: lì si vedeva un quarto di ciò che sta sotto, una riga chiara fra due aree. Ogni area è
  dipinta con una riga del suo colore larga un pixel del tassello lungo il bordo, che li copre interi.
- **Filtri.** Uno che legge l'alfa (ombra) lascia le aree a forme. Un altro (*splotch*, sfocatura) lavora sui
  tasselli, con la maschera lasciata al gruppo. Per le province il filtro sta sul gruppo che le contiene.
- **Un colore a tratteggio** (`url(#hatch…)`) lascia il gruppo a forme: è un motivo della pagina.
- **L'anteprima del pennello** (`paint-editor.ts`) resta finché i tasselli non mostrano la pennellata
  (`Tiles.whenSettled`). Vale per i cinque pennelli. Lo stesso aggancio sostituisce quello dei ghiacci.
- **Due difetti degli stati a tasselli, corretti.** Uno stato a tratteggio era dipinto con il colore dello stato
  precedente. La maschera della terra restava anche sul gruppo, applicata dal browser a ogni ridisegno: la regola
  che la toglie perdeva contro quelle per id.
- **Difetto già presente, corretto.** Nell'editor dei biomi, lasciata una riga, il bioma teneva un contorno.

**Come cambia l'aspetto.** I confini fra le aree sono sfumati invece che a scalini, come con l'opzione di
disegno più curato. Il confine fra due aree cade fino a mezzo pixel del tassello più in là. Tasselli contro
forme sfumate a scala 3, cinque viste, quindici stili: al più 233 pixel oltre 64 livelli su 255 (biomi a opacità
piena). Sulla politica, contro il commit precedente: differenze entro 41 livelli.

**Misure** (50k celle, prove alternate tra il commit precedente e questo codice).

| | Prima | Dopo |
|---|---|---|
| Un ridisegno della vista ferma, culture, a scala 1 / 3 / 10: rasterizzazione | 187–204 / 224–236 / 185–190 ms | 123–129 / 146–207 / 124–141 ms |
| Lo stesso, biomi | 240–255 / 198–237 / 206–215 ms | 121–138 / 152–169 / 126–135 ms |
| Lo stesso, province | 239–253 / 157–159 / 134–135 ms | 161 / 141–164 / 115–131 ms |
| Lo stesso, religioni | 198–214 / 200–238 / 140–162 ms | 137–147 / 138 / 134–143 ms |
| Lo stesso, politica | 187–195 / 171–176 / 128–135 ms | 137–151 / 149–161 / 144–147 ms |
| Zoom avanti da scala 1 a 10, culture / biomi / province: rasterizzazione | 2,2–2,4 / 2,3–2,4 / 1,5–1,7 s | 1,5–1,9 / 2,0–2,2 / 1,7–1,8 s |
| Zoom avanti: attesa al primo atterraggio | 178–202 / 146–204 / 165–167 ms | 86–104 / 112–184 / 143–153 ms |
| Zoom avanti: attesa all'ultimo atterraggio | 246–312 / 278–338 / 164–179 ms | 298–300 / 237–293 / 226–300 ms |
| Zoom avanti: lavoro del thread principale per i fotogrammi | 689–798 / 598–687 / 668–696 ms | 578–710 / 732–745 / 666–717 ms |
| Zoom indietro: rasterizzazione | 3,7–4,1 / 3,4–5,5 / 2,9–3,1 s | 2,8 / 2,4–2,9 / 2,5–2,8 s |
| Zoom indietro: attese agli atterraggi | 171–217 / 143–299 / 113–234 ms | 98–263 / 99–258 / 93–203 ms |
| Zoom indietro: fotogrammi mostrati | 62–72 / 67–79 / 76–90 | 77 / 84–85 / 77–85 |
| Zoom indietro: lavoro del thread principale per i fotogrammi | 1,5–1,9 / 1,3–1,7 / 1,3–1,6 s | 1,2 / 1,0–1,4 / 1,2–1,3 s |
| Spostamento: rasterizzazione | 440–519 / 254–312 / 189–211 ms | 204–221 / 197–235 / 141–209 ms |
| Spostamento: fotogrammi mostrati | 63 / 61–64 / 63 | 62–63 / 63 / 62–63 |
| Spostamento: lavoro del thread principale per i fotogrammi | 483–568 / 451–461 / 524–611 ms | 488–603 / 413–493 / 554–556 ms |

- **Un ridisegno a mappa intera costa da un terzo a metà in meno** nelle quattro viste nuove. Anche la politica
  scende a scala 1 e 3: la maschera della terra non è più applicata dal browser agli stati.
- **L'ultimo atterraggio dello zoom avanti sulle province è più lungo**, 226–300 ms contro 164–179: le immagini
  del livello finale entrano nello stesso fotogramma, e ora ci sono anche quelle delle province.
- **Nello zoom avanti sui biomi il thread principale lavora di più**, 732–745 ms contro 598–687.
- **Politica a scala 10**: 144–147 ms contro 128–135, due prove per parte.
- Due prove per ogni misura: gli intervalli sono i due valori.

**Verifiche** (50k celle, tasselli accesi).
- **Per ognuna delle cinque viste.** Tasselli contro forme a mappa intera e a scala 4 e 12. Area ricolorata,
  tolta, puntata. Opacità, contorno, tratteggio del contorno. Filtri *splotch*, sfocatura, ombra. Colore a
  tratteggio e ritorno. Layer spento e riacceso. Salvataggio `.map` con tutte le forme e senza tasselli né
  segni, copia per l'esportazione con i riempimenti. Editor dell'altimetria.
- **Pennelli** di stati, province, culture, religioni e biomi: nessun fotogramma con il colore di prima dopo il
  rilascio, colore definitivo 170–425 ms dopo.
- **Editor** di culture, religioni, province e biomi: la riga puntata contorna la sua area sopra i tasselli.
- **Giunzioni.** Con la terra color magenta sotto le culture, pixel dove traspare nettamente: 485 senza la riga
  di bordo, 0 con, come le forme, a scala 1, 3 e 10.
- **Stili.** I quindici stili dell'app nelle cinque viste, tasselli contro forme e contro forme sfumate.
- **Il resto.** Con i tasselli fermi a layer spento l'anteprima e i ghiacci non restano appesi. Le prove di
  ghiacci, laghi, tasselli, linee, fiumi, strade ed esportazione: nessun errore. Zoom con i worker rallentati e
  tasselli contro forme sull'insieme dei layer: come prima.
- Test nuovi in `isoline-fills.test.ts`, `tile-painter.test.ts` e `line-style.test.ts`.

**Limiti noti.**
- **Dopo una pennellata o un ricolore** i tasselli seguono in 0,2–0,4 s; nel frattempo resta l'anteprima.
- **Con un colore a tratteggio o un'ombra** il gruppo resta a forme, con il costo di prima.
- **Stile *cinderwood*, già presente.** Le decorazioni dell'oceano (bande costiere e onde, forme con maschere
  annidate) costano 1,5–3,7 s a ogni ridisegno intero in questo ambiente, con o senza tasselli. Con i tasselli
  spenti, nella vista biomi, la pagina smette di rispondere per minuti: riprodotto uguale sul commit precedente.
  *Con i tasselli accesi è fatto nella sezione seguente.*
- **Provato su Chromium, nessuna misura con una GPU.**

### Cosa fa lo Step 10, Fase 2: onde e bande costiere a tasselli

**Il problema.** Negli stili *cinderwood* e *ink* l'oceano ha le onde e le bande costiere. Le onde sono un
tracciato di migliaia di trattini mostrato attraverso una maschera; le bande due rettangoli grandi quanto la
mappa mostrati attraverso tre maschere, fatte di tutte le coste tracciate più volte a larghezze diverse. Il
browser le rifà da capo ogni volta che la vista cambia: in *cinderwood* il primo ridisegno intero dopo un cambio
di vista o di scala costava 1,9–4,1 s in ogni vista, anche con i tasselli accesi, e durante un gesto ogni
fotogramma è un cambio.

**Rimedio.** Onde e bande sono dipinte dai worker.
- **Onde** (`draw-ocean.ts`). Il tracciato con il suo stile, poi tagliate via la terra e una riga lungo la costa
  larga quanto l'alone della maschera.
- **Righe delle bande** (`draw-coastal-bands.ts`). Ogni banda tracciata larga lungo tutte le coste e svuotata
  all'interno, dalla più larga in giù: le righe di due coste si fondono negli stretti come nella maschera.
- **Ombreggiatura delle bande.** Un gruppo per banda (`data-shade`), dipinto pieno nei tasselli e trasparente
  quanto la banda con l'opacità del gruppo. Dipinta trasparente in un solo insieme di tasselli lasciava una riga
  più chiara fra un tassello e l'altro: i tasselli vicini si sovrappongono di un pixel per non lasciare
  fessure, e dove sono semitrasparenti la sovrapposizione si vede.
- **Motore.** Il lettore dei tracciati (`walk` in `path-geometry.ts`) segue anche i comandi relativi e le curve
  `T`, con cui sono scritti i trattini: ogni trattino ha il suo riquadro e un tassello dipinge solo quelli che lo
  toccano. Una riga può tagliare ciò che è dipinto (`LineOp.cut`). Un tassello dove arrivano solo tagli resta
  vuoto. Un gruppo che taglia non condivide i tasselli con i vicini.
- **Le forme restano nella pagina**, non viste: salvataggio ed esportazione le scrivono come prima. I gruppi
  dell'ombreggiatura restano nel file, vuoti.

**Come cambia l'aspetto.** I bordi sono sfumati, come negli altri tasselli. *cinderwood*, tasselli contro forme
su una costa: nessun pixel oltre 64 livelli su 255 a scala 1, 3 e 8, 5 pixel a scala 20. *ink*, contro le
forme sfumate: nessuno a scala 1 e 4, 25 a scala 10 (trattini neri sottili su fondo chiaro).

**Misure** (50k celle, tasselli accesi, prove alternate tra il commit precedente e questo codice; vista
politica dove non è detto).

| | Prima | Dopo |
| --- | --- | --- |
| *cinderwood*, primo ridisegno intero dopo un cambio di vista, a mappa intera: politica / province / culture / religioni / biomi / fisica | 3,9 / 4,1 / 4,1 / 3,9 / 1,9 / 2,7 s | 133 / 137 / 140 / 136 / 255 / 159 ms |
| Lo stesso a scala 4 | 3,1 / 3,5 / 2,7 / 2,6 / 3,0 / 3,3 s | 232 / 162 / 236 / 152 / 211 / 216 ms |
| *ink*, lo stesso, politica / fisica: a mappa intera, poi a scala 4 | 688 / 851 ms, 1,4 / 1,2 s | 231 / 248 ms, 301 / 410 ms |
| *cinderwood*, zoom avanti da scala 1 a 10: rasterizzazione | 7,8–16,5 s | 2,2–2,7 s |
| Zoom avanti: fotogrammi mostrati | 31–40 | 73–75 |
| Zoom avanti: pausa più lunga tra due fotogrammi | 2,4–3,7 s | 277–289 ms |
| Zoom avanti: lavoro del thread principale per i fotogrammi | 2,8–6,7 s | 691–749 ms |
| Zoom indietro: rasterizzazione | 37,7–50 s, gesto non finito | 4,8–5,0 s |
| Zoom indietro: fotogrammi mostrati | 30–36 | 68–69 |
| Zoom indietro: pausa più lunga | 3,9–4,4 s | 317–324 ms |
| Zoom indietro: lavoro del thread principale | 14,7–16,5 s | 1,8–2,1 s |
| Spostamento: rasterizzazione | 6,6–10,5 s | 512–568 ms |
| Spostamento: fotogrammi mostrati | 18–24 | 61 |
| Spostamento: pausa più lunga | 1,1–3,4 s | 151–159 ms |
| Spostamento: lavoro del thread principale | 0,7–3,8 s | 550–556 ms |
| *ink*, zoom avanti: rasterizzazione | 6,3–7,2 s | 1,2–1,3 s |
| *ink*, zoom avanti: fotogrammi mostrati | 22–28 | 34–39 |
| *ink*, zoom avanti: pausa più lunga | 0,8–1,3 s | 247–250 ms |
| *ink*, zoom indietro: rasterizzazione | 17,3–19,4 s, gesto non finito | 2,7–3,2 s |
| *ink*, zoom indietro: fotogrammi mostrati | 23–27 | 36–38 |
| *ink*, spostamento: rasterizzazione | 3,2–3,3 s | 227–265 ms |
| *ink*, spostamento: fotogrammi mostrati | 22–28 | 28–30 |
| *ink*, spostamento: lavoro del thread principale | 756–964 ms | 223–274 ms |
| *default* (né onde né bande), zoom avanti: rasterizzazione / fotogrammi | 1,5 s / 79 | 1,3 s / 80 |
| *default*, zoom indietro: rasterizzazione / fotogrammi | 2,2 s / 88 | 2,2 s / 80 |
| *default*, spostamento: fotogrammi / thread principale | 63 / 499 ms | 64 / 462 ms |
| *cinderwood*, pennellata di terra: ridisegno dei layer, somma di cinque | 328 ms | 327 ms |
| *cinderwood*, pennellata: fino al disegno a schermo | 456–664 ms | 391–657 ms |
| *cinderwood*, ridisegno dell'oceano senza cambiamenti | 56 ms | 42 ms |

- **In *cinderwood* zoom e spostamento tornano vicini agli altri stili**: 73–75 fotogrammi nello zoom avanti
  contro 79–80 del *default*. Prima il gesto di zoom indietro non arrivava in fondo nel tempo della prova.
- **In *ink* i fotogrammi restano circa la metà** degli altri stili (34–39 nello zoom avanti), pur con la
  rasterizzazione scesa a un quinto. La causa non è trovata.
- **Una pennellata costa come prima**: i tasselli di onde e bande seguono nei worker.
- Zoom e spostamento in *cinderwood* e *ink*: due prove per parte, gli intervalli sono i due valori. Ridisegni
  interi: una prova per parte; uno uguale subito dopo costa 0,1–0,25 s prima e dopo. *default*: una prova per parte,
  solo come controllo; i fotogrammi dello zoom indietro variano di una decina anche tra due prove uguali
  (sezione precedente).

**Verifiche** (50k celle, tasselli accesi, ogni stato confrontato con lo stesso disegnato a forme).
- **Stile modificato dall'editor.** Numero di bande, ombreggiatura a zero e di nuovo accesa, colore, spaziatura,
  larghezza e opacità delle righe, bande spente. Onde spente, a trattini dritti, tratteggiate, di un altro
  colore e spessore, senza alone e più fitte.
- **Cambio di stile.** *default* (né onde né bande: nessun tassello, nessun gruppo rimasto), *ink*, *cinderwood*.
- **Pennellata di terra nel mare**: onde e bande seguono la costa nuova.
- **File.** Il `.map` salvato ha il tracciato delle onde, i due rettangoli e le quattro maschere, senza
  tasselli né segni. Nella copia per l'esportazione le forme sono visibili e la maschera è sul gruppo.
- **Editor dell'altimetria**: forme dentro, tasselli di nuovo all'uscita.
- **Puntatore.** Su un'onda il puntatore trova il rettangolo dell'oceano invece del tracciato: tutti e due
  stanno nel gruppo dell'oceano, nessun gestore li distingue.
- **Il resto.** Le prove di tasselli, linee, fiumi, strade, ghiacci, laghi, stati, biomi ed esportazione, lo
  zoom con i worker rallentati in *cinderwood* e il confronto con il commit precedente nello stile *default*:
  nessun errore. In *default* l'immagine è quella del commit precedente: a scala 3 fino a 831 pixel su 1,3
  milioni diversi di al più 11 livelli su 255, quanti fra due prove dello stesso codice (808). Nello zoom
  rallentato in *cinderwood* al più 13 pixel oltre 64 livelli in un fotogramma.
- Test nuovi in `path-geometry.test.ts`, `tile-painter.test.ts`, `tile-sharing.test.ts` e
  `draw-coastal-bands.test.ts`. Questi ultimi hanno trovato due difetti, corretti: la costa era letta anche con
  i tasselli spenti, e al secondo disegno i gruppi dell'ombreggiatura cambiavano posto nel gruppo.

**Limiti noti.**
- **Con i tasselli spenti** resta tutto come prima, compreso il blocco della pagina nella vista biomi in
  *cinderwood*.
- ***ink* resta più lento degli altri stili** nei gesti, circa metà dei fotogrammi: causa non trovata. *Trovata
  e corretta nella sezione seguente.*
- **Le onde hanno la loro trasparenza nei tasselli**: dove un trattino attraversa il bordo di un tassello due
  pixel sono più carichi. Nelle prove non si vede.
- **Più immagini nella pagina**: in *cinderwood* sei insiemi di tasselli per le decorazioni.
- **Il motivo dell'oceano** (l'immagine ripetuta) resta una forma SVG.
- **Le increspature dei laghi** sono scritte come le onde: ora il motore le saprebbe seguire, ma restano forme.
  *Fatto nella sezione seguente.*
- **Provato su Chromium, nessuna misura con una GPU.**

### Cosa fa lo Step 10, Fase 2: increspature dei laghi, segnalini e livelli del browser

**Il problema.** Restavano aperti quattro punti: *ink* più lento degli altri stili per una causa non trovata, le
increspature dei laghi ancora a forme, i segnalini riscritti tutti a ogni aggiornamento, le opacità dei gruppi.
- **Perché *ink* è lento.** Due cause che si sommano. Le increspature lasciano a forme i laghi, ognuno con la
  sua maschera. E il filtro sui segnalini, uno per tutto il gruppo, porta il browser a fare di ogni segnalino
  lontano dagli altri un livello suo: 22 livelli in più da comporre a ogni fotogramma. Succede a ogni gruppo con
  un filtro o un'opacità che sta sopra un altro livello, e quindi anche in *gloom* e *cyberpunk*, dove i
  segnalini hanno opacità 0,8.

**Rimedio.**
- **Increspature a tasselli** (`draw-lakes.ts`). Sono dipinte per prime, dal lago più grande al più piccolo.
  Ognuna è poi tagliata come la taglia la sua maschera: una riga lungo la riva e le isole nel lago con la loro.
  Il riempimento dei laghi va sotto a quanto è già dipinto (`FillOp.under`), così i tagli non lo bucano.
- **Segnalini** (`draw-markers.ts`). Ognuno tiene il suo elemento finché è in vista, e l'elemento è toccato
  solo dove cambia. La parte comune con le icone delle città è `syncChildren` in `nodeUtils.ts`.
- **Un livello solo per i segnalini.** Con un filtro o un'opacità il gruppo comincia con un rettangolo non
  visto grande quanto la mappa (`Tiles.anchor`), che li tiene insieme. Negli altri stili non c'è: lì
  aggiungeva un livello.
- **Confronto dei tracciati** (`getChangedBox`). Due tracciati con comandi relativi, come le increspature e le
  onde, ora sono confrontati per intero invece di ridipingere tutto.

**Opacità dei gruppi: scartate.** Rimisurate a scala 3, toglierle tutte fa scendere il ridisegno di una vista da
circa 160 a 145 ms, il 10%, e il guadagno viene da laghi e stati. Dipinte nei tasselli semitrasparenti
lascerebbero una riga dove due tasselli si sovrappongono. Il cambio non vale il difetto.

**Come cambia l'aspetto.** Le increspature hanno i bordi sfumati, come il resto dei tasselli: contro le forme
nessun pixel oltre 64 livelli su 255 a scala 1, 6 e 16.

**Misure** (50k celle, tasselli accesi, vista politica, prove alternate tra il commit precedente e questo codice, due
per parte).

| | Prima | Dopo |
| --- | --- | --- |
| *ink*, zoom avanti da scala 1 a 10: fotogrammi mostrati | 36–37 | 64–65 |
| *ink*, zoom indietro: fotogrammi mostrati | 33–40 | 72–80 |
| *ink*, spostamento: fotogrammi mostrati | 32–35 | 62–63 |
| *ink*, spostamento: pausa più lunga | 127–141 ms | 92–114 ms |
| *ink*, spostamento: rasterizzazione | 331–395 ms | 507–529 ms |
| *ink*, spostamento: lavoro del thread principale per i fotogrammi | 282–323 ms | 546–612 ms |
| *gloom*, fotogrammi: zoom avanti / indietro / spostamento | 68–71 / 75–79 / 61 | 69–80 / 70–80 / 62–63 |
| *default*, fotogrammi: zoom avanti / indietro / spostamento | 76–78 / 81–87 / 62–63 | 76–81 / 73–94 / 62–63 |
| Livelli del browser: *ink* / *gloom* / *cyberpunk* | 29 / 25 / 25 | 4 / 4 / 4 |
| Ridisegno dei segnalini senza cambiamenti, mappa intera (249): codice | 6,2–6,5 ms | 1,6–1,7 ms |
| Lo stesso: thread principale / rasterizzazione | 29,6 / 8 ms | 2,5 / 0 ms |
| A scala 4 (42 segnalini): thread principale / rasterizzazione | 17,7 / 2,6–3 ms | 1,4 / 0 ms |

- **In *ink* i fotogrammi quasi raddoppiano** e arrivano vicino al *default*. Rasterizzazione e thread
  principale salgono nello spostamento perché i fotogrammi disegnati sono il doppio.
- **In *gloom* i livelli scendono da 25 a 4 ma i fotogrammi non cambiano** oltre la differenza fra due prove
  uguali. *cyberpunk*: contati i livelli, non misurati i gesti.
- **In *default* nessuna differenza** oltre quella fra due prove uguali.

**Verifiche** (50k celle, tasselli accesi).
- **Segnalini.** Trascinati, annullati, aperti nell'editor, ridimensionati, ricolorati, trascinati nell'editor,
  chiusi; poi un'altra vista e la mappa intera: sempre uno per segnalino e nell'ordine giusto. Dopo tutto
  questo il gruppo è identico a uno disegnato da zero.
- **Increspature.** Accese e spente dallo stile, di tutti e due i tipi. Il puntatore trova il lago. La copia per
  l'esportazione ha i tracciati e le maschere, nessun tassello.
- **Il resto.** Le prove di tasselli, coste e confini, fiumi, strade, ghiacci, laghi, stati, biomi ed
  esportazione: nessun errore. In *default* l'immagine è quella del commit precedente (al più 11 livelli su
  255). In *gloom* cambiano da 3 a 265 pixel isolati su 1,3 milioni oltre 24 livelli, sul contorno dei
  segnalini, che ora stanno in un livello solo.
- Test nuovi in `draw-lakes-tiles.test.ts`, `nodeUtils.test.ts`, `draw-markers.test.ts`, `path-geometry.test.ts`,
  `tile-painter.test.ts` e `tile-sharing.test.ts`.

**Limiti noti.**
- **Il filtro sui segnalini di *ink*** è applicato a ogni fotogramma: è ciò che resta di distanza dal *default*.
- **Con i tasselli spenti** le increspature restano forme, con il costo di prima.
- **Nessuna misura con una GPU.**

### Cosa fa lo Step 10, Fase 3: zoom profondo, fino a un metro per pixel

**Il problema.** Lo zoom si fermava a 20, circa 240 m per pixel. Da lì a una città vera mancano altri 8
raddoppi, e forzandoli la mappa si rompeva: icone e nomi grandi come lo schermo, tratti larghi migliaia di
pixel, tasselli che tremavano perché i numeri dei tracciati non bastavano più, e blocchi fino a 17 secondi
quando il gesto finiva. La scala delle città è quella vera (decisione dell'utente: *reale e coerente con la
mappa*), quindi la strada è arrivarci davvero, non ingrandire le città.

**Rimedio.**
- **Zoom massimo legato alla scala** (`getDeepestZoom` in `canvas.ts`). Di norma lo zoom arriva a un metro per
  pixel, qualunque sia la scala della mappa: 4.828 su quella di partenza. Chi scrive un massimo suo nelle opzioni lo
  conserva. Chi ha il vecchio massimo di 20 riceve quello nuovo una volta sola.
- **Ciò che ha una misura sua la tiene sullo schermo** (`getHold` in `viewport.ts`, `held-sizes.ts`). Dopo lo
  zoom 20 icone, rilievi, nomi, segnalini, stemmi, eserciti, merci e tratti scendono a metà della misura che hanno
  lì, e da 80 in poi restano fermi. Terre, stati, laghi e fiumi sono territorio, e crescono con la mappa.
- **Tasselli con coordinate loro** (`local-path.ts`). Dal livello 6 un tassello è dipinto nei suoi pixel, con i
  tracciati tagliati attorno a lui: niente numeri a sei cifre, niente tremolio.
- **Linee trovate senza il browser** (`line-finder.ts`). Era la causa dei 17 secondi: per sapere quale strada
  o confine è sotto il puntatore, il browser ricalcola il contorno di linee larghissime. Ora la cerca il codice.
- **Il livello della mappa è contato in pixel** (`getPan` in `zoom.ts`). Oltre lo zoom 4.200 comparivano
  riquadri neri: il browser conta i pezzi di un livello nelle unità di ciò che vi è disegnato per primo, e in
  unità di mappa una sola è larga più dello schermo. Preparava circa 28 schermi invece di uno e finiva la memoria. Ora
  lo spostamento sta in un gruppo suo (`#mapPan`), creato dalla pagina e assente dai file, che comincia con un
  disegno vuoto in pixel.
- **Scala grafica adattiva** (`draw-scalebar.ts`): da vicino passa a piedi o metri.
- **File uguali da ogni zoom.** `copyMap`, `releaseSizes` e `writeSizes` tolgono dalle copie ciò che serve solo allo
  schermo.
- **Rotella** (`getWheelDelta`): oltre lo zoom 20 ogni scatto vale il doppio, perché la strada fino a una città è
  lunga. Il pizzico segue le dita come prima.
- **Minimappa**: la finestra della vista resta visibile anche quando sarebbe più piccola di un punto.

**Provato e scartato.**
- *Togliere alla mappa il livello suo da vicino*: niente riquadri neri, ma a ogni passo di uno spostamento si
  ridisegna tutto (1.200 pezzi invece di 67 a zoom 4.000).
- *Il gruppo che sposta la mappa a ogni zoom*: in vista larga il browser riordina i livelli a ogni fotogramma, da 60 a
  700 ms per lo stesso trascinamento. Per questo sotto lo zoom 20 lo stesso gruppo sposta e ingrandisce insieme.
- *Lasciare al browser la ricerca delle linee* con tratti sottili o `vector-effect`: il blocco si accorcia ma resta.

**Misure** (50k celle, tasselli accesi, vista politica, senza GPU).

| | Prima | Dopo |
| --- | --- | --- |
| Zoom massimo | 20 (241 m per pixel) | 4.828 (1 m per pixel) |
| Fotogramma dopo l'arrivo a zoom 4.828 | fino a 17 s | 16 ms |
| Uscendo da zoom 4.800 con la rotella: schermo nero | 95% per 0,5–1 s | mai |
| Arrivo a zoom 4.000: pezzi dipinti | 1.124 | 96 |
| Trascinamento a zoom 300 / 1.200 / 4.000: pausa tipica | – | 33 / 33 / 33 ms |
| Un volo solo da zoom 1 a 4.828, 150 scatti: fotogrammi mostrati | – | 195 |
| Zoom 1–10, avanti / indietro: fotogrammi mostrati | 79–83 / 80–92 | 73–81 / 83–96 |
| Trascinamento a zoom 4: fotogrammi / lavoro del thread principale | 62–63 / 512–526 ms | 62 / 503–569 ms |

La colonna "Prima" delle righe da vicino è la mappa forzata oltre il vecchio massimo, o questo codice prima dell'ultima
correzione. Agli zoom di sempre le differenze sono quelle fra due prove uguali.

**Verifiche.**
- **Nessun tremolio.** Cinque spostamenti a zoom 4.828: le immagini, riallineate, sono identiche al pixel.
- **Aspetto a zoom 1, 3, 6, 12 e 18** contro la versione precedente: cambiano solo i segnalini, di meno di un pixel,
  perché la loro posizione è più precisa.
- **File**: il `.map` e l'SVG scritti a zoom 18 e a zoom 600 sono uguali, tranne la misura dei nomi, che dipendeva
  dallo zoom già prima.
- **Puntatore**: a zoom 15, 200 e 4.828 suggerimento e clic trovano la strada o la città giusta, in circa 10 ms.
- Guardati anche *cinderwood* e *ink*, la vista fisica e uno schermo a densità doppia.
- Test nuovi: `held-sizes`, `line-finder`, `local-path`, `label-markup`; ampliati `zoom`, `viewport`, `canvas`,
  `draw-scalebar`, `draw-goods`, `icon-painter`, `options-migration`. Tutti i 1.489 passano.

**Limiti noti.**
- **Da vicino una città è ancora un'icona su terra vuota.** È il lavoro delle Fasi 4 e 5.
- **I fiumi** tengono la larghezza che hanno sulla mappa, che da vicino è enorme (Fase 4).
- **Le strade** sono curve addolcite tra una cella e l'altra: da vicino passano accanto alla città, anche a più di
  un chilometro, invece di entrarci (Fase 4).
- **La larghezza dei tratti** cambia a piccoli scatti tra un livello di tasselli e il successivo.
- **Con i tasselli spenti** le linee crescono ancora con lo zoom. Così anche il reticolo a esagoni.
- **Oltre lo zoom 20** il puntatore non diventa una mano sopra le strade.
- **Nessuna misura con una GPU.**

### Cosa fa lo Step 10, Fase 4: dettaglio regionale, tra la mappa e la città

**Il problema.** Dopo la Fase 3 si arrivava fino a un metro per pixel, ma tra lo zoom 20 e la città non c'era nulla
di nuovo da vedere: coste lisce, fiumi larghi chilometri, strade che passavano accanto alle città, terra vuota.
E un porto su dieci finiva disegnato in acqua, perché la costa frastagliata non sapeva dove stanno le città.

**Rimedio.**
- **Costa che rispetta le città** (`leadAroundBurgs` in `coastline-generator.ts`). Il tracciato gira attorno ai porti
  e nessuna insenatura ne scavalca uno.
- **Costa e laghi più fini da vicino** (`natural-shape.ts`). A ogni raddoppio dello zoom ogni tratto si piega ancora,
  sempre allo stesso modo nello stesso posto. Tutte le pieghe insieme non si allontanano dal tracciato più di 0,2
  unità di mappa, e le città ne distano di più: il dettaglio non può contraddire le celle.
- **Fiumi con la larghezza vera** (`Rivers.getRealWidth`, `traceRiver`). Avvicinandosi passano dalla larghezza della
  mappa a quella reale, ricavata dalla portata, e si stringono davanti alle città.
- **Strade che arrivano alla città.** I punti del tracciato hanno due decimali, e sulle mappe ricampionate le strade
  seguono la città spostata.
- **Il paesaggio** (nuovo livello "Countryside", `draw-countryside.ts` e `tiles/countryside.ts`). Boschi dove il bioma
  ha alberi, campi dove la popolazione rurale è più fitta, un villaggio ogni pochi chilometri di terra coltivata con
  le stradine tra l'uno e l'altro, case attorno alle città quanto serve ai loro abitanti (120 per ettaro), rilievo
  ombreggiato dalla luce in alto a sinistra. Compare in dissolvenza da zoom 36 circa.
  - **Non è salvato da nessuna parte.** Ogni tassello lo ricava dalle celle e da un caso legato al luogo, quindi
    segue le modifiche: cambiare bioma, popolazione o rilievo cambia il paesaggio lì attorno.
  - **Agli zoom normali non costa nulla**: le celle si leggono solo quando la vista è abbastanza vicina.
  - **Arriva dopo la mappa e tutto insieme**: i suoi tasselli si dipingono per ultimi e compaiono in una volta sola.
  - È acceso anche nelle mappe salvate prima, si spegne dal pannello dei livelli, e *night* e *cyberpunk* hanno colori
    loro.

**Provato e scartato.**
- *Cerchi veri per gli alberi e forme chiuse*: a Chromium servono 40–50 ms in più per tassello. Ora sono poligoni
  aperti di pochi lati.
- *Mostrare boschi e campi man mano che sono pronti*: ogni gruppo fa ridisegnare la vista, e a zoom 300 un
  trascinamento costava il triplo.
- *Rumore a valori per le montagne*: si vedeva la griglia. Ora il rilievo è fatto di pendenze.

**Misure** (50k celle, tasselli accesi, vista politica, senza GPU; "Prima" è la Fase 3 con la costa nuova per lo
spostamento, la Fase 3 per i porti).

| | Prima | Dopo |
| --- | --- | --- |
| Porti disegnati in acqua, su due mappe | 14 su 151, 28 su 251 | 0, 0 |
| Un tassello di paesaggio, dal più lontano al più vicino | – | 64–20 ms, in parallelo e fuori dalla pagina |
| Trascinamento a zoom 300 / 1.200: pausa tipica | 33 / 33 ms | 33–34 / 33–34 ms |
| Trascinamento a zoom 300 / 1.200: pezzi ridipinti | 67–118 / 66 | 86–113 / 81–86 |
| Arrivo a zoom 40–2.400: vista completa | 1,3–1,8 s | 2,1–2,5 s (la mappa prima, il paesaggio dopo) |
| Paesaggio dopo la modifica di un bioma, thread principale | – | meno di 1 ms a zoom normali, 24–30 ms da vicino |

**Verifiche.**
- **Aspetto a zoom 1, 3, 4 e 12**: come prima del paesaggio (al più 831 pixel diversi su 1,3 milioni, entro 11 livelli su
  255).
- **Tasselli vicini** dipingono le stesse cose lungo il bordo comune, a ogni livello, verificato da test. Dove due
  tasselli semitrasparenti si sovrappongono non si vede più la riga (`thinEdges`).
- **Andata e ritorno**: zoom avanti, indietro, modifica da lontano, annullamento e livello spento e riacceso riportano
  alla stessa immagine.
- Guardati tutti i 14 stili, le viste politica e fisica, porti, città interne, fiumi e montagne.
- Test nuovi: `countryside`, `draw-countryside`, `noiseUtils`, `natural-shape`; ampliati `coastline-generator`,
  `layers`, `tile-painter`.

**Limiti noti.**
- (Risolto nella Fase 5: le case delle città erano un riempitivo, senza porto, mura o piazze.)
- **Le strade** hanno ancora uno spessore da mappa, e le stradine dei villaggi non si collegano a loro.
- **I ghiacciai** restano poligoni dai lati dritti.
- **Nei file esportati** (SVG, PNG) il paesaggio non c'è, nemmeno in quelli presi da vicino.
- **Nessuna misura con una GPU.**

### Cosa fa lo Step 10, Fase 5: città generate sulla mappa

**Il problema.** La pianta di una città era un riquadro a parte, disegnato da un sito esterno (Watabou) che non
sapeva nulla della mappa: strade, coste e fiumi non combaciavano. Sulla mappa, da vicino, c'erano solo file di case.
E i porti stavano spesso a chilometri dall'acqua, perché una cella è molto più larga di una città.

**Rimedio.**
- **Una pianta per ogni città** (`city-generator.ts`). Vie principali che proseguono le strade della mappa, piazza,
  chiesa, cittadella, quartieri ricchi e poveri, isolati e case, mura con torri e porte, sobborghi, moli e ponti.
  La grandezza è quella vera: 120 abitanti per ettaro, alla scala della mappa.
  - Rispetta le caselle della scheda (mura, cittadella, porto, piazza, tempio, baraccopoli) e la popolazione.
  - **Non è salvata**: dagli stessi dati esce sempre la stessa città. Cambia solo se cambiano la città, le strade o le
    acque lì attorno.
- **L'acqua arriva alla città** (`waterfronts.ts`, `tiles/waterfront.ts`). Da vicino la costa e il fiume si spostano
  con dolcezza fino al porto o alla riva della città, e tornano al loro posto poco più in là. Ai livelli normali non
  cambia nulla.
- **Disegnata nei tasselli** (nuovo livello "Cities", `draw-cities.ts`, `tiles/city-painter.ts`). L'icona sfuma nella
  sagoma dei tetti quando la città supera una decina di pixel, poi compaiono isolati, case, colmi dei tetti e alberi.
  È acceso anche nelle mappe salvate prima, si spegne dal pannello dei livelli, e *night* e *cyberpunk* hanno colori
  loro.
- **Scheda della città.** Il riquadro di Watabou non c'è più. *Locate* porta dentro la città, il pulsante accanto la
  dispone in un altro modo, e chi vuole può ancora collegare una mappa propria.
- **Strade lungo l'acqua** (`Routes.getPath`). Passano da una cella all'altra senza tagliare l'angolo sull'acqua.
- **Fiumi.** La larghezza vera era letta in unità di mappa invece che in chilometri: ora segue la scala della mappa.

**Misure** (50k celle, 1.292 città, tasselli accesi, vista politica, senza GPU; "Prima" è la Fase 4).

| | Prima | Dopo |
| --- | --- | --- |
| Generare una città: tipica / una su dieci oltre / la più lenta | – | 12 / 26 / 165 ms, fuori dalla pagina |
| Porti senza molo, su 251 | – | 1 |
| Zoom continuo con la rotella, da 1 a 4.828: pausa tipica / 9 su 10 entro | 17 / 27 ms | 17 / 29 ms |
| Trascinamento a zoom 300 / 1.200 / 4.000: pausa tipica | 17 / 17 / 17 ms | 17 / 17 / 17 ms |
| Livello Cities, thread principale a ogni passo di zoom | – | 7–18 ms |
| Arrivo a zoom 36–1.200: vista completa | – | 0,5–2,3 s |

**Verifiche.**
- **Aspetto a zoom 4 e 12**: come prima (al più 41 pixel diversi, entro 2 livelli su 255). A zoom 1 e 3 cambiano solo
  le strade lungo l'acqua.
- **Una mappa salvata con la Fase 4** si apre con le sue città, uguali a quelle della stessa mappa salvata ora.
- **Tasselli vicini** dipingono la stessa città lungo il bordo comune, verificato da test.
- Guardati porti, città sui fiumi, la più grande, i villaggi più piccoli, e gli stili *night* e *cyberpunk*.
- Test nuovi: `city-generator`, `convexUtils`, `waterfronts`, `city-painter`, `draw-cities`; ampliati `natural-shape`,
  `routes-generator`, `draw-burg-icons`.

**Limiti noti.**
- (Risolto nella Fase 6: le città non si potevano ridisegnare a mano, e un clic sulle case non apriva la scheda.)
- **Le strade** fuori dalle città hanno ancora uno spessore da mappa.
- **Circa un porto su dieci** ha un breve tratto di strada che passa sopra l'insenatura avvicinata alla città.
- **Nei file esportati** (SVG, PNG) le piante non ci sono, nemmeno in quelli presi da vicino.
- **Nessuna misura con una GPU.**

### Cosa fa lo Step 10, Fase 6: città disegnabili

**Il problema.** Le città comparivano da sole, ma non si potevano cambiare: solo rimescolare.

**Rimedio.**
- **Strumento City** (`city-tool.ts`, tasto Q, gruppo Luoghi). Si avvicina la vista a una città, o si clicca su una per
  andarci, e si disegna direttamente sulla pianta:

  | Modo | Cosa fa |
  | --- | --- |
  | Quarters | Dipinge i quartieri sotto il puntatore: case ricche, artigiani, case povere, magazzini, periferia, parco, piazza, terreno libero. Oltre le ultime case, ingrandisce la città |
  | Streets | Trascinando, traccia una via principale. Attraversa i fiumi con un ponte e le mura con una porta |
  | Walls | Trascinando attorno a una zona, la cinta di mura. Un anello che ne tocca un altro lo sostituisce |
  | Buildings | Chiesa, cattedrale, monastero, castello, palazzo, municipio, arena, torre, mulino. Un clic li posa, trascinando si girano o si spostano |
  | Erase | Toglie ciò che si è disegnato, o le mura che la città ha da sola |
- **Il resto si riempie da solo** (`city-sketch.ts`, `city-generator.ts`). Nella mappa si salvano solo i segni fatti a
  mano (`burg.sketch`), in metri dal centro della città. Case, vicoli e cortili escono dal generatore, che si dispone
  attorno ai segni.
- **Ciò che è lontano dal segno resta fermo.** Ogni quartiere ha un caso suo, legato al posto e non all'ordine in cui
  viene costruito. Dal primo segno restano fermi anche la grandezza dei quartieri, la chiesa e la cittadella.
- **Annulla e ripeti** registrano solo i segni e le mura di una città, non l'elenco delle città: un passo pesa pochi kB
  invece di qualche MB, e la storia arriva ai suoi 100 passi.
- **Il disegno segue la città** quando la si sposta, quando si ruota o specchia la mappa e nelle sottomappe.
- **Un clic sulle case** con Select apre la scheda della città, e la scheda ha un pulsante per disegnarla.
- **I villaggi più piccoli** hanno ora le case che dovrebbero: prima chiesa, piazza e cittadella ne prendevano il posto.

**Misure** (50k celle, 1.292 città, senza GPU).

| | |
| --- | --- |
| Da quando si lascia il puntatore a quando la città è ridipinta: 11.000 / 26.000 / 87.000 abitanti | 0,3 / 0,3 / 0,6 s |
| Blocchi della pagina oltre 50 ms durante una modifica | 0 |
| Generare una città, con e senza segni | come nella Fase 5 |
| Case che restano identiche, in una città di 12.000 abitanti, dopo aver dipinto un quartiere / posato un edificio / tracciato una via di 450 m | 98 / 98 / 63% |

**Verifiche.**
- Una città ridisegnata resta tale dopo aver scavato un lago lì accanto, dopo salvataggio e ricarica, e dopo Annulla e
  Ripeti.
- A zoom 4.800 un edificio finisce dove punta il mouse.
- Test nuovi: `city-tool`, `city-landmarks`; ampliati `city-generator`, `draw-cities`, `undo-history`, `resample`.

**Limiti noti.**
- **Le città mai toccate hanno cambiato disposizione** rispetto alla Fase 5, una volta sola: serviva per tenere fermo
  ciò che non si tocca.
- **Le vie disegnate finiscono a un incrocio**, fino a mezzo quartiere più in là di dove si è lasciato il puntatore.
- **Specchiando o ruotando la mappa**, i segni girano con lei, mentre le case che si riempiono da sole si dispongono in
  altro modo.
- **Una sola casa** non si può disegnare: si disegnano quartieri ed edifici notevoli.

### Cosa fa lo Step 10: un motore solo per tutta la mappa

**Il problema.** Provato a mano su Brave, lo zoom andava ancora a scatti. Ogni livello aveva i suoi tasselli, e il
browser doveva ricomporre centinaia di immagini a ogni fotogramma: con molti livelli accesi non ci stava dentro, qualunque
fosse la velocità del codice.

**Rimedio.**
- **Un mosaico unico** (`tiles.ts`, `tile-painter.ts`). I worker dipingono tutti i livelli insieme in un solo tassello,
  con opacità, filtri, maschere e fusioni comprese.
- **Una sola superficie** (`map-screen.ts`). Il canvas `#mapScreen`, sotto la mappa, disegna a ogni fotogramma una
  quarantina di tasselli con la scheda grafica, come Google Maps. Il costo non dipende da cosa contiene la mappa.
- **Meno lavoro all'arrivo.** A fine zoom la pagina ricalcola molto meno, e la barra della scala si aggiorna dopo.
- **Rotella continua** (`easeWheel`). Uno scatto della rotella diventa un movimento graduale invece di un salto.

**Misure** (senza scheda grafica, schermo ad alta densità; intervallo tra due fotogrammi in ms: mediano / 95º percentile
/ massimo).

| | Prima | Dopo |
| --- | --- | --- |
| Zoom avanti | 17 / 30 / 262 | 18 / 28 / 78 |
| Zoom indietro | 19 / 57 / 326 | 18 / 31 / 81 |
| Spostamento | 17 / 19 / 31 | 17 / 19 / 31 |

La resa è la stessa di prima in tutti i 14 stili, e i file esportati sono identici.

**Limite noto.** Con una scheda grafica vera la fluidità non è stata misurata.

### Cosa fa lo Step 10: montagne mostrate dal rilievo

**Il problema.** Le montagne erano disegnini sparsi sulla mappa: da lontano illeggibili, da vicino fuori scala.

**Rimedio.**
- **Il terreno ha valli e creste** (`relief-field.ts`). I fiumi della mappa scavano le altezze delle celle come farebbe
  l'erosione vera: le valli stanno dove scorrono i fiumi, le creste in mezzo. Il calcolo avviene in un worker.
- **La luce lo mostra** (`shade-painter.ts`). I tasselli schiariscono i pendii verso l'alto a sinistra e scuriscono gli
  altri, a ogni zoom. Avvicinandosi compaiono creste sempre più piccole, uguali in ogni tassello e livello.
- **Segue le modifiche.** Alzando il terreno, la montagna nuova prende le sue valli appena finito il calcolo, e si
  ridipingono solo i tasselli cambiati.
- **I disegnini restano una scelta** (Style → Relief → Shown by). L'editor delle icone passa da solo a quella vista.
- Vale per le viste Physical e Biomes, per tutti gli stili, e per i file esportati, dove è un'immagine.

**Misure** (senza GPU).

| | |
| --- | --- |
| Calcolo delle valli, in un worker: 10k / 31k celle | circa 1 / 1,8 s |
| Lavoro della pagina quando il livello si ridisegna, 31k celle | 6–8 ms |
| Un tassello di ombra, da lontano / da vicino | circa 10 / 6 ms |

**Limiti noti.**
- Dopo aver creato una mappa il rilievo compare con un attimo di ritardo, quello del calcolo.
- Le mappe salvate prima aprono con il rilievo al posto dei disegnini. Le icone restano salvate.

### Misure dopo lo Step 1

Dev server, Chromium headless.

| | Prima | Dopo |
| --- | --- | --- |
| Prima mappa a schermo | 3,5 s (casuale) | 1,1 s (vuota) |
| Creazione della mappa | ~0,8–1,3 s (casuale, 10k) | 0,19 s (vuota, 30k) |

Commit di una grossa pennellata di terra sul grafo stabile (ricalcolo di features, clima e biomi, più il ridisegno di
ocean, landmass, lakes e coastline):

| Celle | Commit |
| --- | --- |
| 10k | 35 ms |
| 20k | 41 ms |
| 30k | 43 ms |
| 50k | 69 ms |

I budget dello Step 3 sono già rispettati.

### Lasciato aperto

- **Test e2e non eseguiti**, come chiede la regola del progetto.
  - `controller-launchers` e `states` sono stati adattati, perché cliccavano pulsanti ora nascosti.
  - Le spec che usano la mappa di `/` senza `?seed=` ora ricevono la mappa vuota: alcune andranno adattate.
- Su una mappa vuota il campo di distanza `cells.t` vale 0 ovunque, perché non c'è costa. Si sistema da solo al primo markup con terra.
- Il vecchio editor heightmap resta nella tab Tools. In modalità *Erase*, all'uscita rigenera ancora culture e stati a caso.

---

## Stato attuale: cosa rende l'app macchinosa

### Misure

Rilevate su dev server con Chromium headless, mappa di default da circa 10k celle:

| Operazione                                                | Costo             |
| --------------------------------------------------------- | ----------------- |
| Generazione completa                                      | ~1.0–1.2 s        |
| `Layers.drawAll()`                                        | ~170–215 ms       |
| Ridisegno etichette (`labels`)                            | **85–190 ms**     |
| `Features.markupGrid` / temperature / precipitazioni      | 1–7 / ~1 / 1–6 ms |
| `Biomes.define`                                           | 3–5 ms            |
| Ridisegno `ocean` + `landmass` + `lakes` + `coastline`    | 26–39 ms          |
| **Mappa tutta oceano**                                    | **crash**         |

- Il crash avviene allo step `defaultRuler`, con l'errore *"Cannot read properties of undefined (reading 'map')"*.
  `Pack.generate()` scarta ogni cella d'oceano profondo ([pack-generator.ts:31](../../src/generators/pack-generator.ts)),
  quindi senza terra `pack` resta con 0 celle.
- I passi legati al terreno costano poco, quindi un editing del terreno **live** (ricalcolo a fine pennellata) è fattibile.
- Le etichette sono il layer più caro e vengono ridisegnate per intero a ogni città, stato o etichetta aggiunta.
  Da qui lo scatto a ogni click.

### Cause strutturali

1. **Doppio grafo `grid`/`pack`.** `pack` dipende dalla linea di costa: scarta l'oceano profondo e infittisce la costa.
   Ogni modifica alla costa rigenera il grafo e cambia gli id delle celle. A quel punto stati, culture, città e rotte
   vanno rimappati (modalità *Risk*, con perdita di dati) oppure rigenerati a caso (modalità *Erase*).
2. **Editor heightmap modale e distruttivo** ([heightmap-editor.ts](../../src/controllers/heightmap-editor.ts)).
   - Spegne tutti i layer e disegna un poligono per cella con un join d3.
   - All'uscita lancia `ErasePipeline`, che **rigenera casualmente** culture, città, stati, religioni, province ed economia.
   - Pretende almeno 200 celle di terra.
3. **Le entità create pescano dal caso e ridisegnano tutto.**
   - `Burgs.add` assegna nome e stemma casuali e chiama `Routes.connect` (rotte automatiche),
     poi esegue `Layers.draw("burgIcons", "labels", "routes")`.
   - `addState` fa lo stesso con nome, colore e stemma.
4. **Strumenti sepolti.** Si passa dalla tab Tools del pannello Options a una griglia di bottoni e poi a dialog jQuery UI.
   Le modalità sono numeri nella globale `customization` (1 heightmap, 2 paint, 3 add state…),
   più toggle sparsi in `map-placement`.
5. **Nessun undo globale.** Ctrl+Z clicca il `#undo` del dialog aperto ([hotkeys.ts:50](../../src/components/hotkeys.ts)).
   Una storia esiste solo nell'editor heightmap (snapshot completi) e nel PaintEditor (diff).
6. **Il caso è il default.** All'avvio viene generata una mappa casuale (`checkLoadParameters`) e F2 ne rigenera un'altra.

### Mattoni già pronti da riusare

- **`MapBrush`** ([map-brush.ts](../../src/components/map-brush.ts)): pennello con throttling a rAF;
  Shift+drag cambia la dimensione, Space+drag sposta la mappa.
- **`PaintEditor`** ([paint-editor.ts](../../src/controllers/paint-editor.ts)): pittura per cella con overlay, diff e undo.
  Già usato da stati, province, culture, religioni, biomi, zone e mercati.
- **Operazioni heightmap**: `addRange`, `addTrough`, `smooth`, `modify`, il riempimento a cono e la linea.
- **`restoreRiskedData`**: riferimento per rimappare entità su un grafo nuovo.
- **`Pipeline` dichiarativa** ([generation-pipeline.ts](../../src/generators/generation-pipeline.ts)):
  definire una pipeline "mondo vuoto" è semplice.
- **Registry dei layer** con `Layers.draw(id)` per il singolo layer.
- **Creatori esistenti**: città, etichette, fiumi, rotte, marker, rilievi (pennello bulk), ghiacci, laghi, costa.

---

## Decisioni architetturali

**D1. Grafo stabile per le mappe disegnate.**
Nelle mappe create per il disegno `pack` corrisponde 1:1 a `grid`: niente scarto dell'oceano, niente infittimento costiero.
- Gli id di cella non cambiano più quando cambia la costa. Si modifica `cells.h` sul posto e si ricalcolano solo i dati derivati.
- Il flag sta in `options.map.graph` (es. `stable: true`) e viaggia nel `.map`. Le mappe esistenti restano come sono.
- Costi: più celle in `pack` (l'oceano) e una costa meno fine. Si compensano con una densità di default più alta (20–30k)
  e con lo smoothing della costa già esistente. Da validare con misure nello Step 1.
- Alternativa scartata: regraph e rimappatura *Risk* a ogni pennellata. Richiederebbe secondi e perderebbe dati.

**D2. Nessuna operazione distruttiva implicita.**
Un'azione dell'utente corrisponde a una mutazione esplicita più il ridisegno dei soli layer toccati.
Nessuno strumento spegne layer o rigenera ciò che non gli è stato chiesto.

**D3. Un solo strumento attivo, con un gestore.**
Un `ToolManager` con ciclo di vita `activate`/`deactivate` sostituisce `customization` e i toggle sparsi.
Esc riporta sempre a *Seleziona*.

**D4. Storia globale a comandi.**
Una `History` registra comandi con delta (diff degli array per cella, snapshot prima/dopo delle entità) e ha un limite di memoria.
Ctrl+Z e Ctrl+Shift+Z funzionano ovunque.

**D5. Generatori come assistenti.**
Ogni generatore usato dal disegno espone una variante "su area/selezione" che rispetta lock e contenuti dipinti a mano.

**D6. Restare allineabili con upstream.**
- Il codice nuovo va in file nuovi (`src/controllers/draw/`, `src/components/tools/`…).
- Le modifiche ai file upstream restano minime e mirate.
- La compatibilità dei `.map` è preservata.

Così si possono continuare a importare i fix da `upstream`.

---

## Step

Percorso critico: **0 → 1 → 2 → 3**. Gli step 4, 5 e 6 si possono fare in qualsiasi ordine dopo il 3.
La fluidità (step 7) ha un budget in ogni step e una passata dedicata. Gli step 8 e 9 chiudono.

### Step 0 — Setup del fork e baseline *(piccolo)*

- Remote `upstream` già configurato. Va creato il repo del fork (`origin`).
- Branding minimo: nome e base path in `vite.config.ts` (oggi `/Fantasy-Map-Generator/`).
- Trasformare la sonda di misura usata per questo piano in `scripts/perf-probe.mjs`.
  Misura generazione, `drawAll`, costo dei singoli layer e nodi SVG, così ogni step si può confrontare con la baseline.

**Fatto quando:** `npm run dev`, `npm test` e `npm run build` passano e i numeri di baseline sono salvati.

### Step 1 — Mondo vuoto (tela oceanica)

- Opzione "grafo stabile" in `Pack.generate()` (D1).
- `BlankWorldPipeline`, in quest'ordine:
  1. `grid`
  2. altezze oceano piatte, con profondità configurabile
  3. `markupGrid`
  4. `mapSize`
  5. temperature e precipitazioni
  6. regraph stabile
  7. `markupPack`
  8. `defaultRuler`
  9. biomi
  10. `featureGroups`
  11. entità vuote: culture con Wildlands più una cultura "default" per i nomi, stati con i soli neutrali, nessuna religione;
      province, città, rotte, zone e marker vuoti
- Economia, militare, marker, zone e journeys sono spenti sulle mappe disegnate: diventano moduli eseguibili dopo.
- Avvio: `options.app.onLoad` accetta `"blank"`, che diventa il default.
  Un dialog "Nuova mappa" propone Vuota (dimensioni, densità, posizione nel mondo), Casuale (comportamento originale) e Carica.
- F2 e "nuova mappa" chiedono conferma e propongono la mappa vuota.
- Sistemare generatori e renderer che presuppongono la presenza di terra (es. `createDefaultRuler`, l'alert di `Cultures.generate`).

**Fatto quando:**
- l'app si apre sull'oceano senza errori in console;
- ogni layer si accende senza errori;
- un salvataggio ricaricato è identico all'originale;
- c'è uno unit test per la pipeline vuota.

**Rischi:** editor e renderer che fanno `pack.burgs[1]` o `states.find(...)` senza guardie.
Per scovarli si estende `tests/e2e/controller-launchers.spec.ts` facendogli aprire ogni editor sulla mappa vuota.

### Step 2 — Fondamenta: ToolManager, palette, storia globale

- `ToolManager` (D3) e `History` (D4). Primo cliente: il PaintEditor, che ha già i diff.
- UI:
  - **barra strumenti verticale a sinistra**, a gruppi: Seleziona, Terreno, Acque, Natura, Politica, Insediamenti, Testo;
  - **barra opzioni contestuale in alto**: dimensione e forza del pennello, elemento corrente;
  - **ispettore a destra**: proprietà dell'elemento selezionato, con accesso agli editor esistenti.
- Scorciatoie a un tasto (V, B, E, L, M, R, C, T, S…), `[` e `]` per la dimensione del pennello, Space+drag per il pan, Esc.
  Vanno conciliate con [hotkeys.ts](../../src/components/hotkeys.ts): oggi Space apre l'omnibar e Shift+lettera apre gli editor.
- Il pannello Options resta per Layers, Style e Options. La tab Tools diventa "Avanzate".

**Fatto quando:** dalla palette si passa tra 2–3 strumenti esistenti, e Ctrl+Z annulla una pittura di stato
anche dopo aver chiuso lo strumento.

### Step 3 — Terreno live *(il cuore del fork)*

- Strumenti:
  - **Pennello terra** e **pennello mare**: logica binaria terra/acqua, con altezza base sensata e bordo morbido;
  - **Lazo terra** e **lazo mare**: forma libera chiusa, poi riempimento;
  - **Rilievo**: alza, abbassa, leviga e catena montuosa (tracciata come linea), riusando le operazioni di `HeightmapGenerator`;
  - **Lago**: acqua dentro la terra, classificata come lago dal markup.
- `Terrain.commit(changedCells)`:
  - aggiorna `pack.cells.h` e `grid.cells.h`;
  - ricalcola le features (isole, laghi, oceano) e il clima;
  - ricalcola i biomi solo sulle celle cambiate che non sono state dipinte a mano;
  - gestisce le entità su celle diventate acqua: per una città blocca la modifica o chiede conferma;
  - ridisegna `ocean`, `landmass`, `lakes` e `coastline`, più `heightmap` e `relief` se sono visibili.
  - **Budget: < 50 ms a 10k celle, < 150 ms a 50k.**
- Durante il tratto, feedback leggero (overlay canvas oppure solo le celle toccate). Il commit avviene a fine tratto.
- Ogni tratto è un comando della `History`.
- Il vecchio editor heightmap resta in "Avanzate": template e import da immagine servono per ricalcare uno schizzo.

**Fatto quando:** si disegna un continente con isole e un lago in meno di un minuto,
senza entrare in nessuna "modalità" e con l'undo funzionante.

**Rischi:** fiumi su celle modificate (vanno invalidati solo quelli toccati) e resa della costa ad alta densità.

### Step 4 — Mappa fisica

- **Biomi**: pennello dalla palette (il PaintEditor è già pronto) e "auto da clima" su un'area.
  I biomi dipinti a mano non vengono sovrascritti.
- **Fiumi**:
  - disegno a mano libera, con un tratto continuo agganciato alle celle e larghezza crescente verso la foce;
  - modifica per trascinamento;
  - "genera fiumi qui" come assistente.
- **Rilievi**: pennello di icone (il bulk del relief-editor) e "auto da altezza" su un'area.
- **Ghiacci** e marker naturali.

**Fatto quando:** un fiume si disegna con un solo trascinamento e non si sposta quando il terreno cambia lontano da lui.

### Step 5 — Mappa politica

- Stati, province, culture e religioni diventano strumenti di pittura di prima classe:
  - si sceglie un elemento esistente o se ne crea uno al volo, con nome inline e colore;
  - si dipinge con pennello o **secchiello** (riempie un'isola o un'area chiusa da confini o fiumi).
- Uno stato si può creare senza capitale, da assegnare dopo. Va verificato contro le invarianti (`state.capital`, `center`).
- Confini, etichette di stato e statistiche si aggiornano in modo incrementale a fine tratto.
- Assistenti:
  - "espandi stati dalle capitali", solo nelle celle non dipinte;
  - "genera province" per uno stato.

**Fatto quando:** si dipingono 3 regni su un continente e i confini si aggiornano a fine tratto senza scatti.

### Step 6 — Città, strade, etichette, marker

- **Città**:
  - un click crea la città con un campo nome inline, precompilato con un suggerimento e modificabile subito;
  - il tipo (capitale, città, villaggio) si sceglie dalla barra opzioni;
  - si sposta trascinandola e si elimina con Canc;
  - niente rotte automatiche, salvo opzione.
- **Strade**: a mano libera, oppure città→città con un percorso suggerito (route-creator esistente).
  Tipi: strada, sentiero, rotta marittima.
- **Etichette**: click per un testo dritto, trascinamento per un'etichetta curva lungo il tratto.
  Si scrive subito e si sposta direttamente.
- **Marker**: palette di icone.
- **Rendering incrementale**: aggiungere, aggiornare o rimuovere una singola etichetta o icona,
  senza il `Layers.draw("labels")` completo (oggi 85–190 ms).
  Il solver di posizionamento delle etichette va eseguito in idle.

**Fatto quando:** si piazzano 20 città di fila senza scatti percepibili.

### Step 7 — Fluidità

- Profilare pan e zoom con la sonda: filtri SVG, aloni, texture, `ViewportLayers`.
- Durante gli strumenti si usa uno stile "editing" leggero, senza filtri pesanti.
  Lo stile completo serve per la visualizzazione e l'export.
- Spostare il lavoro pesante fuori dall'interazione, con `requestIdleCallback` o un worker
  (solver delle etichette, fiumi).
- Verificare i budget dello Step 3 su mappe da 50–100k celle.

**Fatto quando:** pan e zoom girano a 60 fps sulla mappa demo e nessun task supera i 50 ms durante il disegno.

### Step 8 — Generatori come assistenti *(scartato)*

Scartato dall'utente: il fork è uno strumento per disegnare, e gli assistenti di generazione non servono. Contano un
workflow fluido e l'assenza di bug invalidanti. La "mappa casuale" completa resta disponibile dal dialogo New Map.

### Step 9 — Rifinitura

- Prova d'uso completa da utente nuovo, come quella che ha portato allo Step 7.1. Si sistemano i punti macchinosi e i
  bug che bloccano il lavoro.
- Onboarding: il tour `driver.js` esistente va adattato al nuovo flusso.
- Documentazione del fork.
- Test e2e del flusso completo: mappa vuota → continente → stati → città → salva/carica.

---

## Domande aperte

- ~~Repo GitHub del fork: pubblico o privato, e con quale nome?~~ Deciso il 2026-10-02: repository indipendente e
  pubblico [apcaruso/mapdrawer](https://github.com/apcaruso/mapdrawer), pubblicato su
  [apcaruso.github.io/mapdrawer](https://apcaruso.github.io/mapdrawer/) a ogni push su `main`. Non riceve gli
  aggiornamenti dell'originale, per scelta.
  - L'app si chiama MapDrawer: titolo della pagina, schermata di caricamento, nome dell'app installabile.
  - Anche i metadati del pacchetto (npm, Electron, Nix) dicono MapDrawer, con Azgaar citato come autore dell'originale.
    L'app desktop ha un `appId` proprio (`io.github.apcaruso.mapdrawer`) e una cartella dati propria (`mapdrawer`):
    non sostituisce né condivide le mappe con l'app desktop originale. Il file LICENSE resta quello di Azgaar.
  - Dropbox è stato tolto: funzionava solo con l'app Dropbox registrata da Azgaar. Ctrl+C non salva più su Dropbox
    e torna a copiare.
  - L'offerta della "Desktop App" è nascosta: scaricava il programma originale.
  - Google Analytics dell'originale è stato tolto.
- Lingua dell'interfaccia: oggi è inglese. Restiamo in inglese o aggiungiamo l'italiano?
- Densità di default delle mappe disegnate, da decidere con le misure dello Step 1.
- Quali moduli nascondere di default (economia, militare, journeys, battle screen…)?
