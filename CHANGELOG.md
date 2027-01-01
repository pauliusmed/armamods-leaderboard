# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

Release history before 1.23.58 is preserved in git:
`git log --follow CHANGELOG.md`.

## [Unreleased]

## [1.28.0] - 2026-12-25

### Added

- **Servers over 7 days in the mod table** (windows from 1,280 px): a small line and the
  change between the first and the last day. It uses daily peaks of the last 7 full UTC
  days; today is left out because its peak is still growing. No percentage below 20 servers.
  The collector adds `serverTrend` to the top 3,000 mods from `history:daily`, which it
  already reads each run: no new KV reads, writes or visitor requests.
  Heavy CI: skipped because no heavy paths changed.

### Changed

- The "Copy GUID" button of the mod table now needs a window of 1,536 px. "Copy config"
  holds the GUID too, and the mod page still copies it alone.

### Fixed

- The installed site (PWA) answered `/admin` from its own cache, so a Cloudflare Access
  login could not appear there. `/admin` now always goes to the server.
  Heavy CI: skipped because no heavy paths changed.

## [1.27.0] - 2026-12-25

### Added

- **Load an existing config.json into the config builder.** Paste or choose a file on the
  mod list to see the total size, console limits and missing required mods. The file is
  parsed in the browser and never sent. Pinned versions and other settings are not kept.
  Names and sizes come from `cache:mod-needs:reforger`, which now also holds them for the
  checked mods: no new requests, KV reads or writes. Sizes of rarer mods stay unknown.

### Fixed

- A config.json entry without a name no longer takes the name of the next mod.
  Heavy CI: skipped because no heavy paths changed.

## [1.26.1] - 2026-12-25

### Fixed

- **Mod pages carried up to 1.7 MB of repeated mod names.** The server list of a mod
  page now sends each mod name once (`GET /api/mods/:id?packed=1`). For RHS - Status Quo
  the JSON shrinks from 1.74 MB to 0.23 MB and the download from 326 KB to 90 KB. The list, sorting and "Copy mods" work as before.
  Without the parameter the answer is unchanged, so older open tabs keep working.
  No extra requests or KV reads.
  Heavy CI: skipped because no heavy paths changed.

## [1.26.0] - 2026-12-25

### Added

- **Required mods in the server config builder.** The list shows which other mods the
  ticked ones need, directly or through another mod, counts their size and adds them
  in one click. Mods that were not checked yet are named as unknown.
  The Workshop returns dependencies one mod at a time, so the collector checks up to
  500 mods per run (top 3,000 plus the mods they need, again after 7 days) and keeps
  them in one key, `cache:mod-needs:reforger`: 1 read and 1 write per run.
  `GET /api/mod-needs` passes the file through (edge cache 2 h). A browser asks for it
  only after a mod is ticked and keeps it for 12 hours.

### Fixed

- The star button of the mod table was cut off in windows about 1,040 px wide.
  Heavy CI: skipped because no heavy paths changed.

## [1.25.0] - 2026-12-25

### Added

- **Server config builder.** Tick mods in the Reforger mod list or add them on a mod
  page. A bar at the bottom shows the count, total download size and which console
  limits (PS5 25 GB, Xbox Series S 20 GB, Series X 40 GB) the list exceeds, and copies
  the mods as `config.json` entries. The list can be reviewed and edited, and is kept
  in the browser only: no Worker requests or KV use. Dependencies are not counted.
  Heavy CI: skipped because only the web client changed.

## [1.24.2] - 2026-12-24

### Fixed

- **Returning visitors saw old numbers as current.** The browser copy of an API
  response was shown whatever its age (up to 7 days) and the page did not update
  after the background refresh. Live data older than two hours now waits for the
  network. The old copy is used only when the network fails or takes over 8 seconds.
  Parallel reads of one key share a request, so the request count does not grow.
- Opening a scenario scrolls to its server list, which sits below the table.
  Heavy CI: skipped because only the web client changed.

## [1.24.1] - 2026-12-23

### Fixed

- **Scenario lists showed helper mods as scenarios.** A mod shared by all servers of
  a scenario replaced its name (e.g. "SH-TempFixes" for "Novobakhmutivka-RAAS").
  Lists now show the name the server reports, and a mod is linked only when its
  own name identifies the scenario. Arma 3 names are no longer matched against
  Reforger missions. Heavy CI: required because the collector and API changed.
- **Players page skipped scenarios without a matched mod**, such as King of the Hill.
- The site now says data updates about every two hours, which is the real interval.

## [1.24.0] - 2026-12-23

