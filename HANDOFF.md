# Busline London: handoff for the next Claude Code session

Read this first. It describes what exists, how it works, the rules, and what's left to do.

- **Repo:** https://github.com/itkayd/Busline (moved here from `itkayd/CCR` branch `next-project`, whose `busline/` folder is now frozen)
- **Branch:** `claude/busline-london-handoff-334b6u`. All the work is here.
- **App folder:** the repo root
- **Live site:** https://busline-london.vercel.app (Vercel project `busline-london`, region lhr1)

## Rules from the owner (must follow)

1. **Never touch `main`.** It holds other code. Work, commit and push only on `claude/busline-london-handoff-334b6u`.
2. **Never put API keys in chat or in code.**
   - `TFL_APP_KEY`, `NR_API_KEY` and `GITHUB_TOKEN` (bug reports) go in Vercel environment variables only, and stay server-side in `/api`.
3. **Keep the user's personal details private.**
4. **End commits with the owner's attribution lines.**
   - Put no model names in commits.
5. **Quality bar:** "better than Google Maps or Citymapper".
   - No broken buttons and no lag.
   - Accessible: colour-blind safe, WCAG AA contrast.
   - Good in light and dark mode, mobile first (check at 390 px).
6. **Look:** distinctive Busline style, calm since issues #1, #2 and #4.
   - `src/styles/calm.css` (loaded after `tokens.css`) holds the palette.
     - Light: warm paper `#F4F1EC`, accent `#3F716C`.
     - Dark: charcoal-green `#1B2120`, accent `#8CC3BB`.
   - Use `var(--on-accent)` for text on accent fills, never `#fff`.
   - Rounded cards, Lucide icons, Overpass font (weights 400/600/700, headings 700).
   - `scripts/theme.test.ts` checks contrast, and that the system dark setting matches the dark toggle.
   - Take ideas from Citymapper, but never copy its look.

## What the app is

A mobile-first London journey app built to get people onto buses, trams and trains. It has two views:
- **Map (default):** a live map with a bottom sheet.
- **Schematic:** Busline's original SVG bus map.

**Stack:** Vite + React 18 + TypeScript, Zustand, Vaul (bottom sheet), MapLibre GL 4.7, Lucide icons. Vercel serverless functions in `api/` proxy TfL.

### Commands (run in the repo root)

| Command | What it does |
|---|---|
| `npm run dev` | Dev server. `/api` is served by a plugin in `vite.config.ts`. |
| `npm run build` | `tsc` then `vite build` into `dist/` |
| `NODE_USE_ENV_PROXY=1 npx vite preview --port 4173` | Preview with working `/api`. The env var is needed behind a proxy. |
| `npm test` | 28 data, colour, router and tracking checks (`scripts/*.test.ts`). All passing. |
| `npm run stress` | 2,000 random journeys, multi-stop trips, arrive-by and GPS tracking. Last run: 0 failures, median 78 ms. |
| `npm run data` | Full data rebuild from TfL: buses, timetables, trains, network, station codes, operators, TNDS |
| `npm run data:build` | Rebuild from cached downloads (`scripts/.cache`, git-ignored) |
| `npm run data:track` | Rebuild `track.json` (real track shapes) only. Needs raw.githubusercontent.com and tiles.openfreemap.org. |

### Deploying

Deploy with the Vercel MCP `create_deployment`:
- `teamId`: `team_yQJGkSW1iHdiFrgvnFB2UJDu`
- `name` and `project`: `busline-london`, `target`: `production`
- `gitSource`: `{type:"github", org:"itkayd", repo:"Busline", ref:"claude/busline-london-handoff-334b6u", sha:<commit>}`

**After the move:** the Vercel project still points at `itkayd/CCR` with root directory `busline`. Repoint it to `itkayd/Busline` with the root directory empty before deploying from here.

Then poll the live site until the new JS bundle contains a string from your change.

## Code map

