// Cloudflare Pages Function: GET /api/chiefs
// Fetches the Chiefs schedule + latest game summary from ESPN's public site API
// and returns one normalized JSON payload. No API key required.
// NOTE: normalize logic is intentionally duplicated in /app.js (the browser
// fallback path); a Pages Function runs in its own isolate and cannot import it.

const SCHEDULE_URL = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams/kc/schedule";
const SUMMARY_URL = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=";
const CDN_LOGO = "https://a.espncdn.com/i/teamlogos/nfl/500/";

const CORS = { "Access-Control-Allow-Origin": "*" };

function json(body, status, extra) {
  return new Response(JSON.stringify(body), {
    status: status,
    headers: Object.assign(
      { "Content-Type": "application/json; charset=utf-8" },
      CORS,
      extra || {}
    ),
  });
}

async function fetchJson(url, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, ms || 4000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { Accept: "application/json" },
      cf: { cacheTtl: 0, cacheEverything: false },
    });
    if (!res.ok) throw new Error("ESPN responded " + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function toNum(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === "object") v = v.value !== undefined ? v.value : v.displayValue;
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function comp0(ev) {
  return ev && Array.isArray(ev.competitions) && ev.competitions[0] ? ev.competitions[0] : null;
}

function stateOf(ev) {
  const c = comp0(ev);
  const t = c && c.status && c.status.type;
  if (!t) return "";
  if (t.state) return t.state;
  return t.completed ? "post" : "";
}

function isDone(ev) {
  const c = comp0(ev);
  const t = c && c.status && c.status.type;
  return !!(t && (t.completed || t.state === "post"));
}

function time(ev) {
  const n = Date.parse(ev && ev.date);
  return Number.isFinite(n) ? n : 0;
}

// 1) live game, else 2) most recent completed game, never a future game if either exists.
function pickGame(events) {
  const live = events.filter(function (e) { return stateOf(e) === "in"; })
    .sort(function (a, b) { return time(b) - time(a); });
  if (live.length) return live[0];
  const done = events.filter(isDone).sort(function (a, b) { return time(b) - time(a); });
  return done.length ? done[0] : null;
}

function recordOf(c) {
  const list = c && Array.isArray(c.record) ? c.record : [];
  const total = list.find(function (r) { return r && r.type === "total"; }) || list[0];
  if (!total) return "";
  return String(total.displayValue || total.summary || "");
}

function lineOf(c) {
  const list = c && Array.isArray(c.linescores) ? c.linescores : [];
  return list.map(function (l) { return toNum(l && (l.displayValue !== undefined ? l.displayValue : l.value)); });
}

function buildSide(a, b) {
  const ta = (a && a.team) || {};
  const tb = (b && b.team) || {};
  const abbr = String(tb.abbreviation || ta.abbreviation || "").toUpperCase();
  const display = tb.displayName || ta.displayName || abbr;
  const last = String(display).split(" ").pop();
  const logo =
    (tb.logos && tb.logos[0] && tb.logos[0].href) ||
    (ta.logos && ta.logos[0] && ta.logos[0].href) ||
    ta.logo || tb.logo ||
    (abbr ? CDN_LOGO + abbr.toLowerCase() + ".png" : "");
  const winner = b && typeof b.winner === "boolean" ? b.winner : (a && typeof a.winner === "boolean" ? a.winner : null);
  const sumScore = b ? toNum(b.score) : null;
  const ls = lineOf(b);
  return {
    id: String(tb.id || ta.id || ""),
    name: ta.nickname || tb.nickname || tb.name || ta.name || last,
    displayName: display,
    abbreviation: abbr,
    record: recordOf(b) || recordOf(a),
    logo: logo,
    score: sumScore !== null ? sumScore : toNum(a && a.score),
    homeAway: (b && b.homeAway) || (a && a.homeAway) || "",
    winner: winner,
    linescores: ls,
  };
}

function isChiefs(c) {
  const t = (c && c.team) || {};
  return t.abbreviation === "KC" || String(t.id) === "12";
}

function periodLabels(n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(i < 4 ? String(i + 1) : i === 4 ? "OT" : "OT" + (i - 3));
  return out;
}

function compactGame(ev) {
  const c = comp0(ev);
  if (!c || !Array.isArray(c.competitors)) return null;
  const me = c.competitors.find(isChiefs);
  const opp = c.competitors.find(function (x) { return !isChiefs(x); });
  if (!me || !opp) return null;
  const a = toNum(me.score);
  const b = toNum(opp.score);
  const done = isDone(ev);
  let result = null;
  if (done) {
    if (a !== null && b !== null) result = a > b ? "W" : a < b ? "L" : "T";
    else if (typeof me.winner === "boolean") result = me.winner ? "W" : "L";
  }
  const ot = opp.team || {};
  const abbr = String(ot.abbreviation || "").toUpperCase();
  const t = c.status && c.status.type;
  return {
    id: String(ev.id || ""),
    date: ev.date || "",
    shortName: ev.shortName || ev.name || "",
    state: stateOf(ev),
    status: (t && (t.shortDetail || t.detail || t.description)) || "",
    homeAway: me.homeAway || "",
    opponent: {
      abbreviation: abbr,
      name: ot.nickname || ot.name || ot.displayName || abbr,
      logo: (ot.logos && ot.logos[0] && ot.logos[0].href) || ot.logo || (abbr ? CDN_LOGO + abbr.toLowerCase() + ".png" : ""),
    },
    chiefsScore: a,
    oppScore: b,
    result: result,
  };
}

function buildRecent(events) {
  const sorted = events.slice().sort(function (a, b) { return time(a) - time(b); });
  const done = sorted.filter(isDone).slice(-5);
  const live = sorted.filter(function (e) { return stateOf(e) === "in"; });
  const next = sorted.filter(function (e) { return !isDone(e) && stateOf(e) !== "in"; }).slice(0, 1);
  return next.concat(live, done.reverse()).map(compactGame).filter(Boolean);
}

function periodText(period, clock) {
  const p = Number(period) || 0;
  const label = p > 4 ? "OT" : p > 0 ? "Q" + p : "";
  return (label + " " + (clock || "")).trim();
}

function normalize(schedule, summary) {
  const team = (schedule && schedule.team) || {};
  const events = Array.isArray(schedule && schedule.events) ? schedule.events : [];
  if (!events.length) throw new Error("No events in schedule");
  const game = pickGame(events);
  const base = {
    source: "espn",
    fetchedAt: new Date().toISOString(),
    league: "NFL",
    standingSummary: team.standingSummary || "",
    seasonRecord: team.recordSummary || "",
    recentGames: buildRecent(events),
  };

  if (!game) {
    const next = events.slice().sort(function (a, b) { return time(a) - time(b); })
      .find(function (e) { return !isDone(e); });
    const c = comp0(next);
    if (!c) throw new Error("No usable game");
    const me = c.competitors.find(isChiefs);
    const op = c.competitors.find(function (x) { return !isChiefs(x); });
    const chiefs = buildSide(me, null);
    const opponent = buildSide(op, null);
    return Object.assign(base, {
      eventId: String(next.id || ""),
      didChiefsLose: false,
      verdict: "WAIT",
      subline: "Chiefs have not played their next game yet",
      date: next.date || "",
      status: (c.status && c.status.type && (c.status.type.shortDetail || c.status.type.detail)) || "Scheduled",
      statusState: "pre",
      isLive: false,
      isCompleted: false,
      period: 0,
      displayClock: "",
      chiefs: chiefs,
      opponent: opponent,
      periods: periodLabels(4),
    });
  }

  const c = comp0(game);
  const sc = (c && c.competitors) || [];
  const sumComp = summary && summary.header && Array.isArray(summary.header.competitions) && summary.header.competitions[0];
  const sum = (sumComp && sumComp.competitors) || [];
  const find = function (arr, wantKc) { return arr.find(function (x) { return isChiefs(x) === wantKc; }); };
  const chiefs = buildSide(find(sc, true), find(sum, true));
  const opponent = buildSide(find(sc, false), find(sum, false));
  if (!chiefs.abbreviation) chiefs.abbreviation = "KC";
  if (!chiefs.logo) chiefs.logo = CDN_LOGO + "kc.png";
  if (!chiefs.displayName) chiefs.displayName = "Kansas City Chiefs";
  if (chiefs.name === "Chiefs" || !chiefs.name) chiefs.name = "Chiefs";
  if (!chiefs.id) chiefs.id = String(team.id || "12");

  const status = (sumComp && sumComp.status) || (c && c.status) || {};
  const type = status.type || (c && c.status && c.status.type) || {};
  const live = type.state === "in";
  const completed = !!(type.completed || type.state === "post");
  const period = Number(status.period) || 0;
  const clock = status.displayClock || "";

  const n = Math.max(4, chiefs.linescores.length, opponent.linescores.length);
  while (chiefs.linescores.length < n) chiefs.linescores.push(null);
  while (opponent.linescores.length < n) opponent.linescores.push(null);

  const cs = chiefs.score;
  const os = opponent.score;
  const opn = opponent.name;
  const scoreText = (cs !== null ? cs : "–") + "–" + (os !== null ? os : "–");
  let verdict;
  let subline;
  let lost = false;
  if (live) {
    verdict = "LIVE";
    subline = "Chiefs vs the " + opn + ", " + scoreText + (periodText(period, clock) ? " · " + periodText(period, clock) : "");
  } else {
    let outcome = null;
    if (cs !== null && os !== null) outcome = cs > os ? "W" : cs < os ? "L" : "T";
    else if (typeof chiefs.winner === "boolean") outcome = chiefs.winner ? "W" : "L";
    if (outcome === "L") { verdict = "YES"; lost = true; subline = "Chiefs lost to the " + opn + ", " + scoreText; }
    else if (outcome === "W") { verdict = "NO"; subline = "Chiefs beat the " + opn + ", " + scoreText; }
    else { verdict = "TIE"; subline = "Chiefs tied the " + opn + ", " + scoreText; }
  }

  return Object.assign(base, {
    eventId: String(game.id || ""),
    didChiefsLose: lost,
    verdict: verdict,
    subline: subline,
    date: game.date || "",
    status: type.shortDetail || type.detail || type.description || (completed ? "Final" : ""),
    statusState: type.state || (completed ? "post" : ""),
    isLive: live,
    isCompleted: completed,
    period: period,
    displayClock: clock,
    chiefs: chiefs,
    opponent: opponent,
    periods: periodLabels(n),
  });
}

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

async function fetchJsonRetry(url, ms, attempts) {
  let last;
  const n = attempts || 2;
  for (let i = 0; i < n; i++) {
    try {
      return await fetchJson(url, ms);
    } catch (err) {
      last = err;
      if (i < n - 1) await sleep(250);
    }
  }
  throw last;
}

const FRESH_MS = 60 * 1000;
const STALE_TTL_SECONDS = 86400;
const CACHE_REQUEST = new Request("https://didthechiefslose.com/__internal/api/chiefs");

function fallbackData() {
  return {
    source: "fallback",
    fetchedAt: new Date().toISOString(),
    eventId: "401873082",
    didChiefsLose: true,
    verdict: "YES",
    subline: "Chiefs lost to the Bills, 10–13",
    league: "NFL",
    date: "2026-11-27T01:20Z",
    status: "Final",
    statusState: "post",
    isLive: false,
    isCompleted: true,
    period: 4,
    displayClock: "0:00",
    standingSummary: "2nd in AFC West",
    seasonRecord: "8-3",
    recentGames: [{
      id: "401873082", date: "2026-11-27T01:20Z", shortName: "KC @ BUF", state: "post", status: "Final",
      homeAway: "away",
      opponent: { abbreviation: "BUF", name: "Bills", logo: CDN_LOGO + "buf.png" },
      chiefsScore: 10, oppScore: 13, result: "L"
    }],
    chiefs: {
      id: "12", name: "Chiefs", displayName: "Kansas City Chiefs", abbreviation: "KC", record: "8-3",
      logo: CDN_LOGO + "kc.png", score: 10, homeAway: "away", winner: false, linescores: [0, 3, 7, 0]
    },
    opponent: {
      id: "2", name: "Bills", displayName: "Buffalo Bills", abbreviation: "BUF", record: "10-1",
      logo: CDN_LOGO + "buf.png", score: 13, homeAway: "home", winner: true, linescores: [0, 7, 0, 6]
    },
    periods: ["1", "2", "3", "4"],
    stale: true,
  };
}

async function readCache() {
  try {
    const hit = await caches.default.match(CACHE_REQUEST);
    if (!hit) return null;
    const body = await hit.json();
    if (!body || !body.verdict) return null;
    const fetchedAt = Date.parse(body.fetchedAt || "") || 0;
    return { body: body, age: Date.now() - fetchedAt };
  } catch (e) {
    return null;
  }
}

async function writeCache(body, waitUntil) {
  try {
    const stored = Object.assign({}, body);
    delete stored.stale;
    const res = new Response(JSON.stringify(stored), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=" + STALE_TTL_SECONDS,
        "X-Fetched-At": stored.fetchedAt || new Date().toISOString(),
      },
    });
    const put = caches.default.put(CACHE_REQUEST, res);
    if (waitUntil) waitUntil(put);
    else await put;
  } catch (e) {
    // ignore cache write failures
  }
}