### Added

- **Players page (`/players`, `/arma3/players`).** Total players across all tracked
  servers: current count, change since yesterday, 24-hour peak, record, a chart for
  24 hours / 7 days / 30 days (one year once 31 days exist), modded share and the
  most played scenarios. Linked from the menu and the mod and server list headers.
- `cache:player-history:{game}` holds up to 45 days of two-hourly totals and 800
  daily peaks. Older totals cannot be rebuilt: `history:daily` stores per-server
  peaks, and their sum would overstate the total. The first run seeds about one day
  from `history:hourly`. Cost: one KV read and one write per collector run, one KV
  read per uncached page request. Heavy CI: required because the collector and API
  changed.

## [1.23.64] - 2026-12-23

### Fixed

- **Mods wrongly shown with 0 players** in the config audit and in server-rendered
  mod pages. `lookupModsByIds` took the first match of an id, which could be
  another mod's `coDeployed` reference without stats. It now shares the full
  record check with `mod-lookup.ts`.
- **Missing mod images.** An image that was not in KV on the first run was stored
  as "none" forever. The collector now fills missing images for the top 5000 mods
  and the trending lists through the batch Workshop API (50 mods per request); no
  extra Worker requests or KV reads. Heavy CI: required because the collector and
  API lookups changed.
- "No active nodes" on mod pages now reads "No servers".

## [1.23.63] - 2026-12-23

### Fixed

- **Intermittent 503s and empty lists.** The Worker's in-memory cache and the
  full-scan queue shared unfinished promises between requests. When a visitor
  left mid-load, that promise never settled and later requests in the same
  isolate failed. Only finished values and plain markers are shared now; KV
  reads are still deduplicated. Present since the 2026-09-25 compatibility date.
  Heavy CI: required because API handlers depend on this cache.

## [1.23.62] - 2026-12-23

### Fixed

- **Server and trending pages no longer send Worker requests per mod.**
  Author, Workshop status and thumbnail were fetched separately for every row:
  434 API requests for a server with 145 mods and 152 for a trending list of 50
  (now 8 and 2, measured in a browser with mocked data). The fields arrive with
  the existing storage response and the collector's trending snapshot, using
  the aggregated bundle key. Heavy CI: required because an API response and the
  collector changed.
- **Thumbnails without an image** show the mod's initial instead of a black square.
- **"No data / No history" note on mod pages** is hidden when the chart does not
  reach back before the last patch, so there is nothing to compare.
- **Screenshot counter** no longer wraps or overflows with many images; the dots
  are replaced by the counter above 8.
- **Server page title** is smaller, so long names take fewer lines.

## [1.23.61] - 2026-12-23

### Changed

- **The readable style now covers every public page.**
  Text is 13 px or larger in sentence case on lists, detail pages, tools,
  hosting pages, navigation and footer. Military jargon in labels is replaced
  with plain words (docs/DESIGN_SYSTEM.md lists them). Chart axes are larger.
- **Loading shows a page outline** instead of the full-screen "Establishing
  uplink" message.
- **Hosting banner moved below the charts** on mod and server pages. Its
  "Trusted by N servers" line now says how many servers the site tracks, which
  is what the number measures.
- **SSR heading of the server list** is now "Arma Reforger servers" / "Arma 3
  servers". Heavy CI: required because SSR output changed.
- Update interval in the copy corrected from every 2 hours to about every hour.

## [1.23.60] - 2026-12-22

### Changed

- **Mod list redesigned for readability.**
  Row text is at least 14 px and no longer all caps, columns read "Players",
  "Servers" and "GUID" instead of "Personnel", "Deploy" and "GUI", the author
  sits under the mod name and server share under the server count. Rows keep
  Copy GUID, Copy config and the favorite star; Stats and Workshop links moved
  to the mod page. Phone cards now show author and download size.
- **Shared list controls follow the same style.**
  Page heading, filter bar, table headers and pagination also change on the
  server, scenario, trending and detail pages. The filter bar is no longer
  sticky on phones, where it covered the list.
- **SSR heading of the mod list** is now "Arma Reforger mods" / "Arma 3 mods",
  matching the client heading. Heavy CI: required because SSR output changed.

### Added

- **Sitemap `<lastmod>` now carries verifiable per-entity timestamps.**
  The collector stamps each mod/server record with `lastChangedAt`
  (carried forward while the content fingerprint is unchanged, run
  time when it changes) and sitemap generation emits it only when
  parseable — no generation-date stamps. New `last-changed` lib with
  unit tests. Heavy CI: required because KV schema and sitemap
  generation changed.
