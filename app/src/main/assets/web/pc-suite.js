/* UltraStalker Web — Full PC Parity Bridge (v6)
   Runs ONLY on Web / Mobile (never inside Electron PC where window.US_APP is already set).
   Activates ALL 10 Windows PC modules (Royal Cinema UI, Portals Lounge, API Keys Studio,
   Direct TMDB/Fanart Title Logos, Online Subtitles, Cards/Continue Watching, Info Card,
   Adult Filter, Next Episode, Sleep Timer, Aspect Ratio) directly in the browser. */
(function () {
  "use strict";
  // If running inside Electron PC app, server.js already handles everything — do nothing!
  if (window.US_APP) return;

  const html = document.documentElement;
  html.classList.add("us-app", "us-web");
  window.US_APP = { version: "1.0.0-web", web: true };

  // Restore theme immediately (shared key with Windows PC: us-desk-theme)
  try {
    const saved = localStorage.getItem("us-desk-theme") || localStorage.getItem("us-mobile-theme") || "emerald";
    const theme = (saved === "obsidian" || saved === "sapphire") ? saved : "emerald";
    html.dataset.usTheme = theme;
    html.setAttribute("data-us-theme", theme);
  } catch (_) {
    html.dataset.usTheme = "emerald";
    html.setAttribute("data-us-theme", "emerald");
  }

  /* === 1. API Keys Storage (100% compatible with PC receiver-keys.js) === */
  const KEYS_STORE = "us_api_keys_v1";
  const KNOWN_KEYS = [
    "TMDB_API_KEY", "TMDB_READ_TOKEN", "TMDB_API_TOKEN",
    "FANART_API_KEY", "FANART_CLIENT_KEY", "FANART_PERSONAL_KEY",
    "SUBDL_API_KEY", "SUBSOURCE_API_KEY"
  ];

  function loadKeys() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEYS_STORE) || "{}");
      return (raw && typeof raw === "object") ? raw : {};
    } catch (_) { return {}; }
  }

  function saveKeys(incoming, replace) {
    const cur = replace ? {} : loadKeys();
    for (const [k, v] of Object.entries(incoming || {})) {
      const ku = String(k || "").trim().toUpperCase();
      const vv = String(v || "").trim();
      if (KNOWN_KEYS.includes(ku)) {
        if (vv) cur[ku] = vv.slice(0, 4096);
        else delete cur[ku];
      }
    }
    try {
      localStorage.setItem(KEYS_STORE, JSON.stringify(cur));
      localStorage.setItem("us_api_keys_conf", exportConfText(cur));
    } catch (_) {}
    window.usWebKeys = cur;
    return status(cur);
  }

  function clearKeys() {
    try {
      localStorage.removeItem(KEYS_STORE);
      localStorage.removeItem("us_api_keys_conf");
    } catch (_) {}
    window.usWebKeys = {};
    return status({});
  }

  function parseApiKeysConf(text) {
    const out = {};
    for (const raw of String(text || "").split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#") || line.startsWith(";")) continue;
      const eq = line.indexOf("=");
      if (eq < 1) continue;
      const key = line.slice(0, eq).trim().replace(/^export\s+/i, "").toUpperCase();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1).trim();
      }
      if (KNOWN_KEYS.includes(key) && val) out[key] = val.slice(0, 4096);
    }
    return out;
  }

  function exportConfText(k) {
    const src = k || loadKeys();
    return KNOWN_KEYS.filter((n) => src[n]).map((n) => n + "=" + src[n]).join("\n") + (Object.keys(src).length ? "\n" : "");
  }

  function maskKey(v) {
    const s = String(v || "").trim();
    if (!s) return "";
    if (s.length <= 8) return "••••";
    return s.slice(0, 4) + "…" + s.slice(-4);
  }

  function status(k) {
    const src = k || loadKeys();
    const tmdbVal = src.TMDB_READ_TOKEN || src.TMDB_API_TOKEN || src.TMDB_API_KEY || "";
    const fanartVal = src.FANART_API_KEY || src.FANART_CLIENT_KEY || src.FANART_PERSONAL_KEY || "";
    const subdlVal = src.SUBDL_API_KEY || "";
    const subsourceVal = src.SUBSOURCE_API_KEY || "";
    return {
      tmdb: !!tmdbVal,
      fanart: !!fanartVal,
      subdl: !!subdlVal,
      subsource: !!subsourceVal,
      any: !!(tmdbVal || fanartVal || subdlVal || subsourceVal),
      keys: { tmdb: !!tmdbVal, fanart: !!fanartVal, subdl: !!subdlVal, subsource: !!subsourceVal },
      previews: {
        tmdb: maskKey(tmdbVal),
        fanart: maskKey(fanartVal),
        subdl: maskKey(subdlVal),
        subsource: maskKey(subsourceVal)
      }
    };
  }

  window.usWebKeys = loadKeys();

  /* === 2. In-Memory WebVTT Subtitle Store & Converter === */
  const vttStore = new Map();
  function srtToVtt(raw) {
    const txt = String(raw || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    if (/^\s*WEBVTT/i.test(txt)) return txt;
    return "WEBVTT\n\n" + txt.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
  }

  /* === 3. Browser Fetch Bridge for /__api/* === */
  const origFetch = window.fetch.bind(window);
  function jsonResp(obj, code) {
    return new Response(JSON.stringify(obj), {
      status: code || 200,
      headers: { "Content-Type": "application/json; charset=utf-8" }
    });
  }

  async function handleFanart(url) {
    const k = loadKeys();
    const media = url.searchParams.get("media") || "movie";
    const tmdb = url.searchParams.get("tmdb") || "";
    const tvdb = url.searchParams.get("tvdb") || "";
    const lang = (url.searchParams.get("lang") || "en").toLowerCase();
    const mt = (media === "tv" || media === "series") ? "tv" : "movie";

    // Try TMDB official images logo first if TMDB key is available (fast + CORS-friendly!)
    const tmdbToken = k.TMDB_READ_TOKEN || k.TMDB_API_TOKEN || "";
    const tmdbKey = k.TMDB_API_KEY || "";
    if (tmdb && (tmdbToken || tmdbKey)) {
      try {
        const ep = `https://api.themoviedb.org/3/${mt}/${encodeURIComponent(tmdb)}/images` + (tmdbKey && !tmdbToken ? `?api_key=${encodeURIComponent(tmdbKey)}` : "");
        const hdrs = tmdbToken ? { Authorization: "Bearer " + tmdbToken, Accept: "application/json" } : { Accept: "application/json" };
        const r = await origFetch(ep, { headers: hdrs });
        if (r.ok) {
          const j = await r.json();
          const logos = Array.isArray(j.logos) ? j.logos : [];
          const pick = logos.find((l) => l.iso_639_1 === lang) || logos.find((l) => l.iso_639_1 === "en") || logos[0];
          if (pick && pick.file_path) {
            return { ok: true, logo: "https://image.tmdb.org/t/p/w500" + pick.file_path, source: "tmdb" };
          }
        }
      } catch (_) {}
    }

    // Try Fanart.tv direct
    const fKey = k.FANART_API_KEY || "";
    const fClient = k.FANART_CLIENT_KEY || k.FANART_PERSONAL_KEY || "";
    if (fKey || fClient) {
      try {
        let ident = mt === "tv" ? tvdb : tmdb;
        if (mt === "tv" && !ident && tmdb && (tmdbToken || tmdbKey)) {
          const ep = `https://api.themoviedb.org/3/tv/${encodeURIComponent(tmdb)}/external_ids` + (tmdbKey && !tmdbToken ? `?api_key=${encodeURIComponent(tmdbKey)}` : "");
          const hdrs = tmdbToken ? { Authorization: "Bearer " + tmdbToken } : {};
          const er = await origFetch(ep, { headers: hdrs });
          if (er.ok) {
            const ej = await er.json();
            if (ej && ej.tvdb_id) ident = String(ej.tvdb_id);
          }
        }
        if (ident) {
          const qs = new URLSearchParams();
          if (fKey) qs.set("api_key", fKey);
          if (fClient) qs.set("client_key", fClient);
          const fUrl = `https://webservice.fanart.tv/v3/${mt === "tv" ? "tv" : "movies"}/${encodeURIComponent(ident)}?${qs.toString()}`;
          const fr = await origFetch(fUrl);
          if (fr.ok) {
            const fj = await fr.json();
            const pool = [].concat(fj.hdmovielogo || [], fj.movielogo || [], fj.hdtvlogo || [], fj.clearlogo || []);
            const pick = pool.find((x) => (x.lang || "").toLowerCase() === lang) || pool.find((x) => (x.lang || "").toLowerCase() === "en") || pool[0];
            if (pick && pick.url) return { ok: true, logo: pick.url.replace(/^http:/, "https:"), source: "fanart" };
          }
        }
      } catch (_) {}
    }
    return { ok: false, reason: "no_logo" };
  }

  async function handleSubSearch(url) {
    const k = loadKeys();
    const title = url.searchParams.get("title") || "";
    const media = url.searchParams.get("media") || "movie";
    const year = url.searchParams.get("year") || "";
    const tmdb = url.searchParams.get("tmdb") || "";
    const season = url.searchParams.get("season") || "";
    const episode = url.searchParams.get("episode") || "";
    const lang = (url.searchParams.get("lang") || "AR").toUpperCase();
    const isTv = media === "series" || media === "tv" || media === "episode";
    const results = [];
    const errors = [];

    if (k.SUBDL_API_KEY) {
      try {
        const p = new URLSearchParams({
          api_key: k.SUBDL_API_KEY,
          type: isTv ? "tv" : "movie",
          languages: lang,
          subs_per_page: "20"
        });
        if (tmdb) p.set("tmdb_id", tmdb);
        else if (title) p.set("film_name", title);
        if (year && !tmdb) p.set("year", year);
        if (isTv && season) p.set("season_number", season);
        if (isTv && episode) p.set("episode_number", episode);
        const r = await origFetch("https://api.subdl.com/api/v1/subtitles?" + p.toString());
        if (r.ok) {
          const j = await r.json();
          for (const s of (j.subtitles || [])) {
            if (!s || !s.url) continue;
            results.push({
              provider: "subdl",
              id: s.url,
              name: s.release_name || s.name || title || "Subtitle",
              lang: (s.language || lang).toUpperCase(),
              url: "https://dl.subdl.com" + s.url,
              hi: !!s.hi
            });
          }
        }
      } catch (e) { errors.push("subdl: " + (e && e.message || "error")); }
    }
    return { ok: results.length > 0, results, errors, hasKey: !!(k.SUBDL_API_KEY || k.SUBSOURCE_API_KEY) };
  }

  async function handleSubDownload(payload) {
    const dlUrl = payload && payload.url ? String(payload.url) : "";
    if (!dlUrl) return { ok: false, error: "Missing subtitle URL" };
    try {
      const r = await origFetch(dlUrl);
      if (!r.ok) return { ok: false, error: "Download failed (" + r.status + ")" };
      const text = await r.text();
      const vtt = srtToVtt(text);
      const id = "sub_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8) + ".vtt";
      vttStore.set(id, vtt);
      return { ok: true, file: id, vttUrl: "/__api/subtitles/vtt?file=" + encodeURIComponent(id) };
    } catch (e) {
      return { ok: false, error: String(e && e.message || "CORS blocked subtitle download") };
    }
  }

  window.fetch = async function (input, init) {
    try {
      const rawUrl = typeof input === "string" ? input : (input && input.url ? input.url : "");
      if (rawUrl.startsWith("/__api/") || rawUrl.includes("/__api/")) {
        const u = new URL(rawUrl, location.href);
        const method = ((init && init.method) || "GET").toUpperCase();
        if (u.pathname === "/__api/keys") {
          if (method === "GET") return jsonResp(status());
          if (method === "DELETE") return jsonResp(clearKeys());
          if (method === "POST") {
            const body = init && init.body ? JSON.parse(String(init.body)) : {};
            const parsed = body.confText ? parseApiKeysConf(body.confText) : (body.keys || {});
            return jsonResp(saveKeys(parsed, !!body.replace));
          }
        }
        if (u.pathname === "/__api/keys/export") {
          const confText = exportConfText();
          const count = confText ? confText.trim().split(/\r?\n/).filter(Boolean).length : 0;
          return jsonResp({ confText, count });
        }
        if (u.pathname === "/__api/fanart") return jsonResp(await handleFanart(u));
        if (u.pathname === "/__api/subtitles/search") return jsonResp(await handleSubSearch(u));
        if (u.pathname === "/__api/subtitles/download" && method === "POST") {
          const body = init && init.body ? JSON.parse(String(init.body)) : {};
          return jsonResp(await handleSubDownload(body));
        }
        if (u.pathname === "/__api/subtitles/vtt") {
          const f = u.searchParams.get("file") || "";
          const vtt = vttStore.get(f);
          if (!vtt) return new Response("Not found", { status: 404 });
          return new Response(vtt, { status: 200, headers: { "Content-Type": "text/vtt; charset=utf-8" } });
        }
      }
    } catch (_) {}
    return origFetch(input, init);
  };

  /* === 4. Inject flat pc-suite.css + Run ALL 10 PC Modules Inline === */
  function injectSuiteCss() {
    const head = document.head || document.documentElement;
    if (!document.getElementById("usAppCssLink")) {
      const link = document.createElement("link");
      link.id = "usAppCssLink";
      link.rel = "stylesheet";
      link.href = "pc-suite.css?v=10";
      const mobCss = document.querySelector('link[href*="mobile-royal.css"]');
      if (mobCss && mobCss.parentNode) mobCss.parentNode.insertBefore(link, mobCss);
      else head.appendChild(link);
    }
  }
  injectSuiteCss();

  function runAllPcModules() {
    injectSuiteCss();
    /* --- adult-filter.js --- */
    try {
/* UltraStalker Web — Adult Content Filter (from PC app/adult-filter.js) */
(function () {
  'use strict';
/* Ultra Stalker for Windows — no adult content.

   Adult ("+18", XXX, censored) categories, channels, movies and series are removed
   everywhere the program lists things: categories, items (also inside "All"), search,
   favorites — and such an item can't be played even from an old link.
   The bundle embeds this file inside the interface's engine (bundle/web/engine.js) and
   calls installAdultFilter() with the engine's API table. */

const ADULT_WORDS = [
  /(^|[^\p{L}\p{N}])(adults?|adulte?s?|adultos?|adulti|xxx+|porn\w*|p0rn\w*|sex|sexy|sexo|erotic\w*|erotik\w*|erotique|érotique|nsfw|hentai|milfs?|playboy|penthouse|hustler|brazzers|dorcel|redlight|red light|x-?rated|onlyfans|only fans|nude|nudes|xvideos?|xhamster|pornhub|bangbros|naughty|camgirls?|blue movies?|erwachsene|yeti[sş]kin|v[iı]vid ?(tv|red)|private (tv|spice|gold)|spice ?tv|venus ?tv|dusk ?tv|babes ?tv|hot ?club|night ?club tv)(?=$|[^\p{L}\p{N}])/iu,
  /(^|[^\d])18\s*\+|\+\s*18(?!\d)|\[\s*18\s*\]|\(\s*18\s*\)|(^|[^\p{L}\p{N}])18\s*plus(?=$|[^\p{L}\p{N}])/iu,
  // Arabic, Persian, Russian
  /سكس|[إا]باحي|للكبار|للبالغين|كبار فقط|بزرگسال|سکس|для взрослых|эрот|порн|секс/iu,
];

function adultText(text) {
  const t = String(text || "").normalize("NFKC");
  if (!t.trim()) return false;
  return ADULT_WORDS.some((re) => re.test(t));
}

/* A provider row (channel, movie, series): the provider's own "censored" flag, its name
   or its group. */
function adultRow(row) {
  if (!row || typeof row !== "object") return false;
  const c = row.censored;
  if (c === true || c === 1 || String(c ?? "").trim() === "1") return true;
  for (const k of ["name", "title", "o_name", "_raw_name", "genre", "category", "category_name", "genre_name", "group", "group_title", "tv_genre_title", "genres_str"]) {
    const v = row[k];
    if (typeof v === "string" && adultText(v)) return true;
  }
  return false;
}

function installAdultFilter({ API, q, cached, WebError }) {
  // account|media → ids of the adult categories seen there
  const hidden = new Map();
  const IDS = ["category_id", "genre_id", "tv_genre_id", "_xtream_category_id", "category"];
  const keyOf = (url, media) => q(url, "account") + "|" + (media || q(url, "type"));
  function entryOf(id) {
    try {
      return cached(id);
    } catch (_) {
      return null;
    }
  }
  function adultItem(item, key) {
    if (!item) return false;
    if (adultText(item.title) || adultText(item.raw_title)) return true;
    const e = entryOf(item.id);
    if (!e) return false;
    if (adultRow(e.item) || adultText(e.category_title)) return true;
    const bad = hidden.get(key || e.account + "|" + e.media);
    if (bad && bad.size && e.item) {
      for (const k of IDS) {
        const v = e.item[k];
        if (v !== undefined && v !== null && v !== "" && bad.has(String(v))) return true;
      }
    }
    if (bad && bad.size && e.category && bad.has(String(e.category))) return true;
    // an episode or season: judge the series it belongs to
    if (e.parent && e.parent !== item.id) {
      const p = entryOf(e.parent);
      if (p && (adultRow(p.item) || adultText(p.category_title))) return true;
    }
    return false;
  }
  function wrap(name, after, before) {
    const orig = API[name];
    if (!orig) return;
    API[name] = async (url, body) => {
      if (before) await before(url, body);
      return after(await orig(url, body), url, body);
    };
  }
  // categories: drop the adult ones and remember them for the item lists
  async function categoriesFor(url, media) {
    const key = keyOf(url, media);
    if (hidden.has(key) || !API["browse/categories"]) return;
    const u = new URL(url.href);
    u.searchParams.set("type", media);
    await API["browse/categories"](u).catch(() => null);
  }
  wrap("browse/categories", (out, url) => {
    if (!out || !Array.isArray(out.categories)) return out;
    const bad = new Set();
    out.categories = out.categories.filter((c) => {
      const no = !!c.censored || adultText(c.title) || adultText(c.name);
      if (no) bad.add(String(c.id));
      return !no;
    });
    out.categories.forEach((c) => delete c.censored);
    out.count = out.categories.length;
    hidden.set(keyOf(url), bad);
    return out;
  });
  wrap(
    "browse/items",
    (out, url) => {
      if (!out || !Array.isArray(out.items)) return out;
      const key = keyOf(url);
      const bad = hidden.get(key);
      const cat = q(url, "category");
      if ((bad && cat && bad.has(cat)) || adultText(q(url, "title"))) {
        out.items = [];
        out.has_next = false;
      } else out.items = out.items.filter((i) => !adultItem(i, key));
      out.count = out.items.length;
      return out;
    },
    // "All" and remembered categories can be opened before the category list was read
    (url) => categoriesFor(url, q(url, "type")),
  );
  wrap("browse/search", (out, url) => {
    if (!out || !Array.isArray(out.groups)) return out;
    const acc = q(url, "account");
    out.groups = out.groups
      .map((g) => Object.assign(g, { copies: (g.copies || []).filter((c) => !adultItem(c, acc + "|" + (c.media_type || g.media_type))) }))
      .filter((g) => g.copies.length && !adultText(g.title) && !adultText(g.raw_title));
    out.groups.forEach((g) => {
      g.copy_count = g.copies.length;
      if (!g.copies.some((c) => c.id === g.poster_item)) g.poster_item = g.copies[0].id;
    });
    out.count = out.groups.length;
    out.copy_count = out.groups.reduce((n, g) => n + g.copy_count, 0);
    out.buckets = { vod: out.groups.filter((g) => g.media_type === "vod").length, series: out.groups.filter((g) => g.media_type === "series").length };
    if (!out.groups.length) out.matched_portals = 0;
    return out;
  });
  wrap("browse/favorites", (out) => {
    if (!out || !Array.isArray(out.items)) return out;
    out.items = out.items.filter((i) => !adultItem(i));
    out.count = out.items.length;
    return out;
  });
  for (const name of ["browse/seasons", "browse/episodes"]) {
    wrap(name, (out, url) => {
      const e = entryOf(q(url, "item") || q(url, "series"));
      if (e && (adultRow(e.item) || adultText(e.category_title))) throw new WebError("Not available", 404);
      return out;
    });
  }
  // nothing adult plays, even from an old link or a remembered favourite
  for (const name of ["browse/prepare", "browse/vlc", "browse/details", "browse/info", "browse/runtime"]) {
    const orig = API[name];
    if (!orig) continue;
    API[name] = async (url, body) => {
      const id = q(url, "item");
      if (id && adultItem({ id })) throw new WebError("This isn't available in Ultra Stalker.", 404);
      return orig(url, body);
    };
  }
}

  window.usAdultFilter = { isAdultName, filterCategories, filterItems };
})();

    } catch (e) { console.warn('[US-PC-Suite] adult-filter.js:', e); }

    /* --- title-clean.js --- */
    try {
/* Ultra Stalker for Windows — Enigma2 Title Cleaner (ported from title_clean.py).
   Provides conservative catalogue/search cleaning and aggressive display-only cleaning
   while protecting real titles like [REC], (500) Days of Summer, X-Men, 1917, Top Gun. */
(function (root) {
  "use strict";

  const TECH = new Set([
    "4k","8k","uhd","fhd","hd","2160p","1080p","720p","3840p","4320p",
    "hdr","hdr10","dolby","atmos","hevc","h265","h264","avc","top","vip",
    "subs","sub","dub","dubs","raw","bluray","bdrip","brrip","hdrip","webrip","webdl",
    "x264","x265","multi","audio","vod","movie","movies","series","tv",
    "ar","en","tr","s","do","fr","de","es","it","pl","nl","ru","pt","br","us","uk","eg","ksa","uae",
    "der","ger","deu","lat","ara","eng","tur","kor","jpn","ind","arabic","english","turkish","مترجم","مدبلج"
  ]);

  const STOP_HEADS = new Set([
    "the","a","an","of","in","on","at","to","and","for",
    "le","la","les","el","al","de","du","der","die","das","il","un","une","los","las","mr","mrs","dr","st"
  ]);

  const DISPLAY_NOISE = new Set([
    "4k","8k","uhd","fhd","hd","sd","2160p","1440p","1080p","720p","576p","480p",
    "hdr","hdr10","hdr10+","dv","dolbyvision","dolby","vision","atmos",
    "hevc","avc","av1","h264","h265","x264","x265","10bit","8bit",
    "webdl","webrip","web","dl","rip","bluray","blurayrip","bdrip","brrip","bdremux","remux","hdtv","cam","camrip","ts","telesync",
    "aac","aac2","aac20","aac51","ac3","eac3","dd","ddp","ddp51","dts","dtshd","truehd","audio","dual","multi",
    "subs","sub","subtitle","subtitles","dub","dubs","dubbed","raw",
    "arabic","english","korean","japanese","chinese","hindi","tamil","telugu","thai","turkish","french","german","spanish","italian","portuguese","russian",
    "ara","eng","kor","jpn","chn","hin","tam","tel","tha","tur","fre","fra","ger","deu","spa","ita","por","rus",
    "netflix","nf","amazon","amzn","prime","primevideo","disney","disney+","dsnp","hbo","max","hmax","appletv","appletv+","aptv","shahid","watchit","osn","starzplay",
    "vip","top","vod","movie","movies","film","films","series","tv","new","latest","exclusive","premiere","pure",
    "مترجم","مدبلج","مترجمة","مدبلجة","حصري","حصريا","حصرياً","حصريًا","جديد","قريبا","قريباً","قريبًا","افلام","أفلام","فيلم","مسلسلات","مسلسل"
  ]);

  const DISPLAY_AMBIGUOUS = new Set(["ar","en","tr","fr","de","es","it","pt","ru","us","uk","in","kr","jp","cn","eg","ae","sa","br"]);
  const DISPLAY_REALWORDS = new Set(["max","web","ts","dd","dual","multi","audio","vision","dolby","sub","dub","raw","top","vip","new","latest","exclusive","premiere","film","films","prime","hbo","disney","netflix","amazon","cam","shahid","osn","pure","movie","movies","series","tv","vod"]);
  const DISPLAY_BARE_SAFE = new Set([...DISPLAY_NOISE].filter((w) => !DISPLAY_AMBIGUOUS.has(w) && !DISPLAY_REALWORDS.has(w)));

  const ROUTE_LANG = "(?:DE|DER|GER|DEU|FR|ES|IT|TR|PL|NL|RU|PT|BR|AR|ARA|EN|ENG|UK|US|EG|KSA|SE|NO|DK|FI|GR|RO|HU|CZ|IN)";
  const ROUTE_LANG_STRICT = "(?:DE|DER|GER|DEU|FR|ES|TR|PL|NL|RU|PT|BR|AR|ARA|EN|ENG|SE|DK|FI|GR|RO|HU|CZ)";
  const ROUTE_TECH = "(?:DV|HDR(?:10)?|PLUS|4K|8K|UHD|FHD|HD|SD|VIP|TOP|3D|ATMOS|HEVC|MULTI|SUBS?|DUBS?|RAW|NF|AMZ|AMZN|DSNP|ATVP|HMAX|PMTP|MOVIES?|SERIES|VOD|WEB|DL)";
  const ROUTE_PREFIX_RE = new RegExp("^\\s*" + ROUTE_LANG + "(?:[\\s\\-_/+]+" + ROUTE_TECH + ")+\\+?\\s*[-_/|:]+\\s+(?=\\S)", "i");
  const ROUTE_PREFIX_RE2 = new RegExp("^\\s*" + ROUTE_LANG + "(?:[\\s\\-_/+]+" + ROUTE_TECH + ")+\\+?\\s+-\\s+(?=\\S)", "i");
  const ROUTE_HEAD_RE = new RegExp("^(?:" + ROUTE_LANG + "|" + ROUTE_TECH + "|AS|D|A|PM|DE|SD)$", "i");
  const ANNOUNCE_SRC = "(?:قريب(?:ا|اً|ًا)?|حصري(?:ا|اً|ًا)?|جديد|قادم|يعرض\\s+الآن|مترجم|مدبلج|soon|coming\\s+soon|new|exclusive|premiere)";

  const BRACKET_MAP = {
    "\uff08": "(", "\uff09": ")", "\ufe59": "(", "\ufe5a": ")",
    "\uff3b": "[", "\uff3d": "]", "\ufe47": "[", "\ufe48": "]",
    "\uff5b": "{", "\uff5d": "}", "\ufe5b": "{", "\ufe5c": "}",
    "\ufd3e": "(", "\ufd3f": ")", "\u2768": "(", "\u2769": ")",
    "\u27ee": "(", "\u27ef": ")"
  };
  const BRACKET_RE = /[\uff08\uff09\ufe59\ufe5a\uff3b\uff3d\ufe47\ufe48\uff5b\uff5d\ufe5b\ufe5c\ufd3e\ufd3f\u2768\u2769\u27ee\u27ef]/g;
  const BIDI_RE = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
  const EDGE_EMOJI_START = /^[\s\u2600-\u27ff\u2b00-\u2bff\u{1F000}-\u{1FAFF}★☆✦✧◆◇●○■□▶▷►]+/u;
  const EDGE_EMOJI_END = /[\s\u2600-\u27ff\u2b00-\u2bff\u{1F000}-\u{1FAFF}★☆✦✧◆◇●○■□▶▷►]+$/u;

  function normalizeDigits(value) {
    return String(value || "").replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 15));
  }

  function normalizeDisplayBrackets(value) {
    return String(value || "").replace(BIDI_RE, "").replace(BRACKET_RE, (ch) => BRACKET_MAP[ch] || ch);
  }

  function trimEdges(s) {
    return String(s || "").replace(/^[\s\-_|┃•·:._]+|[\s\-_|┃•·:._]+$/g, "");
  }

  function stripUnbalanced(text) {
    let t = String(text || "").replace(/^[\s\-_|:.]+|[\s\-_|:.]+$/g, "");
    const pairs = { ")": "(", "]": "[", "}": "{" };
    const closers = { "(": ")", "[": "]", "{": "}" };
    const count = (str, ch) => str.split(ch).length - 1;
    for (let i = 0; i < 8; i++) {
      const old = t;
      if (t && "([{".includes(t[t.length - 1])) t = t.slice(0, -1).replace(/[\s\-_|:.]+$/, "");
      if (t && ")]}".includes(t[0])) t = t.slice(1).replace(/^[\s\-_|:.]+/, "");
      if (t && pairs[t[t.length - 1]] && count(t, t[t.length - 1]) > count(t, pairs[t[t.length - 1]])) {
        t = t.slice(0, -1).replace(/[\s\-_|:.]+$/, "");
      }
      if (t && closers[t[0]] && count(t, t[0]) > count(t, closers[t[0]])) {
        t = t.slice(1).replace(/^[\s\-_|:.]+/, "");
      }
      if (t === old) break;
    }
    return t;
  }

  function knownRouteHead(prefix) {
    return ROUTE_HEAD_RE.test(String(prefix || "").split(/[-_]/)[0] || "");
  }

  function stripRoutePrefix(text) {
    for (const rx of [ROUTE_PREFIX_RE, ROUTE_PREFIX_RE2]) {
      const n = text.replace(rx, "");
      if (n.trim() && n !== text) return n;
    }
    return text;
  }

  function displayToken(v) {
    return String(v || "").trim().toLowerCase()
      .replace(/h\.264/g, "h264").replace(/h\.265/g, "h265")
      .replace(/dolby vision/g, "dolbyvision")
      .replace(/[._\-\s]+/g, "");
  }

  function innerIsVocabNoise(inner) {
    const low = String(inner || "").trim().toLowerCase();
    if (!low) return true;
    if (/^(?:19|20)\d{2}$/.test(low)) return true;
    if (new RegExp("^" + ANNOUNCE_SRC + "$", "i").test(low)) return true;
    const words = low.split(/[^\p{L}\p{N}+]+/u).filter(Boolean);
    if (!words.length) return true;
    return words.every((w) => {
      const n = displayToken(w);
      return DISPLAY_NOISE.has(w) || DISPLAY_NOISE.has(n) || DISPLAY_AMBIGUOUS.has(w) ||
        /^(?:\d{3,4}p|[48]k|hdr10?\+?|h\.?26[45]|x26[45]|10bit|8bit)$/i.test(w);
    });
  }

  function displayIsNoiseSegment(value) {
    const raw = String(value || "").replace(/^[\s\-_|┃:;,.()\[\]{}]+|[\s\-_|┃:;,.()\[\]{}]+$/g, "");
    if (!raw) return true;
    if (/^(?:19|20)\d{2}$/.test(raw)) return true;
    if (/^(?:\d{3,4}p|[48]k|hdr10?\+?|web[ ._-]?(?:dl|rip)|blu[ ._-]?ray|h\.?26[45]|x26[45]|ddp?\s*5[ .]?1|aac\s*[25][ .]?[01]|eac3|ac3|dts(?:[ ._-]?hd)?|10bit|8bit)$/i.test(raw)) return true;
    const words = raw.toLowerCase().split(/[^\p{L}\p{N}+]+/u).filter(Boolean);
    if (!words.length) return true;
    const known = words.filter((w) => {
      const n = displayToken(w);
      return DISPLAY_NOISE.has(w) || DISPLAY_NOISE.has(n) || DISPLAY_AMBIGUOUS.has(w) ||
        /^(?:\d{3,4}p|[48]k|(?:19|20)\d{2})$/i.test(w);
    }).length;
    if (known === words.length) return true;
    if (words.length === 1 && /^[A-Z0-9+]{2,7}$/.test(raw) && !/^\d+$/.test(raw)) return true;
    return false;
  }

  function protectTitleWrappers(value) {
    const text = normalizeDisplayBrackets(value).trim();
    let m = text.match(/^\s*[\(\[\{]\s*([^\)\]\}]{1,60}?)\s*[\)\]\}]\s*(.*)$/);
    if (m) {
      const inner = m[1].trim(), rest = m[2].trim();
      const restLetters = rest.replace(/[^\p{L}\p{N}]+/gu, "").length;
      if (/^\d{1,3}$/.test(inner) && restLetters >= 2 && !/^(?:19|20)\d{2}$/.test(inner)) {
        return (inner + " " + rest).trim();
      }
      if (restLetters <= 3 && !innerIsVocabNoise(inner)) {
        return (inner + " " + rest).trim();
      }
    }
    m = text.match(/^\s*[A-Za-z]{2,3}\s*[-:|┃]\s*[\(\[\{]\s*([^\)\]\}]{2,80}?)\s*[\)\]\}](?:\s*[\[(](?:19|20)\d{2}[\])])?\s*$/);
    if (m && !innerIsVocabNoise(m[1])) return m[1].trim();
    return String(value || "");
  }

  function preferWrappedTitle(original, cleaned) {
    let c = String(cleaned || "").trim();
    const lead = c.match(/^[A-Z0-9]{1,4}\s*[-|:]\s*(?=[\(\[\{])/);
    if (lead) {
      c = c.slice(lead[0].length).trim();
      if (!/[\(\[\{]/.test(c)) return cleaned;
      c = lead[0].slice(0, 2).replace(/[\s\-|:]+/g, "").slice(0, 4) || "X";
    }
    if (!/^[A-Z0-9]{1,4}$/.test(c)) return cleaned;
    const rx = /[\(\[\{]\s*([^()\[\]{}]{3,120}?)\s*[\)\]\}]/g;
    let m;
    while ((m = rx.exec(String(original || ""))) !== null) {
      const seg = m[1].replace(/^[\s\-_|:.]+|[\s\-_|:.]+$/g, "");
      const letters = seg.replace(/[^\p{L}]+/gu, "");
      if (letters.length < 3) continue;
      if (/^(?:19|20)\d{2}|\d{3,4}p|[48]k|hdr10?\+?|uhd|fhd|hd|sd|dv|webrip|web-dl|bluray|subs?|dubs?|dubbed|ar|en|ara|eng|us|usa|uk|eg|egy|ksa|مترجم|مدبلج|قريبا|جديد|حصري$/i.test(seg)) continue;
      if (/^(?:[A-Z]{2,3}|S\d+(?:E\d+)?|\d+)$/i.test(seg)) continue;
      return seg;
    }
    return cleaned;
  }

  function rawDisplayBracketPurge(value) {
    let text = normalizeDisplayBrackets(value).trim();
    if (!text) return text;
    // R101 rescue: "SH (سيدو والحرية)" -> keep the wrapped Arabic title
    const shortCode = "[A-Za-z0-9+._-]{1,8}";
    const wrappedAr = "[^()\\[\\]{}]{2,180}[\\u0600-\\u06ff][^()\\[\\]{}]{1,180}";
    const r1 = new RegExp("^\\s*(" + shortCode + ")\\s*(?:[-|┃•·:]+\\s*)?[\\(\\[\\{]\\s*(" + wrappedAr + ")\\s*[\\)\\]\\}]\\s*$", "i");
    const r2 = new RegExp("^\\s*[\\(\\[\\{]\\s*(" + wrappedAr + ")\\s*[\\)\\]\\}]\\s*(?:[-|┃•·:]+\\s*)?(" + shortCode + ")\\s*$", "i");
    const m1 = text.match(r1), m2 = text.match(r2);
    const cand = m1 ? m1[2].trim() : m2 ? m2[1].trim() : "";
    if (cand && cand.replace(/[^\p{L}\p{N}]+/gu, "").length >= 3 && /[\u0600-\u06ff]/.test(cand)) {
      text = cand;
    }

    for (let i = 0; i < 6; i++) {
      const old = text;
      text = text.replace(/\[[^\[\]]{0,180}\]/g, " ")
        .replace(/\([^()]{0,180}\)/g, " ")
        .replace(/\{[^{}]{0,180}\}/g, " ");
      if (text === old) break;
    }

    const prefixNoise = "(?:" + ANNOUNCE_SRC + "|(?:19|20)\\d{2}|4K|8K|UHD|FHD|HD|2160P|1080P|720P|HDR(?:10)?|WEB[ ._-]?(?:DL|RIP)|SUBS?|DUBBED|DUB|ARABIC|ENGLISH|KOREAN|JAPANESE|CHINESE)";
    const preRx1 = new RegExp("^\\s*[\\(\\[\\{]?\\s*" + prefixNoise + "\\s*[\\)\\]\\}]\\s*[-:|┃•·]*\\s*", "i");
    const preRx2 = new RegExp("^\\s*" + prefixNoise + "\\s*[\\)\\]\\}]\\s*[-:|┃•·]*\\s*", "i");
    for (let i = 0; i < 4; i++) {
      const old = text;
      text = text.replace(preRx1, "").replace(preRx2, "");
      if (text === old) break;
    }
    text = text.replace(new RegExp("\\s+[\\(\\[\\{]\\s*" + prefixNoise + "\\s*$", "i"), "");
    text = text.replace(new RegExp("\\s+" + prefixNoise + "\\s*[\\)\\]\\}]\\s*$", "i"), "");

    const openIdx = text.search(/[\(\[\{]/);
    if (openIdx > 0) {
      const head = trimEdges(text.slice(0, openIdx));
      if (head) text = head;
    }
    text = text.replace(/[\)\]\}]/g, " ").replace(/^[\(\[\{]+/, " ");
    return text.replace(/\s+/g, " ").replace(/^[\s\-_|┃•·:._()\[\]{}]+|[\s\-_|┃•·:._()\[\]{}]+$/g, "");
  }

  const CLEAN_CACHE = new Map();
  function cleanTitle(value) {
    const key = String(value || "");
    if (CLEAN_CACHE.has(key)) return CLEAN_CACHE.get(key);
    let text = stripRoutePrefix(normalizeDigits(key).trim());
    text = text.replace(EDGE_EMOJI_START, "").replace(EDGE_EMOJI_END, "");
    text = text.replace(/^[\[\{(]\s*(?:4K|8K|UHD|FHD|HD|AR|EN|ARA|ENG|VIP|TOP|NEW|MOVIE|MOVIES|SERIES|TV)(?:[-_ /|]+(?:4K|8K|UHD|FHD|HD|AR|EN|ARA|ENG|VIP|TOP|NEW|SUBS?|DUBS?))*\s*[\]\})]\s*[-:|]*\s*/i, "");
    const gm = text.match(/^([A-Z0-9]{2,6}(?:[-_][A-Z0-9]{1,6})*)\s+-\s+(.+)$/);
    if (gm && (gm[1].includes("-") || gm[1].includes("_") || /[\u0600-\u06ff]/.test(gm[2])) && knownRouteHead(gm[1])) {
      text = gm[2].trim();
    }
    text = text.replace(/\[(?:[^\]]*?(?:4K|8K|UHD|FHD|HD|2160P|1080P|720P|HDR|DOLBY|SUB|DUB)[^\]]*?)\]/gi, " ");
    text = text.replace(/\((?:US|USA|UK|GB|EG|EGY|KSA|SA|UAE|AE|KR|KOR|TR|TUR|JP|JPN|CN|CHN|IN|IND|AR|EN|SUBS?|DUB|DUBBED|مترجم|مدبلج)\)/gi, " ");
    text = text.replace(/^\s*[\[(]\s*(?:قريب(?:ا[\u064b-\u0652]?|اً)?|حصري(?:ا[\u064b-\u0652]?|اً)?|جديد|قادم|يعرض\s+الآن|soon|coming\s+soon|new)\s*[\])]+\s*/i, " ");
    text = text.replace(/^\s*(?:قريب(?:ا[\u064b-\u0652]?|اً)?|حصري(?:ا[\u064b-\u0652]?|اً)?|جديد|قادم|يعرض\s+الآن)\s*[-:|]+\s*/i, " ");
    text = text.replace(/[\[(]\s*(?:قريب(?:ا[\u064b-\u0652]?|اً)?|حصري(?:ا[\u064b-\u0652]?|اً)?|جديد|قادم|يعرض\s+الآن|soon|coming\s+soon|new)\s*[\])]/gi, " ");
    text = text.replace(/\((?:19|20)\d{2}\)/g, " ");

    const parts = text.split(/\s[-|:]\s/);
    while (parts.length > 1) {
      const first = parts[0].replace(/[^\p{L}\p{N}+]+/gu, " ").trim().toLowerCase();
      const toks = first.split(/\s+/).filter(Boolean);
      const known = toks.filter((t) => TECH.has(t) || /^(?:4k|8k|\d{3,4}p)$/.test(t)).length;
      if (toks.length >= 2 && known >= Math.max(2, toks.length - 1)) parts.shift();
      else break;
    }
    text = parts.join(" - ");
    text = text.replace(/\s+(?:19|20)\d{2}(?=\s+(?:4K|8K|UHD|FHD|HD|2160P|1080P|720P|HDR|DV|DOVI|WEB|BLU))/gi, " ");
    text = text.replace(/(?<![A-Za-z0-9])(?:4K|8K|UHD|FHD|HD|2160P|1080P|720P|3840P|4320P|HDR(?:10)?\+?|DOLBY[ ._-]?VISION|ATMOS|HEVC|X264|X265|BLU[ ._-]?RAY|BDRIP|BRRIP|HDRIP|WEB[ ._-]?(?:DL|RIP)|MULTI[ ._-]?AUDIO|H\.?(?:264|265)|AR[-_ ]?SUBS?|DUBBED)(?![A-Za-z0-9])/gi, " ");
    for (let i = 0; i < 3; i++) {
      const tail = text.replace(/[\s._-]+(?:SUBS?|DUBS?|RAW|ATMOS|DOLBY(?:[ ._-]?VISION)?)\s*$/i, "");
      if (tail.replace(/^[\s\-_|:.]+|[\s\-_|:.]+$/g, "") && tail !== text && !STOP_HEADS.has(tail.trim().toLowerCase())) text = tail;
      else break;
    }
    text = text.replace(/^(?:#+\s*)?(?:AR|EN|BE|UK|US|EG|KSA|TOP|VIP|MOVIES?|SERIES|TV)(?:[-_ ](?:SUBS?|DUBS?|RAW|4K|8K|UHD|HD|TOP))*\s*[:|\-]+\s*/i, "");
    const route = "(?:DER|GER|DEU|DE|ENG|ARA|LAT|AR|EN|TR|DO|FR|ES|IT|PL|NL|RU|PT|BR|US|UK|EG|KSA|UAE|GR|RO|HU|CZ|FI|DK|SE|NF|AMZN?|DSNP|ATVP|HMAX|DV|SUBS?|DUBS?|RAW|4K|8K|UHD|FHD|HD|VIP|TOP)";
    text = text.replace(new RegExp("^(?:" + route + ")(?:[-_/](?:" + route + ")){0,4}\\s*(?:[|┃:/-]+)\\s*(?=.+)", "i"), "");
    text = text.replace(/\s*(?:[|┃/]+)\s*(?:DER|GER|DEU|ENG|ARA|LAT|SUBS?|DUBS?|RAW|4K|8K|UHD|FHD|HD)(?:\s*(?:[|┃/]+)\s*(?:DER|GER|DEU|ENG|ARA|LAT|SUBS?|DUBS?|RAW|4K|8K|UHD|FHD|HD))*\s*$/i, "");
    text = text.replace(/\s*[\[(]\s*(?:[A-Z]{2,3}|USA|UAE|KSA)\s*[\])]?$/i, " ");
    text = text.replace(/\s+(?:[|┃/]+)\s*(?=[A-Z0-9_-]*[A-Z])[A-Z0-9]{2,6}(?:[-_][A-Z0-9]{1,6}){0,4}\s*$/, " ");
    text = text.replace(/^(?:(?:4K|8K|UHD|FHD|HD|AR|EN|ARA|ENG|VIP|TOP|MOVIES?|SERIES|TV|SUBS?|DUBS?)(?:[-_ /]+(?:4K|8K|UHD|FHD|HD|AR|EN|ARA|ENG|VIP|TOP|MOVIES?|SERIES|TV|SUBS?|DUBS?))*)\s*(?:[-:|┃]+)\s*/i, "");
    text = text.replace(/[\(\[\{]\s*[\)\]\}]/g, " ");
    text = text.replace(/\s+/g, " ").replace(/^[\s\-_|:.]+|[\s\-_|:.]+$/g, "");

    const tailLangRx = new RegExp("\\s*[-|┃]+\\s*" + ROUTE_LANG_STRICT + "\\s*$", "i");
    for (let i = 0; i < 3; i++) {
      const old = text;
      let t = text.replace(tailLangRx, "")
        .replace(/\s+[-|┃]\s+(?:19|20)\d{2}\s*$/, "")
        .replace(/\s*[-|┃]\s*(?:DV|DOVI|HDR(?:10)?\+?)\s*$/i, "")
        .replace(/\s+(?:مترجم|مدبلج|مترجمة|مدبلجة)\s*$/, "");
      if (t.split(/\s+/).length > 2) t = t.replace(/(?<=\w)\s+(?:DV|DOVI)(?:\s+HDR(?:10)?\+?)?\s*$/i, "");
      t = t.replace(/^[\s\-_|:.]+|[\s\-_|:.]+$/g, "");
      if (t && t !== text) text = t;
      if (text === old) break;
    }
    text = stripUnbalanced(text) || key.trim();
    if (CLEAN_CACHE.size > 4000) CLEAN_CACHE.clear();
    CLEAN_CACHE.set(key, text);
    return text;
  }

  function tmdbSearchTitle(value) {
    let text = stripRoutePrefix(normalizeDigits(protectTitleWrappers(value)).trim());
    // Repair malformed one-sided years ("Fargo ( 1996") & zero-padded chart numbers ("006-Pulp Fiction")
    text = text.replace(/\s*[\[(]\s*(?:19|20)\d{2}\s*[\])]?\s*$/, " ").trim();
    text = text.replace(/^\s*0\d{2,3}\s*[-.:]\s*(?=\S)/, "").trim() || text;
    const gm = text.match(/^([A-Z0-9]{2,6}(?:[-_][A-Z0-9]{1,6})*)\s+-\s+(.+)$/);
    if (gm && (gm[1].includes("-") || gm[1].includes("_")) && knownRouteHead(gm[1])) text = gm[2].trim();
    text = text.replace(/\s+AR[-_ ]?SUBS?\s*$/i, "");
    const lt = text.match(/^(.{4,}?)\s+(?:DE|TR|FR|ES|IT|AR|PL|NL|PT|RU|EN|GR|RO)$/);
    if (lt) text = lt[1].trim();
    if (!text) return "";

    text = text.replace(EDGE_EMOJI_START, "").replace(EDGE_EMOJI_END, "");
    text = text.replace(new RegExp("^\\s*[\\(\\[\\{]?\\s*" + ANNOUNCE_SRC + "\\s*[\\)\\]\\}]?\\s*[-:|┃•·]*\\s*", "i"), "");
    const edge = "(?:AMZ|AMZN|NF|NETFLIX|AS|A\\+|D\\+|DSNP|DISNEY\\+|APTV|APPLETV\\+|HBO|MAX|HMAX|PM|PRIME|VIP|TOP|VOD|MOVIES?|SERIES|TV|4K|8K|UHD|FHD|HD|AR|ARA|EN|ENG|TR|FR|DE|ES|IT|SUBS?|DUBS?|RAW)";
    text = text.replace(new RegExp("^\\s*[\\[{(]\\s*" + edge + "(?:\\s*[-_/|+]\\s*" + edge + ")*\\s*[\\]})]\\s*[-:|┃]*\\s*", "i"), "");
    text = text.replace(new RegExp("\\s*[-:|┃]*\\s*[\\[{(]\\s*" + edge + "(?:\\s*[-_/|+]\\s*" + edge + ")*\\s*[\\]})]\\s*$", "i"), "");
    const ePre = new RegExp("^\\s*" + edge + "(?:\\s*[-_/+]\\s*" + edge + "){0,4}\\s*(?:[-:|┃]+)\\s*(?=\\S)", "i");
    const eSuf = new RegExp("\\s*(?:[-:|┃]+)\\s*" + edge + "(?:\\s*[-_/+]\\s*" + edge + "){0,4}\\s*$", "i");
    for (let i = 0; i < 3; i++) {
      const old = text;
      text = text.replace(ePre, "").replace(eSuf, "");
      if (text === old) break;
    }
    text = text.replace(/\s*\b\d{1,2}[./-]\d{1,2}[./-](?:19|20)\d{2}\b/g, " ");
    text = text.replace(/\s*[\[(]\s*(?:19|20)\d{2}\s*[\])]\s*$/, " ");
    text = text.replace(/\s*(?:[-|┃:]+)\s*(?:19|20)\d{2}\s*$/, " ");
    text = text.replace(/\s*(?:[-|┃:/]+)\s*(?:4K|8K|UHD|FHD|HD|2160P|1080P|720P|HDR(?:10)?|DOLBY|ATMOS|HEVC|H\.?26[45]|X26[45]|WEB[ ._-]?(?:DL|RIP)|BLU[ ._-]?RAY|SUBS?|DUBBED|DUB|RAW|AR|EN|ARA|ENG)\s*$/i, " ");
    text = text.replace(/^\s*[A-Z0-9+]{2,6}\s+(?:[-|┃:])\s+(?=\S)/, "");
    text = text.replace(/\s+(?:[-|┃:])\s+[A-Z0-9+]{2,6}\s*$/, "");
    text = text.replace(/^(.+?)[,\s]+the$/i, (_, a) => "The " + a.trim());
    text = text.replace(/^(?:\s*[^|┃]{0,40}[|┃])+\s*/, "");
    text = text.replace(/\([^)]*\)/g, " ").replace(/\[[^\]]*\]/g, " ");
    text = text.replace(/\s+(?:19|20)\d{2}(?=\s+(?:4K|8K|UHD|FHD|HD|2160P|1080P|720P|HDR|DV|DOVI|WEB|BLU))/gi, " ");
    text = text.replace(/(?<![A-Za-z0-9])(?:4K|8K|UHD|FHD|HD|2160P|1080P|720P|HDR(?:10)?\+?|DOLBY[ ._-]?VISION|ATMOS|DOVI|HEVC|H\.?26[45]|X26[45]|BLU[ ._-]?RAY|WEB[ ._-]?(?:DL|RIP)|DUBBED|AR[-_ ]?SUBS?)(?![A-Za-z0-9])/gi, " ");
    if (text.split(/\s+/).length > 2) text = text.replace(/(?<=\w)\s+DV\s*$/i, "");
    text = text.replace(/\s*[\[(]\s*[A-Za-z]{2,3}\s*$/, " ");
    for (let i = 0; i < 3; i++) {
      const t3 = text.replace(/[\s._-]+(?:DOLBY|ATMOS|SUBS?|DUBS?|RAW|VIP|TOP|MOVIES?|SERIES|TV)\s*$/i, "");
      if (t3 !== text && t3.replace(/^[\s\-_|:.]+|[\s\-_|:.]+$/g, "") && !STOP_HEADS.has(t3.trim().toLowerCase())) text = t3;
      else break;
    }
    text = text.replace(/(?:^|\s)(?:مترجم|مدبلج|مترجمة|مدبلجة|حصري|حصريا|حصرياً|جديد|قريبا|قريباً|قريبًا)(?=\s|$)/gi, " ");
    text = text.replace(/[._'*]+/g, " ");
    text = text.replace(/\s+/g, " ").replace(/^[\s\-_|:.]+|[\s\-_|:.]+$/g, "");
    return preferWrappedTitle(value, text || cleanTitle(value));
  }

  function foldLatin(s) {
    return String(s || "")
      .replace(/[ıİ]/g, "i").replace(/[ğĞ]/g, "g").replace(/[şŞ]/g, "s")
      .replace(/[çÇ]/g, "c").replace(/[öÖ]/g, "o").replace(/[üÜ]/g, "u")
      .replace(/[æÆ]/g, "ae").replace(/[øØ]/g, "o").replace(/[ß]/g, "ss")
      .normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  }

  function normTitle(v) {
    return foldLatin(normalizeDigits(String(v || "")).toLowerCase())
      .replace(/[\u064b-\u065f\u0670\u0640]/g, "")
      .replace(/[أإآٱ]/g, "ا").replace(/[ىئ]/g, "ي").replace(/ؤ/g, "و").replace(/ة/g, "ه")
      .replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim()
      .replace(/يا ما/g, "ياما");
  }

  function tmdbSearchAliases(value) {
    const full = tmdbSearchTitle(value);
    const out = [];
    const add = (q) => {
      q = String(q || "").replace(/\s+/g, " ").replace(/^[\s\-_|:.]+|[\s\-_|:.]+$/g, "");
      if (q.replace(/[^\p{L}\p{N}]+/gu, "").length >= 2 && !out.includes(q)) out.push(q);
    };
    const hasAscii = /[A-Za-z]/.test(full);
    const hasAr = /[\u0600-\u06ff]/.test(full);
    if (hasAscii && hasAr) {
      add(full.replace(/[\u0600-\u06ff]+/g, " "));
      add(full.replace(/[A-Za-z0-9]+/g, " "));
    }
    add(full);
    const folded = foldLatin(full);
    if (hasAscii && folded !== full) add(folded);
    // Strip trailing part/slot counter ("السفارة 87 - 3")
    const noCounter = full.replace(/\s+[-|:]\s*\d{1,2}\s*$/, "");
    if (noCounter !== full) add(noCounter);
    const clean = cleanTitle(value);
    if (clean && clean !== full) add(clean);
    return out;
  }

  const DISPLAY_CACHE = new Map();
  function displayTitle(value) {
    const original = String(value || "").trim();
    if (!original) return "";
    if (DISPLAY_CACHE.has(original)) return DISPLAY_CACHE.get(original);

    const protectedStr = protectTitleWrappers(original);
    const rawDisp = rawDisplayBracketPurge(protectedStr);
    let text = cleanTitle(rawDisp || protectedStr);
    if (!text) text = rawDisp || original;

    const rawOrphanCloser = /[\)\]\}]\s*$/.test(normalizeDisplayBrackets(original));
    text = text.replace(/^(?:KOR|JPN|CHN|IND|ARA|ENG|TUR|FRA|GER|DEU|SPA|ITA|POR|RUS|THA|HIN|TAM|TEL)\]\s*/i, "");

    for (let i = 0; i < 4; i++) {
      const old = text;
      text = text.replace(/\[[^\[\]]{0,120}\]/g, " ")
        .replace(/\([^()]{0,120}\)/g, " ")
        .replace(/\{[^{}]{0,120}\}/g, " ");
      if (text === old) break;
    }

    text = text.replace(/\s*[\(\[\{][^\)\]\}]{1,120}$/, " ");
    const hadOrphan = rawOrphanCloser || /[\)\]\}]\s*$/.test(text);
    if (hadOrphan) {
      text = text.replace(/[\)\]\}]\s*$/, "").trimEnd();
      text = text.replace(/\s+(?:19|20)\d{2}\s*$/, "");
      for (let i = 0; i < 6; i++) {
        const m = text.match(/(?:\s+|[._]+)([^\s._|┃•·]+)\s*$/);
        if (!m) break;
        const tok = m[1], norm = displayToken(tok), low = tok.toLowerCase();
        const noisy = DISPLAY_NOISE.has(low) || DISPLAY_NOISE.has(norm) ||
          /^(?:\d{3,4}p|[48]k|hdr10?\+?|h\.?26[45]|x26[45]|10bit|8bit)$/i.test(tok);
        if (!noisy) break;
        const head = text.slice(0, m.index).replace(/^[\s\-_|┃•·:._()\[\]{}]+|[\s\-_|┃•·:._()\[\]{}]+$/g, "");
        if (!head || STOP_HEADS.has(head.toLowerCase())) break;
        text = head;
      }
      text = text.replace(/\s*(?:[-|┃•·:]+\s*)?(?:قريب(?:ا|اً|ًا)?|مترجم|مدبلج|حصري(?:ا|اً|ًا)?|جديد)\s*$/i, "");
    }

    const parts = text.split(/\s*(?:\||┃|•|·)\s*|\s+-\s+/).map((p) => p.trim()).filter(Boolean);
    if (parts.length > 1) {
      while (parts.length > 1 && displayIsNoiseSegment(parts[0])) parts.shift();
      while (parts.length > 1 && displayIsNoiseSegment(parts[parts.length - 1])) parts.pop();
      text = parts.join(" - ");
    }

    const platforms = /(?:NF|AMZN|PRIME\s*VIDEO|DISNEY\+|DSNP|HMAX|APPLE\s*TV\+|APTV|WATCHIT|STARZPLAY)/i;
    text = text.replace(new RegExp("^\\s*" + platforms.source + "\\s+(?=\\S)", "i"), "");
    text = text.replace(new RegExp("\\s+" + platforms.source + "\\s*$", "i"), "");

    // Strip trailing year after strong separator (preserving "1917" & "Blade Runner 2049")
    const ym = text.match(/\s*[-|┃•·]\s*((?:19|20)\d{2})\s*$/);
    if (ym) {
      const head = text.slice(0, ym.index).replace(/^[\s\-_|┃•·:.()\[\]{}]+|[\s\-_|┃•·:.()\[\]{}]+$/g, "");
      if (head) text = head;
    }

    // Compound release tails
    const compTail = /[\s._-]+(?:WEB[ ._-]?(?:DL|RIP)|DOLBY[ ._-]?VISION|(?:DUAL|MULTI)[ ._-]?AUDIO|(?:ARABIC|ENGLISH|AR|EN|TR)[ ._-]+(?:SUBS?|DUBS?)|SUBS|DUBS)\s*$/i;
    for (let i = 0; i < 3; i++) {
      if (!compTail.test(text)) break;
      const t2 = text.replace(compTail, "");
      if (t2 !== text && trimEdges(t2) && !STOP_HEADS.has(t2.trim().toLowerCase())) text = t2;
      else break;
    }

    // Peel unbracketed bare-safe technical tails
    for (let i = 0; i < 12; i++) {
      const m = text.match(/(?:\s+|[._]+)([^\s._|┃•·]+)\s*$/);
      if (!m) break;
      const tok = m[1], norm = displayToken(tok), low = tok.toLowerCase();
      const noisy = DISPLAY_BARE_SAFE.has(low) || DISPLAY_BARE_SAFE.has(norm) ||
        /^(?:\d{3,4}p|[48]k|hdr10?\+?|h\.?26[45]|x26[45]|10bit|8bit)$/i.test(tok);
      if (!noisy) break;
      const head = text.slice(0, m.index).replace(/^[\s\-_|┃•·:._()\[\]{}]+|[\s\-_|┃•·:._()\[\]{}]+$/g, "");
      if (!head || STOP_HEADS.has(head.toLowerCase())) break;
      text = head;
    }

    text = text.replace(/^(?:حصري(?:ا|اً|ًا)?|جديد|قريب(?:ا|اً|ًا)?|مترجم|مدبلج|مترجمة|مدبلجة)\s*(?:[-|┃•·:]+\s*)?/i, "");
    text = text.replace(/\s*(?:[-|┃•·:]+\s*)?(?:مترجم|مدبلج|مترجمة|مدبلجة|حصري(?:ا|اً|ًا)?|جديد)\s*$/i, "");

    // Standalone PURE branding
    const withoutPure = text.replace(/(?<![\p{L}\p{N}_])pure(?![\p{L}\p{N}_])/giu, " ").replace(/\s+/g, " ").replace(/^[\s\-_|┃•·:.()\[\]{}]+|[\s\-_|┃•·:.()\[\]{}]+$/g, "");
    if (withoutPure.replace(/[^\p{L}\p{N}]+/gu, "").length >= 2) text = withoutPure;

    // Air-date suffix ("Show 12.10.2026")
    text = text.replace(/\s*\b\d{1,2}[./-]\d{1,2}[./-](?:19|20)\d{2}\b/g, " ");
    text = text.replace(/\s+/g, " ").replace(/^[\s\-_|┃•·:.()\[\]{}]+|[\s\-_|┃•·:.()\[\]{}]+$/g, "");

    const out = preferWrappedTitle(original, text || cleanTitle(original) || original);
    if (DISPLAY_CACHE.size > 5000) DISPLAY_CACHE.clear();
    DISPLAY_CACHE.set(original, out);
    return out;
  }

  function extractYear(value) {
    const s = normalizeDigits(String(value || ""));
    const br = s.match(/[\[(]\s*((?:19|20)\d{2})\s*[\])]?/);
    if (br) return br[1];
    const sep = s.match(/(?:[-|┃•·])\s*((?:19|20)\d{2})\b/);
    if (sep) return sep[1];
    return "";
  }

  const api = {
    normalizeDigits,
    normalizeDisplayBrackets,
    protectTitleWrappers,
    cleanTitle,
    tmdbSearchTitle,
    tmdbSearchAliases,
    displayTitle,
    foldLatin,
    normTitle,
    extractYear,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.usTitleClean = api;
})(typeof window !== "undefined" ? window : globalThis);

    } catch (e) { console.warn('[US-PC-Suite] title-clean.js:', e); }

    /* --- metadata-match.js --- */
    try {
// Catalogue identity & TMDB search rules ported from Enigma2 title_clean.py + tmdb_impl.py,
// enhanced with portal language auto-detection + TMDB translations/alternative_titles verification
// so localized Spanish/French/German/Italian/Turkish/Portuguese/Russian/Arabic titles match accurately.
// Runs inside bundle/web/engine.js (spliced by server.js) and uses window.usTitleClean when present.
function desktopProviderBackdrop(value, row, provider, profile) {
  const base = provider.c?.base || profile.portal;
  return [value, row.backdrop_url, row.backdrop_urls, row.backdrop, row.backdrop_path]
    .flat()
    .filter(value => typeof value === "string" && value.trim())
    .map(value => imageUrl(value, base))
    .find(Boolean) || "";
}

function desktopDiceSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bigrams = new Map();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigrams.set(bg, (bigrams.get(bg) || 0) + 1);
  }
  let hits = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const n = bigrams.get(bg) || 0;
    if (n > 0) {
      bigrams.set(bg, n - 1);
      hits++;
    }
  }
  return (2 * hits) / ((a.length - 1) + (b.length - 1));
}

function desktopEnigmaNorm(value) {
  const tc = typeof window !== "undefined" && window.usTitleClean;
  if (tc && tc.normTitle) return tc.normTitle(value);
  return typeof tmdbNorm === "function" ? tmdbNorm(value) : String(value || "").toLowerCase().trim();
}

function desktopDetectContentLangs(title, item, hint) {
  const langs = [];
  const add = (l) => { if (l && !langs.includes(l)) langs.push(l); };
  const langMap = {
    es: "es-ES", fr: "fr-FR", de: "de-DE", it: "it-IT", pt: "pt-BR",
    tr: "tr-TR", ru: "ru-RU", nl: "nl-NL", pl: "pl-PL", ar: "ar",
    ko: "ko-KR", ja: "ja-JP", zh: "zh-CN", hi: "hi-IN", sv: "sv-SE",
    no: "nb-NO", da: "da-DK", en: "en-US"
  };
  if (hint?.language && langMap[hint.language]) add(langMap[hint.language]);

  const genres = Array.isArray(item?.genres) ? item.genres.map(g => typeof g === "string" ? g : g?.name || "").join(" ") : String(item?.genre || item?.genres || "");
  const sample = `${title || ""} ${genres} ${hint?.overview || ""}`;
  const low = sample.toLowerCase();

  if (/[\u0600-\u06ff]/.test(sample)) add("ar");
  if (/[\u0400-\u04ff]/.test(sample)) add("ru-RU");
  if (/[\uac00-\ud7af]/.test(sample)) add("ko-KR");
  if (/[\u3040-\u30ff]/.test(sample)) add("ja-JP");
  if (/[ğşıİĞŞ]/.test(sample)) add("tr-TR");
  if (/[¿¡ñ]/.test(sample) || /\b(?:ciencia ficci[oó]n|acci[oó]n|aventura|pel[ií]cula|oscura|oscuro|m[aá]s|seg[uú]n|tambi[eé]n|despu[eé]s|contra|entre|sobre|hacia|cuando|mientras|enemigo|historia|familia|muerte|mundo|vida|noche|ciudad)\b/i.test(low)) {
    add("es-ES");
    add("es-MX");
  }
  if (/[œæ]/.test(sample) || /\b(?:avec|dans|pour|mais|comme|aussi|entre|après|avant|monde|guerre|amour|mort|histoire|femme|homme|action|aventure|com[eé]die|drame)\b/i.test(low)) {
    add("fr-FR");
  }
  if (/[ßäöü]/.test(sample) || /\b(?:und|der|die|das|nicht|sich|mit|einem|einer|durch|gegen|über|abenteuer|komödie|krimi)\b/i.test(low)) {
    add("de-DE");
  }
  if (/\b(?:della|delle|degli|nella|questo|questa|anche|dopo|prima|storia|guerra|avventura|azione|commedia|drammatico|fantascienza)\b/i.test(low)) {
    add("it-IT");
  }
  if (/[ãõ]/.test(sample) || /\b(?:tamb[eé]m|depois|contra|sobre|hist[oó]ria|fam[ií]lia|mundo|guerra|a[cç][aã]o|fic[cç][aã]o|com[eé]dia)\b/i.test(low)) {
    add("pt-BR");
  }
  return langs;
}

function desktopMetadataQueries(item, title) {
  const tc = typeof window !== "undefined" && window.usTitleClean;
  const fields = ["_raw_name", "_provider_name", "original_name", "original_title", "o_name", "movie_name", "series_name", "title", "name", "display_name"];
  const seen = new Set();
  const queries = [];
  const pushQuery = (q) => {
    const cleaned = String(q || "").replace(/\s+/g, " ").replace(/^[\s\-_|:.]+|[\s\-_|:.]+$/g, "");
    const key = desktopEnigmaNorm(cleaned);
    if (key.length < 2 || seen.has(key)) return;
    seen.add(key);
    queries.push(cleaned);
  };
  for (const raw of [title, ...fields.map(field => item && item[field])]) {
    if (!raw) continue;
    if (tc && tc.tmdbSearchAliases) {
      for (const alias of tc.tmdbSearchAliases(raw)) {
        pushQuery(alias);
        if (queries.length >= 6) return queries;
      }
    }
    if (typeof tmdbQueries === "function") {
      const variants = tmdbQueries(raw);
      const clean = desktopEnigmaNorm(variants.base);
      const fuller = variants.filter(variant => desktopEnigmaNorm(variant).includes(" ") || !clean.includes(" "));
      for (const query of fuller.length ? fuller : [variants.base]) {
        pushQuery(query);
        if (queries.length >= 6) return queries;
      }
    }
  }
  // If primary query has a colon franchise prefix (e.g. "X-Men: Fénix oscura"), also keep the part after ":" as a fallback alias
  if (queries.length && queries.length < 6 && queries[0].includes(":")) {
    const afterColon = queries[0].split(":").slice(1).join(":").trim();
    if (afterColon.split(/\s+/).length >= 2) pushQuery(afterColon);
  }
  return queries;
}

function desktopMetadataHint(item, title, year) {
  const countries = { TR: "tr", KR: "ko", JP: "ja", CN: "zh", IN: "hi", TH: "th", ID: "id", MY: "ms", PH: "tl", EG: "ar", SA: "ar", AE: "ar", FR: "fr", DE: "de", IT: "it", ES: "es", MX: "es", AR: "es", LAT: "es", GB: "en", UK: "en", US: "en", RU: "ru", NL: "nl", PL: "pl", PT: "pt", BR: "pt", SE: "sv", NO: "no", DK: "da" };
  const tags = [...String(title || "").matchAll(/(?:^|[[(_|\s-])([A-Z]{2,3})(?=$|[\])_|\s-])/g)].map(match => match[1]);
  const country = [item?.country_code, item?.origin_country, ...tags]
    .flat().map(code => String(code || "").toUpperCase()).find(code => countries[code]) || "";
  const imdb = [item?.imdb_id, item?.imdb, item?.external_imdb_id]
    .map(value => String(value || "").match(/tt\d{5,10}\b/i)?.[0].toLowerCase()).find(Boolean) || "";
  const tmdb = [item?.tmdb_id, item?.tmdbid, item?.tmdb]
    .map(value => String(value || "").match(/(?:^|[/\s])([1-9]\d{1,8})(?!\d)/)?.[1]).find(Boolean) || "";
  const tc = typeof window !== "undefined" && window.usTitleClean;
  const resolvedYear = year || (tc && tc.extractYear ? tc.extractYear(title) : "") || "";
  return { country: country === "UK" ? "GB" : country, language: countries[country] || "", imdb, tmdb, year: resolvedYear, overview: String(item?.overview || item?.plot || item?.description || "") };
}

function desktopWordOverlap(a, b, minimumLength = 0, compareUnion = false) {
  const words = value => new Set(desktopEnigmaNorm(value).split(" ").filter(word => word.length > minimumLength));
  const left = words(a), right = words(b);
  if (!left.size || !right.size) return 0;
  const shared = [...left].filter(word => right.has(word)).length;
  return shared / Math.max(1, compareUnion ? left.size + right.size - shared : Math.max(left.size, right.size));
}

function desktopMetadataScore(query, row, type, requested, hint, imdbMatch, extraNames) {
  const title = desktopEnigmaNorm(query);
  if (!title) return 0;
  const rawNames = [row.title || row.name, row.original_title || row.original_name];
  if (Array.isArray(extraNames)) rawNames.push(...extraNames);
  const names = [...new Set(rawNames.map(desktopEnigmaNorm).filter(Boolean))];
  if (!names.length) return 0;

  const exact = names.includes(title);
  const overlap = Math.max(0, ...names.map(name => desktopWordOverlap(title, name)));
  const dice = Math.max(0, ...names.map(name => desktopDiceSimilarity(title, name)));
  const arabic = /[\u0600-\u06ff]/.test(query);
  const qTokens = title.split(" ").filter(Boolean);
  const multiword = qTokens.length >= 2;

  const suffix = names.some(name => name.startsWith(title + " ") || title.startsWith(name + " ") || name.endsWith(" " + title) || title.endsWith(" " + name));
  const subset = multiword && names.some(name => {
    const cTokens = name.split(" ").filter(Boolean);
    if (cTokens.length < qTokens.length || cTokens.length - qTokens.length > 3) return false;
    const cSet = new Set(cTokens);
    return qTokens.every(tok => cSet.has(tok));
  });

  // Enigma2 tmdb_impl.py strong title gate: exact, prefix/suffix, subset, or high fuzzy similarity
  const strong = exact ||
    (multiword && (suffix || subset || overlap >= .72 || (overlap >= .62 && dice >= .78) || (arabic && dice >= .76))) ||
    (!multiword && title.length >= 6 && dice >= .86);

  const actualYear = yearOf(type === "tv" ? row.first_air_date : row.release_date);
  const distance = hint.year && actualYear ? Math.abs(Number(hint.year) - Number(actualYear)) : null;
  const countryMatch = !!hint.country && (row.origin_country?.includes(hint.country) ||
    row.production_countries?.some(entry => entry.iso_3166_1 === hint.country) ||
    hint.language === row.original_language);
  const description = hint.overview.length >= 24 && String(row.overview || "").length >= 24 ?
    desktopWordOverlap(hint.overview, row.overview, 2, true) : 0;
  const pop = Number(row.popularity) || 0;
  const yearConflict = distance !== null && distance >= 3;

  // Accept verified multiword matches, exact matches with year/country/plot/Arabic-lang,
  // or prominent single-word exact matches when no year/country contradicts them.
  const singleWordOk = exact && !yearConflict && (
    distance === 0 || distance === 1 || countryMatch || description >= .16 ||
    (arabic && row.original_language === "ar") ||
    (pop >= 8 && (!hint.country || countryMatch))
  );

  const verified = imdbMatch || (strong && !yearConflict && (multiword || singleWordOk));
  if (!verified) return 0;

  const yearBonus = distance === 0 ? .16 : distance === 1 ? .05 : 0;
  const countryBonus = countryMatch ? .12 : 0;
  const plotBonus = description >= .28 ? .16 : description >= .16 ? .08 : 0;
  const shape = exact ? 1 : suffix ? .96 : subset ? .91 : Math.max(overlap, dice);
  const score = shape + yearBonus + countryBonus + plotBonus - (type === requested ? 0 : .22) + Math.min(.025, pop / 12000);
  if (!imdbMatch && type !== requested && score < .84 && !(exact && (countryMatch || yearBonus > 0))) return 0;
  return imdbMatch ? 2 : score;
}

async function desktopFindMetadata(title, year, media, item, language, get) {
  const requested = media === "series" ? "tv" : "movie";
  const alternate = requested === "tv" ? "movie" : "tv";
  const queries = desktopMetadataQueries(item, title);
  if (!queries.length) return null;
  const hint = desktopMetadataHint(item, title, year);
  const wantedYear = hint.year || year || "";
  const contentLangs = desktopDetectContentLangs(title, item, hint);

  let best = null;
  const rawCandidates = new Map();
  const trackCandidate = (row, type, rank) => {
    if (!row?.id || row.adult === true) return;
    const key = type + ":" + row.id;
    const actualYear = yearOf(type === "tv" ? row.first_air_date : row.release_date);
    const dist = wantedYear && actualYear ? Math.abs(Number(wantedYear) - Number(actualYear)) : null;
    if (dist !== null && dist >= 3) return;
    const priority = (type === requested ? 10 : 0) + (dist === 0 ? 12 : dist === 1 ? 6 : 0) + Math.max(0, 6 - rank) + Math.min(4, (Number(row.popularity) || 0) / 25);
    const prev = rawCandidates.get(key);
    if (!prev || priority > prev.priority) rawCandidates.set(key, { row, type, priority, dist });
  };

  const record = (rows, type, query, imdbMatch = false, extraNames = null) => {
    const list = (rows || []).slice(0, 20);
    for (let idx = 0; idx < list.length; idx++) {
      const row = list[idx];
      if (!row?.id || row.adult === true) continue;
      if (idx < 6) trackCandidate(row, type, idx);
      const score = desktopMetadataScore(query, row, type, requested, hint, imdbMatch, extraNames);
      if (score && (!best || score > best.score)) best = { row, type, score };
    }
  };

  // Direct authoritative TMDB ID from portal (trust unless year severely contradicts)
  if (hint.tmdb) {
    for (const t of [requested, alternate]) {
      const row = await get(t + "/" + hint.tmdb, { language });
      if (row && row.id) {
        const actualYear = yearOf(t === "tv" ? row.first_air_date : row.release_date);
        const dist = wantedYear && actualYear ? Math.abs(Number(wantedYear) - Number(actualYear)) : null;
        if (dist === null || dist <= 3) return { row, type: t, score: 2 };
      }
    }
  }
  if (hint.imdb) {
    const found = await get("find/" + hint.imdb, { external_source: "imdb_id", language });
    record(found?.[requested + "_results"], requested, queries[0], true);
    record(found?.[alternate + "_results"], alternate, queries[0], true);
    if (best?.score === 2) return best;
  }

  // Search languages: detected portal/content language first (e.g. es-ES for Spanish portals),
  // plus UI language (ar) and en-US so localized titles match on the very first pass.
  const searchLangs = (q) => {
    const langs = [];
    const push = (l) => { if (l && !langs.includes(l)) langs.push(l); };
    const hasAr = /[\u0600-\u06ff]/.test(q) || /[\u0600-\u06ff]/.test(String(title || ""));
    if (hasAr) {
      push(language || "ar");
      push("en-US");
    } else {
      for (const cl of contentLangs.slice(0, 2)) push(cl);
      push("en-US");
      if (language && language !== "en-US" && /[^\x00-\x7f]/.test(q)) push(language);
    }
    return langs;
  };

  const search = (type, query, scoped, lang) => {
    const params = { query, language: lang || "en-US", include_adult: "false" };
    if (scoped && wantedYear) params[type === "tv" ? "first_air_date_year" : "year"] = wantedYear;
    return get("search/" + type, params);
  };

  let firstCallOk = true;
  // Stage 1: requested media type across cleaned queries (with year, then without)
  for (let i = 0; i < queries.length; i++) {
    const query = queries[i];
    const attempts = wantedYear ? [true, false] : [false];
    for (const scoped of attempts) {
      for (const lang of searchLangs(query)) {
        const res = await search(requested, query, scoped, lang);
        if (i === 0 && !res) firstCallOk = false;
        record(res?.results, requested, query);
        if (best?.score >= 1.0) return best;
      }
      if (!firstCallOk) return best;
      if (best?.score >= .92) break;
    }
    if (best?.score >= .90) break;
  }

  // Stage 2: alternate media type (movie <-> tv) when requested match is weak or missing
  if (!best || best.score < .86) {
    for (const query of queries.slice(0, 3)) {
      for (const lang of searchLangs(query)) {
        const res = await search(alternate, query, !!wantedYear, lang);
        record(res?.results, alternate, query);
        if (best?.type === alternate && best.score >= .88) return best;
      }
    }
  }

  // Stage 3: multi-search last resort (even when provider year was wrong/misfiled)
  if (!best || best.score < .72) {
    for (const lang of searchLangs(queries[0])) {
      const rows = (await search("multi", queries[0], false, lang))?.results || [];
      for (const type of [requested, alternate]) {
        record(rows.filter(row => row.media_type === type), type, queries[0]);
      }
      if (best?.score >= .86) break;
    }
  }

  // Stage 4: Localized title verification via TMDB /translations + /alternative_titles
  // Handles ANY foreign/regional title (e.g. "X-Men: Fénix oscura" -> "Dark Phoenix") where
  // TMDB's search index already found the right movie/series under an en-US or ar search.
  if ((!best || best.score < .80) && rawCandidates.size) {
    const top = [...rawCandidates.values()]
      .sort((a, b) => b.priority - a.priority)
      .slice(0, 3);
    for (const cand of top) {
      const extraNames = [];
      const tr = await get(cand.type + "/" + cand.row.id + "/translations", {});
      for (const entry of (tr?.translations || [])) {
        const t = entry?.data?.title || entry?.data?.name;
        if (t) extraNames.push(t);
      }
      if (extraNames.length) {
        for (const q of queries.slice(0, 3)) {
          record([cand.row], cand.type, q, false, extraNames);
        }
        if (best?.score >= .90) return best;
      }
      const alt = await get(cand.type + "/" + cand.row.id + "/alternative_titles", {});
      const altList = (alt?.titles || alt?.results || []).map(a => a?.title).filter(Boolean);
      if (altList.length) {
        for (const q of queries.slice(0, 3)) {
          record([cand.row], cand.type, q, false, altList);
        }
        if (best?.score >= .90) return best;
      }
    }
  }

  return best;
}

function desktopProviderIdentity(info) {
  return Object.fromEntries(
    ["tmdb_id", "tmdbid", "tmdb", "imdb_id", "imdb", "original_title", "original_name", "country_code", "origin_country"]
      .filter(key => info[key])
      .map(key => [key, info[key]])
  );
}

    } catch (e) { console.warn('[US-PC-Suite] metadata-match.js:', e); }

    /* --- features.js --- */
    try {
/* Ultra Stalker for Windows — page side of the program's own features.
   - next episode: knows which episode is playing and which one comes after it
     (the player asks window.usDesktopNext; the next season is looked up when needed)
   - "a new version is ready" from the program's updater */
(function () {
  const N = window.usNative;
  if (!N) return;
  const $ = (id) => document.getElementById(id);
  const enc = encodeURIComponent;
  const json = async (url) => {
    const r = await fetch(url, { cache: "no-store" });
    const j = await r.json();
    if (!r.ok || (j && j.ok === false)) throw new Error((j && j.error) || "unavailable");
    return j;
  };

  /* ------------------------------------------------------------ next episode */
  let shown = null; // the season list on screen: { rows, series, season }
  let ctx = null; // the episode playing: { rows, index, series, season }
  const seasons = new Map(); // series id → its seasons (in order)
  const has = (name) => typeof window[name] === "function";
  if (has("renderInlineEpisodes")) {
    const orig = window.renderInlineEpisodes;
    window.renderInlineEpisodes = function (rows) {
      try {
        // eslint-disable-next-line no-undef
        shown = { rows: Array.isArray(rows) ? rows : [], series: activeSeries ? String(activeSeries.id) : "", season: activeSeason ? String(activeSeason.id) : "" };
      } catch (_) {
        shown = null;
      }
      return orig.apply(this, arguments);
    };
  }
  async function loadSeasons(series) {
    if (!series || seasons.has(series)) return;
    seasons.set(series, null);
    try {
      const j = await json("api/browse/seasons?item=" + enc(series));
      seasons.set(series, Array.isArray(j.seasons) ? j.seasons : []);
    } catch (_) {
      seasons.delete(series);
    }
  }
  if (has("openPlayerSheet")) {
    const orig = window.openPlayerSheet;
    window.openPlayerSheet = function (row) {
      ctx = null;
      if (row && shown && shown.series) {
        const i = shown.rows.findIndex((r) => r && r.id === row.id);
        if (i >= 0) {
          ctx = Object.assign({ index: i }, shown);
          loadSeasons(ctx.series);
        }
      }
      return orig.apply(this, arguments);
    };
  }
  const code = (r) => {
    const ep = Number(r.episode || 0) || 0;
    let c = r.season ? "S" + String(r.season).padStart(2, "0") : "";
    if (ep) c += "E" + String(ep).padStart(2, "0");
    const t = String(r.title || "").trim();
    return [c, t && !/^episode\s*\d+$/i.test(t) ? t : ep ? "Episode " + ep : ""].filter(Boolean).join(" · ");
  };
  function nextSeason(step = 1) {
    const list = ctx && seasons.get(ctx.series);
    if (!Array.isArray(list)) return null;
    const i = list.findIndex((s) => String(s.id) === ctx.season);
    return i >= 0 ? list[i + step] || null : null;
  }
  window.usDesktopNext = {
    info() {
      if (!ctx) return null;
      const r = ctx.rows[ctx.index + 1];
      if (r) return { label: code(r) };
      const s = nextSeason();
      return s ? { label: (s.title || "Next season") + " · Episode 1" } : null;
    },
    async play() {
      if (!ctx) return;
      let r = ctx.rows[ctx.index + 1];
      if (r) shown = { rows: ctx.rows, series: ctx.series, season: ctx.season };
      else {
        const s = nextSeason();
        if (!s) return;
        const j = await json("api/browse/episodes?series=" + enc(ctx.series) + "&season=" + enc(s.id));
        const rows = Array.isArray(j.episodes) ? j.episodes : [];
        if (!rows.length) return;
        shown = { rows, series: ctx.series, season: String(s.id) };
        r = rows[0];
      }
      window.openPlayerSheet(r);
    },
    // the episode before (the last one of the season before, at a season's first)
    prevInfo() {
      if (!ctx) return null;
      const r = ctx.rows[ctx.index - 1];
      if (r) return { label: code(r) };
      const s = nextSeason(-1);
      return s ? { label: (s.title || "Previous season") + " · Last episode" } : null;
    },
    async playPrev() {
      if (!ctx) return;
      let r = ctx.rows[ctx.index - 1];
      if (r) shown = { rows: ctx.rows, series: ctx.series, season: ctx.season };
      else {
        const s = nextSeason(-1);
        if (!s) return;
        const j = await json("api/browse/episodes?series=" + enc(ctx.series) + "&season=" + enc(s.id));
        const rows = Array.isArray(j.episodes) ? j.episodes : [];
        if (!rows.length) return;
        shown = { rows, series: ctx.series, season: String(s.id) };
        r = rows[rows.length - 1];
      }
      window.openPlayerSheet(r);
    },
    // the episodes of the season playing, to pick one from the player's drawer
    list() {
      return ctx ? ctx.rows.map((r, i) => ({ i, label: code(r), on: i === ctx.index, thumb: r.still || r.poster || r.cover || "" })) : [];
    },
    playAt(i) {
      if (!ctx || !ctx.rows[i]) return;
      shown = { rows: ctx.rows, series: ctx.series, season: ctx.season };
      window.openPlayerSheet(ctx.rows[i]);
    },
  };

  /* ------------------------------------------------------------ the "playing" bars next to the live channel
     Three real bars that only change their height on the graphics card. */
  function eqSync() {
    const on = document.querySelector("#browseItems .live-card.dk-on .item-title");
    document.querySelectorAll("#browseItems .us-eq").forEach((e) => {
      if (e.parentNode !== on) e.remove();
    });
    if (on && !on.querySelector(".us-eq")) {
      const eq = document.createElement("span");
      eq.className = "us-eq";
      eq.setAttribute("aria-hidden", "true");
      eq.innerHTML = "<i></i><i></i><i></i>";
      on.appendChild(eq);
    }
  }
  const items = $("browseItems");
  if (items) {
    let eqRaf = 0;
    const eqSched = () => { if (!eqRaf) eqRaf = requestAnimationFrame(() => { eqRaf = 0; eqSync(); }); };
    new MutationObserver(eqSched).observe(items, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
    eqSync();
  }

  /* ------------------------------------------------------------ updates */
  if (N.update) {
    let toast = null, said = "";
    const show = (s) => {
      if (!s || s.state !== "ready" || said === s.version) return;
      said = s.version;
      if (!toast) {
        toast = document.createElement("div");
        toast.className = "us-update";
        document.body.appendChild(toast);
        const st = document.createElement("style");
        st.textContent = `.us-update{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:2147482500;display:flex;align-items:center;gap:14px;flex-wrap:wrap;max-width:min(640px,calc(100vw - 40px));padding:12px 14px 12px 18px;border-radius:16px;background:var(--us-glass-strong,rgba(12,38,31,.94));border:1px solid var(--us-rim-gold,rgba(240,222,180,.42));backdrop-filter:blur(16px);box-shadow:0 20px 50px -18px #000;color:var(--us-ink,#f3e7c7);font-size:13.5px;line-height:1.45}
.us-update b{color:#fff6dc}.us-update .ar{display:block;direction:rtl;font-size:12px;color:var(--us-mute,#cdb98a);margin-top:2px}.us-update div{flex:1;min-width:220px}
.us-update button{appearance:none;border:1px solid var(--us-rim,rgba(240,222,180,.3));background:rgba(255,240,210,.06);color:var(--us-ink,#f6e7b8);border-radius:999px;padding:8px 16px;font:inherit;font-size:12.5px;font-weight:700;cursor:pointer;transition:filter .16s,background .16s}
.us-update button:hover{filter:brightness(1.12)}
.us-update button.go{background:var(--us-gold-grad,linear-gradient(135deg,#f3dfa6,#c9a25a));color:#1a1306;border-color:transparent}
body.us-mini .us-update{display:none}`;
        document.head.appendChild(st);
      }
      const v = String(s.version || "").replace(/[^\w.\-]/g, "");
      const AR = !!(window.USLang && window.USLang.ar);
      toast.innerHTML = AR
        ? `<div><b>نسخة جديدة ${v} جاهزة</b> · أعد التشغيل لتثبيت التحديث</div><button type="button" class="go">إعادة التشغيل الآن</button><button type="button" class="later">لاحقاً</button>`
        : `<div><b>Ultra Stalker ${v} is ready</b> · restart to update</div><button type="button" class="go">Restart now</button><button type="button" class="later">Later</button>`;
      toast.querySelector(".go").onclick = () => N.update.install();
      toast.querySelector(".later").onclick = () => toast.remove();
      if (!toast.isConnected) document.body.appendChild(toast);
    };
    N.update.onState(show);
    N.update.state().then(show, () => {});
  }
})();

    } catch (e) { console.warn('[US-PC-Suite] features.js:', e); }

    /* --- sources-ui.js --- */
    try {
/* Ultra Stalker for Windows — the Servers & Backup page, laid out for the program.

   The website's page stacks four big panels; here they become one page with a menu:
   a header with the counts, a list of sections on the left (Add · Manage · Import ·
   Backup) and one section at a time on the right. Manage shows the saved servers as a
   list to pick from instead of a drop-down. The page's own forms, buttons and code
   stay as they are — only where they sit changes. */
(function () {
  "use strict";
  if (!document.documentElement.classList.contains("us-app")) return;
  const $ = (id) => document.getElementById(id);
  if (!$("connectionPanel") || !$("managerPanel")) return;

  const SECTIONS = [
    ["connectionPanel", "Add a server", "إضافة سيرفر", "plus"],
    ["managerPanel", "My servers", "سيرفراتي", "servers"],
    ["importPanel", "Import a file", "استيراد ملف", "file"],
    ["backupPanel", "Backup & Restore", "باك اب الرسيفر", "backup"],
    ["keysPanel", "API Keys", "مفاتيح الـ API", "keys"],
  ];
  const ICONS = {
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    servers: '<svg viewBox="0 0 24 24"><rect x="3.5" y="4" width="17" height="6.5" rx="2"/><rect x="3.5" y="13.5" width="17" height="6.5" rx="2"/><path d="M7.5 7.25h.01M7.5 16.75h.01"/></svg>',
    file: '<svg viewBox="0 0 24 24"><path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z"/><path d="M14 3.5V8h4.5M12 11.5v5M9.5 14l2.5 2.5 2.5-2.5"/></svg>',
    backup: '<svg viewBox="0 0 24 24"><path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 9.5a4 4 0 0 1-.5 8.97"/><path d="M12 12v8M9 15l3-3 3 3"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>',
    pick: '<svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h10M4 17h7"/></svg>',
    keys: '<svg viewBox="0 0 24 24"><circle cx="7.5" cy="15.5" r="4.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg>',
  };
  // One language at a time: English, or Arabic when the program is set to Arabic.
  const AR = !!(window.USLang && window.USLang.ar);
  const L = (en, a) => (AR ? a : en);
  const esc = (t) => String(t || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  function build() {
    if ($("usSrv")) return;
    document.body.classList.add("us-srv-page");
    const main = document.querySelector("main.shell");
    const page = document.createElement("div");
    page.id = "usSrv";
    page.className = "us-srv";
    page.innerHTML =
      '<header class="us-srv-head"><div class="us-srv-title">' +
      '' + L("<h1>Your <span>servers</span></h1><p>Add, edit and import your Stalker, Xtream and M3U servers, and move them to and from the receiver.</p>", "<h1><span>سيرفراتك</span></h1><p>ضيف وعدّل واستورد سيرفرات الستالكر والـ Xtream والـ M3U، وانقلها من وإلى الرسيفر.</p>") + '</div>' +
      '<div class="us-srv-stats"><div><b id="usStatAll">—</b><span>' + L("Servers", "سيرفر") + '</span></div><div><b id="usStatPortal">—</b><span>Stalker</span></div><div><b id="usStatXtream">—</b><span>Xtream / M3U</span></div></div></header>' +
      '<div class="us-srv-body"><nav class="us-srv-nav" aria-label="Sections"></nav><div class="us-srv-stage"></div></div>';
    main.parentNode.insertBefore(page, main);
    const nav = page.querySelector(".us-srv-nav");
    const stage = page.querySelector(".us-srv-stage");
    if (!$("keysPanel")) {
      const kp = document.createElement("section");
      kp.id = "keysPanel";
      kp.className = "glass connection-panel keys-panel";
      kp.innerHTML =
        `<div class="connection-head"><h2>${L("API Keys", "مفاتيح الـ API")}</h2>` +
        `<p>${L("View and verify TMDB, Fanart.tv, SubDL, and SubSource keys imported from your Enigma2 backup (stored locally on this PC only).", "شوف واتأكد من تفعيل مفاتيح TMDB و Fanart.tv و SubDL و SubSource المستوردة من باك أب الإنيجما (محفوظة على جهازك فقط).")}</p></div>`;
      main.appendChild(kp);
    }
    for (const [id, en, ar, icon] of SECTIONS) {
      const panel = $(id);
      if (!panel) continue;
      const a = document.createElement("a");
      a.href = "#" + id;
      a.dataset.sec = id;
      a.innerHTML = `<i>${ICONS[icon]}</i><span><b>${L(en, ar)}</b></span><em></em>`;
      nav.appendChild(a);
      panel.classList.add("us-srv-sec");
      stage.appendChild(panel);
    }
    manageList();
    counts();
    mountReceiverKeysCard();
    applyPortalGlass();
    show(location.hash.slice(1));
    setTimeout(applyPortalGlass, 180);
  }

  /* one section at a time; the drawer's links and the page's own links lead here too */
  function show(id) {
    if (!SECTIONS.some((s) => s[0] === id)) id = "connectionPanel";
    document.querySelectorAll("#usSrv .us-srv-sec").forEach((p) => p.classList.toggle("on", p.id === id));
    document.querySelectorAll("#usSrv .us-srv-nav a, .dk-tools a[data-sec]").forEach((a) => {
      const current = a.dataset.sec === id;
      a.classList.toggle("on", current);
      if (current) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    applyPortalGlass();
    if (location.hash !== "#" + id) history.replaceState(history.state, "", "#" + id);
    window.scrollTo({ top: 0 });
  }
  document.addEventListener(
    "click",
    (e) => {
      const a = e.target.closest && e.target.closest('a[href^="#"], a[href^="sources.html#"], a[data-sec]');
      if (!a || !$("usSrv")) return;
      const id = a.dataset.sec || (a.getAttribute("href").split("#")[1] || "");
      if (!SECTIONS.some((s) => s[0] === id)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      show(id);
      if (document.body.classList.contains("dk-drawer-open")) {
        const x = document.querySelector(".dk-drawer-x");
        if (x) x.click();
      }
    },
    true,
  );
  window.addEventListener("hashchange", () => show(location.hash.slice(1)));

  /* My servers: a list to pick from (the page's drop-down stays, hidden, and drives the form) */
  function manageList() {
    const select = $("managerSelect");
    const panel = $("managerPanel");
    if (!select || panel.querySelector(".us-srv-list")) return;
    const wrap = document.createElement("div");
    wrap.className = "us-srv-manage";
    const list = document.createElement("div");
    list.className = "us-srv-listbox";
    list.innerHTML = `<label class="us-srv-find">${ICONS.search}<input type="search" placeholder="${L("Find a server", "دوّر على سيرفر")}" autocomplete="off"></label><div class="us-srv-list" role="listbox"></div>`;
    const edit = document.createElement("div");
    edit.className = "us-srv-edit";
    edit.innerHTML = `<div class="us-srv-empty">${ICONS.pick}<b>${L("Choose a server from the list", "اختار سيرفر من القايمة")}</b><span>${L("Pick one to edit it, change its order or remove it.", "اختار سيرفر من القايمة عشان تعدّله أو تغيّر ترتيبه أو تمسحه.")}</span></div>`;
    const grid = $("managerFields");
    const actions = panel.querySelector(".manager-actions");
    const result = $("managerResult");
    select.closest(".manager-select-wrap").after(wrap);
    wrap.append(list, edit);
    edit.append(grid, actions, result);
    const box = list.querySelector(".us-srv-list");
    const find = list.querySelector("input");
    function draw() {
      const q = find.value.trim().toLowerCase();
      const opts = [...select.options].filter((o) => o.value);
      box.innerHTML = opts.length
        ? opts
            .map((o) => {
              const m = o.text.match(/^(\d+)\s*—\s*(.*)$/) || [null, "", o.text];
              const parts = m[2].split(" · ");
              const kind = parts.length > 1 ? parts.pop() : "";
              const name = parts.join(" · ") || kind;
              return `<button type="button" role="option" data-v="${esc(o.value)}" class="${o.value === select.value ? "on" : ""}"${q && !m[2].toLowerCase().includes(q) ? " hidden" : ""}><i>${esc(m[1])}</i><span><b>${esc(name)}</b><small>${esc(kind)}</small></span></button>`;
            })
            .join("")
        : `<div class="us-srv-none">${L("No saved servers in this group yet", "مفيش سيرفرات هنا لسه")}</div>`;
      edit.classList.toggle("picked", !!select.value);
    }
    box.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-v]");
      if (!b || select.disabled) return;
      select.value = b.dataset.v;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      draw();
    });
    find.addEventListener("input", draw);
    new MutationObserver(draw).observe(select, { childList: true, attributes: true });
    select.addEventListener("change", draw);
    draw();
  }

  /* the header's counts, from the page's own group counts */
  function counts() {
    const read = () => {
      const n = (g) => {
        const el = document.querySelector(`.manager-group-tab[data-group="${g}"] .manager-group-count`);
        const v = el ? parseInt(el.textContent, 10) : NaN;
        return Number.isFinite(v) ? v : null;
      };
      const p = n("stalker"), x = n("xtream");
      if (p === null || x === null) return;
      $("usStatAll").textContent = p + x;
      $("usStatPortal").textContent = p;
      $("usStatXtream").textContent = x;
    };
    document.querySelectorAll(".manager-group-count").forEach((el) => new MutationObserver(read).observe(el, { childList: true, characterData: true, subtree: true }));
    read();
  }


  /* Receiver Backup API Keys (TMDB · Fanart.tv · SubDL · SubSource) */
  async function extractApiKeysConfFromZipBytes(bytes) {
    if (!bytes || !bytes.length) return "";
    if (!window.fflate) {
      await new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "vendor/fflate.min.js";
        s.onload = resolve;
        s.onerror = reject;
        document.head.appendChild(s);
      }).catch(() => {});
    }
    if (!window.fflate) return "";
    try {
      const files = window.fflate.unzipSync(new Uint8Array(bytes));
      if (!files || !files["api_keys.conf"]) return "";
      return new TextDecoder("utf-8").decode(files["api_keys.conf"]).replace(/^\uFEFF/, "");
    } catch (_) {
      return "";
    }
  }

  async function readSavedBackupBytes() {
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open("ultrastalker-web", 1);
        req.onerror = () => resolve(null);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains("kv")) req.result.createObjectStore("kv");
        };
        req.onsuccess = () => {
          try {
            const db = req.result;
            if (!db.objectStoreNames.contains("kv")) return resolve(null);
            const tx = db.transaction("kv", "readonly");
            const g = tx.objectStore("kv").get("base");
            g.onsuccess = () => resolve(g.result || null);
            g.onerror = () => resolve(null);
          } catch (_) { resolve(null); }
        };
      } catch (_) { resolve(null); }
    });
  }

  async function syncKeysFromBytes(bytes) {
    const confText = await extractApiKeysConfFromZipBytes(bytes);
    if (!confText) return null;
    const res = await fetch("/__api/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confText }),
    });
    return res.ok ? await res.json() : null;
  }

  function mountReceiverKeysCard() {
    const keysPanel = $("keysPanel");
    const backupPanel = $("backupPanel");

    const buildCardHtml = (isFull) =>
      `<div class="us-rkeys-head"><div><strong>${L("Receiver Backup API Keys", "مفاتيح الـ API من باك أب الرسيفر")}</strong>` +
      `<p>${L("Automatically imported from api_keys.conf when you restore an Enigma2 backup (stored locally on this PC only).", "تُستورد تلقائيًا من ملف api_keys.conf عند استرجاع باك أب الإنيجما 2 (محفوظة محليًا على جهازك فقط).")}</p></div>` +
      `<div class="us-rkeys-actions">` +
        (isFull ? `<label class="us-rkeys-upload">${L("Import ZIP / .conf", "استيراد ملف")}<input type="file" accept=".zip,.conf,.txt" hidden></label>` : "") +
        `<button type="button" class="us-rkeys-sync">${L("Sync from backup", "مزامنة من الباك أب")}</button>` +
        `<button type="button" class="us-rkeys-clear">${L("Clear", "مسح")}</button>` +
      `</div></div>` +
      `<div class="${isFull ? "us-rkeys-grid" : "us-rkeys-pills"}"></div><div class="us-rkeys-note"></div>`;

    const cards = [];
    if (keysPanel && !keysPanel.querySelector(".us-rkeys-card")) {
      const c = document.createElement("div");
      c.className = "us-rkeys-card us-rkeys-full";
      c.innerHTML = buildCardHtml(true);
      keysPanel.appendChild(c);
      cards.push({ el: c, full: true });
    }
    if (backupPanel && !backupPanel.querySelector(".us-rkeys-card")) {
      const c = document.createElement("div");
      c.className = "us-rkeys-card";
      c.innerHTML = buildCardHtml(false);
      backupPanel.appendChild(c);
      cards.push({ el: c, full: false });
    }
    if (!cards.length) return;

    const renderAll = (st) => {
      const p = st?.previews || {};
      const items = [
        ["TMDB", !!st?.tmdb, p.tmdb || "", L("Fast details, cast, backdrops & runtime", "تفاصيل سريعة وباكدروب ووقت الأفلام"), "tmdb", L("Paste TMDB API Key or Read Token…", "الصق مفتاح TMDB أو Read Token…")],
        ["Fanart.tv", !!st?.fanart, p.fanart || "", L("HD title logos & extra artwork", "لوجوهات HD وباكدروب إضافي"), "fanart", L("Paste Fanart.tv API Key…", "الصق مفتاح Fanart.tv…")],
        ["SubDL", !!st?.subdl, p.subdl || "", L("Online subtitles inside the player", "ترجمة أونلاين داخل المشغل"), "subdl", L("Paste SubDL API Key…", "الصق مفتاح SubDL…")],
        ["SubSource", !!st?.subsource, p.subsource || "", L("Extra online subtitle source", "مصدر ترجمة أونلاين إضافي"), "subsource", L("Paste SubSource API Key…", "الصق مفتاح SubSource…")],
      ];
      for (const { el, full } of cards) {
        const box = el.querySelector(full ? ".us-rkeys-grid" : ".us-rkeys-pills");
        if (!box) continue;
        if (full) {
          const prevVals = {};
          box.querySelectorAll("input[data-kfield]").forEach((inp) => {
            if (inp.value) prevVals[inp.dataset.kfield] = inp.value;
          });
          box.innerHTML = items
            .map(([name, on, mask, tip, field, ph]) =>
              `<div class="us-rkeys-item${on ? " on" : ""}">` +
                `<div class="us-rkeys-item-top"><b>${esc(name)}</b><span class="us-rkeys-badge${on ? " on" : ""}">${on ? L("Active", "مفعّل") : L("Not set", "غير مفعّل")}</span></div>` +
                `<small>${esc(tip)}</small>` +
                (mask ? `<code>${esc(mask)}</code>` : `<code class="empty">${L("No key loaded", "لا يوجد مفتاح")}</code>`) +
                `<div class="us-rkeys-inrow"><input type="password" class="us-rkeys-in" data-kfield="${field}" placeholder="${esc(ph)}" autocomplete="off" spellcheck="false" value="${esc(prevVals[field] || "")}"><button type="button" class="us-rkeys-eye" title="${esc(L("Show / Hide", "إظهار / إخفاء"))}">👁</button></div>` +
              `</div>`
            )
            .join("");
          if (!el.querySelector(".us-rkeys-save-bar")) {
            const bar = document.createElement("div");
            bar.className = "us-rkeys-save-bar";
            bar.innerHTML = `<button type="button" class="us-rkeys-save">${L("Save Manual Keys", "حفظ المفاتيح اليدوية")}</button>`;
            box.after(bar);
            bar.querySelector(".us-rkeys-save").onclick = async () => {
              const keys = {};
              const tmdb = (el.querySelector('input[data-kfield="tmdb"]')?.value || "").trim();
              const fanart = (el.querySelector('input[data-kfield="fanart"]')?.value || "").trim();
              const subdl = (el.querySelector('input[data-kfield="subdl"]')?.value || "").trim();
              const subsource = (el.querySelector('input[data-kfield="subsource"]')?.value || "").trim();
              if (tmdb) {
                if (tmdb.startsWith("eyJ") || tmdb.length > 64) keys.TMDB_READ_TOKEN = tmdb;
                else keys.TMDB_API_KEY = tmdb;
              }
              if (fanart) keys.FANART_API_KEY = fanart;
              if (subdl) keys.SUBDL_API_KEY = subdl;
              if (subsource) keys.SUBSOURCE_API_KEY = subsource;
              if (!Object.keys(keys).length) {
                setNotes(L("Paste at least one API key first.", "الصق مفتاح واحد على الأقل الأول."));
                return;
              }
              try {
                const res = await fetch("/__api/keys", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ keys }),
                });
                if (res.ok) {
                  el.querySelectorAll("input[data-kfield]").forEach((inp) => { inp.value = ""; });
                  renderAll(await res.json());
                  setNotes(L("Saved & activated your API keys!", "تم حفظ وتفعيل المفاتيح بنجاح!"));
                }
              } catch (_) {}
            };
            el.addEventListener("click", (e) => {
              const eye = e.target.closest(".us-rkeys-eye");
              if (!eye) return;
              const inp = eye.previousElementSibling;
              if (inp && inp.tagName === "INPUT") inp.type = inp.type === "password" ? "text" : "password";
            });
          }
        } else {
          box.innerHTML = items
            .map(([name, on, _mask, tip]) => `<span class="us-rkeys-pill${on ? " on" : ""}" title="${esc(tip)}"><i></i><b>${esc(name)}</b><small>${on ? L("Active", "مفعّل") : L("Not set", "غير مفعّل")}</small></span>`)
            .join("");
        }
      }
    };

    const setNotes = (msg) => cards.forEach(({ el }) => { const n = el.querySelector(".us-rkeys-note"); if (n) n.textContent = msg; });

    const loadStatus = async (autoSyncIfEmpty = false) => {
      try {
        const r = await fetch("/__api/keys", { cache: "no-store" });
        const st = r.ok ? await r.json() : {};
        renderAll(st);
        if (autoSyncIfEmpty && !st.any) {
          const saved = await readSavedBackupBytes();
          if (saved) {
            const synced = await syncKeysFromBytes(saved);
            if (synced?.any) {
              renderAll(synced);
              setNotes(L("Activated keys from your saved Enigma2 backup.", "تم تفعيل المفاتيح تلقائيًا من باك أب الإنيجما المحفوظ."));
            }
          }
        }
      } catch (_) {}
    };

    const handleSync = async () => {
      setNotes(L("Checking saved backup…", "جاري فحص الباك أب المحفوظ…"));
      const saved = await readSavedBackupBytes();
      if (!saved) {
        setNotes(L("No saved Enigma2 backup found yet. Restore a backup file in Backup & Restore first.", "لا يوجد باك أب محفوظ بعد. استرجع ملف الباك أب من قسم الباك أب أو استورده هنا."));
        return;
      }
      const synced = await syncKeysFromBytes(saved);
      if (synced?.any) {
        renderAll(synced);
        setNotes(L("Keys synced and activated from api_keys.conf!", "تم تفعيل المفاتيح بنجاح من api_keys.conf!"));
      } else {
        setNotes(L("This backup did not contain api_keys.conf (or keys were empty).", "ملف الباك أب لا يحتوي على مفاتيح داخل api_keys.conf."));
      }
    };

    const handleClear = async () => {
      try {
        const r = await fetch("/__api/keys", { method: "DELETE" });
        if (r.ok) {
          renderAll(await r.json());
          setNotes(L("Cleared saved API keys.", "تم مسح المفاتيح المحفوظة."));
        }
      } catch (_) {}
    };

    for (const { el } of cards) {
      el.querySelector(".us-rkeys-sync").onclick = handleSync;
      el.querySelector(".us-rkeys-clear").onclick = handleClear;
      const up = el.querySelector('.us-rkeys-upload input[type="file"]');
      if (up) {
        up.addEventListener("change", async () => {
          const file = up.files && up.files[0];
          if (!file) return;
          try {
            let synced = null;
            if (/\.zip$/i.test(file.name)) {
              synced = await syncKeysFromBytes(await file.arrayBuffer());
            } else {
              const confText = (await file.text()).replace(/^﻿/, "");
              const res = await fetch("/__api/keys", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ confText }),
              });
              synced = res.ok ? await res.json() : null;
            }
            if (synced?.any) {
              renderAll(synced);
              setNotes(L("Imported & activated API keys!", "تم استيراد وتفعيل المفاتيح بنجاح!"));
            } else {
              setNotes(L("No valid API keys found in this file.", "لم يتم العثور على مفاتيح صالحة في هذا الملف."));
            }
          } catch (_) {}
          up.value = "";
        });
      }
    }

    if (backupPanel) {
      backupPanel.addEventListener("change", async (e) => {
        const input = e.target;
        if (!input || input.type !== "file" || !input.files || !input.files[0]) return;
        try {
          const buf = await input.files[0].arrayBuffer();
          const synced = await syncKeysFromBytes(buf);
          if (synced?.any) {
            renderAll(synced);
            setNotes(L("Imported & activated API keys from your Enigma2 backup!", "تم استيراد وتفعيل مفاتيح الـ API من باك أب الإنيجما بنجاح!"));
          }
        } catch (_) {}
      }, true);
    }

    loadStatus(true);
  }


  function applyPortalGlass() {
    // Styling is handled cleanly by unified @layer windowsGlass Royal Emerald Glass CSS in desktop-app.css
  }

  build();
})();

    } catch (e) { console.warn('[US-PC-Suite] sources-ui.js:', e); }

    /* --- cards.js --- */
    try {
/* Ultra Stalker for Windows — movie and series cards (Premium v2.9).

   Preserves the website's card structure (poster, title and facts below it), and adds:
   - Quality & language glass badges (4K · HDR · DV · HEVC · FHD · AR) from parse()
   - Season counts / movie runtimes fetched lazily (two at a time, cached locally)
   - Gold progress bar + episode badge (S02E05) + rich watch history for Continue Watching
   - Recent Live channel tracking for the Cinematic Hub */
(function () {
  "use strict";
  const QUALITY = /^(8K|4K|UHD|2160P?|FHD|1080P?|HD|720P?|SD|HEVC|H\.?265|X265|3D|HDR10?\+?|DV|DOLBY ?VISION)$/i;
  const LANG = /^(AR|EN|FR|DE|ES|IT|TR|PT|NL|RU|PL|IN|HI|FA|KU|UR|KR|KO|JP|JA|CN|ZH|GR|SE|NO|DK|FI|RO|AL|BG|HR|RS|EX|NF|MULTI|SUB|DUB|SUBS|VOSTFR|VF|VO|SH|OSN|AMZ|DSNP|HBO|APL|TOD|ST|YT)$/i;
  const COUNTRY = /^[A-Z]{2,3}$/;
  const TOKEN = /[A-Za-z0-9.+]{1,12}/g;

  const isQuality = (t) => QUALITY.test(t);
  const isLang = (t) => LANG.test(t);
  const normQ = (t) => {
    const u = t.toUpperCase().replace(/\s+/g, "");
    if (/^(2160P?|UHD)$/.test(u)) return "4K";
    if (/^1080P?$/.test(u)) return "FHD";
    if (/^720P?$/.test(u)) return "HD";
    if (/^(H\.?265|X265)$/.test(u)) return "HEVC";
    if (/^DOLBYVISION$/.test(u)) return "DV";
    return u;
  };
  const PREMIUM_Q = /^(8K|4K|HDR10?\+?|DV|HEVC)$/;

  /* "4K-AR - MobLand (2025) (GB)" → { title: "MobLand", quality: ["4K"], lang: ["AR"], year: "2025", country: "GB" } */
  function parse(raw) {
    let t = String(raw || "").replace(/\s+/g, " ").trim();
    const out = { title: t, quality: [], lang: [], year: window.USEngine?.desktopTitleYear?.(raw) || "", country: "" };
    if (!t) return out;
    const take = (tokens) => {
      for (const k of tokens) {
        if (isQuality(k)) out.quality.push(normQ(k));
        else if (isLang(k)) out.lang.push(k.toUpperCase());
      }
    };
    // a prefix made only of quality / language codes, then a separator
    for (let i = 0; i < 3; i++) {
      // shortest prefix first: "AR - Mission: Impossible" is AR + the title, not "AR - Mission"
      const m = t.match(/^[\[(|]?\s*([A-Za-z0-9.+]{1,12}(?:\s*[-_/| ]\s*[A-Za-z0-9.+]{1,12}){0,3}?)\s*[\])|]?\s*(?:[-|:•]+\s*|\|\s*)(?=\S)/);
      if (!m) break;
      const tokens = m[1].match(TOKEN) || [];
      if (!tokens.length || !tokens.every((k) => isQuality(k) || isLang(k))) break;
      take(tokens);
      t = t.slice(m[0].length).trim();
    }
    // trailing (2025) (GB) [4K] | AR …
    for (let i = 0; i < 6; i++) {
      const m = t.match(/\s*(?:[(\[]\s*([^()\[\]]{1,24})\s*[)\]]|[|-]\s*([A-Za-z0-9 +.]{2,14}))\s*$/);
      if (!m) break;
      const inner = (m[1] || m[2] || "").trim();
      const tokens = inner.match(TOKEN) || [];
      if (/^(19|20)\d{2}$/.test(inner)) out.year = out.year || inner;
      else if (tokens.length && tokens.every((k) => isQuality(k) || isLang(k))) take(tokens);
      else if (COUNTRY.test(inner) && m[1]) out.country = out.country || inner;
      else break;
      const rest = t.slice(0, t.length - m[0].length).trim();
      if (!rest) break;
      t = rest;
    }
    const tc = window.usTitleClean;
    if (tc && tc.extractYear && !out.year) out.year = tc.extractYear(raw) || "";
    const cleaned = (tc && tc.displayTitle) ? tc.displayTitle(raw) : (window.USEngine?.desktopMetadataTitle?.(t) || t);
    const stripped = (cleaned || t)
      .replace(/[\u2705\u2714\u2B50\u{1F300}-\u{1FAFF}\uFE0F]/gu, " ")
      .replace(/\b\d{1,2}[.\/-]\d{1,2}[.\/-](?:19|20)\d{2}\b/g, " ")
      .replace(/\b(?:19|20)\d{2}[.\/-]\d{1,2}[.\/-]\d{1,2}\b/g, " ")
      .replace(/\s+/g, " ")
      .replace(/[\s\-|:•]+$/, "")
      .trim();
    out.title = stripped || t.replace(/[\s\-|:•]+$/, "").trim() || out.title;
    out.quality = [...new Set(out.quality)].slice(0, 2);
    out.lang = [...new Set(out.lang)].slice(0, 2);
    return out;
  }

  window.usCards = { parse };
  if (typeof document === "undefined" || !document.documentElement.classList.contains("us-app")) return;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const enc = encodeURIComponent;
  const isAr = () => !!(window.USLang && window.USLang.ar);
  const ICON = {
    star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.75 5.7 6.25.85-4.55 4.35 1.12 6.2L12 16.9l-5.57 3 1.12-6.2L3 9.35l6.25-.85z"/></svg>',
    seasons: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l9 4.8-9 4.8-9-4.8z"/><path d="M3.5 12.4L12 17l8.5-4.6"/><path d="M3.5 16.4L12 21l8.5-4.6"/></svg>',
    time: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 6.2v11.6a.9.9 0 0 0 1.37.77l9.1-5.8a.9.9 0 0 0 0-1.54l-9.1-5.8A.9.9 0 0 0 8.5 6.2z"/></svg>',
    info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.8v.4"/></svg>',
  };

  /* ------------------------------------------------------------ small memories */
  const store = {
    get(k, d) {
      try {
        const v = JSON.parse(localStorage.getItem(k));
        return v == null ? d : v;
      } catch (_) {
        return d;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
      } catch (_) {}
    },
  };
  const account = () => ($("browseAccount") && $("browseAccount").value) || "";
  const keyOf = (title) => account() + "|" + String(title || "").replace(/\s+/g, " ").trim().toLowerCase();

  // season counts, kept for a week (the same series on the same server)
  const SEASONS = "us-desk-season-counts";
  const seasonCounts = store.get(SEASONS, {});
  const WEEK = 7 * 864e5;
  function knownSeasons(k) {
    const v = seasonCounts[k];
    return v && Date.now() - v[1] < WEEK ? v[0] : 0;
  }
  let seasonSave = 0;
  function rememberSeasons(k, n) {
    seasonCounts[k] = [n, Date.now()];
    clearTimeout(seasonSave);
    seasonSave = setTimeout(() => {
      const keys = Object.keys(seasonCounts);
      if (keys.length > 3000) keys.sort((a, b) => seasonCounts[a][1] - seasonCounts[b][1]).slice(0, keys.length - 2500).forEach((x) => delete seasonCounts[x]);
      store.set(SEASONS, seasonCounts);
    }, 800);
  }

  // movies' running times, kept for a month: { key: [minutes, at] }
  const RUNTIMES = "us-desk-runtimes";
  const runtimes = store.get(RUNTIMES, {});
  function knownRuntime(k) {
    const v = runtimes[k];
    if (!v || Date.now() - v[1] >= 30 * 864e5) return -1;
    const m = Number(v[0]);
    if (m > 0 && m < 20) return -1; // self-heal bogus 1m/2m provider durations
    return m;
  }
  let runtimeSave = 0;
  function rememberRuntime(k, n) {
    runtimes[k] = [n, Date.now()];
    clearTimeout(runtimeSave);
    runtimeSave = setTimeout(() => {
      const keys = Object.keys(runtimes);
      if (keys.length > 4000) keys.sort((a, b) => runtimes[a][1] - runtimes[b][1]).slice(0, keys.length - 3200).forEach((x) => delete runtimes[x]);
      store.set(RUNTIMES, runtimes);
    }, 800);
  }

  // what you watched: { key: { p: 0..1, ep: "S02E05", at, title, poster, item, media, account } }
  const WATCH = "us-desk-watching";
  const watched = () => store.get(WATCH, {});

  /* ------------------------------------------------------------ the card */
  const seasonsLabel = (n) => n + (n === 1 ? " Season" : " Seasons");

  function factsOf(card) {
    const f = { rating: "", year: "", age: "", seasons: 0 };
    card.querySelectorAll(".poster-fact").forEach((el) => {
      const v = (el.textContent || "").trim();
      if (el.classList.contains("rating")) f.rating = v;
      else if (el.classList.contains("year")) f.year = v;
      else if (el.classList.contains("age")) f.age = v;
      else if (el.classList.contains("seasons")) f.seasons = parseInt(v, 10) || 0;
    });
    return f;
  }

  // a movie's running time, like the seasons chip of a series ("2h 28m")
  const timeLabel = (m) => (m >= 60 ? Math.floor(m / 60) + "h" + (m % 60 ? " " + (m % 60) + "m" : "") : m + "m");
  function runtimeFact(m) {
    const el = document.createElement("span");
    el.className = "poster-fact runtime usc-fact" + (m > 0 ? "" : " wait");
    el.innerHTML = ICON.time + '<span class="poster-fact-text">' + (m > 0 ? esc(timeLabel(m)) : "") + "</span>";
    return el;
  }

  // the page's own fact chip, with its seasons icon
  function seasonsFact(n) {
    const el = document.createElement("span");
    el.className = "poster-fact seasons usc-fact" + (n ? "" : " wait");
    el.innerHTML = ICON.seasons + '<span class="poster-fact-text">' + (n ? esc(seasonsLabel(n)) : "") + "</span>";
    return el;
  }

  /* Enigma2-style 4-corner frosted glass capsules on .poster-frame:
     TL: Year (+Quality) · TR: Rating (★ 8.0) · BL: Seasons / Movie Runtime · BR: Age Rating */
  async function fetchTmdbMovieRuntime(rawTitle, year) {
    try {
      const clean = parse(rawTitle).title;
      if (!clean) return 0;
      const q = "/tmdb/search/movie?query=" + enc(clean) + (year ? "&year=" + enc(year) : "");
      const r = await fetch(q);
      if (!r.ok) return 0;
      const d = await r.json();
      const hit = d?.results?.[0];
      if (!hit?.id) return 0;
      const r2 = await fetch("/tmdb/movie/" + enc(hit.id));
      if (!r2.ok) return 0;
      const d2 = await r2.json();
      const rt = Number(d2?.runtime || 0);
      return rt >= 20 ? rt : 0;
    } catch (_) {
      return 0;
    }
  }

  function syncCapsules(card) {
    if (!card || !card.isConnected) return;
    const frame = card.querySelector(".poster-frame");
    if (!frame) return;
    const f = factsOf(card);
    const parsed = parse(card.dataset.t || card.querySelector(".item-title")?.textContent || card.title || "");
    const year = f.year || parsed.year || "";
    const quality = parsed.quality[0] || "";
    const ratingNum = parseFloat((f.rating || "").replace(/[^\d.]/g, ""));
    const rating = Number.isFinite(ratingNum) && ratingNum > 0 ? ratingNum.toFixed(1) : "";
    const age = f.age || "";

    let metaText = "";
    let metaIcon = "";
    const rtEl = card.querySelector(".poster-fact.runtime:not(.wait) .poster-fact-text");
    const seEl = card.querySelector(".poster-fact.seasons:not(.wait) .poster-fact-text");
    if (f.seasons > 0) {
      metaText = seasonsLabel(f.seasons);
      metaIcon = ICON.seasons;
    } else if (seEl && seEl.textContent.trim()) {
      metaText = seEl.textContent.trim();
      metaIcon = ICON.seasons;
    } else if (card.dataset.uscKey) {
      const isSeries = card.classList.contains("series-result");
      if (isSeries) {
        const n = knownSeasons(card.dataset.uscKey);
        if (n > 0) { metaText = seasonsLabel(n); metaIcon = ICON.seasons; }
      } else {
        const m = knownRuntime(card.dataset.uscKey);
        if (m >= 20) { metaText = timeLabel(m); metaIcon = ICON.time; }
      }
    }
    if (!metaText && rtEl && rtEl.textContent.trim()) {
      const txt = rtEl.textContent.trim();
      const isBogus = /^[1-9]m$|^1\dm$/.test(txt);
      if (!isBogus) { metaText = txt; metaIcon = ICON.time; }
    }

    const put = (cls, html, extraCls) => {
      let el = frame.querySelector("." + cls);
      if (!html) {
        if (el) el.remove();
        return;
      }
      if (!el) {
        el = document.createElement("span");
        el.setAttribute("aria-hidden", "true");
        frame.appendChild(el);
      }
      el.className = "usc-cap " + cls + (extraCls ? " " + extraCls : "");
      if (el.innerHTML !== html) el.innerHTML = html;
    };

    const tlHtml = year && quality
      ? `<span>${esc(year)}</span><em class="usc-cap-sep">·</em><b class="usc-cap-qtxt${PREMIUM_Q.test(quality) ? " gold" : ""}">${esc(quality)}</b>`
      : year ? esc(year)
      : quality ? `<b class="usc-cap-qtxt${PREMIUM_Q.test(quality) ? " gold" : ""}">${esc(quality)}</b>`
      : "";
    put("usc-cap-tl", tlHtml, "usc-cap-year");
    put("usc-cap-tr", rating ? (ICON.star + "<span>" + esc(rating) + "</span>") : "", "usc-cap-rate");
    put("usc-cap-bl", metaText ? (metaIcon + "<span>" + esc(metaText) + "</span>") : "", "usc-cap-meta");
    put("usc-cap-br", age ? esc(age) : "", "usc-cap-age" + (/^(18\+|R|NC-17|TV-MA|MA)$/i.test(age) ? " mature" : ""));
    const pf = card.querySelector(".poster-facts");
    if (pf && pf.style.display !== "none") pf.style.setProperty("display", "none", "important");
    const pc = card.querySelector(".poster-copy");
    if (pc && !pc.dataset.uscPad && document.body.classList.contains("desk")) {
      pc.dataset.uscPad = "1";
      pc.style.setProperty("padding-top", "36px", "important");
      pc.style.setProperty("padding-bottom", "14px", "important");
    }
  }

  // Upgrade missing provider posters only when their cards enter the viewport.
  // The browser's normal lazy image loader still owns valid provider art.
  const artworkQueue = [];
  let artworkRequests = 0;
  const artworkObserver = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      artworkObserver.unobserve(target);
      artworkQueue.push(target);
    }
    loadFallbackArtwork();
  }, { rootMargin: "120px" });

  function loadFallbackArtwork() {
    while (artworkRequests < 2 && artworkQueue.length) {
      const card = artworkQueue.shift();
      if (!card.isConnected) continue;
      const media = card.classList.contains("series-result") ? "series" : "vod";
      const token = card.dataset.item;
      const source = account();
      if (!window.USEngine?.hasWatchItem(token, source, media)) continue;
      artworkRequests++;
      window.USEngine.featuredMedia(token, source, media).then((metadata) => {
        if (!metadata?.poster || !card.isConnected || account() !== source) return;
        const image = card.querySelector(".poster-image");
        if (!image || new URL(metadata.poster, location.href).href === image.src) return;
        image.src = metadata.poster;
        const title = card.querySelector(".item-title");
        if (title && !title.textContent.trim() && metadata.title) title.textContent = metadata.title;
      }).catch(() => {}).finally(() => {
        artworkRequests--;
        loadFallbackArtwork();
      });
    }
  }

  function watchMissingPoster(card, image) {
    function schedule() {
      if (card.dataset.artworkQueued) return;
      card.dataset.artworkQueued = "1";
      artworkObserver.observe(card);
    }
    if (/(?:^|\/)poster-(?:movie|series)\.png(?:\?|$)/.test(image.getAttribute("src") || "")) schedule();
    else image.addEventListener("error", schedule, { once: true });
  }


  /* The card stays the website's card (poster, title and facts below it); it gets
     quality/language glass pills, a quick-info hover button, season/runtime chip,
     and a thin gold progress line + episode pill for what you started. */
  function enhance(card) {
    if (card.classList.contains("usc") || !card.dataset.item) return;
    const frame = card.querySelector(".poster-frame");
    const copy = card.querySelector(".poster-copy");
    const titleEl = copy && copy.querySelector(".item-title");
    if (!frame || !titleEl) return;
    card.classList.add("usc");
    const posterImg = frame.querySelector("img");
    if (posterImg) {
      posterImg.decoding = "async";
      if (!posterImg.getAttribute("loading")) posterImg.loading = "lazy";
      watchMissingPoster(card, posterImg);
    }
    const raw = (titleEl.textContent || card.title || "").trim();
    const parsed = parse(raw);
    if (card.closest("#browseItems, #favoritesResults, #localResults")) {
      const featured = /^TOP\b/i.test($("dkTvCat")?.textContent || $("itemsTitle")?.textContent || "");
      const displayTitle = featured ? parsed.title.replace(/^TOP\s*[-–—|:]\s*/i, "") : parsed.title;
      titleEl.textContent = displayTitle || raw;
      card.dataset.t = raw;
      if (parsed.year && !copy.querySelector(".poster-fact.year")) {
        const facts = copy.querySelector(".poster-facts") || copy.appendChild(document.createElement("div"));
        facts.classList.add("poster-facts");
        const year = document.createElement("span");
        year.className = "poster-fact year";
        year.textContent = parsed.year;
        facts.prepend(year);
      }
    }
    card.dataset.uscKey = keyOf(parsed.title);

    // 4-corner glass capsules (Year / Quality / Seasons-Runtime / Age) synced below

    const series = card.classList.contains("series-result");
    if (series && !factsOf(card).seasons) {
      let facts = copy.querySelector(".poster-facts");
      if (!facts) {
        facts = document.createElement("div");
        facts.className = "poster-facts";
        copy.appendChild(facts);
      }
      const n = knownSeasons(card.dataset.uscKey);
      facts.appendChild(seasonsFact(n));
      if (!n) watchSeasons(card);
    } else if (!series && (card.classList.contains("movie-result") || document.body.dataset.media === "vod" || (typeof browseMedia !== "undefined" && browseMedia === "vod"))) {
      let facts = copy.querySelector(".poster-facts");
      if (!facts) {
        facts = document.createElement("div");
        facts.className = "poster-facts";
        copy.appendChild(facts);
      }
      const m = knownRuntime(card.dataset.uscKey);
      if (m !== 0) {
        facts.appendChild(runtimeFact(m));
        if (m < 0) {
          card.dataset.uscRt = "1";
          watchSeasons(card);
        }
      }
    }
    const epPill = document.createElement("span");
    epPill.className = "usc-ep-pill";
    epPill.hidden = true;
    frame.appendChild(epPill);

    const bar = document.createElement("span");
    bar.className = "usc-bar";
    bar.innerHTML = "<i></i>";
    frame.appendChild(bar);
    progress(card);
    syncCapsules(card);
  }

  function progress(card) {
    const w = watched()[card.dataset.uscKey];
    const bar = card.querySelector(".usc-bar");
    const epPill = card.querySelector(".usc-ep-pill");
    if (!bar) return;
    card.classList.toggle("usc-watched", !!w);
    if (w) {
      bar.firstChild.style.width = Math.round(Math.min(1, Math.max(0.03, w.p || 0)) * 100) + "%";
      if (epPill) {
        epPill.textContent = w.ep || "";
        epPill.hidden = !w.ep;
      }
    } else if (epPill) {
      epPill.hidden = true;
    }
  }

  /* ------------------------------------------------------------ season counts (visible cards, two at a time) */
  const waiting = new Set();
  let busy = 0;
  const seen = "IntersectionObserver" in window
    ? new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) waiting.add(e.target);
        else waiting.delete(e.target);
      }
      pump();
    }, { rootMargin: "150px 0px" })
    : null;
  function watchSeasons(card) {
    if (seen) seen.observe(card);
  }
  function pump() {
    for (const card of [...waiting]) {
      if (busy >= 2) return;
      waiting.delete(card);
      seen.unobserve(card);
      if (!card.isConnected) continue;
      busy++;
      if (card.dataset.uscRt) {
        fetch("api/browse/runtime?item=" + enc(card.dataset.item), { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .then(async (j) => {
            let m = (j && Number(j.runtime)) || 0;
            if (m < 20) {
              const f = factsOf(card);
              const rawT = card.dataset.t || card.querySelector(".item-title")?.textContent || card.title || "";
              m = await fetchTmdbMovieRuntime(rawT, f.year || parse(rawT).year || "");
            }
            const slot = card.querySelector(".usc-fact.runtime.wait");
            rememberRuntime(card.dataset.uscKey, m >= 20 ? m : 0);
            if (slot) m >= 20 ? slot.replaceWith(runtimeFact(m)) : slot.remove();
            syncCapsules(card);
          })
          .catch(() => {
            const slot = card.querySelector(".usc-fact.runtime.wait");
            if (slot) slot.remove();
          })
          .finally(() => {
            busy--;
            pump();
          });
        continue;
      }
      fetch("api/browse/season-count?item=" + enc(card.dataset.item), { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          const n = j && Number(j.count);
          const slot = card.querySelector(".usc-fact.wait");
          if (Number.isSafeInteger(n) && n > 0) {
            rememberSeasons(card.dataset.uscKey, n);
            if (slot) slot.replaceWith(seasonsFact(n));
            syncCapsules(card);
          } else if (slot) slot.remove();
        })
        .catch(() => {
          const slot = card.querySelector(".usc-fact.wait");
          if (slot) slot.remove();
        })
        .finally(() => {
          busy--;
          pump();
        });
    }
  }

  /* ------------------------------------------------------------ remember what plays (the player tells us its time) */
  let playing = null; // { key, ep, title, poster, item, media, account }
  const has = (n) => typeof window[n] === "function";
  if (has("openPlayerSheet")) {
    const orig = window.openPlayerSheet;
    window.openPlayerSheet = function (row) {
      playing = null;
      try {
        const acc = account();
        // eslint-disable-next-line no-undef
        const series = row?.watchSeries || (typeof activeSeries !== "undefined" && row && (row.season || row.episode) ? activeSeries : null);
        if (acc && row) {
          if (series) {
            const ep = Number(row.episode || 0) || 0;
            const code = (row.season ? "S" + String(row.season).padStart(2, "0") : "") + (ep ? "E" + String(ep).padStart(2, "0") : "");
            const cleanTitle = parse(series.title || series.raw_title || "").title;
            playing = {
              key: keyOf(cleanTitle),
              ep: code,
              title: cleanTitle || series.title || "",
              poster: window.USEngine.art(series.id, "series") || series.poster || series.cover || series.screenshot_uri || "",
              item: String(series.id || ""),
              media: "series",
              account: acc,
            };
          } else if (row.media_type === "vod") {
            const cleanTitle = parse(row.title || row.raw_title || "").title;
            playing = {
              key: keyOf(cleanTitle),
              ep: "",
              title: cleanTitle || row.title || "",
              poster: window.USEngine.art(row.id, "vod") || row.poster || row.cover || row.screenshot_uri || "",
              item: String(row.id || ""),
              media: "vod",
              account: acc,
            };
          }
        }
      } catch (_) {}
      return orig.apply(this, arguments);
    };
  }
  setInterval(() => {
    if (window.__usContinueWatchingV50 || !playing || typeof window.usxState !== "function") return;
    const s = window.usxState();
    if (!s || s.live || !(s.d > 60) || !(s.t > 0)) return;
    const all = watched();
    const p = s.t / s.d;
    if (p > 0.95 && !playing.ep) delete all[playing.key];
    else {
      all[playing.key] = {
        p: +p.toFixed(3),
        seconds: Math.round(s.t),
        ep: playing.ep,
        at: Date.now(),
        title: playing.title,
        poster: window.USEngine.extras(playing.item)?.poster || playing.poster,
        backdrop: window.USEngine.extras(playing.item)?.backdrop || all[playing.key]?.backdrop || "",
        item: playing.item,
        media: playing.media,
        account: playing.account,
      };
    }
    const keys = Object.keys(all);
    if (keys.length > 500) keys.sort((a, b) => all[a].at - all[b].at).slice(0, keys.length - 400).forEach((x) => delete all[x]);
    store.set(WATCH, all);
    document.querySelectorAll(`:is(#browseItems, #favoritesResults, #localResults) .poster-card.usc[data-usc-key="${CSS.escape(playing.key)}"]`).forEach(progress);
    document.dispatchEvent(new CustomEvent("us-history-changed"));
  }, 5000);

  /* ------------------------------------------------------------ every card, now and later */
  let pendingCards = [];
  let rafId = 0;
  function flushCards() {
    rafId = 0;
    const batch = pendingCards.splice(0, 48);
    for (let i = 0; i < batch.length; i++) {
      if (batch[i].isConnected) enhance(batch[i]);
    }
    if (pendingCards.length) rafId = requestAnimationFrame(flushCards);
  }
  function enqueueCards(nodes) {
    let immediate = 0;
    for (let i = 0; i < nodes.length; i++) {
      const c = nodes[i];
      if (!c || c.classList.contains("usc")) continue;
      if (immediate < 24) {
        enhance(c);
        immediate++;
      } else {
        pendingCards.push(c);
      }
    }
    if (pendingCards.length && !rafId) rafId = requestAnimationFrame(flushCards);
  }
  function scan(root) {
    enqueueCards((root || document).querySelectorAll(":is(#browseItems, #favoritesResults, #localResults) .poster-card:not(.usc)"));
  }
  function start() {
    const boxes = ["browseItems", "favoritesResults", "localResults"].map($).filter(Boolean);
    if (!boxes.length) return;
    const pendingResync = new Set();
    let resyncRaf = 0;
    const observer = new MutationObserver((list) => {
      const added = [];
      const resync = new Set();
      for (const m of list) {
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1) continue;
          if (n.classList.contains("poster-card")) added.push(n);
          else if (n.classList.contains("poster-fact") || n.classList.contains("poster-facts")) {
            const c = n.closest(".poster-card.usc");
            if (c) resync.add(c);
          } else if (n.querySelector) n.querySelectorAll(".poster-card:not(.usc)").forEach((c) => added.push(c));
        }
      }
      if (added.length) enqueueCards(added);
      if (resync.size) {
        resync.forEach((c) => pendingResync.add(c));
        if (!resyncRaf) {
          resyncRaf = requestAnimationFrame(() => {
            resyncRaf = 0;
            const list = [...pendingResync];
            pendingResync.clear();
            for (let i = 0; i < list.length; i++) if (list[i].isConnected) syncCapsules(list[i]);
          });
        }
      }
    });
    boxes.forEach((box) => observer.observe(box, { childList: true, subtree: true }));
    scan();
    document.body.classList.add("usc-on");
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();

    } catch (e) { console.warn('[US-PC-Suite] cards.js:', e); }

    /* --- info.js --- */
    try {
/* Ultra Stalker for Windows — the Information card (Premium v2.9).

   Like the receiver's YELLOW key: a card over the details page (Classic)
   with the title's logo, a real tagline, rating capsules (IMDb · TMDB · age rating),
   quality and genres, a glass facts box (director, writers, release, running time,
   country, language, studio …), the full story and the cast in round portraits,
   lit by the backdrop and harmonized with the active desktop theme. */
(function () {
  "use strict";
  if (!document.documentElement.classList.contains("us-app")) return;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const isAr = () => !!(window.USLang && window.USLang.ar);
  const L = (en, ar) => (isAr() ? ar : en);
  const parse = (t) => (window.usCards && window.usCards.parse ? window.usCards.parse(t) : { title: String(t || ""), quality: [], lang: [] });
  const IC = {
    info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
    x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  };
  const CACHE = new Map();
  function load(item) {
    if (!CACHE.has(item)) CACHE.set(item, fetch("api/browse/info?item=" + encodeURIComponent(item), { cache: "no-store" }).then((r) => r.json()).then((j) => {
      if (!j || j.ok === false) throw new Error((j && j.error) || "unavailable");
      return j;
    }).catch((e) => {
      CACHE.delete(item);
      throw e;
    }));
    return CACHE.get(item);
  }
  const hrs = (m) => (m >= 60 ? Math.floor(m / 60) + L("h ", "س ") + (m % 60 ? (m % 60) + L("m", "د") : "") : m + L(" min", " دقيقة")).trim();
  const date = (d) => {
    const x = d ? new Date(d + "T00:00:00") : null;
    return x && !isNaN(x) ? x.toLocaleDateString(isAr() ? "ar-EG-u-nu-latn" : "en-GB", { day: "numeric", month: "long", year: "numeric" }) : "";
  };
  const STATUS = { "Returning Series": ["Still running", "مستمر"], Ended: ["Ended", "انتهى"], Canceled: ["Cancelled", "ملغي"], Released: ["Released", "معروض"], "In Production": ["In production", "قيد التصوير"], "Post Production": ["Coming soon", "قريباً"] };

  let dlg = null;
  async function open(item, hint = {}) {
    if (!item) return;
    close();
    dlg = document.createElement("dialog");
    dlg.className = "usi";
    dlg.setAttribute("data-no-tr", "");
    dlg.dir = isAr() ? "rtl" : "ltr";
    dlg.innerHTML = `<div class="usi-in"><div class="usi-load"><i></i>${esc(L("Loading information…", "جاري تحميل المعلومات…"))}</div></div>`;
    dlg.addEventListener("close", () => dlg && dlg.remove());
    dlg.addEventListener("click", (e) => {
      if (e.target === dlg || e.target.closest(".usi-x")) close();
    });
    document.body.appendChild(dlg);
    dlg.showModal();
    const mine = dlg;
    let j;
    try {
      j = await load(item);
    } catch (e) {
      if (mine !== dlg) return;
      dlg.querySelector(".usi-in").innerHTML = `<button type="button" class="usi-x" aria-label="${esc(L("Close", "إغلاق"))}">${IC.x}</button><div class="usi-load">${esc(L("Information is not available right now.", "المعلومات غير متاحة حالياً."))}</div>`;
      return;
    }
    if (mine !== dlg) return;
    paint(j, hint);
  }
  function paint(j, hint) {
    const p = parse(hint.raw_title || j.raw_title || j.title);
    const title = p.title || j.title;
    const tv = j.media === "series";
    const caps1 = [];
    if (j.imdb > 0) caps1.push(`<span class="usi-cap imdb"><b>IMDb</b>${esc(j.imdb.toFixed(1))}</span>`);
    if (j.tmdb > 0) caps1.push(`<span class="usi-cap tmdb"><b>TMDB</b>${esc(Number(j.tmdb).toFixed(1))}</span>`);
    if (j.age) caps1.push(`<span class="usi-cap age">${esc(j.age)}</span>`);
    const caps2 = [];
    p.quality.forEach((q) => caps2.push(`<span class="usi-cap gold">${esc(q)}</span>`));
    p.lang.forEach((q) => caps2.push(`<span class="usi-cap">${esc(q)}</span>`));
    (j.genres || []).slice(0, 4).forEach((g) => caps2.push(`<span class="usi-cap">${esc(g)}</span>`));
    const st = STATUS[j.status];
    const facts = [
      [tv ? L("Created by", "تأليف") : L("Director", "الإخراج"), (j.directors || []).join(", ")],
      [L("Writers", "الكتابة"), (j.writers || []).join(", ")],
      [tv ? L("First aired", "أول عرض") : L("Release", "تاريخ العرض"), date(j.release) || j.year],
      tv && j.last_air ? [L("Last aired", "آخر عرض"), date(j.last_air)] : null,
      tv ? [L("Seasons", "المواسم"), j.seasons ? j.seasons + (j.episodes ? " · " + j.episodes + " " + L("episodes", "حلقة") : "") : ""] : [L("Running time", "المدة"), j.runtime ? hrs(j.runtime) : ""],
      tv && j.runtime ? [L("Episode length", "مدة الحلقة"), hrs(j.runtime)] : null,
      [L("Status", "الحالة"), st ? L(st[0], st[1]) : j.status],
      [L("Country", "البلد"), (j.countries || []).join(", ")],
      [L("Language", "اللغة"), (j.languages || []).join(", ")],
      [tv ? L("Network", "الشبكة") : L("Studio", "الإنتاج"), (j.studios || []).join(", ")],
      [L("Budget", "الميزانية"), j.budget],
      [L("Box office", "الإيرادات"), j.revenue],
    ].filter((x) => x && x[1]);
    const cast = (j.cast || []).filter((c) => c.name).slice(0, 16);
    // Match the story language currently selected by the user on the Movie/Series detail page (العربية / English)
    const activeCopy = document.querySelector("#movieStage:not(.hidden) .us-story-copy, #seasonsStage:not(.hidden) #seriesStoryBox:not(.hidden) .us-story-copy, #seasonsStage:not(.hidden) #seriesOverview:not(.episodes-mode) .us-story-copy");
    const activeTagEl = document.querySelector("#movieStage:not(.hidden) #movieTagline:not(.hidden), #seasonsStage:not(.hidden) #seriesTagline:not(.hidden)");
    const tagText = (activeTagEl && activeTagEl.textContent.trim()) || j.tagline || "";
    const activeText = activeCopy ? (activeCopy.textContent || "").trim() : "";
    const usePageStory = activeText && !/^loading/i.test(activeText) && !/جاري التحميل/.test(activeText);
    const storyText = usePageStory ? activeText : (j.overview || "");
    const storyDir = usePageStory ? (activeCopy.getAttribute("dir") || (/[؀-ۿ]/.test(activeText) ? "rtl" : "ltr")) : (/[؀-ۿ]/.test(storyText) ? "rtl" : "auto");
    const bg = j.backdrop || j.poster || "";
    dlg.querySelectorAll(":scope > .usi-ambient, :scope > .usi-ambient-veil").forEach((n) => n.remove());
    if (bg) {
      const amb = document.createElement("div");
      amb.className = "usi-ambient";
      amb.style.backgroundImage = `url('${bg.replace(/'/g, "\\'")}')`;
      const veil = document.createElement("div");
      veil.className = "usi-ambient-veil";
      dlg.prepend(amb, veil);
    }
    dlg.querySelector(".usi-in").innerHTML =
      `<button type="button" class="usi-x" aria-label="${esc(L("Close", "إغلاق"))}">${IC.x}</button>` +
      `<div class="usi-hero">` +
        (bg ? `<div class="usi-hero-bg" style="background-image:url('${esc(bg)}')"></div>` : "") +
        `<div class="usi-hero-scrim"></div>` +
        `<div class="usi-hero-content">` +
          (j.logo ? `<img class="usi-logo" alt="${esc(title)}" src="${esc(j.logo)}">` : `<h2 dir="auto">${esc(title)}</h2>`) +
          (tagText ? `<p class="usi-tag" dir="auto">${esc(tagText)}</p>` : "") +
          `<div class="usi-hero-badges">` +
            (caps1.length ? `<div class="usi-caps">${caps1.join("")}</div>` : "") +
            (caps2.length ? `<div class="usi-caps">${caps2.join("")}</div>` : "") +
          `</div>` +
        `</div>` +
      `</div>` +
      `<div class="usi-body">` +
        (storyText ? `<p class="usi-story" dir="${esc(storyDir)}">${esc(storyText)}</p>` : "") +
        (facts.length ? `<div class="usi-facts-grid">${facts.map(([k, v]) => `<div class="usi-fact-cell"><dt>${esc(k)}</dt><dd><bdi>${esc(v)}</bdi></dd></div>`).join("")}</div>` : "") +
        (cast.length ? `<div class="usi-cast"><h3>${esc(L("Cast", "طاقم التمثيل"))}</h3><div class="usi-people">${cast.map((c) => `<div class="usi-p"><span>${c.photo ? `<img loading="lazy" alt="" src="${esc(c.photo)}">` : `<i>${esc(c.name.trim()[0] || "")}</i>`}</span><b dir="auto">${esc(c.name)}</b><small dir="auto">${esc(c.role || "")}</small></div>`).join("")}</div></div>` : "") +
      `</div>`;
    const logo = dlg.querySelector(".usi-logo");
    if (logo) logo.onerror = () => logo.replaceWith(Object.assign(document.createElement("h2"), { textContent: title, dir: "auto" }));
  }
  function close() {
    if (dlg) {
      const d = dlg;
      dlg = null;
      try {
        d.close();
      } catch (_) {}
      d.remove();
    }
  }

  /* the classic details page: an Info button next to the others */
  const seen = (id) => {
    const el = $(id);
    return !!el && !el.classList.contains("hidden") && el.getClientRects().length > 0;
  };
  function current() {
    /* eslint-disable no-undef */
    try {
      if (seen("movieStage") && typeof activeMovie !== "undefined" && activeMovie) return { item: activeMovie.id, row: activeMovie, box: $("movieHeroActions"), stage: $("movieStage") };
      if ((seen("seasonsStage") || seen("episodesStage")) && typeof activeSeries !== "undefined" && activeSeries) return { item: activeSeries.id, row: activeSeries, box: $("seriesHeroActions"), stage: $("seasonsStage") };
    } catch (_) {}
    /* eslint-enable no-undef */
    return null;
  }
  function paintHeroRatings(c) {
    if (!c || !c.item || !c.stage) return;
    const myItem = c.item;
    const meta = c.stage.querySelector(".series-meta");
    if (!meta) return;
    meta.querySelectorAll(".usi-hero-rate").forEach((el) => el.remove());
    load(myItem).then((j) => {
      const now = current();
      if (!now || now.item !== myItem || !now.stage) return;
      const m = now.stage.querySelector(".series-meta");
      if (!m) return;
      m.querySelectorAll(".usi-hero-rate").forEach((el) => el.remove());
      const badges = [];
      if (j && j.imdb > 0) {
        badges.push(`<button type="button" class="usi-cap imdb usi-hero-rate" title="IMDb"><b>IMDb</b><span>${esc(Number(j.imdb).toFixed(1))}</span></button>`);
      }
      if (j && j.tmdb > 0) {
        badges.push(`<button type="button" class="usi-cap tmdb usi-hero-rate" title="TMDB"><b>TMDB</b><span>${esc(Number(j.tmdb).toFixed(1))}</span></button>`);
      }
      if (!badges.length) return;
      // Hide ANY old plain single-star rating chip (even if re-rendered slightly later)
      const hideOldStars = (root) => {
        if (!root) return;
        root.querySelectorAll(".series-chip").forEach((chip) => {
          const txt = (chip.textContent || "").trim();
          if (chip.classList.contains("dk-gold") || /^★/.test(txt) || /★\s*\d/.test(txt)) {
            chip.setAttribute("data-us-old-rating", "1");
            chip.style.setProperty("display", "none", "important");
          }
        });
      };
      hideOldStars(m);
      setTimeout(() => hideOldStars(m), 250);
      setTimeout(() => hideOldStars(m), 900);
      const wrap = document.createElement("span");
      wrap.className = "usi-hero-rates usi-hero-rate";
      wrap.innerHTML = badges.join("");
      wrap.onclick = () => {
        const cur = current();
        if (cur) open(cur.item, cur.row);
      };
      const yearChip = m.querySelector(".dk-year");
      if (yearChip) yearChip.after(wrap);
      else m.prepend(wrap);
    }).catch(() => {});
  }
  function button() {
    const c = current();
    if (!c || !c.box) return;
    const host = c.box.querySelector(".trailer-actions") || c.box;
    let b = host.querySelector(".usi-btn");
    if (!b) {
      b = document.createElement("button");
      b.type = "button";
      b.className = "favorite-action usi-btn";
      b.innerHTML = IC.info + "<span>" + esc(L("Info", "معلومات")) + "</span>";
      b.title = L("Information (I)", "معلومات (I)");
      host.appendChild(b);
    }
    b.onclick = () => {
      const now = current();
      if (now) open(now.item, now.row);
    };
    paintHeroRatings(c);
  }
  document.addEventListener("us-details", () => {
    setTimeout(button, 60);
    setTimeout(button, 360);
    setTimeout(button, 1100);
  });
  ["movieHeroActions", "seriesHeroActions"].forEach((id) => {
    const el = $(id);
    if (!el) return;
    let t = 0;
    new MutationObserver(() => {
      if (el.querySelector(".usi-btn")) return;
      clearTimeout(t);
      t = setTimeout(button, 80);
    }).observe(el, { childList: true, subtree: true });
  });
  document.addEventListener("keydown", (e) => {
    if ((e.key !== "i" && e.key !== "I") || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target.closest && e.target.closest("input,textarea,[contenteditable]")) return;
    if (dlg) return close();
    const p = document.querySelector(".usp");
    if (p && p.getClientRects().length && getComputedStyle(p).display !== "none") return;
    const c = current();
    if (c) {
      e.preventDefault();
      open(c.item, c.row);
    }
  });

  const css = document.createElement("style");
  css.textContent = `
@keyframes usiIn{from{opacity:0;transform:scale(.96) translateY(8px)}to{opacity:1;transform:none}}
dialog.usi{position:fixed;inset:0;margin:auto;width:min(1180px,92vw);max-height:88vh;padding:0;border:0;border-radius:26px;background:var(--us-dialog-bg,#0d2a22);color:var(--us-ink,#f4ecdb);overflow:hidden;box-shadow:0 60px 140px -40px #000,0 0 0 1px var(--us-rim-gold,rgba(240,207,122,.28));font-family:"US Cairo","US Poppins",system-ui,"Segoe UI",sans-serif;animation:usiIn .22s cubic-bezier(.22,1,.36,1) both}
dialog.usi::backdrop{background:rgba(3,8,7,.74);backdrop-filter:blur(10px)}
.usi-in{position:relative;max-height:88vh;overflow:auto;scrollbar-width:thin;scrollbar-color:var(--us-gold-1,#c99b30) transparent}
.usi-bg{position:absolute;inset:0;background:center 22%/cover no-repeat;opacity:.32;pointer-events:none}
.usi-bg::after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,var(--us-dialog-bg,#0d2a22) 8%,color-mix(in srgb,var(--us-dialog-bg,#0d2a22) 62%,transparent) 55%,color-mix(in srgb,var(--us-dialog-bg,#0d2a22) 22%,transparent)),linear-gradient(0deg,var(--us-dialog-bg,#0d2a22),transparent 62%)}
.usi-load{position:relative;display:flex;align-items:center;justify-content:center;gap:12px;min-height:240px;font-size:15px;color:var(--us-mute,#cbbfa6)}
.usi-load i{width:22px;height:22px;border-radius:50%;border:2.5px solid rgba(240,207,122,.25);border-top-color:#f0cf7a;animation:usiSpin .9s linear infinite}
@keyframes usiSpin{to{transform:rotate(360deg)}}
.usi-x{all:unset;position:absolute;z-index:3;top:18px;right:18px;display:grid;place-items:center;width:42px;height:42px;border-radius:50%;cursor:pointer;color:var(--us-ink,#f4ecdb);background:rgba(255,255,255,.08);box-shadow:inset 0 0 0 1px var(--us-rim,rgba(255,255,255,.16));backdrop-filter:blur(12px);transition:background .18s,transform .18s}
dialog.usi[dir=rtl] .usi-x{right:auto;left:18px}
.usi-x:hover{background:rgba(255,255,255,.18);transform:scale(1.06)}
.usi-x svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round}
.usi-top{position:relative;display:grid;grid-template-columns:minmax(0,1.35fr) minmax(280px,.9fr);gap:34px;padding:44px 44px 18px}
.usi-logo{display:block;max-width:min(420px,90%);max-height:130px;object-fit:contain;object-position:left center;filter:drop-shadow(0 10px 30px rgba(0,0,0,.6))}
dialog.usi[dir=rtl] .usi-logo{object-position:right center}
.usi-main h2{margin:0;font-size:clamp(30px,3vw,46px);font-weight:700;line-height:1.1;background:linear-gradient(180deg,#fff9e8,#e9c46b);-webkit-background-clip:text;background-clip:text;color:transparent}
.usi-tag{margin:14px 0 0;font-size:15.5px;font-style:italic;color:var(--us-gold-1,#e2c48c)}
.usi-caps{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.usi-caps+.usi-caps{margin-top:9px}
.usi-cap{display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 14px;border-radius:999px;font-size:13.5px;font-weight:700;color:var(--us-ink,#f4ecdb);background:rgba(255,255,255,.07);box-shadow:inset 0 0 0 1px var(--us-rim,rgba(255,255,255,.16));backdrop-filter:blur(14px)}
.usi-cap b{font-size:11.5px;font-weight:900;letter-spacing:.04em;padding:3px 7px;border-radius:7px}
.usi-cap.imdb b{color:#111;background:#f5c518}
.usi-cap.tmdb b{color:#0d253f;background:linear-gradient(90deg,#90cea1,#01b4e4)}
.usi-cap.imdb,.usi-cap.tmdb{height:38px;padding:0 15px 0 6px;font-size:16px}
.usi-cap.age{color:#fff;box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.45)}
.usi-cap.gold{color:#1a1306;background:var(--us-gold-grad,linear-gradient(135deg,#fff3cc,#f0cf7a 40%,#c9962f));box-shadow:none}
.usi-story{margin:20px 0 0;font-size:15.5px;line-height:1.75;color:var(--us-ink,#e6dcc6);opacity:.92}
.usi-facts{align-self:start;margin-top:34px!important;display:grid;grid-template-columns:auto minmax(0,1fr);gap:11px 18px;margin:0;padding:22px 24px;border-radius:20px;background:var(--us-glass,rgba(255,255,255,.055));box-shadow:inset 0 0 0 1px var(--us-rim,rgba(255,255,255,.14));backdrop-filter:blur(18px)}
.usi-facts dt{font-size:12px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--us-gold-1,#cdb98a);white-space:nowrap;padding-top:2px}
dialog.usi[dir=rtl] .usi-facts dt{letter-spacing:0;font-size:13px}
dialog.usi[dir=rtl] .usi-bg::after{background:linear-gradient(270deg,var(--us-dialog-bg,#0d2a22) 8%,color-mix(in srgb,var(--us-dialog-bg,#0d2a22) 62%,transparent) 55%,color-mix(in srgb,var(--us-dialog-bg,#0d2a22) 22%,transparent)),linear-gradient(0deg,var(--us-dialog-bg,#0d2a22),transparent 62%)}
.usi-facts dd{margin:0;font-size:14.5px;font-weight:600;color:var(--us-ink,#f4ecdb);line-height:1.45;text-align:start}
.usi-cast{position:relative;padding:8px 44px 36px}
.usi-cast h3{margin:0 0 14px;font-size:19px;font-weight:700}
.usi-people{display:flex;gap:18px;overflow-x:auto;padding-bottom:6px;scrollbar-width:thin;scrollbar-color:var(--us-gold-1,#c99b30) transparent}
.usi-p{flex:none;width:104px;text-align:center;transition:transform .2s ease}
.usi-p:hover{transform:translateY(-3px)}
.usi-p span{display:grid;place-items:center;width:86px;height:86px;margin:0 auto 9px;border-radius:50%;overflow:hidden;background:var(--us-surface,#1a1510);box-shadow:0 0 0 2px var(--us-rim-gold,rgba(240,207,122,.45)),0 14px 28px -14px #000}
.usi-p img{width:100%;height:100%;object-fit:cover}
.usi-p i{font-style:normal;font-size:28px;color:var(--us-gold-1,#e9c46b)}
.usi-p b{display:block;font-size:13px;font-weight:700;line-height:1.3}
.usi-p small{display:block;margin-top:3px;font-size:11.5px;color:var(--us-mute,#a99f8c);line-height:1.3}
.usi-btn svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round}
@media(max-width:900px){.usi-top{grid-template-columns:1fr;padding:34px 26px 12px}.usi-cast{padding:8px 26px 28px}}
`;
  document.head.appendChild(css);
  window.usInfo = { open, close };
})();

    } catch (e) { console.warn('[US-PC-Suite] info.js:', e); }

    /* --- window-ui.js --- */
    try {
/* Ultra Stalker for Windows: the window's own buttons in the gold top bar
   (minimise · full screen / window · close). The program has no Windows frame. */
(function () {
  const W = window.usNative && window.usNative.win;
  if (!document.documentElement.classList.contains('us-app')) return;
  const isAr = () => !!(window.USLang && window.USLang.ar);
  const L = (en, ar) => (isAr() ? ar : en);
  // The program's own version where the website shows its own (drawer, footer).
  const appVersion = (window.US_APP && window.US_APP.version) || "";
  function showVersion() {
    if (!appVersion) return;
    const label = "Program · V" + appVersion;
    const v = document.getElementById("dkVer");
    if (v && v.textContent !== label) v.textContent = label;
    document.querySelectorAll(".footer").forEach((f) => {
      if (/Web · V/.test(f.textContent)) f.innerHTML = "<b>Ultra Stalker</b> · " + label;
    });
  }
  // the page writes its own version once the drawer is built: put ours back then
  let tries = 0;
  const keep = setInterval(() => {
    showVersion();
    if (++tries > 20) clearInterval(keep);
  }, 500);
  document.addEventListener("DOMContentLoaded", showVersion);
  // the clear top bar gets a shade once the page scrolls under it
  const scrolled = () => document.body && document.body.classList.toggle("us-scrolled", window.scrollY > 24);
  window.addEventListener("scroll", scrolled, { passive: true });
  document.addEventListener("DOMContentLoaded", scrolled);
  // A section change uses the current source. Keep the items stage (and its
  // three tabs) on screen while the shared browser loads the new categories.
  async function switchSection(event) {
    const tab = event.target.closest('#dkTvCats .dk-secseg button[data-go], #usPrimaryNav button[data-go]:not([data-go="home"])');
    if (!tab) return;
    const byId = (id) => document.getElementById(id);
    const account = byId("browseAccount").value;
    if (!account || byId("itemsStage").classList.contains("hidden")) return;
    event.stopPropagation();
    const media = tab.dataset.go;
    const column = byId("dkTvCats").querySelector(".dk-tvc-body");
    if (media === browseMedia && !column.querySelector(".us-section-retry")) return;

    browseMedia = media;
    syncMediaButtons();
    const loaded = loadCategories(true);
    const generation = categoryGeneration;
    // loadCategories has reset the old item request and history synchronously.
    showItems();
    const items = byId("browseItems");
    items.replaceChildren();
    byId("itemsSummary").textContent = "";
    byId("dkTvFind").value = "";
    byId("dkTvCat").textContent = mediaName(media);
    byId("dkTvCount").textContent = "";
    delete column.dataset.sig;
    const status = document.createElement("p");
    status.className = "us-section-status";
    status.setAttribute("role", "status");
    status.textContent = L("Loading " + tab.textContent.trim() + "…", "جاري تحميل " + tab.textContent.trim() + "…");
    column.replaceChildren(status);
    window.scrollTo({ top: 0, behavior: "instant" });

    await loaded;
    if (generation !== categoryGeneration || browseMedia !== media ||
        byId("browseAccount").value !== account || byId("itemsStage").classList.contains("hidden")) return;
    const categories = [...byId("browseCategories").querySelectorAll(".category")];
    if (categories.length) {
      const key = media === "itv" ? "us-web-livecat:" : "us-web-cat:" + media + ":";
      let remembered;
      try { remembered = localStorage.getItem(key + account); } catch (_) {}
      const category = categories.find((el) => (el.dataset.categoryId || "*") === remembered) || categories[0];
      await openCategory({ id: category.dataset.categoryId || "*", title: category.title }, false);
      return;
    }
    // Empty libraries and provider errors stay in the frame and can be retried.
    const empty = byId("browseCategories").querySelector(".empty");
    const summary = byId("browseStatus").textContent;
    status.textContent = /^0 (categories|قسم)/.test(summary) ? empty?.textContent || L("No categories returned.", "مفيش أقسام متاحة هنا.") : summary;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "us-section-retry";
    retry.textContent = L("Try again", "جرّب تاني");
    retry.onclick = () => tab.click();
    column.replaceChildren(retry);
    // A non-empty wall suppresses the poster placeholders when loading is over.
    items.replaceChildren(status);
  }
  document.addEventListener("click", switchSection, true);

  // The desktop auto-opens categories without pushing a history entry. Mark
  // that entry as the loaded wall before the details page pushes its own entry.
  function rememberWall(event) {
    if (event.type === "keydown" && !["Enter", " "].includes(event.key)) return;
    const card = event.target.closest("body.dk-vg-mode #browseItems .poster-card");
    if (!card || event.target.closest(".favorite-action,.usc-quick") || !activeCategory || !history.state?.usBrowse) return;
    history.replaceState({ ...history.state, view: "items", category: { ...activeCategory },
      account: document.getElementById("browseAccount").value, media: browseMedia,
      scrollY: window.scrollY, posterItem: card.dataset.item }, document.title);
  }
  document.addEventListener("click", rememberWall, true);
  document.addEventListener("keydown", rememberWall, true);
  window.addEventListener("popstate", ({state}) => {
    if (state?.view !== "items" || !state.posterItem) return;
    requestAnimationFrame(() => {
      const card = document.querySelector("#browseItems .poster-card[data-item=" + CSS.escape(state.posterItem) + "]");
      card?.focus({ preventScroll: true });
    });
  });

  // the story in the program's language, unless one was picked with the story buttons
  let storyLanguage = isAr() ? "ar" : "en";
  try { const v = localStorage.getItem("us-story-language"); if (v === "en" || v === "ar") storyLanguage = v; } catch (_) {}
  const storyObservers = new Map();
  function showTrailer(videoId, title) {
    const dialog = document.createElement("dialog");
    dialog.className = "us-trailer-dialog";
    dialog.setAttribute("aria-label", L("Trailer", "الإعلان الرسمي"));
    const header = document.createElement("header");
    const heading = document.createElement("strong");
    heading.textContent = title ? L("Trailer · ", "الإعلان · ") + title : L("Trailer", "الإعلان");
    heading.dir = "auto";
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = L("Close", "إغلاق");
    close.autofocus = true;
    close.onclick = () => dialog.close();
    header.append(heading, close);
    const frame = document.createElement("iframe");
    frame.title = heading.textContent;
    frame.setAttribute("credentialless", "");
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation");
    frame.allow = "autoplay; encrypted-media; fullscreen; picture-in-picture";
    frame.allowFullscreen = true;
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    const dismiss = () => dialog.close();
    const offline = document.createElement("p");
    offline.textContent = L("Could not connect to the trailer player.", "تعذّر الاتصال بمشغّل الإعلان.");
    offline.hidden = true;
    frame.onerror = () => { offline.hidden = false; };
    dialog.append(header, frame, offline);
    dialog.addEventListener("close", () => {
      window.removeEventListener("popstate", dismiss);
      dialog.remove();
    }, {once: true});
    window.addEventListener("popstate", dismiss);
    document.body.append(dialog);
    dialog.showModal();
    frame.src = "https://www.youtube-nocookie.com/embed/" + videoId + "?autoplay=1&playsinline=1";
  }
  const seasonStoryCache = new Map();
  const seasonObservers = new Map();
  function stripTashkeel(t) {
    return String(t || "").replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "").trim();
  }
  function cleanTagline(t) {
    return stripTashkeel(t).replace(/\s+/g, " ").replace(/^["'\u201c\u201d]+|["'\u201c\u201d]+$/g, "").trim();
  }

  document.addEventListener("us-details", async ({detail}) => {
    if (!detail || !["vod", "series"].includes(detail.media)) return;
    const series = detail.media === "series";
    const current = () => {
      try {
        const active = series ? (typeof activeSeries !== "undefined" ? activeSeries : null) : (typeof activeMovie !== "undefined" ? activeMovie : null);
        if (active && String(active.id) === String(detail.item)) return true;
      } catch (_) {}
      const st = document.getElementById(series ? "seasonsStage" : "movieStage");
      return !!(st && !st.classList.contains("hidden"));
    };
    if (!current()) return;
    const prefix = series ? "series" : "movie";
    const overview = document.getElementById(prefix + "Overview");
    const actions = document.getElementById(prefix + "HeroActions");
    const taglineEl = document.getElementById(prefix + "Tagline");
    storyObservers.get(prefix)?.disconnect();
    seasonObservers.get(prefix)?.disconnect();
    const existingStoryBox = series ? document.getElementById("seriesStoryBox") : null;
    if (existingStoryBox) existingStoryBox.classList.add("hidden");
    const observer = new MutationObserver(() => { mount(); if (series) syncSeriesStoryBox(); });
    storyObservers.set(prefix, observer);
    let payload = null;
    let arDirect = null;
    if (detail.tmdb && window.USEngine && typeof window.USEngine.tmdbGet === "function") {
      try {
        payload = await window.USEngine.tmdbGet((series ? "tv/" : "movie/") + detail.tmdb,
          { language: "en-US", append_to_response: "translations,videos" });
      } catch (_) { payload = null; }
      try {
        const hasArTr = (payload?.translations?.translations || []).some((r) => r.iso_639_1 === "ar" && r.data?.overview?.trim());
        if (!hasArTr) {
          arDirect = await window.USEngine.tmdbGet((series ? "tv/" : "movie/") + detail.tmdb, { language: "ar-SA" });
        }
      } catch (_) { arDirect = null; }
    }
    if (!current() || storyObservers.get(prefix) !== observer) return;
    // Enrich Details page with Fanart.tv HD ClearLogo / Backdrop when TMDB lacks one
    if (detail.tmdb) {
      const titleEl = document.getElementById(prefix + "Title");
      const bgEl = document.getElementById(prefix + "Backdrop");
      const needsLogo = titleEl && !titleEl.querySelector("img");
      const needsBg = bgEl && (bgEl.classList.contains("poster-fallback") || !bgEl.getAttribute("src"));
      if (needsLogo || needsBg) {
        fetch(`/__api/fanart?media=${series ? "tv" : "movie"}&tmdb=${encodeURIComponent(detail.tmdb)}&lang=${isAr() ? "ar" : "en"}`, { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .then((fa) => {
            if (!fa?.ok || !current()) return;
            if (fa.logo && titleEl && !titleEl.querySelector("img")) {
              const txt = titleEl.textContent.trim();
              const img = document.createElement("img");
              img.className = "us-title-logo";
              img.src = fa.logo;
              img.alt = txt;
              img.onerror = () => { titleEl.textContent = txt; };
              titleEl.textContent = "";
              titleEl.appendChild(img);
            }
            if (fa.backdrop && bgEl && (bgEl.classList.contains("poster-fallback") || !bgEl.getAttribute("src"))) {
              bgEl.onload = () => {
                if (current()) bgEl.classList.remove("poster-fallback");
              };
              bgEl.src = fa.backdrop;
            }
          })
          .catch(() => {});
      }
    }
    const translations = payload?.translations?.translations || [];
    const textFor = lang => stripTashkeel(translations.find(row => row.iso_639_1 === lang && row.data?.overview?.trim())?.data.overview || "");
    const tagFor = lang => cleanTagline(translations.find(row => row.iso_639_1 === lang && row.data?.tagline?.trim())?.data.tagline || "");
    const origOverview = (!overview.classList.contains("episodes-mode") && !overview.querySelector(".us-story-head"))
      ? overview.textContent.trim()
      : (series && typeof activeSeriesOverview === "string" ? activeSeriesOverview.trim() : "");
    const origLang = /[\u0600-\u06ff]/.test(origOverview) ? "ar" : "en";
    const stories = { ar: textFor("ar") || stripTashkeel(arDirect?.overview || ""), en: textFor("en") || stripTashkeel(payload?.overview || "") };
    const origTagline = taglineEl ? cleanTagline(taglineEl.textContent) : "";
    const taglines = {
      ar: tagFor("ar"),
      en: tagFor("en") || cleanTagline(payload?.tagline || "") || origTagline,
    };
    // Seed English season overviews already present in payload.seasons
    const baseSeasonEn = new Map();
    for (const s of (payload?.seasons || [])) {
      if (s && s.season_number != null && s.overview && s.overview.trim()) {
        baseSeasonEn.set(String(s.season_number), stripTashkeel(s.overview));
      }
    }

    function paintTagline() {
      if (!taglineEl) return;
      const ar = storyLanguage === "ar";
      const chosenTag = taglines[storyLanguage] || taglines[ar ? "en" : "ar"] || origTagline;
      if (chosenTag) {
        taglineEl.textContent = chosenTag;
        const tagAr = /[\u0600-\u06ff]/.test(chosenTag);
        taglineEl.dir = tagAr ? "rtl" : "ltr";
        taglineEl.lang = tagAr ? "ar" : "en";
        taglineEl.classList.remove("hidden");
      }
    }

    const videos = (payload?.videos?.results || []).filter(v => v.site === "YouTube" && v.type === "Trailer" && /^[a-zA-Z0-9_-]{11}$/.test(v.key));
    const trailer = videos.find(v => v.official) || videos[0];
    actions.querySelector(".us-trailer")?.remove();
    if (trailer) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "us-trailer";
      button.textContent = L("Trailer", "الإعلان");
      button.lang = isAr() ? "ar" : "en";
      button.setAttribute("aria-haspopup", "dialog");
      button.onclick = () => showTrailer(trailer.key, document.getElementById(prefix + "Title").textContent);
      actions.insertBefore(button, actions.querySelector(".series-season-stack"));
    }

    function renderStoryInto(container, activeStories, seasonLabel) {
      const head = document.createElement("div");
      head.className = "us-story-head";
      head.innerHTML = '<strong></strong><div role="group"><button type="button" lang="ar" data-lang="ar">العربية</button><button type="button" lang="en" data-lang="en">English</button></div>';
      const copy = document.createElement("p");
      copy.className = "us-story-copy";
      const note = document.createElement("small");
      note.className = "us-story-note";
      function paint() {
        const ar = storyLanguage === "ar";
        const useSeason = !!(activeStories && (activeStories.ar || activeStories.en));
        const pool = useSeason ? activeStories : stories;
        const chosen = pool[storyLanguage] || (!useSeason && origLang === storyLanguage ? origOverview : "");
        const other = pool[ar ? "en" : "ar"] || (!useSeason ? origOverview : (stories[storyLanguage] || stories[ar ? "en" : "ar"] || origOverview));
        head.dir = ar ? "rtl" : "ltr";
        head.lang = storyLanguage;
        head.querySelector("strong").textContent = useSeason && seasonLabel
          ? (ar ? `القصة · الموسم ${seasonLabel}` : `Story · Season ${seasonLabel}`)
          : (ar ? "القصة" : "Story");
        head.querySelector('[role="group"]').setAttribute("aria-label", ar ? "لغة القصة" : "Story language");
        head.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.lang === storyLanguage)));
        copy.textContent = chosen || other;
        copy.lang = chosen ? storyLanguage : pool[ar ? "en" : "ar"] ? (ar ? "en" : "ar") : origLang;
        copy.dir = copy.lang === "ar" ? "rtl" : "ltr";
        note.dir = head.dir;
        note.lang = storyLanguage;
        note.textContent = chosen ? "" : ar ? "الوصف العربي غير متاح لهذا العنوان." : "An English description is unavailable for this title.";
        paintTagline();
      }
      head.onclick = (e) => {
        const button = e.target.closest("button[data-lang]");
        if (!button) return;
        storyLanguage = button.dataset.lang;
        try { localStorage.setItem("us-story-language", storyLanguage); } catch (_) {}
        paint();
      };
      paint();
      container.replaceChildren(head, note, copy);
    }

    function mount() {
      if (!current() || overview.classList.contains("episodes-mode") || overview.querySelector(".us-story-head")) return;
      renderStoryInto(overview, null, "");
    }

    let seasonFetchToken = 0;
    let lastSyncedKey = "";
    function ensureSeriesStoryBox() {
      let box = document.getElementById("seriesStoryBox");
      if (!box) {
        box = document.createElement("div");
        box.id = "seriesStoryBox";
        box.className = "series-overview detail-overview hidden";
        overview.before(box);
      }
      return box;
    }

    async function syncSeriesStoryBox() {
      if (!series || !current()) return;
      const box = ensureSeriesStoryBox();
      const inEp = overview.classList.contains("episodes-mode");
      if (!inEp) {
        if (lastSyncedKey !== "off") {
          lastSyncedKey = "off";
          box.classList.add("hidden");
        }
        return;
      }
      const selBtn = document.querySelector("#seriesSeasonStack .series-season-btn.season-selected");
      const seasonNum = selBtn ? String(selBtn.dataset.seasonNumber || "").trim() : "";
      const syncKey = `ep:${seasonNum}:${storyLanguage}`;
      if (syncKey === lastSyncedKey && !box.classList.contains("hidden") && box.querySelector(".us-story-head")) return;
      lastSyncedKey = syncKey;
      box.classList.remove("hidden");
      const token = ++seasonFetchToken;

      if (!detail.tmdb || !seasonNum) {
        renderStoryInto(box, null, "");
        return;
      }
      const cacheKey = `${detail.tmdb}:${seasonNum}`;
      if (seasonStoryCache.has(cacheKey)) {
        const cachedSeason = seasonStoryCache.get(cacheKey);
        const hasOwn = !!(cachedSeason && (cachedSeason.ar || cachedSeason.en));
        renderStoryInto(box, hasOwn ? cachedSeason : null, hasOwn ? seasonNum : "");
        return;
      }
      // Show series story immediately while checking if this season has its own overview (zero flash/blank)
      const seedEn = baseSeasonEn.get(seasonNum) || "";
      renderStoryInto(box, seedEn ? { ar: "", en: seedEn } : null, seedEn ? seasonNum : "");
      try {
        const sp = await window.USEngine.tmdbGet(`tv/${detail.tmdb}/season/${encodeURIComponent(seasonNum)}`, {
          language: "en-US",
          append_to_response: "translations",
        });
        if (!current() || token !== seasonFetchToken || !overview.classList.contains("episodes-mode")) return;
        const sTr = sp?.translations?.translations || [];
        const sText = lang => stripTashkeel(sTr.find(r => r.iso_639_1 === lang && r.data?.overview?.trim())?.data.overview || "");
        const seasonStories = {
          ar: sText("ar"),
          en: sText("en") || stripTashkeel(sp?.overview || "") || seedEn,
        };
        seasonStoryCache.set(cacheKey, seasonStories);
        const hasOwn = !!(seasonStories.ar || seasonStories.en);
        renderStoryInto(box, hasOwn ? seasonStories : null, hasOwn ? seasonNum : "");
      } catch (_) {
        if (!current() || token !== seasonFetchToken || !overview.classList.contains("episodes-mode")) return;
        const fallback = seedEn ? { ar: "", en: seedEn } : null;
        seasonStoryCache.set(cacheKey, fallback || { ar: "", en: "" });
        renderStoryInto(box, fallback, fallback ? seasonNum : "");
      }
    }

    paintTagline();
    mount();
    observer.observe(overview, { childList: true, attributes: true, attributeFilter: ["class"] });
    if (series) {
      syncSeriesStoryBox();
      const stage = document.getElementById("seasonsStage");
      if (stage) {
        let stmr = 0;
        const sObs = new MutationObserver(() => {
          clearTimeout(stmr);
          stmr = setTimeout(syncSeriesStoryBox, 30);
        });
        sObs.observe(stage, { subtree: true, attributes: true, attributeFilter: ["class"] });
        seasonObservers.set(prefix, sObs);
      }
    }
  });

  if (W) {
  const I = {
    min: '<svg viewBox="0 0 24 24"><path d="M6 12.5h12"/></svg>',
    full: '<svg viewBox="0 0 24 24"><path d="M4 9V5a1 1 0 0 1 1-1h4M20 9V5a1 1 0 0 0-1-1h-4M4 15v4a1 1 0 0 0 1 1h4M20 15v4a1 1 0 0 1-1 1h-4"/></svg>',
    window: '<svg viewBox="0 0 24 24"><path d="M9 4v4a1 1 0 0 1-1 1H4M15 4v4a1 1 0 0 0 1 1h4M9 20v-4a1 1 0 0 0-1-1H4M15 20v-4a1 1 0 0 1 1-1h4"/></svg>',
    close: '<svg viewBox="0 0 24 24"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>',
  };
  function add() {
    const right = document.querySelector("#dkBar .dk-bar-right");
    if (!right) return setTimeout(add, 150);
    if (right.querySelector(".usw")) return;
    // The compact title bar hides the text visually; keep the button names.
    for (const button of right.querySelectorAll(".dk-qb")) {
      button.setAttribute("aria-label", button.textContent.trim());
      button.querySelector(".dk-ic")?.setAttribute("aria-hidden", "true");
    }
    const box = document.createElement("div");
    box.className = "usw";
    box.innerHTML =
      `<button type="button" class="dk-bar-icon usw-min" data-a="min" title="${L("Minimise", "تصغير")}">${I.min}</button>` +
      `<button type="button" class="dk-bar-icon usw-full" data-a="full" title="${L("Full screen (F11)", "ملء الشاشة (F11)")}">${I.full}</button>` +
      `<button type="button" class="dk-bar-icon usw-x" data-a="close" title="${L("Close", "إغلاق")}">${I.close}</button>`;
    right.appendChild(box);
    const closeBtn = box.querySelector(".usw-x");
    if (closeBtn) {
      closeBtn.style.setProperty("background", "linear-gradient(180deg, #dc2626, #b91c1c)", "important");
      closeBtn.style.setProperty("background-color", "#dc2626", "important");
      closeBtn.style.setProperty("border-color", "rgba(255, 190, 180, .6)", "important");
      closeBtn.style.setProperty("color", "#ffffff", "important");
      closeBtn.style.setProperty("box-shadow", "0 4px 12px -4px rgba(220, 38, 38, .7)", "important");
    }
    box.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-a]");
      if (b) W.cmd(b.dataset.a);
    });
    const paint = (s) => {
      document.documentElement.classList.toggle("us-full", !!(s && s.full));
      const f = box.querySelector(".usw-full");
      f.innerHTML = s && s.full ? I.window : I.full;
      f.title = s && s.full ? L("Window (F11)", "نافذة عادية (F11)") : L("Full screen (F11)", "ملء الشاشة (F11)");
    };
    W.onState(paint);
    paint(W.state());
  }
  // Esc leaves the player's full screen (a browser does this by itself; the program must)
  document.addEventListener(
    "keydown",
    (e) => {
      // F11: normally the program catches it first; this is the fallback
      if (e.key === "F11") {
        e.preventDefault();
        W.cmd("full");
        return;
      }
      if (e.key === "Escape" && document.fullscreenElement) {
        e.preventDefault();
        e.stopImmediatePropagation();
        document.exitFullscreen().catch(() => {});
      }
    },
    true
  );
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", add);
  else add();

  }
})();

    } catch (e) { console.warn('[US-PC-Suite] window-ui.js:', e); }

    /* --- premium-ui.js --- */
    try {
/* Ultra Stalker for Windows — Premium UI Suite (v1.0.0).
   - 3-Theme Switcher (Emerald Gold · Obsidian Cinema · Midnight Sapphire) synced with Electron
   - Continue Watching dashboard and shared navigation
   - Properly docked Instant Cinema Filter & Sort Bar inside #dkTvList (Movies & Series only)
   - Global Command Palette (Ctrl+K) across items, categories, portals & quick actions
   - Portal Pinning on #dkWelcome cards */
(function () {
  "use strict";
  if (typeof document === "undefined" || !document.documentElement.classList.contains("us-app")) return;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const isAr = () => !!(window.USLang && window.USLang.ar);
  const L = (en, ar) => (isAr() ? ar : en);

  const THEME_KEY = "us-desk-theme";
  const PIN_KEY = "us-desk-pinned-portals";
  const WATCH_KEY = "us-desk-watching";
  const LIVE_KEY = "us-desk-recent-live";
  const HERO_PIN_KEY = "us-desk-home-hero-pin";
  const HERO_META_KEY = "us-desk-home-hero-meta";
  const EXPIRY_KEY = "us-desktop-portal-expiry-v1";

  const THEMES = [
    { id: "emerald", en: "Emerald Gold", ar: "زمردي ذهبي", swatch: "linear-gradient(135deg,#1d5c4a,#0d2e24)" },
    { id: "obsidian", en: "Obsidian Cinema", ar: "أسود سينمائي ملكي", swatch: "linear-gradient(135deg,#23262d,#080a0d)" },
    { id: "sapphire", en: "Midnight Sapphire", ar: "ياقوتي ليلي", swatch: "linear-gradient(135deg,#1b3563,#091324)" },
  ];

  const ICONS = {
    palette: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18h1.2a2.3 2.3 0 0 0 1.6-3.9 2.2 2.2 0 0 1 1.6-3.7H18a3 3 0 0 0 3-3A7.4 7.4 0 0 0 12 3z"/><circle cx="7.5" cy="11.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="10.5" cy="7.8" r="1.1" fill="currentColor" stroke="none"/><circle cx="15" cy="8.2" r="1.1" fill="currentColor" stroke="none"/></svg>',
    search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>',
    pin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17v5M8 4h8l-1 6 3 3H6l3-3z"/></svg>',
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a.9.9 0 0 0 1.4.75l9.4-6.5a.9.9 0 0 0 0-1.5L9.4 4.75A.9.9 0 0 0 8 5.5z" fill="currentColor" stroke="none"/></svg>',
    tv: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5.5" width="18" height="12.5" rx="2.4"/><path d="M8 21h8M9 2.5l3 3 3-3"/></svg>',
    movie: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8.5" width="18" height="12" rx="2.2"/><path d="m3.6 8.5-.8-3.3 16.6-3.6.8 3.3zM8 4.4l2.2 3.6M13.2 3.3l2.2 3.6"/></svg>',
    series: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="18" height="13" rx="2.6"/><path d="M6.5 4h11"/><path d="m10.2 11 4.4 2.5-4.4 2.5z" fill="currentColor" stroke="none"/></svg>',
    portals: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.8"/></svg>',
    star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.6 5.4 6 .8-4.3 4.2 1 6L12 16.5 6.7 19.4l1-6L3.4 9.2l6-.8z" fill="currentColor" stroke="none"/></svg>',
    settings: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    sort: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M7 12h10M10 17h4"/></svg>',
  };

  const store = {
    get(k, d) {
      try {
        const v = JSON.parse(localStorage.getItem(k));
        return v == null ? d : v;
      } catch (_) {
        return d;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
      } catch (_) {}
    },
  };

  /* ------------------------------------------------------------ 1) Theme Engine */
  function currentTheme() {
    try {
      const t = localStorage.getItem(THEME_KEY);
      if (THEMES.some((x) => x.id === t)) return t;
    } catch (_) {}
    return "emerald";
  }
  function applyTheme(id, persist = true) {
    const valid = THEMES.some((x) => x.id === id) ? id : "emerald";
    if (valid === "emerald") delete document.documentElement.dataset.usTheme;
    else document.documentElement.dataset.usTheme = valid;
    if (persist) {
      try { localStorage.setItem(THEME_KEY, valid); } catch (_) {}
    }
    try {
      window.usNative?.win?.setTheme?.(valid);
    } catch (_) {}
    document.querySelectorAll(".us-theme-pop button[data-theme]").forEach((b) => {
      b.classList.toggle("on", b.dataset.theme === valid);
    });
  }
  applyTheme(currentTheme(), false);

  /* ------------------------------------------------------------ 2) Top Bar: Clean Theme & Quick Menu */
  let themePop = null;
  function closeThemePop() {
    if (themePop) themePop.classList.remove("on");
  }
  function mountTopControls() {
    const right = document.querySelector("#dkBar .dk-bar-right");
    if (!right) return setTimeout(mountTopControls, 200);
    if (right.querySelector(".us-prem-tools")) return;

    const wrap = document.createElement("div");
    wrap.className = "us-prem-tools";

    const thBtn = document.createElement("button");
    thBtn.type = "button";
    thBtn.className = "dk-bar-icon us-theme-btn";
    thBtn.title = L("Appearance Theme", "تغيير المظهر");
    thBtn.setAttribute("aria-label", thBtn.title);
    thBtn.innerHTML = ICONS.palette;

    themePop = document.createElement("div");
    themePop.className = "us-theme-pop";
    themePop.dir = isAr() ? "rtl" : "ltr";
    themePop.innerHTML =
      `<div class="us-theme-pop-h">${esc(L("Theme", "المظهر"))}</div>` +
      THEMES.map((t) =>
        `<button type="button" data-theme="${t.id}" class="${currentTheme() === t.id ? "on" : ""}">` +
        `<i style="background:${t.swatch}"></i><span>${esc(L(t.en, t.ar))}</span></button>`
      ).join("") +
      `<div class="us-theme-sep"></div>` +
      `<button type="button" data-cmd="palette" class="us-theme-cmd">${ICONS.search}<span>${esc(L("Quick Search", "بحث سريع شامل"))}</span><kbd>Ctrl+K</kbd></button>`;
    themePop.addEventListener("click", (e) => {
      e.stopPropagation();
      const cmd = e.target.closest("button[data-cmd='palette']");
      if (cmd) {
        closeThemePop();
        openPalette();
        return;
      }
      const b = e.target.closest("button[data-theme]");
      if (!b) return;
      applyTheme(b.dataset.theme, true);
      closeThemePop();
    });

    thBtn.onclick = (e) => {
      e.stopPropagation();
      themePop.classList.toggle("on");
    };

    wrap.append(thBtn, themePop);
    const usw = right.querySelector(".usw");
    if (usw) right.insertBefore(wrap, usw);
    else right.appendChild(wrap);
  }
  document.addEventListener("click", closeThemePop);

  /* ------------------------------------------------------------ 3) Global Command Palette (Ctrl+K) */
  let palDlg = null;
  function collectPaletteEntries() {
    const out = [];
    document.querySelectorAll("#browseItems .poster-card, #browseItems .live-card").forEach((el, i) => {
      if (i > 250) return;
      const title = (el.querySelector(".item-title")?.textContent || el.title || "").trim();
      if (!title) return;
      const isLive = el.classList.contains("live-card");
      const factParts = [];
      el.querySelectorAll(".poster-facts > *, .poster-cap, .poster-badge").forEach((node) => {
        const txt = (node.textContent || "").replace(/\s+/g, " ").trim();
        if (!txt) return;
        const formatted = node.classList.contains("rating") && !txt.includes("★") ? `★ ${txt}` : txt;
        if (!factParts.includes(formatted)) factParts.push(formatted);
      });
      const img = el.querySelector("img.poster-image, img.live-picon");
      const thumb = img && img.complete && img.naturalWidth > 0 ? (img.currentSrc || img.src || "") : (img?.getAttribute("src") || "");
      out.push({
        kind: isLive ? L("Channel", "قناة") : L("Title", "عمل"),
        title,
        sub: factParts.join(" · "),
        thumb: thumb && !thumb.includes("placeholder") ? thumb : "",
        isLive,
        run: () => el.click(),
      });
    });
    document.querySelectorAll("#dkTvCats .dk-tvc-list button:not(.sp)").forEach((el, i) => {
      if (i > 180) return;
      const title = (el.textContent || "").trim();
      if (!title) return;
      out.push({
        kind: L("Category", "قسم"),
        title,
        sub: L("Jump to category", "الانتقال للقسم"),
        run: () => el.click(),
      });
    });
    const sel = $("browseAccount");
    if (sel) {
      [...sel.options].forEach((opt) => {
        if (!opt.value) return;
        const title = (opt.textContent || "").trim();
        if (!title) return;
        out.push({
          kind: L("Server", "سيرفر"),
          title,
          sub: L("Switch server", "تبديل السيرفر"),
          run: () => {
            sel.value = opt.value;
            sel.dispatchEvent(new Event("change"));
          },
        });
      });
    }
    THEMES.forEach((t) => {
      out.push({
        kind: L("Theme", "مظهر"),
        title: L(t.en, t.ar),
        sub: L("Switch appearance", "تغيير مظهر التطبيق"),
        run: () => applyTheme(t.id, true),
      });
    });
    const navLinks = [
      { sel: '#usPrimaryNav [data-go="home"]', en: "Open Home", ar: "فتح الرئيسية" },
      { sel: '#usPrimaryNav [data-go="itv"], .dk-secseg [data-go="itv"], #usSourceSections [data-media="itv"]', en: "Open Live TV", ar: "فتح البث المباشر" },
      { sel: '#usPrimaryNav [data-go="vod"], .dk-secseg [data-go="vod"], #usSourceSections [data-media="vod"]', en: "Open Movies", ar: "فتح الأفلام" },
      { sel: '#usPrimaryNav [data-go="series"], .dk-secseg [data-go="series"], #usSourceSections [data-media="series"]', en: "Open Series", ar: "فتح المسلسلات" },
    ];
    navLinks.forEach((n) => {
      const btn = document.querySelector(n.sel);
      if (btn) {
        out.push({
          kind: L("Action", "إجراء"),
          title: L(n.en, n.ar),
          sub: L("Navigate", "انتقال سريع"),
          run: () => btn.click(),
        });
      }
    });
    if (typeof window.usOpenShortcuts === "function") {
      out.push({
        kind: L("Help", "مساعدة"),
        title: L("Keyboard Shortcuts", "اختصارات لوحة المفاتيح"),
        sub: "?",
        run: () => window.usOpenShortcuts(),
      });
    }
    return out;
  }

  function openPalette() {
    if (!palDlg) {
      palDlg = document.createElement("dialog");
      palDlg.className = "us-pal";
      palDlg.setAttribute("aria-label", L("Quick Search", "بحث سريع"));
      palDlg.innerHTML =
        `<div class="us-pal-head">${ICONS.search}<input type="search" class="us-pal-in" placeholder="${esc(L("Search channels, movies, categories, servers or themes…", "ابحث في القنوات، الأفلام، الأقسام، السيرفرات أو المظهر…"))}" autocomplete="off"><kbd>Esc</kbd></div>` +
        `<div class="us-pal-list" role="listbox"></div>` +
        `<div class="us-pal-foot"><span><kbd>↑↓</kbd> ${esc(L("Navigate", "تنقل"))}</span><span><kbd>↵</kbd> ${esc(L("Open", "فتح"))}</span><span><kbd>Ctrl+K</kbd> ${esc(L("Toggle", "فتح/إغلاق"))}</span></div>`;
      palDlg.addEventListener("click", (e) => {
        if (e.target === palDlg) palDlg.close();
      });
      document.body.appendChild(palDlg);
    }
    palDlg.dir = isAr() ? "rtl" : "ltr";
    palDlg.setAttribute("aria-label", L("Quick Search", "بحث سريع"));
    const input = palDlg.querySelector(".us-pal-in");
    const listEl = palDlg.querySelector(".us-pal-list");
    const entries = collectPaletteEntries();
    input.setAttribute("aria-label", L("Search", "ابحث"));
    input.placeholder = L("Search channels, movies, categories, servers or themes…", "ابحث في القنوات، الأفلام، الأقسام، السيرفرات أو المظهر…");
    const palFoot = palDlg.querySelector(".us-pal-foot");
    if (palFoot) palFoot.innerHTML = `<span><kbd>↑↓</kbd> ${esc(L("Navigate", "تنقل"))}</span><span><kbd>↵</kbd> ${esc(L("Open", "فتح"))}</span><span><kbd>Ctrl+K</kbd> ${esc(L("Toggle", "فتح/إغلاق"))}</span>`;
    let shown = [];
    let active = 0;

    function render(q) {
      const needle = (q || "").trim().toLowerCase();
      shown = (needle
        ? entries.filter((x) => x.title.toLowerCase().includes(needle) || x.kind.toLowerCase().includes(needle) || x.sub.toLowerCase().includes(needle))
        : entries
      ).slice(0, 28);
      if (needle && activeAccount() && $("browseSearch")) {
        const query = q.trim();
        shown.unshift({ kind: L("Library", "المكتبة"), title: L("Search this source", "ابحث في المصدر"), sub: query, run: () => {
          $("browseSearch").value = query;
          runSearch();
        } });
      }
      active = 0;
      if (!shown.length) {
        listEl.innerHTML = `<div class="us-pal-empty">${esc(L("No matching results", "لا توجد نتائج مطابقة"))}</div>`;
        return;
      }
      listEl.innerHTML = shown.map((x, idx) =>
        `<button type="button" class="us-pal-row${idx === 0 ? " on" : ""}" data-i="${idx}" role="option" aria-selected="${idx === 0}">` +
        (x.thumb ? `<img class="us-pal-thumb${x.isLive ? " is-live" : ""}" src="${esc(x.thumb)}" alt="" loading="lazy">` : `<span class="us-pal-dot" aria-hidden="true"></span>`) +
        `<span class="us-pal-t"><b>${esc(x.title)}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ""}</span>` +
        `<span class="us-pal-k">${esc(x.kind)}</span>` +
        `</button>`
      ).join("");
    }

    function setActive(next) {
      if (!shown.length) return;
      active = (next + shown.length) % shown.length;
      listEl.querySelectorAll(".us-pal-row").forEach((r, idx) => {
        const on = idx === active;
        r.classList.toggle("on", on);
        r.setAttribute("aria-selected", String(on));
        if (on) r.scrollIntoView({ block: "nearest" });
      });
    }

    input.oninput = () => render(input.value);
    input.onkeydown = (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActive(active + 1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActive(active - 1);
      } else if (e.key === "Enter") {
        e.preventDefault();
        const item = shown[active];
        palDlg.close();
        if (item) item.run();
      }
    };
    listEl.onclick = (e) => {
      const row = e.target.closest(".us-pal-row");
      if (!row) return;
      const item = shown[+row.dataset.i];
      palDlg.close();
      if (item) item.run();
    };

    input.value = "";
    render("");
    if (!palDlg.open) palDlg.showModal();
    setTimeout(() => input.focus(), 10);
  }

  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === "k" || e.key === "K")) {
      e.preventDefault();
      if (palDlg && palDlg.open) palDlg.close();
      else openPalette();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || !/^[1-7]$/.test(e.key) || !homeVisible()) return;
    if (e.target.closest("input, textarea, select, [contenteditable], dialog")) return;
    const shortcuts = ['#usPrimaryNav [data-go="itv"]', '#usPrimaryNav [data-go="vod"]', '#usPrimaryNav [data-go="series"]',
      '.dk-bar-quick [data-go="portals"]', '.dk-bar-quick [data-go="fav"]', '#dkSearchBtn', '#dkMenuBtn'];
    e.preventDefault();
    if (e.key === "6") openPalette();
    else document.querySelector(shortcuts[Number(e.key) - 1])?.click();
  });

  /* The home dashboard and its shared navigation. */
  const mediaTabs = [
    ["itv", "Live TV", "البث المباشر", ICONS.tv],
    ["vod", "Movies", "الأفلام", ICONS.movie],
    ["series", "Series", "المسلسلات", ICONS.series],
  ];
  const activeAccount = () => $("browseAccount")?.value || "";

  function homeVisible() {
    const host = $("usSourceSections");
    return !!activeAccount() && host && !host.classList.contains("hidden");
  }

  function goHome() {
    if (!activeAccount()) {
      document.querySelector('#dkNav button[data-go="portals"]')?.click();
    } else if (!homeVisible()) {
      pushView("source-sections");
      showSourceSections();
    }
  }

  function mountNavigation() {
    const bar = $("dkBar");
    if (!bar || !$("browseAccount") || $("usPrimaryNav")) return;
    const nav = document.createElement("nav");
    nav.id = "usPrimaryNav";
    nav.setAttribute("aria-label", L("Browse", "التصفح"));
    nav.innerHTML = `<button type="button" data-go="home">${esc(L("Home", "الرئيسية"))}</button>` +
      mediaTabs.map(([id, en, ar, icon]) => `<button type="button" data-go="${id}">${icon}<span>${esc(L(en, ar))}</span></button>`).join("");
    bar.querySelector(".dk-bar-brand").after(nav);
    nav.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-go]");
      if (!button) return;
      if (button.dataset.go === "home") goHome();
      else document.querySelector(`#dkNav button[data-go="${button.dataset.go}"]`)?.click();
    });
    bar.querySelector(".dk-bar-brand").addEventListener("click", (event) => {
      if (!activeAccount() || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      goHome();
    });
    $("dkSearchBtn").onclick = () => openPalette();
    $("dkSearchBtn").title = L("Search · Ctrl+K", "بحث · Ctrl+K");
    const welcome = $("dkWelcome");
    if (welcome) {
      const observer = new MutationObserver(renderWelcome);
      observer.observe(welcome, { childList: true });
      $("browseAccount").addEventListener("change", renderWelcome);
      renderWelcome();
    }

    const status = document.createElement("div");
    status.id = "usHeaderStatus";
    status.hidden = true;
    status.innerHTML = `<span class="us-home-online">${esc(L("Source selected", "المصدر محدد"))}</span><time></time>`;
    $("dkBarSrc").before(status);
    bar.querySelectorAll(".dk-bar-quick button").forEach((button) => button.setAttribute("aria-label", button.textContent.trim()));

    const update = () => {
      document.body.classList.toggle("us-cinema-home", !!homeVisible());
      const isVisible = (id) => $(id) && !$(id).classList.contains("hidden");
      const mediaPage = !isVisible("favoritesStage") && !isVisible("searchStage") && !isVisible("localStage");
      const current = homeVisible() ? "home" : activeAccount() && mediaPage ? document.body.dataset.media : "";
      nav.querySelectorAll("button").forEach((button) => {
        if (button.dataset.go === current) button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
      });
      const account = activeAccount();
      status.hidden = !account;
      if (!account) return;
      const locale = isAr() ? "ar-EG" : "en-GB";
      const now = new Date();
      const time = status.querySelector("time");
      time.textContent = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
      time.dateTime = now.toISOString();
      const expiry = store.get(EXPIRY_KEY, {})[account]?.expiry;
      status.title = expiry ? `${L("Expires", "الانتهاء")} · ${expiry}` : L("Selected server", "السيرفر المختار");
    };
    let frame = 0;
    const observer = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; update(); });
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ["data-media"] });
    ["usSourceSections", "favoritesStage", "searchStage", "localStage"].forEach((id) => {
      const stage = $(id);
      if (stage) observer.observe(stage, { attributes: true, attributeFilter: ["class"] });
    });
    $("browseAccount").addEventListener("change", update);
    setInterval(update, 15000);
    update();
  }

  const playPercent = (entry) => Math.round(Math.min(1, Math.max(0, Number(entry.p) || 0)) * 100);
  const entryMedia = (entry) => entry.media === "series" || entry.ep ? "series" : "vod";

  function progressMarkup(entry) {
    const percent = playPercent(entry);
    return `<progress class="us-home-progress" value="${percent}" max="100" aria-label="${esc(L("Watched", "تمت مشاهدته"))}"></progress>`;
  }

  function watchImage(entry) {
    return entry.poster || (entry.item && window.USEngine.art(entry.item, entryMedia(entry))) || "";
  }

  const featuredMedia = new Map();
  const homeEpgCache = new Map();

  function loadHomeLiveEpg(channels, account) {
    const nowMs = Date.now();
    for (const ch of channels) {
      if (!ch?.id || !window.USEngine?.hasWatchItem?.(ch.id, account, "itv")) continue;
      const cached = homeEpgCache.get(ch.id);
      if (cached && (cached.pending || nowMs - cached.t < 120000)) continue;
      homeEpgCache.set(ch.id, { t: nowMs, pending: true, now: cached?.now || null });
      fetch("api/browse/epg?item=" + encodeURIComponent(ch.id), { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          const sec = Date.now() / 1000;
          const cur = ((j && j.rows) || []).find((r) => r.start <= sec && r.end > sec) || null;
          homeEpgCache.set(ch.id, { t: Date.now(), pending: false, now: cur });
          if (cur && activeAccount() === account && homeVisible()) {
            const host = $("usSourceSections");
            const c = host?.querySelector(".us-home-content");
            if (c) delete c.dataset.render;
            renderHub();
          }
        })
        .catch(() => homeEpgCache.set(ch.id, { t: Date.now(), pending: false, now: null }));
    }
  }

  function saveHeroMetaCache(key, metadata) {
    if (!metadata || (!metadata.backdrop && !metadata.logo && !metadata.year)) return;
    const all = store.get(HERO_META_KEY, {});
    const next = all && typeof all === "object" ? { ...all } : {};
    next[key] = { ...metadata, at: Date.now() };
    const keys = Object.keys(next);
    if (keys.length > 24) {
      keys.sort((a, b) => (next[a]?.at || 0) - (next[b]?.at || 0));
      for (const drop of keys.slice(0, keys.length - 24)) delete next[drop];
    }
    store.set(HERO_META_KEY, next);
  }

  const resolvedTokens = new Map();
  const tokenInFlight = new Map();
  let homeNavBusy = false;

  function cleanHeroQuery(raw) {
    let s = String(raw || "").trim();
    // Strip leading provider tags like "EN - ", "|US|", "AR:", "[4K]"
    s = s.replace(/^(?:\[[^\]]+\]|\|[A-Za-z0-9\s-]{1,8}\||[A-Z]{2,4}\s*[-:|]\s*)+/g, "");
    // Strip quality / codec / edition tags
    s = s.replace(/\b(?:4K|UHD|FHD|HD|SD|2160p|1080p|720p|HDR10?\+?|WEB-?DL|BluRay|HEVC|H\.?26[45]|x26[45]|MULTI|DUBBED|SUBBED|مترجم|مدبلج)\b/gi, " ");
    // Strip trailing year in parens/brackets
    const yearMatch = s.match(/(?:\(|\[|\s)(19\d{2}|20\d{2})(?:\)|\]|$)/);
    const year = yearMatch ? yearMatch[1] : "";
    s = s.replace(/(?:\(|\[)\s*(?:19\d{2}|20\d{2})\s*(?:\)|\])/g, " ");
    s = s.replace(/\s+/g, " ").trim();
    return { query: s || String(raw || "").trim(), year };
  }

  async function fetchDirectTmdbHero(entry, media) {
    const base = window.USEngine?.relayBase?.();
    if (!base || !entry?.title) return null;
    const type = media === "series" ? "tv" : "movie";
    const { query, year } = cleanHeroQuery(entry.title);
    if (!query) return null;
    const tmdbFetch = async (path, params) => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 7000);
      try {
        const res = await fetch(`${base}/tmdb/${path}?${new URLSearchParams(params)}`, { signal: ctrl.signal });
        return res.ok ? await res.json() : null;
      } catch (_) {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };
    const searchParams = { query, language: "en-US", include_adult: "false" };
    if (year) searchParams[type === "tv" ? "first_air_date_year" : "year"] = year;
    let search = await tmdbFetch(`search/${type}`, searchParams);
    if (!search?.results?.length && year) {
      delete searchParams[type === "tv" ? "first_air_date_year" : "year"];
      search = await tmdbFetch(`search/${type}`, searchParams);
    }
    const rows = (search?.results || []).filter((r) => r && r.id && r.adult !== true);
    if (!rows.length) return null;
    const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, "");
    const target = norm(query);
    const best =
      rows.find((r) => norm(r.name || r.title || r.original_name || r.original_title) === target && r.backdrop_path) ||
      rows.find((r) => norm(r.name || r.title) === target) ||
      rows.find((r) => r.backdrop_path) ||
      rows[0];
    if (!best?.id) return null;
    const details = await tmdbFetch(`${type}/${best.id}`, {
      language: isAr() ? "ar" : "en-US",
      append_to_response: "images",
      include_image_language: "en,null,ar",
    });
    const d = details || best;
    const imgs = d.images || {};
    const backdrops = (imgs.backdrops || []).filter((b) => b?.file_path && (!b.height || b.width / b.height >= 1.45));
    backdrops.sort((a, b) => {
      const aClean = !a.iso_639_1 ? 2 : a.iso_639_1 === "en" ? 1 : 0;
      const bClean = !b.iso_639_1 ? 2 : b.iso_639_1 === "en" ? 1 : 0;
      if (bClean !== aClean) return bClean - aClean;
      return ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0));
    });
    const backdropPath = backdrops[0]?.file_path || d.backdrop_path || best.backdrop_path || "";
    const logos = (imgs.logos || []).filter((l) => l?.file_path && !/\.svg$/i.test(l.file_path));
    logos.sort((a, b) => {
      const aLang = a.iso_639_1 === "en" ? 2 : a.iso_639_1 === "ar" ? 1 : 0;
      const bLang = b.iso_639_1 === "en" ? 2 : b.iso_639_1 === "ar" ? 1 : 0;
      if (bLang !== aLang) return bLang - aLang;
      return (b.vote_average || 0) - (a.vote_average || 0);
    });
    const logoPath = logos[0]?.file_path || "";
    const posterPath = d.poster_path || best.poster_path || "";
    const imgBase = "https://image.tmdb.org/t/p/";
    let backdropUrl = backdropPath ? `${imgBase}w1280${backdropPath}` : "";
    let logoUrl = logoPath ? `${imgBase}w500${logoPath}` : "";
    let posterUrl = posterPath ? `${imgBase}w500${posterPath}` : "";
    // Enrich missing logo or backdrop from Fanart.tv when user's receiver key is active
    if ((!logoUrl || !backdropUrl) && best.id) {
      try {
        const fr = await fetch(`/__api/fanart?media=${type}&tmdb=${encodeURIComponent(best.id)}&lang=${isAr() ? "ar" : "en"}`, { cache: "no-store" });
        if (fr.ok) {
          const fa = await fr.json();
          if (fa?.ok) {
            if (!logoUrl && fa.logo) logoUrl = fa.logo;
            if (!backdropUrl && fa.backdrop) backdropUrl = fa.backdrop;
            if (!posterUrl && fa.poster) posterUrl = fa.poster;
          }
        }
      } catch (_) {}
    }
    return {
      tmdbId: best.id,
      title: String(d.name || d.title || best.name || best.title || ""),
      backdrop: backdropUrl,
      logo: logoUrl,
      poster: posterUrl,
      year: String(d.first_air_date || d.release_date || best.first_air_date || best.release_date || "").slice(0, 4),
      genres: (d.genres || []).map((g) => g.name).filter(Boolean).slice(0, 3),
      rating: d.vote_average ? Math.round(d.vote_average * 10) / 10 : 0,
      runtime: Number(d.runtime || (Array.isArray(d.episode_run_time) ? d.episode_run_time[0] : 0)) || 0,
    };
  }

  async function resolveFeaturedToken(entry, account, media) {
    if (entry.item && window.USEngine.hasWatchItem?.(entry.item, account, media)) return entry.item;
    const key = `${account}:${media}:${entry.item || entry.title || ""}`;
    const cachedToken = resolvedTokens.get(key);
    if (cachedToken && window.USEngine.hasWatchItem?.(cachedToken, account, media)) return cachedToken;
    if (tokenInFlight.has(key)) return tokenInFlight.get(key);
    if (!entry.title) return "";
    const promise = (async () => {
      try {
        const params = new URLSearchParams({ account, q: entry.title, limit: "40" });
        const res = await fetch(`api/browse/search?${params}`, { cache: "no-store" });
        if (!res.ok) return "";
        const data = await res.json();
        const groups = (data.groups || []).filter((g) => g.media_type === media);
        const copies = groups.flatMap((g) => g.copies || []);
        if (!copies.length) return "";
        const norm = (s) => String(s || "").trim().toLowerCase();
        const wanted = norm(entry.title);
        const match =
          (entry.item && copies.find((r) => r.id === entry.item)) ||
          copies.find((r) => norm(r.title) === wanted) ||
          copies[0];
        const token = match?.id || "";
        if (token) resolvedTokens.set(key, token);
        return token;
      } catch (_) {
        return "";
      } finally {
        tokenInFlight.delete(key);
      }
    })();
    tokenInFlight.set(key, promise);
    return promise;
  }

  function mergeHeroMeta(primary, fallback) {
    const a = primary || {};
    const b = fallback || {};
    return {
      title: a.title || b.title || "",
      logo: a.logo || b.logo || "",
      poster: a.poster || b.poster || "",
      backdrop: a.backdrop || b.backdrop || "",
      year: a.year || b.year || "",
      genres: (a.genres && a.genres.length ? a.genres : b.genres) || [],
      rating: a.rating || b.rating || 0,
      runtime: a.runtime || b.runtime || 0,
    };
  }

  function prepareFeatured(entry, account) {
    if (!entry || (!entry.item && !entry.title)) return {};
    const media = entryMedia(entry);
    const key = `${account}:${media}:${entry.item || entry.title}`;
    if (featuredMedia.has(key)) return featuredMedia.get(key) || {};
    const savedAll = store.get(HERO_META_KEY, {});
    const persisted = savedAll && typeof savedAll === "object" ? savedAll[key] : null;
    if (persisted?.backdrop && persisted?.logo) {
      featuredMedia.set(key, persisted);
      resolveFeaturedToken(entry, account, media);
      return persisted;
    }
    if (featuredMedia.size >= 24) featuredMedia.delete(featuredMedia.keys().next().value);
    featuredMedia.set(key, persisted || null);

    const refreshHub = (meta) => {
      if (!meta || (!meta.backdrop && !meta.logo && !meta.year)) return;
      const cur = featuredMedia.get(key) || persisted || {};
      const merged = mergeHeroMeta(meta, cur);
      featuredMedia.set(key, merged);
      saveHeroMetaCache(key, merged);
      if (activeAccount() === account && homeVisible() && !homeNavBusy) {
        const c = $("usSourceSections")?.querySelector(".us-home-content");
        if (c) delete c.dataset.render;
        renderHub();
      }
    };

    // 1) Fast direct TMDB lookup (~250ms) so Series & Movies get crisp widescreen backdrop + logo immediately
    fetchDirectTmdbHero(entry, media).then((tmdbMeta) => {
      if (tmdbMeta) refreshHub(tmdbMeta);
    }).catch(() => {});

    // 2) Parallel live token warm-up + USEngine metadata (so Details & Play open on first click)
    resolveFeaturedToken(entry, account, media)
      .then((token) => (token && window.USEngine?.featuredMedia ? window.USEngine.featuredMedia(token, account, media) : null))
      .then((engineMeta) => {
        if (!engineMeta) return;
        // Prefer TMDB backdrop/logo if already loaded, fill in any missing fields from engineMeta
        const cur = featuredMedia.get(key) || persisted || {};
        const merged = mergeHeroMeta(cur, engineMeta);
        featuredMedia.set(key, merged);
        saveHeroMetaCache(key, merged);
        if (activeAccount() === account && homeVisible() && !homeNavBusy) {
          const c = $("usSourceSections")?.querySelector(".us-home-content");
          if (c) delete c.dataset.render;
          renderHub();
        }
      })
      .catch(() => {});

    return persisted || {};
  }


  function enhancePortalsHub(host) {
    if (!host || host.classList.contains("us-first-run")) return;
    host.classList.add("us-hub-royal");
    const hero = host.querySelector(".dk-hero");
    const ptabs = host.querySelector(".dk-ptabs");
    const rowH = host.querySelector(".dk-row-h");
    const sources = host.querySelector(".dk-sources");
    if (!hero || !sources) return;

    // 0) Full-bleed atmospheric cinema backdrop on #dkWelcome itself
    if (!host.querySelector(".us-hub-atmo")) {
      const atmo = document.createElement("div");
      atmo.className = "us-hub-atmo";
      atmo.setAttribute("aria-hidden", "true");
      atmo.innerHTML = '<img src="cinema-foyer.webp" alt="" decoding="async"><i></i>';
      host.prepend(atmo);
    }

    // 1) Unified Control Dock: [Tabs] | [Quick Settings Shortcuts] | [Check All + Active First]
    const oldResume = host.querySelector(".us-hub-resume");
    if (oldResume) oldResume.remove();
    const sortBtn = host.querySelector(".dk-active-sort");
    const checkBtn = host.querySelector(".dk-expiry-check");

    if (ptabs) {
      let quick = ptabs.querySelector(".us-dock-quick");
      if (!quick) {
        quick = document.createElement("div");
        quick.className = "us-dock-quick";
        quick.innerHTML =
          `<a class="us-dq-pill dq-manage" href="sources.html#managerPanel"><i><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><circle cx="7.5" cy="7" r="1"/><circle cx="7.5" cy="17" r="1"/></svg></i><span>${esc(L("Manage Servers", "إدارة السيرفرات"))}</span></a>` +
          `<a class="us-dq-pill dq-import" href="sources.html#importPanel"><i><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M12 18v-6"/><path d="m9 15 3-3 3 3"/></svg></i><span>${esc(L("Import File", "استيراد ملف"))}</span></a>` +
          `<a class="us-dq-pill dq-backup" href="sources.html#backupPanel"><i><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 16.58A5 5 0 0 0 18 7h-1.26A8 8 0 1 0 4 15.25"/><polyline points="12 12 12 21"/><polyline points="8 17 12 21 16 17"/></svg></i><span>${esc(L("Backup & Restore", "النسخ الاحتياطي"))}</span></a>` +
          `<a class="us-dq-pill dq-keys" href="sources.html#keysPanel"><i><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="4.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg></i><span>${esc(L("API Keys", "مفاتيح API"))}</span></a>`;
        ptabs.appendChild(quick);
      }
      const findBox = ptabs.querySelector(".dk-src-find");
      if (findBox && findBox.parentElement !== quick) {
        quick.appendChild(findBox);
      }
      let rightGrp = ptabs.querySelector(".us-dock-right");
      if (!rightGrp) {
        rightGrp = document.createElement("div");
        rightGrp.className = "us-dock-right";
        ptabs.appendChild(rightGrp);
      }
      const cleanBtn = host.querySelector(".dk-clean-dead");
      if (cleanBtn && cleanBtn.parentElement !== rightGrp) {
        rightGrp.appendChild(cleanBtn);
      }
      if (checkBtn && checkBtn.parentElement !== rightGrp) {
        rightGrp.appendChild(checkBtn);
      }
      if (sortBtn && sortBtn.parentElement !== rightGrp) {
        rightGrp.appendChild(sortBtn);
      }
    }

    // 2) Balanced 3-Zone Sculpted Royal Glass Command Header (Left Brand+Title | Center KPI Strip | Right Primary CTA)
    let stage = hero.querySelector(".us-lounge-stage");
    if (!stage) {
      stage = document.createElement("div");
      stage.className = "us-lounge-stage";
      stage.innerHTML =
        `<div class="us-lounge-left">` +
          `<img class="us-lounge-logo" src="brand-logo-gold.webp" alt="UltraStalker" decoding="async">` +
          `<div class="us-lounge-headtxt">` +
            `<span class="us-lounge-kicker"><i></i>${esc(L("PORTALS LOUNGE", "صالة البورتلات"))}</span>` +
            `<h1 class="us-lounge-title">${esc(L("Your Cinema", "بورتلاتك"))} <span>${esc(L("Portals.", "السينمائية."))}</span></h1>` +
          `</div>` +
        `</div>` +
        `<div class="us-lounge-metrics"></div>` +
        `<div class="us-lounge-actions">` +
          `<a class="us-la-primary" href="sources.html#connectionPanel"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg><span>${esc(L("Add Connection", "إضافة سيرفر"))}</span></a>` +
        `</div>`;
      hero.prepend(stage);
    }

    // 3) Deduplicate repeated hostname == name inside cards & inject clean protocol chip
    const cards = [...sources.querySelectorAll(".dk-src[data-v]")];
    cards.forEach((card) => {
      const nameEl = card.querySelector(".dk-src-name");
      const meta = card.querySelector(".dk-src-meta");
      if (!nameEl || !meta) return;
      const hostSpan = meta.querySelector("span");
      const macCode = meta.querySelector("code");
      const nm = (nameEl.textContent || "").trim().toLowerCase();
      const hs = hostSpan ? (hostSpan.textContent || "").trim().toLowerCase() : "";
      if (hostSpan && hs) {
        if (nm !== hs && nm !== hs.replace(/:\d+$/, "")) {
          card.title = `${(nameEl.textContent || "").trim()} — ${(hostSpan.textContent || "").trim()}`;
        } else {
          card.removeAttribute("title");
        }
        if (macCode || nm === hs || nm === hs.replace(/:\d+$/, "")) {
          hostSpan.classList.add("us-dup-host");
        }
      }
      if (!meta.querySelector(".us-proto-chip")) {
        const chip = document.createElement("i");
        chip.className = "us-proto-chip";
        const isXt = card.dataset.g === "xtream" || card.classList.contains("xtream") || card.classList.contains("m3u");
        chip.textContent = isXt ? (card.classList.contains("m3u") ? "M3U" : "XTREAM") : "STALKER";
        meta.prepend(chip);
      }
    });

    // 4) Sync live Editorial Metrics + Right-side Floating Spotlight Card (Last Opened or Top Active)
    const syncHubStats = () => {
      const allCards = [...sources.querySelectorAll(".dk-src[data-v]")];
      let online = 0;
      let expiring = 0;
      allCards.forEach((c) => {
        const st = c.querySelector(".dk-src-expiry-state");
        if (st && st.dataset.status === "online") online += 1;
        const row = c.querySelector(".dk-src-expiry");
        const ds = row ? row.dataset.state || "" : "";
        const lbl = (c.querySelector(".dk-src-expiry-label")?.textContent || "").toLowerCase();
        if (ds === "expired" || ds === "today" || ds === "urgent" || ds === "soon" || ds === "warn" || /\b([1-9]|1[0-4])\s*day/.test(lbl) || /ينتهي اليوم|متبقي (يوم|يومان|[3-9]\s*أيام|1[0-4]\s*يوم)/.test(lbl)) {
          expiring += 1;
        }
      });

      const metrics = stage.querySelector(".us-lounge-metrics");
      if (metrics) {
        const stalkerN = allCards.filter((c) => c.dataset.g === "portal").length;
        const xtreamN = allCards.length - stalkerN;
        metrics.innerHTML =
          `<div class="us-lm"><b>${allCards.length}</b><span>${esc(L("Sources", "سيرفر"))}</span></div>` +
          `<div class="us-lm ok"><b><i></i>${online}</b><span>${esc(L("Active", "نشط"))}</span></div>` +
          `<div class="us-lm"><b>${stalkerN}</b><span>Stalker</span></div>` +
          `<div class="us-lm"><b>${xtreamN}</b><span>Xtream</span></div>` +
          (expiring > 0 ? `<div class="us-lm warn"><b><i></i>${expiring}</b><span>${esc(L("Expiring", "قارب الانتهاء"))}</span></div>` : "");
      }

      const spot = stage.querySelector(".us-lounge-spot");
      const featCard = sources.querySelector(".dk-src.dk-last") || allCards[0];
      if (spot && featCard) {
        const isLast = featCard.classList.contains("dk-last");
        const nm = featCard.querySelector(".dk-src-name")?.textContent?.trim() || "";
        const proto = featCard.querySelector(".us-proto-chip")?.textContent?.trim() || "STALKER";
        const expLbl = featCard.querySelector(".dk-src-expiry-label")?.textContent?.trim() || "";
        const expSt = featCard.querySelector(".dk-src-expiry-state")?.textContent?.trim() || L("Ready to stream", "جاهز للتشغيل");
        const mono = featCard.querySelector(".dk-src-av")?.textContent?.trim() || "US";
        const mac = featCard.querySelector(".dk-src-meta code")?.textContent?.trim() || "";
        spot.innerHTML =
          `<div class="us-sp-top">` +
            `<span class="us-sp-live"><i></i>${esc(expSt)}</span>` +
            `<span class="us-sp-tag">${esc(isLast ? L("LAST OPENED", "آخر سيرفر") : proto)}</span>` +
          `</div>` +
          `<div class="us-sp-main">` +
            `<span class="us-sp-crest">${esc(mono)}</span>` +
            `<div class="us-sp-info">` +
              `<strong>${esc(nm)}</strong>` +
              `<div class="us-sp-sub"><span>${esc(proto)}</span>${expLbl ? `<em>·</em><span>${esc(expLbl)}</span>` : ""}${mac ? `<em>·</em><code>${esc(mac)}</code>` : ""}</div>` +
            `</div>` +
          `</div>` +
          `<button type="button" class="us-sp-cta"><svg viewBox="0 0 24 24" fill="currentColor"><polygon points="7 5 20 12 7 19 7 5"/></svg><span>${esc(isLast ? L("Resume Portal", "متابعة السيرفر") : L("Open Portal", "فتح السيرفر"))}</span></button>`;
        const cta = spot.querySelector(".us-sp-cta");
        if (cta) {
          cta.onclick = () => {
            const target = featCard.querySelector(".dk-src-arrow") || featCard;
            target.click();
          };
        }
      }
    };

    syncHubStats();
    if (!sources.dataset.usHubObs) {
      sources.dataset.usHubObs = "1";
      let tmr = 0;
      new MutationObserver(() => {
        clearTimeout(tmr);
        tmr = setTimeout(syncHubStats, 120);
      }).observe(sources, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["data-state", "data-status", "hidden"] });
    }
    if (rowH && !rowH.dataset.usHubRowObs) {
      rowH.dataset.usHubRowObs = "1";
      new MutationObserver(() => enhancePortalsHub(host)).observe(rowH, { childList: true, subtree: true });
    }
  }

  function renderWelcome() {
    const host = $("dkWelcome");
    const source = $("browseAccount");
    if (!host || !source || !host.querySelector(".dk-hero")) return;
    const firstRun = ![...source.options].some((option) => option.value);
    host.classList.toggle("us-first-run", firstRun);
    document.body.classList.toggle("us-cinema-onboarding", firstRun && !source.value);
    const langTag = isAr() ? "ar" : "en";
    const existing = host.querySelector(".us-onboard");
    if (!firstRun) {
      if (existing) existing.remove();
      enhancePortalsHub(host);
      return;
    }
    if (existing && existing.dataset.lang === langTag) return;
    const section = existing || document.createElement("div");
    section.className = "us-onboard";
    section.dataset.lang = langTag;
    section.dir = isAr() ? "rtl" : "ltr";
    const icPlus = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
    const icBackup = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 9.5a4 4 0 0 1-.5 8.97"/><path d="M12 12v8M9 15l3-3 3 3"/></svg>';
    const icImport = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M12 18v-6M9 15l3 3 3-3"/></svg>';
    const icSubs = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M7 13h4M13 13h4M7 16h6"/></svg>';
    const icArrow = isAr() ? "‹" : "›";
    section.innerHTML =
      `<section class="us-onboard-stage" aria-labelledby="usOnboardTitle">` +
        `<img class="us-onboard-bg" src="cinema-foyer.webp" alt="" decoding="async">` +
        `<div class="us-onboard-scrim"></div>` +
        `<div class="us-onboard-inner">` +
          `<div class="us-onboard-hero-grid">` +
            `<div class="us-onboard-copy">` +
              `<span class="us-onboard-kicker"><i></i>${esc(L("ULTRA STALKER DESKTOP", "ألترا ستوكر للديسكتوب"))}</span>` +
              `<h2 id="usOnboardTitle">${esc(L("Your Cinema.", "سينمتك الخاصة."))}<br><span>${esc(L("Every Source.", "كل مصادرك في مكان واحد."))}</span></h2>` +
              `<p class="us-onboard-intro">${esc(L("Stream Live TV with real-time EPG, 4K movies, and complete series libraries — all crafted in one cinema-grade desktop player.", "شاهد البث المباشر بدليل البرامج، وأفلام 4K، والمسلسلات الكاملة في مشغّل سينمائي واحد فائق السرعة."))}</p>` +
              `<div class="us-onboard-tags"><span>Stalker MAC</span><span>Xtream Codes</span><span>M3U Playlists</span></div>` +
              `<div class="us-onboard-cta">` +
                `<a class="us-onboard-btn-primary" href="sources.html#connectionPanel">${icPlus}<span>${esc(L("Add your first source", "أضف أول سيرفر"))}</span></a>` +
                `<a class="us-onboard-btn-ghost" href="sources.html#backupPanel">${icBackup}<span>${esc(L("Restore full backup", "استرجاع نسخة احتياطية"))}</span></a>` +
              `</div>` +
            `</div>` +
            `<div class="us-onboard-showcase">` +
              `<div class="us-onboard-brand"><img src="brand-logo-gold.webp" alt="Ultra Stalker"></div>` +
              `<div class="us-onboard-feats">` +
                `<div class="us-onboard-feat"><span class="us-of-ic"><img src="ui/gold/live.png" alt=""></span><div><strong>${esc(L("Live TV & Instant EPG", "بث مباشر ودليل برامج فوري"))}</strong><small>${esc(L("Fast channel zapping, live guide & fullscreen cinema bar.", "تنقّل سريع بين القنوات مع دليل البرامج ومشغّل سينمائي."))}</small></div></div>` +
                `<div class="us-onboard-feat"><span class="us-of-ic"><img src="ui/gold/movies.png" alt=""></span><div><strong>${esc(L("4K Movies & Complete Series", "أفلام 4K ومواسم مسلسلات كاملة"))}</strong><small>${esc(L("Rich TMDB & Fanart.tv artwork, cast, trailers & collections.", "بوسترات فخمة، طاقم العمل، إعلانات، وسلاسل الأفلام."))}</small></div></div>` +
                `<div class="us-onboard-feat"><span class="us-of-ic us-of-svg">${icSubs}</span><div><strong>${esc(L("Online Subtitles & Enigma2 Sync", "ترجمة أونلاين ومزامنة الإنيجما"))}</strong><small>${esc(L("Built-in SubDL & SubSource + 1-click full backup restore.", "ترجمة فورية من SubDL و SubSource وباك أب شامل بضغطة واحدة."))}</small></div></div>` +
              `</div>` +
            `</div>` +
          `</div>` +
          `<div class="us-onboard-dock">` +
            `<a class="us-onboard-card" href="sources.html#connectionPanel">` +
              `<span class="us-oc-ic">${icPlus}</span>` +
              `<div class="us-oc-tx"><strong>${esc(L("Add a connection", "إضافة سيرفر جديد"))}</strong><span>${esc(L("Enter Stalker MAC, Xtream login, or M3U URL.", "أضف رابط Stalker MAC أو بيانات Xtream أو ملف M3U."))}</span></div>` +
              `<em class="us-oc-arr" aria-hidden="true">${icArrow}</em>` +
            `</a>` +
            `<a class="us-onboard-card" href="sources.html#importPanel">` +
              `<span class="us-oc-ic">${icImport}</span>` +
              `<div class="us-oc-tx"><strong>${esc(L("Import servers file", "استيراد ملف سيرفرات"))}</strong><span>${esc(L("Load multiple portals at once from a text file.", "استورد عدة بورتالات وسيرفرات دفعة واحدة من ملف نصي."))}</span></div>` +
              `<em class="us-oc-arr" aria-hidden="true">${icArrow}</em>` +
            `</a>` +
            `<a class="us-onboard-card" href="sources.html#backupPanel">` +
              `<span class="us-oc-ic">${icBackup}</span>` +
              `<div class="us-oc-tx"><strong>${esc(L("Restore full backup", "استعادة نسخة احتياطية"))}</strong><span>${esc(L("Bring servers, favorites, API keys & settings from Desktop or Enigma2.", "استرجع السيرفرات والمفضلات ومفاتيح API والإعدادات بضغطة واحدة."))}</span></div>` +
              `<em class="us-oc-arr" aria-hidden="true">${icArrow}</em>` +
            `</a>` +
          `</div>` +
        `</div>` +
      `</section>`;
    if (!existing) host.appendChild(section);
  }

  async function watchRequest(url, signal) {
    const response = await fetch(url, { cache: "no-store", signal });
    if (!response.ok) throw new Error("Watch history item is unavailable");
    return response.json();
  }

  async function watchItem(entry, account, signal) {
    const media = entryMedia(entry);
    if (entry.item && window.USEngine.hasWatchItem(entry.item, account, media)) {
      return { id: entry.item, title: entry.title, media_type: media };
    }
    const token = await resolveFeaturedToken(entry, account, media);
    if (signal?.aborted) return null;
    if (token && window.USEngine.hasWatchItem(token, account, media)) {
      return { id: token, title: entry.title, media_type: media };
    }
    const params = new URLSearchParams({ account, q: entry.title, limit: "80" });
    const result = await watchRequest(`api/browse/search?${params}`, signal);
    const groups = (result.groups || []).filter((group) => group.media_type === media);
    const copies = groups.flatMap((group) => group.copies || []);
    const norm = (s) => String(s || "").trim().toLowerCase();
    const wanted = norm(entry.title);
    const match =
      (entry.item && copies.find((row) => row.id === entry.item)) ||
      copies.find((row) => norm(row.title) === wanted) ||
      copies[0] ||
      null;
    if (match?.id) resolvedTokens.set(`${account}:${media}:${entry.item || entry.title || ""}`, match.id);
    return match;
  }

  async function watchEpisode(series, code, signal) {
    const numbers = /^S(\d+)E(\d+)$/i.exec(code || "");
    if (!numbers) return null;
    const seriesId = encodeURIComponent(series.id);
    const seasonData = await watchRequest(`api/browse/seasons?item=${seriesId}`, signal);
    const season = (seasonData.seasons || []).find((row) => Number(row.number) === Number(numbers[1]));
    if (!season) return null;
    const episodeData = await watchRequest(`api/browse/episodes?series=${seriesId}&season=${encodeURIComponent(season.id)}`, signal);
    return (episodeData.episodes || []).find((row) => Number(row.episode) === Number(numbers[2]));
  }

  let resumeRequest;
  async function resumeWatch(entry, button) {
    const account = activeAccount();
    const host = $("usSourceSections");
    const status = host.querySelector(".us-home-feedback");
    resumeRequest?.abort();
    const request = new AbortController();
    resumeRequest = request;
    const { signal } = request;
    const current = () => !signal.aborted && account === activeAccount() && homeVisible();
    status.textContent = "";
    button.setAttribute("aria-busy", "true");
    button.disabled = true;
    try {
      const item = await watchItem(entry, account, signal);
      if (!current()) return;
      if (!item) throw new Error("Watch history item is unavailable");
      const ended = playPercent(entry) >= 95;
      const resumeProgress = ended ? 0 : Math.min(1, Math.max(0, Number(entry.p) || 0));
      const resumeAt = resumeProgress ? Number(entry.seconds) || 0 : 0;
      if (entryMedia(entry) === "series") {
        const episode = await watchEpisode(item, entry.ep, signal);
        if (!current()) return;
        if (!episode) return openSeries(item, "source-sections", true);
        return openPlayerSheet({ ...episode, watchSeries: item, resumeAt, resumeProgress });
      }
      return openPlayerSheet({ ...item, resumeAt, resumeProgress });
    } catch (_) {
      if (current()) status.textContent = L("This title couldn't be reopened. Try again or find it in the library.", "العنوان مافتحش. جرّب تاني أو دوّر عليه في المكتبة.");
    } finally {
      button.removeAttribute("aria-busy");
      button.disabled = false;
    }
  }

  function renderHub() {
    if (!homeVisible() || homeNavBusy) return;
    const host = $("usSourceSections");
    const account = activeAccount();
    const own = (row) => row?.title && (!row.account || row.account === account);
    const entries = Object.values(store.get(WATCH_KEY, {})).filter(own).sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 8);
    const watchedChannels = window.USEngine.recentLive?.(account, 8) || [];
    const legacyChannels = store.get(LIVE_KEY, []).filter(own);
    const recent = [...watchedChannels, ...legacyChannels]
      .filter((channel, index, rows) => rows.findIndex((row) => channel.id && row.id === channel.id || row.title === channel.title) === index)
      .sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 4);
    loadHomeLiveEpg(recent, account);
    // Quietly pre-warm watch history tokens so switching hero or clicking Details is instant
    entries.slice(0, 6).forEach((row) => resolveFeaturedToken(row, account, entryMedia(row)));
    const heroEntryKey = (entry) => (entry ? `${entryMedia(entry)}:${entry.item || entry.id || entry.title || ""}` : "");
    const heroPins = store.get(HERO_PIN_KEY, {});
    const pinnedKey = heroPins && typeof heroPins === "object" ? heroPins[account] || "" : "";
    const matchedIdx = pinnedKey ? entries.findIndex((entry) => heroEntryKey(entry) === pinnedKey) : -1;
    const featuredIdx = matchedIdx >= 0 ? matchedIdx : 0;
    const featured = entries[featuredIdx];
    const metadata = prepareFeatured(featured, account);
    const title = metadata.title || featured?.title || L("What are we watching?", "نتفرّج على إيه؟");
    const art = featured ? metadata.poster || watchImage(featured) : "";
    const backdrop = featured ? metadata.backdrop || featured.backdrop || (featured.item && window.USEngine.backdrop(featured.item)) : "";
    let content = host.querySelector(".us-home-content");
    if (!content) {
      content = document.createElement("div");
      content.className = "us-home-content";
      content.dir = isAr() ? "rtl" : "ltr";
      host.appendChild(content);
    }
    content.dir = isAr() ? "rtl" : "ltr";
    const signature = JSON.stringify([account, isAr(), featuredIdx, entries, recent, backdrop, art, metadata]);
    if (content.dataset.render === signature) return;
    content.dataset.render = signature;

    const next = entries.map((entry, index) => {
      const poster = watchImage(entry);
      const isSelected = index === featuredIdx;
      return `<button type="button" class="us-home-watch${isSelected ? " is-featured" : ""}" data-hero-pick="${index}" aria-pressed="${isSelected ? "true" : "false"}" title="${esc(L("Click to preview in hero · Double-click to play", "اضغط للعرض في الواجهة · ضغطتين للتشغيل"))}">` +
        `<span class="us-home-poster"><img src="${esc(poster || posterFallback(entryMedia(entry)))}" alt="" loading="lazy" decoding="async"></span>` +
        `${progressMarkup(entry)}<strong dir="auto">${esc(entry.title)}</strong>` +
        `<small dir="auto">${esc(entry.ep ? `${entry.ep} · ${playPercent(entry)}%` : `${playPercent(entry)}% ${L("watched", "تمت مشاهدته")}`)}</small></button>`;
    }).join("");
    const live = recent.map((entry, index) => {
      const epg = homeEpgCache.get(entry.id)?.now || null;
      const epgPct = epg && epg.end > epg.start ? Math.max(0, Math.min(100, Math.round(((Date.now() / 1000 - epg.start) / (epg.end - epg.start)) * 100))) : 0;
      const fmtClock = (sec) => {
        try { return new Intl.DateTimeFormat(isAr() ? "ar-EG" : "en-GB", { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(sec * 1000)); }
        catch (_) { return ""; }
      };
      return `<button type="button" class="us-home-live-item" data-recent="${index}" data-live-id="${esc(entry.id || "")}">` +
        `<span class="us-home-live-badge" aria-hidden="true"><i></i>LIVE</span>` +
        `<span class="us-home-live-logo">${entry.logo ? `<img src="${esc(entry.logo)}" alt="" loading="lazy" decoding="async">` : ICONS.tv}</span>` +
        `<strong class="us-home-live-name" dir="auto">${esc(entry.title)}</strong>` +
        `<span class="us-home-live-epg"${epg ? "" : " hidden"}>` +
          `<em dir="auto">${esc(epg?.title || "")}</em>` +
          `${epg ? `<small>${esc(fmtClock(epg.start))} – ${esc(fmtClock(epg.end))}</small><span class="us-home-live-bar"><i style="width:${epgPct}%"></i></span>` : ""}` +
        `</span></button>`;
    }).join("");
    const label = featured && playPercent(featured) >= 95 ? L("Watch again", "إعادة المشاهدة") : L("Continue watching", "كمّل المشاهدة");
    const focusButton = document.activeElement?.closest("[data-watch], [data-hero-pick], [data-go-sec]");
    const focusAttr = focusButton?.hasAttribute("data-hero-pick") ? "data-hero-pick" : focusButton?.hasAttribute("data-watch") ? "data-watch" : "data-go-sec";
    const focusKey = focusButton && content.contains(focusButton) ? [focusAttr, focusButton.getAttribute(focusAttr)] : null;

    const facts = [metadata.year, metadata.genres?.[0], metadata.rating ? `★ ${metadata.rating}` : "", metadata.runtime ? `${metadata.runtime} ${L("min", "دقيقة")}` : ""].filter(Boolean);
    content.innerHTML = `<section class="us-home-hero${art || backdrop ? " has-art" : ""}" aria-labelledby="usHomeHeadline">` +
      `${backdrop || art ? `<img class="us-home-backdrop${backdrop ? " wide" : ""}" src="${esc(backdrop || art)}" alt="" decoding="async">` : ""}` +
      `<div class="us-home-scrim"></div><div class="us-home-copy">` +
      `${featured ? `<p class="us-home-kicker">${esc(featuredIdx === 0 ? L("LAST WATCHED", "آخر مشاهدة") : L("FEATURED", "معروض في الواجهة"))}</p>` : ""}` +
      `<h2 id="usHomeHeadline" dir="auto">${metadata.logo ? `<img src="${esc(metadata.logo)}" alt="${esc(title)}">` : esc(title)}</h2>` +
      `${facts.length ? `<div class="us-home-hero-meta">${facts.map((fact) => `<span>${esc(fact)}</span>`).join("")}</div>` : ""}` +
      `${!featured ? `<p class="us-home-intro">${esc(L("Pick something to watch and continue from here next time.", "اختار اللي تحب تتفرّج عليه وكمّل من هنا المرة الجاية."))}</p>` : ""}` +
      `${featured ? `<p class="us-home-progress-text" dir="auto">${esc(featured.ep ? `${featured.ep} · ${playPercent(featured)}%` : `${playPercent(featured)}% ${L("watched", "تمت مشاهدته")}`)}</p>${progressMarkup(featured)}` : ""}` +
      `<div class="us-home-actions"><button type="button" class="us-home-primary" ${featured ? `data-watch="${featuredIdx}"` : 'data-go-sec="vod"'}>${featured ? ICONS.play : ICONS.movie}<span>${esc(featured ? label : L("Browse movies", "تصفّح الأفلام"))}</span></button>` +
      `${featured ? `<button type="button" class="us-home-link" data-watch-details>${esc(L("Details", "التفاصيل"))}</button>` : `<button type="button" class="us-home-link" data-go-sec="itv">${esc(L("Live TV", "البث المباشر"))}</button>`}</div>` +
      `<p class="us-home-feedback" role="status"></p></div>` +
      `${art ? `<img class="us-home-feature-poster" src="${esc(art)}" alt="" decoding="async">` : ""}</section>` +
      `${featured ? `<section class="us-home-rail" aria-labelledby="usHomeRailTitle"><h2 id="usHomeRailTitle">${esc(L("Your watch history", "سجل المشاهدة"))}</h2><div class="us-home-track">${next}</div></section>` : ""}` +
      `<section class="us-home-live" aria-labelledby="usHomeLiveTitle"><div class="us-home-rail-head"><h2 id="usHomeLiveTitle">${esc(recent.length ? L("Recent live channels", "آخر القنوات المباشرة") : L("Live TV", "البث المباشر"))}</h2>` +
      `<button type="button" class="us-home-link" data-go-sec="itv">${esc(L("Browse channels", "تصفّح القنوات"))} <span aria-hidden="true">${isAr() ? "‹" : "›"}</span></button></div>${recent.length ? `<div class="us-home-live-row">${live}</div>` : ""}</section>`;

    const background = content.querySelector(".us-home-backdrop");
    if (background) {
      background.onload = () => {
        if (background.classList.contains("wide") && background.naturalHeight && background.naturalWidth / background.naturalHeight < 1.35) background.classList.remove("wide");
      };
      background.onerror = () => {
      if (backdrop && art && background.classList.contains("wide")) {
        background.classList.remove("wide");
        background.src = art;
      } else {
        background.closest(".us-home-hero")?.classList.remove("has-art");
        background.remove();
      }
      };
    }
    const logo = content.querySelector("#usHomeHeadline img");
    if (logo) logo.onerror = () => { logo.parentElement.textContent = title; };
    content.querySelectorAll(".us-home-poster img, .us-home-feature-poster").forEach((img) => {
      img.onerror = () => img.remove();
    });
    content.querySelectorAll(".us-home-live-logo img").forEach((img) => {
      img.onerror = () => { const box = img.parentElement; if (box) box.innerHTML = ICONS.tv; };
    });
    content.onclick = async (event) => {
      const button = event.target.closest("button");
      if (!button) return;
      if (button.hasAttribute("data-watch-details") && featured) {
        if (homeNavBusy) return;
        homeNavBusy = true;
        resumeRequest?.abort();
        const request = new AbortController();
        resumeRequest = request;
        const origText = button.textContent;
        button.textContent = L("Opening…", "جاري الفتح…");
        button.setAttribute("aria-busy", "true");
        button.disabled = true;
        try {
          const item = await watchItem(featured, account, request.signal);
          if (request.signal.aborted || activeAccount() !== account || !homeVisible()) return;
          if (!item) throw new Error("Title is unavailable");
          if (entryMedia(featured) === "series") await openSeries(item, "source-sections", true);
          else await openMovie(item, "source-sections", true);
          return;
        } catch (_) {
          if (!request.signal.aborted && activeAccount() === account && homeVisible()) {
            const status = content.querySelector(".us-home-feedback");
            if (status) status.textContent = L("This title couldn't be opened.", "العنوان مافتحش.");
          }
        } finally {
          homeNavBusy = false;
          if (button.isConnected) {
            button.textContent = origText;
            button.removeAttribute("aria-busy");
            button.disabled = false;
          }
        }
        return;
      }
      if (button.dataset.heroPick !== undefined) {
        const idx = Number(button.dataset.heroPick);
        const picked = entries[idx];
        if (!picked) return;
        const pins = store.get(HERO_PIN_KEY, {});
        const nextPins = pins && typeof pins === "object" ? { ...pins } : {};
        nextPins[account] = heroEntryKey(picked);
        store.set(HERO_PIN_KEY, nextPins);
        renderHub();
        const scroller = host.closest(".us-home-scroll") || document.scrollingElement || document.documentElement;
        if (scroller && scroller.scrollTop > 120) scroller.scrollTo({ top: 0, behavior: "smooth" });
        else if (window.scrollY > 120) window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      if (button.dataset.watch !== undefined) return resumeWatch(entries[Number(button.dataset.watch)], button);
      if (button.dataset.recent !== undefined) {
        const channel = recent[Number(button.dataset.recent)];
        if (channel?.id && window.USEngine.hasWatchItem(channel.id, account, "itv")) {
          return openPlayerSheet({ id: channel.id, title: channel.title, media_type: "itv", live: true });
        }
      }
      const media = button.dataset.goSec || "itv";
      $("usPrimaryNav")?.querySelector(`button[data-go="${media}"]`)?.click();
    };
    content.ondblclick = (event) => {
      const button = event.target.closest("button[data-hero-pick]");
      if (!button) return;
      const picked = entries[Number(button.dataset.heroPick)];
      if (picked) resumeWatch(picked, button);
    };
    if (focusKey) content.querySelector(`[${focusKey[0]}="${CSS.escape(focusKey[1])}"]`)?.focus({ preventScroll: true });
  }

  /* ------------------------------------------------------------ 5) Instant Cinema Sort Capsules Bar (Movies/Series) */
  let filterBar = null;
  let activeSort = "default";
  let providerOrder = 0;
  let gridOrderChanged = false;
  let isSortingGrid = false;

  function cardMeta(card) {
    const title = (card.querySelector(".item-title")?.textContent || card.title || "").trim();
    const rawTitle = [card.dataset.providerTitle, card.dataset.t, card.title].filter(Boolean).join(" ") || title;
    const ratingEl = card.querySelector(".poster-fact.rating, .poster-badge.rating");
    const yearEl = card.querySelector(".poster-fact.year");
    const ratingMatch = (ratingEl?.textContent || "").match(/(\d+(?:\.\d+)?)/);
    const rawRating = ratingMatch ? parseFloat(ratingMatch[1]) : 0;
    const rating = rawRating > 0 && rawRating <= 10 ? rawRating : 0;
    const yearSource = (yearEl?.textContent || "") + " " + title + " " + rawTitle;
    const yearMatch = yearSource.match(/\b(19\d{2}|20\d{2})\b/);
    const year = yearMatch ? parseInt(yearMatch[1], 10) : 0;
    return { title: title.toLowerCase(), rating, year };
  }

  function showGridCount(loaded) {
    const count = filterBar?.querySelector(".us-flt-count");
    if (!count) return;
    const total = Number(lastPagePayload?.total) || 0;
    const label = total >= loaded
      ? L(`${loaded} of ${total} loaded`, `${loaded} من ${total} محمّلة`)
      : L(`${loaded} loaded`, `${loaded} محمّلة`);
    if (count.textContent !== label) count.textContent = label;
  }

  function applyGridFilter(incremental = false) {
    const box = $("browseItems");
    if (!box || !document.body.classList.contains("dk-vg-mode")) {
      if (filterBar) filterBar.hidden = true;
      return;
    }
    const cards = [...box.children].filter((card) => card.classList.contains("poster-card"));
    const loaded = cards.length;
    if (!loaded) {
      if (filterBar) filterBar.hidden = true;
      return;
    }
    if (filterBar) filterBar.hidden = false;

    for (const card of cards) {
      if (!card.dataset.providerOrder) card.dataset.providerOrder = String(++providerOrder);
      if (card.classList.contains("us-flt-hide")) card.classList.remove("us-flt-hide");
    }

    if (incremental && activeSort === "default" && !gridOrderChanged) {
      showGridCount(loaded);
      return;
    }

    if (activeSort !== "default" || gridOrderChanged) {
      const metadata = activeSort !== "default" ? new Map(cards.map((card) => [card, cardMeta(card)])) : null;
      const sorted = [...cards].sort((a, b) => {
        const order = Number(a.dataset.providerOrder) - Number(b.dataset.providerOrder);
        if (activeSort === "default") return order;
        const ma = metadata.get(a), mb = metadata.get(b);
        if (activeSort === "rating") return mb.rating - ma.rating || mb.year - ma.year || order;
        if (activeSort === "year") return mb.year - ma.year || mb.rating - ma.rating || order;
        if (activeSort === "az") {
          if (!ma.title && mb.title) return 1;
          if (ma.title && !mb.title) return -1;
          return ma.title.localeCompare(mb.title, undefined, { numeric: true, sensitivity: "base" }) || order;
        }
        return order;
      });
      if (sorted.some((card, index) => card !== cards[index])) {
        isSortingGrid = true;
        try {
          const frag = document.createDocumentFragment();
          for (const card of sorted) frag.appendChild(card);
          const firstNonCard = [...box.children].find((el) => !el.classList.contains("poster-card")) || null;
          box.insertBefore(frag, firstNonCard);
        } finally {
          isSortingGrid = false;
        }
      }
      gridOrderChanged = activeSort !== "default";
    }
    showGridCount(loaded);
  }

  function resetFilterUI() {
    activeSort = "default";
    if (!filterBar) return;
    filterBar.querySelectorAll(".us-flt-chip").forEach((b) => {
      const selected = b.dataset.sort === "default";
      b.classList.toggle("on", selected);
      b.setAttribute("aria-pressed", String(selected));
    });
  }

  /* Mount STRICTLY inside #dkTvList right before #browseItems (never as a child of #itemsStage!) */
  function mountFilterBar() {
    const list = $("dkTvList");
    const itemsBox = $("browseItems");
    if (!list || !itemsBox || itemsBox.parentNode !== list) return;

    if (!filterBar) {
      filterBar = document.createElement("div");
      filterBar.className = "us-filter-bar";
      filterBar.hidden = true;
      filterBar.dir = isAr() ? "rtl" : "ltr";
      filterBar.innerHTML =
        `<div class="us-flt-chips" role="group" aria-label="${esc(L("Sort library", "ترتيب المكتبة"))}">` +
          `<button type="button" class="us-flt-chip on" data-sort="default" aria-pressed="true">${ICONS.sort}<span>${esc(L("Default Order", "الترتيب الافتراضي"))}</span></button>` +
          `<button type="button" class="us-flt-chip" data-sort="rating" aria-pressed="false">${ICONS.star}<span>${esc(L("Highest Rated", "الأعلى تقييماً"))}</span></button>` +
          `<button type="button" class="us-flt-chip" data-sort="year" aria-pressed="false"><span>${esc(L("Newest Year", "الأحدث سنة"))}</span></button>` +
          `<button type="button" class="us-flt-chip" data-sort="az" aria-pressed="false"><span>${esc(L("Title A → Z", "أبجدي A → Z"))}</span></button>` +
        `</div>` +
        `<div class="us-flt-right">` +
          `<span class="us-flt-count"></span>` +
        `</div>`;

      filterBar.addEventListener("click", (e) => {
        const chip = e.target.closest(".us-flt-chip");
        if (!chip) return;
        const nextSort = chip.dataset.sort || "default";
        activeSort = nextSort;
        filterBar.querySelectorAll(".us-flt-chip").forEach((b) => {
          const on = b === chip;
          b.classList.toggle("on", on);
          b.setAttribute("aria-pressed", String(on));
        });
        applyGridFilter(false);
      });
      resetFilterUI();
    }

    if (filterBar.parentNode !== list) {
      list.insertBefore(filterBar, itemsBox);
    }
  }

  /* ------------------------------------------------------------ 6) Portal Pinning on #dkWelcome */
  function enhancePortals() {
    const welcome = $("dkWelcome");
    if (!welcome) return;
    const heroTools = welcome.querySelector(".dk-hero-tools");
    if (heroTools && !heroTools.querySelector('a[href*="keysPanel"]')) {
      const a = document.createElement("a");
      a.href = "sources.html#keysPanel";
      a.className = "us-hero-keys-btn";
      a.innerHTML =
        '<span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg></span>' +
        esc(L("API Keys", "مفاتيح الـ API"));
      heroTools.appendChild(a);
    }
    const pinned = new Set(store.get(PIN_KEY, []));
    const cards = [...welcome.querySelectorAll(".dk-src[data-v]")];
    if (!cards.length) return;

    cards.forEach((card) => {
      const id = card.dataset.v || "";
      const isPinned = pinned.has(id);
      card.classList.toggle("us-pinned", isPinned);
      let btn = card.querySelector(".us-pin-btn");
      if (!btn) {
        btn = document.createElement("button");
        btn.type = "button";
        btn.className = "us-pin-btn";
        btn.innerHTML = ICONS.pin;
        btn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const set = new Set(store.get(PIN_KEY, []));
          if (set.has(id)) set.delete(id);
          else set.add(id);
          store.set(PIN_KEY, [...set]);
          enhancePortals();
        });
        card.appendChild(btn);
      }
      btn.title = isPinned ? L("Unpin server", "إلغاء تثبيت السيرفر") : L("Pin server to top", "تثبيت السيرفر في الأعلى");
      btn.setAttribute("aria-pressed", String(isPinned));
    });

    const parent = cards[0].parentNode;
    if (parent) {
      const pinnedCards = cards.filter((c) => pinned.has(c.dataset.v || ""));
      for (let i = pinnedCards.length - 1; i >= 0; i--) {
        if (parent.firstChild !== pinnedCards[i]) parent.insertBefore(pinnedCards[i], parent.firstChild);
      }
    }
  }

  /* ------------------------------------------------------------ Boot & Observers */
  let lastCatName = "";
  function init() {
    mountTopControls();
    if ($("browseAccount") && !$("dkBar")) {
      const barObserver = new MutationObserver(() => {
        if (!$("dkBar")) return;
        barObserver.disconnect();
        mountNavigation();
      });
      barObserver.observe(document.body, { childList: true });
    } else mountNavigation();
    mountFilterBar();
    renderHub();
    enhancePortals();
    renderWelcome();

    const itemsStage = $("itemsStage");
    if (itemsStage) {
      const syncVgNow = () => {
        if (itemsStage.classList.contains("hidden")) return;
        const m = document.body.dataset.media;
        if (m === "vod" || m === "series") {
          document.body.classList.add("dk-vg-mode", "dk-frame");
        } else if (m === "itv") {
          document.body.classList.add("dk-tv-mode", "dk-frame");
        }
      };
      new MutationObserver(syncVgNow).observe(itemsStage, { attributes: true, attributeFilter: ["class"] });
    }
    const sections = $("usSourceSections");
    if (sections) {
      new MutationObserver(() => {
        if (!sections.classList.contains("hidden")) renderHub();
        else resumeRequest?.abort();
      }).observe(sections, { attributes: true, attributeFilter: ["class"] });
    }
    const srcName = $("usSourceName");
    if (srcName) {
      new MutationObserver(() => {
        const host = $("usSourceSections");
        if (host && !host.classList.contains("hidden")) renderHub();
      }).observe(srcName, { childList: true, characterData: true, subtree: true });
    }
    const welcome = $("dkWelcome");
    if (welcome) {
      let t = 0;
      new MutationObserver(() => {
        clearTimeout(t);
        t = setTimeout(() => { enhancePortals(); renderWelcome(); }, 80);
      }).observe(welcome, { childList: true, subtree: true });
    }
    const itemsBox = $("browseItems");
    if (itemsBox) {
      let ft = 0;
      new MutationObserver((records) => {
        if (isSortingGrid) return;
        let changed = false;
        for (const record of records) {
          for (const card of record.addedNodes) {
            if (card.nodeType !== 1 || !card.matches(".poster-card") || card.dataset.providerOrder) continue;
            card.dataset.providerOrder = String(++providerOrder);
            changed = true;
          }
          for (const node of record.removedNodes) if (node.parentNode !== itemsBox) changed = true;
        }
        if (!changed && itemsBox.firstElementChild?.classList.contains("poster-card")) return;
        clearTimeout(ft);
        ft = setTimeout(() => {
          mountFilterBar();
          const category = typeof activeCategory === "undefined" ? "" : activeCategory?.id || "";
          const curCat = [activeAccount(), document.body.dataset.media, category].join("|");
          if (curCat && curCat !== lastCatName) {
            lastCatName = curCat;
            gridOrderChanged = false;
            resetFilterUI();
          }
          applyGridFilter(true);
        }, 120);
      }).observe(itemsBox, { childList: true });
    }
    let lastLang = isAr();
    new MutationObserver(() => {
      const nowAr = isAr();
      if (nowAr === lastLang) return;
      lastLang = nowAr;
      const nav = $("usPrimaryNav");
      if (nav) {
        nav.setAttribute("aria-label", L("Browse", "التصفح"));
        const homeBtn = nav.querySelector('button[data-go="home"]');
        if (homeBtn) homeBtn.textContent = L("Home", "الرئيسية");
        mediaTabs.forEach(([id, en, ar]) => {
          const sp = nav.querySelector(`button[data-go="${id}"] span`);
          if (sp) sp.textContent = L(en, ar);
        });
      }
      const online = document.querySelector("#usHeaderStatus .us-home-online");
      if (online) online.textContent = L("Source selected", "المصدر محدد");
      if (themePop) {
        themePop.dir = nowAr ? "rtl" : "ltr";
        const h = themePop.querySelector(".us-theme-pop-h");
        if (h) h.textContent = L("Theme", "المظهر");
        THEMES.forEach((t) => {
          const sp = themePop.querySelector(`button[data-theme="${t.id}"] span`);
          if (sp) sp.textContent = L(t.en, t.ar);
        });
        const cmdSp = themePop.querySelector("button[data-cmd='palette'] span");
        if (cmdSp) cmdSp.textContent = L("Quick Search", "بحث سريع شامل");
      }
      if (filterBar) {
        filterBar.dir = nowAr ? "rtl" : "ltr";
        const map = {
          default: L("Default Order", "الترتيب الافتراضي"),
          rating: L("Highest Rated", "الأعلى تقييماً"),
          year: L("Newest Year", "الأحدث سنة"),
          az: L("Title A → Z", "أبجدي A → Z"),
        };
        Object.entries(map).forEach(([k, txt]) => {
          const b = filterBar.querySelector(`.us-flt-chip[data-sort="${k}"]`);
          if (!b) return;
          const sp = b.querySelector("span");
          if (sp) sp.textContent = txt;
          else b.textContent = txt;
        });
        applyGridFilter(false);
      }
      renderHub();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["class", "lang", "dir"] });
    document.addEventListener("us-history-changed", renderHub);
    function enforceGlassBoxes() {
      ["movieOverview", "seriesOverview"].forEach((id) => {
        const el = $(id);
        if (!el) return;
        if (id === "seriesOverview" && el.classList.contains("episodes-mode")) {
          ["background", "background-color", "background-image", "border", "backdrop-filter", "-webkit-backdrop-filter", "box-shadow"].forEach((p) => el.style.removeProperty(p));
          return;
        }
        el.style.setProperty("background", "rgba(255, 255, 255, .11)", "important");
        el.style.setProperty("background-color", "rgba(255, 255, 255, .11)", "important");
        el.style.setProperty("background-image", "none", "important");
        el.style.setProperty("border", "1px solid rgba(255, 255, 255, .20)", "important");
        el.style.setProperty("backdrop-filter", "none", "important");
        el.style.setProperty("-webkit-backdrop-filter", "none", "important");
        el.style.setProperty("box-shadow", "inset 0 1px 0 rgba(255, 255, 255, .14), 0 10px 24px -14px rgba(0, 0, 0, .55)", "important");
      });
    }

  /* ------------------------------------------------------------ 8) Adaptive Backdrop Color Engine (Movies, Series & Home) */
  const adaptiveColorCache = new Map();
  let lastAdaptiveSrc = "";

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
      else if (max === g) h = ((b - r) / d + 2) / 6;
      else h = ((r - g) / d + 4) / 6;
    }
    return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
  }

  function hslToRgb(h, s, l) {
    h /= 360; s /= 100; l /= 100;
    if (s === 0) {
      const v = Math.round(l * 255);
      return [v, v, v];
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue2rgb = (t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [
      Math.round(hue2rgb(h + 1 / 3) * 255),
      Math.round(hue2rgb(h) * 255),
      Math.round(hue2rgb(h - 1 / 3) * 255),
    ];
  }

  function sampleImagePalette(img) {
    if (!img || !img.naturalWidth || !img.naturalHeight) return null;
    try {
      // Fresh 36x20 canvas per call so a cross-origin image can NEVER permanently taint future reads
      const cv = document.createElement("canvas");
      cv.width = 36;
      cv.height = 20;
      const ctx = cv.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, 36, 20);
      const data = ctx.getImageData(0, 0, 36, 20).data;
      const buckets = Array.from({ length: 12 }, () => ({ w: 0, hSin: 0, hCos: 0, sSum: 0 }));
      let fbR = 0, fbG = 0, fbB = 0, fbW = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 160) continue;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        if (max < 22 || min > 238) continue;
        const [h, s, l] = rgbToHsl(r, g, b);
        fbR += r; fbG += g; fbB += b; fbW += 1;
        if (s < 16) continue;
        const midBoost = Math.max(0.25, 1 - Math.abs(l - 48) / 55);
        const w = (s / 100) * (s / 100) * midBoost;
        const bi = Math.floor(h / 30) % 12;
        const rad = (h * Math.PI) / 180;
        buckets[bi].w += w;
        buckets[bi].hSin += Math.sin(rad) * w;
        buckets[bi].hCos += Math.cos(rad) * w;
        buckets[bi].sSum += s * w;
      }
      const ranked = buckets
        .map((b, i) => ({
          w: b.w,
          h: b.w ? (Math.round((Math.atan2(b.hSin, b.hCos) * 180) / Math.PI) + 360) % 360 : i * 30,
          s: b.w ? Math.round(b.sSum / b.w) : 0,
        }))
        .filter((b) => b.w > 0)
        .sort((a, b) => b.w - a.w);
      let h1 = 210, s1 = 16, h2 = 210, s2 = 18;
      if (ranked.length) {
        h1 = ranked[0].h;
        s1 = ranked[0].s;
        const sec = ranked.find((b) => {
          const d = Math.abs(b.h - h1);
          return Math.min(d, 360 - d) >= 50 && b.w >= ranked[0].w * 0.22;
        }) || ranked[0];
        h2 = sec.h;
        s2 = sec.s;
      } else if (fbW > 0) {
        const [fh, fs] = rgbToHsl(fbR / fbW, fbG / fbW, fbB / fbW);
        h1 = h2 = fh;
        s1 = s2 = fs;
      } else {
        return null;
      }
      const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      const baseSat = s1 < 12 ? 14 : clamp(Math.round(s1 * 0.80), 40, 64);
      const deepSat = s1 < 12 ? 10 : clamp(baseSat - 6, 30, 54);
      const glowSat = s2 < 12 ? 18 : clamp(Math.round(s2 * 0.94), 48, 78);
      const scrimRgb = hslToRgb(h1, clamp(baseSat - 4, 30, 58), 11);
      return {
        bg: `hsl(${h1}, ${baseSat}%, 14%)`,
        bgDeep: `hsl(${h1}, ${deepSat}%, 7.5%)`,
        surface2: `hsla(${h2}, ${glowSat}%, 34%, 0.52)`,
        glow: `hsla(${h2}, ${glowSat}%, 36%, 0.56)`,
        scrimRgb: `${scrimRgb[0]}, ${scrimRgb[1]}, ${scrimRgb[2]}`,
      };
    } catch (_) {
      return null;
    }
  }

  function applyAdaptivePalette(pal) {
    const root = document.documentElement;
    const detailScrims = document.querySelectorAll("#movieStage .series-backdrop-shade, #seasonsStage .series-backdrop-shade");
    const homeScrims = document.querySelectorAll("#usSourceSections .us-home-scrim");
    if (!pal) {
      root.classList.remove("us-adaptive-detail");
      document.body.classList.remove("us-adaptive-detail");
      [
        "--us-adapt-bg", "--us-adapt-bg-deep", "--us-adapt-glow", "--us-adapt-scrim-rgb",
        "--us-bg-base", "--us-surface-2", "--cinema-canvas",
        "background", "background-color",
      ].forEach((k) => root.style.removeProperty(k));
      detailScrims.forEach((el) => el.style.removeProperty("background"));
      homeScrims.forEach((el) => el.style.removeProperty("background"));
      lastAdaptiveSrc = "";
      return;
    }
    const dirDeg = isAr() ? "270deg" : "90deg";
    root.style.setProperty("--us-adapt-bg", pal.bg, "important");
    root.style.setProperty("--us-adapt-bg-deep", pal.bgDeep, "important");
    root.style.setProperty("--us-adapt-glow", pal.glow, "important");
    root.style.setProperty("--us-adapt-scrim-rgb", pal.scrimRgb, "important");
    root.style.setProperty("--us-bg-base", pal.bg, "important");
    root.style.setProperty("--us-surface-2", pal.surface2, "important");
    root.style.setProperty("--cinema-canvas", pal.bg, "important");
    root.style.setProperty(
      "background",
      `radial-gradient(ellipse 88% 58% at 62% 16%, ${pal.glow}, transparent 72%), linear-gradient(180deg, ${pal.bg} 0%, ${pal.bgDeep} 100%)`,
      "important"
    );
    root.style.setProperty("background-color", pal.bg, "important");
    const detailBg =
      `linear-gradient(0deg, ${pal.bg} 0%, rgba(${pal.scrimRgb}, .74) 28%, rgba(${pal.scrimRgb}, .18) 64%, transparent 100%), ` +
      `linear-gradient(${dirDeg}, rgba(${pal.scrimRgb}, .80) 0%, rgba(${pal.scrimRgb}, .36) 42%, transparent 82%)`;
    const homeBg =
      `linear-gradient(0deg, ${pal.bg} 0%, rgba(${pal.scrimRgb}, .76) 28%, rgba(${pal.scrimRgb}, .20) 64%, transparent 100%), ` +
      `linear-gradient(${dirDeg}, rgba(${pal.scrimRgb}, .84) 0%, rgba(${pal.scrimRgb}, .40) 44%, transparent 82%)`;
    detailScrims.forEach((el) => el.style.setProperty("background", detailBg, "important"));
    homeScrims.forEach((el) => el.style.setProperty("background", homeBg, "important"));
    root.classList.add("us-adaptive-detail");
    document.body.classList.add("us-adaptive-detail");
  }

  function resolveAdaptiveImage() {
    const movieStage = $("movieStage");
    if (movieStage && !movieStage.classList.contains("hidden")) {
      const bg = $("movieBackdrop");
      const ps = $("moviePoster");
      const bgOk = bg && bg.getAttribute("src") && !bg.classList.contains("poster-fallback") && !/^data:image\/svg/i.test(bg.getAttribute("src") || "");
      return bgOk ? bg : ps;
    }
    const seriesStage = $("seasonsStage");
    if (seriesStage && !seriesStage.classList.contains("hidden")) {
      const bg = $("seriesBackdrop");
      const ps = $("seriesPoster");
      const bgOk = bg && bg.getAttribute("src") && !bg.classList.contains("poster-fallback") && !/^data:image\/svg/i.test(bg.getAttribute("src") || "");
      return bgOk ? bg : ps;
    }
    const home = $("usSourceSections");
    if (home && !home.classList.contains("hidden")) {
      return home.querySelector(".us-home-backdrop");
    }
    return null;
  }

  function isCrossOriginUrl(urlStr) {
    try {
      return new URL(urlStr, location.href).origin !== location.origin;
    } catch (_) {
      return /^https?:\/\//i.test(urlStr);
    }
  }

  function syncAdaptiveColor() {
    const img = resolveAdaptiveImage();
    const src = img ? (img.currentSrc || img.getAttribute("src") || "") : "";
    if (!img || !src || /^data:image\/svg/i.test(src)) {
      applyAdaptivePalette(null);
      return;
    }
    if (adaptiveColorCache.has(src)) {
      lastAdaptiveSrc = src;
      applyAdaptivePalette(adaptiveColorCache.get(src));
      return;
    }
    const run = () => {
      if (resolveAdaptiveImage() !== img) return;
      const curSrc = img.currentSrc || img.getAttribute("src") || "";
      if (!curSrc || /^data:image\/svg/i.test(curSrc)) return;
      if (adaptiveColorCache.has(curSrc)) {
        lastAdaptiveSrc = curSrc;
        applyAdaptivePalette(adaptiveColorCache.get(curSrc));
        return;
      }
      if (!isCrossOriginUrl(curSrc)) {
        const pal = sampleImagePalette(img);
        if (pal) {
          if (adaptiveColorCache.size > 150) adaptiveColorCache.delete(adaptiveColorCache.keys().next().value);
          adaptiveColorCache.set(curSrc, pal);
          lastAdaptiveSrc = curSrc;
          applyAdaptivePalette(pal);
          return;
        }
      }
      if (/^https?:\/\//i.test(curSrc) && img.dataset.usCorsSrc !== curSrc) {
        img.dataset.usCorsSrc = curSrc;
        const smallUrl = curSrc.replace(/\/t\/p\/(?:original|w1280|w780)\//i, "/t/p/w300/");
        const probe = new Image();
        probe.onload = () => {
          const p2 = sampleImagePalette(probe);
          if (p2) {
            if (adaptiveColorCache.size > 150) adaptiveColorCache.delete(adaptiveColorCache.keys().next().value);
            adaptiveColorCache.set(curSrc, p2);
            if (resolveAdaptiveImage() === img) {
              lastAdaptiveSrc = curSrc;
              applyAdaptivePalette(p2);
            }
          }
        };
        probe.onerror = () => {
          // Fallback to original URL if w300 variant wasn't available
          if (smallUrl !== curSrc && !probe.dataset.fb) {
            probe.dataset.fb = "1";
            probe.src = "/__img-proxy?url=" + encodeURIComponent(curSrc);
          }
        };
        probe.src = "/__img-proxy?url=" + encodeURIComponent(smallUrl);
      }
    };
    if (img.complete && img.naturalWidth > 0) run();
    else img.addEventListener("load", run, { once: true });
  }

  function initAdaptiveBackdropColors() {
    let timer = 0;
    const kick = () => {
      clearTimeout(timer);
      timer = setTimeout(syncAdaptiveColor, 40);
    };
    ["movieStage", "seasonsStage", "usSourceSections"].forEach((id) => {
      const el = $(id);
      if (!el) return;
      new MutationObserver(kick).observe(el, { attributes: true, attributeFilter: ["class"] });
    });
    const home = $("usSourceSections");
    if (home) {
      new MutationObserver(kick).observe(home, { childList: true, subtree: true });
    }
    ["movieBackdrop", "seriesBackdrop", "moviePoster", "seriesPoster"].forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener("load", kick);
      new MutationObserver(kick).observe(el, { attributes: true, attributeFilter: ["src", "class"] });
    });
    kick();
  }

    initAdaptiveBackdropColors();
        enforceGlassBoxes();
    ["movieOverview", "seriesOverview"].forEach((id) => {
      const el = $(id);
      if (el) new MutationObserver(enforceGlassBoxes).observe(el, { attributes: true, attributeFilter: ["class"] });
    });
    function fmtFavClock(sec) {
      try {
        return new Intl.DateTimeFormat(isAr() ? "ar-EG" : "en-GB", { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(sec * 1000));
      } catch (_) {
        return "";
      }
    }
    function applyFavCardEpg(card, cur) {
      const slot = card.querySelector(".us-home-live-epg");
      if (!slot) return;
      if (!cur || !cur.title) {
        slot.hidden = true;
        slot.innerHTML = "";
        return;
      }
      const pct = cur.end > cur.start ? Math.max(0, Math.min(100, Math.round(((Date.now() / 1000 - cur.start) / (cur.end - cur.start)) * 100))) : 0;
      const clock = cur.start && cur.end ? `<small>${esc(fmtFavClock(cur.start))} – ${esc(fmtFavClock(cur.end))}</small><span class="us-home-live-bar"><i style="width:${pct}%"></i></span>` : "";
      slot.innerHTML = `<em dir="auto">${esc(cur.title)}</em>${clock}`;
      slot.hidden = false;
    }
    function enhanceFavoritesLiveCards() {
      const box = $("favoritesResults");
      if (!box) return;
      const cards = box.querySelectorAll(".favorite-live-grid .live-card[data-item]");
      if (!cards.length) return;
      const nowMs = Date.now();
      cards.forEach((card) => {
        if (!card.querySelector(".us-home-live-badge")) {
          const badge = document.createElement("span");
          badge.className = "us-home-live-badge";
          badge.setAttribute("aria-hidden", "true");
          badge.innerHTML = "<i></i>LIVE";
          card.prepend(badge);
        }
        if (!card.querySelector(".us-home-live-epg")) {
          const slot = document.createElement("span");
          slot.className = "us-home-live-epg";
          slot.hidden = true;
          card.appendChild(slot);
        }
        const id = card.dataset.item || "";
        if (!id) return;
        const cached = homeEpgCache.get(id);
        if (cached && !cached.pending && nowMs - cached.t < 120000) {
          applyFavCardEpg(card, cached.now);
          return;
        }
        if (cached?.now) applyFavCardEpg(card, cached.now);
        if (cached?.pending) return;
        homeEpgCache.set(id, { t: nowMs, pending: true, now: cached?.now || null });
        fetch("api/browse/epg?item=" + encodeURIComponent(id), { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .then((j) => {
            const sec = Date.now() / 1000;
            const cur = ((j && j.rows) || []).find((r) => r.start <= sec && r.end > sec) || null;
            homeEpgCache.set(id, { t: Date.now(), pending: false, now: cur });
            if (card.isConnected) applyFavCardEpg(card, cur);
          })
          .catch(() => homeEpgCache.set(id, { t: Date.now(), pending: false, now: null }));
      });
    }
    const favResultsEl = $("favoritesResults");
    if (favResultsEl) {
      new MutationObserver(() => enhanceFavoritesLiveCards()).observe(favResultsEl, { childList: true, subtree: true });
      enhanceFavoritesLiveCards();
    }
    function mountTopQuickIcons() {
      const searchWrap = $("dkBarSearch");
      const anchor = searchWrap || document.querySelector("#dkBar .dk-bar-right .usw");
      if (!anchor) return;
      if (!$("usBarPortalsBtn")) {
        const homeBtn = document.createElement("button");
        homeBtn.type = "button";
        homeBtn.className = "dk-bar-icon";
        homeBtn.id = "usBarPortalsBtn";
        homeBtn.title = L("Portals", "البورتلات");
        homeBtn.setAttribute("aria-label", L("Portals", "البورتلات"));
        homeBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5.5 9.5V20a1 1 0 0 0 1 1h4v-6h3v6h4a1 1 0 0 0 1-1V9.5"/></svg>';
        homeBtn.addEventListener("click", () => {
          const p = document.querySelector('.dk-bar-quick [data-go="portals"]') || document.querySelector('#dkNav [data-go="portals"]');
          if (p) p.click();
          else location.href = "index.html";
        });
        anchor.before(homeBtn);
      }
      if (!searchWrap) return;
      if (!$("usBarFavBtn")) {
        const favBtn = document.createElement("button");
        favBtn.type = "button";
        favBtn.className = "dk-bar-icon";
        favBtn.id = "usBarFavBtn";
        favBtn.title = L("Favorites", "المفضلة");
        favBtn.setAttribute("aria-label", L("Favorites", "المفضلة"));
        favBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><polygon points="12 3 15 9.2 21.8 10 16.8 14.6 18.2 21.3 12 18 5.8 21.3 7.2 14.6 2.2 10 9 9.2 12 3"/></svg>';
        favBtn.addEventListener("click", () => {
          const f = document.querySelector('.dk-bar-quick [data-go="fav"]') || document.querySelector('#dkNav [data-go="fav"]') || $("favoritesBtn");
          if (f) f.click();
          else location.href = "index.html#fav";
        });
        searchWrap.before(favBtn);
      }
      const syncTopIcons = () => {
        const fb = $("usBarFavBtn");
        if (fb) fb.classList.toggle("on", document.body.classList.contains("dk-fav"));
      };
      syncTopIcons();
      if (!searchWrap.dataset.usTopObs) {
        searchWrap.dataset.usTopObs = "1";
        new MutationObserver(syncTopIcons).observe(document.body, { attributes: true, attributeFilter: ["class"] });
      }
    }
    function mountDrawerControls() {
      mountTopQuickIcons();
      const side = document.querySelector(".dk-side");
      if (!side) return false;
      if (side.querySelector(".us-drawer-themesec")) return true;

      const toolsEl = side.querySelector(".dk-tools");
      const toolsCard = document.createElement("div");
      toolsCard.className = "us-drawer-card us-drawer-toolscard";
      const toolsLbl = document.createElement("div");
      toolsLbl.className = "us-drawer-label";

      const themeCard = document.createElement("div");
      themeCard.className = "us-drawer-card us-drawer-themesec";

      const SUBS = {
        connectionPanel: ["Stalker MAC · Xtream · M3U", "إضافة ستوكر أو إكستريم أو M3U"],
        managerPanel: ["Edit, test & organize portals", "تعديل وفحص وترتيب السيرفرات"],
        importPanel: ["Bulk import from text file", "استيراد مجموعة سيرفرات من ملف"],
        backupPanel: ["Servers, favorites, keys & settings", "السيرفرات والمفضلة والمفاتيح والإعدادات"],
      };

      const enhanceTools = () => {
        if (!toolsEl) return;
        toolsLbl.textContent = L("Servers & Backup", "السيرفرات والنسخ الاحتياطي");
        toolsEl.querySelectorAll("a[data-sec]").forEach((a) => {
          const sec = a.dataset.sec;
          const pair = SUBS[sec];
          const tx = a.querySelector(".dk-tx");
          if (tx && pair) {
            let sub = tx.querySelector("small.us-tool-sub");
            if (!sub) {
              sub = document.createElement("small");
              sub.className = "us-tool-sub";
              tx.appendChild(sub);
            }
            sub.textContent = isAr() ? pair[1] : pair[0];
          }
          if (!a.querySelector(".us-db-chev")) {
            const chev = document.createElement("span");
            chev.className = "us-db-chev";
            chev.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 6 15 12 9 18"/></svg>';
            a.appendChild(chev);
          }
        });
      };

      const renderThemes = () => {
        const activeTh = currentTheme();
        themeCard.innerHTML =
          `<div class="us-drawer-label">${esc(L("Appearance & Theme", "المظهر والثيم"))}</div>` +
          `<div class="us-drawer-themes">${THEMES.map((t) =>
            `<button type="button" class="us-dt-btn${t.id === activeTh ? " on" : ""}" data-drw-theme="${t.id}"><i style="background:${t.swatch}"></i><span>${esc(isAr() ? t.ar : t.en)}</span></button>`
          ).join("")}</div>`;
      };

      themeCard.addEventListener("click", (e) => {
        const thBtn = e.target.closest("button[data-drw-theme]");
        if (thBtn) {
          applyTheme(thBtn.dataset.drwTheme);
          renderThemes();
        }
      });

      enhanceTools();
      renderThemes();

      if (toolsEl) {
        toolsEl.before(toolsCard);
        toolsCard.appendChild(toolsLbl);
        toolsCard.appendChild(toolsEl);
        toolsCard.after(themeCard);
      } else {
        side.appendChild(themeCard);
      }

      const refreshAll = () => {
        enhanceTools();
        renderThemes();
      };
      new MutationObserver(refreshAll).observe(document.documentElement, { attributes: true, attributeFilter: ["class", "lang", "data-us-theme"] });
      return true;
    }
    function enhanceServersStudio() {
      const srv = $("usSrv");
      if (!srv || !document.body.classList.contains("us-srv-page")) return false;
      if (!srv.querySelector(".us-srv-atmo")) {
        const atmo = document.createElement("div");
        atmo.className = "us-srv-atmo";
        atmo.setAttribute("aria-hidden", "true");
        atmo.innerHTML = '<img src="cinema-foyer.webp" alt="" decoding="async"><i></i>';
        srv.prepend(atmo);
      }
      const headWrap = srv.querySelector(".us-srv-head");
      const titleBox = headWrap ? (headWrap.querySelector(".us-srv-title") || headWrap.firstElementChild) : null;
      if (titleBox && !titleBox.querySelector(".us-srv-brandrow")) {
        const h1 = titleBox.querySelector("h1");
        const p = titleBox.querySelector("p");
        const row = document.createElement("div");
        row.className = "us-srv-brandrow";
        row.innerHTML =
          `<img class="us-srv-logo" src="brand-logo-gold.webp" alt="UltraStalker" decoding="async">` +
          `<div class="us-srv-headtxt"><span class="us-srv-kicker"><i></i>${esc(L("SERVERS STUDIO", "استوديو السيرفرات"))}</span></div>`;
        const txt = row.querySelector(".us-srv-headtxt");
        if (h1) txt.appendChild(h1);
        if (p) txt.appendChild(p);
        titleBox.prepend(row);
      }
      if (headWrap && !headWrap.querySelector(".us-srv-back")) {
        const back = document.createElement("a");
        back.className = "us-srv-back";
        back.href = "index.html";
        back.innerHTML =
          `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><polyline points="12 19 5 12 12 5"/></svg>` +
          `<span>${esc(L("Back to Portals", "العودة للبورتلات"))}</span>`;
        headWrap.appendChild(back);
      }
      return true;
    }
    if (!enhanceServersStudio()) {
      const srvObs = new MutationObserver(() => {
        if (enhanceServersStudio()) srvObs.disconnect();
      });
      srvObs.observe(document.body, { childList: true, attributes: true, attributeFilter: ["class"] });
    }
    if (!mountDrawerControls()) {
      const sideObserver = new MutationObserver(() => {
        if (mountDrawerControls()) sideObserver.disconnect();
      });
      sideObserver.observe(document.body, { childList: true });
    }
    window.usPremium = { applyTheme, currentTheme, openPalette, renderHub, applyGridFilter };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  /* ============================================================
     HIDE CATEGORIES & PARENTAL LOCK (4-DIGIT PIN + ADULT AUTO-LOCK)
     ============================================================ */
  const HIDDEN_CATS_KEY = "us-hidden-cats-v1";
  const PARENTAL_KEY = "us-parental-v1";
  const ADULT_RE = /(?:^|[\s|/\-_\[\(])(?:adult|adults|xxx|18\+|\+18|porn|erotic|sex|onlyfans|playboy|for\s*adults|الكبار|للكبار)(?:$|[\s|/\-_\]\)])/i;

  let manageHiddenMode = false;
  let parentalUnlocked = false;
  let pinModal = null;

  function hashPin(pin) {
    const s = "us-pin-v1:" + String(pin || "").trim();
    if (window.USHash && typeof window.USHash.sha256 === "function") return window.USHash.sha256(s);
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(16);
  }

  function getParental() {
    const def = { hash: "", autoAdult: true, hideLocked: false, lockedCats: [] };
    try {
      const raw = JSON.parse(localStorage.getItem(PARENTAL_KEY) || "null");
      if (raw && typeof raw === "object") {
        return {
          hash: String(raw.hash || ""),
          autoAdult: raw.autoAdult !== false,
          hideLocked: !!raw.hideLocked,
          lockedCats: Array.isArray(raw.lockedCats) ? raw.lockedCats.map(String) : [],
        };
      }
    } catch (_) {}
    return def;
  }

  function saveParental(cfg) {
    try { localStorage.setItem(PARENTAL_KEY, JSON.stringify(cfg)); } catch (_) {}
  }

  function currentCatScope() {
    const acc = $("browseAccount")?.value || "default";
    const col = $("dkTvCats")?.querySelector(".dk-tvc-body");
    const sig = col?.dataset?.sig || "";
    const media = sig.split("|")[0] || "itv";
    return `${acc}::${media}`;
  }

  function getHiddenCatsMap() {
    try {
      const raw = JSON.parse(localStorage.getItem(HIDDEN_CATS_KEY) || "{}");
      return raw && typeof raw === "object" ? raw : {};
    } catch (_) { return {}; }
  }

  function getHiddenSet(scope) {
    const m = getHiddenCatsMap();
    return new Set(Array.isArray(m[scope]) ? m[scope].map(String) : []);
  }

  function saveHiddenSet(scope, set) {
    const m = getHiddenCatsMap();
    if (set.size) m[scope] = [...set];
    else delete m[scope];
    try { localStorage.setItem(HIDDEN_CATS_KEY, JSON.stringify(m)); } catch (_) {}
  }

  function isCatLocked(btn, cfg) {
    if (!cfg.hash) return false;
    const catId = btn.dataset.cat || "";
    if (!catId || catId === "*" || btn.hasAttribute("data-shortcut")) return false;
    const scope = currentCatScope();
    const key = `${scope}::${catId}`;
    if (cfg.lockedCats.includes(key)) return true;
    const title = btn.querySelector("span")?.textContent || btn.textContent || "";
    return cfg.autoAdult && ADULT_RE.test(title);
  }

  function ensurePinModal() {
    if (pinModal && document.body.contains(pinModal)) return pinModal;
    pinModal = document.createElement("dialog");
    pinModal.className = "us-pin-modal";
    pinModal.addEventListener("click", (e) => {
      if (e.target === pinModal) pinModal.close();
    });
    document.body.appendChild(pinModal);
    return pinModal;
  }

  function openPinPrompt(onSuccess) {
    const dlg = ensurePinModal();
    const cfg = getParental();
    dlg.dir = isAr() ? "rtl" : "ltr";
    dlg.innerHTML =
      `<div class="us-pm-card">` +
        `<div class="us-pm-head"><h3>${esc(L("Parental Lock", "الرقابة الأبوية"))}</h3><button type="button" class="us-pm-x" aria-label="Close">×</button></div>` +
        `<p class="us-pm-sub">${esc(L("Enter your 4-digit PIN to unlock protected categories for this session.", "أدخل الرقم السري (4 أرقام) لفتح الأقسام المقفولة في هذه الجلسة."))}</p>` +
        `<input class="us-pm-input" type="password" inputmode="numeric" maxlength="6" placeholder="••••" autocomplete="off">` +
        `<div class="us-pm-err" hidden></div>` +
        `<div class="us-pm-foot">` +
          `<button type="button" class="us-pm-btn ghost" data-act="cancel">${esc(L("Cancel", "إلغاء"))}</button>` +
          `<button type="button" class="us-pm-btn gold" data-act="unlock">${esc(L("Unlock", "فتح القفل"))}</button>` +
        `</div>` +
      `</div>`;
    const inp = dlg.querySelector(".us-pm-input");
    const err = dlg.querySelector(".us-pm-err");
    const submit = () => {
      if (hashPin(inp.value) === cfg.hash) {
        parentalUnlocked = true;
        dlg.close();
        enhanceCategories();
        if (typeof onSuccess === "function") onSuccess();
      } else {
        err.textContent = L("Incorrect PIN. Try again.", "الرقم السري غير صحيح، حاول مرة تانية.");
        err.hidden = false;
        inp.value = "";
        inp.focus();
      }
    };
    dlg.querySelector(".us-pm-x").onclick = () => dlg.close();
    dlg.querySelector('[data-act="cancel"]').onclick = () => dlg.close();
    dlg.querySelector('[data-act="unlock"]').onclick = submit;
    inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } };
    dlg.showModal();
    setTimeout(() => inp.focus(), 40);
  }

  function openParentalSettings() {
    const cfg = getParental();
    if (cfg.hash && !parentalUnlocked) {
      openPinPrompt(() => openParentalSettings());
      return;
    }
    const dlg = ensurePinModal();
    dlg.dir = isAr() ? "rtl" : "ltr";
    const hasPin = !!cfg.hash;
    dlg.innerHTML =
      `<div class="us-pm-card">` +
        `<div class="us-pm-head"><h3>${esc(L("Parental Lock", "الرقابة الأبوية"))}</h3><button type="button" class="us-pm-x" aria-label="Close">×</button></div>` +
        `<p class="us-pm-sub">${esc(hasPin
          ? L("Parental Lock is active (unlocked for this session). You can also lock any category using the lock icon on hover.", "الرقابة الأبوية مفعّلة (مفتوحة مؤقتاً في الجلسة دي). تقدر تقفل أي قسم من أيقونة القفل لما تقف عليه.")
          : L("Set a 4-digit PIN to protect Adult (+18) and custom categories.", "اعمل رقم سري من 4 أرقام لقفل باقات الكبار (+18) أو أي قسم تختاره."))}</p>` +
        `<label class="us-pm-lbl">${esc(hasPin ? L("New PIN (leave blank to keep current)", "رقم سري جديد (سيبه فاضي لو مش عايز تغيره)") : L("Create 4-digit PIN", "أدخل رقم سري من 4 أرقام"))}</label>` +
        `<input class="us-pm-input" type="password" inputmode="numeric" maxlength="6" placeholder="1234" autocomplete="off">` +
        `<label class="us-pm-chk"><input type="checkbox" id="usPmAdult"${cfg.autoAdult ? " checked" : ""}><span>${esc(L("Auto-lock Adult / +18 categories", "قفل باقات الكبار (+18) تلقائياً"))}</span></label>` +
        `<label class="us-pm-chk"><input type="checkbox" id="usPmHide"${cfg.hideLocked ? " checked" : ""}><span>${esc(L("Hide locked categories completely while locked", "إخفاء الأقسام المقفولة تماماً أثناء القفل"))}</span></label>` +
        `<div class="us-pm-err" hidden></div>` +
        `<div class="us-pm-foot">` +
          (hasPin ? `<button type="button" class="us-pm-btn danger" data-act="disable">${esc(L("Remove PIN", "إلغاء القفل"))}</button>` : "") +
          (hasPin ? `<button type="button" class="us-pm-btn ghost" data-act="locknow">${esc(L("Lock Now", "قفل الآن"))}</button>` : "") +
          `<button type="button" class="us-pm-btn gold" data-act="save">${esc(L("Save", "حفظ"))}</button>` +
        `</div>` +
      `</div>`;
    const inp = dlg.querySelector(".us-pm-input");
    const err = dlg.querySelector(".us-pm-err");
    dlg.querySelector(".us-pm-x").onclick = () => dlg.close();
    const dis = dlg.querySelector('[data-act="disable"]');
    if (dis) dis.onclick = () => {
      saveParental({ hash: "", autoAdult: true, hideLocked: false, lockedCats: [] });
      parentalUnlocked = false;
      dlg.close();
      enhanceCategories();
    };
    const ln = dlg.querySelector('[data-act="locknow"]');
    if (ln) ln.onclick = () => {
      parentalUnlocked = false;
      dlg.close();
      enhanceCategories();
    };
    dlg.querySelector('[data-act="save"]').onclick = () => {
      const val = inp.value.trim();
      if (!hasPin && val.length < 4) {
        err.textContent = L("Please enter at least 4 digits.", "اكتب 4 أرقام على الأقل.");
        err.hidden = false;
        inp.focus();
        return;
      }
      if (val && val.length < 4) {
        err.textContent = L("PIN must be at least 4 digits.", "الرقم السري لازم يكون 4 أرقام على الأقل.");
        err.hidden = false;
        inp.focus();
        return;
      }
      const next = Object.assign({}, cfg, {
        hash: val ? hashPin(val) : cfg.hash,
        autoAdult: !!dlg.querySelector("#usPmAdult")?.checked,
        hideLocked: !!dlg.querySelector("#usPmHide")?.checked,
      });
      saveParental(next);
      if (!hasPin) parentalUnlocked = false;
      dlg.close();
      enhanceCategories();
    };
    dlg.showModal();
    setTimeout(() => inp.focus(), 40);
  }

  function enhanceCategories() {
    const col = $("dkTvCats")?.querySelector(".dk-tvc-body");
    if (!col) return;
    const head = col.querySelector(".dk-tvc-h");
    const list = col.querySelector(".dk-tvc-list");
    if (!head || !list) return;

    const scope = currentCatScope();
    const hiddenSet = getHiddenSet(scope);
    const cfg = getParental();

    let tools = head.querySelector(".us-tvc-tools");
    if (!tools) {
      tools = document.createElement("span");
      tools.className = "us-tvc-tools";
      head.appendChild(tools);
    }
    let hidPill = tools.querySelector(".us-cat-hidden-pill");
    if (!hidPill) {
      hidPill = document.createElement("button");
      hidPill.type = "button";
      hidPill.className = "us-cat-hidden-pill";
      hidPill.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        manageHiddenMode = !manageHiddenMode;
        enhanceCategories();
      });
      tools.appendChild(hidPill);
    }
    hidPill.hidden = hiddenSet.size === 0;
    hidPill.classList.toggle("on", manageHiddenMode && hiddenSet.size > 0);
    hidPill.textContent = manageHiddenMode
      ? L(`Done (${hiddenSet.size})`, `تم (${hiddenSet.size})`)
      : L(`Hidden (${hiddenSet.size})`, `المخفية (${hiddenSet.size})`);
    hidPill.title = L("Show or restore hidden categories", "إظهار أو استرجاع الأقسام المخفية");
    if (hiddenSet.size === 0) manageHiddenMode = false;

    let lockBtn = tools.querySelector(".us-parental-btn");
    if (!lockBtn) {
      lockBtn = document.createElement("button");
      lockBtn.type = "button";
      lockBtn.className = "us-parental-btn";
      lockBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
      lockBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openParentalSettings();
      });
      tools.appendChild(lockBtn);
    }
    lockBtn.classList.toggle("active", !!cfg.hash && !parentalUnlocked);
    lockBtn.classList.toggle("unlocked", !!cfg.hash && parentalUnlocked);
    lockBtn.title = !cfg.hash
      ? L("Set up Parental Lock (PIN)", "إعداد الرقابة الأبوية (PIN)")
      : parentalUnlocked
        ? L("Parental Lock (Unlocked — click for settings)", "الرقابة الأبوية (مفتوحة — اضغط للإعدادات)")
        : L("Parental Lock Active (Click to unlock)", "الرقابة الأبوية مفعّلة (اضغط لفتح القفل)");

    let restoreBar = col.querySelector(".us-cat-restore-bar");
    if (manageHiddenMode && hiddenSet.size > 0) {
      if (!restoreBar) {
        restoreBar = document.createElement("div");
        restoreBar.className = "us-cat-restore-bar";
        restoreBar.innerHTML = `<span>${esc(L("Hidden categories shown dimmed", "الأقسام المخفية ظاهرة بشفافية"))}</span><button type="button">${esc(L("Restore all", "استرجاع الكل"))}</button>`;
        restoreBar.querySelector("button").onclick = (e) => {
          e.preventDefault();
          e.stopPropagation();
          saveHiddenSet(scope, new Set());
          manageHiddenMode = false;
          enhanceCategories();
        };
        list.before(restoreBar);
      }
    } else if (restoreBar) {
      restoreBar.remove();
    }

    const searchVal = (col.querySelector("input")?.value || "").trim().toLowerCase();
    list.querySelectorAll("button[data-cat]").forEach((btn) => {
      const catId = btn.dataset.cat || "";
      const isSpecial = !catId || catId === "*" || btn.hasAttribute("data-shortcut");
      const isHidden = !isSpecial && hiddenSet.has(catId);
      const locked = !isSpecial && isCatLocked(btn, cfg);
      const effectivelyLocked = locked && !parentalUnlocked;

      btn.classList.toggle("us-cat-is-hidden", isHidden);
      btn.classList.toggle("us-cat-is-locked", effectivelyLocked);

      const searchHidden = !!searchVal && !btn.textContent.toLowerCase().includes(searchVal);
      const shouldHide = searchHidden || (isHidden && !manageHiddenMode) || (effectivelyLocked && cfg.hideLocked);
      btn.hidden = shouldHide;

      if (isSpecial) return;

      let acts = btn.querySelector(".us-cat-acts");
      if (!acts) {
        acts = document.createElement("span");
        acts.className = "us-cat-acts";
        acts.innerHTML =
          '<span class="us-cat-act us-cat-act-lock" role="button" tabindex="-1"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg></span>' +
          '<span class="us-cat-act us-cat-act-hide" role="button" tabindex="-1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg></span>';
        btn.appendChild(acts);
      }

      const hideEl = acts.querySelector(".us-cat-act-hide");
      hideEl.title = isHidden ? L("Unhide category", "إظهار القسم") : L("Hide category", "إخفاء القسم");
      hideEl.classList.toggle("on", isHidden);
      hideEl.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const set = getHiddenSet(scope);
        if (set.has(catId)) set.delete(catId);
        else set.add(catId);
        saveHiddenSet(scope, set);
        enhanceCategories();
      };

      const lockEl = acts.querySelector(".us-cat-act-lock");
      const key = `${scope}::${catId}`;
      const manualLocked = cfg.lockedCats.includes(key);
      lockEl.hidden = !cfg.hash && !effectivelyLocked;
      lockEl.classList.toggle("on", locked);
      lockEl.title = locked
        ? L("Locked category (click to toggle)", "قسم مقفول (اضغط للتبديل)")
        : L("Lock category with PIN", "قفل القسم برقم سري");
      lockEl.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const curCfg = getParental();
        if (!curCfg.hash) { openParentalSettings(); return; }
        if (!parentalUnlocked) { openPinPrompt(() => enhanceCategories()); return; }
        const set = new Set(curCfg.lockedCats);
        if (manualLocked) set.delete(key);
        else set.add(key);
        curCfg.lockedCats = [...set];
        saveParental(curCfg);
        enhanceCategories();
      };
    });
  }

  document.addEventListener("click", (e) => {
    const btn = e.target.closest("#dkTvCats .dk-tvc-list button[data-cat]");
    if (!btn || e.target.closest(".us-cat-acts")) return;
    const cfg = getParental();
    if (!parentalUnlocked && isCatLocked(btn, cfg)) {
      e.preventDefault();
      e.stopPropagation();
      openPinPrompt(() => {
        btn.click();
      });
    }
  }, true);

  let catsObs = null;
  function watchCats() {
    const root = $("dkTvCats");
    if (!root || catsObs) return;
    let t = 0;
    catsObs = new MutationObserver(() => {
      clearTimeout(t);
      t = setTimeout(enhanceCategories, 40);
    });
    catsObs.observe(root, { childList: true, subtree: true });
    enhanceCategories();
  }
  setInterval(watchCats, 800);

})();

    } catch (e) { console.warn('[US-PC-Suite] premium-ui.js:', e); }

    /* --- player-extras.js --- */
    try {
/* Ultra Stalker for Windows — Premium Player Extras (v2.9).
   Embedded inside the shared player (bundle/web/player.js):
   - Next episode: button, N key, and floating Netflix-style 10-second countdown
   - Dedicated Episodes Side Drawer (E key / button) with episode search
   - Live TV Quick-Zap Channel Drawer (C key / button) in Fullscreen
   - Stream Stats HUD (Tab key / Settings toggle) showing engine, resolution, codec, buffer
   - Dedicated Categorized Shortcuts Modal (? key / Settings button)
   - Playback speed, sleep timer, snapshot (S), live recording (R), mini player (P)
   - Unified theme tokens matching Obsidian / Emerald / Sapphire */
const usX = (() => {
  const XN = window.usNative || {};
  const IC = {
    subOnline: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4.5" width="19" height="15" rx="2.5"/><path d="M9.5 10.2a2.2 2.2 0 1 0 0 3.6M16.5 10.2a2.2 2.2 0 1 0 0 3.6"/></svg>',
    nextEp: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5.5v13a.8.8 0 0 0 1.2.7l9.2-6.5a.8.8 0 0 0 0-1.4L7.2 4.8A.8.8 0 0 0 6 5.5z" fill="currentColor" stroke="none"/><path d="M19 5v14"/></svg>',
    episodes: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="4" rx="1.2"/><rect x="3.5" y="11" width="17" height="4" rx="1.2"/><path d="M3.5 18.5h12"/></svg>',
    channels: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="12.5" rx="2"/><path d="M8 20.5h8M12 17.5v3M7.5 9.5h4M7.5 13h7"/></svg>',
    snap: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.4-2h5.8l1.4 2h2.2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="12.8" r="3.4"/></svg>',
    rec: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.2" fill="currentColor" stroke="none"/></svg>',
    mini: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><rect x="11.5" y="11.5" width="7" height="5" rx="1" fill="currentColor" stroke="none"/></svg>',
    big: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/></svg>',
    x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    stats: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 18V9M9.5 18V5M15 18v-7M20 18v-10"/></svg>',
  };
  // VLC steps through its own speeds; the other engines play any speed
  const speeds = () => (isVlc() ? [0.5, 1, 1.5, 2] : [0.5, 0.75, 1, 1.25, 1.5, 2]);
  const SLEEP = [0, 15, 30, 60, 90];
  let wakeFn = null, lastSeen = { t: 0, d: 0 }, endedFor = -1, countdown = null;
  let sleepAt = 0, sleepTimer = 0, rec = null, recPoll = false, mini = false, toastT = 0;
  let hudOn = false, hudEl = null, drawerEl = null, drawerKind = "", keysDlg = null;

  const isLive = () => !!(current && current.live);
  const playing = () => !!(current && (current.stream || current.url) && !current._halted);
  // the cards remember how far a movie or an episode got
  if (typeof window.usxState !== "function") window.usxState = () => (playing() ? { t: A.time() || 0, d: A.duration() || 0, live: isLive() } : null);
  const nextInfo = () => {
    if (isLive() || !window.usDesktopNext) return null;
    try {
      return window.usDesktopNext.info();
    } catch (_) {
      return null;
    }
  };
  const isAr = () => !!(window.USLang && window.USLang.ar);
  const L = (en, a) => (isAr() ? a : en);
  const ar = (en, a) => esc(L(en, a));

  /* ------------------------------------------------------------ style */
  function style() {
    if (document.getElementById("usxStyle")) return;
    const s = document.createElement("style");
    s.id = "usxStyle";
    s.textContent = `
.usp-ic.usx-rec.on{color:#ff5a5a}
.usp-ic.usx-rec.on svg circle:last-child{animation:uspBlink 1.2s ease-in-out infinite}
.usp-ic.usx-epbtn.on,.usp-ic.usx-chbtn.on,.usp-ic.usx-subbtn.on{color:var(--us-gold-1,#f0d28b);background:rgba(226,192,124,.16)}
.usx-pill{display:inline-flex;align-items:center;gap:6px;margin:0 4px;padding:4px 10px;border-radius:999px;font-size:11px;font-weight:800;letter-spacing:.06em;color:#ffd9d9;background:rgba(255,70,70,.16);border:1px solid rgba(255,90,90,.4);font-variant-numeric:tabular-nums;white-space:nowrap}
.usx-pill[hidden]{display:none}
.usx-pill.sleep{color:var(--us-gold-1,#f3e2b4);background:rgba(240,222,180,.1);border-color:var(--us-rim-gold,rgba(240,222,180,.32))}
.usx-strip{display:flex;flex-direction:column;align-items:flex-end;gap:8px;margin:0 6px 10px}
.usx-strip:empty{display:none}
.usx-card{display:flex;align-items:center;gap:12px;flex-wrap:wrap;max-width:min(520px,100%);padding:11px 14px 11px 16px;border-radius:16px;background:var(--us-glass-strong,rgba(14,34,28,.92));border:1px solid var(--us-rim-gold,rgba(240,222,180,.36));backdrop-filter:blur(16px);color:var(--us-ink,#f3e7c7);font-size:13px;line-height:1.45;box-shadow:0 18px 42px -18px #000}
.usx-card b{color:#fff6dc}
.usx-epnav{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:2px 0 8px}
.usx-epnav button{display:flex!important;flex-direction:column;align-items:flex-start;gap:3px;min-width:0;padding:10px 12px!important;border-radius:12px!important;text-align:start}
.usx-epnav button:last-child{align-items:flex-end;text-align:end}
.usx-epnav button small{font-size:11px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--us-gold-1,#d9b866)}
.usx-epnav button b{max-width:100%;font-size:12.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.usx-epnav button[disabled]{opacity:.35;pointer-events:none}
.usx-card .usx-grow{flex:1;min-width:160px}
.usx-card button{appearance:none;border:1px solid var(--us-rim,rgba(240,222,180,.3));background:rgba(255,240,210,.06);color:var(--us-ink,#f6e7b8);border-radius:999px;padding:7px 14px;font:inherit;font-size:12.5px;font-weight:700;cursor:pointer;transition:filter .16s,transform .16s}
.usx-card button.gold{background:var(--us-gold-grad,var(--foil,linear-gradient(135deg,#f6e3b0,#dcb46a)));color:#1a1306;border-color:transparent}
.usx-card button:hover{filter:brightness(1.12)}
.usx-ring{flex:none;width:36px;height:36px;border-radius:50%;display:grid;place-items:center;font-weight:800;color:#1a1306;background:conic-gradient(#e2c07c var(--p,100%),rgba(240,222,180,.15) 0)}
.usx-ring i{font-style:normal;width:28px;height:28px;border-radius:50%;display:grid;place-items:center;background:var(--us-bg-base,#10372c);color:#f6e7b8;font-size:12px}
.usx-ar{display:block;direction:rtl;text-align:left;font-size:11.5px;color:var(--us-mute,#cdb98a);margin-top:2px}
.usp-menu button[data-xl]{display:block;text-align:left;line-height:1.45}
.usx-sleepnow{margin:6px 4px 0;font-size:12px;color:var(--us-gold-1,#e9d29d)}
.usx-toast{position:fixed;right:22px;bottom:22px;z-index:2147483000;max-width:420px}
.usx-minibar{display:none}
.usp-ic.usx-gone{display:none!important}
.usx-menu-row{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:8px 0 2px}
.usx-menu-row button{display:flex!important;align-items:center;justify-content:center;gap:6px;padding:8px 10px!important;border-radius:10px!important;font-size:12px!important;font-weight:700!important}
.usx-sub-menu-wrap{margin-top:8px;padding-top:8px;border-top:1px solid var(--us-rim,rgba(234,210,163,.16))}
.usx-online-sub-menu-btn{width:100%;display:flex!important;align-items:center;justify-content:space-between;gap:8px;padding:9px 12px!important;border-radius:10px!important;border:1px solid rgba(226,192,124,.42)!important;background:rgba(226,192,124,.15)!important;color:var(--us-gold-1,#f0d28b)!important;font-size:12.5px!important;font-weight:700!important;cursor:pointer;text-align:start}
.usx-online-sub-menu-btn:hover{background:rgba(226,192,124,.26)!important}
/* Stream Stats HUD */
.usx-hud{position:absolute;top:16px;left:16px;z-index:40;display:none;flex-direction:column;gap:5px;min-width:230px;max-width:320px;padding:12px 14px;border-radius:14px;background:var(--us-glass-strong,rgba(10,24,20,.88));border:1px solid var(--us-rim-gold,rgba(226,193,132,.4));backdrop-filter:blur(14px);color:var(--us-ink,#f5ecd8);font-size:12px;line-height:1.4;box-shadow:0 16px 36px -16px #000;pointer-events:none;font-variant-numeric:tabular-nums}
.usx-hud.on{display:flex}
.usx-hud-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding-bottom:6px;margin-bottom:2px;border-bottom:1px solid var(--us-rim,rgba(234,210,163,.16))}
.usx-hud-head b{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--us-gold-1,#e6c884)}
.usx-hud-head span{font-size:10.5px;padding:2px 7px;border-radius:999px;background:rgba(226,192,124,.16);color:#f4dd9e;font-weight:700}
.usx-hud-grid{display:grid;grid-template-columns:auto 1fr;gap:3px 12px}
.usx-hud-grid dt{color:var(--us-mute,#b7c7be);font-weight:600}
.usx-hud-grid dd{margin:0;text-align:end;font-weight:700;color:var(--us-ink,#fff4dc)}
/* Side Drawer (Episodes / Live Channels Quick-Zap) */
.usx-drawer{position:absolute;top:14px;bottom:86px;right:14px;z-index:45;width:min(350px,calc(100% - 28px));display:none;flex-direction:column;border-radius:20px;background:var(--us-glass-strong,rgba(10,28,23,.94));border:1px solid var(--us-rim-gold,rgba(226,193,132,.38));backdrop-filter:blur(18px);box-shadow:0 28px 64px -22px #000;color:var(--us-ink,#f5ecd8);overflow:hidden}
.usx-drawer.on{display:flex;animation:usxSlide .2s cubic-bezier(.22,1,.36,1) both}
@keyframes usxSlide{from{opacity:0;transform:translateX(14px)}to{opacity:1;transform:none}}
.usx-drawer-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:13px 14px;border-bottom:1px solid var(--us-rim,rgba(234,210,163,.14))}
.usx-drawer-head b{font-size:14.5px;font-weight:800;color:var(--us-gold-1,#f0d89f)}
.usx-drawer-head button{appearance:none;border:1px solid var(--us-rim,rgba(234,210,163,.2));background:rgba(255,255,255,.06);color:var(--us-ink,#f5ecd8);width:30px;height:30px;border-radius:10px;display:grid;place-items:center;cursor:pointer}
.usx-drawer-head button svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:2}
.usx-drawer-find{padding:10px 12px 6px}
.usx-drawer-find input{width:100%;box-sizing:border-box;height:36px;padding:0 12px;border-radius:11px;border:1px solid var(--us-rim,rgba(234,210,163,.18));background:rgba(0,0,0,.3);color:var(--us-ink,#f5ecd8);font:inherit;font-size:13px;outline:none}
.usx-drawer-find input:focus{border-color:var(--us-gold-1,#e2c07c)}
.usx-drawer-list{flex:1;overflow:auto;padding:8px 10px 12px;display:flex;flex-direction:column;gap:5px}
.usx-drawer-item{appearance:none;display:flex;align-items:center;gap:10px;width:100%;padding:9px 11px;border-radius:12px;border:1px solid transparent;background:rgba(255,255,255,.03);color:var(--us-ink,#f5ecd8);font:inherit;font-size:13px;font-weight:600;text-align:start;cursor:pointer;transition:background .15s,border-color .15s}
.usx-drawer-item:hover{background:rgba(226,192,124,.12);border-color:var(--us-rim,rgba(226,192,124,.28))}
.usx-drawer-item.on{background:linear-gradient(100deg,rgba(226,192,124,.24),rgba(226,192,124,.06));border-color:var(--us-rim-gold,rgba(226,192,124,.55));color:#fff5d6}
.usx-drawer-item span{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.usx-drawer-item img{width:40px;height:28px;object-fit:contain;border-radius:6px;flex:none;background:rgba(0,0,0,.25)}
.usx-drawer-item i{font-style:normal;font-size:11px;font-weight:800;color:var(--us-gold-1,#e2c07c);opacity:.85}
/* Shortcuts Modal */
dialog.usx-keys-dlg{position:fixed;inset:0;margin:auto;width:min(680px,92vw);padding:0;border:0;border-radius:24px;background:var(--us-dialog-bg,#0d2a22);color:var(--us-ink,#f5ecd8);box-shadow:0 48px 120px -30px #000,0 0 0 1px var(--us-rim-gold,rgba(226,193,132,.36));overflow:hidden;font-family:"US Cairo","US Poppins",system-ui,"Segoe UI",sans-serif}
dialog.usx-keys-dlg::backdrop{background:rgba(3,8,7,.72);backdrop-filter:blur(8px)}
.usx-keys-head{display:flex;align-items:center;justify-content:space-between;padding:18px 22px;border-bottom:1px solid var(--us-rim,rgba(234,210,163,.16))}
.usx-keys-head b{font-size:17px;color:var(--us-gold-1,#f2d89b)}
.usx-keys-head button{appearance:none;border:1px solid var(--us-rim,rgba(234,210,163,.22));background:rgba(255,255,255,.06);color:var(--us-ink,#f5ecd8);border-radius:999px;padding:5px 14px;font:inherit;font-size:12.5px;font-weight:700;cursor:pointer}
.usx-keys-body{display:grid;grid-template-columns:1fr 1fr;gap:18px 24px;padding:20px 22px 24px}
.usx-keys-grp h5{margin:0 0 10px;font-size:11.5px;letter-spacing:.12em;text-transform:uppercase;color:var(--us-gold-1,#d8b56f)}
.usx-keys{display:grid;grid-template-columns:auto 1fr;gap:7px 12px;font-size:12.5px;color:var(--us-ink,#e6dcc6)}
.usx-keys kbd{font:inherit;font-size:11px;font-weight:800;color:#1a1306;background:var(--us-gold-grad,linear-gradient(135deg,#f6e3b0,#dcb46a));border-radius:6px;padding:2px 8px;justify-self:start;white-space:nowrap}
@media(max-width:640px){.usx-keys-body{grid-template-columns:1fr}}
/* Mini Player */
html.us-mini,body.us-mini{overflow:hidden!important}
body.us-mini #dkBar{display:none!important}
body.us-mini .usp{position:fixed!important;inset:0!important;z-index:2147482000!important;padding:0!important;margin:0!important;background:#000!important;display:flex!important;align-items:stretch!important;justify-content:stretch!important;width:auto!important;height:auto!important}
body.us-mini .usp-card{width:100%!important;max-width:none!important;height:100%!important;max-height:none!important;border:0!important;border-radius:0!important;margin:0!important;display:flex!important;flex-direction:column!important;box-shadow:none!important}
body.us-mini .usp-head{display:none!important}
body.us-mini .usx-minibar{display:flex;align-items:center;gap:6px;height:32px;flex:none;padding:0 4px 0 12px;background:var(--us-bg-base,#0d1f1a);border-bottom:1px solid var(--us-rim,rgba(240,222,180,.18));color:var(--us-gold-1,#f3e2b4);font-size:12px;font-weight:700;-webkit-app-region:drag;app-region:drag}
body.us-mini .usx-minibar b{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
body.us-mini .usx-minibar button{-webkit-app-region:no-drag;app-region:no-drag;appearance:none;border:0;background:none;color:var(--us-ink,#f6e7b8);width:30px;height:28px;border-radius:8px;display:grid;place-items:center;cursor:pointer}
body.us-mini .usx-minibar button:hover{background:rgba(240,222,180,.14)}
body.us-mini .usx-minibar svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
body.us-mini .usp-stage{flex:1!important;min-height:0!important;height:auto!important;max-height:none!important;aspect-ratio:auto!important}
body.us-mini .usp-bar{padding:30px 8px 6px}
body.us-mini .usp-vol input,body.us-mini .usp-ic.prev,body.us-mini .usp-ic.next,body.us-mini .usp-ic.stop,body.us-mini .usp-ic.usx-snap,body.us-mini .usp-ic.usx-epbtn,body.us-mini .usp-ic.usx-chbtn,body.us-mini .usp-ic.usx-subbtn,body.us-mini .usp-ic.trk,body.us-mini .usp-ic.gear,body.us-mini .usp-ic.full,body.us-mini .usp-osd,body.us-mini .usp-live,body.us-mini .usp-tag,body.us-mini .usx-pill.sleep,body.us-mini .usx-card .usx-ar,body.us-mini .usx-hud,body.us-mini .usx-drawer{display:none!important}
body.us-mini .usp-row{gap:2px}
body.us-mini .usx-card{padding:6px 8px 6px 10px;gap:8px;font-size:12px}
body.us-mini .usx-card button{padding:5px 10px}
body.us-mini .usp-ic{width:34px;height:34px}
body.us-mini .usp-ic.pp{width:38px;height:38px}
body.us-mini .usp-menu{max-height:calc(100% - 80px)}
`;
    document.head.appendChild(s);
  }

  /* ------------------------------------------------------------ build */
  function button(cls, label, title, icon) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "usp-ic " + cls;
    b.setAttribute("aria-label", label);
    b.title = title;
    b.innerHTML = icon;
    return b;
  }
  function build(wake) {
    style();
    wakeFn = wake;
    const q = (s) => bar.querySelector(s);
    // Dock the stream tech-info pill (.usp-osd / .usp-facts) neatly in the center of the bottom control bar
    const spSlot = q(".usp-row .sp");
    if (spSlot && typeof osd !== "undefined" && osd && osd.parentNode !== spSlot) {
      spSlot.appendChild(osd);
    }
    // next episode, right after "forward 10"
    const nx = button("usx-nextep", "Next episode", L("Next episode (N)", "الحلقة التالية (N)"), IC.nextEp);
    nx.hidden = true;
    nx.onclick = () => playNext();
    q(".skip-forward").after(nx);
    // REC / sleep pills next to LIVE
    const recPill = document.createElement("span");
    recPill.className = "usx-pill rec";
    recPill.hidden = true;
    const sleepPill = document.createElement("span");
    sleepPill.className = "usx-pill sleep";
    sleepPill.hidden = true;
    q(".usp-live").after(recPill, sleepPill);
    // episodes drawer · live channels drawer · record · snapshot · mini, before audio & subtitles
    const epBtn = button("usx-epbtn", "Episodes", L("Episodes (E)", "قائمة الحلقات (E)"), IC.episodes);
    epBtn.hidden = true;
    epBtn.onclick = (e) => {
      e.stopPropagation();
      toggleDrawer("episodes");
    };
    const chBtn = button("usx-chbtn", "Channels", L("Channels (C)", "قائمة القنوات (C)"), IC.channels);
    chBtn.hidden = true;
    chBtn.onclick = (e) => {
      e.stopPropagation();
      toggleDrawer("channels");
    };
    const rc = button("usx-rec", "Record", L("Record this channel (R)", "تسجيل القناة (R)"), IC.rec);
    rc.onclick = () => toggleRec();
    const sn = button("usx-snap", "Snapshot", L("Save a picture (S)", "التقاط صورة (S)"), IC.snap);
    sn.onclick = () => snapshot();
    const mn = button("usx-mini", "Mini player", L("Mini player (P)", "شاشة مصغّرة (P)"), IC.mini);
    mn.onclick = () => setMini(!mini);
    const subBtn = button("usx-subbtn", "Online Subtitles", L("Online Subtitles (V)", "ترجمة أونلاين (V)"), IC.subOnline);
    subBtn.hidden = !!isLive();
    subBtn.onclick = (e) => {
      e.stopPropagation();
      toggleDrawer("subtitles");
    };
    const trkBtn = q(".trk");
    trkBtn.before(epBtn, chBtn, subBtn, rc, sn, mn);
    const injectTrkOnlineSub = () => {
      if (isLive() || typeof menu === "undefined" || !menu || !menu.classList.contains("on")) return;
      if (menu.querySelector("[data-xr],[data-xs],[data-xkeys],.usx-sub-menu-wrap")) return;
      const txt = (menu.textContent || "").toLowerCase();
      if (!txt.includes("subtitle") && !txt.includes("audio") && !txt.includes("ترجم")) return;
      const wrap = document.createElement("div");
      wrap.className = "usx-sub-menu-wrap";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "usx-online-sub-menu-btn";
      btn.innerHTML = `<span>${esc(L("Online Subtitles (SubDL / SubSource)", "ترجمة أونلاين (SubDL / SubSource)"))}</span><span>›</span>`;
      btn.onclick = (ev) => {
        ev.stopPropagation();
        menu.classList.remove("on");
        toggleDrawer("subtitles");
      };
      wrap.appendChild(btn);
      menu.appendChild(wrap);
    };
    trkBtn.addEventListener("click", () => {
      setTimeout(injectTrkOnlineSub, 0);
      setTimeout(injectTrkOnlineSub, 50);
    });
    if (typeof menu !== "undefined" && menu) {
      new MutationObserver(() => injectTrkOnlineSub()).observe(menu, { childList: true, attributes: true, attributeFilter: ["class"] });
    }
    q(".pip").classList.add("usx-gone"); // the mini player works with every engine, VLC included
    // strip above the seek bar: next-episode countdown, messages
    const strip = document.createElement("div");
    strip.className = "usx-strip";
    bar.prepend(strip);
    // Stream Stats HUD
    hudEl = document.createElement("div");
    hudEl.className = "usx-hud";
    stage.appendChild(hudEl);
    // Side Drawer (Episodes / Live Channels)
    drawerEl = document.createElement("aside");
    drawerEl.className = "usx-drawer";
    drawerEl.addEventListener("click", (e) => e.stopPropagation());
    stage.appendChild(drawerEl);
    // mini window's own title bar (drag to move)
    const mb = document.createElement("div");
    mb.className = "usx-minibar";
    mb.innerHTML = `<b></b><button type="button" class="usx-big" aria-label="Back to the big window" title="${esc(L("Back to the big window (P)", "رجوع للنافذة الكبيرة (P)"))}">${IC.big}</button><button type="button" class="usx-close" aria-label="Close" title="${esc(L("Close", "إغلاق"))}">${IC.x}</button>`;
    mb.querySelector(".usx-big").onclick = () => setMini(false);
    mb.querySelector(".usx-close").onclick = () => {
      setMini(false);
      halt();
    };
    stage.before(mb);
    // mouse wheel over the picture: volume
    stage.addEventListener("wheel", (e) => {
      if (e.target.closest(".usp-menu,.usx-drawer")) return;
      e.preventDefault();
      A.setVol(A.vol() + (e.deltaY < 0 ? 0.05 : -0.05));
      wake();
      refresh();
    }, { passive: false });
    // VLC's picture is a window of its own: the program tells us when the mouse moves over it
    if (NV && NV.onPointer) NV.onPointer(() => box && !box.classList.contains("hidden") && wakeFn && wakeFn());
    if (XN.win && XN.win.onState) XN.win.onState((s) => s && typeof s.mini === "boolean" && s.mini !== mini && miniClass(s.mini));
  }

  /* ------------------------------------------------------------ Stream Stats HUD */
  function toggleHud(force) {
    hudOn = typeof force === "boolean" ? force : !hudOn;
    if (hudEl) hudEl.classList.toggle("on", hudOn);
    if (hudOn) renderHud();
  }
  function renderHud() {
    if (!hudEl || !hudOn) return;
    const live = isLive();
    const engName = isVlc() ? "VLC Native" : isEngine() ? "Ultra FFmpeg" : "Browser HTML5";
    let res = "—", vcodec = "—", acodec = "—", fps = "";
    try {
      if (isVlc() && typeof vs !== "undefined" && vs && vs.info) {
        const i = vs.info;
        if (i.width && i.height) res = `${i.width}×${i.height}`;
        if (i.vcodec) vcodec = String(i.vcodec).toUpperCase();
        if (i.acodec) acodec = String(i.acodec).toUpperCase();
        if (i.fps) fps = ` · ${Math.round(Number(i.fps))}fps`;
      } else if (video && video.videoWidth) {
        res = `${video.videoWidth}×${video.videoHeight}`;
        vcodec = "HTML5";
      }
    } catch (_) {}
    const bf = (store && store.get && store.get("us-buffer", "normal")) || "normal";
    const dur = live ? "LIVE" : (A.duration() > 0 ? fmtClock(A.time()) + " / " + fmtClock(A.duration()) : "—");
    hudEl.innerHTML =
      `<div class="usx-hud-head"><b>${esc(L("Stream Telemetry", "معلومات البث"))}</b><span>${esc(engName)}</span></div>` +
      `<dl class="usx-hud-grid">` +
      `<dt>${esc(L("Resolution", "الدقة"))}</dt><dd>${esc(res + fps)}</dd>` +
      `<dt>${esc(L("Video", "الفيديو"))}</dt><dd>${esc(vcodec)}</dd>` +
      `<dt>${esc(L("Audio", "الصوت"))}</dt><dd>${esc(acodec)}</dd>` +
      `<dt>${esc(L("Playback", "التشغيل"))}</dt><dd>${esc(dur)}</dd>` +
      `<dt>${esc(L("Buffer", "التخزين المؤقت"))}</dt><dd>${esc(String(bf).toUpperCase())}</dd>` +
      `</dl>`;
  }

  /* ------------------------------------------------------------ Side Drawer (Episodes & Live Zap) */
  function closeDrawer() {
    drawerKind = "";
    if (drawerEl) {
      drawerEl.classList.remove("on");
      drawerEl.innerHTML = "";
    }
    const q = (s) => bar && bar.querySelector(s);
    q(".usx-epbtn")?.classList.remove("on");
    q(".usx-chbtn")?.classList.remove("on");
    q(".usx-subbtn")?.classList.remove("on");
  }
  function toggleDrawer(kind) {
    if (!drawerEl) return;
    if (drawerKind === kind) return closeDrawer();
    if (menu) menu.classList.remove("on");
    drawerKind = kind;
    drawerEl.classList.toggle("usx-drawer-channels", kind === "channels");
    drawerEl.classList.add("on");
    stage.classList.remove("idle");
    const q = (s) => bar && bar.querySelector(s);
    q(".usx-epbtn")?.classList.toggle("on", kind === "episodes");
    q(".usx-chbtn")?.classList.toggle("on", kind === "channels");
    q(".usx-subbtn")?.classList.toggle("on", kind === "subtitles");
    if (kind === "episodes") renderEpisodesDrawer();
    else if (kind === "subtitles") renderSubtitlesDrawer();
    else renderChannelsDrawer();
  }

  let subLangPref = "AR";
  let subDrawerTab = "search";
  let activeSubName = "";
  let subSync = { offsetSec: 0, fpsRatio: 1, fpsMode: "auto" };
  const SUB_STYLE_KEY = "us_sub_style_v1";
  const DEFAULT_SUB_STYLE = { size: 30, pos: 8, color: "#ffffff", bg: "glass" };
  function loadSubStyle() {
    try {
      const saved = JSON.parse(localStorage.getItem(SUB_STYLE_KEY) || "null");
      if (saved && typeof saved === "object") return Object.assign({}, DEFAULT_SUB_STYLE, saved);
    } catch (_) {}
    return Object.assign({}, DEFAULT_SUB_STYLE);
  }
  let subStyle = loadSubStyle();
  function saveSubStyle(patch) {
    subStyle = Object.assign({}, subStyle, patch || {});
    try { localStorage.setItem(SUB_STYLE_KEY, JSON.stringify(subStyle)); } catch (_) {}
    if (isVlc() && activeNative() && activeNative().setSubStyle) activeNative().setSubStyle(subStyle).catch(() => {});
  }
  function applySubSync(patch) {
    subSync = Object.assign({}, subSync, patch || {});
    subSync.offsetSec = Math.round((Number(subSync.offsetSec) || 0) * 100) / 100;
    if (isVlc() && activeNative() && activeNative().setSubSync) {
      activeNative().setSubSync({ offsetSec: subSync.offsetSec, fpsRatio: subSync.fpsRatio || 1 }).catch(() => {});
    }
  }
  function nudgeSubSync(delta) {
    if (!activeSubName) return false;
    applySubSync({ offsetSec: (subSync.offsetSec || 0) + delta });
    const sign = subSync.offsetSec > 0 ? "+" : "";
    toast(L(`Subtitle sync: ${sign}${subSync.offsetSec.toFixed(2)}s`, `تزامن الترجمة: ${sign}${subSync.offsetSec.toFixed(2)} ثانية`));
    if (drawerKind === "subtitles" && subDrawerTab === "style") {
      const readout = drawerEl && drawerEl.querySelector(".usx-sync-val");
      if (readout) readout.textContent = `${sign}${subSync.offsetSec.toFixed(2)}s`;
    }
    return true;
  }

  function parsePlayingTitle() {
    const raw = (current && (current.title || current.name)) || (bar && bar.closest(".usp-stage")?.querySelector(".usp-title")?.textContent) || "";
    const text = String(raw || "").trim();
    const se = text.match(/S(\d{1,2})\s*[-_. ]?E(\d{1,3})/i) || text.match(/\b(\d{1,2})x(\d{1,3})\b/i);
    const season = se ? Number(se[1]) : 0;
    const episode = se ? Number(se[2]) : 0;
    let clean = text
      .replace(/S\d{1,2}\s*[-_. ]?E(\d{1,3}).*/i, "")
      .replace(/\b\d{1,2}x\d{1,3}.*/i, "")
      .replace(/^(?:\[[^\]]+\]|\|[A-Za-z0-9\s-]{1,8}\||[A-Z]{2,4}\s*[-:|]\s*)+/g, "")
      .replace(/\b(?:4K|UHD|FHD|HD|SD|2160p|1080p|720p|WEB-?DL|WEBRip|BluRay|BDRip|HDR10\+?|HDR|HEVC|x265|x264|REMUX|DV|DE|EN|AR|FR|ES)\b/gi, " ")
      .replace(/\s*[-–—|·:]\s*$/, "")
      .replace(/\s+/g, " ")
      .trim();
    const yr = clean.match(/(?:\(|\[|\s)(19\d{2}|20\d{2})(?:\)|\]|$)/);
    let year = yr ? yr[1] : "";
    if (!year && current && current.year && /^(19|20)\d{2}$/.test(String(current.year))) year = String(current.year);
    if (!year) {
      const domYr = document.querySelector("#movieStage:not(.hidden) .dk-year, #seasonsStage:not(.hidden) .dk-year");
      const mYr = domYr && (domYr.textContent || "").match(/\b(19\d{2}|20\d{2})\b/);
      if (mYr) year = mYr[1];
    }
    clean = clean.replace(/(?:\(|\[)\s*(?:19\d{2}|20\d{2})\s*(?:\)|\])/g, "").trim();
    const isSeries = !!(season || episode || (current && (current.media_type === "series" || current.watchSeries)));
    const fps = (typeof vs !== "undefined" && vs && vs.info && vs.info.fps) ? String(vs.info.fps) : "";
    return { title: clean || text, rawTitle: text, year, season, episode, fps, media: isSeries ? "series" : "movie" };
  }

  function renderSubtitlesDrawer() {
    const info = parsePlayingTitle();
    const langs = [["AR", "العربية"], ["EN", "English"], ["FR", "Français"], ["ES", "Español"], ["TR", "Türkçe"], ["DE", "Deutsch"]];
    drawerEl.innerHTML =
      `<div class="usx-drawer-head"><b>${esc(L("Online Subtitles", "الترجمة الأونلاين"))}</b><button type="button" class="usx-dx" aria-label="${esc(L("Close", "إغلاق"))}">${IC.x}</button></div>` +
      `<div class="usx-sub-tabs">` +
        `<button type="button" class="usx-sub-tab${subDrawerTab === "search" ? " on" : ""}" data-stab="search">${esc(L("Search", "البحث"))}</button>` +
        `<button type="button" class="usx-sub-tab${subDrawerTab === "style" ? " on" : ""}" data-stab="style">${esc(L("Style & Sync", "التنسيق والتزامن"))}</button>` +
      `</div>` +
      `<div class="usx-sub-body"></div>`;
    drawerEl.querySelector(".usx-dx").onclick = closeDrawer;
    drawerEl.querySelector(".usx-sub-tabs").onclick = (ev) => {
      const b = ev.target.closest("button[data-stab]");
      if (!b || b.dataset.stab === subDrawerTab) return;
      subDrawerTab = b.dataset.stab;
      renderSubtitlesDrawer();
    };
    const body = drawerEl.querySelector(".usx-sub-body");

    if (subDrawerTab === "style") {
      const sign = subSync.offsetSec > 0 ? "+" : "";
      const colors = [
        ["#ffffff", L("White", "أبيض")],
        ["#f7df9c", L("Gold", "ذهبي")],
        ["#ffe44d", L("Yellow", "أصفر")],
        ["#7ce8ff", L("Cyan", "سماوي")],
        ["#9ff5c4", L("Mint", "أخضر")],
      ];
      const bgs = [
        ["outline", L("Outline", "ظل فقط")],
        ["glass", L("Glass", "شفافة")],
        ["solid", L("Dark Box", "صندوق داكن")],
        ["emerald", L("Emerald", "زمردي فاخر")],
      ];
      const sizes = [
        [22, L("Small", "صغير")],
        [30, L("Medium", "متوسط")],
        [38, L("Large", "كبير")],
        [48, L("XL", "عملاق")],
      ];
      const positions = [
        [5, L("Bottom", "تحت")],
        [13, L("Mid", "متوسط")],
        [23, L("High", "مرتفع")],
      ];
      const fpsModes = [
        ["auto", L("Auto", "تلقائي"), 1],
        ["1:1", "1:1", 1],
        ["23to25", "23.9→25", 25 / 23.976],
        ["25to23", "25→23.9", 23.976 / 25],
      ];
      body.innerHTML =
        `<div class="usx-sub-style-scroll">` +
          (activeSubName ? `<div class="usx-sub-active-pill"><span>✓ ${esc(activeSubName)}</span><button type="button" class="usx-sub-off">${esc(L("Turn Off", "إيقاف"))}</button></div>` : "") +
          `<div class="usx-sub-sec">` +
            `<div class="usx-sub-sec-h"><span>${esc(L("Sync Delay (G / H)", "تزامن الترجمة (G / H)"))}</span><b class="usx-sync-val">${sign}${subSync.offsetSec.toFixed(2)}s</b></div>` +
            `<div class="usx-sub-sync-row">` +
              `<button type="button" data-sync="-2">-2s</button>` +
              `<button type="button" data-sync="-0.5">-0.5</button>` +
              `<button type="button" data-sync="-0.1">-0.1</button>` +
              `<button type="button" data-sync="0" class="reset">0</button>` +
              `<button type="button" data-sync="0.1">+0.1</button>` +
              `<button type="button" data-sync="0.5">+0.5</button>` +
              `<button type="button" data-sync="2">+2s</button>` +
            `</div>` +
            `<div class="usx-sub-sec-h" style="margin-top:8px"><span>${esc(L("FPS Auto-Sync", "تزامن الفريمات (FPS)"))}</span></div>` +
            `<div class="usx-sub-pills">${fpsModes.map(([id, lbl]) => `<button type="button" class="${subSync.fpsMode === id ? "on" : ""}" data-fps="${id}">${esc(lbl)}</button>`).join("")}</div>` +
          `</div>` +
          `<div class="usx-sub-sec">` +
            `<div class="usx-sub-sec-h"><span>${esc(L("Font Size", "حجم الخط"))}</span><b class="usx-sz-val">${subStyle.size}px</b></div>` +
            `<div class="usx-sub-pills">${sizes.map(([v, lbl]) => `<button type="button" class="${Math.abs(subStyle.size - v) <= 2 ? "on" : ""}" data-sz="${v}">${esc(lbl)}</button>`).join("")}</div>` +
            `<input type="range" class="usx-sub-range" data-range="size" min="18" max="58" step="1" value="${subStyle.size}">` +
          `</div>` +
          `<div class="usx-sub-sec">` +
            `<div class="usx-sub-sec-h"><span>${esc(L("Vertical Position", "مكان الترجمة"))}</span><b class="usx-pos-val">${subStyle.pos}%</b></div>` +
            `<div class="usx-sub-pills">${positions.map(([v, lbl]) => `<button type="button" class="${Math.abs(subStyle.pos - v) <= 2 ? "on" : ""}" data-pos="${v}">${esc(lbl)}</button>`).join("")}</div>` +
            `<input type="range" class="usx-sub-range" data-range="pos" min="2" max="36" step="1" value="${subStyle.pos}">` +
          `</div>` +
          `<div class="usx-sub-sec">` +
            `<div class="usx-sub-sec-h"><span>${esc(L("Text Color", "لون الخط"))}</span></div>` +
            `<div class="usx-sub-swatches">${colors.map(([hex, lbl]) => `<button type="button" class="usx-swatch${subStyle.color === hex ? " on" : ""}" data-col="${hex}" title="${esc(lbl)}"><i style="background:${hex}"></i><span>${esc(lbl)}</span></button>`).join("")}</div>` +
          `</div>` +
          `<div class="usx-sub-sec">` +
            `<div class="usx-sub-sec-h"><span>${esc(L("Background Style", "الخلفية ورا الترجمة"))}</span></div>` +
            `<div class="usx-sub-pills">${bgs.map(([id, lbl]) => `<button type="button" class="${subStyle.bg === id ? "on" : ""}" data-bg="${id}">${esc(lbl)}</button>`).join("")}</div>` +
          `</div>` +
        `</div>`;

      body.onclick = (ev) => {
        const off = ev.target.closest(".usx-sub-off");
        if (off) {
          activeSubName = "";
          if (isVlc() && activeNative() && activeNative().clearSubtitle) activeNative().clearSubtitle().catch(() => {});
          renderSubtitlesDrawer();
          return;
        }
        const sy = ev.target.closest("button[data-sync]");
        if (sy) {
          const v = Number(sy.dataset.sync);
          applySubSync({ offsetSec: v === 0 ? 0 : (subSync.offsetSec || 0) + v });
          const s = subSync.offsetSec > 0 ? "+" : "";
          body.querySelector(".usx-sync-val").textContent = `${s}${subSync.offsetSec.toFixed(2)}s`;
          return;
        }
        const fp = ev.target.closest("button[data-fps]");
        if (fp) {
          const found = fpsModes.find((x) => x[0] === fp.dataset.fps);
          if (found) {
            applySubSync({ fpsMode: found[0], fpsRatio: found[2] });
            body.querySelectorAll("button[data-fps]").forEach((x) => x.classList.toggle("on", x.dataset.fps === found[0]));
          }
          return;
        }
        const sz = ev.target.closest("button[data-sz]");
        if (sz) {
          const v = Number(sz.dataset.sz);
          saveSubStyle({ size: v });
          body.querySelector(".usx-sz-val").textContent = `${v}px`;
          body.querySelector('input[data-range="size"]').value = String(v);
          body.querySelectorAll("button[data-sz]").forEach((x) => x.classList.toggle("on", Number(x.dataset.sz) === v));
          return;
        }
        const ps = ev.target.closest("button[data-pos]");
        if (ps) {
          const v = Number(ps.dataset.pos);
          saveSubStyle({ pos: v });
          body.querySelector(".usx-pos-val").textContent = `${v}%`;
          body.querySelector('input[data-range="pos"]').value = String(v);
          body.querySelectorAll("button[data-pos]").forEach((x) => x.classList.toggle("on", Number(x.dataset.pos) === v));
          return;
        }
        const co = ev.target.closest("button[data-col]");
        if (co) {
          saveSubStyle({ color: co.dataset.col });
          body.querySelectorAll("button[data-col]").forEach((x) => x.classList.toggle("on", x.dataset.col === co.dataset.col));
          return;
        }
        const bg = ev.target.closest("button[data-bg]");
        if (bg) {
          saveSubStyle({ bg: bg.dataset.bg });
          body.querySelectorAll("button[data-bg]").forEach((x) => x.classList.toggle("on", x.dataset.bg === bg.dataset.bg));
        }
      };
      body.oninput = (ev) => {
        const inp = ev.target.closest("input[data-range]");
        if (!inp) return;
        const v = Number(inp.value);
        if (inp.dataset.range === "size") {
          saveSubStyle({ size: v });
          body.querySelector(".usx-sz-val").textContent = `${v}px`;
          body.querySelectorAll("button[data-sz]").forEach((x) => x.classList.toggle("on", Math.abs(Number(x.dataset.sz) - v) <= 2));
        } else if (inp.dataset.range === "pos") {
          saveSubStyle({ pos: v });
          body.querySelector(".usx-pos-val").textContent = `${v}%`;
          body.querySelectorAll("button[data-pos]").forEach((x) => x.classList.toggle("on", Math.abs(Number(x.dataset.pos) - v) <= 2));
        }
      };
      return;
    }

    body.innerHTML =
      `<div class="usx-sub-controls">` +
        `<div class="usx-sub-langs">${langs.map(([code, label]) => `<button type="button" class="usx-sub-lang${code === subLangPref ? " on" : ""}" data-slang="${code}">${esc(label)}</button>`).join("")}</div>` +
        `<form class="usx-sub-form"><input type="search" value="${esc(info.title)}" placeholder="${esc(L("Movie or series title…", "اسم الفيلم أو المسلسل…"))}" autocomplete="off"><button type="submit">${esc(L("Search", "بحث"))}</button></form>` +
        `<div class="usx-sub-status"></div>` +
      `</div>` +
      `<div class="usx-drawer-list usx-sub-list"></div>`;
    const list = body.querySelector(".usx-sub-list");
    const status = body.querySelector(".usx-sub-status");
    const input = body.querySelector(".usx-sub-form input");

    const runSearch = async () => {
      const qTitle = input.value.trim();
      if (!qTitle) return;
      status.textContent = L("Searching SubDL & SubSource…", "جاري البحث في SubDL و SubSource…");
      list.innerHTML = "";
      try {
        const params = new URLSearchParams({
          title: qTitle,
          media: info.media,
          year: info.year || "",
          season: info.season ? String(info.season) : "",
          episode: info.episode ? String(info.episode) : "",
          lang: subLangPref,
          release: info.rawTitle || "",
          fps: info.fps || "",
        });
        const res = await fetch(`/__api/subtitles/search?${params}`, { cache: "no-store" });
        const data = await res.json();
        if (!data.configured) {
          status.textContent = L("No SubDL/SubSource key active. Add your key or restore backup in Portals › API Keys.", "مفيش مفتاح SubDL أو SubSource مفعّل. ضيف المفتاح يدوي أو استرجعه من Portals › API Keys.");
          return;
        }
        const rows = data.results || [];
        if (!rows.length) {
          status.textContent = L("No matching subtitles found. Try editing the title above.", "مفيش ترجمة مطابقة. جرّب تعدّل الاسم فوق.");
          return;
        }
        status.textContent = L(`Found ${rows.length} subtitles — sorted by best sync`, `لقينا ${rows.length} ترجمة — مرتّبين حسب أفضل تزامن`);
        list.innerHTML = rows
          .map((row, idx) =>
            `<button type="button" class="usx-drawer-item usx-sub-row${activeSubName === row.name ? " on" : ""}" data-sub-i="${idx}">` +
              `<span><b>${esc(row.name)}</b><small>${row.bestMatch ? `<em class="usx-best-sync">★ ${esc(L("Best Sync", "أفضل تزامن"))}</em> · ` : ""}${esc(row.provider)} · ${esc(row.lang)}</small></span>` +
            `</button>`
          )
          .join("");
        list.onclick = async (ev) => {
          const btn = ev.target.closest("button[data-sub-i]");
          if (!btn) return;
          const picked = rows[Number(btn.dataset.subI)];
          if (!picked) return;
          status.textContent = L("Downloading & syncing subtitle…", "جاري تحميل ومزامنة الترجمة…");
          try {
            const dl = await fetch("/__api/subtitles/download", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...picked, episode: info.episode, title: qTitle }),
            });
            const out = await dl.json();
            if (!dl.ok || !out?.ok) throw new Error(out?.error || "Download failed");
            if (isVlc() && activeNative() && activeNative().loadSubtitle) {
              const r = await activeNative().loadSubtitle(out.path, {
                releaseName: picked.name || "",
                style: subStyle,
                offsetSec: 0,
                fpsRatio: subSync.fpsMode === "auto" ? 0 : (subSync.fpsRatio || 1),
              });
              if (!r?.ok) throw new Error(r?.error || "Failed to load subtitle overlay");
              subSync = { offsetSec: 0, fpsRatio: r.autoFpsRatio || 1, fpsMode: "auto" };
            } else {
              const video = stage && stage.querySelector("video");
              if (video) {
                video.querySelectorAll('track[data-us-online="1"]').forEach((t) => t.remove());
                const track = document.createElement("track");
                track.kind = "subtitles";
                track.label = `${picked.lang} (${picked.provider})`;
                track.srclang = picked.lang.toLowerCase();
                track.src = out.vttUrl;
                track.default = true;
                track.dataset.usOnline = "1";
                video.appendChild(track);
                if (track.track) track.track.mode = "showing";
              }
            }
            activeSubName = picked.name || qTitle;
            list.querySelectorAll(".usx-sub-row").forEach((x) => x.classList.toggle("on", Number(x.dataset.subI) === Number(btn.dataset.subI)));
            status.textContent = L("Subtitle synced & active!", "الترجمة اشتغلت ومتزامنة مع الفيلم!");
            toast(L("Online subtitle active — press G/H to fine-tune sync", "تم تشغيل الترجمة بنجاح — اضغط G أو H لضبط التزامن"));
          } catch (err) {
            status.textContent = L("Could not load subtitle: ", "تعذّر تشغيل الترجمة: ") + (err.message || err);
          }
        };
      } catch (err) {
        status.textContent = L("Search failed: ", "فشل البحث: ") + (err.message || err);
      }
    };

    body.querySelector(".usx-sub-langs").onclick = (ev) => {
      const b = ev.target.closest("button[data-slang]");
      if (!b) return;
      subLangPref = b.dataset.slang;
      body.querySelectorAll(".usx-sub-lang").forEach((x) => x.classList.toggle("on", x.dataset.slang === subLangPref));
      runSearch();
    };
    body.querySelector(".usx-sub-form").onsubmit = (ev) => {
      ev.preventDefault();
      runSearch();
    };
    runSearch();
  }

  function renderEpisodesDrawer() {
    const all = (window.usDesktopNext && window.usDesktopNext.list && window.usDesktopNext.list()) || [];
    drawerEl.innerHTML =
      `<div class="usx-drawer-head"><b>${esc(L("Episodes", "الحلقات"))} (${all.length})</b><button type="button" class="usx-dx" aria-label="${esc(L("Close", "إغلاق"))}">${IC.x}</button></div>` +
      `<div class="usx-drawer-find"><input type="search" placeholder="${esc(L("Filter episodes…", "ابحث في الحلقات…"))}" autocomplete="off"></div>` +
      `<div class="usx-drawer-list"></div>`;
    drawerEl.querySelector(".usx-dx").onclick = closeDrawer;
    const list = drawerEl.querySelector(".usx-drawer-list");
    const input = drawerEl.querySelector("input");
    const draw = () => {
      const q = input.value.trim().toLowerCase();
      list.innerHTML = all
        .filter((e) => !q || e.label.toLowerCase().includes(q))
        .map((e) => `<button type="button" class="usx-drawer-item${e.on ? " on" : ""}" data-ep-i="${e.i}"><span>${esc(e.label)}</span>${e.on ? `<i>●</i>` : ""}</button>`)
        .join("") || `<div style="padding:18px;text-align:center;opacity:.65">${esc(L("No matching episodes", "لا توجد حلقات مطابقة"))}</div>`;
    };
    list.onclick = (e) => {
      const b = e.target.closest("button[data-ep-i]");
      if (!b) return;
      cancelCountdown();
      closeDrawer();
      if (window.usDesktopNext && window.usDesktopNext.playAt) window.usDesktopNext.playAt(+b.dataset.epI);
    };
    input.oninput = draw;
    draw();
    list.querySelector(".on")?.scrollIntoView({ block: "center" });
  }
  function renderChannelsDrawer() {
    const cards = [...document.querySelectorAll("#browseItems .live-card")];
    drawerEl.classList.add("usx-drawer-channels");
    drawerEl.innerHTML = `<div class="usx-drawer-list usx-ch-list"></div>`;
    const list = drawerEl.querySelector(".usx-drawer-list");
    const rows = cards.map((el, idx) => ({
      idx,
      el,
      title: (el.querySelector(".item-title")?.textContent || el.title || "").trim(),
      logo: el.querySelector(".live-picon")?.getAttribute("src") || "",
      on: el.classList.contains("dk-on"),
    }));
    list.innerHTML = rows
      .slice(0, 250)
      .map((r) => `<button type="button" class="usx-drawer-item${r.on ? " on" : ""}" data-ch-i="${r.idx}">${r.logo ? `<img src="${esc(r.logo)}" alt="" loading="lazy">` : ""}<span>${esc(r.title)}</span>${r.on ? `<i>LIVE</i>` : ""}</button>`)
      .join("") || `<div style="padding:18px;text-align:center;opacity:.65">${esc(L("No channels found", "لا توجد قنوات"))}</div>`;
    list.onclick = (e) => {
      const b = e.target.closest("button[data-ch-i]");
      if (!b) return;
      const target = rows[+b.dataset.chI];
      closeDrawer();
      if (target && target.el) target.el.click();
    };
    list.querySelector(".on")?.scrollIntoView({ block: "center" });
  }

  /* ------------------------------------------------------------ Shortcuts Modal (?) */
  function openShortcuts() {
    if (keysDlg) {
      keysDlg.close();
      return;
    }
    const groups = [
      [L("Playback", "التشغيل"), [
        ["Space", L("Play / pause", "تشغيل وإيقاف")],
        ["← →", L("Seek ±10 seconds", "تقديم/ترجيع 10 ثوانٍ")],
        ["0 – 9", L("Jump to 0–90%", "القفز لنسبة من الفيديو")],
        ["[ ] · =", L("Playback speed", "سرعة التشغيل")],
        ["N · B", L("Next / previous episode", "الحلقة التالية / السابقة")],
        ["E", L("Episodes drawer", "قائمة الحلقات")],
      ]],
      [L("Live TV & Window", "البث والنافذة"), [
        ["↑ ↓ · Wheel", L("Volume / Live channel", "الصوت / تقليب القنوات")],
        ["C", L("Live channels drawer", "قائمة القنوات السريعة")],
        ["R", L("Record live channel", "تسجيل البث المباشر")],
        ["S", L("Save snapshot", "التقاط صورة")],
        ["P", L("Mini player", "الشاشة المصغّرة")],
        ["Tab · ?", L("Stream stats / Shortcuts", "معلومات البث / الاختصارات")],
        ["Ctrl+K", L("Global search palette", "البحث الشامل السريع")],
        ["F · F11", L("Full screen", "ملء الشاشة")],
      ]],
    ];
    keysDlg = document.createElement("dialog");
    keysDlg.className = "usx-keys-dlg";
    keysDlg.dir = isAr() ? "rtl" : "ltr";
    keysDlg.innerHTML =
      `<div class="usx-keys-head"><b>${esc(L("Keyboard Shortcuts", "اختصارات لوحة المفاتيح"))}</b><button type="button" class="usx-kx">${esc(L("Close", "إغلاق"))}</button></div>` +
      `<div class="usx-keys-body">` +
      groups.map(([title, items]) => `<div class="usx-keys-grp"><h5>${esc(title)}</h5><div class="usx-keys">${items.map(([k, l]) => `<kbd>${esc(k)}</kbd><span>${esc(l)}</span>`).join("")}</div></div>`).join("") +
      `</div>`;
    keysDlg.addEventListener("close", () => {
      keysDlg?.remove();
      keysDlg = null;
    });
    keysDlg.addEventListener("click", (e) => {
      if (e.target === keysDlg || e.target.closest(".usx-kx")) keysDlg.close();
    });
    document.body.appendChild(keysDlg);
    keysDlg.showModal();
  }
  window.usOpenShortcuts = openShortcuts;

  /* ------------------------------------------------------------ refresh (every second + on changes) */
  function refreshX() {
    if (!bar) return;
    const q = (s) => bar.querySelector(s);
    const live = isLive();
    const on = playing();
    if (on && started && !live) {
      const d = A.duration(), t = A.time();
      if (d > 0) lastSeen = { t, d };
    }
    const eps = !live && window.usDesktopNext && window.usDesktopNext.list ? window.usDesktopNext.list() : [];
    q(".usx-nextep").hidden = live || !on || !nextInfo();
    const epBtn = q(".usx-epbtn");
    if (epBtn) epBtn.hidden = live || !on || eps.length < 2;
    const subBtn = q(".usx-subbtn");
    if (subBtn) subBtn.hidden = !!live;
    const chBtn = q(".usx-chbtn");
    if (chBtn) chBtn.hidden = !live || !on || !document.querySelector("#browseItems .live-card");
    const rc = q(".usx-rec");
    rc.hidden = !live || !on || !XN.rec;
    rc.classList.toggle("on", !!rec);
    rc.title = rec ? L("Stop recording (R)", "إيقاف التسجيل (R)") : L("Record this channel (R)", "تسجيل القناة (R)");
    q(".usx-snap").hidden = !on || !XN.snap;
    q(".usx-mini").hidden = !XN.win;
    const mb = box.querySelector(".usx-minibar b");
    if (mb) mb.textContent = (current && current.title) || "Ultra Stalker";
    const sp = q(".usx-pill.sleep");
    sp.hidden = !sleepAt;
    if (sleepAt) sp.textContent = "☾ " + Math.max(1, Math.ceil((sleepAt - Date.now()) / 60000)) + " min";
    if (rec) recStatus();
    if (hudOn) renderHud();
    // something to read in the strip or open drawer: keep the controls showing
    if (q(".usx-strip").children.length || drawerKind) stage.classList.remove("idle");
  }
  async function recStatus() {
    if (recPoll || !XN.rec) return;
    recPoll = true;
    try {
      const s = await XN.rec.status();
      const pill = bar.querySelector(".usx-pill.rec");
      if (!s || !s.on) {
        pill.hidden = true;
        if (rec) recDone(s);
        return;
      }
      pill.hidden = false;
      pill.textContent = "● REC " + fmtClock(s.seconds || 0) + " · " + size(s.bytes);
    } catch (_) {
    } finally {
      recPoll = false;
    }
  }
  const size = (n) => (n > 1 << 30 ? (n / (1 << 30)).toFixed(2) + " GB" : Math.round((n || 0) / (1 << 20)) + " MB");

  /* ------------------------------------------------------------ messages */
  function strip() {
    return bar && bar.querySelector(".usx-strip");
  }
  function toast(html, ms = 6000, actions = []) {
    const card = document.createElement("div");
    card.className = "usx-card";
    card.innerHTML = `<div class="usx-grow">${html}</div>`;
    for (const [label, fn, gold] of actions) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      if (gold) b.className = "gold";
      b.onclick = (e) => {
        e.stopPropagation();
        card.remove();
        fn();
      };
      card.appendChild(b);
    }
    // inside the control bar while the player is open (VLC's picture never covers it)
    const s = box && !box.classList.contains("hidden") ? strip() : null;
    if (s) {
      s.querySelectorAll(".usx-card.toast").forEach((c) => c.remove());
      card.classList.add("toast");
      s.appendChild(card);
      stage.classList.remove("idle");
    } else {
      let holder = document.querySelector(".usx-toast");
      if (!holder) {
        holder = document.createElement("div");
        holder.className = "usx-toast";
        document.body.appendChild(holder);
      }
      holder.replaceChildren(card);
    }
    clearTimeout(toastT);
    if (ms) toastT = setTimeout(() => card.remove(), ms);
    return card;
  }
  function saved(kind, r) {
    if (!r || !r.ok) return toast(ar("Couldn't save the " + kind + ". " + ((r && r.error) || ""), "تعذّر الحفظ."), 7000);
    const name = String(r.file || "").split(/[\\/]/).pop();
    toast(`<b>${kind === "picture" ? L("Picture saved", "تم حفظ الصورة") : L("Recording saved", "تم حفظ التسجيل")}</b> · ${esc(name)}`, 9000, [[L("Show in folder", "فتح المجلد"), () => XN.showFile && XN.showFile(r.file)]]);
  }

  /* ------------------------------------------------------------ next episode */
  async function playNext() {
    cancelCountdown();
    const n = nextInfo();
    if (!n || !window.usDesktopNext) return;
    try {
      await window.usDesktopNext.play();
    } catch (_) {}
  }
  function cancelCountdown() {
    if (!countdown) return;
    clearInterval(countdown.timer);
    countdown.card.remove();
    countdown = null;
  }
  function ended() {
    if (!current || isLive() || endedFor === alive) return;
    // only a real end (not a dropped line in the middle of the film)
    const { t, d } = lastSeen;
    if (!(d > 0) || t < d - Math.max(45, d * 0.03)) return;
    endedFor = alive;
    if (sleepAt && Date.now() >= sleepAt - 1000) return;
    const n = nextInfo();
    if (!n) return;
    const s = strip();
    if (!s) return;
    cancelCountdown();
    const card = document.createElement("div");
    card.className = "usx-card";
    let left = 10;
    card.innerHTML = `<span class="usx-ring" style="--p:100%"><i>${left}</i></span><div class="usx-grow"><b>${L("Next episode", "الحلقة التالية")}</b> · ${esc(n.label || "")}</div>`;
    const go = document.createElement("button");
    go.type = "button";
    go.className = "gold";
    go.textContent = L("Play now", "تشغيل الآن");
    go.onclick = (e) => (e.stopPropagation(), playNext());
    const no = document.createElement("button");
    no.type = "button";
    no.textContent = L("Cancel", "إلغاء");
    no.onclick = (e) => (e.stopPropagation(), cancelCountdown());
    card.append(go, no);
    s.appendChild(card);
    stage.classList.remove("idle");
    const my = alive;
    countdown = {
      card,
      timer: setInterval(() => {
        if (my !== alive) return cancelCountdown();
        left--;
        card.querySelector(".usx-ring").style.setProperty("--p", (left / 10) * 100 + "%");
        card.querySelector(".usx-ring i").textContent = String(Math.max(0, left));
        if (left <= 0) playNext();
      }, 1000),
    };
  }

  /* ------------------------------------------------------------ speed */
  function rate() {
    return (current && current._rate) || 1;
  }
  function setRate(r) {
    if (!current || isLive()) return;
    const list = speeds();
    r = list.reduce((a, b) => (Math.abs(b - r) < Math.abs(a - r) ? b : a), 1);
    current._rate = r;
    applyRate();
    toast(`${L("Speed", "السرعة")} <b>${r}×</b>`, 1800);
  }
  function applyRate() {
    const r = rate();
    try {
      if (isVlc() && activeNative()) activeNative().cmd("rate", r.toFixed(2));
      else if (isEngine() && eng && eng.setPlaybackRate) eng.setPlaybackRate(r);
      else if (video) video.playbackRate = r;
    } catch (_) {}
  }
  function startedX() {
    if (isLive() || rate() === 1) return;
    // another engine may not have the same speeds: the nearest one it has
    current._rate = speeds().reduce((a, b) => (Math.abs(b - rate()) < Math.abs(a - rate()) ? b : a), 1);
    setTimeout(applyRate, isVlc() ? 600 : 0);
  }

  /* ------------------------------------------------------------ sleep timer */
  function setSleep(min) {
    clearTimeout(sleepTimer);
    sleepAt = min ? Date.now() + min * 60000 : 0;
    if (min) {
      sleepTimer = setTimeout(() => {
        sleepAt = 0;
        if (current) {
          setMini(false);
          if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
          halt();
        }
        toast(ar("Sleep timer: playback stopped.", "مؤقت النوم أوقف التشغيل."), 0);
      }, min * 60000);
      toast(isAr() ? `سيتوقف التشغيل بعد <b>${min} دقيقة</b>` : `Sleep timer · <b>${min} min</b>`, 2500);
    }
    refresh();
  }

  /* ------------------------------------------------------------ snapshot */
  async function snapshot() {
    if (!XN.snap || !playing()) return;
    const title = (current && current.title) || "Ultra Stalker";
    let r;
    try {
      if (isVlc()) r = await XN.snap({ vlc: true, title });
      else if (!isEngine() && video && video.videoWidth) {
        const c = document.createElement("canvas");
        c.width = video.videoWidth;
        c.height = video.videoHeight;
        c.getContext("2d").drawImage(video, 0, 0);
        r = await XN.snap({ dataUrl: c.toDataURL("image/png"), title });
      } else {
        // the Ultra engine draws on its own canvas: take the picture from the window
        stage.classList.add("idle");
        await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
        const b = stage.getBoundingClientRect();
        r = await XN.snap({ rect: { x: Math.round(b.left), y: Math.round(b.top), width: Math.round(b.width), height: Math.round(b.height) }, title });
        stage.classList.remove("idle");
      }
    } catch (e) {
      r = { ok: false, error: String((e && e.message) || e) };
    }
    saved("picture", r);
  }

  /* ------------------------------------------------------------ recording */
  async function toggleRec() {
    if (!XN.rec) return;
    if (rec) return stopRec();
    if (!isLive() || !playing()) return;
    const r = await XN.rec.start({ title: (current && current.title) || "Channel" });
    if (!r || !r.ok) return toast(ar("Recording didn't start. " + ((r && r.error) || ""), "تعذّر بدء التسجيل."), 7000);
    rec = { file: r.file, folder: r.folder, alive };
    toast(`<b>${L("Recording", "جاري التسجيل")}</b> · ${esc((current && current.title) || "")}`, 4000);
    refresh();
  }
  async function stopRec() {
    if (!rec || !XN.rec) return;
    const r = await XN.rec.stop();
    recDone(r);
  }
  function recDone(r) {
    if (!rec) return;
    const was = rec;
    rec = null;
    const pill = bar && bar.querySelector(".usx-pill.rec");
    if (pill) pill.hidden = true;
    if (r && r.bytes > 0) saved("recording", { ok: true, file: r.file || was.file, folder: r.folder || was.folder });
    else toast(ar("Nothing was recorded.", "لم يتم تسجيل أي بيانات."), 5000);
    refresh();
  }

  /* ------------------------------------------------------------ mini player */
  function miniClass(on) {
    mini = on;
    document.documentElement.classList.toggle("us-mini", on);
    document.body.classList.toggle("us-mini", on);
    if (!box) return;
    if (on) {
      closeDrawer();
      if (box.parentNode !== document.body) document.body.appendChild(box);
    } else if (box.classList.contains("docked") && opts.host && box.parentNode !== opts.host) opts.host.appendChild(box);
    const b = bar && bar.querySelector(".usx-mini");
    if (b) {
      b.innerHTML = on ? IC.big : IC.mini;
      b.title = on ? L("Back to the big window (P)", "رجوع للنافذة الكبيرة (P)") : L("Mini player (P)", "شاشة مصغّرة (P)");
    }
  }
  async function setMini(on) {
    if (!XN.win || on === mini) return;
    if (on && (!box || box.classList.contains("hidden"))) return;
    if (on) {
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      box.classList.remove("expanded");
      if (menu) menu.classList.remove("on");
    }
    miniClass(on);
    XN.win.cmd(on ? "mini" : "unmini");
  }

  /* ------------------------------------------------------------ keys */
  function key(e) {
    if (e.ctrlKey || e.altKey || e.metaKey) return false;
    const k = e.key, live = isLive();
    if (k === "Escape" && drawerKind) return closeDrawer(), true;
    if (k === "Tab") return toggleHud(), true;
    if (k === "?") return openShortcuts(), true;
    if ((k === "e" || k === "E") && !live) {
      const eps = (window.usDesktopNext && window.usDesktopNext.list && window.usDesktopNext.list()) || [];
      if (eps.length > 1) return toggleDrawer("episodes"), true;
    }
    if ((k === "v" || k === "V") && !live) return toggleDrawer("subtitles"), true;
    if ((k === "g" || k === "G") && !live) return nudgeSubSync(-0.25);
    if ((k === "h" || k === "H") && !live) return nudgeSubSync(0.25);
    if ((k === "c" || k === "C") && live) {
      if (document.querySelector("#browseItems .live-card")) return toggleDrawer("channels"), true;
    }
    if (k === "n" || k === "N") return !live && nextInfo() ? (playNext(), true) : false;
    if (k === "b" || k === "B") return !live && prevInfo() ? (playPrev(), true) : false;
    if (k === "s" || k === "S") return snapshot(), true;
    if (k === "r" || k === "R") return live ? (toggleRec(), true) : false;
    if (k === "p" || k === "P") return setMini(!mini), true;
    if (k === "Escape" && mini) return setMini(false), true;
    if (live) return false;
    if (k === "]" || k === ">") return setRate(speeds().find((s) => s > rate() + 0.01) || 2), true;
    if (k === "[" || k === "<") return setRate([...speeds()].reverse().find((s) => s < rate() - 0.01) || 0.5), true;
    if (k === "=") return setRate(1), true;
    if (/^[0-9]$/.test(k) && A.duration() > 0) return A.seek((A.duration() * +k) / 10), true;
    if (k === "Home" && A.duration() > 0) return A.seek(0), true;
    return false;
  }

  /* ------------------------------------------------------------ Settings menu (Clean & De-cluttered) */
  const prevInfo = () => {
    if (isLive() || !window.usDesktopNext || !window.usDesktopNext.prevInfo) return null;
    try {
      return window.usDesktopNext.prevInfo();
    } catch (_) {
      return null;
    }
  };
  async function playPrev() {
    cancelCountdown();
    if (!prevInfo()) return;
    try {
      await window.usDesktopNext.playPrev();
    } catch (_) {}
  }
  function menuTop() {
    let h = "";
    const nx = nextInfo(), pv = prevInfo();
    if (current && !isLive() && (nx || pv)) {
      h += '<div class="usx-epnav">' +
        `<button type="button" data-xe="prev" ${pv ? "" : "disabled"}><small>‹ ${L("Previous", "السابقة")}</small><b>${esc(pv ? pv.label : "—")}</b></button>` +
        `<button type="button" data-xe="next" ${nx ? "" : "disabled"}><small>${L("Next", "التالية")} ›</small><b>${esc(nx ? nx.label : "—")}</b></button></div>`;
    }
    if (current && !isLive() && A.duration() > 0) h += `<button type="button" data-xz="1">↺ ${L("Start from the beginning", "البدء من الأول")}</button>`;
    return h;
  }
  function menuHtml() {
    let h = "";
    if (current && !isLive()) {
      h += "<h4>" + L("Speed", "السرعة") + '</h4><div class="usp-seg">' + speeds().map((s) => `<button type="button" data-xr="${s}" class="${Math.abs(rate() - s) < 0.01 ? "on" : ""}">${s === 1 ? "1×" : s}</button>`).join("") + "</div>";
    }
    const left = sleepAt ? Math.max(1, Math.ceil((sleepAt - Date.now()) / 60000)) : 0;
    h += "<h4>" + L("Sleep timer", "مؤقت النوم") + '</h4><div class="usp-seg">' + SLEEP.map((m) => `<button type="button" data-xs="${m}" class="${(!m && !sleepAt) ? "on" : ""}">${m ? m + L("m", " د") : L("Off", "إيقاف")}</button>`).join("") + "</div>";
    if (left) h += `<div class="usx-sleepnow">${isAr() ? `سيتوقف بعد ${left} دقيقة` : `Stops in ${left} min`}</div>`;
    return h;
  }
  function menuEnd() {
    const subRow = current && !isLive()
      ? `<div class="usx-sub-menu-wrap"><button type="button" class="usx-online-sub-menu-btn" data-xsub="1"><span>${esc(L("Online Subtitles (SubDL / SubSource)", "ترجمة أونلاين (SubDL / SubSource)"))}</span><span>V</span></button></div>`
      : "";
    return subRow + `<div class="usx-menu-row">` +
      `<button type="button" data-xhud="1" class="${hudOn ? "on" : ""}">${L("Stream Stats", "معلومات البث")} (Tab)</button>` +
      `<button type="button" data-xkeys="1">${L("Shortcuts", "الاختصارات")} (?)</button>` +
      `</div>`;
  }
  function menuClick(b) {
    if (b.dataset.xe !== undefined) {
      if (b.dataset.xe === "next") playNext();
      else playPrev();
      return true;
    }
    if (b.dataset.xi !== undefined) {
      cancelCountdown();
      if (window.usDesktopNext && window.usDesktopNext.playAt) window.usDesktopNext.playAt(+b.dataset.xi);
      return true;
    }
    if (b.dataset.xz !== undefined) {
      A.seek(0);
      openMenu();
      return true;
    }
    if (b.dataset.xr !== undefined) {
      setRate(+b.dataset.xr);
      openMenu();
      return true;
    }
    if (b.dataset.xs !== undefined) {
      setSleep(+b.dataset.xs);
      openMenu();
      return true;
    }
    if (b.dataset.xhud !== undefined) {
      toggleHud();
      openMenu();
      return true;
    }
    if (b.dataset.xkeys !== undefined) {
      if (menu) menu.classList.remove("on");
      openShortcuts();
      return true;
    }
    if (b.dataset.xsub !== undefined) {
      if (menu) menu.classList.remove("on");
      toggleDrawer("subtitles");
      return true;
    }
    return false;
  }

  /* ------------------------------------------------------------ the player stops (new stream, close) */
  function stopX() {
    cancelCountdown();
    closeDrawer();
    activeSubName = "";
    subSync = { offsetSec: 0, fpsRatio: 1, fpsMode: "auto" };
    if (isVlc() && NV && NV.clearSubtitle) NV.clearSubtitle().catch(() => {});
    lastSeen = { t: 0, d: 0 };
    if (rec) stopRec();
  }
  function closed() {
    closeDrawer();
    if (mini) setMini(false);
  }

  return {
    build,
    refresh: refreshX,
    ended,
    started: startedX,
    key,
    menuTop,
    menuHtml,
    menuEnd,
    menuClick,
    stop: stopX,
    closed,
    wake: () => wakeFn && wakeFn(),
    get mini() {
      return mini;
    },
    toast,
  };
})();

    } catch (e) { console.warn('[US-PC-Suite] player-extras.js:', e); }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", runAllPcModules, { once: true });
  } else {
    runAllPcModules();
  }
})();


/* === LUXURY CONTINUE WATCHING & RESUME ENGINE (v50 — 100% PC-Parity Web + Android) === */
(function () {
  "use strict";
  if (window.__usContinueWatchingV50) return;
  window.__usContinueWatchingV50 = true;

  const WATCH_KEY = "us-desk-watching";

  function getActiveMovie() { try { return typeof activeMovie !== "undefined" ? activeMovie : null; } catch (_) { return null; } }
  function getActiveSeries() { try { return typeof activeSeries !== "undefined" ? activeSeries : null; } catch (_) { return null; } }
  function getActiveSeason() { try { return typeof activeSeason !== "undefined" ? activeSeason : null; } catch (_) { return null; } }
  function getAccount() {
    try { return (document.getElementById("browseAccount") && document.getElementById("browseAccount").value) || ""; } catch (_) { return ""; }
  }

  function readWatchMap() {
    try { return JSON.parse(localStorage.getItem(WATCH_KEY) || "{}") || {}; } catch (_) { return {}; }
  }
  function writeWatchMap(map) {
    try { localStorage.setItem(WATCH_KEY, JSON.stringify(map)); } catch (_) {}
  }
  function normTitle(s) {
    return String(s || "")
      .replace(/\b(?:19|20)\d{2}\b/g, " ")
      .replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim()
      .toLowerCase();
  }
  function pcKey(title, acc) {
    const t = normTitle(title);
    if (!t) return "";
    const a = acc != null ? String(acc) : getAccount();
    return a ? `${a}|${t}` : t;
  }
  function fmtClock(sec) {
    const t = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const s = t % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }
  function parseEpNums(row) {
    if (!row) return { season: 0, episode: 0, code: "" };
    let s = Number(row.season || row.season_num || 0) || 0;
    let e = Number(row.episode || row.episode_num || row.number || 0) || 0;
    if ((!s || !e) && row.ep) {
      const m = String(row.ep).match(/S(\d+).*?E(\d+)/i) || String(row.ep).match(/E(\d+)/i);
      if (m && m[2]) { s = s || Number(m[1]); e = e || Number(m[2]); }
      else if (m && m[1]) { e = e || Number(m[1]); }
    }
    const actSeason = getActiveSeason();
    if (!s && actSeason) {
      s = Number(actSeason.season_number || actSeason.number || actSeason.season || 0) || 0;
    }
    const code = (s ? "S" + String(s).padStart(2, "0") : "") + (e ? "E" + String(e).padStart(2, "0") : "");
    return { season: s, episode: e, code };
  }
  function isArabic() {
    return !!(window.USLang && window.USLang.ar) || document.documentElement.dir === "rtl";
  }

  function getWatchProgress(row) {
    if (!row) return null;
    const map = readWatchMap();
    const acc = row.account || getAccount();
    const ep = parseEpNums(row);
    const seriesObj = row.watchSeries || ((row.media_type === "episode" || row.season || row.episode) ? getActiveSeries() : null);
    const isEp = !!(ep.code || row.media_type === "episode");

    const candidates = [];
    if (isEp) {
      const sTitle = row.seriesTitle || (seriesObj && (seriesObj.title || seriesObj.raw_title || seriesObj.name)) || "";
      const kPc = pcKey(sTitle, acc);
      const kPlain = normTitle(sTitle);
      if (kPc && ep.code) candidates.push(`ep::${kPc}::${ep.code}`);
      if (kPlain && ep.code) candidates.push(`ep::${kPlain}::${ep.code}`);
      if (row.id) candidates.push(`id::${row.id}`);
    } else if (row.media_type === "series") {
      const t = row.title || row.raw_title || row.name || "";
      const kPc = pcKey(t, acc);
      const kPlain = normTitle(t);
      if (kPc) candidates.push(kPc);
      if (kPlain) candidates.push(kPlain);
      if (row.id) candidates.push(`id::${row.id}`);
    } else {
      const t = row.title || row.raw_title || row.name || "";
      const kPc = pcKey(t, acc);
      const kPlain = normTitle(t);
      if (row.id) candidates.push(`id::${row.id}`);
      if (kPc) candidates.push(kPc);
      if (kPlain) candidates.push(kPlain);
    }

    for (const k of candidates) {
      const rec = map[k];
      if (rec && Number(rec.seconds) >= 5 && Number(rec.p) > 0 && Number(rec.p) < 0.96) {
        return rec;
      }
    }
    return null;
  }

  function recordWatchProgress(meta, timeSec, durSec) {
    const sec = Math.floor(Number(timeSec) || 0);
    const dur = Math.floor(Number(durSec) || 0);
    if (!meta || dur < 20 || sec < 5) return;

    const p = +(Math.min(1, Math.max(0, sec / dur))).toFixed(3);
    const map = readWatchMap();
    const ep = parseEpNums(meta);
    const isEp = !!(ep.code || meta.media_type === "episode" || meta.media === "series" || meta.seriesTitle);
    const mainTitle = (isEp ? (meta.seriesTitle || meta.title) : meta.title) || "";
    const acc = meta.account || getAccount();
    const kPc = pcKey(mainTitle, acc);
    const kPlain = normTitle(mainTitle);
    const itemId = String((isEp ? (meta.seriesId || meta.item || meta.id) : (meta.item || meta.id)) || "");

    const epRow = isEp ? {
      id: String(meta.id || meta.epId || ""),
      title: meta.epTitle || meta.title || ep.code,
      media_type: "episode",
      season: ep.season,
      episode: ep.episode,
      seriesId: String(meta.seriesId || ""),
      seriesTitle: mainTitle,
    } : null;

    const baseEntry = {
      p,
      seconds: sec,
      duration: dur,
      ep: ep.code,
      season: ep.season,
      episode: ep.episode,
      epRow,
      at: Date.now(),
      title: mainTitle,
      poster: (window.USEngine && window.USEngine.extras && window.USEngine.extras(itemId)?.poster) || meta.poster || "",
      backdrop: (window.USEngine && window.USEngine.extras && window.USEngine.extras(itemId)?.backdrop) || meta.backdrop || "",
      item: itemId,
      media: isEp ? "series" : "vod",
      account: acc,
    };

    if (p >= 0.96) {
      if (isEp && ep.code) {
        if (kPc) delete map[`ep::${kPc}::${ep.code}`];
        if (kPlain) delete map[`ep::${kPlain}::${ep.code}`];
      }
      if (!isEp) {
        if (kPc) delete map[kPc];
        if (kPlain) delete map[kPlain];
        if (meta.id) delete map[`id::${meta.id}`];
      }
    } else {
      // Save under PC-native key (account|title) so Home Continue Watching & poster bars work identically to PC!
      if (kPc) map[kPc] = Object.assign({}, map[kPc] || {}, baseEntry);
      if (meta.id) map[`id::${meta.id}`] = Object.assign({}, baseEntry, { item: String(meta.id) });
      if (isEp && ep.code && kPc) {
        map[`ep::${kPc}::${ep.code}`] = Object.assign({}, baseEntry, { item: String(meta.id || itemId) });
      }
    }

    const keys = Object.keys(map);
    if (keys.length > 600) {
      keys.sort((a, b) => (map[a]?.at || 0) - (map[b]?.at || 0)).slice(0, keys.length - 500).forEach((k) => delete map[k]);
    }
    writeWatchMap(map);
    document.dispatchEvent(new CustomEvent("us-history-changed"));
    scheduleRefreshUi();
  }

  window.usGetWatchProgress = getWatchProgress;
  window.usRecordWatchProgress = recordWatchProgress;

  function readLivePlaybackState() {
    try {
      if (typeof window.usxState === "function") {
        const s = window.usxState();
        if (s && !s.live && s.d > 20 && s.t > 0) return s;
      }
    } catch (_) {}
    try {
      const v = window.USPlayer && typeof window.USPlayer.video === "function" ? window.USPlayer.video() : null;
      if (v && Number.isFinite(v.duration) && v.duration > 20 && v.currentTime > 0) {
        return { t: v.currentTime, d: v.duration, live: false };
      }
    } catch (_) {}
    return null;
  }

  let activeWebMeta = null;
  function flushWebProgressNow() {
    if (window.US_ANDROID_APP || !activeWebMeta) return;
    const s = readLivePlaybackState();
    if (!s || s.live || !(s.d > 20) || !(s.t >= 5)) return;
    recordWatchProgress(activeWebMeta, s.t, s.d);
  }

  function wrapWebOpenPlayer() {
    if (window.US_ANDROID_APP || window.__usWebResumeWrappedV50) return;
    if (typeof window.openPlayerSheet !== "function") return;
    window.__usWebResumeWrappedV50 = true;
    const orig = window.openPlayerSheet;
    window.openPlayerSheet = function (row) {
      // Save any previously playing item before switching!
      flushWebProgressNow();
      activeWebMeta = null;
      if (row && row.media_type !== "itv" && !row.live) {
        const seriesObj = row.watchSeries || ((row.season || row.episode || row.media_type === "episode") ? getActiveSeries() : null);
        const ep = parseEpNums(row);
        activeWebMeta = {
          id: String(row.id || ""),
          title: row.title || row.raw_title || "",
          epTitle: row.title || row.raw_title || "",
          media_type: seriesObj || ep.code ? "episode" : "vod",
          season: ep.season,
          episode: ep.episode,
          ep: ep.code,
          seriesId: seriesObj ? String(seriesObj.id || "") : (row.seriesId || ""),
          seriesTitle: seriesObj ? String(seriesObj.title || seriesObj.raw_title || seriesObj.name || "") : (row.seriesTitle || ""),
          poster: (seriesObj && (seriesObj.poster || seriesObj.cover)) || row.poster || row.cover || row.screenshot_uri || "",
          account: getAccount(),
        };
        if (!row.forceRestart && !(Number(row.resumeAt) > 0)) {
          const rec = getWatchProgress(row);
          if (rec && rec.seconds >= 5) {
            row = Object.assign({}, row, { resumeAt: rec.seconds, resumeProgress: rec.p });
          }
        }
      }
      return orig.call(this, row);
    };
  }

  function injectStyles() {
    if (document.getElementById("usLuxuryResumeStyles")) return;
    const st = document.createElement("style");
    st.id = "usLuxuryResumeStyles";
    st.textContent = `
      html body .us-resume-row {
        display: grid !important;
        grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr) !important;
        grid-column: 1 / -1 !important;
        gap: 9px !important;
        width: 100% !important;
        flex: 1 0 100% !important;
        align-items: stretch !important;
        box-sizing: border-box !important;
        margin: 0 !important;
        padding: 0 !important;
      }
      html body .us-resume-row > button:not(#_):not(#__) {
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        min-height: 44px !important;
        height: 44px !important;
        padding: 0 10px !important;
        margin: 0 !important;
        border-radius: 14px !important;
        box-sizing: border-box !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        gap: 6px !important;
        font-family: inherit !important;
        font-size: 12.5px !important;
        font-weight: 800 !important;
        line-height: 1 !important;
        white-space: nowrap !important;
        overflow: hidden !important;
        cursor: pointer !important;
        transition: transform .16s ease, filter .16s ease, background .16s ease !important;
      }
      html body .us-resume-row > button:active { transform: scale(0.97) !important; }
      html body .us-resume-row .us-resume-lbl {
        flex: 0 1 auto !important;
        min-width: 0 !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
        white-space: nowrap !important;
      }

      /* Unified Luxury Frosted-Gold Glass Capsule for Movies (100% identical to Series Resume) */
      html body .us-resume-row .movie-play-btn.us-is-resume:not(#_):not(#__) {
        background: rgba(232, 201, 134, 0.18) !important;
        background-color: rgba(232, 201, 134, 0.18) !important;
        background-image: none !important;
        border: 1px solid rgba(238, 210, 148, 0.48) !important;
        color: #f7e4b4 !important;
        -webkit-text-fill-color: #f7e4b4 !important;
        backdrop-filter: blur(18px) saturate(145%) !important;
        -webkit-backdrop-filter: blur(18px) saturate(145%) !important;
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.22), inset 0 1px rgba(255, 248, 224, 0.18) !important;
      }
      html body .us-resume-row .movie-play-btn.us-is-resume .movie-play-icon:not(#_):not(#__) {
        width: 20px !important;
        height: 20px !important;
        min-width: 20px !important;
        flex: 0 0 20px !important;
        border-radius: 50% !important;
        background: linear-gradient(135deg, #f3dc9f, #c89d49) !important;
        color: #161108 !important;
        -webkit-text-fill-color: #161108 !important;
        font-size: 9px !important;
        line-height: 1 !important;
        display: grid !important;
        place-items: center !important;
        box-shadow: none !important;
        margin: 0 !important;
        padding: 0 0 0 1px !important;
      }
      html body .us-resume-row .movie-play-btn.us-is-resume .us-resume-time-tag:not(#_):not(#__) {
        display: inline-flex !important;
        align-items: center !important;
        flex: 0 0 auto !important;
        margin: 0 !important;
        padding: 2px 6px !important;
        border-radius: 999px !important;
        background: rgba(232, 201, 134, 0.22) !important;
        border: 1px solid rgba(238, 210, 148, 0.42) !important;
        color: #fff2cc !important;
        -webkit-text-fill-color: #fff2cc !important;
        font-size: 10.5px !important;
        font-weight: 800 !important;
        font-variant-numeric: tabular-nums !important;
      }

      /* Series Resume button: matching frosted-gold glass capsule */
      html body .us-resume-row .us-series-resume-btn:not(#_):not(#__) {
        background: rgba(232, 201, 134, 0.18) !important;
        border: 1px solid rgba(238, 210, 148, 0.48) !important;
        color: #f7e4b4 !important;
        -webkit-text-fill-color: #f7e4b4 !important;
        backdrop-filter: blur(18px) saturate(145%) !important;
        -webkit-backdrop-filter: blur(18px) saturate(145%) !important;
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.22), inset 0 1px rgba(255, 248, 224, 0.18) !important;
      }
      html body .us-resume-row .us-series-resume-btn .movie-play-icon:not(#_):not(#__) {
        width: 20px !important;
        height: 20px !important;
        min-width: 20px !important;
        flex: 0 0 20px !important;
        border-radius: 50% !important;
        background: linear-gradient(135deg, #f3dc9f, #c89d49) !important;
        color: #161108 !important;
        -webkit-text-fill-color: #161108 !important;
        font-size: 9px !important;
        line-height: 1 !important;
        display: grid !important;
        place-items: center !important;
        box-shadow: none !important;
        margin: 0 !important;
        padding: 0 0 0 1px !important;
      }
      html body .us-resume-row .us-series-resume-btn .us-resume-time-tag:not(#_):not(#__) {
        display: inline-flex !important;
        align-items: center !important;
        flex: 0 0 auto !important;
        margin: 0 !important;
        padding: 2px 6px !important;
        border-radius: 999px !important;
        background: rgba(232, 201, 134, 0.22) !important;
        border: 1px solid rgba(238, 210, 148, 0.42) !important;
        color: #fff2cc !important;
        -webkit-text-fill-color: #fff2cc !important;
        font-size: 10.5px !important;
        font-weight: 800 !important;
        font-variant-numeric: tabular-nums !important;
      }

      /* Start Over / Restart button: EXACT same frosted glass as Favorite / Trailer / Info */
      html body .us-resume-row .us-restart-btn:not(#_):not(#__) {
        background: rgba(255, 255, 255, 0.10) !important;
        border: 1px solid rgba(232, 207, 148, 0.30) !important;
        color: #f6efe2 !important;
        -webkit-text-fill-color: #f6efe2 !important;
        backdrop-filter: blur(18px) saturate(145%) !important;
        -webkit-backdrop-filter: blur(18px) saturate(145%) !important;
        box-shadow: 0 6px 16px rgba(0, 0, 0, 0.18), inset 0 1px rgba(255, 255, 255, 0.12) !important;
      }
      html body .us-resume-row .us-restart-btn:hover {
        background: rgba(255, 255, 255, 0.16) !important;
        border-color: rgba(238, 210, 148, 0.50) !important;
      }

      /* Progress strip right below the Resume row */
      html body .us-hero-resume-strip {
        grid-column: 1 / -1 !important;
        width: 100% !important;
        flex: 1 0 100% !important;
        margin: 2px 0 4px !important;
        padding: 0 2px !important;
        box-sizing: border-box !important;
        display: flex !important;
        flex-direction: column !important;
        gap: 5px !important;
      }
      .us-hero-resume-track {
        height: 3.5px; border-radius: 999px;
        background: rgba(255, 255, 255, 0.16); overflow: hidden;
      }
      .us-hero-resume-fill {
        height: 100%; border-radius: 999px;
        background: linear-gradient(90deg, #c8a258, #f7e4b6);
        box-shadow: 0 0 8px rgba(230, 200, 140, 0.5);
        transition: width .3s ease;
      }
      .us-hero-resume-meta {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        font-size: 11px; color: rgba(243, 220, 159, 0.88); font-weight: 700;
        font-variant-numeric: tabular-nums;
      }
      button.inline-episode { position: relative; overflow: hidden; }
      .us-ep-prog-wrap {
        position: absolute; left: 8px; right: 8px; bottom: 5px;
        height: 3.5px; border-radius: 999px;
        background: rgba(255, 255, 255, 0.18); overflow: hidden; pointer-events: none;
      }
      .us-ep-prog-fill {
        height: 100%; background: linear-gradient(90deg, #c8a258, #f7e4b6);
      }
      .us-ep-time-chip {
        position: absolute; top: 6px; inset-inline-end: 8px;
        padding: 2px 7px; border-radius: 999px;
        background: rgba(10, 26, 20, 0.9);
        border: 1px solid rgba(230, 200, 140, 0.48);
        color: #f3dc9f; font-size: 10px; font-weight: 700;
        font-variant-numeric: tabular-nums; pointer-events: none;
      }
    `;
    (document.head || document.documentElement).appendChild(st);
  }

  function buildStripHtml(rec) {
    const ar = isArabic();
    const clock = fmtClock(rec.seconds);
    const pct = Math.min(99, Math.max(1, Math.round((rec.p || 0) * 100)));
    const rem = rec.duration && rec.duration > rec.seconds ? fmtClock(rec.duration - rec.seconds) : "";
    const leftTxt = ar ? `توقفت عند ${clock}` : `Stopped at ${clock}`;
    const rightTxt = rem ? (ar ? `متبقي ${rem}` : `${rem} left`) : `${pct}%`;
    return `
      <div class="us-hero-resume-track"><div class="us-hero-resume-fill" style="width:${pct}%"></div></div>
      <div class="us-hero-resume-meta"><span>${leftTxt}</span><span>${rightTxt}</span></div>
    `;
  }

  function refreshMovieResumeUi() {
    const actions = document.getElementById("movieHeroActions");
    if (!actions) return;
    const playBtn = actions.querySelector(".movie-play-btn, .us-movie-resume-active");
    if (!playBtn) return;

    const titleEl = document.getElementById("movieTitle");
    const movieObj = getActiveMovie() || {
      title: titleEl ? titleEl.textContent.trim() : "",
      media_type: "vod",
    };
    const rec = getWatchProgress(movieObj);

    const oldRow = actions.querySelector(".us-resume-row[data-kind='movie']");
    const oldStrip = actions.querySelector(".us-hero-resume-strip[data-kind='movie']");
    // Clean up any legacy sibling strip outside actions
    const strayStrip = actions.parentElement && actions.parentElement.querySelector(":scope > .us-hero-resume-strip[data-kind='movie']");
    if (strayStrip) strayStrip.remove();

    if (!rec) {
      if (oldRow && playBtn.parentElement === oldRow) {
        actions.prepend(playBtn);
        oldRow.remove();
      }
      playBtn.className = "movie-play-btn";
      if (playBtn.dataset.usResumeApplied) {
        delete playBtn.dataset.usResumeApplied;
        playBtn.innerHTML = `<span class="movie-play-icon">▶</span><span>${isArabic() ? "تشغيل" : "Play"}</span>`;
      }
      if (oldStrip) oldStrip.remove();
      return;
    }

    const ar = isArabic();
    const clock = fmtClock(rec.seconds);
    const sig = `${clock}:${ar ? "ar" : "en"}`;

    let row = oldRow;
    if (!row) {
      row = document.createElement("div");
      row.className = "us-resume-row";
      row.dataset.kind = "movie";
      actions.prepend(row);
    }
    if (playBtn.parentElement !== row) {
      row.prepend(playBtn);
    }
    playBtn.className = "us-series-resume-btn us-movie-resume-active";
    if (playBtn.dataset.usResumeApplied !== sig) {
      playBtn.dataset.usResumeApplied = sig;
      playBtn.innerHTML = `<span class="movie-play-icon">▶</span><span class="us-resume-lbl">${ar ? "استكمال" : "Resume"}</span><span class="us-resume-time-tag">${clock}</span>`;
    }

    let rb = row.querySelector(".us-restart-btn");
    if (!rb) {
      rb = document.createElement("button");
      rb.type = "button";
      rb.className = "us-restart-btn";
      row.appendChild(rb);
    }
    rb.textContent = ar ? "↺ من البداية" : "↺ Start Over";
    rb.onclick = (e) => {
      e.stopPropagation();
      const target = getActiveMovie() || movieObj;
      if (target && typeof window.openPlayerSheet === "function") {
        window.openPlayerSheet(Object.assign({}, target, { resumeAt: 0, resumeProgress: 0, forceRestart: true }));
      }
    };

    let strip = oldStrip;
    if (!strip) {
      strip = document.createElement("div");
      strip.className = "us-hero-resume-strip";
      strip.dataset.kind = "movie";
      row.insertAdjacentElement("afterend", strip);
    }
    strip.innerHTML = buildStripHtml(rec);
  }

  function refreshSeriesResumeUi() {
    const actions = document.getElementById("seriesHeroActions");
    if (!actions) return;
    const titleEl = document.getElementById("seriesTitle");
    const seriesObj = getActiveSeries() || {
      title: titleEl ? titleEl.textContent.trim() : "",
      media_type: "series",
    };
    const rec = getWatchProgress(Object.assign({}, seriesObj, { media_type: "series" }));

    const oldRow = actions.querySelector(".us-resume-row[data-kind='series']");
    const oldStrip = actions.querySelector(".us-hero-resume-strip[data-kind='series']");
    const strayStrip = actions.parentElement && actions.parentElement.querySelector(":scope > .us-hero-resume-strip[data-kind='series']");
    if (strayStrip) strayStrip.remove();

    if (!rec || !rec.seconds) {
      if (oldRow) oldRow.remove();
      if (oldStrip) oldStrip.remove();
      return;
    }

    const ar = isArabic();
    const ep = parseEpNums(rec);
    const clock = fmtClock(rec.seconds);
    const epLabel = ar
      ? (ep.season && ep.episode ? `م${ep.season} · ح${ep.episode}` : (ep.episode ? `ح${ep.episode}` : (rec.ep || "")))
      : (ep.code || (ep.episode ? `Ep ${ep.episode}` : ""));
    const labelText = ar ? `استكمال ${epLabel}`.trim() : `Resume ${epLabel}`.trim();

    let row = oldRow;
    if (!row) {
      row = document.createElement("div");
      row.className = "us-resume-row";
      row.dataset.kind = "series";
      // Place neatly right below View episodes button if present, otherwise at top
      const viewBtn = actions.querySelector(".movie-play-btn, .series-view-btn");
      if (viewBtn) viewBtn.insertAdjacentElement("afterend", row);
      else actions.prepend(row);
    }

    let btn = row.querySelector(".us-series-resume-btn");
    if (!btn) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.className = "us-series-resume-btn";
      row.prepend(btn);
    }
    const sig = `${labelText}:${clock}`;
    if (btn.dataset.usResumeSig !== sig) {
      btn.dataset.usResumeSig = sig;
      btn.innerHTML = `<span class="movie-play-icon">▶</span><span class="us-resume-lbl">${labelText}</span><span class="us-resume-time-tag">${clock}</span>`;
    }
    btn.onclick = (e) => {
      e.stopPropagation();
      const targetRow = rec.epRow && rec.epRow.id
        ? Object.assign({}, rec.epRow, { watchSeries: seriesObj, resumeAt: rec.seconds, resumeProgress: rec.p })
        : null;
      if (targetRow && typeof window.openPlayerSheet === "function") {
        window.openPlayerSheet(targetRow);
      } else {
        const panel = document.querySelector(".seasons-panel");
        if (panel) panel.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };

    let rb = row.querySelector(".us-restart-btn");
    if (rec.epRow && rec.epRow.id) {
      if (!rb) {
        rb = document.createElement("button");
        rb.type = "button";
        rb.className = "us-restart-btn";
        row.appendChild(rb);
      }
      rb.textContent = ar ? "↺ من البداية" : "↺ Restart";
      rb.onclick = (e) => {
        e.stopPropagation();
        if (typeof window.openPlayerSheet === "function") {
          window.openPlayerSheet(Object.assign({}, rec.epRow, { watchSeries: seriesObj, resumeAt: 0, resumeProgress: 0, forceRestart: true }));
        }
      };
    } else if (rb) {
      rb.remove();
    }

    let strip = oldStrip;
    if (!strip) {
      strip = document.createElement("div");
      strip.className = "us-hero-resume-strip";
      strip.dataset.kind = "series";
      row.insertAdjacentElement("afterend", strip);
    }
    strip.innerHTML = buildStripHtml(rec);
  }

  function refreshEpisodeResumeUi() {
    const seriesObj = getActiveSeries();
    if (!seriesObj) return;
    const t = seriesObj.title || seriesObj.raw_title || seriesObj.name || "";
    const kPc = pcKey(t, getAccount());
    const kPlain = normTitle(t);
    if (!kPc && !kPlain) return;
    const map = readWatchMap();
    const btns = document.querySelectorAll("button.inline-episode");
    btns.forEach((btn) => {
      const sNum = Number(btn.dataset.season || 0) || (getActiveSeason() ? Number(getActiveSeason().number || 1) : 1);
      const eNum = Number(btn.dataset.ep || 0) || 0;
      if (!eNum) return;
      const epCode = (sNum ? "S" + String(sNum).padStart(2, "0") : "") + "E" + String(eNum).padStart(2, "0");
      const rec = map[`ep::${kPc}::${epCode}`] || map[`ep::${kPlain}::${epCode}`];
      const oldBar = btn.querySelector(".us-ep-prog-wrap");
      const oldChip = btn.querySelector(".us-ep-time-chip");
      if (!rec || rec.seconds < 5 || rec.p >= 0.96) {
        if (oldBar) oldBar.remove();
        if (oldChip) oldChip.remove();
        return;
      }
      const pct = Math.min(99, Math.max(2, Math.round(rec.p * 100)));
      if (!oldBar) {
        const w = document.createElement("div");
        w.className = "us-ep-prog-wrap";
        w.innerHTML = `<div class="us-ep-prog-fill" style="width:${pct}%"></div>`;
        btn.appendChild(w);
      } else {
        const fill = oldBar.querySelector(".us-ep-prog-fill");
        if (fill) fill.style.width = pct + "%";
      }
      if (!oldChip) {
        const ch = document.createElement("span");
        ch.className = "us-ep-time-chip";
        ch.textContent = fmtClock(rec.seconds);
        btn.appendChild(ch);
      } else {
        oldChip.textContent = fmtClock(rec.seconds);
      }
    });
  }

  let uiTimer = 0;
  function refreshResumeUi() {
    const ms = document.getElementById("movieStage");
    if (ms && !ms.classList.contains("hidden")) refreshMovieResumeUi();
    const ss = document.getElementById("seasonsStage");
    if (ss && !ss.classList.contains("hidden")) {
      refreshSeriesResumeUi();
      refreshEpisodeResumeUi();
    }
  }
  function scheduleRefreshUi() {
    if (uiTimer) return;
    uiTimer = setTimeout(() => {
      uiTimer = 0;
      refreshResumeUi();
    }, 80);
  }

  function boot() {
    if (window.__usResumeBootedV50) return;
    if (!document.body) return;
    window.__usResumeBootedV50 = true;
    injectStyles();
    wrapWebOpenPlayer();
    setTimeout(wrapWebOpenPlayer, 500);
    setTimeout(wrapWebOpenPlayer, 1500);

    const obs = new MutationObserver(scheduleRefreshUi);
    const ms = document.getElementById("movieStage");
    const ss = document.getElementById("seasonsStage");
    if (ms) obs.observe(ms, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    if (ss) obs.observe(ss, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    if (!ms && !ss) obs.observe(document.body, { childList: true, subtree: true });

    document.addEventListener("us-player-closing", flushWebProgressNow);
    document.addEventListener("us-player-closed", () => {
      activeWebMeta = null;
      setTimeout(refreshResumeUi, 80);
    });
    document.addEventListener("us-history-changed", scheduleRefreshUi);
    document.addEventListener("seeked", flushWebProgressNow, true);
    document.addEventListener("pause", flushWebProgressNow, true);
    document.addEventListener("visibilitychange", () => { if (document.hidden) flushWebProgressNow(); });
    window.addEventListener("beforeunload", flushWebProgressNow);
    setInterval(flushWebProgressNow, 2500);
    scheduleRefreshUi();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
  window.addEventListener("load", boot, { once: true });
})();

