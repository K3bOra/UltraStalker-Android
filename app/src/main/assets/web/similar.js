/* Ultra Stalker — collections, "more like this", versions and upcoming episodes.

   The same additions as the receiver plugin, for the website and the Windows program:

   * Collection: a movie that belongs to a TMDB collection shows every part under its
     details, in release order, each one looked up on the user's own server.
   * More like this: TMDB recommendations (then "similar") for a movie or a series,
     only the titles that are on the server, best match first, up to 10.
   * Versions: the same title is often on a server more than once (Arabic subtitles,
     dubbed, another language, 4K …). Each card says which version it opens, the
     Arabic-subtitled one first, and the ⇄ chip switches between the versions.
   * Upcoming episodes: in a series, the next episodes that are not on the server yet
     are added after the last episode, with their air date ("In 3 days").

   Nothing heavy runs before the details page asks for it; server lookups run two at
   a time and stop when the page changes. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const AR = !(window.USLang && !window.USLang.ar);
  const T = (en, ar) => (AR ? ar : en);
  const IMG = "https://image.tmdb.org/t/p/";
  const MAX_SIMILAR = 10;
  const esc = (t) => String(t == null ? "" : t).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]);
  const tmdb = (path, params) => (window.USEngine && window.USEngine.tmdbGet ? window.USEngine.tmdbGet(path, params) : Promise.resolve(null));

  /* ------------------------------------------------------------ title matching */
  const NOISE = new Set(("4k 8k uhd fhd qhd hd sd hdr hdr10 dv hevc h264 h265 x264 x265 1080 1080p 720 720p 2160 2160p multi " +
    "sub subs subbed dub dubbed raw vip cam hdcam ts webdl web dl bluray brrip webrip new " +
    "مترجم مترجمة مدبلج مدبلجة اون لاين فيلم مسلسل كامل حصريا").split(" "));
  function norm(text) {
    let t = String(text || "").normalize("NFKC");
    t = t.replace(/^\s*[\[(]?\s*[A-Za-z]{2,3}\s*[\])|:\-•]+\s*/, " "); // "EN| ", "[AR] "
    t = t.replace(/\[[^\]]*\]|\([^)]*\)/g, " ");
    t = t.toLowerCase().replace(/[ً-ٰٟـ]/g, "")
      .replace(/[أإآٱ]/g, "ا").replace(/[ىئ]/g, "ي").replace(/ؤ/g, "و").replace(/ة/g, "ه")
      .replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ");
    const words = t.split(" ").filter((w) => w && !NOISE.has(w) && !/^(19|20)\d\d$/.test(w));
    if (words[0] === "the" && words.length > 1) words.shift();
    return words.join(" ");
  }
  function yearIn(item) {
    const y = parseInt(item && item.year, 10);
    if (y > 1900) return y;
    const m = /\b(19\d\d|20\d\d)\b/.exec(String((item && (item.raw_title || item.title)) || ""));
    return m ? +m[1] : 0;
  }
  function sameTitle(copy, part, media) {
    const name = norm(copy.raw_title || copy.title);
    if (!name) return false;
    const names = [part.title, part.original_title].map(norm).filter(Boolean);
    if (!names.includes(name)) return false;
    const y = yearIn(copy), py = parseInt(part.year, 10) || 0;
    if (y && py && Math.abs(y - py) > 1) {
      // a series row may carry the year of its latest season
      if (!(media === "series" && y > py && y - py <= 12)) return false;
    }
    return true;
  }

  /* ------------------------------------------------------------- versions */
  const LANGS = { ar: "AR", en: "EN", fr: "FR", de: "DE", tr: "TR", es: "ES", it: "IT", hi: "HI", in: "IN", ru: "RU", pt: "PT", kr: "KR", ko: "KO", jp: "JP", cn: "CN", uk: "EN", us: "EN", fa: "FA", ir: "IR" };
  const has = (hay, words) => words.some((w) => (/[؀-ۿ]/.test(w) ? hay.includes(w) : new RegExp("(^|[^a-z0-9])" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|[^a-z0-9])").test(hay)));
  function versionOf(copy) {
    const name = String(copy.raw_title || copy.title || "");
    const hay = " " + name.toLowerCase() + " ";
    let sub = "";
    if (has(hay, ["multi sub", "multisub", "multi-sub", "multi subs", "msub", "multi-subs"])) sub = "multi";
    else if (has(hay, ["no sub", "nosub", "no-sub", "without sub", "بدون ترجمة", "raw"])) sub = "raw";
    else if (has(hay, ["مدبلج", "دبلجة", "dubbed", "dub", "vf", "vff"])) sub = "dub";
    else if (has(hay, ["مترجم", "ترجمة", "arsub", "ar sub", "ar-sub", "sub ar", "arabic sub", "vostar", "subbed", "subtitled", "subs", "sub"])) sub = "ar";
    const m = /^\s*[\[(]?\s*([A-Za-z]{2})\s*[\])|:\-•]/.exec(name);
    const lang = m && LANGS[m[1].toLowerCase()] ? LANGS[m[1].toLowerCase()] : "";
    let q = "";
    if (/\b(cam|hdcam|hd-cam|ts|hdts|telesync|tc)\b/i.test(name)) q = "CAM";
    else if (/\b(4k|uhd|2160p?)\b/i.test(name)) q = "4K";
    else if (/\b(fhd|1080p?)\b/i.test(name)) q = "FHD";
    else if (/\b(hd|720p?)\b/i.test(name)) q = "HD";
    return { sub, lang, q };
  }
  function versionRank(v) {
    let r = v.sub === "ar" ? 0 : v.sub === "multi" ? 1 : !v.sub && v.lang === "AR" ? 2 : !v.sub && (!v.lang || v.lang === "EN") ? 3 : v.sub === "raw" ? 4 : v.sub === "dub" ? 5 : 6;
    return r + (v.q === "CAM" ? 20 : 0);
  }
  function versionLabel(v) {
    const bits = [];
    if (v.sub === "ar") bits.push(T("AR subs", "مترجم"));
    else if (v.sub === "multi") bits.push(T("Multi subs", "ترجمات متعددة"));
    else if (v.sub === "dub") bits.push((T("Dub ", "مدبلج ") + v.lang).trim());
    else if (v.sub === "raw") bits.push(T("No subs", "بدون ترجمة"));
    else if (v.lang === "AR") bits.push(T("AR folder", "قسم عربي"));
    else if (v.lang) bits.push(v.lang);
    if (v.q) bits.push(v.q);
    return bits.join(" • ");
  }

  /* ---------------------------------------------------------- server lookups */
  const SEARCHES = new Map(); // account|query -> Promise<groups>
  function account() {
    const sel = $("browseAccount");
    return sel ? sel.value : "";
  }
  function serverSearch(query) {
    const acc = account();
    const key = acc + "|" + query;
    if (!SEARCHES.has(key)) {
      SEARCHES.set(key, fetch("api/browse/search?" + new URLSearchParams({ account: acc, q: query, limit: "40" }), { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { groups: [] }))
        .then((j) => j.groups || [])
        .catch(() => []));
      if (SEARCHES.size > 300) SEARCHES.delete(SEARCHES.keys().next().value);
    }
    return SEARCHES.get(key);
  }
  /** Every server copy of this TMDB title, best version first (or [] when absent). */
  async function findOnServer(part, media) {
    const queries = [...new Set([part.title, part.original_title].map((t) => String(t || "").trim()).filter(Boolean))].slice(0, 2);
    const seen = new Set();
    const hits = [];
    for (const qy of queries) {
      const groups = await serverSearch(qy);
      groups.filter((g) => g.media_type === media).forEach((g) => (g.copies || []).forEach((c) => {
        if (seen.has(c.id) || !sameTitle(c, part, media)) return;
        seen.add(c.id);
        hits.push(c);
      }));
      if (hits.length) break;
    }
    return hits.map((c, i) => ({ copy: c, v: versionOf(c), i }))
      .sort((a, b) => versionRank(a.v) - versionRank(b.v) || a.i - b.i)
      .slice(0, 6);
  }
  function pool(jobs, size, gen, place) {
    let next = 0;
    const run = async () => {
      while (next < jobs.length && gen === place.gen()) await jobs[next++]();
    };
    return Promise.all(Array.from({ length: size }, run));
  }

  /* --------------------------------------------------------------- TMDB lists */
  const LISTS = new Map();
  function tmdbRow(r, kind) {
    const date = String(r.release_date || r.first_air_date || "").slice(0, 10);
    return { id: r.id, kind, title: String(r.title || r.name || ""), original_title: String(r.original_title || r.original_name || ""),
      year: date.slice(0, 4), poster: r.poster_path ? IMG + "w342" + r.poster_path : "", vote: Math.round((r.vote_average || 0) * 10) / 10, date };
  }
  // the title itself with its recommendations and similar titles (one request, shared)
  function base(kind, id) {
    const key = "b" + kind + id;
    if (!LISTS.has(key)) LISTS.set(key, tmdb(kind + "/" + id, { language: "en-US", append_to_response: "recommendations,similar" }).catch(() => null));
    return LISTS.get(key);
  }
  // the other parts by name, for a relay that does not pass collection/… yet
  async function partsByName(name, ownId) {
    const want = norm(name);
    if (!want) return [];
    const r = await tmdb("search/movie", { query: name, language: "en-US", include_adult: "false" }).catch(() => null);
    return ((r && r.results) || []).filter((x) => x && !x.adult && (x.id === ownId || (x.vote_count || 0) >= 40) && norm(x.title || "").startsWith(want)).map((x) => tmdbRow(x, "movie"));
  }
  function collectionOf(id) {
    const key = "c" + id;
    if (!LISTS.has(key)) LISTS.set(key, (async () => {
      const m = await base("movie", id);
      const bc = m && m.belongs_to_collection;
      if (!bc || !bc.id) return null;
      const name = String(bc.name || "").replace(/\s*[-:–]?\s*collection\s*$/i, "").trim();
      const c = await tmdb("collection/" + bc.id, { language: "en-US" }).catch(() => null);
      let parts = c && Array.isArray(c.parts) ? c.parts.map((p) => tmdbRow(p, "movie")) : await partsByName(name, id);
      if (!parts.some((p) => p.id === id) && m) parts.push(tmdbRow(m, "movie"));
      if (parts.length < 2) return null;
      parts = parts.sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
      return { name: String((c && c.name) || name).replace(/\s*[-:–]?\s*collection\s*$/i, "").trim(), parts };
    })());
    return LISTS.get(key);
  }
  function similarOf(id, kind) {
    const key = "s" + kind + id;
    if (!LISTS.has(key)) LISTS.set(key, (async () => {
      const out = [];
      const seen = new Set([id]);
      // one request: the title with its recommendations and similar titles appended
      const all = await base(kind, id);
      for (const path of ["recommendations", "similar"]) {
        if (out.length >= 16) break;
        const r = all && all[path];
        ((r && r.results) || []).forEach((x) => {
          if (!x || seen.has(x.id) || !x.poster_path || (x.vote_count || 0) < 15 || x.adult || out.length >= 24) return;
          seen.add(x.id);
          out.push(tmdbRow(x, kind));
        });
      }
      return out;
    })());
    return LISTS.get(key);
  }

  /* --------------------------------------------------------------- the rows */
  // A "place" is where the rows go: the classic details page, or the Cinema look.
  // place = { gen, put(box), open(copy, media), here() }
  const state = { gen: 0, item: "", rows: {} };
  function shortTitle(title, collection) {
    const base = String(collection || "").trim();
    if (base && title.toLowerCase().startsWith(base.toLowerCase())) {
      const rest = title.slice(base.length).replace(/^[\s\-:–—]+/, "");
      if (rest) return rest;
    }
    return title;
  }
  function section(place, id, title) {
    let box = place.find(id);
    if (!box) {
      box = document.createElement("section");
      box.dataset.usm = id;
      box.className = "usm-row";
      box.innerHTML = '<div class="usm-head"><h4></h4><span class="usm-status"></span></div><div class="usm-track"></div>';
      place.put(box);
    }
    box.querySelector("h4").textContent = title;
    box.hidden = false;
    return box;
  }
  function clearRows() {
    document.querySelectorAll(".usm-row:not(.usm-cine)").forEach((n) => n.remove());
  }
  function open(card) {
    const entry = card._entry;
    if (!entry) return;
    if (entry.here) return card._place.here();
    const hit = entry.hits && entry.hits[entry.vi || 0];
    if (!hit) return flash(card, entry.looking ? T("Still looking on the server…", "لسه بيدور عليه في السيرفر…") : T("This one is not on the server", "ده مش موجود على السيرفر"));
    try {
      card._place.open(hit.copy, entry.part.kind === "tv" ? "series" : "vod");
    } catch (e) {
      console.error(e);
    }
  }
  function flash(card, text) {
    const meta = card.querySelector(".usm-meta");
    if (!meta) return;
    clearTimeout(card._flash);
    meta.textContent = text;
    meta.classList.add("usm-flash");
    card._flash = setTimeout(() => {
      meta.classList.remove("usm-flash");
      paint(card);
    }, 2500);
  }
  function paint(card) {
    const e = card._entry;
    const meta = card.querySelector(".usm-meta");
    const ver = card.querySelector(".usm-ver");
    const bits = [];
    if (e.part.year) bits.push(e.part.year);
    if (e.here) bits.push(T("You are here", "إنت هنا"));
    else if (e.looking) bits.push(T("Looking…", "بيدور…"));
    else if (!e.hits || !e.hits.length) bits.push(T("Not on server", "مش على السيرفر"));
    else {
      const label = versionLabel(e.hits[e.vi || 0].v);
      if (label) bits.push(label);
    }
    meta.textContent = bits.join(" • ");
    card.classList.toggle("usm-missing", !e.here && !e.looking && !(e.hits && e.hits.length));
    card.classList.toggle("usm-here", !!e.here);
    const n = (e.hits && e.hits.length) || 0;
    ver.hidden = n < 2;
    if (n > 1) {
      ver.textContent = "⇄ " + ((e.vi || 0) + 1) + "/" + n;
      ver.title = T("Switch version", "غيّر النسخة");
    }
  }
  function card(place, entry, collectionName) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "usm-card";
    const p = entry.part;
    const title = collectionName ? shortTitle(p.title, collectionName) : p.title;
    b.innerHTML =
      `<span class="usm-art"${p.poster ? ` style="background-image:url('${esc(p.poster)}')"` : ""}>` +
      (p.year ? `<i class="usm-chip usm-year">${esc(p.year)}</i>` : "") +
      (p.vote ? `<i class="usm-chip usm-rate">★ ${esc(p.vote.toFixed(1))}</i>` : "") +
      `<span class="usm-ver" role="button" tabindex="0" hidden></span>` +
      `</span><b class="usm-title" dir="auto">${esc(title)}</b><small class="usm-meta" dir="ltr"></small>`;
    b._entry = entry;
    b._place = place;
    b.addEventListener("click", (ev) => {
      if (ev.target.closest(".usm-ver")) {
        ev.stopPropagation();
        const n = (entry.hits && entry.hits.length) || 0;
        if (n > 1) {
          entry.vi = ((entry.vi || 0) + 1) % n;
          paint(b);
        }
        return;
      }
      open(b);
    });
    paint(b);
    return b;
  }

  async function buildCollection(place, ex) {
    const gen = place.gen();
    const col = await collectionOf(ex.tmdb);
    if (!col || gen !== place.gen()) return;
    const box = section(place, "usmCollection", T("Collection", "السلسلة") + (col.name ? " · " + col.name : ""));
    const track = box.querySelector(".usm-track");
    track.innerHTML = "";
    const status = box.querySelector(".usm-status");
    const entries = col.parts.map((part) => ({ part, here: part.id === ex.tmdb, looking: part.id !== ex.tmdb }));
    entries.forEach((e) => track.appendChild(card(place, e, col.name)));
    const cards = [...track.children];
    const update = () => {
      const left = entries.filter((e) => e.looking).length;
      const have = entries.filter((e) => e.here || (e.hits && e.hits.length)).length;
      status.textContent = left ? T("Looking for the parts on the server…", "بيدور على الأجزاء في السيرفر…")
        : T(`${have} of ${entries.length} on the server`, `${have} من ${entries.length} على السيرفر`);
    };
    update();
    await pool(entries.map((e, i) => async () => {
      if (!e.looking) return;
      e.hits = await findOnServer(e.part, "vod");
      e.looking = false;
      if (gen !== place.gen()) return;
      paint(cards[i]);
      update();
    }), 2, gen, place);
    return col;
  }
  async function buildSimilar(place, ex, skip) {
    const gen = place.gen();
    const kind = ex.media === "series" ? "tv" : "movie";
    const media = ex.media === "series" ? "series" : "vod";
    const list = (await similarOf(ex.tmdb, kind)).filter((p) => !skip.has(p.id));
    if (!list.length || gen !== place.gen()) return;
    const title = kind === "tv" ? T("More series like this", "مسلسلات شبهه") : T("More like this", "أفلام شبهه");
    let box = null;
    const found = [];
    const status = () => box && (box.querySelector(".usm-status").textContent = T("Only what this server has", "الموجود على السيرفر بس"));
    await pool(list.map((part, rank) => async () => {
      if (found.length >= MAX_SIMILAR) return;
      const hits = await findOnServer(part, media);
      if (gen !== place.gen() || !hits.length || found.length >= MAX_SIMILAR) return;
      const entry = { part, hits, vi: 0, rank };
      found.push(entry);
      found.sort((a, b) => a.rank - b.rank);
      if (!box) {
        box = section(place, "usmSimilar", title);
        box.querySelector(".usm-status").textContent = T("Looking on the server…", "بيدور في السيرفر…");
      }
      const track = box.querySelector(".usm-track");
      const el = card(place, entry, "");
      const after = found.indexOf(entry);
      track.insertBefore(el, track.children[after] || null);
    }), 2, gen, place);
    if (gen === place.gen()) status();
  }
  async function buildAll(place, ex) {
    const skip = new Set([ex.tmdb]);
    if (ex.media === "vod") {
      const col = await buildCollection(place, ex);
      if (col) col.parts.forEach((p) => skip.add(p.id));
    }
    await buildSimilar(place, ex, skip);
  }

  // the classic details page
  function classicPlace(stage, gen) {
    return {
      gen: () => state.gen,
      find: (id) => stage.querySelector('.usm-row[data-usm="' + id + '"]'),
      put(box) {
        const rows = stage.querySelectorAll(".usm-row");
        const anchor = rows.length ? rows[rows.length - 1] : stage.querySelector(".seasons-panel") || stage.querySelector(".series-cinematic");
        if (anchor) anchor.after(box);
        else stage.appendChild(box);
      },
      open(copy, media) {
        // eslint-disable-next-line no-undef
        if (media === "series") openSeries(copy, "items", true);
        // eslint-disable-next-line no-undef
        else openMovie(copy, "items", true);
        window.scrollTo({ top: 0 });
      },
      here: () => window.scrollTo({ top: 0, behavior: "smooth" }),
    };
  }
  async function onDetails(ex) {
    if (!ex || (ex.media !== "vod" && ex.media !== "series")) return;
    if (state.item === ex.item && state.tmdb === ex.tmdb && document.querySelector(".usm-row:not(.usm-cine)")) return;
    ++state.gen;
    state.item = ex.item;
    state.tmdb = ex.tmdb;
    clearRows();
    const stage = $(ex.media === "series" ? "seasonsStage" : "movieStage");
    if (!stage || !ex.tmdb) return;
    buildAll(classicPlace(stage), ex);
  }

  /* ------------------------------------------------------ upcoming episodes */
  let seriesTmdb = 0;
  const SEASONS = new Map();
  const DAY = 864e5;
  function today() {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }
  function airWords(dateText) {
    const d = dateText ? new Date(dateText + "T00:00:00") : null;
    if (!d || isNaN(d)) return [T("Coming soon", "قريباً"), T("Date not announced", "الميعاد لسه متعلنش")];
    const days = Math.round((d - today()) / DAY);
    const when = d.toLocaleDateString(AR ? "ar-EG-u-nu-latn" : "en-GB", { weekday: "short", day: "numeric", month: "short" });
    if (days < 0) return [T("Waiting for the server", "بانتظار السيرفر"), T("Aired ", "عرضت ") + when];
    const count = days === 0 ? T("Today", "النهاردة") : days === 1 ? T("Tomorrow", "بكرة") : T(`In ${days} days`, `بعد ${days} أيام`);
    return [count, T("Airs ", "تعرض ") + when];
  }
  async function addUpcoming() {
    const grid = document.querySelector("#seriesOverview .inline-episodes-grid");
    if (!grid || grid.dataset.usUp || !seriesTmdb) return;
    let season = 0;
    try {
      // eslint-disable-next-line no-undef
      season = parseInt(typeof activeSeason !== "undefined" && activeSeason ? activeSeason.number : 0, 10) || 0;
    } catch (_) {}
    if (!season) return;
    grid.dataset.usUp = "1";
    const id = seriesTmdb;
    const key = id + ":" + season;
    if (!SEASONS.has(key)) SEASONS.set(key, tmdb("tv/" + id + "/season/" + season, { language: AR ? "ar" : "en-US" }));
    const data = await SEASONS.get(key);
    if (!data || !Array.isArray(data.episodes) || !grid.isConnected || seriesTmdb !== id) return;
    let last = 0;
    grid.querySelectorAll(".inline-episode:not(.usm-upcoming)").forEach((b, i) => {
      const code = (b.querySelector("small") || {}).textContent || "";
      const m = /E(\d+)/.exec(code);
      last = Math.max(last, m ? +m[1] : i + 1);
    });
    const limit = today().getTime() - 30 * DAY;
    const ups = data.episodes.filter((e) => e.episode_number > last && (!e.air_date || new Date(e.air_date + "T00:00:00").getTime() >= limit)).slice(0, 6);
    if (!ups.length) return;
    const bg = $("seriesBackdrop");
    const art = bg && bg.src ? bg.src : "";
    ups.forEach((e) => {
      const [count, line] = airWords(e.air_date);
      const b = document.createElement("button");
      b.type = "button";
      b.className = "inline-episode usm-upcoming";
      b.dataset.dk = "1"; // not a server episode: no play button, no still
      if (art) b.style.setProperty("--ep-bg", 'url("' + art.replace(/"/g, "%22") + '")');
      b.innerHTML = `<span class="dk-ep-n">${String(e.episode_number).padStart(2, "0")}</span>` +
        `<span class="usm-count">${esc(count)}</span><strong>${esc(T("Episode ", "الحلقة ") + e.episode_number)}</strong><small>${esc(line)}</small>`;
      b.addEventListener("click", () => {
        const c = b.querySelector(".usm-count");
        clearTimeout(b._t);
        c.textContent = T("Not out yet", "لم تنزل بعد");
        b._t = setTimeout(() => (c.textContent = count), 2500);
      });
      grid.appendChild(b);
    });
  }

  /* ----------------------------------------------------------------- wiring */
  document.addEventListener("us-details", (e) => {
    const ex = e.detail || {};
    let openId = "";
    try {
      // eslint-disable-next-line no-undef
      openId = ex.media === "series" ? (typeof activeSeries !== "undefined" && activeSeries ? String(activeSeries.id) : "") : (typeof activeMovie !== "undefined" && activeMovie ? String(activeMovie.id) : "");
    } catch (_) {}
    if (ex.item && ex.item !== openId) return; // details fetched for a banner, not the open page
    if (ex.media === "series") seriesTmdb = ex.tmdb || 0;
    onDetails(ex);
  });
  function watch() {
    const box = $("seriesOverview");
    if (box) new MutationObserver(() => addUpcoming()).observe(box, { childList: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watch);
  else watch();

  const css = document.createElement("style");
  css.textContent = `
.usm-row{margin:22px 22px 6px;padding:0}
.usm-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:0 0 12px}
.usm-head h4{margin:0;font-size:20px;font-weight:900;color:#f4e4c0;letter-spacing:-.01em}
.usm-status{font-size:12px;font-weight:700;color:#9ea4ac}
.usm-track{display:flex;gap:18px;overflow-x:auto;padding:6px 4px 14px;scroll-snap-type:x proximity;scrollbar-width:thin;scrollbar-color:#c99b30 transparent}
.usm-card{appearance:none;flex:0 0 176px;scroll-snap-align:start;border:0;padding:0;background:none;color:#f8f5ec;text-align:start;cursor:pointer;font:inherit;position:relative}
.usm-art{display:block;position:relative;aspect-ratio:2/3;border-radius:16px;background:#0f0d0a center/cover no-repeat;border:2px solid rgba(255,255,255,.10);box-shadow:0 16px 34px -18px rgba(0,0,0,.8);transition:transform .2s ease,border-color .2s ease}
.usm-card:hover .usm-art,.usm-card:focus-visible .usm-art{transform:translateY(-3px);border-color:#fff}
.usm-chip{position:absolute;top:9px;font-style:normal;font-size:11px;font-weight:800;padding:3px 8px;border-radius:999px;background:rgba(8,7,5,.72);border:1px solid rgba(255,255,255,.16);backdrop-filter:blur(8px)}
.usm-year{left:9px}.usm-rate{right:9px;color:#f2cf7c}
.usm-title{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin:9px 2px 2px;font-size:14px;line-height:1.3;font-weight:800}
.usm-meta{display:block;margin:0 2px;font-size:12px;font-weight:700;color:#9ea4ac;line-height:1.4}
.usm-here .usm-meta,.usm-flash{color:#e2c48c!important}
.usm-here .usm-art{border-color:#d6b478}
.usm-missing .usm-art{opacity:.38;filter:grayscale(.6)}
.usm-ver{position:absolute;bottom:9px;right:9px;font-size:11.5px;font-weight:800;color:#f4e4c0;padding:4px 10px;border-radius:999px;background:rgba(8,7,5,.78);border:1px solid rgba(230,193,107,.55);backdrop-filter:blur(8px);cursor:pointer}
.usm-ver:hover{background:rgba(207,159,46,.3)}
.usm-ver[hidden]{display:none}
#seriesOverview .inline-episode.usm-upcoming{cursor:default;filter:saturate(.7)}
#seriesOverview .inline-episode.usm-upcoming::before{background:linear-gradient(180deg,rgba(8,7,5,.55),rgba(8,7,5,.78) 50%,rgba(8,7,5,.96))!important}
#seriesOverview .inline-episode.usm-upcoming small{color:#c7ccd2!important;letter-spacing:.02em!important}
.usm-count{align-self:flex-start;display:inline-block;margin-bottom:4px;font-size:12px;font-weight:900;color:#1a1408;background:#e2c48c;border-radius:999px;padding:3px 10px}
@media(max-width:760px){.usm-row{margin:18px 14px 4px}.usm-card{flex-basis:132px}.usm-head h4{font-size:17px}}
`;
  document.head.appendChild(css);

  /* The Cinema look draws the same rows in its own page:
     USMore.rows(container, { media, tmdb }, { open(copy, media), here(), alive() }) */
  function rows(container, ex, opts) {
    if (!container || !ex || !ex.tmdb || (ex.media !== "vod" && ex.media !== "series")) return;
    let gen = 0;
    const place = {
      gen: () => (opts.alive && !opts.alive() ? -1 : gen),
      find: (id) => container.querySelector('.usm-row[data-usm="' + id + '"]'),
      put(box) {
        box.classList.add("usm-cine");
        const order = ["usmCollection", "usmSimilar"];
        const after = [...container.querySelectorAll(".usm-row")].find((r) => order.indexOf(r.dataset.usm) > order.indexOf(box.dataset.usm));
        container.insertBefore(box, after || null);
      },
      open: (copy, media) => opts.open(copy, media),
      here: () => (opts.here ? opts.here() : 0),
    };
    return buildAll(place, ex);
  }
  // upcoming (not yet released) episodes of one season, for the Cinema look
  async function upcoming(tmdbId, season, last) {
    if (!tmdbId || !season) return [];
    const key = tmdbId + ":" + season;
    if (!SEASONS.has(key)) SEASONS.set(key, tmdb("tv/" + tmdbId + "/season/" + season, { language: AR ? "ar" : "en-US" }));
    const data = await SEASONS.get(key);
    if (!data || !Array.isArray(data.episodes)) return [];
    const limit = today().getTime() - 30 * DAY;
    return data.episodes.filter((e) => e.episode_number > last && (!e.air_date || new Date(e.air_date + "T00:00:00").getTime() >= limit)).slice(0, 6)
      .map((e) => ({ n: e.episode_number, name: String(e.name || ""), still: e.still_path ? IMG + "w500" + e.still_path : "", words: airWords(e.air_date) }));
  }
  window.USMore = { norm, sameTitle, versionOf, versionLabel, versionRank, airWords, rows, upcoming };
})();
