# List filters (UI)

Unified filter toolbar used across leaderboard and detail pages. English labels, shared vocabulary, one visual system.

## Component

`web/src/components/ui/ListFilterBar.tsx`

| Prop | Purpose |
|------|---------|
| `search` | Labeled search input (`Search`) |
| `selects` | Labeled `<select>` fields (`Players`, `Sort by`, …) |
| `onReset` | Optional **Reset** button (fourth column or end of grid) |
| `sticky` | `true` on full-page lists (default); `false` on embedded sections |
| `columns` | Responsive grid width (2–6) |
| `footer` | Helper text below bar (e.g. console fit disclaimer) |

Shared option labels live in `web/src/lib/modListFilters.ts` so server detail and leaderboards stay aligned.

## Where it is used

| Page | Route | Controls |
|------|-------|----------|
| Mod leaderboard | `/`, `/arma3` | Search (name, id, author + descriptions on Reforger) · Activity · Sort · Reset · **★ Favorites** block (page 1, no search) |
| Trending | `/trending` | Rising / Falling / New tables — same filter vocabulary; **★ Favorites** above active category |
| Server network | `/servers` | Search · Sort · **Status** (online/offline) · Console fit (Reforger) · Reset · **★** column · **Favorites** pin (page 1, default filters) |
| Scenario leaderboard | `/scenarios` | Search · Sort · Reset |
| Server detail mod stack | `/server/:id` | Search · Activity · Rank · **Size** (Reforger) · Sort · Reset |
| Server detail history | `/server/:id` | 24H / 1M / 1Y chart — rank, players, **offline bands** (see [SERVER_UPTIME.md](SERVER_UPTIME.md)) |

### Server detail — extra filters

Console-focused filters only on **Installed Mod Stack**:

- **Size** — All / Heavy (≥500 MB) / Medium / Small / Unknown (uses workshop `sizeBytes` from storage API)
- **Sort** — Players, Size (largest/smallest), Global Rank, Servers, Share, Name

Filter logic: `filterServerMods()` + `sortServerMods()` in `modListFilters.ts` (unit-tested in `test/mod-list-filters.test.ts`).

## Row actions (not in filter bar)

Shared **Actions** column on the server detail and trending tables (the mod leaderboard has its own, see below):

| Control | Component | Behavior |
|---------|-----------|----------|
| **★** | `FavoriteModButton` | Toggle mod bookmark (`localStorage`, max 20/game); sync via `useModFavorites` |
| **★** (servers) | `FavoriteServerButton` | Toggle server bookmark (`useServerFavorites`, max 20/game) |
| **Copy** | `CopyModConfigButton` | Copies `game.mods[]` snippet (`modId` + `name`) to clipboard |
| **Stats** | `OpenModStatsButton` | Opens `/mod/:id` in a new tab (live ranks, trends, co-deploy) |
| **Workshop ↗** | link | Opens Reforger / Steam Workshop (`workshopPageUrl`) |

Mod detail **Co-deploy** table (`CoDeployTable`): **Shared servers** (count on same network), % of deploys, network rank — not global Personnel/Deploy from mod leaderboard rows.

Server list/detail: **`BmLastSeenHint`** — “last seen online” from collector scans (`bmLastSeenAt`).

Copy targets use `touchTargets.ts` (44px min on mobile).

Server detail header: **Copy mods** — full modpack as chained `game.mods[]` blocks.

Mod detail hero: compact `ModConfigPanel` with the same single-mod copy.

User-facing labels for data sources: `web/src/lib/siteCopy.ts` (avoid vendor names in primary UI).

## Mod leaderboard table layout (v1.23.60)

`ModLeaderboardHead.tsx` + `ModLeaderboardRow.tsx` — one `table-fixed` table for the main list and pinned favorites. `ModRow` / `ModActions` remain for the server detail and trending tables.

| Column | Notes |
|--------|-------|
| Rank | `5rem` |
| Mod | flexible; thumbnail, name, author below |
| Players | `8rem`, right-aligned |
| Servers | `9rem`; share of all servers below the count |
| Size | `7.5rem`, Reforger only |
| Copy and save | Copy GUID (from `xl`), Copy config (Reforger), ★. Arma 3 has Copy ID and ★ |

Author and share have no column of their own but stay available in **Sort by**.

Pagination sits **inside** the table card (`Pagination`). Donation card is **below** the card, not between rows and page buttons — goal **$50** via `web/src/lib/donation.ts` (v1.22.24, stage 2).

When sync is stale (`useDataFreshness`), list heroes show an amber “Snapshot as of … · not live” note; global banner: `DataStaleBanner`. Details: [DATA_SYNC.md](./DATA_SYNC.md).

Mod detail **gallery**: `ModWorkshopGallery` + `GalleryLightbox` — the grid loads `image.thumb ?? image.url`; click a screenshot for the full-size in-page preview (v1.21).

## Label convention

- Field labels: `Search`, `Players`, `Sort by`, `Size`, `Rank`, `Console` — sentence case, 14 px
- Option text: readable English without repeating the label (`500+ players`, `Modpack Size`, `Fits PS5 (25 GB)`)
- Placeholders: `Mod name, author or GUID`, `Search servers…`, `Search scenarios…`

### Mod leaderboard search (Reforger)

`GET /api/mods?search=` matches in tiers — first **name**, **mod id**, and **workshop author** (cached in KV from prior workshop scrapes); author is not scraped live during list search. If nothing matched, a final tier checks the description index (`cache:mods_search_index:reforger`: name + author + summary + first ~400 chars of workshop description, rebuilt by each collector warm pass). Coverage of descriptions grows gradually — mods whose workshop page hasn't been warmed yet only match on name/id/author.

| Tier | Source |
|------|--------|
| 1 | name / mod id (leaderboard rows) |
| 2 | cached workshop author |
| 3 | description index (summary + description snippet) |

Activity thresholds (shared everywhere):

| Tier | Players |
|------|---------|
| High | ≥ 500 |
| Medium | 100–499 |
| Low | &lt; 100 |

Size tiers (server detail, Reforger):

| Tier | Download size |
|------|----------------|
| Heavy | ≥ 500 MB |
| Medium | 100–499 MB |
| Small | &lt; 100 MB |
| Unknown | no cached workshop size |

## Adding a new filter surface

1. Add option constants to `modListFilters.ts` if reusable.
2. Compose `ListFilterBar` with `columns` matching field count.
3. Use `sticky={false}` when the bar sits mid-page (detail sections).
4. Keep server-side vs client-side filtering unchanged — this doc covers UI only.

See also: [STORAGE_PLANNER.md](STORAGE_PLANNER.md) (server detail mod sizes + planner link), [SERVER_UPTIME.md](SERVER_UPTIME.md) (offline chart bands), [MODPACK_DIFF.md](MODPACK_DIFF.md) (daily Added/Removed).
