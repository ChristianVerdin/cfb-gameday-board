/* loaded after games.js */
(() => {
  const DATA = window.CFB_DATA || { games: [] };
  const games = DATA.games || [];
  const $ = (id) => document.getElementById(id);
  const STAR_KEY = "cfb_gameday_stars_v1";
  const stars = new Set(JSON.parse(localStorage.getItem(STAR_KEY) || "[]"));
  // Client line book: last non-null odds per game. ESPN nulls odds on finals, so this is the closing line.
  const LINES_KEY = "cfb_gameday_lines_v1";
  let lineBook = {};
  try { lineBook = JSON.parse(localStorage.getItem(LINES_KEY) || "{}") || {}; } catch (e) { lineBook = {}; }
  let lineBookDirty = false;
  // Only ids in the current snapshot are ever read back (chooseOdds keys off g.id), so
  // drop the rest: a season of dead ids would otherwise accumulate and be reparsed on
  // every load. Stars are deliberately never pruned - those are user intent.
  {
    const live = new Set(games.map(g => g.id));
    const keep = {};
    let dropped = 0;
    for (const k of Object.keys(lineBook)) { if (live.has(k)) keep[k] = lineBook[k]; else dropped++; }
    if (dropped) { lineBook = keep; lineBookDirty = true; }
  }
  const CT = "America/Chicago";
  const ET = "America/New_York";
  const etDateFmt = new Intl.DateTimeFormat("en-CA", { timeZone: ET, year:"numeric", month:"2-digit", day:"2-digit" });
  const ctDateFmt = new Intl.DateTimeFormat("en-CA", { timeZone: CT, year:"numeric", month:"2-digit", day:"2-digit" });
  const ctTimeFmt = new Intl.DateTimeFormat("en-US", { timeZone: CT, hour:"2-digit", minute:"2-digit", hourCycle:"h23" });
  function kickDate(g) { const d = new Date(g.date || ""); return isNaN(d) ? null : d; }
  // A kickoff ESPN hasn't announced (time_tbd) sits at midnight Eastern, which is the evening
  // before in CT: its day is the Eastern calendar date.
  function slateDay(g) { const d = kickDate(g); return d ? (g.time_tbd ? etDateFmt : ctDateFmt).format(d) : (g.date || "").slice(0,10); }
  const slateDays = [...new Set(games.map(slateDay))].filter(Boolean).sort();
  const dateDayFmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" });
  const days = [{ id:"all", label:"All" }, ...slateDays.map(id => {
    const noon = new Date(id + "T12:00:00Z");
    return { id, label: isNaN(noon) ? id.slice(5) : dateDayFmt.format(noon) };
  })];
  const todayCT = ctDateFmt.format(new Date());
  const busiestDay = slateDays.slice().sort((a,b) => games.filter(g=>slateDay(g)===b).length - games.filter(g=>slateDay(g)===a).length)[0];
  const windows = [
    { id:"all", label:"All times" }, { id:"early", label:"Noon" },
    { id:"aft", label:"Afternoon" }, { id:"night", label:"Primetime+" }
  ];
  const views = [
    { id:"cards", label:"Cards" }, { id:"lines", label:"Lines sheet" },
    { id:"tv", label:"By TV" }, { id:"blowouts", label:"Blowouts" }
  ];
  let day = slateDays.includes(todayCT) ? todayCT : (busiestDay || "all"), win="all", view="cards", ranked=false, starredOnly=false, weatherOnly=false, liveOnly=false, confOnly=false, rivalryOnly=false, group="all", q="", sort="time";
  const hasRivalries = games.some(g => g.rivalry);
  const RIVAL_DESK_MAX = 6;   // Rivalry Week has 15+; past this the desk links to the filter instead
  let liveStatus = { ok:false, fromFile: location.protocol === "file:", last:null, error:null };
  // Filter panel: collapsed on phones so the first game is above the fold, open on wide screens.
  // Until the viewer picks, follow the width: an app window can open phone-sized and be widened later.
  const FILTERS_KEY = "cfb_gameday_filters_open";
  const wideMq = window.matchMedia("(min-width: 900px)");
  let filtersPref = null;
  try { const s = localStorage.getItem(FILTERS_KEY); if (s !== null) filtersPref = s === "1"; } catch (e) {}
  let filtersOpen = filtersPref ?? wideMq.matches;
  if (wideMq.addEventListener) wideMq.addEventListener("change", () => { if (filtersPref === null) { filtersOpen = wideMq.matches; pills(); } });
  // Live / Starred that come from the URL (the app's tabs) are the page itself, not a filter to count or reset.
  function activeFilters() {
    const f = hashFilters(location.hash);
    return [group !== "all", confOnly, ranked, rivalryOnly, starredOnly && !f.starredOnly, liveOnly && !f.liveOnly,
            weatherOnly, win !== "all", sort !== "time"].filter(Boolean).length;
  }
  function resetFilters() {
    const f = hashFilters(location.hash);
    group = "all"; win = "all"; sort = "time"; q = "";
    confOnly = ranked = weatherOnly = rivalryOnly = false;
    if (f.rivalryOnly) history.replaceState(null, "", location.pathname + location.search);
    starredOnly = f.starredOnly; liveOnly = f.liveOnly;
    $("q").value = "";
    pills(); render();
  }
  function emptyHtml() {
    const reset = activeFilters() || q ? `<br /><button class="fbtn" data-reset>Reset filters</button>` : "";
    if (liveOnly && !games.some(isLive)) {
      const next = games.filter(g => !started(g) && !g.time_tbd && kickDate(g) && kickDate(g) > new Date())
                        .sort((a, b) => kickDate(a) - kickDate(b))[0];
      const when = next ? `<br />Next kickoff: <b>${esc(next.shortName)}</b> · ${esc(fmtKick(next))}` : "";
      return `<div class="empty">No games are live right now.${when}</div>`;
    }
    if (starredOnly && !stars.size) return `<div class="empty">Tap ☆ on any game to star it. Starred games collect here.</div>`;
    if (rivalryOnly && !hasRivalries) return `<div class="empty">No trophy games on this week's slate.${reset}</div>`;
    return `<div class="empty">No games match those filters.${reset}</div>`;
  }

  function kickMinutes(g) {
    const d = kickDate(g);
    if (!d) return 0;
    const parts = Object.fromEntries(ctTimeFmt.formatToParts(d).map(p => [p.type, p.value]));
    return (parseInt(parts.hour,10) % 24) * 60 + parseInt(parts.minute,10);
  }
  function windowOf(g) {
    if (g.time_tbd) return "tbd";      // only under "All times" until ESPN sets it
    const m = kickMinutes(g);          // CT minutes
    if (m < 13*60+30) return "early";  // through 1:30 PM CT kicks
    if (m < 18*60) return "aft";       // through 5:59 PM CT
    return "night";
  }
  // Day, then CT kickoff; an unannounced time goes last on its day, not first at "midnight".
  function timeKey(g) { return `${slateDay(g)} ${g.time_tbd ? "9999" : String(kickMinutes(g)).padStart(4, "0")}`; }   // digits: localeCompare puts "~" first
  function fmtKick(g) { return g.kick_ct || (g.statusShort || "").replace(/^\d{1,2}\/\d{1,2}\s+-\s+/, ""); }
  function rank(t) { return (t && t.rank && t.rank < 30) ? `<span class="rank">#${t.rank}</span>` : ""; }
  // Conference game: the snapshot's flag when the pipeline has emitted it, else same
  // conference on both sides. A cached games.js predates the field, hence the fallback.
  function isConfGame(g) {
    if (typeof g.conf_game === "boolean") return g.conf_game;
    const h = g.home || {}, a = g.away || {};
    return !!h.conferenceId && h.conferenceId === a.conferenceId
           && h.conference !== "FCS" && h.conference !== "Independent";
  }
  function flagClass(f) {
    if (["EXTREME HEAT","HOT","COLD","FREEZING"].includes(f)) return "hot";
    if (["RAIN RISK","SHOWERS"].includes(f)) return "rain";
    if (f.includes("WIND") || f==="ALTITUDE") return "wind";
    if (f==="INDOOR") return "indoor";
    return "";
  }
  function juice(v) { return (!v || v==="OFF") ? "OFF" : v; }
  function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
  function isLive(g) { return g.gameState === "in" || g.status === "STATUS_IN_PROGRESS" || g.status === "STATUS_HALFTIME"; }
  function isFinal(g) { return g.gameState === "post" || g.completed || (g.status || "").includes("FINAL"); }
  // CLAUDE.md: the implied score is never shown once a game starts. The real score is
  // on the card by then, and "proj" beside it reads as a prediction of a known result.
  function started(g) { return isLive(g) || isFinal(g); }
  function clockLabel(g) {
    if (isFinal(g)) return "FINAL";
    if (isLive(g)) { const st = g.statusShort || g.statusDetail || "LIVE"; return (g.clock && !st.includes(g.clock)) ? `${st} · ${g.clock}` : st; }
    return fmtKick(g);
  }
  function liveMath(g) {
    const a = g.away || {}, h = g.home || {}, o = g.odds || {};
    const as = num(a.score), hs = num(h.score);
    const combined = as + hs;
    const margin = hs - as;
    const homeSpread = o.spread != null ? Number(o.spread) : null;
    const total = o.total != null ? Number(o.total) : null;
    const out = { combined, margin, as, hs, homeSpread, total };
    if (total != null) {
      out.overNeed = +(total - combined).toFixed(1);
      out.totalState = combined > total ? "OVER" : combined === total ? "PUSH" : "UNDER";
    }
    if (homeSpread != null) {
      const coverBy = +(margin + homeSpread).toFixed(1);
      out.coverBy = coverBy;
      out.coverState = coverBy > 0 ? "HOME COVER" : coverBy === 0 ? "PUSH" : "AWAY COVER";
      out.favNeed = coverBy < 0 ? +(-coverBy).toFixed(1) : 0;
    }
    return out;
  }
  // Which odds to keep: a real incoming line wins (unless the game is over and we already hold its close);
  // a null incoming line falls back to the stored close, then to whatever we had.
  function chooseOdds(stored, incoming, state, current) {
    const real = incoming && (incoming.spread != null || incoming.total != null);
    if (real) return (state === "post" && stored) ? stored : incoming;
    return stored || current || null;
  }
  // ESPN dates (Eastern calendar) that still have a game not yet final. Dates with no games are skipped:
  // api/live 502s when every date it is asked for is empty, and a Tue..Mon slate usually has empty days.
  function liveDatesFor(list, dates) {
    const byDate = {};
    list.forEach(g => {
      const d = kickDate(g); if (!d) return;
      const key = etDateFmt.format(d).replace(/-/g, "");
      (byDate[key] = byDate[key] || []).push(g);
    });
    const known = (dates && dates.length) ? dates.map(String) : Object.keys(byDate).sort();
    return known.filter(k => byDate[k] && byDate[k].some(g => !isFinal(g)));
  }
  // #live / #starred / #all in the URL set the filters (native app tabs and shareable links).
  // #rivalry is a shareable link to the week's trophy games (the App Store event points here).
  function hashFilters(hash) {
    const h = String(hash || "").replace(/^#/, "").toLowerCase();
    const views = ["lines", "tv", "blowouts"];
    return { liveOnly: h === "live", starredOnly: h === "starred", rivalryOnly: h === "rivalry",
             view: views.includes(h) ? h : "cards",
             known: ["", "all", "live", "starred", "rivalry", ...views].includes(h) };
  }
  // ESPN sometimes serves "0-0" on the live scoreboard after games were played; keep the real one.
  function betterRecord(current, incoming) {
    if (!incoming) return current || "";
    if (incoming === "0-0" && current && current !== "0-0") return current;
    return incoming;
  }
  function applyLive(g, live) {
    g.gameState = live.state || g.gameState;
    g.status = live.status || g.status;
    g.statusDetail = live.statusDetail || g.statusDetail;
    g.statusShort = live.statusShort || g.statusShort;
    g.period = live.period;
    g.clock = live.clock;
    g.completed = live.completed;
    g.situation = live.situation;
    if (live.home && g.home) {
      g.home.score = String(live.home.score ?? g.home.score ?? "");
      g.home.record = betterRecord(g.home.record, live.home.record);
    }
    if (live.away && g.away) {
      g.away.score = String(live.away.score ?? g.away.score ?? "");
      g.away.record = betterRecord(g.away.record, live.away.record);
    }
    const chosen = chooseOdds(lineBook[g.id], live.odds, live.state, g.odds);
    if (chosen && chosen !== lineBook[g.id]) { lineBook[g.id] = chosen; lineBookDirty = true; }
    if (chosen) {
      g.odds = Object.assign({}, g.odds || {}, chosen);
      if (g.odds.total != null && g.odds.spread != null) {
        const total = Number(g.odds.total), hs = Number(g.odds.spread);
        g.implied = { home: +((total - hs) / 2).toFixed(1), away: +((total + hs) / 2).toFixed(1) };
        g.spread_abs = Math.abs(hs);
        g.blowout = g.spread_abs >= 28;
      }
    }
  }
  async function pollLive() {
    if (liveStatus.fromFile) {
      liveStatus.error = "Open via python3 server.py — file:// cannot pull live scores";
      render();
      return;
    }
    const dates = liveDatesFor(games, DATA.dates);
    if (!dates.length) { liveStatus.ok = true; liveStatus.last = new Date(); render(); return; }   // slate is over
    try {
      const res = await fetch("/api/live?dates=" + dates.join(","), { cache: "no-store" });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || "live failed");
      const map = {};
      (data.games || []).forEach(g => { map[g.id] = g; });
      games.forEach(g => { if (map[g.id]) applyLive(g, map[g.id]); });
      if (lineBookDirty) { try { localStorage.setItem(LINES_KEY, JSON.stringify(lineBook)); } catch (e) {} lineBookDirty = false; }
      liveStatus.ok = true;
      liveStatus.error = null;
      liveStatus.last = new Date();
    } catch (err) {
      liveStatus.ok = false;
      liveStatus.error = String(err.message || err);
    }
    render();
    pollGames();
  }
  function mapsUrl(g) { return "https://maps.apple.com/?q=" + encodeURIComponent([g.venue,g.city,g.state].filter(Boolean).join(" ")); }
  function teamLabel(t) { return t ? `${(t.rank && t.rank<30)?"#"+t.rank+" ":""}${t.name}` : "TBD"; }
  function blurb(g) {
    const a=g.away||{}, h=g.home||{}, o=g.odds||{}, wx=g.wx||{}, impl=g.implied||{};
    return [
      `${teamLabel(a)} ${g.neutral?"vs":"@"} ${teamLabel(h)}`,
      g.rivalry ? `🏆 ${g.rivalry}${g.trophy ? ` (${g.trophy})` : ""}` : (g.notes&&g.notes[0] ? g.notes[0] : ""),
      `${fmtKick(g)} · ${(g.networks||g.broadcasts||[]).join("/")}`,
      [g.venue, [g.city,g.state].filter(Boolean).join(", ")].filter(Boolean).join(" · "),
      [g.wx_emoji, g.temp!=null?Math.round(g.temp)+"°":"", g.wx_label, wx.wind!=null?`wind ${Math.round(wx.wind)} ${g.wind_dir||""}`:"", wx.pop!=null?`rain ${wx.pop}%`:""].filter(Boolean).join(" · "),
      [o.details, o.total!=null?`o/u ${o.total}`:"", (!started(g) && impl.home!=null)?`proj ${a.abbr} ${impl.away} – ${h.abbr} ${impl.home}`:""].filter(Boolean).join(" · "),
      (g.impact_notes||[])[0]||""
    ].filter(Boolean).join("\n");
  }
  async function copyText(text, btn) {
    try { await navigator.clipboard.writeText(text); if (btn) { const old=btn.textContent; btn.textContent="Copied"; setTimeout(()=>btn.textContent=old,1200);} }
    catch(e) { alert(text); }
  }
  // Game view (#game/<id>, #games/<ids>): a full page of its own with a tab per open game and 1-4 split panes.
  // ESPN summary trimmed by /api/game. Every ESPN string goes through esc().
  function esc(v) { return String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]); }
  const GID = /^\d{6,12}$/;
  const TABS_KEY = "cfb_gameday_gtabs_v1", MAX_TABS = 8, GAME_POLL_MS = 25000;
  const gameIds = new Set(games.map(g => g.id));
  const byId = id => games.find(x => x.id === id);
  const gv = {};          // id -> { sub, pteam, data, error, loading, at }
  const used = {};        // id -> last-used counter, for the least-recently-used drop
  const paneHtmlCache = {};
  const SUBS = ["scoring", "box", "players", "leaders", "drives"];
  let tabs = [], panes = [null], fp = 0, layout = 1, mode = "board", fromBoard = false, prevHash = "", boardScroll = 0, openerId = "", useTick = 0, lastShape = "";
  const gstate = id => gv[id] || (gv[id] = { sub: "scoring", pteam: "away" });
  // Pane limits by CSS width (the iOS shell's zoom shrinks it): phones keep one pane, 600+ gets two (side by side from 800, stacked rows below), 1300+ gets four.
  function paneCapFor(w) { return w >= 1300 ? 4 : w >= 600 ? 2 : 1; }
  function panesStacked(w, n) { return n === 2 && w < 800; }
  function paneCap() { return paneCapFor(window.innerWidth); }
  function effN() { return Math.max(1, Math.min(layout, paneCap())); }
  function fpe() { return effN() > 1 && fp >= effN() ? 0 : fp; }
  function shownIds() { const n = effN(); return n === 1 ? [panes[fp] || panes.find(Boolean) || null] : panes.slice(0, n); }
  function focusId() { return shownIds()[effN() === 1 ? 0 : fpe()] || null; }
  function parseGameHash(hash) {
    const h = String(hash || "");
    let m = /^#game\/(\d{6,12})$/.exec(h);
    if (m) return { single: m[1] };
    m = /^#games\/([\d,]*)(?:\?(.*))?$/.exec(h);
    if (!m) return null;
    const q = new URLSearchParams(m[2] || "");
    return { ids: m[1].split(",").filter(x => GID.test(x)), f: q.get("f") || "", n: Number(q.get("n")) || 1, p: (q.get("p") || "").split(","), s: q.get("s") || "", t: q.get("t") || "" };
  }
  function buildGameHash(tabs, layout, panes, f, st) {
    if (tabs.length === 1 && layout === 1 && f && st.sub === "scoring") return "#game/" + f;
    return "#games/" + tabs.join(",") + "?f=" + (f || "") + (layout > 1 ? "&n=" + layout + "&p=" + panes.map(x => x || "").join(",") : "")
      + (st && st.sub !== "scoring" ? "&s=" + st.sub + (st.sub === "players" && st.pteam === "home" ? "&t=home" : "") : "");
  }
  function gameHashNow() { const f = focusId(); return buildGameHash(tabs, layout, panes, f, f ? gstate(f) : null); }
  // Keep the pane list consistent with the tabs: no stale or duplicate ids, empty panes filled from tabs not on screen.
  function normalizeState(st) {
    const t = [...new Set(st.tabs)].slice(0, MAX_TABS);
    const layout = Math.min(4, Math.max(1, st.layout | 0));
    const seen = new Set();
    let panes = Array.from({ length: layout }, (_, i) => {
      const id = st.panes[i];
      if (!id || !t.includes(id) || seen.has(id)) return null;
      seen.add(id); return id;
    });
    const spare = t.filter(id => !seen.has(id));
    panes = panes.map(id => id || spare.shift() || null);
    let fp = st.fp;
    if (fp >= layout || fp < 0) fp = 0;
    if (!panes[fp]) { const j = panes.findIndex(Boolean); fp = j < 0 ? 0 : j; }
    return { tabs: t, layout, panes, fp };
  }
  function normalize() { ({ tabs, layout, panes, fp } = normalizeState({ tabs, layout, panes, fp })); }
  function saveTabs() {
    const keep = id => (gameIds.has(id) ? id : null);
    try { localStorage.setItem(TABS_KEY, JSON.stringify({ tabs: tabs.filter(keep), panes: panes.map(keep), fp, n: layout })); } catch (e) {}
  }
  function restoreTabs() {
    try {
      const s = JSON.parse(localStorage.getItem(TABS_KEY) || "null");
      if (!s || !Array.isArray(s.tabs)) return;
      tabs = s.tabs.filter(id => typeof id === "string" && gameIds.has(id)).slice(0, MAX_TABS);
      layout = Number(s.n) || 1;
      panes = Array.isArray(s.panes) ? s.panes.map(id => (tabs.includes(id) ? id : null)) : [];
      fp = Number(s.fp) || 0;
      normalize();
    } catch (e) {}
  }
  function touch(id) { used[id] = ++useTick; }
  // The tab to drop when the cap is hit: the least recently used one that is not on screen.
  function lruVictim(tabs, onScreen, used) {
    return tabs.filter(t => !onScreen.includes(t)).sort((a, b) => (used[a] || 0) - (used[b] || 0))[0];
  }
  function addTab(id) {
    if (tabs.includes(id)) return;
    if (tabs.length >= MAX_TABS) {
      const victim = lruVictim(tabs, shownIds(), used);
      if (victim) { tabs.splice(tabs.indexOf(victim), 1); panes = panes.map(p => (p === victim ? null : p)); delete gv[victim]; delete paneHtmlCache[victim]; }
    }
    tabs.push(id);
  }
  // Where an opened game lands: its own pane if it is already showing, else the first empty pane, else the focused one.
  function place(id) {
    const n = effN();
    let at = n === 1 ? panes.indexOf(id) : panes.slice(0, n).indexOf(id);
    if (at < 0) {
      at = n === 1 ? -1 : panes.slice(0, n).findIndex(p => !p);
      if (at < 0) at = n === 1 ? fp : fpe();
      panes[at] = id;
    }
    fp = at;
  }
  function openGame(id, from) {
    if (!GID.test(id)) return;
    if (from) openerId = id;
    addTab(id); touch(id);
    normalize();
    place(id);
    normalize();
    enterGames({ push: true });
  }
  function enterGames(o) {
    if (mode !== "games") {
      if (o.push) { boardScroll = window.scrollY; prevHash = parseGameHash(location.hash) ? "" : location.hash; fromBoard = true; }
      mode = "games";
      document.body.classList.add("gmode");
      window.scrollTo(0, 0);
      if (o.push) history.pushState(null, "", location.pathname + location.search + gameHashNow());
    } else if (o.push) history.replaceState(null, "", location.pathname + location.search + gameHashNow());
    saveTabs();
    renderView();
    if (o.focus !== false) { const t = document.getElementById("gt-" + focusId()); if (t) t.focus({ preventScroll: true }); }
  }
  function showBoard() {
    if (mode !== "games") return;
    mode = "board";
    document.title = baseTitle;
    document.body.classList.remove("gmode");
    const v = $("gview"); if (v) v.hidden = true;
    window.scrollTo(0, boardScroll);
    renderGbar();
    const back = openerId && document.querySelector(`[data-gid="${openerId}"], [data-open="${openerId}"]`);
    if (back) back.focus({ preventScroll: true });
    openerId = "";
  }
  function leaveGames() {
    if (mode !== "games") return;
    if (fromBoard) { fromBoard = false; history.back(); setTimeout(showBoard, 400); return; }   // hashchange shows the board; the timer covers a browser that skips it
    history.replaceState(null, "", location.pathname + location.search + prevHash);
    showBoard();
  }
  // Tabs and panes after closing id: a closed focused pane is refilled with the neighbouring tab, so focus stays put.
  function afterClose(tabs, panes, id, wasFocus) {
    const at = tabs.indexOf(id), pi = panes.indexOf(id);
    const t = tabs.filter(x => x !== id);
    const p = panes.map(x => (x === id ? null : x));
    const nb = t[Math.min(at, t.length - 1)];
    if (wasFocus && pi >= 0 && nb && !p.includes(nb)) p[pi] = nb;
    return { tabs: t, panes: p };
  }
  function closeTab(id) {
    const at = tabs.indexOf(id);
    if (at < 0) return;
    const wasFocus = mode === "games" && id === focusId();
    ({ tabs, panes } = afterClose(tabs, panes, id, wasFocus));
    delete gv[id]; delete paneHtmlCache[id];
    normalize();
    saveTabs();
    if (mode !== "games") { renderGbar(); return; }
    if (!tabs.length) { leaveGames(); return; }
    enterGames({ push: true, focus: false });
    const next = document.getElementById("gt-" + focusId());
    if (next) next.focus({ preventScroll: true });
  }
  function setLayout(n) {
    n = Math.min(n, paneCap());
    if (n < 1 || n === layout) return;
    const f = focusId();
    panes = [f, ...panes.filter(x => x && x !== f)];
    layout = n; fp = 0;
    normalize();
    enterGames({ push: true, focus: false });
  }
  function syncHash() { history.replaceState(null, "", location.pathname + location.search + gameHashNow()); }
  function setFocus(i) {
    if (i === fp || !panes[i]) return;
    fp = i; touch(panes[i]);
    history.replaceState(null, "", location.pathname + location.search + gameHashNow());
    saveTabs(); updateBar(); markPanes();
  }
  function activate(id) {
    const inView = effN() > 1 ? panes.slice(0, effN()).indexOf(id) : -1;
    touch(id);
    if (inView >= 0) setFocus(inView);
    else if (id !== focusId()) { place(id); normalize(); enterGames({ push: true, focus: false }); }
    const t = document.getElementById("gt-" + id); if (t) t.focus({ preventScroll: true });
  }
  function cycle(step) {
    if (tabs.length < 2) return;
    const i = tabs.indexOf(focusId());
    activate(tabs[(i + step + tabs.length) % tabs.length]);
  }
  function assignPane(i, id) {
    if (!id || i >= layout) return;
    const at = panes.indexOf(id);
    if (at === i) return;
    addTab(id); touch(id);
    if (at >= 0) panes[at] = panes[i];
    panes[i] = id; fp = i;
    normalize();
    enterGames({ push: true, focus: false });
  }
  function applyGameHash(p, e) {
    if (e && mode === "games") fromBoard = false;   // the shell added its own history entry, so back() would land on the old game
    if (p.single) {
      addTab(p.single); touch(p.single);
      layout = 1; panes = [p.single]; fp = 0;
    } else {
      tabs = p.ids.slice(0, MAX_TABS);
      tabs.forEach(touch);
      layout = Math.min(4, Math.max(1, p.n));
      panes = p.p.map(id => (tabs.includes(id) ? id : null));
      fp = 0;
    }
    normalize();
    const f = p.single || p.f;
    if (f && tabs.includes(f)) {
      place(f); normalize();
      if (SUBS.includes(p.s)) { const st = gstate(f); st.sub = p.s; if (p.t === "home") st.pteam = "home"; }
    }
    if (!tabs.length) { if (mode === "games") showBoard(); return; }
    if (mode !== "games") { fromBoard = !!e; prevHash = e && e.oldURL ? new URL(e.oldURL).hash : ""; boardScroll = window.scrollY; }
    enterGames({ push: false });
  }
  function tabLabel(g) {
    const a = g.away || {}, h = g.home || {};
    const sub = isFinal(g) ? `${a.score || 0}–${h.score || 0} · FINAL` : isLive(g) ? `${a.score || 0}–${h.score || 0} · ${liveStatusText(g, true) || "LIVE"}` : fmtKick(g);
    return [`${a.abbr || "TBD"} ${g.neutral ? "vs" : "@"} ${h.abbr || "TBD"}`, sub];
  }
  function tabHtml(id) {
    const g = byId(id), shown = shownIds().includes(id), sel = id === focusId();
    const [t, s] = g ? tabLabel(g) : [`Game ${id}`, "not on this board"];
    return `<div class="gtab ${sel ? "sel" : shown ? "shown" : ""}" role="presentation">
      <button class="gtabbtn" role="tab" id="gt-${id}" data-gtab="${id}" aria-selected="${sel}" ${shown ? `aria-controls="gp-${id}"` : ""} tabindex="${sel ? 0 : -1}">
        <span class="gtt">${g && isLive(g) ? `<i class="gdot" aria-hidden="true"></i>` : ""}${esc(t)}</span><span class="gts">${esc(s)}</span></button>
      <button class="gtx" data-gtabclose="${id}" aria-label="Close ${esc(t)}">×</button></div>`;
  }
  function barHtml() {
    const cap = paneCap();
    const lay = cap > 1 ? `<div class="glayout" role="group" aria-label="Panes on screen"><span class="glab">Panes</span>${[1, 2, 3, 4].map(n =>
      `<button class="fbtn ${effN() === n ? "active" : ""}" data-glayout="${n}" aria-pressed="${effN() === n}" ${n > cap ? `disabled title="Needs a wider window"` : ""} aria-label="${n} pane${n > 1 ? "s" : ""}${n > cap ? ", needs a wider window" : ""}">${n}</button>`).join("")}${cap < 4 ? `<span class="glhint">3-4 need a wider window</span>` : ""}</div>` : "";
    return `<button class="fbtn gback" data-gboard aria-label="Back to the board">‹ Board</button>
      <div class="gtabstrip" role="tablist" aria-label="Open games">${tabs.map(tabHtml).join("")}</div>${lay}`;
  }
  function pickerHtml(i, id) {
    const open = tabs.map(t => { const g = byId(t); return `<option value="${t}" ${t === id ? "selected" : ""}>${esc(g ? tabLabel(g)[0] : t)}</option>`; }).join("");
    const rest = games.filter(g => !tabs.includes(g.id)).sort((a, b) => timeKey(a).localeCompare(timeKey(b)))
      .map(g => `<option value="${esc(g.id)}">${esc(tabLabel(g)[0])}</option>`).join("");
    return `<select class="gpsel" data-gpick="${i}" aria-label="Game shown in pane ${i + 1}">${id ? "" : `<option value="" selected>Pick a game</option>`}
      <optgroup label="Open games">${open}</optgroup>${rest ? `<optgroup label="Other games">${rest}</optgroup>` : ""}</select>`;
  }
  function paneShell(i, id, many) {
    const g = id && byId(id);
    return `<section class="gpane ${many && i === fpe() ? "focus" : ""}" data-pane="${i}" ${id ? `data-gid="${id}" id="gp-${id}" role="tabpanel" aria-labelledby="gt-${id}"` : `role="region" aria-label="Empty pane"`}>
      ${many ? `<div class="gphead">${pickerHtml(i, id)}${id ? `<button class="gtx" data-gtabclose="${id}" aria-label="Close ${esc(g ? tabLabel(g)[0] : id)}">×</button>` : ""}</div>` : ""}
      <div class="gpbody">${id ? "" : `<div class="empty">Pick a game from the list above.</div>`}</div></section>`;
  }
  function viewEl() {
    let el = $("gview");
    if (el) return el;
    el = document.createElement("div");
    el.id = "gview"; el.className = "gview"; el.hidden = true;
    el.innerHTML = `<div class="gtopbar" id="gbarview"></div><div class="gpanes" id="gpanes"></div>`;
    document.body.appendChild(el);
    el.addEventListener("click", onViewClick);
    el.addEventListener("change", e => { const s = e.target.closest("[data-gpick]"); if (s) assignPane(Number(s.dataset.gpick), s.value); });
    el.addEventListener("keydown", onTabKey);
    el.addEventListener("toggle", e => {
      const d = e.target, pane = d.closest && d.closest("[data-gid]");
      if (!d.dataset || !d.dataset.pk || !pane) return;
      const st = gstate(pane.dataset.gid); (st.keys || (st.keys = {}))[d.dataset.pk] = d.open;
    }, true);
    return el;
  }
  function onViewClick(e) {
    const t = e.target;
    if (t.closest("[data-gboard]")) { leaveGames(); return; }
    const x = t.closest("[data-gtabclose]"); if (x) { closeTab(x.dataset.gtabclose); return; }
    const tb = t.closest("[data-gtab]"); if (tb) { activate(tb.dataset.gtab); return; }
    const ly = t.closest("[data-glayout]");
    if (ly) { setLayout(Number(ly.dataset.glayout)); const b = document.querySelector(`[data-glayout="${effN()}"]`); if (b) b.focus({ preventScroll: true }); return; }
    const pane = t.closest("[data-pane]");
    if (pane) setFocus(Number(pane.dataset.pane));
    const id = pane && pane.dataset.gid;
    if (!id) return;
    const sub = t.closest("[data-gsub]");
    if (sub) { gstate(id).sub = sub.dataset.gsub; paneUpdate(id, true); syncHash(); return; }
    const pt = t.closest("[data-pteam]"); if (pt) { gstate(id).pteam = pt.dataset.pteam; paneUpdate(id, true); syncHash(); return; }
    if (t.closest("[data-gretry]")) loadGame(id);
  }
  function onTabKey(e) {
    const tb = e.target.closest && e.target.closest('[role="tab"]');
    if (!tb || e.altKey || e.ctrlKey || e.metaKey) return;
    const i = tabs.indexOf(tb.dataset.gtab);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    activate(tabs[(to + tabs.length) % tabs.length]);
  }
  function updateBar() {
    const bar = $("gbarview"); if (!bar) return;
    const fk = focusKey();
    bar.innerHTML = barHtml();
    if (fk) { const el = document.querySelector(fk); if (el) el.focus({ preventScroll: true }); }
  }
  function markPanes() {
    document.querySelectorAll("#gpanes .gpane").forEach(el => el.classList.toggle("focus", effN() > 1 && Number(el.dataset.pane) === fpe()));
  }
  // Selector for the control that has focus inside the game view, so a rebuild can hand focus back.
  function focusKey() {
    const a = document.activeElement;
    if (!a || !a.closest || !a.closest("#gview")) return "";
    for (const k of ["data-gpick", "data-gtab", "data-gtabclose", "data-glayout", "data-gsub", "data-pteam"]) if (a.hasAttribute(k)) return `[${k}="${a.getAttribute(k)}"]`;
    return "";
  }
  function renderView() {
    const el = viewEl();
    el.hidden = false;
    const memo = captureScroll();
    const n = effN(), many = n > 1;
    lastShape = viewShape();
    const fk = focusKey();
    const wrap = $("gpanes");
    wrap.className = `gpanes n${n}${panesStacked(window.innerWidth, n) ? " rows" : ""}`;
    wrap.innerHTML = shownIds().map((id, i) => paneShell(many ? i : fp, id, many)).join("");
    for (const k of Object.keys(paneHtmlCache)) delete paneHtmlCache[k];
    updateBar();
    shownIds().forEach(id => { if (id) { paneUpdate(id, true); ensureLoaded(id); } });
    restoreScroll(memo);
    if (fk) { const el2 = document.querySelector(fk); if (el2) el2.focus({ preventScroll: true }); }
    document.title = tabTitle();
  }
  const baseTitle = document.title;
  function tabTitle() {
    const g = byId(focusId() || "");
    return mode === "games" && g ? `${(g.away || {}).abbr || ""} ${g.neutral ? "vs" : "@"} ${(g.home || {}).abbr || ""} · ${baseTitle}` : baseTitle;
  }
  function captureScroll() {
    const out = {};
    document.querySelectorAll("#gpanes .gpane[data-gid]").forEach(p => {
      const b = p.querySelector(".gbody");
      out[p.dataset.gid] = { top: b ? b.scrollTop : 0, left: [...p.querySelectorAll(".pscroll")].map(s => s.scrollLeft) };
    });
    return out;
  }
  function restoreScroll(memo) {
    document.querySelectorAll("#gpanes .gpane[data-gid]").forEach(p => {
      const m = memo[p.dataset.gid]; if (!m) return;
      const b = p.querySelector(".gbody"); if (b) b.scrollTop = m.top;
      p.querySelectorAll(".pscroll").forEach((s, i) => { s.scrollLeft = m.left[i] || 0; });
    });
  }
  function paneUpdate(id, force) {
    const pane = document.getElementById("gp-" + id);
    if (!pane) return;
    const host = pane.querySelector(".gpbody");
    const html = sheetHtml(id);
    if (!force && paneHtmlCache[id] === html) return;
    paneHtmlCache[id] = html;
    const memo = captureScroll();
    const ae = document.activeElement;
    const keep = ae && host.contains(ae) ? (ae.hasAttribute("data-gsub") ? `[data-gsub="${ae.dataset.gsub}"]` : ae.hasAttribute("data-pteam") ? `[data-pteam="${ae.dataset.pteam}"]` : ae.classList.contains("pscroll") ? `.pscroll[aria-label="${ae.getAttribute("aria-label").replace(/"/g, "")}"]` : ae.tagName === "SUMMARY" && ae.parentElement.dataset.pk ? `details[data-pk="${ae.parentElement.dataset.pk}"] > summary` : "") : "";
    host.innerHTML = html;
    restoreScroll(memo);
    if (keep) { const b = host.querySelector(keep); if (b) b.focus({ preventScroll: true }); }
  }
  function refreshLabels() {
    document.querySelectorAll("#gbarview [data-gtab]").forEach(b => {
      const g = byId(b.dataset.gtab); if (!g) return;
      const [t, s] = tabLabel(g);
      const spans = b.querySelectorAll("span");
      if (spans[0] && spans[0].textContent !== t) spans[0].textContent = t;
      if (spans[1] && spans[1].textContent !== s) spans[1].textContent = s;
    });
  }
  async function loadGame(id) {
    const s = gstate(id);
    if (s.loading || liveStatus.fromFile) return;
    s.loading = true; paneUpdate(id);
    try {
      const res = await fetch("/api/game?id=" + id, { cache: "no-store" });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || "game failed");
      s.data = data; s.error = null; s.at = Date.now();
    } catch (err) {
      s.error = String(err.message || err);
    }
    s.loading = false;
    paneUpdate(id);
  }
  // Only games on screen load; a hidden tab keeps what it last had until it comes back.
  function ensureLoaded(id) {
    const g = byId(id), s = gstate(id);
    if (!g || !started(g) || s.loading) return;
    if (!s.data || (isLive(g) && Date.now() - (s.at || 0) > GAME_POLL_MS) || (isFinal(g) && s.data.state !== "post")) loadGame(id);
  }
  function pollGames() {
    if (mode !== "games") return;
    refreshLabels();
    shownIds().forEach(id => { if (!id) return; paneUpdate(id); ensureLoaded(id); });
    document.title = tabTitle();
  }
  function winprobSvg(wp, a, h) {
    const pts = (wp && wp.points) || [];
    if (pts.length < 2) return "";
    const W = 300, H = 80, x = i => (i * W / (pts.length - 1)).toFixed(1), y = v => (H - v * H / 100).toFixed(1);
    const last = pts[pts.length - 1];
    const lead = last >= 50 ? `${esc(h.abbr)} ${last}%` : `${esc(a.abbr)} ${100 - last}%`;
    // The SVG stretches to the sheet width, so quarter labels are HTML (SVG text would distort).
    const qs = wp.quarters || [];
    const ticks = qs.map(([, i]) => `<line x1="${x(i)}" x2="${x(i)}" y1="0" y2="${H}" class="wq"/>`).join("");
    const labels = qs.map(([q, i]) => `<span class="wt" style="left:${(100 * i / (pts.length - 1)).toFixed(1)}%">${q > 4 ? "OT" : "Q" + q}</span>`).join("");
    return `<div class="wp"><div class="wplab">ESPN win probability · ${lead}</div>
      <div class="wbox"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="ESPN win probability, ${lead}">
        <line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" class="wmid"/>${ticks}
        <polyline points="${pts.map((v, i) => `${x(i)},${y(v)}`).join(" ")}" class="wline"/>
      </svg>${labels}</div><div class="wpaxis"><span>${esc(a.abbr)} ↓</span><span>${esc(h.abbr)} ↑</span></div></div>`;
  }
  // One table per stat category: the player column stays put while the stat columns scroll sideways.
  function playersHtml(g, d, s) {
    const a = g.away || {}, h = g.home || {};
    const pb = d.playerBox;
    if (!pb || !pb.ready) return `<div class="empty">Player stats are not available yet.</div>`;
    const side = s.pteam === "home" ? "home" : "away", team = side === "home" ? h : a;
    const sw = `<div class="pteam" role="group" aria-label="Team">${[["away", a], ["home", h]].map(([k, t]) =>
      `<button class="fbtn ${side === k ? "active" : ""}" data-pteam="${k}" aria-pressed="${side === k}">${esc(t.name || t.abbr)}</button>`).join("")}</div>`;
    const cats = pb[side] || [];
    if (!cats.length) return sw + `<div class="empty">Player stats are not available yet.</div>`;
    return sw + cats.map(c => {
      const head = c.labels.map((l, i) => `<th scope="col" ${c.long[i] ? `abbr="${esc(c.long[i])}" title="${esc(c.long[i])}"` : ""}>${esc(l)}</th>`).join("");
      const rows = c.rows.map(r => `<tr><th scope="row" class="pname">${r.no ? `<span class="pno">${esc(r.no)}</span>` : ""}${esc(r.name)}${r.pos ? `<span class="ppos">${esc(r.pos)}</span>` : ""}</th>${c.labels.map((_, i) => `<td>${esc(r.stats[i])}</td>`).join("")}</tr>`).join("");
      const tot = (c.totals || []).length ? `<tr class="ptot"><th scope="row" class="pname">Team</th>${c.labels.map((_, i) => `<td>${esc(c.totals[i])}</td>`).join("")}</tr>` : "";
      const key = c.labels.map((l, i) => c.long[i] ? `<dt>${esc(l)}</dt><dd>${esc(c.long[i])}</dd>` : "").join("");
      return `<section class="pcat"><h3>${esc(c.title)} · ${esc(team.abbr || team.name)}</h3>
        <div class="pscroll" tabindex="0" role="region" aria-label="${esc(c.title)} stats, ${esc(team.name || team.abbr)}"><table class="ptab"><thead><tr><th scope="col" class="pname">Player</th>${head}</tr></thead><tbody>${rows}${tot}</tbody></table></div>
        ${Number(c.more) > 0 ? `<p class="pmore">Showing first ${c.rows.length} players</p>` : ""}
        ${key ? `<details class="pkey" data-pk="${esc(side + ":" + c.key)}"${s.keys && s.keys[side + ":" + c.key] ? " open" : ""}><summary>Column key</summary><dl>${key}</dl></details>` : ""}</section>`;
    }).join("");
  }
  function gameBody(g, d, s) {
    const a = g.away || {}, h = g.home || {};
    const nothing = `<div class="empty">Nothing yet.</div>`;
    const newestFirst = list => isLive(g) ? list.slice().reverse() : list;   // live: latest on top
    if (s.sub === "scoring") {
      const rows = newestFirst(d.scoring || []).map(p => `<div class="gplay">
        <div class="gq">Q${esc(p.period)} ${esc(p.clock)}<b>${esc(p.team)}</b></div>
        <div class="gtxt"><b>${esc(p.type)}</b> ${esc(p.text)}</div>
        <div class="gsc">${esc(a.abbr)} ${esc(p.away)} – ${esc(h.abbr)} ${esc(p.home)}</div></div>`).join("");
      return rows || nothing;
    }
    const allBtn = d.playerBox && d.playerBox.ready ? `<button class="abtn gall" data-gsub="players">All player stats ›</button>` : "";
    if (s.sub === "box") {
      if (!(d.box || []).length) return nothing + allBtn;
      return `<table class="gbox"><thead><tr><th></th><th>${esc(a.abbr)}</th><th>${esc(h.abbr)}</th></tr></thead><tbody>
        ${d.box.map(r => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td></tr>`).join("")}</tbody></table>${allBtn}`;
    }
    if (s.sub === "players") return playersHtml(g, d, s);
    if (s.sub === "leaders") {
      const col = (t, list) => `<div class="glead"><h3>${esc(t.name || t.abbr)}</h3>${(list || []).map(l =>
        `<div class="gl"><span>${esc(l.cat)}</span><b>${esc(l.name)}</b><div class="juice">${esc(l.line)}</div></div>`).join("") || nothing}</div>`;
      const L = d.leaders || {};
      return `<div class="gleads">${col(a, L.away)}${col(h, L.home)}</div>${allBtn}`;
    }
    const drives = newestFirst(d.drives || []);
    const cur = d.current && isLive(g) ? [Object.assign({ now: true }, d.current)] : [];
    const rows = [...cur, ...drives].map(r => `<div class="gdrive ${r.score ? "scored" : ""} ${r.now ? "now" : ""}">
      <div class="gq">Q${esc(r.period)}<b>${esc(r.team)}</b></div>
      <div class="gtxt"><b>${r.now ? "On the field" : esc(r.result)}</b> · from ${esc(r.start)}<div class="juice">${esc(r.desc)}</div></div></div>`).join("");
    return winprobSvg(d.winprob, a, h) + (rows || nothing);
  }
  // The whole sheet for one game: score head, section buttons, scrolling body.
  function sheetHtml(id) {
    const g = byId(id), s = gstate(id);
    if (!g) return `<div class="gbody"><div class="empty">That game isn't on this week's board.</div></div>`;
    const a = g.away || {}, h = g.home || {}, d = s.data;
    const ls = (d && d.linescores) || {};
    const n = Math.max((ls.away || []).length, (ls.home || []).length);
    const qs = Array.from({ length: n }, (_, i) => i < 4 ? `Q${i + 1}` : (n > 5 ? `${i - 3}OT` : "OT"));
    const line = n ? `<table class="glines"><thead><tr><th></th>${qs.map(q => `<th>${q}</th>`).join("")}<th>T</th></tr></thead><tbody>
      ${[[a, ls.away], [h, ls.home]].map(([t, v]) => `<tr><td>${esc(t.abbr)}</td>${qs.map((_, i) => `<td>${esc((v || [])[i] ?? "")}</td>`).join("")}<td><b>${esc(t.score || 0)}</b></td></tr>`).join("")}</tbody></table>` : "";
    const head = `<div class="ghead">
      <div class="gteams"><span>${rank(a)}${esc(a.name || a.abbr)} <b>${started(g) ? esc(a.score || 0) : ""}</b></span>
        <span>${rank(h)}${esc(h.name || h.abbr)} <b>${started(g) ? esc(h.score || 0) : ""}</b></span></div>
      <div class="gstat"><span class="livepill ${isFinal(g) ? "final" : isLive(g) ? "on" : ""}">${isFinal(g) ? "FINAL" : isLive(g) ? "LIVE" : "PRE"}</span>${isFinal(g) ? "" : esc(liveStatusText(g, isLive(g)) || fmtKick(g))}</div>${line}</div>`;
    if (!started(g)) {
      const where = [g.venue, [g.city, g.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ");
      return head + `<div class="gbody"><div class="empty">Game detail opens at kickoff (${esc(fmtKick(g))}).${where ? `<br />${esc(where)}` : ""}</div></div>`;
    }
    const tabsDef = [["scoring", "Scoring"], ["box", "Box"], ["players", "Players"], ["leaders", "Leaders"], ["drives", "Drives"]];
    const nav = `<div class="gsubs" role="group" aria-label="Game sections">${tabsDef.map(([k, label]) => `<button class="fbtn ${s.sub === k ? "active" : ""}" data-gsub="${k}" aria-pressed="${s.sub === k}">${label}</button>`).join("")}</div>`;
    let body;
    if (d) body = gameBody(g, d, s);
    else if (s.error) body = `<div class="empty">Couldn't load game detail. <button class="abtn" data-gretry>Retry</button></div>`;
    else body = `<div class="empty">Loading…</div>`;
    return head + nav + `<div class="gbody">${body}</div>`;
  }
  // Board strip: the open games, one click from the board.
  function renderGbar() {
    const el = $("gbar"); if (!el) return;
    el.hidden = !tabs.length;
    el.innerHTML = tabs.length ? `<span class="glab">Open games</span>${tabs.map(id => {
      const g = byId(id), t = g ? tabLabel(g)[0] : id;
      return `<span class="gchip"><button class="fbtn" data-open="${id}">${esc(t)}</button><button class="gtx" data-gtabclose="${id}" aria-label="Close ${esc(t)}">×</button></span>`;
    }).join("")}` : "";
  }
  document.addEventListener("keydown", e => {
    if (mode !== "games" || e.metaKey) return;
    const typing = e.target && e.target.closest && e.target.closest("input, textarea, select, [contenteditable]");
    if (e.key === "Escape" && !typing && !e.defaultPrevented) { e.preventDefault(); leaveGames(); return; }
    if (e.ctrlKey && e.key === "Tab") { e.preventDefault(); cycle(e.shiftKey ? -1 : 1); return; }
    if (!e.altKey) return;
    if (e.code === "BracketRight") { e.preventDefault(); cycle(1); }
    else if (e.code === "BracketLeft") { e.preventDefault(); cycle(-1); }
    else if (e.code === "KeyW") { e.preventDefault(); const f = focusId(); if (f) closeTab(f); }
    else if (/^Digit[1-4]$/.test(e.code)) { e.preventDefault(); setLayout(Number(e.code.slice(5))); }
  });
  const viewShape = () => effN() + (panesStacked(window.innerWidth, effN()) ? "r" : "c") + "|" + shownIds().join(",");
  window.addEventListener("resize", () => {
    if (mode !== "games") return;
    normalize();
    if (viewShape() !== lastShape) renderView(); else { updateBar(); markPanes(); }
  });
  // The iOS shell's Find Game command leaves the full-page game view first, since the search box lives on the board.
  window.cfbFindGame = () => {
    if (mode === "games") { fromBoard = false; history.replaceState(null, "", location.pathname + location.search + prevHash); showBoard(); }
    const q = $("q"); if (q) { window.scrollTo(0, 0); q.focus(); q.select(); }
  };
  function toggleStar(id) {
    if (stars.has(id)) stars.delete(id); else stars.add(id);
    localStorage.setItem(STAR_KEY, JSON.stringify([...stars]));
    render();
  }
  function filtered() {
    let list = games.filter(g => {
      if (day!=="all" && slateDay(g)!==day) return false;
      if (win!=="all" && windowOf(g)!==win) return false;
      if (group==="P4/P5" && g.group!=="P4/P5") return false;
      if (group==="G5" && g.group!=="G5") return false;
      if (["SEC","Big Ten","ACC","Big 12"].includes(group)) {
        const confs=[g.home&&g.home.conference, g.away&&g.away.conference];
        if (!confs.includes(group)) return false;
      }
      if (confOnly && !isConfGame(g)) return false;
      if (ranked) {
        const hr=g.home&&g.home.rank&&g.home.rank<30;
        const ar=g.away&&g.away.rank&&g.away.rank<30;
        if (!hr && !ar) return false;
      }
      if (rivalryOnly && !g.rivalry) return false;
      if (starredOnly && !stars.has(g.id)) return false;
      if (liveOnly && !isLive(g) && !isFinal(g)) return false;
      if (weatherOnly && !(g.flags&&g.flags.length) && g.impact_level==="CLEAR") return false;
      if (q) {
        const blob=[g.name,g.shortName,g.venue,g.city,g.state,...(g.networks||[]),g.home&&g.home.conference,g.away&&g.away.conference,g.rivalry,g.trophy,...(g.notes||[])].join(" ").toLowerCase();
        if (!blob.includes(q.toLowerCase())) return false;
      }
      return true;
    });
    list = list.slice().sort((a,b)=>{
      if (isLive(a) !== isLive(b)) return isLive(a) ? -1 : 1;
      if (sort==="total") return ((b.odds&&b.odds.total)||0)-((a.odds&&a.odds.total)||0);
      if (sort==="spread") return (b.spread_abs||0)-(a.spread_abs||0);
      if (sort==="temp") return (b.temp||-99)-(a.temp||-99);
      if (sort==="wind") return ((b.wx&&b.wx.wind)||0)-((a.wx&&a.wx.wind)||0);
      if (sort==="rain") return ((b.wx&&b.wx.pop)||0)-((a.wx&&a.wx.pop)||0);
      return timeKey(a).localeCompare(timeKey(b));
    });
    return list;
  }
  // Implied score is always prefixed "proj" so it cannot be read as points. Suppressed
  // once the game starts; the empty div stays because .trow is a four-column grid and
  // dropping it would misalign every started card against every pre-kick one.
  function implCell(v, hide) {
    if (v == null || hide) return `<div class="impl"></div>`;
    return `<div class="impl"><span class="proj">proj</span>${v}</div>`;
  }
  function liveStatusText(g, live) {
    const st = g.statusDetail || g.statusShort || "";
    return (live && g.clock && !st.includes(g.clock)) ? `${st} · ${g.clock}` : st;
  }
  function card(g) {
    const a=g.away||{}, h=g.home||{}, o=g.odds||{}, wx=g.wx||{}, impl=g.implied||{};
    const tv=esc((g.networks||g.broadcasts||[]).join(" / ") || "TBD");
    const flags=(g.flags||[]).map(f=>`<span class="flag ${flagClass(f)}">${f}</span>`).join("");
    const spreadHome=esc((o.home_spread&&o.home_spread.line)?`${h.abbr||"HOME"} ${o.home_spread.line}`:(o.details||"—"));
    const spreadJuice=esc(o.home_spread&&o.home_spread.odds?o.home_spread.odds:"");
    const openSp=esc(o.home_spread&&o.home_spread.open&&o.home_spread.open!==o.home_spread.line?`open ${o.home_spread.open}`:"");
    const wind=wx.wind!=null?`${Math.round(wx.wind)} mph ${g.wind_dir||""}`.trim():"—";
    const gust=wx.gusts!=null?` · gust ${Math.round(wx.gusts)}`:"";
    const venue=esc([g.venue,[g.city,g.state].filter(Boolean).join(", ")].filter(Boolean).join(" · "));
    const conf=esc([a.conference,h.conference].filter(Boolean).filter((v,i,arr)=>arr.indexOf(v)===i).join(" / "));
    const on=stars.has(g.id);
    const elev=g.elev_ft?` · ${g.elev_ft.toLocaleString()} ft`:"";
    const math=liveMath(g);
    const live = isLive(g);
    const done = isFinal(g);
    const showScore = live || done;
    const sit = g.situation || {};
    let liveRow = "";
    if (live || done) {
      const coverCls = math.coverState==="HOME COVER" ? "cover-home" : math.coverState==="AWAY COVER" ? "cover-away" : "cover-push";
      const totCls = math.totalState==="OVER" ? "cover-home" : math.totalState==="UNDER" ? "cover-away" : "cover-push";
      liveRow = `<div class="liverow">
        <div><span class="livepill ${done?"final":"on"}">${done?"FINAL":"LIVE"}</span> ${esc(liveStatusText(g, live))}</div>
        <div class="livemath">
          ${math.coverState?`<span class="${coverCls}">${math.coverState}${math.coverBy!=null?` ${math.coverBy>0?"+":""}${math.coverBy}`:""}</span>`:""}
          ${math.total!=null?`<span class="${totCls}">${math.combined} / ${math.total} · need ${math.overNeed} for OVER</span>`:""}
        </div>
        ${sit.text || sit.lastPlay ? `<div class="sit">${sit.isRedZone?"🔴 RZ · ":""}${esc(sit.text||"")}${sit.lastPlay?" · "+esc(sit.lastPlay):""}</div>`:""}
      </div>`;
    }
    return `<article class="card ${live?"is-live":""} ${done?"is-final":""}" data-gid="${esc(g.id)}" tabindex="0" aria-label="${esc(`${a.name||"TBD"} ${g.neutral?"vs":"at"} ${h.name||"TBD"}`)}">
      <div class="meta">
        <span>${esc(clockLabel(g))}${conf?" · "+conf:""}</span>
        <span><span class="tv">${tv}</span><button class="star ${on?"on":""}" data-star="${esc(g.id)}">${on?"★":"☆"}</button></span>
      </div>
      ${g.rivalry?`<div class="rival">🏆 ${esc(g.rivalry)}${g.trophy?`<span> · ${esc(g.trophy)}</span>`:""}</div>`:""}
      ${liveRow}
      <div class="teams">
        <div class="trow">
          <img src="${esc(a.logo||"")}" alt="" onerror="this.style.opacity=0" />
          <div class="name">${rank(a)}${esc(a.name||"TBD")}<span class="rec">${esc(a.record||"")}</span></div>
          ${implCell(impl.away, live || done)}
          <div class="score">${showScore ? esc(a.score||"0") : ""}</div>
        </div>
        <div class="trow">
          <img src="${esc(h.logo||"")}" alt="" onerror="this.style.opacity=0" />
          <div class="name">${rank(h)}${esc(h.name||"TBD")}<span class="rec">${esc(h.record||"")}</span></div>
          ${implCell(impl.home, live || done)}
          <div class="score">${showScore ? esc(h.score||"0") : ""}</div>
        </div>
      </div>
      <div class="venue"><b>${g.neutral?"Neutral · ":""}<a href="${mapsUrl(g)}" target="_blank" rel="noopener">${venue||"Venue TBD"}</a></b>${elev}${g.tickets?" · "+esc(g.tickets):""}</div>
      ${(g.notes&&g.notes[0])?`<div class="venue">${esc(g.notes[0])}</div>`:""}
      <div class="wx">
        <div class="cond"><span>${g.wx_emoji||""} ${esc(g.wx_label||"Weather")}</span><b>${g.temp!=null?Math.round(g.temp)+"°":"—"}F</b></div>
        <div><div class="mini">Wind</div><div class="val">${wind}${gust}</div></div>
        <div><div class="mini">Rain</div><div class="val">${wx.pop!=null?wx.pop+"%":"—"}</div></div>
        <div><div class="mini">Humidity</div><div class="val">${wx.humidity!=null?wx.humidity+"%":"—"}</div></div>
        <div class="note">${esc((g.impact_notes||[]).join(" · "))}</div>
      </div>
      <div class="odds">
        <div class="od"><div class="lab">Spread</div><div class="big">${spreadHome}</div><div class="juice">${spreadJuice}${openSp?" · "+openSp:""}</div></div>
        <div class="od"><div class="lab">Total</div><div class="big">${o.total!=null?o.total:"—"}</div><div class="juice">${esc(o.over&&o.over.odds?"o/u "+o.over.odds:"")}</div></div>
        <div class="od"><div class="lab">Moneyline</div><div class="big">${esc(h.abbr||"H")} ${esc(juice(o.home_ml))}</div><div class="juice">${esc(a.abbr||"A")} ${esc(juice(o.away_ml))}</div></div>
      </div>
      <div class="actions">
        <button class="abtn" data-open="${esc(g.id)}">Open game</button>
        <button class="abtn" data-copy="${esc(g.id)}">Copy post</button>
        <a class="abtn" href="${mapsUrl(g)}" target="_blank" rel="noopener">Maps</a>
        ${/^https:\/\//.test(g.gamecast||"")?`<a class="abtn" href="${esc(g.gamecast)}" target="_blank" rel="noopener">ESPN</a>`:`<span class="abtn">ESPN</span>`}
      </div>
      ${flags?`<div class="flags">${flags}</div>`:""}
    </article>`;
  }
  function linesSheet(list) {
    const showProj = list.some(g => !started(g));   // column goes once everything in view has kicked
    const cols = showProj ? 6 : 5;
    const rows = list.map(g=>{
      const a=g.away||{}, h=g.home||{}, o=g.odds||{}, impl=g.implied||{};
      const math=liveMath(g);
      // Cover/total state is live math; before kickoff it would grade a 0-0 score, so show the opener instead.
      // In the same team's terms as the posted line above it ("IU -7.5" / "open -9.5").
      const hs=o.home_spread||{}, openN=Number(hs.open);
      const favHome=(o.details||"").startsWith(`${h.abbr} `);
      const openV=Number.isFinite(openN)&&hs.open!==hs.line ? (favHome?openN:-openN) : null;
      const openSp=openV==null?"":`open ${openV>0?"+":""}${openV===0?"PK":openV}`;
      const kick=started(g)||day==="all" ? clockLabel(g) : fmtKick(g).replace(/^[A-Z][a-z]{2} /,"").replace(/ CT$/,"");
      const score = (isLive(g)||isFinal(g)) ? `${a.score||0}–${h.score||0}` : "";
      return `<tr>
        <td class="nw">${esc(kick)}<div class="juice">${esc((g.networks||[]).join("/"))}</div></td>
        <td><a class="glink" href="#game/${esc(g.id)}"><b>${esc(a.abbr||"")}</b> ${g.neutral?"vs":"@"} <b>${esc(h.abbr||"")}</b> ${esc(score)} ›</a><div class="juice">${esc([g.city,g.state].filter(Boolean).join(", "))}${g.rivalry?` · 🏆 ${esc(g.rivalry)}`:""}</div></td>
        <td>${esc(o.details||"—")}<div class="juice">${started(g) ? `${math.coverState||""} ${math.coverBy!=null?math.coverBy:""}` : openSp}</div></td>
        <td>${o.total!=null?o.total:"—"}<div class="juice">${started(g) && math.total!=null?`${math.combined} pts · ${math.overNeed} to over`:""}</div></td>
        ${showProj ? `<td class="nw">${(started(g) || impl.away==null) ? "—" : `${impl.away}–${impl.home}`}</td>` : ""}
        <td>${g.temp!=null?Math.round(g.temp)+"°":"—"} ${g.wx_emoji||""}<div class="juice">${(g.flags||[]).join(" · ")}</div></td>
      </tr>`;
    }).join("");
    return `<div class="section"><h2>Lines sheet · ${list.length}</h2>
      <div style="overflow-x:auto"><table>
        <thead><tr><th>Kick CT</th><th>Game</th><th>Spread</th><th>Total</th>${showProj?"<th>Proj</th>":""}<th>Wx</th></tr></thead>
        <tbody>${rows||`<tr><td colspan="${cols}">No games</td></tr>`}</tbody>
      </table></div>
      <div class="actions" style="padding:12px 0 0"><button class="abtn" id="csv">Download CSV</button></div>
    </div>`;
  }
  function tvBoard(list) {
    const map = {};
    list.forEach(g => {
      const nets = (g.networks&&g.networks.length)?g.networks:["Unlisted"];
      nets.forEach(n => { (map[n]=map[n]||[]).push(g); });
    });
    const order = ["ABC","NBC","CBS","FOX","ESPN","ESPNU","FS1","BTN","SEC Network","SECN+","ACC Network","ACCNX","CBSSN","TNT","CW","USA Net","ESPN+","Disney+","MW+","UConn+","ERADM","Unlisted"];
    const keys = [...new Set([...order.filter(k=>map[k]), ...Object.keys(map)])];
    return `<div class="section"><h2>By network</h2>${keys.map(n=>`
      <div class="netblock"><div class="t">${esc(n)} · ${map[n].length}</div>
        ${map[n].map(g=>`<div class="netgame"><b>${esc(g.shortName)}</b><span>${esc(`${fmtKick(g)} · ${[g.city,g.state].filter(Boolean).join(", ")} · ${g.odds&&g.odds.details?g.odds.details:""} · ${g.odds&&g.odds.total!=null?"o/u "+g.odds.total:""}`)}</span></div>`).join("")}
      </div>`).join("")}</div>`;
  }
  function blowoutBoard(list) {
    const big = list.filter(g=>g.blowout).sort((a,b)=>(b.spread_abs||0)-(a.spread_abs||0));
    return `<div class="section"><h2>Landslide board · spread 28+</h2>
      ${big.length?big.map(g=>{
        const o=g.odds||{}, impl=g.implied||{}, a=g.away||{}, h=g.home||{};
        const bits = [fmtKick(g), (g.networks||[]).join("/")];
        if (started(g)) bits.push(`${a.score||0}–${h.score||0} ${isFinal(g)?"FINAL":"LIVE"}`);
        else if (impl.away != null) bits.push(`proj ${impl.away}–${impl.home}`);
        bits.push(`total ${o.total??"—"}`);
        if (g.temp != null) bits.push(`${Math.round(g.temp)}°`);
        bits.push(`${g.city}, ${g.state}`);
        const tag = `a href="#game/${esc(g.id)}"`;
        return `<${tag} class="deskcard"><div class="t">${esc(g.shortName)} · ${esc(o.details||"")}</div>
          <div class="d">${esc(bits.filter(Boolean).join(" · "))}</div></${tag.split(" ")[0]}>`;
      }).join(""):`<div class="empty">No 28-point spreads in this filter.</div>`}
    </div>`;
  }
  function deskHtml(list) {
    // under_score is the directional part of the weather (wind/rain/cold). Heat scores
    // impact_score but not this, so hot games stay out of the desk and in the heat list
    // below. Fallback keeps a service-worker-cached snapshot rendering.
    const unders = list.filter(g => g.under_score != null
      ? g.under_score > 0
      : (g.impact_level==="UNDER" || g.impact_level==="WATCH"));
    const heat = list.filter(g => (g.flags||[]).some(f=>f.includes("HEAT")||f==="HOT")).sort((a,b)=>(b.temp||0)-(a.temp||0)).slice(0,5);
    // A game already in unders carries its elevation in impact_notes; list it once.
    const alt = list.filter(g => (g.flags||[]).includes("ALTITUDE") && !unders.includes(g));
    const indoor = list.filter(g=>g.indoor);
    const liveGames = list.filter(isLive);
    let html = "";
    if (liveGames.length) {
      html += `<h2>Live desk · ${liveGames.length}</h2><div class="desk-grid">`;
      liveGames.forEach(g => {
        const math = liveMath(g);
        const sit = g.situation || {};
        html += `<a class="deskcard" href="#game/${esc(g.id)}"><div class="t"><span class="tag heat">LIVE</span>${esc(g.shortName)} ${esc(g.away&&g.away.score||0)}–${esc(g.home&&g.home.score||0)} ›</div>
          <div class="d">${esc(liveStatusText(g, true))} · ${math.coverState||""} ${math.coverBy!=null?math.coverBy:""} · ${math.combined}/${math.total??"—"} total · ${esc(sit.text||sit.lastPlay||"")}</div></a>`;
      });
      html += `</div>`;
    }
    // Trophy games on the chosen day. With the Rivalry filter on, the cards below already are this list.
    const rivals = rivalryOnly ? [] : list.filter(g => g.rivalry);
    if (rivals.length) {
      html += `<h2>Rivalry desk · ${rivals.length}</h2><div class="desk-grid">`;
      rivals.slice(0, RIVAL_DESK_MAX).forEach(g => {
        const tag = `a href="#game/${esc(g.id)}"`;
        const score = started(g) ? ` ${esc(g.away&&g.away.score||0)}–${esc(g.home&&g.home.score||0)} ›` : "";
        const state = isFinal(g) ? "FINAL" : isLive(g) ? liveStatusText(g, true) : fmtKick(g);
        const bits = [g.trophy, state, (g.networks||[]).join("/")].filter(Boolean);
        html += `<${tag} class="deskcard"><div class="t"><span class="tag rival">🏆 ${esc(g.rivalry)}</span>${esc(g.shortName)}${score}</div>
          <div class="d">${esc(bits.join(" · "))}</div></${tag.split(" ")[0]}>`;
      });
      html += `</div>`;
      if (rivals.length > RIVAL_DESK_MAX) html += `<button class="fbtn deskmore" data-rivalry>All ${rivals.length} trophy games</button>`;
    }
    if (!unders.length && !heat.length && !alt.length && !liveGames.length) return html;
    html += `<h2>Weather / travel desk</h2><div class="desk-grid">`;
    unders.forEach(g => {
      html += `<div class="deskcard"><div class="t"><span class="tag ${g.impact_level==="UNDER"?"under":"watch"}">${g.impact_level}</span>${esc(g.shortName)}</div><div class="d">${esc((g.impact_notes||[]).join(" · "))} · total ${g.odds&&g.odds.total!=null?esc(g.odds.total):"n/a"}</div></div>`;
    });
    heat.forEach(g => {
      html += `<div class="deskcard"><div class="t"><span class="tag heat">HEAT ${Math.round(g.temp)}°</span>${esc(g.shortName)}</div><div class="d">${esc(`${g.city}, ${g.state} · ${fmtKick(g)}`)}</div></div>`;
    });
    alt.forEach(g => {
      html += `<div class="deskcard"><div class="t"><span class="tag alt">${g.elev_ft.toLocaleString()} ft</span>${esc(g.shortName)}</div><div class="d">${esc(`${g.city}, ${g.state} · ${fmtKick(g)}`)}</div></div>`;
    });
    html += `</div>`;
    if (indoor.length) html += `<div class="d" style="color:var(--muted);font-size:12px;margin-top:6px">${indoor.length} indoor site${indoor.length>1?"s":""} on this slate.</div>`;
    return html;
  }
  function downloadCsv(list) {
    const headers = ["kick_ct","away","home","venue","city","state","tv","spread","total","proj_away","proj_home","temp","wind","rain","flags","notes","rivalry","event"];
    const rows = list.map(g=>{
      const a=g.away||{}, h=g.home||{}, o=g.odds||{}, wx=g.wx||{}, impl=g.implied||{};
      const pa = started(g) ? "" : impl.away, ph = started(g) ? "" : impl.home;
      return [fmtKick(g), a.name, h.name, g.venue, g.city, g.state, (g.networks||[]).join("|"), o.details, o.total, pa, ph, g.temp, wx.wind, wx.pop, (g.flags||[]).join("|"), (g.impact_notes||[]).join("; "), g.rivalry, (g.notes||[]).join("; ")].map(v => `"${String(v??"").replaceAll('"','""')}"`).join(",");
    });
    const blob = new Blob([[headers.join(","),...rows].join("\n")], {type:"text/csv"});
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href=url; a.download=`cfb-gameday-${(DATA.week_label||"slate").toLowerCase().replace(/[^a-z0-9]+/g,"-")}.csv`; a.click();
    URL.revokeObjectURL(url);
  }
  function render() {
    const list = filtered();
    // The desk sits above the board; on Lines/TV/Blowouts it would push the chosen sheet off screen.
    $("desk").innerHTML = view === "cards" ? deskHtml(list) : "";
    let html = "";
    if (view==="lines") html = linesSheet(list);
    else if (view==="tv") html = tvBoard(list);
    else if (view==="blowouts") html = blowoutBoard(list);
    else html = `<div class="list cards">${list.map(card).join("")||emptyHtml()}</div>`;
    $("main").innerHTML = html;
    const heat = games.filter(g => (g.flags||[]).some(f=>f.includes("HEAT")||f==="HOT")).length;
    const liveCount = games.filter(isLive).length;
    $("stats").innerHTML = `
      <div class="stat"><b>${list.length}</b><span>Showing</span></div>
      <div class="stat"><b>${liveCount}</b><span>Live now</span></div>
      <div class="stat"><b>${list.filter(g=>g.blowout).length}</b><span>28+ spreads</span></div>
      <div class="stat"><b>${stars.size}</b><span>Starred</span></div>`;
    const when = liveStatus.last ? liveStatus.last.toLocaleTimeString([], {hour:"numeric", minute:"2-digit", second:"2-digit"}) : (DATA.generated_at||"");
    const mode = liveStatus.fromFile ? "FILE MODE — run server.py for live scores" : liveStatus.ok ? `LIVE ${when}` : (liveStatus.error ? `LIVE ERR ${liveStatus.error}` : `Snapshot ${when}`);
    $("updated").textContent = `${mode} · times in CT`;
    const csv = document.getElementById("csv");
    if (csv) csv.onclick = () => downloadCsv(list);
  }
  function pills() {
    $("days").innerHTML = days.map(d=>`<button class="fbtn ${d.id===day?"active":""}" data-day="${d.id}">${d.label}</button>`).join("");
    $("views").innerHTML = views.map(v=>`<button class="fbtn ${v.id===view?"active":""}" data-view="${v.id}">${v.label}</button>`).join("");
    $("windows").innerHTML = windows.map(w=>`<button class="fbtn ${w.id===win?"active":""}" data-win="${w.id}">${w.label}</button>`).join("");
    $("toggles").innerHTML = `
      <button class="fbtn ${group==="all"?"active":""}" data-group="all">All conf</button>
      <button class="fbtn ${group==="P4/P5"?"active":""}" data-group="P4/P5">P4</button>
      <button class="fbtn ${group==="G5"?"active":""}" data-group="G5">G5</button>
      <button class="fbtn ${group==="SEC"?"active":""}" data-group="SEC">SEC</button>
      <button class="fbtn ${group==="Big Ten"?"active":""}" data-group="Big Ten">Big Ten</button>
      <button class="fbtn ${group==="ACC"?"active":""}" data-group="ACC">ACC</button>
      <button class="fbtn ${group==="Big 12"?"active":""}" data-group="Big 12">Big 12</button>
      <button class="fbtn ${confOnly?"active":""}" id="confonly">Conf game</button>
      <button class="fbtn ${ranked?"active":""}" id="ranked">Ranked</button>
      ${hasRivalries || rivalryOnly ? `<button class="fbtn ${rivalryOnly?"active":""}" id="rivalonly">Rivalry</button>` : ""}
      <button class="fbtn ${starredOnly?"active":""}" id="starred">Starred</button>
      <button class="fbtn ${liveOnly?"active":""}" id="liveonly">Live</button>
      <button class="fbtn" id="refresh">Refresh</button>
      <button class="fbtn ${weatherOnly?"active":""}" id="wxonly">Weather</button>
      <select id="sort">
        <option value="time"${sort==="time"?" selected":""}>Sort: time</option>
        <option value="total"${sort==="total"?" selected":""}>Sort: total</option>
        <option value="spread"${sort==="spread"?" selected":""}>Sort: spread</option>
        <option value="temp"${sort==="temp"?" selected":""}>Sort: heat</option>
        <option value="wind"${sort==="wind"?" selected":""}>Sort: wind</option>
        <option value="rain"${sort==="rain"?" selected":""}>Sort: rain</option>
      </select>
      ${activeFilters()?`<button class="fbtn" data-reset>Reset</button>`:""}`;
    const n = activeFilters(), ft = $("ftoggle");
    ft.classList.toggle("active", n > 0);
    ft.classList.toggle("open", filtersOpen);
    ft.setAttribute("aria-expanded", String(filtersOpen));
    ft.innerHTML = `Filters${n ? ` <span class="fcount">${n}</span>` : ""}`;
    $("filters").hidden = !filtersOpen;
    $("days").onclick = e => { const b=e.target.closest("[data-day]"); if(!b)return; day=b.dataset.day; pills(); render(); };
    $("views").onclick = e => { const b=e.target.closest("[data-view]"); if(!b)return; view=b.dataset.view; pills(); render(); };
    $("windows").onclick = e => { const b=e.target.closest("[data-win]"); if(!b)return; win=b.dataset.win; pills(); render(); };
    $("toggles").onclick = e => {
      const g=e.target.closest("[data-group]"); if(g){ group=g.dataset.group; pills(); render(); }
    };
    $("confonly").onclick = () => { confOnly=!confOnly; pills(); render(); };
    $("ranked").onclick = () => { ranked=!ranked; pills(); render(); };
    if ($("rivalonly")) $("rivalonly").onclick = () => { rivalryOnly=!rivalryOnly; pills(); render(); };
    $("starred").onclick = () => { starredOnly=!starredOnly; pills(); render(); };
    $("liveonly").onclick = () => { liveOnly=!liveOnly; pills(); render(); };
    $("refresh").onclick = () => { pollLive(); };
    $("wxonly").onclick = () => { weatherOnly=!weatherOnly; pills(); render(); };
    $("sort").onchange = e => { sort=e.target.value; render(); };
  }
  $("q").addEventListener("input", e => { q=e.target.value; render(); });
  $("ftoggle").onclick = () => {
    filtersOpen = filtersPref = !filtersOpen;
    try { localStorage.setItem(FILTERS_KEY, filtersOpen ? "1" : "0"); } catch (e) {}
    pills();
  };
  document.addEventListener("click", e => {
    if (e.target.closest("#gview")) return;
    const x = e.target.closest("[data-gtabclose]"); if (x) { closeTab(x.dataset.gtabclose); return; }
    const op = e.target.closest("[data-open]"); if (op) { e.preventDefault(); openGame(op.dataset.open, true); return; }
    const lk = e.target.closest('a[href^="#game/"]');
    if (lk) { e.preventDefault(); openGame(lk.getAttribute("href").slice(6), true); return; }
    if (e.target.closest("[data-reset]")) { resetFilters(); return; }
    if (e.target.closest("[data-rivalry]")) { rivalryOnly = true; pills(); render(); window.scrollTo(0, 0); return; }
    const s=e.target.closest("[data-star]"); if(s){ toggleStar(s.dataset.star); return; }
    const c=e.target.closest("[data-copy]"); if(c){ const g=games.find(x=>x.id===c.dataset.copy); if(g) copyText(blurb(g), c); return; }
    const cd = e.target.closest("article.card[data-gid]");
    if (cd && !e.target.closest("a, button, select, input, label") && !String(window.getSelection()).trim()) openGame(cd.dataset.gid, true);
  });
  document.addEventListener("keydown", e => {
    const cd = e.target.closest && e.target.closest("article.card[data-gid]");
    if (cd && cd === e.target && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openGame(cd.dataset.gid, true); }
  });
  if (DATA.week_label && $("kicker")) $("kicker").textContent = DATA.week_label;
  // PWA: UI shell cached by sw.js; live data is never served from cache.
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
  const A2HS_KEY = "cfb_gameday_a2hs_dismissed";
  const iosSafari = /iphone|ipad|ipod/i.test(navigator.userAgent) && /safari/i.test(navigator.userAgent) && !/crios|fxios/i.test(navigator.userAgent);
  const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  if (iosSafari && !standalone && !window.cfbNative && !localStorage.getItem(A2HS_KEY) && $("a2hs")) {
    $("a2hs").hidden = false;
    $("a2hs-x").onclick = () => { localStorage.setItem(A2HS_KEY, "1"); $("a2hs").hidden = true; };
  }
  // In the iOS app, same-host footer links would replace the board in the web view (and its tabs stop working there); _blank hands them to Safari.
  if (window.cfbNative) document.querySelectorAll('footer a[href^="/"]').forEach(a => { a.target = "_blank"; a.rel = "noopener"; });
  function applyHash(e) {
    // e: reached by navigation, so Back closes the game view. Back to the hash it was opened from
    // only closes it; re-applying filters would scroll the board to the top.
    const gp = parseGameHash(location.hash);
    if (gp) { applyGameHash(gp, e); return; }
    if (mode === "games") { const back = location.hash === prevHash; fromBoard = false; showBoard(); if (back) return; }
    const f = hashFilters(location.hash);
    if (!f.known) return;
    liveOnly = f.liveOnly; starredOnly = f.starredOnly; view = f.view;
    // Sets, never clears: Rivalry is a filter chip, so switching app tabs keeps it like Ranked.
    // All days, since trophy games span Thanksgiving to Saturday in Rivalry Week.
    if (f.rivalryOnly) { rivalryOnly = true; day = "all"; }
    pills(); render();
    if (f.view !== "cards") { const m = $("main"); if (m) m.scrollIntoView({ block: "start" }); }
    else window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", applyHash);
  restoreTabs();
  applyHash();
  renderGbar();
  pills(); render();
  pollLive();
  setInterval(pollLive, 30000);
})();
