(function () {
  "use strict";

  var API_URL = "/api/chiefs";
  var SCHEDULE_URL = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams/kc/schedule";
  var SUMMARY_URL = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=";
  var CDN_LOGO = "https://a.espncdn.com/i/teamlogos/nfl/500/";
  var FOLLOW_KEY = "dtcl:following";
  var TABS = [
    { id: "overview", label: "Overview", title: "Overview" },
    { id: "games", label: "Games", title: "Games" },
    { id: "standings", label: "Standings", title: "Standings" },
    { id: "roster", label: "Roster", title: "Roster" }
  ];

  var state = {
    data: null,
    via: "",          // "api" | "direct" | "fallback"
    tab: "games",
    following: false,
    menuOpen: false,
    shareOpen: false,
    loading: false
  };

  var appEl = null;
  var toastEl = null;
  var toastTimer = 0;
  var pollTimer = 0;

  /* ---------- helpers ---------- */

  function esc(v) {
    return String(v === null || v === undefined ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function fmtRecord(r) {
    if (!r) return "";
    return "(" + String(r).replace(/\s*-\s*/g, " - ") + ")";
  }

  function show(n) { return n === null || n === undefined ? "–" : String(n); }

  function periodText(period, clock) {
    var p = Number(period) || 0;
    var label = p > 4 ? "OT" : p > 0 ? "Q" + p : "";
    return (label + " " + (clock || "")).trim();
  }

  function dayStart(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); }

  function relDate(iso) {
    var d = new Date(iso);
    if (!iso || isNaN(d.getTime())) return "";
    var diff = Math.round((dayStart(new Date()) - dayStart(d)) / 86400000);
    if (diff === 0) return "Today";
    if (diff === 1) return "Yesterday";
    try {
      return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
    } catch (e) {
      return d.toDateString();
    }
  }

  function timeLabel(iso) {
    var d = new Date(iso);
    if (!iso || isNaN(d.getTime())) return "";
    try { return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }); } catch (e) { return ""; }
  }

  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove("show"); }, 2200);
  }

  function fetchJson(url, ms) {
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, ms || 8000) : 0;
    return fetch(url, { signal: ctrl ? ctrl.signal : undefined })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (body) { clearTimeout(timer); return body; },
        function (err) { clearTimeout(timer); throw err; });
  }

  /* ---------- ESPN normalization (mirrors functions/api/chiefs.js) ---------- */

  function toNum(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === "object") v = v.value !== undefined ? v.value : v.displayValue;
    if (v === null || v === undefined || v === "") return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }

  function comp0(ev) {
    return ev && Array.isArray(ev.competitions) && ev.competitions[0] ? ev.competitions[0] : null;
  }

  function stateOf(ev) {
    var c = comp0(ev);
    var t = c && c.status && c.status.type;
    if (!t) return "";
    return t.state || (t.completed ? "post" : "");
  }

  function isDone(ev) {
    var c = comp0(ev);
    var t = c && c.status && c.status.type;
    return !!(t && (t.completed || t.state === "post"));
  }

  function time(ev) {
    var n = Date.parse(ev && ev.date);
    return isFinite(n) ? n : 0;
  }

  function pickGame(events) {
    var live = events.filter(function (e) { return stateOf(e) === "in"; })
      .sort(function (a, b) { return time(b) - time(a); });
    if (live.length) return live[0];
    var done = events.filter(isDone).sort(function (a, b) { return time(b) - time(a); });
    return done.length ? done[0] : null;
  }

  function recordOf(c) {
    var list = c && Array.isArray(c.record) ? c.record : [];
    var total = list.filter(function (r) { return r && r.type === "total"; })[0] || list[0];
    if (!total) return "";
    return String(total.displayValue || total.summary || "");
  }

  function lineOf(c) {
    var list = c && Array.isArray(c.linescores) ? c.linescores : [];
    return list.map(function (l) {
      return toNum(l && (l.displayValue !== undefined ? l.displayValue : l.value));
    });
  }

  function isChiefs(c) {
    var t = (c && c.team) || {};
    return t.abbreviation === "KC" || String(t.id) === "12";
  }

  function buildSide(a, b) {
    var ta = (a && a.team) || {};
    var tb = (b && b.team) || {};
    var abbr = String(tb.abbreviation || ta.abbreviation || "").toUpperCase();
    var display = tb.displayName || ta.displayName || abbr;
    var last = String(display).split(" ").pop();
    var logo = (tb.logos && tb.logos[0] && tb.logos[0].href) ||
      (ta.logos && ta.logos[0] && ta.logos[0].href) ||
      ta.logo || tb.logo || (abbr ? CDN_LOGO + abbr.toLowerCase() + ".png" : "");
    var winner = b && typeof b.winner === "boolean" ? b.winner : (a && typeof a.winner === "boolean" ? a.winner : null);
    var sumScore = b ? toNum(b.score) : null;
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
      linescores: lineOf(b)
    };
  }

  function periodLabels(n) {
    var out = [];
    for (var i = 0; i < n; i++) out.push(i < 4 ? String(i + 1) : i === 4 ? "OT" : "OT" + (i - 3));
    return out;
  }

  function compactGame(ev) {
    var c = comp0(ev);
    if (!c || !Array.isArray(c.competitors)) return null;
    var me = c.competitors.filter(isChiefs)[0];
    var opp = c.competitors.filter(function (x) { return !isChiefs(x); })[0];
    if (!me || !opp) return null;
    var a = toNum(me.score);
    var b = toNum(opp.score);
    var result = null;
    if (isDone(ev)) {
      if (a !== null && b !== null) result = a > b ? "W" : a < b ? "L" : "T";
      else if (typeof me.winner === "boolean") result = me.winner ? "W" : "L";
    }
    var ot = opp.team || {};
    var abbr = String(ot.abbreviation || "").toUpperCase();
    var t = c.status && c.status.type;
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
        logo: (ot.logos && ot.logos[0] && ot.logos[0].href) || ot.logo || (abbr ? CDN_LOGO + abbr.toLowerCase() + ".png" : "")
      },
      chiefsScore: a,
      oppScore: b,
      result: result
    };
  }

  function buildRecent(events) {
    var sorted = events.slice().sort(function (a, b) { return time(a) - time(b); });
    var done = sorted.filter(isDone).slice(-5);
    var live = sorted.filter(function (e) { return stateOf(e) === "in"; });
    var next = sorted.filter(function (e) { return !isDone(e) && stateOf(e) !== "in"; }).slice(0, 1);
    return next.concat(live, done.reverse()).map(compactGame).filter(Boolean);
  }

  // Throws if there is no live/completed game (caller then uses the fallback).
  function normalize(schedule, summary) {
    var team = (schedule && schedule.team) || {};
    var events = Array.isArray(schedule && schedule.events) ? schedule.events : [];
    var game = pickGame(events);
    if (!game) throw new Error("No live or completed game");

    var c = comp0(game);
    var sc = (c && c.competitors) || [];
    var sumComp = summary && summary.header && Array.isArray(summary.header.competitions) && summary.header.competitions[0];
    var sum = (sumComp && sumComp.competitors) || [];
    function find(arr, wantKc) { return arr.filter(function (x) { return isChiefs(x) === wantKc; })[0]; }
    var chiefs = buildSide(find(sc, true), find(sum, true));
    var opponent = buildSide(find(sc, false), find(sum, false));
    if (!chiefs.abbreviation) chiefs.abbreviation = "KC";
    if (!chiefs.logo) chiefs.logo = CDN_LOGO + "kc.png";
    if (!chiefs.displayName) chiefs.displayName = "Kansas City Chiefs";
    if (!chiefs.name) chiefs.name = "Chiefs";
    if (!chiefs.id) chiefs.id = String(team.id || "12");

    var status = (sumComp && sumComp.status) || (c && c.status) || {};
    var type = status.type || (c && c.status && c.status.type) || {};
    var live = type.state === "in";
    var completed = !!(type.completed || type.state === "post");
    var period = Number(status.period) || 0;
    var clock = status.displayClock || "";

    var n = Math.max(4, chiefs.linescores.length, opponent.linescores.length);
    while (chiefs.linescores.length < n) chiefs.linescores.push(null);
    while (opponent.linescores.length < n) opponent.linescores.push(null);

    var cs = chiefs.score;
    var os = opponent.score;
    var scoreText = show(cs) + "–" + show(os);
    var verdict;
    var subline;
    var lost = false;
    if (live) {
      var pt = periodText(period, clock);
      verdict = "LIVE";
      subline = "Chiefs vs the " + opponent.name + ", " + scoreText + (pt ? " · " + pt : "");
    } else {
      var outcome = null;
      if (cs !== null && os !== null) outcome = cs > os ? "W" : cs < os ? "L" : "T";
      else if (typeof chiefs.winner === "boolean") outcome = chiefs.winner ? "W" : "L";
      if (outcome === "L") { verdict = "YES"; lost = true; subline = "Chiefs lost to the " + opponent.name + ", " + scoreText; }
      else if (outcome === "W") { verdict = "NO"; subline = "Chiefs beat the " + opponent.name + ", " + scoreText; }
      else { verdict = "TIE"; subline = "Chiefs tied the " + opponent.name + ", " + scoreText; }
    }

    return {
      source: "espn",
      fetchedAt: new Date().toISOString(),
      eventId: String(game.id || ""),
      didChiefsLose: lost,
      verdict: verdict,
      subline: subline,
      league: "NFL",
      date: game.date || "",
      status: type.shortDetail || type.detail || type.description || (completed ? "Final" : ""),
      statusState: type.state || (completed ? "post" : ""),
      isLive: live,
      isCompleted: completed,
      period: period,
      displayClock: clock,
      standingSummary: team.standingSummary || "",
      seasonRecord: team.recordSummary || "",
      chiefs: chiefs,
      opponent: opponent,
      periods: periodLabels(n),
      recentGames: buildRecent(events)
    };
  }

  /* ---------- data loading ---------- */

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
      chiefs: {
        id: "12", name: "Chiefs", displayName: "Kansas City Chiefs", abbreviation: "KC", record: "8-3",
        logo: CDN_LOGO + "kc.png", score: 10, homeAway: "away", winner: false, linescores: [0, 3, 7, 0]
      },
      opponent: {
        id: "2", name: "Bills", displayName: "Buffalo Bills", abbreviation: "BUF", record: "10-1",
        logo: CDN_LOGO + "buf.png", score: 13, homeAway: "home", winner: true, linescores: [0, 7, 0, 6]
      },
      periods: ["1", "2", "3", "4"],
      recentGames: [{
        id: "401873082", date: "2026-11-27T01:20Z", shortName: "KC @ BUF", state: "post", status: "Final",
        homeAway: "away",
        opponent: { abbreviation: "BUF", name: "Bills", logo: CDN_LOGO + "buf.png" },
        chiefsScore: 10, oppScore: 13, result: "L"
      }]
    };
  }

  function validPayload(p) {
    return !!(p && typeof p === "object" && p.chiefs && p.opponent && p.verdict && Array.isArray(p.periods));
  }

  function loadFromEspn() {
    return fetchJson(SCHEDULE_URL, 8000).then(function (schedule) {
      var events = Array.isArray(schedule && schedule.events) ? schedule.events : [];
      var game = pickGame(events);
      if (!game || !game.id) throw new Error("No live or completed game");
      return fetchJson(SUMMARY_URL + encodeURIComponent(game.id), 8000)
        .catch(function () { return null; })
        .then(function (summary) { return normalize(schedule, summary); });
    });
  }

  function load() {
    return fetchJson(API_URL, 8000)
      .then(function (p) {
        if (!validPayload(p)) throw new Error("Bad payload");
        var via = p.source === "fallback" ? "fallback" : "api";
        return { data: p, via: via };
      })
      .catch(function () {
        return loadFromEspn().then(function (p) { return { data: p, via: "direct" }; });
      })
      .catch(function () {
        return { data: fallbackData(), via: "fallback" };
      });
  }

  function refresh(manual) {
    if (state.loading) return;
    state.loading = true;
    render();
    load().then(function (res) {
      var hadLive = state.data && state.via !== "fallback";
      if (res.via === "fallback" && hadLive) {
        if (manual) toast("Couldn't refresh. Showing the last result.");
      } else {
        state.data = res.data;
        state.via = res.via;
        if (manual) toast(res.via === "fallback" ? "ESPN unreachable. Showing saved result." : "Score updated");
      }
      state.loading = false;
      appEl.setAttribute("aria-busy", "false");
      render();
      schedulePoll();
    });
  }

  function schedulePoll() {
    clearTimeout(pollTimer);
    if (state.data && state.data.isLive && state.via !== "fallback") {
      pollTimer = setTimeout(function () { refresh(false); }, 30000);
    }
  }

  /* ---------- logos ---------- */

  function fallbackLogo(abbr, name, size) {
    var s = size || 46;
    var a = String(abbr || "").toUpperCase();
    var head = '<svg class="logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="' + s +
      '" height="' + s + '" role="img" aria-label="' + esc(name || a || "Team") + ' logo">';
    if (a === "KC") {
      return head + '<circle cx="24" cy="24" r="23" fill="#e31837"/>' +
        '<path d="M9 27 L38 9 L31 39 L24 31 Z" fill="#fff"/>' +
        '<path d="M24 31 L38 9 L19 22 Z" fill="#ffb81c"/></svg>';
    }
    if (a === "BUF") {
      return head + '<circle cx="24" cy="24" r="23" fill="#00338d"/>' +
        '<path d="M8 28 C8 20 14 15 21 16 C24 12 30 12 33 16 L40 14 L37 20 C38 26 34 32 28 32 L28 38 L24 38 L23 32 L17 32 L15 38 L11 38 L12 31 C9 31 8 29 8 28 Z" fill="#c60c30"/>' +
        '<circle cx="30" cy="21" r="1.6" fill="#fff"/></svg>';
    }
    var letter = (a || String(name || "?")).charAt(0).toUpperCase();
    return head + '<circle cx="24" cy="24" r="23" fill="#4a4a50"/>' +
      '<text x="24" y="31" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="22" font-weight="700" fill="#fff">' +
      esc(letter) + '</text></svg>';
  }

  function logoHtml(url, abbr, name, size) {
    if (!url) return fallbackLogo(abbr, name, size);
    return '<img src="' + esc(url) + '" alt="' + esc(name) + ' logo" width="' + size + '" height="' + size +
      '" decoding="async" data-abbr="' + esc(abbr) + '" data-name="' + esc(name) + '" data-size="' + size + '">';
  }


  function teamSide(d) {
    return d ? d.chiefs : null;
  }

  function canonicalUrl() {
    var el = document.querySelector('link[rel="canonical"]');
    if (el && el.href) return el.href;
    return "https://didthechiefslose.com/";
  }

  function shareTitle() {
    return "Did the Chiefs lose?";
  }

  function shareText() {
    var d = state.data;
    var v = String((d && d.verdict) || "").toUpperCase();
    var line = shareTitle() + (v ? " " + v : "");
    if (!d) return line;
    var me = teamSide(d) || {};
    var opp = d.opponent || {};
    var ms = me.score;
    var os = opp.score;
    if (ms === null || ms === undefined || os === null || os === undefined) return line;
    var meName = me.name || "Chiefs";
    var oppName = opp.name || "Opponent";
    var scores = (v === "YES")
      ? (oppName + " " + os + ", " + meName + " " + ms)
      : (meName + " " + ms + ", " + oppName + " " + os);
    return line + ". " + scores;
  }

  function shareMessage() {
    return shareText() + " " + canonicalUrl();
  }

  function shareIcon() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l3.5 3.5-1.4 1.4L13 6.8V14h-2V6.8L9.9 7.9 8.5 6.5 12 3zM5 12v7h14v-7h2v9H3v-9h2z"/></svg>';
  }

  function shareItemIcon(name) {
    var icons = {
      copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h10a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zm0 2v12h10V8H8zM4 4h10v2H6v12H4V4z"/></svg>',
      x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.7 10.3 21 3h-2.3l-5.2 6-3.9-6H3.2l6.6 10.1L3 21h2.3l5.6-6.5 4.2 6.5H21l-6.3-10.7zm-1.9 2.2-.7-1-5.2-7.4h2.2l4.2 6 0.7 1 5.4 7.7h-2.2l-4.4-6.3z"/></svg>',
      facebook: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 9h3V6h-3c-2.2 0-4 1.8-4 4v2H8v3h2v7h3v-7h3l1-3h-4v-2c0-.6.4-1 1-1z"/></svg>',
      reddit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 10.2c.8 0 1.5.7 1.5 1.5 0 .6-.4 1.2-.9 1.4.1.4.2.8.2 1.3 0 2.4-2.6 4.3-5.8 4.3S6 16.8 6 14.4c0-.5.1-.9.2-1.3-.5-.2-.9-.8-.9-1.4 0-.8.7-1.5 1.5-1.5.4 0 .8.2 1.1.5 1-.6 2.2-1 3.5-1.1l.7-3.2 2.3.5c.2.7.8 1.2 1.6 1.2.9 0 1.6-.7 1.6-1.6S16.8 5 15.9 5c-.6 0-1.2.4-1.4 1l-2.7-.6-.8 3.8c1.3.1 2.6.5 3.6 1.1.3-.3.7-.5 1.1-.5zM9.8 13.2c0 .6.5 1.1 1.1 1.1s1.1-.5 1.1-1.1-.5-1.1-1.1-1.1-1.1.5-1.1 1.1zm4.4 2.7c.6-.4.8-1 .8-1.2h-1.3c0 .1-.2.4-.6.6-.3.2-.7.3-1.1.3s-.8-.1-1.1-.3c-.4-.2-.6-.5-.6-.6H8.9c0 .2.2.8.8 1.2.5.4 1.1.6 1.8.6s1.3-.2 1.8-.6zm.1-1.6c.6 0 1.1-.5 1.1-1.1s-.5-1.1-1.1-1.1-1.1.5-1.1 1.1.5 1.1 1.1 1.1z"/></svg>',
      sms: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></svg>',
      whatsapp: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 0 0-7.8 13.5L3 21l4.7-1.2A9 9 0 1 0 12 3zm5 12.2c-.2.6-1.2 1.1-1.7 1.1-.4 0-.9.2-3-1-2.6-1.4-4.2-4.2-4.4-4.4-.2-.2-1.3-1.7-1.3-3.2 0-1.5.8-2.2 1.1-2.5.3-.3.6-.3.8-.3h.6c.2 0 .4 0 .6.5.2.6.7 2 .8 2.1.1.2.1.3 0 .5l-.3.5c-.1.2-.3.3-.2.5.3.6.9 1.4 1.7 2.1.9.8 1.8 1.2 2.2 1.4.2.1.4.1.5-.1l.6-.7c.2-.2.3-.2.6-.1l1.7.8c.3.1.4.2.5.3.1.4 0 1.1-.2 1.7z"/></svg>',
      email: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18v12H3V6zm9 6 8-5H4l8 5zm0 2L4 9v8h16V9l-8 5z"/></svg>'
    };
    return icons[name] || "";
  }

  function shareSheetHtml() {
    if (!state.shareOpen) return "";
    var url = encodeURIComponent(canonicalUrl());
    var text = encodeURIComponent(shareText());
    var msg = encodeURIComponent(shareMessage());
    var title = encodeURIComponent(shareTitle());
    function item(action, href, icon, label, extra) {
      if (href) {
        var external = href.indexOf("http") === 0;
        return '<a class="share-item" href="' + href + '"' +
          (external ? ' target="_blank" rel="noopener noreferrer"' : '') +
          ' aria-label="' + esc(label) + '"' + (extra || "") + '>' +
          shareItemIcon(icon) + '<span>' + esc(label) + '</span></a>';
      }
      return '<button type="button" class="share-item" data-action="' + action + '" data-fid="' + action + '" aria-label="' + esc(label) + '">' +
        shareItemIcon(icon) + '<span>' + esc(label) + '</span></button>';
    }
    return '<div class="share-backdrop" data-action="share-close" tabindex="-1"></div>' +
      '<div class="share-sheet" role="dialog" aria-modal="true" aria-labelledby="share-sheet-title">' +
        '<p id="share-sheet-title" class="share-sheet-title">Share this result</p>' +
        '<div class="share-list">' +
          item("copy", "", "copy", "Copy link") +
          item("", "https://twitter.com/intent/tweet?text=" + text + "&url=" + url, "x", "Share on X") +
          item("", "https://www.facebook.com/sharer/sharer.php?u=" + url, "facebook", "Share on Facebook") +
          item("", "https://www.reddit.com/submit?url=" + url + "&title=" + text, "reddit", "Share on Reddit") +
          item("", "sms:?&body=" + msg, "sms", "Share via SMS") +
          item("", "https://wa.me/?text=" + msg, "whatsapp", "Share on WhatsApp") +
          item("", "mailto:?subject=" + title + "&body=" + msg, "email", "Share by email") +
        "</div>" +
        '<button type="button" class="share-cancel" data-action="share-close" data-fid="share-close">Cancel</button>' +
      "</div>";
  }

  function shareHtml() {
    return '<div class="share-wrap">' +
      '<button type="button" class="share-btn" data-action="share" data-fid="share" aria-haspopup="dialog" aria-expanded="' +
      !!state.shareOpen + '" aria-label="Share this result">' +
      shareIcon() + "<span>Share</span></button>" +
      shareSheetHtml() +
      "</div>";
  }

  function openShareFallback() {
    state.menuOpen = false;
    state.shareOpen = true;
    render();
    var sheet = appEl.querySelector(".share-sheet");
    if (sheet && sheet.focus) {
      var first = sheet.querySelector("button, a");
      if (first && first.focus) first.focus();
    }
  }

  function closeShare() {
    if (!state.shareOpen) return;
    state.shareOpen = false;
    render();
    var btn = appEl.querySelector('[data-fid="share"]');
    if (btn && btn.focus) btn.focus({ preventScroll: true });
  }

  function startShare() {
    var data = { title: shareTitle(), text: shareText(), url: canonicalUrl() };
    if (typeof navigator.share === "function") {
      navigator.share(data).then(function () {}, function (err) {
        if (err && err.name === "AbortError") return;
        openShareFallback();
      });
      return;
    }
    openShareFallback();
  }

  /* ---------- rendering ---------- */

  function sideHtml(t) {
    return '<div class="side">' + logoHtml(t.logo, t.abbreviation, t.displayName || t.name, 46) +
      '<div class="side-name">' + esc(t.name) + '</div>' +
      '<div class="side-rec">' + esc(fmtRecord(t.record)) + '</div></div>';
  }

  function cardHtml(d) {
    var rel = relDate(d.date);
    var left = [d.league || "NFL", rel].filter(Boolean).join(" · ");
    var right = d.isLive ? periodText(d.period, d.displayClock) || d.status : (d.status || "");
    if (d.verdict === "WAIT" && d.date) right = right || timeLabel(d.date);
    var labels = Array.isArray(d.periods) && d.periods.length ? d.periods : ["1", "2", "3", "4"];

    var head = '<th scope="col">Team</th>' + labels.map(function (p) {
      return '<th scope="col">' + esc(p) + '</th>';
    }).join("") + '<th scope="col" class="total">T</th>';

    function row(t) {
      var cells = labels.map(function (_, i) {
        return '<td>' + esc(show(t.linescores && t.linescores[i])) + '</td>';
      }).join("");
      return '<tr><th scope="row" class="rowhead" style="font-weight:500;color:inherit;text-align:left">' +
        esc(t.abbreviation) + '</th>' + cells + '<td class="total">' + esc(show(t.score)) + '</td></tr>';
    }

    return '<article class="card" aria-label="Latest game scoreboard">' +
      '<div class="card-top"><span>' + esc(left) + '</span><span>' + esc(right) + '</span></div>' +
      '<div class="matchup">' + sideHtml(d.chiefs) +
      '<div class="score" aria-label="Score ' + esc(show(d.chiefs.score)) + ' to ' + esc(show(d.opponent.score)) + '">' +
      '<span>' + esc(show(d.chiefs.score)) + '</span><span class="dash">-</span><span>' + esc(show(d.opponent.score)) + '</span></div>' +
      sideHtml(d.opponent) + '</div>' +
      '<hr class="divider">' +
      '<table class="line-table"><thead><tr>' + head + '</tr></thead><tbody>' + row(d.chiefs) + row(d.opponent) + '</tbody></table>' +
      '</article>';
  }

  function footHtml() {
    var d = state.data;
    var t = timeLabel(d.fetchedAt);
    var msg;
    if (state.via === "fallback") msg = "Saved result · couldn't reach ESPN";
    else if (d.stale) msg = "Last known result from ESPN" + (t ? " · updated " + t : "");
    else msg = "Live from ESPN" + (t ? " · updated " + t : "");
    return '<div class="card-foot"><span>' + esc(msg) + '</span>' +
      '<button type="button" class="refresh" data-action="refresh" data-fid="refresh"' + (state.loading ? " disabled" : "") + '>' +
      (state.loading ? "Refreshing…" : "Refresh") + '</button></div>';
  }

  function recentHtml(d) {
    var list = Array.isArray(d.recentGames) ? d.recentGames : [];
    if (!list.length) return "";
    var items = list.map(function (g) {
      var o = g.opponent || {};
      var score = g.chiefsScore !== null && g.chiefsScore !== undefined && g.oppScore !== null && g.oppScore !== undefined
        ? g.chiefsScore + " - " + g.oppScore : (timeLabel(g.date) || "");
      var res = g.result ? '<span class="res res-' + esc(g.result) + '">' + esc(g.result) + '</span>' : "";
      return '<li>' + logoHtml(o.logo, o.abbreviation, o.name || o.abbreviation, 24) +
        '<span class="opp">' + (g.homeAway === "away" ? "at " : "vs ") + esc(o.name || o.abbreviation) + '</span>' +
        '<span class="when">' + esc(relDate(g.date)) + '</span>' +
        '<span>' + esc(score) + '</span>' + res + '</li>';
    }).join("");
    return '<h3 class="recent-title">Recent and upcoming</h3><ul class="recent">' + items + '</ul>';
  }

  function tabExtraHtml(d) {
    if (state.tab === "overview") {
      return '<div class="panel"><dl class="facts">' +
        '<dt>Record</dt><dd>' + esc(fmtRecord(d.seasonRecord || d.chiefs.record) || "Not available") + '</dd>' +
        '<dt>Standing</dt><dd>' + esc(d.standingSummary || "Not available") + '</dd>' +
        '<dt>Latest game</dt><dd>' + esc(d.subline) + '</dd></dl></div>';
    }
    if (state.tab === "standings") {
      return '<div class="panel"><dl class="facts">' +
        '<dt>Standing</dt><dd>' + esc(d.standingSummary || "Not available") + '</dd>' +
        '<dt>Record</dt><dd>' + esc(fmtRecord(d.seasonRecord || d.chiefs.record) || "Not available") + '</dd></dl>' +
        '<p style="margin-top:10px">Full league tables are not shown here. ' +
        '<button type="button" class="link-btn" data-action="tab" data-tab="games" data-fid="to-games">Latest game</button> is below.</p></div>';
    }
    if (state.tab === "roster") {
      return '<div class="panel"><p>Roster is not listed on this page. This site only tracks the latest result.</p></div>';
    }
    return "";
  }

  function render() {
    if (!appEl) return;
    var d = state.data;
    if (!d) {
      appEl.innerHTML = '<p class="loading">Checking the score…</p>';
      return;
    }
    var active = document.activeElement;
    var focusId = active && active.getAttribute ? active.getAttribute("data-fid") : null;

    var v = String(d.verdict || "").toUpperCase();
    var vcls = "verdict verdict-" + v.toLowerCase();
    var dot = v === "LIVE" ? '<span class="live-dot" aria-hidden="true"></span>' : "";
    var tab = TABS.filter(function (t) { return t.id === state.tab; })[0] || TABS[1];

    var tabs = TABS.map(function (t) {
      var sel = t.id === state.tab;
      return '<button type="button" role="tab" class="tab" id="tab-' + t.id + '" aria-selected="' + sel +
        '" aria-controls="panel" tabindex="' + (sel ? 0 : -1) + '" data-action="tab" data-tab="' + t.id +
        '" data-fid="tab-' + t.id + '">' + esc(t.label) + '</button>';
    }).join("");

    var menu = state.menuOpen
      ? '<div class="menu" role="menu"><button type="button" role="menuitem" data-action="menu-refresh" data-fid="m1">Refresh score</button></div>'
      : "";

    appEl.innerHTML =
      '<section class="hero" aria-live="polite">' +
        '<p class="' + vcls + '" role="status">' + dot + esc(v) + '</p>' +
        '<p class="subline">' + esc(d.subline) + '</p>' +
        shareHtml() +
        '</section>' +
      '<section aria-label="Team">' +
        '<div class="team-head"><div><h2 class="team-name">Kansas City Chiefs</h2><p class="team-sub">Football team</p></div>' +
        '<div class="team-actions">' +
          '<button type="button" class="icon-btn" aria-label="More options" aria-haspopup="menu" aria-expanded="' + state.menuOpen +
          '" data-action="menu" data-fid="menu"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg></button>' +
          '<button type="button" class="follow" aria-pressed="' + state.following + '" data-action="follow" data-fid="follow">' +
          (state.following ? "Following" : "Follow") + '</button></div>' + menu + '</div>' +
        '<div class="tabs" role="tablist" aria-label="Team sections">' + tabs + '</div>' +
        '<h2 class="section-title">' + esc(tab.title) + '</h2>' +
        '<div id="panel" role="tabpanel" aria-labelledby="tab-' + tab.id + '">' +
          tabExtraHtml(d) + cardHtml(d) + footHtml() +
          (state.tab === "games" ? recentHtml(d) : "") +
        '</div></section>';

    if (focusId) {
      var el = appEl.querySelector('[data-fid="' + focusId + '"]');
      if (el && el.focus) el.focus({ preventScroll: true });
    }
  }

  /* ---------- events ---------- */

  function setTab(id) {
    if (!TABS.some(function (t) { return t.id === id; })) return;
    state.tab = id;
    state.menuOpen = false;
    render();
  }

  function copyLink() {
    var url = canonicalUrl();
    function done(ok) {
      toast(ok ? "Copied!" : "Couldn't copy the link");
      if (ok) {
        var label = appEl && appEl.querySelector('[data-action="copy"] span');
        if (label) label.textContent = "Copied!";
      }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () { done(true); }, function () { done(false); });
    } else {
      done(false);
    }
  }

  function onClick(e) {
    var btn = e.target && e.target.closest ? e.target.closest("[data-action]") : null;
    if (!btn || !appEl.contains(btn)) return;
    var action = btn.getAttribute("data-action");
    if (action === "tab") {
      setTab(btn.getAttribute("data-tab"));
    } else if (action === "follow") {
      state.following = !state.following;
      try { localStorage.setItem(FOLLOW_KEY, state.following ? "1" : "0"); } catch (err) { /* storage unavailable */ }
      render();
    } else if (action === "menu") {
      state.menuOpen = !state.menuOpen;
      render();
    } else if (action === "menu-refresh") {
      state.menuOpen = false;
      refresh(true);
    } else if (action === "copy") {
      copyLink();
    } else if (action === "share") {
      state.menuOpen = false;
      if (state.shareOpen) closeShare();
      else startShare();
    } else if (action === "share-close") {
      closeShare();
    } else if (action === "refresh") {
      refresh(true);
    }
  }

  function onKeydown(e) {
    if (e.key === "Escape" && state.shareOpen) {
      closeShare();
      return;
    }
    if (e.key === "Escape" && state.menuOpen) {
      state.menuOpen = false;
      state.focusMenu = true;
      render();
      var m = appEl.querySelector('[data-fid="menu"]');
      if (m) m.focus();
      return;
    }
    var t = e.target;
    if (!t || !t.getAttribute || t.getAttribute("role") !== "tab") return;
    var idx = TABS.map(function (x) { return x.id; }).indexOf(state.tab);
    var next = -1;
    if (e.key === "ArrowRight") next = (idx + 1) % TABS.length;
    else if (e.key === "ArrowLeft") next = (idx + TABS.length - 1) % TABS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = TABS.length - 1;
    if (next >= 0) {
      e.preventDefault();
      setTab(TABS[next].id);
      var el = document.getElementById("tab-" + TABS[next].id);
      if (el) el.focus();
    }
  }

  function onImgError(e) {
    var img = e.target;
    if (!img || img.tagName !== "IMG" || !img.hasAttribute("data-abbr")) return;
    var svg = fallbackLogo(img.getAttribute("data-abbr"), img.getAttribute("data-name"), Number(img.getAttribute("data-size")) || 46);
    img.insertAdjacentHTML("afterend", svg);
    if (img.parentNode) img.parentNode.removeChild(img);
  }

  function init() {
    appEl = document.getElementById("app");
    toastEl = document.getElementById("toast");
    if (!appEl) return;
    try { state.following = localStorage.getItem(FOLLOW_KEY) === "1"; } catch (e) { state.following = false; }

    appEl.addEventListener("click", onClick);
    appEl.addEventListener("error", onImgError, true);
    document.addEventListener("keydown", onKeydown);
    document.addEventListener("click", function (e) {
      var t = e.target;
      if (state.menuOpen && !(t.closest && t.closest(".menu, [data-action='menu']"))) {
        state.menuOpen = false;
        render();
      }
      if (state.shareOpen && !(t.closest && t.closest(".share-sheet, [data-action='share']"))) {
        closeShare();
      }
    });

    refresh(false);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
