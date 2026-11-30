# Architecture

One folder, no build. Three moving parts, plus a hosted copy on Vercel that
runs the same files with Python functions in place of `server.py`: `api/live.py`
and `api/game.py` for the college board, `api/nfl/live.py` and `api/nfl/game.py`
for the pro football board (`vercel.json` lists all four):

1. A **snapshot** (`games.json` / `games.js`) built once per week by
   `scripts/refresh_week.py`.
2. A **live proxy** (`server.py`, `GET /api/live`) that polls ESPN while games
   are on.
3. A **client** (`index.html` + `app.js`) that renders the snapshot and merges
   live data onto it in place.

## Snapshot vs live

The snapshot is the source of truth for everything that does not change during
a game: venue, city, geo, kickoff-hour weather, flags and impact notes, TV,
gamecast link, tickets, conference grouping, and the opening view of the line.
It is committed to git so the board still renders with no network.

Live data is layered on top by `applyLive()` in `app.js`. Per game it
overwrites: `gameState`, `status`, `statusDetail`, `statusShort`, `period`,
`clock`, `completed`, `situation`, both scores, records (only if the live
record is better than what we have), and `odds`. When odds change, implied
scores, `spread_abs`, and `blowout` are recomputed client-side.

Live never touches weather. If a live weather refresh is ever added it must
call Open-Meteo at the venue lat/lon for the kickoff hour and stamp
`fetched_at`. No fake live weather.

### Cover / total math (`liveMath()`)

```
combined = away + home
margin   = home - away
coverBy  = margin + homeSpread     HOME COVER if > 0, PUSH if 0, AWAY COVER if < 0
overNeed = total - combined        OVER if combined > total
```

`homeSpread` is `odds.spread` as ESPN reports it: negative when the home team is
favored (`EMU -2.5` -> `-2.5`), positive when the home team is the dog
(`OKST +19.5` -> `19.5`). Implied score follows from the same convention:

```
implied.home = (total - homeSpread) / 2
implied.away = (total + homeSpread) / 2
```

Both numbers are the DraftKings line ESPN publishes, re-read on every live
poll. Label it as the ESPN/DK snapshot; it is not a live steam feed.

## ESPN endpoints

All ESPN access goes through `server.py`. The browser never calls ESPN.

Scoreboard, one call per date, tried in order until one returns events:

```
https://site.web.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?dates=YYYYMMDD&limit=300&groups=80
https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?dates=YYYYMMDD&limit=300&groups=80
https://cdn.espn.com/core/college-football/scoreboard?xhr=1&render=true&device=desktop&country=us&lang=en&region=us&site=espn&dates=YYYYMMDD&limit=300&groups=80
https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?dates=YYYYMMDD&limit=300
```

Notes on that feed:

- `groups=80` is FBS. FCS opponents still appear as competitors in FBS games.
  It also returns the FCS Championship bracket (notes headline "FCS Championship -
  First Round" and so on, 8 events on each of the first two Saturdays of December,
  TBD teams and no venue until seeded). `drop_fcs_playoff()` removes those right
  after the dates are gathered, before `week_label()` and the counts, so the labels,
  the meta description and the promo text see only FBS games. It matches that
  headline only (case-insensitive): regular-season FBS-vs-FCS games stay, and so does
  the Celebration Bowl (a pending decision). The drop is recorded as
  `counts.fcs_playoff_dropped`.
- `dates=` is an Eastern-time calendar date. A 7:30 PM CT Saturday kick is a
  Saturday ESPN date; a 10:30 PM PT kick is still that same ESPN date.
- `site.api.espn.com` returns 403 to some clients. The browser-like headers in
  `server.py` get `site.web.api` and `cdn.espn.com` through. If every host
  fails for a date the proxy reports it in `warnings` and keeps going.
- The `cdn.espn.com` route nests events under `content.sbData.events`;
  `events_from()` handles both shapes.
- Records live in `competitors[].records[]`; the overall one has
  `type: "total"` (name `overall`). Early in the season ESPN sometimes serves
  `0-0` there even after games are played, which is why the client refuses to
  overwrite a real record with `0-0`.
- Conference names are not in the scoreboard payload, only `team.conferenceId`.
  `scripts/refresh_week.py` resolves ids through
  `.../college-football/scoreboard/conferences` (FBS groups under parent `80`).
  Anything not in that list is treated as FCS.
- Odds: `competitions[].odds[0]` with `provider`, `details`, `spread`,
  `overUnder`, and nested `pointSpread` / `total` / `moneyline` blocks that
  each carry `close` and `open`. `parse_odds()` in `server.py` flattens that;
  the refresh script reuses the same function so snapshot and live odds have
  the same shape.

### `/api/live` response