- **Mod pages now list servers running the mod (SEO).**
  The collector writes a per-mod top-servers bundle (64 KV buckets,
  top 50 servers by players per mod, both games); the mod SSR fallback
  renders the server table from one bucket read instead of scanning
  server shards at request time. New `mod-servers-bundle` lib with
  unit tests. Heavy CI: required because KV schema and SEO generation
  changed.
- **Default list pages now serve canonical SSR HTML (SEO).**
  `/`, `/servers`, `/arma3` and `/arma3/servers` previously bypassed the
  Worker entirely (`run_worker_first`) and served an empty SPA shell —
  zero crawlable links in raw HTML. They now go through the Worker: one
  body for every user agent (head meta + ItemList JSON-LD + visible
  fallback with the first page of mod/server links and prev/next
  pagination), built from the collector-precomputed page (reforger,
  1 KV read) or the chunk0 fallback path (arma3), with the detail-page
  cache policy. Only the default view is SSR'd (`?page=N` or no query);
  search/filter/sort variants and precomputed misses fall back to the
  SPA shell. New `test/list-page-cache.test.ts`. Heavy CI: required
  because SEO generation, worker routing and wrangler
  `run_worker_first` changed.

### Removed

- **`POST /api/admin/clicks/seed`.**
  It had no authorization, so anyone could overwrite the click counters.
  The matching seed controls on `/admin` are gone too. Heavy CI: required
  because an API endpoint was removed.

### Fixed

- **Security hardening of the public Worker surface.**
  `/admin/*` now requires a Bearer `ADMIN_TOKEN` (fail-closed 503 when unset;
  the admin panel prompts for the token, sessionStorage only). Affiliate click
  counters moved to a single Durable Object (atomic increments, seeded once
  from legacy KV) — the KV get→put race is gone. Mod IDs are validated
  (Reforger 16-hex, Arma 3 numeric) before any workshop fetch/KV write, JSON
  bodies are capped at 256 KB, `/storage/sizes` scrapes at most 10 uncached
  mods per request, rate limiting now covers `/mods`, `/servers`, `/sitemap`
  and `/`, CORS is restricted to own origins, FEATURED entries support
  `expiresAt`, and the badge tier label is whitelist+escaped. The
  `ADMIN_TOKEN` secret is already set in Cloudflare. Heavy CI: required
  because API contracts and auth guardrails changed.
- **Server page mod table** had no header for the GUID column, which shifted
  every following header one column to the left.
- **Lower peak memory in three Worker paths.**
  Sitemap generation loaded every server shard with one `Promise.all`,
  `/api/mods/:id` kept all mod shards in memory while scanning servers, and
  the config audit collected all daily history shards before scanning them.
  Each now reads one shard at a time and releases it. Responses are unchanged.
- **API errors no longer expose stack traces.**
  The global error handler returned `err.stack` publicly; it is now only logged.
- **The root `wrangler.toml` matches `web/wrangler.toml`.**
  A deploy from the repo root would have dropped the R2 bucket, rate limiter,
  Workers Cache and `workers_dev = false`. A test now fails when they differ.
- **CI runs the full root suite and type-checks the Worker.**
  CI ran 7 of 46 root test files, and `web/worker.ts` was excluded through
  `@ts-nocheck`. `sqe-framework.test.ts` no longer starts the full backtest on
  import, which needed gitignored data and rewrote `pareto-report.json`.
  Heavy CI: required because API handlers and sitemap generation changed.
- **Lastmod fingerprints no longer churn on rank reshuffles.**
  Relative rank fields (`overallRank`/`playerRank`/`serverRank` on
  mods, `sqeRank` on servers) are removed from collector fingerprints:
  live verification showed every mod and nearly every Reforger server
  got a fresh `<lastmod>` on the second run because ranks reshuffle
  from other entities' movement. Absolute fields still move the
  timestamp; dormant entities now keep theirs across runs.
- **Canonical homepage moved to `/mods`.**
  Root `/` cannot reach the Worker in production (directory-index
  asset served before Worker routing; exact zone routes are invalid
  for assets Workers and broke the deploy). The canonical Reforger
  mod list is now `/mods` — React route, SSR list route, sitemap hub,
  canonical tags and nav links all point there; `/` keeps serving the
  SPA (which renders the same list) with canonical `/mods`. The
  deploy-breaking zone route from the previous attempt is removed.