```
(repo root)
  api/                     Vercel functions (Web GET(request) handlers)
    _tfl.ts                tfl() fetch with timeout + app_key, json(), clean(), stationName()
    _cache.ts              in-memory cache with request coalescing
    _rail.ts               Overground/Elizabeth departures (TfL ArrivalDepartures, one call per line)
                           + National Rail live boards (Rail Data Marketplace, needs NR_API_KEY)
    _crs.ts                GENERATED: TfL NaPTAN 910G… id → National Rail CRS code (434 stations)
    arrivals.ts            ?ids=…&lines=…: bus/tram/Tube predictions + train departures
                           (platform, status, sched, calls); de-duplicated
    nearby.ts              bus/tram stops within 400 m + train stations within 800 m (merged by name)
    status.ts              line status for bus, tube, dlr, overground, elizabeth-line, tram
                           (bus ids upper case, trains keep TfL ids, tram = "TRAM")
    line.ts, vehicle.ts, timetable.ts
  public/data/             generated data: hubs, routes, lines, stops, network.json (planner), r/{route}.json
  public/sw.js             service worker (leave-now notifications)
  scripts/                 data pipeline + tests
    rail.ts / fetch-rail.ts   Tube/DLR/Overground/Elizabeth/Tram/National Rail patterns
                              (TfL Route/Sequence; timetables where TfL has them)
    network.ts             builds network.json (bus patterns + buildRail())
    crs.ts                 matches stations to CRS codes (source: github davwheat/uk-railway-stations)
    track.ts               builds public/data/track.json: real track shape for every train/tram hop
                           (see "Real track on the map" below)
    stress.ts, *.test.ts
  src/
    main.tsx               app shell, theme, layers menu, deep links (?route= ?place= ?go=lat,lon,name)
    store/store.ts         Zustand: screen stack (nearby, route, place, vehicle, journey, updates,
                           routes, places), theme, map provider, trip overlay
    router/raptor.ts       our own RAPTOR planner (see below)
    router/worker.ts       runs the planner in a Web Worker; adds ahead[] (stations beyond your stop) to train legs
    lib/lines.ts           train/tram line catalogue: official TfL colours, readable ink, names, modes
    lib/data.ts            data loading, badgeStyle(), lineLabel(), colours
    lib/colour.ts          OKLab palette, colour-blind simulation, contrast
    lib/track.ts           loadTrack() / railPath(): swaps train and tram leg paths onto real track
    lib/polyline.ts        encoded polyline (precision 5) encode/decode
    live/NearbySheet.tsx   home sheet: search, shortcuts, All/Buses/Trains tabs, bus cards, trains, status
    live/stations.tsx      StationsNearby cards (platform chips, status, greyed cancelled) + LineStatusStrip
    live/journey.tsx       journey planner UI: options, legs, platforms, departure board, change steps,
                           live trip, save/remind, CO₂
    live/quick.tsx         Home/Work/Places shortcuts, Explore tiles, recent trips, favourites, All routes, Places
    live/screens.tsx       Route page (Stops | Status tabs, star, share), Stop page, Vehicle page
    live/home.tsx          service updates, saved trips
    live/favs.ts           on-device favourites, home/work, recents, CO₂ stats, share()
    live/plans.ts          saved plans, London time helpers, useIssues(), issueKind()
    live/onboard.ts        live trip tracking (walk / wait / ride / get off / arrived)
    live/LiveMap.tsx       MapLibre map (Google-like OpenFreeMap style, OpenFreeMap, VersaTiles)
    styles/tokens.css      all styles; light/dark tokens
    styles/calm.css        calm light/dark tokens, spacing, soft floating controls (overrides tokens.css)
```

## Feature status (all done and live)

### Map and home
- Live map with free tiles in three styles (Google-like default, OpenFreeMap, VersaTiles). The base map's own bus icons are hidden.
- Nearby loads reliably on phones. A GPS-refinement bug that left it stuck on "Finding bus stops" is fixed (`useNearby` request numbering).
- **Home layout:**
  - search
  - Get me home / Work / Places
  - All / Buses / Trains tabs (remembered)
  - service-change banner
  - first 4 bus cards, then "Show all"
  - Trains near you
  - Tube & rail status strip (tap a line for details)
  - Explore tiles
  - recent trips
  - favourites
  - CO₂ saved
- **Bus cards** show live times, a timetable fallback when there are no live buses, and the operator.

### Pages and screens
- **Route page:**
  - Stops | Status tabs. Status groups notices into Now and Coming up, with a mini diagram marking affected stops.
  - Star and share buttons.
- **Stop page:** star and share. **Vehicle page** (follow a bus).
- **All routes:** Day / Night / Starred tabs. **Places:** Home, Work, saved places.
- **Service updates screen.**

### Journey planner (our own RAPTOR, `src/router/raptor.ts`)
- **Modes and data:**
  - Buses, trams, Tube, DLR, Overground, Elizabeth line and London National Rail: 1,559 patterns, 20,700 stops.
  - Running times and frequencies come from TfL timetables where available (Tube, DLR, trams, buses).
  - Elsewhere they're estimated from track distance (`MOTION` and `TYPICAL` in `scripts/rail.ts`).
- **Timing model:**
  - Wait is half the headway (capped at 15 min). Frequencies vary by day type (weekday, Saturday, Sunday) and 6 periods of the day.
  - Street-to-platform and platform-to-street time per mode (`STATION_TIME`).
  - Walks: up to 1.2 km to a station, 800 m to a bus stop. Changes: 450 m involving a station, 300 m bus to bus.