```
{ ok, count, fetched_at, warnings[], dates[], games[] }
games[]: { id, state, status, statusDetail, statusShort, period, clock,
           completed, home{id,abbr,score,record,winner}, away{...},
           odds{...}, situation{text,lastPlay,possession,isRedZone} | null }
```

### `/api/game?id=` response (game sheet)

```
{ ok, id, state, linescores{away[],home[]},
  scoring[]: {period, clock, team, type, text, away, home},
  box[]: [label, away, home],
  leaders{away[],home[]}: {cat, name, line},
  drives[]: {team, period, start, result, desc, score}, current: drive | null,
  winprob{points[] (home %, ≤80), quarters[[q, index]]},
  playerBox{ready, away[], home[]}: category {key, title, labels[≤14], long[], rows[≤40]: {id, name, no, pos, stats[]}, totals[]} }
```

`playerBox` is built by `player_box()` from `boxscore.players`: ESPN's display strings only (cleaned and
length-capped, never recomputed), known categories first (passing, rushing, receiving, fumbles, defensive,
interceptions, kickReturns, puntReturns, kicking, punting), then any others in ESPN order; categories with no
athletes are dropped and bad input gives `ready: false`, never an error. The Pro Football board's game payload
carries the same key. `check.py` covers shape, caps, malformed input and the no-wagering-terms scan
(`scripts/fixtures/summary_players.json` is a trimmed ESPN box).

`game_payload()` reads ESPN's per-game summary and deliberately drops `odds`,
`pickcenter`, `againstTheSpread` and `predictor`; `check.py` runs it over
`scripts/fixtures/summary_final.json` and fails on any wagering term. The client
renders it in the game view and escapes every ESPN string with `esc()`.

### Game view (app.js)

A full-page view (`#gview`, `body.gmode` hides the board, which stays in the DOM so its scroll, filters and
search survive). State is `tabs[]` (open game ids, at most 8, the least recently used tab that is not on
screen is dropped for a 9th), `panes[]` (which tab each pane shows), the focused pane and the pane count
(1 to 4, capped by width: 2 from 900 px, 3 and 4 from 1300 px, 4 is a 2x2 grid until 2000 px; narrow windows
and the iPhone app always show one pane with the tab strip). Opening a game focuses its pane if it is on
screen, else fills the first empty pane, else replaces the focused one. Each pane is a full sheet (score
head, Scoring / Box / Players / Leaders / Drives, own scroll).