- **Root route added at the zone level.**
  Even unconditional worker-first did not invoke the Worker for `/` in
  production (wrangler tail: no invocation for root while `/servers`
  and `/mod/*` invoked) — the directory-index asset is served before
  Worker routing. An exact `reforgermods.com/` zone route now maps
  root requests to this Worker's entrypoint (ASSETS fallthrough
  unchanged); the config test pins both the boolean and the pattern.
- **Root SSR gets its one-time Workers Cache purge.**
  The routing fixes above still could not take effect for `/`: the
  pre-SSR index-asset response lives in Workers Caching, which is
  consulted before the Worker runs and is unaffected by zone cache
  purges (verified live from two colos after deploy + purge). The
  Worker now purges its own cache once — triggered by any invocation,
  gated by a KV flag — so the next root request renders SSR and
  refills the entry.
- **Root SSR routing fixed for real: unconditional worker-first.**
  The follow-up `/*` glob still did not invoke the Worker for `/` in
  production (the edge glob requires a path segment; local miniflare
  matched the empty segment, so unit tests passed while prod served
  the index asset — verified live after deploy, cache purge included).
  `run_worker_first` is now boolean `true` in both wrangler configs;
  the config test pins the boolean form.
- **Homepage (`/`) now actually reaches the Worker for SSR.**
  The list-SSR `run_worker_first` entry `"/"` did not match root
  requests (the index asset is served directly), so `/` kept shipping
  the empty SPA shell in production while `/servers` and `/arma3` SSR
  worked. Replaced with the documented SPA pattern `"/*"` plus
  `"!/assets/*"` in both wrangler configs, and extended the config
  regression test to pin both patterns.
- **Mod pages now serve the same content-rich HTML to everyone (SEO).**
  `/mod/:id` previously gave search indexers a ~2.3 KB thin stub (title +
  one stats line, no mod ID in visible text, no links) and browsers an
  empty SPA shell, while `/server/:id` served a canonical page whose
  visible text was only a `<noscript>` line. Both detail pages now serve
  ONE canonical body to every user agent: SPA shell + head meta/JSON-LD +
  a visible SSR fallback inside `#root` (mod ID, workshop summary,
  author/size, co-deployed mod links; server scenario/tier and the full
  mod list with IDs). The fallback is built only from the already-loaded
  KV record plus cached workshop copy — no server scans and no live
  Workshop fetches on the request path — and shares the detail-page
  `public, max-age=300 + SWR` cache policy. The crawler-specific share
  prerender (dynamic rendering) and its user-agent classifier are removed.
  New `test/mod-page-cache.test.ts` pins identical bodies across
  browser/Googlebot/Discordbot UAs. Heavy CI: required because SEO
  generation and worker routing changed.
- **Badge endpoint no longer loads every server shard into memory.**
  `/badge/server/:id` read all ~14 shards (~70 MB of text) with one
  `Promise.all` — a standing `exceededMemory` risk. It now goes through
  `ServerLookup` (collector-written index → one shard; stale index → the
  existing logged batched-scan fallback, preserving find-anywhere semantics).
  `findMatchingBrace` also existed as four identical copies and its test
  exercised a copy, not production code: deduplicated into
  `web/functions/lib/json-scan.ts`, with equivalence property tests against a
  frozen reference implementation (`test/utils.test.ts`, `test/badge.test.ts`).

### Documentation

- `docs/COST_GUARDRAILS.md` refreshed with the 2026-12-17 measurement: CPU
  projects to ~138 % of the 30M ms monthly quota (22.33M ms by Dec 17),
  `exceededMemory` recurs at ~36/week, KV reads ~157k/day (~49 % of the free
  tier). The `findMatchingBrace` "loops over 5 MB" candidate was corrected by
  code read — the loop is object-bounded; the memory risk is full-shard loads
  such as the badge endpoint (fixed above). Also recorded: the read token has
  account GraphQL but no Observability/Zone Analytics scope.
- `docs/COST_GUARDRAILS.md`: the Workers CPU section was stale (09-30 figure,
  61 ms/request). Refreshed with the 2026-11-21 measurement (21.1 ms/request,
  p99 394 ms) and the number that actually matters — **26.58M of the 30M ms
  monthly quota in 19.5 days (~138 % projected)**. Added a
  "Reading analytics: three traps that faked a crisis" section: Cache API `504`
  is an instrumentation marker for a cache miss, not a visitor timeout
  (`eyeball` 504 = 0 of 23,966); SEO/AI crawler storms are ~93 % cache HIT
  therefore CPU-free, so widening the WAF bot guard to static assets is not
  justified; and a GraphQL `limit` silently truncates dimension **groups**, which
  made the first drafts understate totals (504: 21,580 → 23,966; requests:
  244,280 → 480,796). Recorded the one real finding, `cache.put` 413 (2,934/day,
  1:1 with `cacheStatus=dynamic`, zero user impact, root cause undetermined).
