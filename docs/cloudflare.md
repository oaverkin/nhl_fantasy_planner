# Cloudflare version: facts and decisions

Why the online version (`nhl.averinteractive.com`) is built the way it is, and how its account is set up.
The code is in `worker/src/`, the settings are in `wrangler.jsonc` (explained in its comments).
Checked in December 2026.

## ESPN from Cloudflare

- **ESPN answers a Worker.** All 10 kinds of requests the app makes return `200 json`.
- **No ESPN keys are needed while the league is open for viewing.** This is a setting of the league's
  commissioner. Without cookies only `mTransactions2` is about 1 KB smaller (probably pending trades are hidden;
  the app uses only completed ones). If a league is closed, `ESPN_S2` and `SWID` can be set as Worker secrets.
- **Answer sizes:** a day's box score ~666 KB, matchups ~811 KB, free agents ~473 KB, schedule ~462 KB
  (measured before the port).

## Why Workers Paid ($5 a month)

- Building `/api/data` on live data took ~1.9 s and **102 ms of CPU**; the free plan allows 10 ms. Most of it is
  parsing several MB of ESPN's JSON, so code changes will not get it under the limit.
- A cold build with two weeks of history makes up to ~57 subrequests; the free plan allows 50. Over the limit the
  daily stats, dropped players and opponents came back empty. Past days are cached in the memory of the Worker
  instance, so later builds make far fewer requests.
- The log shows the number of requests per build: `{"api":"data","espn":N,"board":M}`. CPU time is in Metrics.

## Decisions

- A separate Worker, `nhl-fantasy-planner`, deployed by Workers Builds after a merge into `main`.
- The Python version stays in the same repository and keeps working; `frontend/` is shared by both.
- Sign-in is Cloudflare Access with a one-time code by e-mail. Google sign-in, or our own sign-in with requests and
  roles, can come later with almost no change to the app code.
- Plans, favorites and the chosen team are stored in D1 per e-mail, league and team. The plans of the former
  one-user version (`owner`) go to the first user who chooses the default team. The owner's e-mail is never
  written in this public repository.
- Pull request previews have no database, so plans are not saved there: `wrangler preview` does not create one and
  wants a `database_id`.

## The owner's sections: "Главная" (`#home`) and "Панель владельца" (`#owner`)

- Sections of the same page as the plan (`frontend/js/owner/`), so the menu and the player cards are the usual ones. "Главная" has the summary,
  the tasks, ESPN's log and the results; "Панель владельца" the site's errors and its users.

- Only for the site owner: `isOwner` in `worker/src/owner.js` (Access is on and the e-mail is the secret `OWNER_EMAIL`). For everyone
  else `/api/owner/*` answers 404 and `/api/me` has no `owner`: the menu does not show the two sections (`data-owner hidden`) and their
  addresses open the plan (`SectionNav.setOwner`). Their markup holds no data, it is in the page for everybody.
- The browser remembers that the owner was signed in (`bsr-owner` in localStorage), so after a reload the two menu items are there at once,
  not after the answer of `/api/me`. It is only about the menu: the data is asked for after that answer, and if it is not the owner the items go away.
- Always about the default team (`LEAGUE_ID`/`TEAM_ID`), whatever team the owner has chosen. ESPN is only read.
- **ESPN lists transactions by the day they were made**, not by the day they are for: `scoringPeriodId` of an `mTransactions2` request
  is the former, `scoringPeriodId` of a transaction the latter. So the log needs no requests for the days ahead, but all days
  since the start of the season; the finished ones are kept in D1.
- **Adds and drops made after the day's first NHL game count from the next day**, though `scoringPeriodId` is still the day they were made.
  So on the last day of a matchup they go into the next one (`on` of a log entry; checked on 2026-12-28 against the add counters of
  all 10 teams for matchups 13 and 14). The first games' times are in D1 too (kind `first`): the NHL schedule is asked for once per day with a change.