- URL: `#game/<id>` (one game, kept for the app's deep links and old links; other tabs stay open) and
  `#games/<id,id,..>?f=<focused>&n=<panes>&p=<pane ids>&s=<section>&t=home`. The page writes these with
  `pushState` on entering from the board and `replaceState` after, so Back or Esc returns to the board. A
  board fragment (`#live`, `#all`, ...) from the app shell leaves the game view.
- Storage: `cfb_gameday_gtabs_v1` holds tab ids, pane ids, focus and pane count; ids not in the current
  snapshot are dropped on load.
- Polling: only panes on screen call `/api/game`, every 30 s (with the board's `/api/live` tick) for live
  games; a hidden tab keeps its last data and refreshes when it comes back. `/api/live` is unchanged.
- Players section: one table per category, player column sticky while stats scroll sideways, headers from
  `long` (column key under each table), tabular digits, a Team totals row.
- Keys: Esc, Ctrl+Tab, Alt+[ / Alt+], Alt+W, Alt+1 to Alt+4, arrows/Home/End in the tab strip; none use Cmd.
  Tab strip is `tablist`/`tab`, each pane a `tabpanel`.

### Hosted variant (Vercel)

`api/live.py` (and `api/game.py`, same pattern with `game_payload()`) is a stateless Python function that imports `pull_date`,
`live_payload`, and `parse_dates` from `server.py`. It sets
`Cache-Control: public, max-age=0, s-maxage=20, stale-while-revalidate=40`, so
Vercel's CDN answers every viewer from one ESPN pull per 20 s per URL. There is
no in-process cache and no line book on the function.

The client sends `?dates=` built by `liveDatesFor()`: the snapshot's ESPN
dates minus any date whose games are all final. That replaces the local
server's frozen-date logic and keeps the CDN key stable.

Closing lines on the hosted site live in the browser: `chooseOdds()` in
`app.js` keeps the last non-null odds per game in `localStorage`
(`cfb_gameday_lines_v1`) and uses them when ESPN nulls the odds on a final.
`scripts/refresh_week.py` applies the same rule at build time, carrying the
prior snapshot's line forward when ESPN has none, so a mid-slate rebuild never
strips lines.

`#live`, `#starred`, `#all` in the URL set the filters, and `#lines`, `#tv`,
`#blowouts` the view (`hashFilters()`); the iOS app's tabs and Home Screen quick
actions use that (By TV opens the Board tab on `#tv`).

### Closing line capture

ESPN removes `odds` from an event once it is final. `server.py` keeps a
`LineBook`: the last non-null odds seen per game id, seeded from the snapshot
and persisted to `lines.json` (gitignored) whenever it changes. Once a game is
`post` the stored line is frozen and served in its place, so cover math on a
final uses the closing line even after a page reload or server restart. A
server that only started after a game ended serves the snapshot line for it.

### Polling and caching

- The client polls `/api/live` every 30 s (and on the Refresh button).
- `server.py` keeps a per-date cache. A date is re-fetched from ESPN only when
  its cache is older than 20 s. Concurrent requests share one fetch.
- Dates whose games are all `post` are frozen: served from cache, never
  re-fetched for the life of the process.
- Dates with no game in progress and no kickoff within 90 minutes use a 5 min
  TTL instead of 20 s.
- Which dates to poll comes from the snapshot: `games.json` carries a `dates`
  list written by the refresh script. If that is missing the server derives
  Eastern dates from each game's `date`. `fallback_dates()` is the final
  fallback: it computes Tue..Mon of the slate in progress rather than a
  frozen list, which had silently stayed on Week 1's dates. It deliberately
  duplicates `refresh_week.default_dates` instead of importing it — `vercel.json`
  excludes `scripts/**` from the function bundles, so that import would 502
  on every cold start.
- The `LineBook` is built lazily via `line_book()`. It used to be constructed at
  module import, which meant every Vercel cold start read a `lines.json` the
  bundle excludes and reparsed `games.json` to seed a book the function never
  uses or flushes.

## Open-Meteo snapshot process

Done once per week by `scripts/refresh_week.py`, never live.

1. **Geocode** the venue city:
   `https://geocoding-api.open-meteo.com/v1/search?name=<city>&count=10&language=en&format=json`.
   Results are filtered to `country_code == "US"` and, when ESPN gives a state,
   to the matching `admin1`. First match wins. An overseas venue arrives with a
   `country` and no state (Aviva Stadium: Dublin, Ireland) and is matched against
   that country instead; matching it against US results put the Week 0 Dublin game
   on Dublin, Ohio's weather. A city with no match at all is counted as
   `geocode_unmatched` and warned, since it leaves the game with no forecast too.
   US territories arrive like an overseas venue (`country` "Puerto Rico", no state) but
   Open-Meteo returns `country` null and only `country_code` ("PR"), so the match also
   accepts that code through the `TERRITORIES` map (Puerto Rico PR, Guam GU, U.S. Virgin
   Islands VI, American Samoa AS). `geocode_unmatched` is deliberately not part of
   `ci_heal.failures()`: a rebuild repeats an unmatched city, so counting it would
   rebuild on every run and make `--verify` fail forever. It stays a `check.py`
   warning. The result supplies `lat`,
   `lon`, `elev` (meters), `geo_name`, `admin1`, and the venue's IANA timezone.
   `elev_ft = round(elev * 3.28084)`. Cities are deduplicated per run, and any
   venue already present in the existing `games.json` reuses its stored `geo`
   instead of hitting the geocoder again. A failed lookup is retried once from
   the same whole-run retry budget as the forecasts, since no geo means no forecast.
2. **Forecast** at the kickoff hour:
   `https://api.open-meteo.com/v1/forecast?latitude=..&longitude=..&hourly=temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m,cloud_cover&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=auto&start_date=..&end_date=..`.
   The kickoff UTC instant is shifted by the response's `utc_offset_seconds` to
   get `kick_local`, and the hourly row whose time equals that hour (minutes
   dropped) becomes `wx`. Open-Meteo forecasts 16 days out; beyond that `wx`
   is null and the ESPN text forecast (`espn_weather`) is used for the label.
   A kickoff ESPN has not announced (`timeValid: false`) is parked at midnight
   Eastern; it gets no forecast (there is no kickoff hour), `wx_label` "Kickoff TBA",
   `kick_ct` like "Sat TBA", `time_tbd: true`, and an impact note saying the
   forecast follows, never "Clean outdoor conditions". Any other outdoor game with no
   forecast (no venue yet, an unmatched geocode, a forecast failure) reads
   "Forecast unavailable"; the level stays CLEAR with `under_score` 0, so the filters
   behave as before, but the card no longer claims clean weather.
   The call has a 10 s timeout and **one retry**, drawn from a whole-run budget
   of 20 so a bad Open-Meteo day cannot blow the Action's 20-minute cap. The
   retry exists because a dropped forecast is not a visible gap: `impact()` then
   runs on `wx=None` and reports "Forecast unavailable" (it said "Clean outdoor
   conditions" until 2026-11), so a 98° game silently loses its heat flag. A 2026-09-17 CI run lost 8 of 75 forecasts to
   TLS handshake timeouts exactly this way.
3. **Derive** the display fields:
   - `wx_label` / `wx_emoji` from the WMO `weather_code` (0 Clear, 1 Mostly
     clear, 2 Partly cloudy, 3 Overcast, 45/48 Fog, 51-57 Drizzle, 61-67 Rain,
     71-77 Snow, 80-82 Showers, 95-99 Thunderstorm). Indoor venues get
     `Indoor climate` / stadium emoji regardless of code.
   - `wind_dir` is the 16-point compass label of `winddir`.
   - `flags[]`, `impact_score` and `under_score`. Two scores, because one number
     was doing two jobs: `impact_score` is how much weather is in the game, and
     `under_score` is only the part that historically suppresses scoring. Heat
     counts toward the first and not the second, so a calm 102° game can never
     render as `UNDER` — which would contradict the board's own heat note that
     early-season pace stays fast.

     | Condition | Flag | `impact_score` | `under_score` |
     | --- | --- | --- | --- |
     | venue `indoor` | `INDOOR` (only flag; level `NONE`) | 0 | 0 |
     | temp >= 95 | `EXTREME HEAT` | 2 | 0 |
     | 90 <= temp < 95 | `HOT` | 1 | 0 |
     | temp <= 32 | `FREEZING` | 2 | 2 |
     | 32 < temp <= 40 | `COLD` | 1 | 1 |
     | wind >= 20 | `HIGH WIND` | 2 | 2 |
     | 15 <= wind < 20 | `WIND` | 1 | 1 |
     | pop >= 60 | `RAIN RISK` | 2 | 2 |
     | 40 <= pop < 60 | `SHOWERS` | 1 | 1 |
     | elev_ft >= 4000 | `ALTITUDE` | 0 | 0 |

   - `impact_level`: `NONE` indoor, else `UNDER` when `under_score >= 2`,
     `WATCH` when either score is non-zero, else `CLEAR`. A heat-only game is
     therefore `WATCH`: never `CLEAR`, never `UNDER`. The weather desk in
     `app.js` filters its directional list on `under_score > 0`, so hot games
     appear only in its dedicated heat section.
   - `impact_notes[]`: three heat bands, all nested under the `temp >= 90` flag
     branch so a note can never fire without its flag (the notes key off rounded
     temp while the flags key off raw temp, so 89.6° was otherwise one rounding
     away from a note with no flag) — `"101° heat — early-season pace can stay
     fast; monitor late-game fade"` at 98+, `"96° and sunny — hydration /
     rotation game"` at 93-97, `"90° at kick — heat, hydration and rotation, not
     a total read"` at 90-92. Then wind (`"Wind 18 mph — check total"`), rain
     (`"75% rain — lean under if it arrives"`), cold, and elevation
     (`"Elevation 6,030 ft — kicking / conditioning note"`). If nothing scored
     and there are no notes, `"Clean outdoor conditions"` is added first, or
     `"Forecast unavailable"` when `wx` is None.
     Indoor: `"Indoor — weather off the board"`.
   - `kick_ct` is the kickoff in America/Chicago, e.g. `Sat 2:30 PM CT`.
   - `group`: `P4/P5` if either team is ACC / Big 12 / Big Ten / SEC / Pac-12,
     else `FCS mix` if either team is FCS, else `G5`.
   - `conf_game` / `conf_label`: ESPN states this directly as
     `competitions[0].conferenceCompetition`, already in the scoreboard payload,
     so it costs no extra call. It also gets the hard cases right — Notre Dame is
     Independent (id 18) but plays ACC opponents, and ESPN correctly says it is
     not a conference game. The derived rule (same real `conferenceId`, excluding
     18-vs-18 and any FCS side) is only a fallback for the cdn payload shape,
     which can omit the key. `conf_label` is the conference name, else null.
   - `implied`, `spread_abs`, `blowout` (spread_abs >= 28) from the odds.

4. **Enrich** each game from ESPN's per-game summary, as a separate pass after
   the build loop — never inside `build_game()`, where an exception drops the
   game entirely and a detail lookup must never cost a fixture.
   `https://site.web.api.espn.com/apis/site/v2/sports/football/college-football/summary?event=<id>`
   (the `site.api.espn.com` host 403s on this path; `site.web.api` does not).
   8 s timeout, and a circuit breaker abandons the pass after 5 consecutive
   failures — 75 hanging calls at the default 20 s would exceed the Action's
   20-minute cap. Writes one `enrich` block per game:

   | Key | Source | Note |
   | --- | --- | --- |
   | `at` | — | UTC stamp of the lookup |
   | `surface` | `gameInfo.venue.grass` | `"grass"` / `"turf"` |
   | `capacity` | `gameInfo.venue.capacity` | null in practice so far |
   | `attendance` | `gameInfo.attendance` | post-game only |
   | `predictor` | `predictor.{home,away}Team.gameProjection` | **stored, never rendered** |
   | `ats` | `againstTheSpread[].records` | empty until mid-season |
   | `conf_record` | `standings` entry stat `vsconf` | |

   A fresh null never overwrites a stored value, because ESPN drops `attendance`
   and ATS records intermittently. `--no-enrich` skips the pass; it defaults on.
   `predictor` is a win probability: rendering it beside the gold implied score
   would drift toward a wagering read, so it stays stored only. `lastFiveGames`
   is deliberately not extracted — its entries are contaminated with prior-season
   games, so a "form" string built from it in September is silently wrong.

5. **Write the generated HTML.** `write_seo()` replaces the content between
   `<!-- games:start -->` and `<!-- games:end -->` in `index.html` with a
   schema.org `@graph` of one `SportsEvent` per unplayed game, and rewrites the
   kicker div with `week_label` (or a neutral string, since `week_label()` can
   return None). `startDate` is venue-local with a real offset derived from
   `wx.utc_offset_seconds`, never the raw UTC; a TBA kickoff gets a date-only
   `startDate`. A placeholder (a team with a negative id or named TBD, or no venue
   name) is skipped by `is_placeholder()`, since its Place name would be null. Each
   event carries `image` (the og.png) and no `endDate`: a game has no fixed end. A rivalry game carries its name as `alternateName` ("Iron Bowl" is
   how it is searched). TV uses
   `publication` → `BroadcastEvent` → `publishedOn`. `sitemap.xml` gets
   `<lastmod>` from `generated_at`. Runs only when `--out` is the repo root;
   `--seo-only` rebuilds just this from the committed `games.json`, no network.
   **No odds, spread, total, implied, offers or potentialAction, ever** — this
   must never read as a sportsbook, and `check.py`'s `test_jsonld` enforces it
   with a forbidden-substring scan.

## Week labels and rivalries

`week_label()` reads each event's own `season.type` and `week.number`, never
`leagues[0].season`: once a season has moved on, the league field says
Postseason even for a Week 15 date, which mislabelled Championship Week in the
2026-10-20 postseason dry run (the 2025 postseason run through the real build).
The label covers the whole Tue..Mon window, not its first day.

| Window | Label |
|---|---|
| Regular week | `Week N · 2026` |
| Has a game Thanksgiving through Saturday | `Rivalry Week · 2026` |
| At least half the games are conference title games | `Championship Week · 2026` |
| Bowls only | `Bowl season · 2026-27` |
| Bowls plus playoff games | `Bowls & Playoff · 2026-27` |
| Playoff games only | `CFP First Round` / `CFP Quarterfinals` / `CFP Semifinals` / `College Football Playoff` |
| The final | `National Championship · 2026-27` |

Postseason labels use the season span, since January games belong to the prior
season. Each non-week label has its own `<title>` phrase (`SPECIAL_TITLES`).
`promo_text.py` leads with the label, drops "on Saturday" when Saturday is not
most of the slate, says "vs" for neutral sites, and uses the matchup itself for
a one-game week. The CFP final is treated as neutral even when ESPN says
otherwise (it flagged Miami at its own Hard Rock Stadium as a home game).

`data/rivalries.json` holds named FBS rivalries keyed by the unordered pair of
ESPN team ids: `label` (the rivalry's proper name, else its trophy) and
`trophy` (only when it adds something). `build_game()` sets `rivalry`/`trophy`
on regular-season meetings only; bowls, playoff and conference title games are
their own identity. The client shows a banner on the card, a rivalry desk in
Cards view (six, then an "All N trophy games" button), a Rivalry filter chip,
search by trophy name, `#rivalry` as a shareable link, and the name in Copy
post and the CSV. Labels are public text: check new ones against Wikipedia and
the schools, and skip sponsor names and fan nicknames.

## Rebuilding `games.json` for a new week

```
python3 scripts/refresh_week.py                      # Tue..Mon of the slate in progress
python3 scripts/refresh_week.py --start 20260911 --end 20260914
```

- `--start` / `--end` are inclusive ESPN (Eastern) dates, `YYYYMMDD`. With no
  arguments: the Tuesday on or before today, through the following Monday
  (midweek MAC/CUSA games are part of the slate; Monday stays with the ending week while it still has a game to play, and otherwise rolls to the coming Tuesday through Monday). `--start` alone means that one day.
- `--out DIR` writes elsewhere (default: repo root). Useful to diff before
  overwriting.
- `--no-enrich` skips the per-game ESPN summary pass; `--seo-only` rebuilds only
  the generated block in `index.html` and `sitemap.xml` from the committed
  `games.json`, with no network at all.
- Output: `games.json` and `games.js` with the payload
  `{ generated_at, source, week_label, dates[], warnings[], counts{}, count,
  games[] }`, and a printed game count. It also rewrites `index.html` and
  `sitemap.xml` when writing to the repo root, so all four files belong in the
  same commit — the refresh Action adds and diffs all four.
- `warnings[]` used to hold only whole-date scoreboard failures, so an empty list
  was not evidence of a clean build: a geocode failure produced no forecast, and
  `impact()` then reported a clean forecast for a game it knew nothing
  about (now "Forecast unavailable"). It now records geocode, forecast, per-game skip and enrichment failures
  too (capped at 50), and `counts{}` carries `geocode_failed`, `forecast_failed`,
  `forecast_missing`, `geocode_unmatched`, `games_skipped`, `lines_carried`, `dates_failed`,
  `fallback_url_used`, `no_groups_fallback`, `enriched`, `enrich_failed`, plus
  `games` and `events`.
- The fourth scoreboard URL above has no `groups=80`, so a date served by it
  would carry the whole D1 slate. `pull()` reports which URL answered, and a
  groups-less result is refiltered to FBS rather than rejected — rejecting would
  lose a whole slate day on a bad ESPN afternoon.
- Stdlib only (`urllib`, `json`, `zoneinfo`). No third-party packages.
- Rate limits: Open-Meteo is free without a key at about 10k calls/day; a
  full week is roughly 80 forecast calls plus one geocode per distinct city,
  with a short sleep between calls. ESPN is one call per date.
- After running: restart `server.py` (it reads `dates` from `games.json` at
  startup), hard-refresh the page, commit the new snapshot.

The refresh script imports `fetch_json`, `endpoints`, `events_from`, and
`parse_odds` from `server.py` so there is one copy of the ESPN logic.

## Client notes

- Day pills, default day, and time-window buckets are computed from the game
  dates in America/Chicago, so the client has no per-week constants. A TBA game
  (`time_tbd`) belongs to its Eastern calendar date, sits in no time window, sorts
  last on its day and is never the "next kickoff". Day pill labels come from the
  date itself, not from a game on it.
- Every ESPN string reaches `innerHTML` through `esc()`, and the ESPN link becomes
  an `href` only when it is https. The
  header kicker reads `week_label` from the payload.
- The header kicker also exists as static text in `index.html`, rewritten by the
  refresh script, so a crawler and the pre-hydration paint see the real week.
- Stars persist in `localStorage` under `cfb_gameday_stars_v1`. The closing-line
  book under `cfb_gameday_lines_v1` is pruned on load to ids in the current
  snapshot — its only reader is `chooseOdds(lineBook[g.id], …)`, so anything else
  is dead weight that would accumulate across a season. Stars are deliberately
  never pruned: those are user intent.
- The gold implied score is only rendered on pre-game cards, labelled `proj`.
  Once a game is live or final it is suppressed entirely, not dimmed, on all five
  surfaces that read it — card, lines sheet, blowout board, Copy-post text and
  CSV — via `started()`. The card keeps an empty placeholder div because `.trow`
  is a four-column grid. The CSV keeps all 16 headers and emits empty cells, never
  an em dash, which would break numeric parsing downstream.
- Filters include `Conf game`, an independent toggle rather than a value in the
  conference selector, so "SEC conference games" and "P4 non-conference" stay
  expressible. `isConfGame()` falls back to deriving from `conferenceId` when the
  snapshot predates `conf_game`.
- The `check.py` run-health gate (`test_run_health`, which fails the Action's commit
  step) fails a snapshot when more than 25% of outdoor games have no forecast, with at
  least 20 games and a start within 14 days. Games that legitimately have none are
  excluded from both the count and the denominator: `time_tbd`, a TBD team, no venue.
  Real failures (`forecast_failed`, `geocode_failed`) still count. Offline fixtures
  cover a 40%-TBA slate (passes) and a 40%-failed slate (fails).
- `python3 scripts/check.py` runs the offline smoke test; run it after touching
  `impact()`, `kick_ct()`, or `liveMath()`. It checks the impact table, the time
  helpers, `fallback_dates()`, five `app.js` functions extracted as source text
  and run under node, the shape of **every** game in the snapshot (it used to
  sample the first five, which is how a half-broken build could pass), the
  structured-data block, and run health. The health gate is deliberately lenient
  because it runs before the Action's commit and that commit also carries the odds
  refresh: it fails only above 25% missing forecasts, warns above 10%, and only
  inside Open-Meteo's ~16-day horizon. An enrichment failure never fails it.

## iOS widget and universal links (from 1.1)

The Today's Games widget (`ios/CFBGameDayWidget/`) is a second client of the
same two endpoints, running on users' devices rather than on the site:

- It reads `games.json` for each game's `id`, `date`, `time_tbd`, `neutral`,
  `indoor`, `networks`/`broadcasts`, `gameState`, `statusShort`, `rivalry`,
  `temp`, `wx_emoji`, and `home`/`away` `id`, `abbr`, `rank`, `color`, `alt`.
  `/api/live?dates=` supplies `state`, `statusShort`, `completed` and the
  teams' `score`/`winner`. It never reads odds, spreads, totals, implied
  scores or `/api/game`.
- Decoding is lenient (`SlateModel.swift`): a renamed or missing field drops
  out quietly instead of failing the widget, so check that file before
  changing the snapshot's shape. `CFBGameDayTests` decodes the frozen
  `Fixtures/week8.json` and will catch a rename only once the fixture is
  refreshed from a new snapshot.
- Day choice: the day with a live game, else today, else the next day with a
  matching game, else the last. Show filters (All games, Top 25, Rivalry games)
  apply before the day is picked, so Rivalry on a Wednesday shows Saturday's
  trophy games. Kickoffs are Central; a game past kickoff with no live data
  shows its kickoff time, never a 0-0.
- `/api/live` is asked only for the shown day plus any kickoff in the last
  6 hours (Friday's late games at 1 AM Saturday), and only once a game is
  within 15 minutes of kickoff. The widget asks WidgetKit to reload every
  10 minutes while games are on, else 2 minutes after the next kickoff
  (capped at 3 hours) and just after Central midnight; iOS budgets reloads,
  so these are requests. The last good fetch is cached in the extension's
  Caches directory and shown with an "Offline" footer when the network fails.
- Tapping a live or final game opens `cfbgameday://game/<id>` (the game sheet);
  anywhere else opens the board on the widget's filter.

Universal links: `.well-known/apple-app-site-association` (served as
`application/json` by `vercel.json`) names the app
`3V73W9NUZ6.com.hoynelabs.cfbgameday` and claims only `/` and `/index.html`,
fragments included. A shared `https://cfbgameday.app/#rivalry` or
`#game/<id>` opens in the app when it is installed; `/privacy` and
`/support` stay in Safari. Apple's CDN caches the file
(`https://app-site-association.cdn-apple.com/a/v1/cfbgameday.app`), so a
change reaches devices on Apple's schedule, not at deploy. `check.py` checks
the claims. In the app, `Route(url:)` in `QuickActions.swift` maps
`cfbgameday://` links and these https links onto a tab and a fragment.

## PWA

`manifest.webmanifest` + `icons/` (SVG source, PNGs rendered with `qlmanage`
and `sips`) + `sw.js`. The service worker precaches the shell (`/`,
`index.html`, `site.css`, `app.js`, `games.js`, manifest, `/privacy`, `/support`,
three icons) and answers every
same-origin GET network-first with cache fallback, so a fresh deploy is picked
up on the next online load and the last snapshot still renders offline. It
never intercepts `/api/*`: live data is network-only and the header shows the
`LIVE ERR` state when the server is unreachable. Bump `VERSION` in `sw.js`
to drop old caches. `app.js` registers the worker on any non-`file:` origin
(localhost counts as secure) and shows a one-time Add-to-Home-Screen hint in
iOS Safari when not already running standalone.

## Hosting

Production is Vercel (`cfbgameday.app`, deploys on push to `main`): static files
plus the four functions above. See `docs/DEPLOY.md`.

## Self-hosting (fallback only)

`server.py` binds `127.0.0.1` on purpose: the proxy is an unauthenticated ESPN
fetch-amplifier and must not sit on `0.0.0.0` without auth. Tunnel and
always-on-box options, with the draft config files, are in `docs/DEPLOY.md` and
`deploy/`.

## Pro football board (`/nfl`)

A second board for pro football. It is stats-only: no lines, implied scores or cover math anywhere. It shares
the domain, the Vercel project and the visual language with the college board, but none of the college code.
`server.py`, `app.js` and `refresh_week.py` are untouched.

| Piece | Role |
| --- | --- |
| `nflcore/espn.py` | ESPN scoreboard and summary over two hosts, with a request budget. It only queries by week and season; date ranges are refused. |
| `nflcore/slate.py` | Week resolution from ESPN's calendar. Rolls to the next week once every game is final. Postseason labels and weeks come from the calendar, never hard-coded. |
| `nflcore/normalize.py`, `gamesheet.py` | Allowlisted, stats-only payloads for `/api/nfl/live` and `/api/nfl/game` |
| `nflcore/desk.py` | Whip-around score: closeness times lateness, plus red zone, two-minute, one-score fourth quarter and overtime. Reasons are pinned strings. |
| `nflcore/venues.py` | 38 stadiums keyed by ESPN venue id. Coordinates come from Wikidata/Wikipedia. Each is classed open, canopy, retractable or dome. |
| `nflcore/weather.py`, `scripts/nfl/refresh_nfl.py` | Weekly snapshot `nfl/games.json`: Open-Meteo kickoff-hour forecast plus a three-hour game window. Domes are skipped and retractable roofs labelled. |
| `nflcore/metrics.py`, `scripts/nfl/build_metrics.py` | `nfl/metrics.json` from nflverse play-by-play (CC BY 4.0): EPA/play, success rate and pass rate over expected, with ranks |
| `api/nfl/live.py`, `api/nfl/game.py` | Vercel functions. Whitelisted params, a game-id gate, tiered CDN caching, stale-if-error. |
| `nfl/` | Client (board, game sheet, field tracker) and `sw.js` scoped to `/nfl/` |

The `/api/nfl/game` payload carries one additive top-level key, `players`, built by `_players()` from ESPN's `boxscore.players`:

```
players: { ready, away: S, home: S }
S: { rec[] (cap 10): {id,name,no,rec,tgt,yds,td,lng},   recMore (qualifying rows cut by the cap),
     rush[] (cap 6): {id,name,no,car,yds,td,lng},
     pass[] (cap 2): {id,name,no,cmp,att,yds,td,int},
     tds[] (cap 8): {id,name,no,rush,rec,ret,def},        tdn (all touchdowns, before the cap),
     tot: {rec,recYds,recTd,car,rushYds,rushTd} }         (summed over every athlete, before filters and caps)
```

- **Always present,** with `ready:false` and empty lists for pregame (no `boxscore.players`), the Pro Bowl shells and any team that cannot be matched.
- **Columns are read by label,** never by zipping `keys`: live `passing.keys` has 8 entries against 7 labels and stats.
- **`rec`** keeps REC>0 or TD>0, sorted by yards, catches, name. Targets-only receivers are dropped.
- **`tds` merges per athlete id** over rushing, receiving, kick and punt returns, and `max(defensive TD, interceptions TD)`: an interception-return TD is listed in both categories. Passing TDs are not scorers.
- **`tdn` reconciles** with the count of `scoringPlays` of type touchdown on every captured final; live it may trail by one.
- **No athlete links, headshots, uids or position:** ids, names (40 characters) and jersey numbers only.

A second additive key, `playerBox`, carries every player stat for the Box tab's "All stats" view (built by `_player_box()` from the same `boxscore.players`):

```
playerBox: { ready, away: [C], home: [C] }
C: { key, title, labels[<=14], long[], rows[<=40]: {id,name,no,pos,stats[]}, totals[] }
```

- **Categories** keep ESPN's `name` as `key` in a fixed order (passing, rushing, receiving, fumbles, defensive, interceptions, kickReturns, puntReturns, kicking, punting); any other category follows in ESPN order. Empty categories are omitted.
- **Values are ESPN display strings,** never parsed or recomputed. `stats` and `totals` have exactly `len(labels)` entries (cells <=12 characters, `""` when missing); `long` holds ESPN's descriptions (<=48 characters) for header tooltips.
- **`ready`** is true when either side has a category; malformed or missing input gives `{ready:false, away:[], home:[]}`, never an exception. Old clients ignore the key. Budget: under 24 KB raw, 6 KB gzipped.

ESPN details that shape the code:
- **The current drive appears twice** (`drives.previous[-1]` and `drives.current`). Plays are deduplicated by id.
- **Stoppages report `down` as -1.**
- **Overtime is period 5,** but the first overtime kickoff is tagged period 4.
- **Ties:** both teams have `winner:false`, and the win-probability curve ends at 0.5.
- **Flex and playoff placeholders** have `timeValid:false` at 05:00Z.
- **`yardLine` is measured from the home team's goal line.** Yards to the goal being attacked is `yardLine` for the away offense and `100 - yardLine` for the home offense.

Freshness:
- **Live:** the board polls `/api/nfl/live` every 20 s while games are live; the CDN caches it for 15 s.
- **Snapshot and metrics:** rebuilt by `nfl-refresh.yml` and `nfl-metrics.yml`. Crons run hours ahead of each kickoff window, because scheduled GitHub runs arrive late.
- **When the snapshot is late,** the board still renders from the live endpoint, without weather and metrics.