- `walkthrough.md`, `WORKSHOP_METADATA.md`, `STORAGE_PLANNER.md` and `MOBILE_UX.md`
  translated to English. The historical CF Images section keeps its dates,
  measurements and the record of what was reversed.
- `DESIGN_SYSTEM.md`, `MOBILE_STANDARDS.md`, `LIGHTHOUSE.md` and `PERFORMANCE.md`
  translated to English; the two broken internal anchor links in the design
  document now point at existing headings.
- `INCIDENTS.md`, `DISCORD.md`, `P0_GATES.md` and `DATA_SOURCES_RESEARCH.md`
  translated to English. Incident timelines, measurements, dates and statuses are
  preserved; the Discord #information template is now English.
- `PLAN.md`, `web/README.md` and `scripts/steam-auth-probe/README.md` translated.
  Every tracked Markdown file is now English except the release archive and the
  author's name in the licence line.
- README: a `Documentation` section with the five entry-point documents, a docs
  badge, and the 14-link line at the bottom replaced by a short pointer. Four
  documents gained a one-sentence intro under the title.
- `docs/CHANGELOG_ARCHIVE.md` removed: 2,139 lines of Lithuanian release history
  in an otherwise English repository, with 26 links to files renamed since. The
  content stays in git (`git log --follow CHANGELOG.md`) and the link checker no
  longer needs a hardcoded exception.

### Tooling

- `npm run docs:check` — a dependency-free link checker over every tracked
  Markdown file: missing files and missing heading anchors fail the build. The
  CI workflow runs it on every push and pull request.
- `npm run docs:freshness` — regenerates the freshness table in `docs/README.md`
  from the last commit date of each document, so stale docs are visible instead
  of assumed current. Run it before a release.

### Performance

- **Workshop images are cached in the service worker.** The Bohemia CDN sends no
  `Cache-Control`, so repeat visits revalidated every thumbnail and gallery image.
  A `CacheFirst` runtime route now keeps `ar-gcp-cdn.bistudio.com/image/*`
  responses for 90 days (150 entries); `/api/*` stays network-only.
- **Smaller gallery previews and cached redirects.** The mod-detail gallery grid
  now loads the CDN `thumb` variant (falling back to the original), while the
  lightbox keeps the full-size image. The `/api/og/preview` 302s set
  `Cache-Control: public, max-age=3600`, so browsers stop re-asking the Worker
  for fallback thumbnails.

## [1.23.59] - 2026-10-29

### Documentation

- `ARCHITECTURE_DECISION.md`, `COST_GUARDRAILS.md`, `ALGORITHM.md` and
  `DATA_SYNC.md` translated to English. Measurements, key names, dates and code
  paths are unchanged.
- Documentation index descriptions translated; the stale version reference now
  points at the current release instead of v1.23.53.

## [1.23.58] - 2026-10-29

### Added

- **Canonical `/server/:id` response.** One body for people and crawlers. The
  previous version returned a 2.4 KB share page to bots and an 18 KB SPA shell to
  humans under the same URL, both `public`, without `Vary` — the Workers cache
  could serve one to the other. Title, description, canonical, Open Graph,
  Twitter card and JSON-LD are now built from the record already read for the
  page, so the route no longer performs a second `lookupServer`.
- **Screenshot in the README**, plus CI and release badges.

### Changed

- **`/server/:id` misses are cached** and the launcher cache-buster is
  normalized, so repeated launcher links hit the same cache entry.
- **`SOCIAL_CRAWLER_UA` narrowed** to actual social crawlers. AhrefsBot (44 % of
  Worker CPU at the time) now receives the canonical page instead of the
  meta-refresh share path.
- **Release notes moved to English** and to the Keep a Changelog format; the 146
  previous entries remain in git history (`git log --follow CHANGELOG.md`).
- **Community health files added:** `SECURITY.md`, `CODE_OF_CONDUCT.md`, issue
  forms, a pull request template and Dependabot configuration.
- **Repository hygiene:** line endings normalized through `.gitattributes`, Node
  22 pinned in `.nvmrc`, editor defaults in `.editorconfig`, and `package.json`
  metadata aligned with the repository.
- **Agent instruction files are no longer tracked.** `AGENTS.md` and
  `.cursor/rules/` stay local and are ignored, so the public repository carries
  code and documentation only.