- **Choosing where to change:**
  - Walking changes cost an extra 30 s (`FIND_STOP_S`).
  - `betterChanges()` picks the best stop pair for each change: same stop first, then the shortest walk, never more than 1 minute slower.
- **Options:**
  - `options()` gives up to 5 options, including a bus-only one whenever the faster options use trains.
  - Labels: Fastest, Fewest changes, Least walking, Bus only.
- **Trips:**
  - Multi-stop trips with best order (`planTour`), arrive-by, plan ahead with a date picker.
  - Saved trips with leave-now reminders.
- **Journey UI:**
  - Line badges in TfL colours, direction, live platform, on time / delayed.
  - "Allow N min to reach the platform".
  - **Change steps:** stay at the same stop, walk to Stop X, same station follow the signs, plus a live connection check.
  - **Departure board per train leg:** your train, Also works, Too soon to reach, and greyed Not your train / Doesn't stop here / Cancelled. Nothing is hidden.
- **Live trip mode** (GPS): next stop, get-off alert, arrived, which records CO₂ saved.

### Platforms and status
- **Tube and DLR:** TfL Arrivals.
- **Elizabeth line and Overground:** TfL ArrivalDepartures (platform, scheduled time, status).
- **National Rail:** code complete, waiting for a key (see below).

### Accessibility and testing
- Bus colours are colour-blind safe: no two neighbours look alike under protanopia, deuteranopia or tritanopia.
- Every badge has ≥ 4.5:1 contrast, and there are tests for both.
- Each feature was checked in Playwright screenshots at 390 px in light and dark mode.

## Needs doing (priority order)

1. **National Rail live platforms need a key (owner action).**
   - Register free at raildata.org.uk, subscribe to "Live Departure Board", and add `NR_API_KEY` in Vercel. Then redeploy.
   - The code is in `api/_rail.ts` (`nationalRail()`). The URL can be overridden with `NR_LDB_URL`.
   - **It is untested:** the build sandbox couldn't reach api1.raildata.org.uk.
   - After the key is added, check `/api/arrivals?ids=910GSCROYDN&lines=southern` on the live site, and fix the response mapping if fields differ: `trainServices[].std/etd/platform/operatorCode/destination/subsequentCallingPoints`.
2. **`TFL_APP_KEY` in Vercel (owner action).** Without it, TfL's anonymous rate limits apply.
3. **Weekly data refresh.**
   - The owner chose the separate-repo option: `.github/workflows/busline-data.yml` now lives in this repo, where it can run because GitHub runs scheduled workflows from the default branch.
   - **Owner actions:** make `claude/busline-london-handoff-334b6u` the default branch (or merge it into `main` here), add a `TFL_APP_KEY` repository secret, and allow Actions to write (Settings → Actions → Workflow permissions).
4. **TNDS timetables (owner action):** register for the bus timetable data, then run `TNDS_DIR=… npx tsx scripts/tnds.ts` for fuller timetables.
5. **Better estimated train times.**
   - Overground, Elizabeth line and National Rail times are estimated: about ±15%, and Mildmay runs about 10% fast.
   - Could fit `MOTION` per line from TfL ArrivalDepartures (scheduled times between stations), or use TNDS/ATOC data.
6. ~~**Map drawing for trains.**~~ Done; see "Real track on the map" below. Still open: bus legs are drawn stop to stop, and could reuse the road geometry already in `lines.json`.
7. **Tube "not stopping" trains.** TfL's Tube feed doesn't flag trains that skip a station, so only Elizabeth line, Overground and National Rail show "Doesn't stop here".
8. **Live trip underground.** GPS fails in tunnels. Could fall back to timetable-based progress between stations.
9. **Nice to have:**
   - fares (Oyster/contactless caps)
   - step-free / accessible-route option (TfL has step-free data)
   - station exits ("best carriage")
   - crowding
   - push notifications for disruption on saved trips
   - offline mode for the network file (about 2 MB)

## Calm redesign, pale buses, trains on Nearby, bug reports (issues #1–#4, #6, #8, #9)

