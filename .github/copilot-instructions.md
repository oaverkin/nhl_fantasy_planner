# Repository guidance

## Runtime and commands

- Requires Python 3.8+ for the server; Node.js is used only by the frontend-domain test suite.
- The backend uses only the Python standard library. There is no package manifest, package-manager install step, or JavaScript build system. The page always needs a server: the local Python one, or the Cloudflare Worker (`worker/src/`) of the online version at `nhl.averinteractive.com`. There is no standalone (server-less) mode.
- Start the app from the repository root:
  ```powershell
  python run.py
  ```
  The server opens `http://127.0.0.1:8765/` and prompts for ESPN cookies when `espn_config.json` is absent. Stop it with `Ctrl+C`.
- Run the complete backend suite:
  ```powershell
  python -W ignore -m unittest discover tests
  ```
- Run one backend test or test class with unittest selectors:
  ```powershell
  python -m unittest tests/test_backend.py -k test_build
  python -m unittest tests/test_backend.py -k BuilderTest
  ```
- Run the complete frontend-domain suite:
  ```powershell
  node tests/test_domain.js
  ```
- Run the cloud server suite (Node.js 22+):
  ```powershell
  node tests/test_worker.mjs
  ```
- There is no configured lint command or Node/Python package script.

## Architecture

The project is a Python/vanilla-JavaScript web app that runs locally or, with the server ported to JavaScript, on Cloudflare Workers. It reads ESPN data; all it may change there is the slots of the user's own players and, for free agents, the roster (add and drop), after a confirmation on the page (`backend/lineup_writer.py`, `backend/roster_writer.py`; online the same names in `worker/src/`, for the site owner only).

