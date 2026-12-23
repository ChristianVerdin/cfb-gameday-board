# User guide

How to use CFB GameDay Board on the web (https://cfbgameday.app) and in the app for iPhone, iPad and Mac. Both show the same board; the app adds tabs, a widget, quick actions and zoom. For how it is built, see the [README](../README.md) and the [case study](CASE_STUDY.md).

Times are always US Central. The week runs Tuesday through Monday, so midweek and Monday games are on the same board as Saturday's.

<p align="center">
  <img src="screenshots/desktop-board.png" width="720" alt="The web board in bowl and playoff week: day pills, filters, the weather and travel desk, and the first row of bowl game cards">
</p>

## The board

- **Days.** The pills along the top (All, Tue, Wed, ... Sat, Mon) pick a day. The board opens on the first day that still has a game to play.
- **Week label.** The gold line above the title names the slate: `Week 12 · 2026`, `Rivalry Week`, `Championship Week`, `Bowls & Playoff`, the playoff round, then `National Championship`.
- **Search.** Type a team, stadium, city, TV network, conference, bowl or trophy name. It searches the whole week.
- **Counters.** Showing, Live now, 28+ spreads and Starred count the games that match the current filters.

### Filters

Tap **Filters** to open the rest; the button shows how many are on, and **Reset** clears them.

| Filter | What it does |
|---|---|
| All conf, P4, G5, SEC, Big Ten, ACC, Big 12 | Games involving that group or conference |
| Conf game | Conference games only |
| Ranked | Games with a ranked team |
| Rivalry | Named trophy and rivalry games (shown only in weeks that have them) |
| Starred | The games you starred with the ☆ on a card. Stars stay on your device |
| Live | Games in progress |
| Weather | Games with a weather flag or note at kickoff |
| Noon, Afternoon, Primetime+ | Kickoff windows |
| Sort | Time, total, spread, heat, wind or rain |
| Refresh | Pulls live scores now instead of waiting for the next update |

### Views

- **Cards**, the default: one card per game, plus the desks described below.
- **Lines sheet**: every game in one table, with **Download CSV**.
- **By TV**: games grouped by network.
- **Blowouts**: games with a spread of 28 points or more.

### What a card shows

- Kickoff in Central time, the two conferences, and the TV network.
- Both teams with rank and record. Before kickoff, a gold **proj** number is the implied score worked out from the posted spread and total. It is a projection, not points scored, and it disappears once the game starts.
- Venue and city (tap for the map), elevation, neutral-site marker, and the bowl or playoff name.
- The **kickoff-hour forecast** at the stadium: conditions, temperature, wind and gusts, rain chance and humidity. Indoor venues say so and take weather off the board.
- The **posted line**: spread, total and moneyline as ESPN publishes them (DraftKings), with the opening number. Before kickoff that is the posted number; during a game the card shows the score and whether each side is covering instead.
- Flags at the bottom: WIND or HIGH WIND, COLD or FREEZING, HOT or EXTREME HEAT, RAIN RISK, SHOWERS, ALTITUDE, INDOOR.
- Buttons: **Open game**, **Copy post** (a short text summary of the game for pasting), **Maps** and **ESPN**.

### Desks

Desks sit above the cards and collect the games worth a look:

- **Live desk**: every game in progress, with score, clock and situation.
- **Rivalry desk**: the day's trophy games (Iron Bowl, The Game, the Old Oaken Bucket and so on). `cfbgameday.app/#rivalry` opens the week's trophy games directly.
- **Weather / travel desk**: kickoffs with a weather flag. **WATCH** means check conditions closer to kickoff; **UNDER** means wind, rain or cold strong enough to hold scoring down. Heat is shown but never flagged UNDER.

### During games

Live scores, the clock, down and distance, field position, the last play and the red-zone marker update every 30 seconds. On a live card, **HOME COVER** or **AWAY COVER** compares the current margin with the posted spread, and **need X for OVER** is how many more points the total needs.

## Game view

Click or tap a card (or **Open game**) to open the game as a full page. Game detail opens at kickoff; before that the page shows the kickoff time and venue.

<p align="center">
  <img src="screenshots/game-view-panes.png" width="720" alt="The game view with three panes: a live game, Arizona State 14, Washington 14 in the second quarter, beside two finals, each with its line score and scoring plays; the open games are tabs across the top and the Panes control is at the top right">
</p>

- **Sections:** Scoring (every scoring play), Box (team stats), Players (every player's stats by category, for either team), Leaders, and Drives (every drive, with ESPN's win probability chart on top). While a game is live, the newest play is first. The game view never shows lines.
- **Tabs:** each game you open becomes a tab, up to eight. Tabs are kept when you reload or come back later.
- **Side by side:** on a wide window, the **Panes** control (1, 2, 3, 4) shows up to four games at once. On narrower screens the panes stack.
- **Back to the board:** the **‹ Board** button or Esc. The board keeps its scroll position, filters and search.

| Keys (web) | Action |
|---|---|
| Esc | Back to the board |
| Ctrl+Tab, Ctrl+Shift+Tab | Next or previous game tab |
| Alt+] and Alt+[ | Next or previous game tab |
| Alt+W | Close the current tab |
| Alt+1 to Alt+4 | One to four panes |

<p align="center">
  <img src="screenshots/game-view-players.png" width="720" alt="The Players section of a live game: a button for each team, then passing, rushing and receiving tables with every player's line and a team total">
</p>

## The app (iPhone, iPad and Mac)

Free on the App Store: https://apps.apple.com/app/id6809035228. No account and no sign-in.

<p align="center">
  <img src="screenshots/iphone-board.png" width="200" alt="The app on iPhone: Saturday's playoff games">
  <img src="screenshots/iphone-weather-desk.png" width="200" alt="The app on iPhone: the weather and travel desk">
  <img src="screenshots/iphone-game-view.png" width="200" alt="The app on iPhone: a live game's Drives section with ESPN's win probability chart and the drive list">
  <img src="screenshots/iphone-widget.png" width="200" alt="The Today's Games widget on the iPhone Home Screen">
</p>

- **Tabs:** Board, Live (games in progress), Starred and About. Pull down to refresh. If the network drops, the app says so and offers Retry.
- **Zoom:** pinch on iPhone and iPad, or use the View menu (Command-Equals, Command-Minus, Command-0) with a keyboard or on a Mac. Anywhere from 50% to 300%; the level is remembered.
- **Keyboard (iPad and Mac):** Command-1 to Command-4 switch tabs, Command-F finds a game, Command-R reloads. Command-1 also leaves a game view.
- **iPad and Mac:** any orientation, two or three columns on a wide screen, and a resizable window on Apple silicon Macs.
- **Quick actions:** touch and hold the app icon for Live Games, Starred, By TV or Rivalry Games.
- **Links:** links to cfbgameday.app (including `#rivalry`, `#live`, `#starred`, `#tv` and `#game/<id>`) open in the app when it is installed. Privacy and Support pages open in Safari.

### Today's Games widget

1. Touch and hold an empty spot on the Home Screen, then tap **Edit** and **Add Widget**.
2. Search for **CFB GameDay**, pick a size (small, medium or large) and tap **Add Widget**. Lock Screen sizes are there too.
3. To change what it shows, touch and hold the widget, tap **Edit Widget**, and choose All games, Top 25 or Rivalry games.

The widget lists the day's games with kickoff time, TV and the kickoff forecast, then live scores once games start. Tap a live or final game to open it. The widget never shows lines or implied scores.

### Add the website to the Home Screen instead

In Safari, open https://cfbgameday.app, tap Share, then **Add to Home Screen**. It opens full screen and keeps your stars.

## Pro football board

https://cfbgameday.app/nfl is a separate, stats-only board for pro football: no lines, implied scores or cover math.

- Day pills for the week (TNF, Saturday, Sun early, Sun late, SNF, MNF).
- Each card has kickoff time, TV, the stadium's roof and kickoff-hour weather, and season matchup metrics from nflverse play-by-play (EPA per play, success rate, pass rate over expected).
- A **Whip-around** desk ranks the live games worth switching to: red zone, one-score fourth quarters, two-minute drills, overtime.
- Tap a game for its sheet: Drives, Plays, Win prob, Scoring, Box (Summary or All stats) and Leaders. Live scores update every 20 seconds.

<p align="center">
  <img src="screenshots/nfl-game-sheet.png" width="720" alt="Pro football board game sheet: Texans 19, Commanders 22 in overtime, with the line score and ESPN's win probability chart">
</p>

The companion iPhone app, Pro Football Board, is on the App Store: https://apps.apple.com/app/id6835216593.

## Where the data comes from

- Scores, schedules, TV and posted lines: ESPN's public scoreboard. Lines are the DraftKings numbers ESPN publishes, shown for context.
- Weather: Open-Meteo, the forecast for the venue city at the kickoff hour. The week's forecasts are rebuilt several times a week, including Saturday morning and the morning of a Monday game; they are not live.
- Pro football season metrics: nflverse (CC BY 4.0).

CFB GameDay Board is an information display. It is not a sportsbook, it does not accept wagers or payments, and nothing on it is betting advice.

## Help

- Something wrong (a missing game, a bad line, the wrong venue)? Open an issue at https://github.com/ChristianVerdin/cfb-gameday-board/issues with the game and the time you saw it.
- Support page: https://cfbgameday.app/support. Privacy: https://cfbgameday.app/privacy (no account, no tracking, no data collected).