- **Pale bus palette (#3).**
  - `src/lib/busPalette.ts` holds seven pale colours (light and dark tones) with dark route numbers.
  - The data stores the light palette. The app converts at display time:
    - `tone()` for badges and dots, in the current theme;
    - `busLine()` for map and sheet lines: deeper on the light map, the dark tone on the dark one.
    - The app root calls `setBusDark()` before rendering.
  - **The colour assignment** is `assignPale()` in `scripts/lib/palette.ts`. It uses simulated annealing with a fixed seed, so rebuilds give the same answer.
    - Majors next to each other along a route never share a colour or look alike (0 of 348 pairs).
    - 40 pairs still look alike to colour-blind riders, which is the limit of these 7 colours. A test caps it at 13%.
    - Sand `#D9C9A8` and peach `#E3C3A0` are only ΔE 1.9 apart. A better 7th colour would help; ask the owner.
  - `scripts/recolour.ts` recoloured the existing data in place (no TfL download needed). `build.ts` uses the same rule from now on.
- **Calm map (#6).**
  - Thin route lines.
  - Stops are hollow dots until zoom 16, then full markers: pale fill, dark glyph.
  - Quiet base maps with no yellow roads: day `#EAE6DE`, night `#1B2120`.
  - The dark-map location dot is `#5A87E0`, for 3:1 contrast.
- **Trains (#9).**
  - **Nearby → All** is one "Near you" list mixing bus cards and station cards, nearest first.
  - **Station screen:** tapping a station opens its departure board (`StationScreen`, store `openStation`).
  - **Map:** rail lines in official colours (the black Northern line gets a light edge on the dark map) and station rings that open the board.
  - **Bus stop pages** at stations show "Trains here".
  - The data is `public/data/rail.json`, built by `scripts/track.ts`.
- **Bug reports (#8).** Details are in `BUGS.md`.
  - The sheet is opened from the map menu, by shaking (Android), or from the schematic top bar.
  - It POSTs to `/api/report`, which creates a labelled issue.
  - **Owner action:** add `GITHUB_TOKEN` in Vercel. It's a fine-grained token for `itkayd/Busline` with Issues and Contents read/write. Without it the app says reports aren't set up.
- **Gotchas:**
  - Vaul doesn't pass `modal={false}` to Radix, so the main sheet traps focus. Any new form outside it must be its own Vaul/Radix dialog (see `report.tsx`).
  - **Local testing of `/api/report`:** this container has a `GITHUB_TOKEN` in its environment, so a local preview files **real** issues. Start the preview with `env -u GITHUB_TOKEN …`.

## Real track on the map

Train and tram legs follow the real track. `scripts/track.ts` writes `public/data/track.json`, a map of `"<stopA>|<stopB>"` (ids sorted) → encoded polyline for every pair of consecutive stations in `network.json`. It's 951 hops, 79 KB, and only 1 is straight (the one-way Heathrow T4 loop).

- **Source 1: TfL lines.** `oobrien/vis` `tfl_lines.json`, OpenStreetMap-derived (ODbL). It's cut into station-to-station pieces with NaPTAN ids, and covers Tube, DLR, Overground, Elizabeth line, trams and the Thameslink core. Pieces join only within the same line, so a path can't jump into another line's tunnel. Some pieces are stored end to start; they're turned round using our station positions.
- **Source 2: everything else** (mostly National Rail). OpenFreeMap z14 vector tiles (`transportation` layer, rail/subway/light_rail/tram, no sidings or yards), about 1,270 tiles along the hops. They're clipped exactly at tile edges and snapped into a graph, then searched with A*. Trains never use `subway` track; the Tube may use `rail` track.
- **Plausibility check:** a path is kept only if both ends are within 300 m of the stations and it is 0.5–1.6× the straight line (+500 m). Otherwise the app draws that hop straight. `scripts/track.test.ts` enforces the same rules, plus ≥ 97% coverage.
- **On the app side,** `loadTrack()` runs with the planner (and in `warmPlanner()`), and `toUi()` in `journey.tsx` applies `railPath()` to legs with `m` set.
- **TfL's own `lineStrings` won't work:** in `Route/Sequence` they just join the station points.
- **Overpass is out:** overpass-api.de resets connections from cloud sandboxes.

## Gotchas

- **TfL station data:**
  - Route/Sequence lists big interchanges under HUB ids; use `stopPointSequences` for the real station ids (`scripts/rail.ts`).
  - ArrivalDepartures doesn't include the line, so ask one line at a time.
  - Paddington and other big stations have several 910G codes, so de-duplicate departures (`api/arrivals.ts`).
- **Line id formats:**
  - Bus ids are upper case (`"25"`, `"N29"`).
  - Train ids are TfL's (`"victoria"`, `"mildmay"`, `"elizabeth"`, `"southern"`).
  - Trams are `"TRAM"`.
  - Use `railMeta()`, `isRail()` and `badgeStyle()`; don't hand-roll colours.
- **Vaul bottom sheet:**
  - Scrollable lists need `data-vaul-no-drag`.
  - It uses `noBodyStyles` and `modal={false}`, so the map stays usable.
- **Network:** use the personal cloud environment "Busline". It allows api.tfl.gov.uk, tiles.openfreemap.org, tiles.versatiles.org and busline-london.vercel.app (plus package registries and raw.githubusercontent.com).
  - Some hosts are blocked: raildata and naptan.api.dft.gov.uk. overpass-api.de is allowed but resets connections.
  - Node's `fetch` needs `NODE_USE_ENV_PROXY=1` behind the sandbox proxy.