function ok(body, extra) {
  return json(body, 200, Object.assign({
    "Cache-Control": "public, max-age=30, s-maxage=30, stale-while-revalidate=60",
  }, extra || {}));
}

async function staleOrFallback() {
  const cached = await readCache();
  if (cached && cached.body) {
    return ok(Object.assign({}, cached.body, { stale: true }), {
      "Cache-Control": "public, max-age=15, s-maxage=15",
    });
  }
  return ok(fallbackData(), { "Cache-Control": "public, max-age=15, s-maxage=15" });
}

async function handle(context) {
  const waitUntil = context && context.waitUntil ? context.waitUntil.bind(context) : null;
  const cached = await readCache();
  if (cached && cached.body && cached.age >= 0 && cached.age < FRESH_MS) {
    return ok(cached.body);
  }

  try {
    const schedule = await fetchJsonRetry(SCHEDULE_URL, 4000, 2);
    const events = Array.isArray(schedule && schedule.events) ? schedule.events : [];
    const game = pickGame(events);
    let summary = null;
    if (game && game.id) {
      try {
        summary = await fetchJson(SUMMARY_URL + encodeURIComponent(game.id), 3000);
      } catch (e) {
        summary = null;
      }
    }
    const body = normalize(schedule, summary);
    await writeCache(body, waitUntil);
    return ok(body);
  } catch (err) {
    if (cached && cached.body) {
      return ok(Object.assign({}, cached.body, { stale: true }), {
        "Cache-Control": "public, max-age=15, s-maxage=15",
      });
    }
    return ok(fallbackData(), { "Cache-Control": "public, max-age=15, s-maxage=15" });
  }
}

export async function onRequestGet(context) {
  try {
    return await handle(context);
  } catch (err) {
    try {
      return await staleOrFallback();
    } catch (e) {
      return new Response(JSON.stringify({ error: "Unable to load Chiefs data" }), {
        status: 503,
        headers: Object.assign({ "Content-Type": "application/json; charset=utf-8" }, CORS),
      });
    }
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: Object.assign({ "Access-Control-Allow-Methods": "GET, OPTIONS" }, CORS),
  });
}