- `run.py` is the entry point; `backend/app.py` loads settings, starts the HTTP server, and opens the browser.
- `backend/settings.py` owns project paths and ESPN/league constants. `backend/config_store.py` stores private cookies in the git-ignored `espn_config.json`.
- `backend/espn_client.py` makes read-only ESPN HTTP requests. `backend/data_builder.py` assembles the JSON consumed by the page from part modules: `my_team.py` (my roster, acquisitions), `players.py` (free agents, planned players, search), `player_card.py` (the player card for `/api/player`), `transactions.py` (the league's adds, drops and trades for `/api/transactions`), `scoring_periods.py`, `week_history.py`, `opponents.py`, `matchup_score.py`, `game_results.py`. It also owns the server-lifetime caches and the build lock.
- `backend/http_server.py` exposes `/api/ping`, `/api/data`, `/api/live` (today's NHL scoreboard and box score for the NHL games section, polled once a minute while games are on, shared 30 s), `/api/lineups` (my lineup slots set on ESPN for today and later days of a matchup, one request per day; display and checks only, see `EspnLineup.js`), `/api/search` (on-demand name search across all league teams), `/api/player` (one player's card, cached 5 minutes), `/api/transactions` (transactions of all league teams made from one date to another; finished days are asked once), and `/api/plans`, and serves `frontend/`. Plan writes require localhost and the `X-BSR: 1` header.
- `backend/plan_store.py` atomically reads/writes `espn_plans.json`; this file is git-ignored and is the cross-window/cross-computer plan source.
- `frontend/index.html` defines both the DOM and the exact script/style load order. There is no module bundler or transpiler.
- `frontend/js/domain/` contains framework-free calculations. `frontend/js/services/` manages local storage, server sync, and plan merging. `frontend/js/ui/` and `frontend/js/app/` render and coordinate the page.
- `frontend/js/data/snapshot.js` is a built-in NHL schedule shown before the first sync with the server.

The page gets all ESPN data from `/api/data` and plans from `/api/plans` of its server. If the local server does not answer, the refresh button shows an error asking to start `python run.py`.

## Data and calculation conventions

- Dates used by schedule and action calculations are Eastern Time dates (`America/New_York`). Use `backend.settings.ET` or `frontend/js/utils/DateUtil.js`; do not substitute host-local dates.
- The `LeagueCalendar`, `Week`, `AcquisitionLimit`, `SlotCalculator`, `PlayerRules`, `WeekPlan`, `PlanSummary`, and `DayTotals` classes are the core weekly-plan model. `EspnLineup` holds the real ESPN lineup of a day and `PlanLineup` the same day with the plan's roster moves and the slots chosen on the page (`LineupMoves`); neither must feed the plan's numbers. `EspnUpdate` turns the difference between the two into the changes to send, and `EspnSwaps` the planned adds and drops of `PlanSteps` that are due now into requests (it also knows which matchup's limit an add made now goes into). A week's plan with what carries over from the earlier weeks is made by `WeekPlan.forWeek` only. `NhlCalendar` derives its gains from the plan's slot state (`SlotCalculator.roomFor`), so they match the free agent list. Put calculation logic in `frontend/js/domain/`, not UI classes.
- The current league setup is 9 F, 6 D, 2 UTIL, 2 G, 2 IR, and 24 active roster slots. Acquisition rules also depend on matchup game days, not calendar days.
- ESPN data is often represented by numeric IDs and compact arrays. In the frontend, verify the existing row layouts and column contracts in `LeagueData`, `StatsPacker` output, `PlanMerger`, and `DayTotals` before changing payload fields.
- `StatsPacker` preserves ESPN's skater/goalie stat-column order. Player-stat arrays are positional: update both the packer labels/constants and consumers together.
- `PlannerDataBuilder.build()` is the server payload source. Optional week-history/game-result failures are intentionally converted to empty defaults, while required roster/team failures raise `EspnError`.
- `EspnClient` and the public NHL requests must remain read-only. All writes to ESPN live in `backend/lineup_writer.py` (lineup slots only) and `backend/roster_writer.py` (free agent adds and drops) and their ports in `worker/src/` (change both): never retried, checked against a fresh roster before and after. The Worker's write routes answer 404 to everyone but the site owner on the default team (`writeSettings`). Never log credentials.

## Frontend extension patterns

- Add scripts to `frontend/index.html` in dependency order: config/utilities, snapshot/domain, services, UI, app, then `main.js`. The Node test suite in `tests/test_domain.js` also explicitly loads a subset of files with `new Function(...)`; update that load list when adding domain or service classes used by the suite.
- Global browser classes are used directly rather than ES modules. Preserve names and expose them consistently from the script file.
- UI rendering is state-first: `App` owns the current week, live state, plans, and data; domain objects calculate derived values; UI classes render into existing DOM IDs.
- The page address is `#section/<Monday>/<day>` (`SectionNav.parse`). The day is optional and works for `#plan` only: `App` opens its day panel once and the day leaves the address.
- Plans are keyed by Monday ISO date and deserialize through `PlanRepository`/`WeekPlan.fromJSON`. Local storage keys are centralized in `STORAGE_KEYS`; live file sync is coordinated by `PlanSync`.
- Plan synchronization must merge with fresh roster data rather than blindly replacing plans. Use `PlanMerger` and preserve its user-facing report set for removed, newly available, or dropped players.
- `LeagueData.apply()` and `LeagueData.isValid()` define compatibility with snapshots and server payloads. Bump or validate these contracts together when payload shape changes.
- Keep CSS changes in the existing CSS area: `css/base.css`, `layout.css`, `table.css`, `controls.css`, `panels.css`, `player-stats.css`, `day-panel.css`, `sidebar.css` (page frame, side menu, sections), `week-board.css` (the week as rinks, `WeekBoard`), `calendar.css` (NHL calendar section), `transactions.css` (transactions section), or `owner.css` (the site owner's sections).

## Tests

- Backend tests in `tests/test_backend.py` use fake ESPN clients and in-process HTTP servers, so they do not require network access or ESPN cookies.
- Frontend tests in `tests/test_domain.js` concatenate selected plain-JavaScript files and execute them without a browser or DOM. Add focused cases beside the existing `test(...)` blocks.
- Both suites should remain offline and deterministic. Preserve the Eastern-Time and scoring-period fixtures when changing date behavior.