- **Trades are missing from the log:** ESPN hides them in answers to requests without cookies, and the Worker reads without them
  (the owner's keys are only for changing the lineup). With `ESPN_S2`/`SWID` set they would appear.
- D1 table `owner_cache` (`kind`, `k`, `body`): log by day, results by matchup, the scoring period offset. It holds only copies of
  ESPN's data: it can be emptied, and the next opening fills it again (about 90 small requests in December).
- A log entry keeps the players' ids (`p`) for the cards. Days saved without them, before the cards, are read again once.
- Coming back to "Главная" within 5 minutes asks only for the summary and the tasks (`HomeSection.open`): they follow the plan.
- An opening asks ESPN for today's and yesterday's transactions, the names of the players in them and the last two matchups.
- Previews have no Access and no database, so these sections cannot be opened there.

### Summary (`frontend/js/owner/OwnerSummary.js`)

- The running matchup's score, today with its rink and the plan's notes, drawn by the page's own classes (`ScoreCard`, `TodayCard`, `WeekBoard`, `WarningsBox`), so the
  numbers are the same. These three use the data loaded for the tasks: no requests of their own.
- **The injured** (`/api/owner/injured`, `worker/src/injured.js`): my players with OUT, IR or SUSP. The return date is ESPN's estimate from the
  player card. **ESPN has no date an injury was announced**: the one in its public injury list is the date of the latest news. So it is the
  first news of the player's ESPN Fantasy feed that names the injury ("Samuelsson (lower body) ...") after the start of the last
  game he played; a dash if there is none. The date is kept in `owner_cache` (kind `tasks`, key `since`) until he is no longer out, which
  the hourly check notices too. An opening costs two requests, plus the NHL schedule and one for the news of each newly injured player.

### Tasks (`frontend/js/owner/OwnerTasks.js`, `worker/src/owner_tasks.js`)

- The page works the tasks out itself with the planner's own classes (`PlanSteps`, `PlanLineup`, `EspnUpdate`), from the owner's plans saved
  in D1 and fresh ESPN data: `/api/owner/plan` and `/api/owner/lineups`. So a move made on ESPN is no longer a task. Nothing is
  written back to the plans.
- A player on the bench with a game is in "Исправить" if there is room for him by the plan and in "Мест нет" if there is not. The
  latter is a choice, not a mistake, so the number in the menu leaves it out.
- The Worker keeps only the times, in `owner_cache` (kind `tasks`): `planned` is stamped when the owner saves the plans, `found` when the
  panel first sees a task, `status` holds the last injury status of each player, the one before it and when the change was noticed.
- Once an hour (Cron Trigger `17 * * * *` in `wrangler.jsonc`, `hourly` in `index.js`) the Worker reads the roster, one ESPN request, and
  notes the changed statuses, so their time is right to an hour. A failure goes to "Ошибки сайта"; a run that worked leaves
  `{"cron":"statuses",...}` in the log. Previews do not run it.
- Links open the plan at the matchup and the day: `#plan/<Monday>/<day>`. The day is used once and leaves the address.
- An opening costs the same ESPN requests as opening the planner on each of the three matchups; answers up to 5 minutes old are
  reused, except after "Обновить".

### Errors and users (`worker/src/site_log.js`)

- **Errors.** `handleApi` saves every 5xx answer in the D1 table `site_errors` with the same text that goes to the log (`logText`: no
  e-mails, no keys). The same address, status and text, numbers aside, are one row with a counter. "Исправлено" sets `fixed`; an error that
  comes again clears it. Only the main site gets here: previews have no sign-in. What stops the Worker itself (CPU limit, a
  request cut off) and errors in the browser are not recorded, so the logs are still checked before a new feature.
- The link opens Workers Observability; the address of a single record is not documented. Searching there for the request number shown in
  the panel (`cf-ray`) finds the record while Cloudflare keeps it (7 days).
- **Visits.** The D1 table `visits` holds the first and the last request of each signed-in user, written at most once in 5 minutes.
- Both are saved after the answer is sent (`ctx.waitUntil`), and a failure there never changes the answer.
- **Who may sign in** comes from the Access application's policies and needs two more secrets of the Worker: `CF_ACCOUNT_ID` and
  `CF_ACCESS_TOKEN`. Without them the block shows only those who have already signed in. To make the token: dash.cloudflare.com →
  My Profile → API Tokens → Create Token → Create Custom Token, one permission: Account, "Access: Apps and Policies", **Read**;
  Account Resources: this account only. The account ID is on the overview page of Workers & Pages.

## The Telegram bot (`worker/src/bot.js`, `bot_text.js`, `telegram.js`)

- Writes to the owner's group about the default team: goals and assists of the players in slots, goalies' wins and shutouts, changed leaders of
  the categories, corrected stats and the summary of the day. It only sends: nothing is received from Telegram yet.
- **Secrets of the Worker**: `TELEGRAM_TOKEN` (from @BotFather) and `TELEGRAM_CHAT_ID` (a group's is negative). Without either one the bot is off.
  If the group becomes a supergroup, its id changes: the new one is in the error text in "Ошибки сайта". Previews do not run the bot.
- Cron Trigger `* * * * *` -> `minutely` in `index.js`. The NHL schedule is read once a day; ESPN is asked further only from the start of a game until
  15 minutes after its end: the scoreboard, the day's box score and the matchup (the live score is only in `mMatchupScore`). A game day lasts until 5:00 ET.
- The state is in `owner_cache` (kind `bot`): `day` what was seen, `out` messages waiting to be sent, `settings` what to send (`BOT_DEFAULTS`).
  It is saved before sending, so a failure does not repeat old news; an unsent message is tried for 30 minutes.
- **Kept quiet on purpose:** a lower stat is told after three looks in a row (ESPN's caches sometimes give an older answer), leaders at most
  once in 10 minutes, wins and shutouts only after the game. Started in the middle of an evening, it does not tell what has already happened.
- From midnight to 8:00 in Kyiv (`Bot.QUIET`) messages come without a sound, and the summary waits for 8:00.
- Failures are `/cron/bot` in "Ошибки сайта"; a look leaves `{"cron":"bot","sent":N}` in the log.

## Checking the logs

Done before work on a new feature starts (read only). Workers Logs keep 7 days. In the dashboard: the Worker -> Observability.
By the API: `POST /accounts/{account_id}/workers/observability/telemetry/query` with

```json
{ "queryId": "errors-check", "view": "events", "limit": 100, "dry": true,
  "timeframe": { "from": 0, "to": 0 },
  "parameters": { "datasets": ["cloudflare-workers"], "filterCombination": "and", "filters": [
    { "key": "$metadata.service", "operation": "eq", "type": "string", "value": "nhl-fantasy-planner" },
    { "key": "$workers.event.response.status", "operation": "gte", "type": "number", "value": 500 } ] } }
```

`from` and `to` are milliseconds. For warnings, replace the last filter with `$metadata.level` equal to `warn` (or `error`).
The reason of a 5xx answer is in the `error` event of the same request: `{"api":"/api/data","status":500,"error":"..."}`
(`logText` takes e-mails and ESPN keys out of it).
Group the events by status, address and message; request headers hold the user's e-mail, so do not print whole events.

Expected, not a problem:
- `/api/plans` 500 on `*.workers.dev`: previews have no database;
- outcome `canceled`: the page was closed or reloaded before the answer.

## Changing the lineup and the roster on ESPN

- **Only the site owner can do it online**, on the default team (`LEAGUE_ID`/`TEAM_ID`): the ESPN keys give access to a whole
  ESPN account, so the members' keys are not stored. `writeSettings` in `worker/src/lineup_writer.js` checks each request;
  for everyone else `/api/espn/lineup` and `/api/espn/swaps` answer 404 and the page and the guide do not mention it.
- **Secrets of the Worker** (Settings → Variables and Secrets, type Secret): `OWNER_EMAIL` (the e-mail he signs in with),
  `OWNER_ESPN_S2`, `OWNER_SWID`. If one is missing, writing is off for him too. The public repository must not name the e-mail.
- Do not put the owner's keys into `ESPN_S2`/`SWID`: those are used to read for everyone.
- When ESPN answers 401 or 403, the keys have expired: copy fresh ones from espn.com and replace the secrets.
- Previews never write: they have no `ACCESS_*` vars, and without sign-in writing is off.
- Per changed day: five ESPN requests, two or three more if ESPN has copied the change to the day after and it is put back;
  plus the schedule. ESPN accepts writes from Cloudflare (checked on 2026-12-25).
- Per swap (`roster_writer.js`): four ESPN requests, up to four more while the roster does not show the change yet, one more
  for the team names if the player is taken; two for the first roster. Opening the window: four or five. Hence at most 7 swaps in one request.

## Two leagues

- The members play in two leagues of 10 teams: `1069086703` (Radio Tkachiki 66) and `1615029211`
  (Radio Tkachiki 99). Both are listed in `LEAGUES`.
- **Their settings are the same** (`mSettings` compared on 2026-12-21): lineup slots, acquisition limit
  (5/7 per game day), 20 scoring categories, 27 matchups. So `constants.js` and `matchups.js` are shared, and slots
  and the calendar are not read from `mSettings`. Come back to this if a league with other settings appears.
- `mSettings` has no matchup dates: `scheduleSettings.matchupPeriods` maps a matchup to period numbers
  (`{"1": [1], ...}`), so a calendar would have to be derived in another way.

## The Cloudflare account

- The Worker `averinteractive-site` on `averinteractive.com` is the main site, another project: do not touch it.
- **Zero Trust Free**, team domain `nhl-fantasy.cloudflareaccess.com`. If the team domain changes, change
  `ACCESS_TEAM_DOMAIN` in `wrangler.jsonc` too, otherwise the Worker answers 401 to everything.
- **The Access application** on `nhl.averinteractive.com`: 1-month session, an Allow rule with a list of e-mails,
  One-time PIN only, instant authentication on. Its AUD tag is `ACCESS_AUD` in `wrangler.jsonc` (not a secret).
- **To add a member:** Zero Trust → Access controls → Policies → the Allow rule → Include → Emails → add the e-mail.
- The production `workers.dev` address is turned off by `"workers_dev": false` in `wrangler.jsonc` so that
  Access cannot be bypassed. Turning it off only in the dashboard does not last: the next deploy turns it on again.
  Preview addresses are open: they have no plans, and the league data is public on ESPN. "Enable Access"
  in Domains → Worker URL closes them.
