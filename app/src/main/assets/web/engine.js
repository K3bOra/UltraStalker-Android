/* Ultra Stalker Web — the receiver's web backend, rebuilt inside the browser.

   The pages (index.html and sources.html) are the receiver's own Browse and
   Manage Servers pages. On the receiver they call /api/... on the box; here every
   /api/... call is answered by this file instead:

   - saved sources and favorites live in this browser (localStorage), in the same
     shape the receiver stores them, so a receiver backup can be loaded and a
     backup for the receiver can be written back (see backup.js);
   - Stalker portals, Xtream and M3U are spoken to directly from the browser,
     through the small relay Worker (see worker/), because browsers can't send the
     MAC cookie / MAG headers or reach plain-http servers on their own. */
(function () {
  "use strict";
  const H = window.USHash;
  const CFG = window.US_WEB_CONFIG || {};
  const UA = "Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG254 stbapp ver: 4 rev: 272 Safari/533.3";
  const XUA = "Model: MAG254; Link: Ethernet";
  const UA_PROFILES = [
    { ua: UA, xua: XUA },
    { ua: "Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3", xua: "Model: MAG250; Link: WiFi" },
    { ua: "Mozilla/5.0 (U; Linux; C; Emulator/1.2.12) AppleWebKit/533.3 (KHTML, like Gecko) Safari/533.3", xua: "Model: MAG250; Link: WiFi" },
  ];
  const MEDIA = ["itv", "vod", "series"];
  const PAGE = 60;
  const K = { profiles: "us-web-profiles", text: "us-web-text-profiles", disabled: "us-web-disabled", favs: "us-web-favorites", relay: "us-web-relay" };

  /* ------------------------------------------------------------------ helpers */
  class WebError extends Error {
    constructor(message, status = 400) {
      super(message);
      this.status = status;
    }
  }
  const str = (v) => (v == null ? "" : String(v)).trim();
  const empty = (v) => v === undefined || v === null || v === "";
  const load = (key, fallback) => {
    try {
      const v = JSON.parse(localStorage.getItem(key) || "null");
      return v == null ? fallback : v;
    } catch (_) {
      return fallback;
    }
  };
  const STATE_KEYS = ["profiles", "text", "disabled", "favs"];
  function idbOpen() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("ultrastalker-web", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  let mirrorTimer = null;
  function mirror() {
    clearTimeout(mirrorTimer);
    mirrorTimer = setTimeout(async () => {
      try {
        const snap = {};
        for (const k of STATE_KEYS) snap[k] = localStorage.getItem(K[k]);
        snap.saved_at = Date.now();
        const db = await idbOpen();
        db.transaction("kv", "readwrite").objectStore("kv").put(snap, "state");
      } catch (_) {}
    }, 150);
  }
  const save = (key, value) => {
    localStorage.setItem(key, JSON.stringify(value));
    if (key !== K.relay) mirror();
  };
  /* Browsers sometimes clear localStorage on their own; bring the last copy back from IndexedDB. */
  const ready = (async () => {
    try {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    } catch (_) {}
    try {
      if (STATE_KEYS.some((k) => localStorage.getItem(K[k]) !== null)) return;
      const db = await idbOpen();
      const snap = await new Promise((resolve) => {
        const r = db.transaction("kv", "readonly").objectStore("kv").get("state");
        r.onsuccess = () => resolve(r.result || null);
        r.onerror = () => resolve(null);
      });
      if (snap) for (const k of STATE_KEYS) if (snap[k] != null) localStorage.setItem(K[k], snap[k]);
    } catch (_) {}
  })();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ?relay=<address> (for testing) is remembered in this browser; ?relay=default forgets it.
  try {
    const want = new URLSearchParams(location.search).get("relay");
    if (want === "default") localStorage.removeItem(K.relay);
    else if (want && /^https?:\/\//i.test(want)) localStorage.setItem(K.relay, want);
  } catch (_) {}
  function relayBase() {
    let v = "";
    try {
      v = localStorage.getItem(K.relay) || "";
    } catch (_) {}
    return str(v || CFG.relay).replace(/\/+$/, "");
  }
  function b64url(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = "";
    bytes.forEach((b) => (bin += String.fromCharCode(b)));
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function relayUrl(url, headers) {
    const base = relayBase();
    if (!base) throw new WebError("The website relay is not set up yet.", 503);
    let out = base + "/p?u=" + encodeURIComponent(url);
    if (headers && Object.keys(headers).length) out += "&h=" + b64url(JSON.stringify(headers));
    return out;
  }
  async function relayFetch(url, headers, { timeout = 20000, retries = 1 } = {}) {
    let last;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeout);
      try {
        const res = await fetch(relayUrl(url, headers), { signal: ctrl.signal, cache: "no-store", __usNative: true });
        clearTimeout(timer);
        if (res.status === 502 || res.status === 403) {
          const j = await res.clone().json().catch(() => ({}));
          if (j && j.error) throw new WebError(j.error === "unreachable" ? "Server unreachable" : j.error, res.status);
        }
        return res;
      } catch (e) {
        clearTimeout(timer);
        last = e;
        if (e instanceof WebError && e.status === 403) throw e;
        if (attempt < retries) await sleep(500 * (attempt + 1));
      }
    }
    if (last && last.name === "AbortError") throw new WebError("Server did not answer in time", 504);
    throw last instanceof WebError ? last : new WebError("Server unreachable", 502);
  }
  function parseJsonText(text) {
    const t = String(text || "").replace(/^\uFEFF/, "").trim();
    if (!t) return null;
    try {
      return JSON.parse(t);
    } catch (_) {
      const a = t.indexOf("{"), b = t.lastIndexOf("}");
      if (a >= 0 && b > a) {
        try {
          return JSON.parse(t.slice(a, b + 1));
        } catch (__) {}
      }
      return undefined;
    }
  }
  /* An image address the page can show: plain http goes through the relay
     (https pages may not load http pictures). */
  function imageUrl(url, base) {
    let u = str(url);
    if (!u) return "";
    try {
      u = new URL(u, base || undefined).toString();
    } catch (_) {
      return "";
    }
    if (/^https:/i.test(u)) return u;
    if (/^http:/i.test(u)) {
      try {
        return relayUrl(u);
      } catch (_) {
        return "";
      }
    }
    return "";
  }

  /* ----------------------------------------------------- profiles (sources) */
  const MAC_RE = /^\s*([0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}|[0-9A-Fa-f]{12})\s*$/;
  function canonicalMac(v) {
    const raw = String(v || "").replace(/[^0-9A-Fa-f]/g, "");
    if (raw.length !== 12) return "";
    return raw.match(/../g).join(":").toUpperCase();
  }
  function syntheticMac(portal) {
    const raw = "02" + H.sha1(String(portal || "")).slice(0, 10);
    return raw.match(/../g).join(":").toUpperCase();
  }
  function looksLikeM3u(value) {
    const s = str(value);
    if (!s) return false;
    const low = s.toLowerCase();
    if (low.startsWith("file://")) return true;
    if (low.startsWith("m3u://") || low.startsWith("m3u8://")) return true;
    try {
      const u = new URL(s);
      const path = u.pathname.toLowerCase(), q = u.search.toLowerCase();
      if (path.endsWith(".m3u") || path.endsWith(".m3u8")) return true;
      if (q.includes("type=m3u") || q.includes("output=m3u")) return true;
      if (path.includes("get.php") && (q.includes("username=") || q.includes("password="))) return true;
    } catch (_) {}
    return false;
  }
  function profileKind(p) {
    const portal = str(p && p.portal);
    const stype = str(p && p.source_type).toLowerCase();
    if (stype !== "m3u" && !looksLikeM3u(portal)) return "portal";
    const mode = str(p && p.playlist_mode).toLowerCase();
    if (mode === "xtream" || mode === "m3u") return mode;
    if (portal.toLowerCase().startsWith("file://")) return "m3u";
    const low = portal.toLowerCase();
    if ((low.includes("get.php") || low.includes("player_api.php") || low.includes("username=")) && low.includes("password=")) return "xtream";
    return "m3u";
  }
  /* Same rules as the receiver's storage._normalize_profile, for rows this site creates or edits. */
  function normalizeProfile(raw, defaultSource = "web") {
    if (!raw || typeof raw !== "object") return null;
    let portal = str(raw.portal).replace(/[.,;]+$/, "");
    const local = portal.toLowerCase().startsWith("file://");
    let stype = str(raw.source_type).toLowerCase() || (local || looksLikeM3u(portal) ? "m3u" : "stalker");
    if (local) stype = "m3u";
    else if (stype === "m3u") {
      if (/^m3u:\/\//i.test(portal)) portal = "http://" + portal.slice(6);
      else if (/^m3u8:\/\//i.test(portal)) portal = "http://" + portal.slice(7);
    }
    if (!local && !/^https?:\/\//i.test(portal) && portal) portal = "https://" + portal;
    if (!portal) return null;
    if (!local) {
      try {
        const u = new URL(portal);
        if (!/^https?:$/.test(u.protocol) || !u.hostname) return null;
      } catch (_) {
        return null;
      }
    }
    const mac = stype === "m3u" ? syntheticMac(portal) : canonicalMac(raw.mac);
    if (!mac) return null;
    const out = Object.assign({}, raw, {
      portal,
      mac,
      state: str(raw.state || "Not checked").slice(0, 160),
      source: str(raw.source || defaultSource).slice(0, 40),
      source_type: stype === "m3u" ? "m3u" : "stalker",
      health: str(raw.health || "unknown").slice(0, 16),
      name: str(raw.name).slice(0, 80),
      account_state: str(raw.account_state).slice(0, 80),
      expiry: str(raw.expiry).slice(0, 80),
      allow_http_fallback: false,
      http_fallback_accepted: false,
      tls_fallback_accepted: false,
      tls_mode: "strict",
      device_profile: ["auto", "mag250", "mag254", "mag256"].includes(str(raw.device_profile).toLowerCase()) ? str(raw.device_profile).toLowerCase() : "auto",
      explicit_http_accepted: /^http:\/\//i.test(portal) ? !!raw.explicit_http_accepted : false,
    });
    if (out.source_type === "m3u") {
      const pm = str(raw.playlist_mode).toLowerCase();
      out.playlist_mode = pm === "xtream" || pm === "m3u" ? pm : profileKind(Object.assign({}, out, { playlist_mode: "" }));
    } else delete out.playlist_mode;
    return out;
  }
  const profileKey = (p) => [str(p.portal).replace(/\/+$/, "").toLowerCase(), str(p.mac).toUpperCase()];
  const keyText = (k) => k[0] + "|" + k[1];

  const store = {
    profiles: () => load(K.profiles, []),
    textProfiles: () => load(K.text, []),
    disabled: () => load(K.disabled, []),
    setProfiles: (rows) => save(K.profiles, rows),
    setText: (rows) => save(K.text, rows),
    setDisabled: (rows) => save(K.disabled, rows),
    favorites: () => load(K.favs, []),
    setFavorites: (rows) => save(K.favs, rows),
  };

  /* Active sources in receiver order: saved rows, then portals.txt rows, minus disabled ones. */
  function activeProfiles() {
    const disabled = new Set(store.disabled().map((k) => keyText(k)));
    const seen = new Set(), out = [];
    for (const raw of store.profiles().concat(store.textProfiles())) {
      const p = normalizeProfile(raw, raw.source || "saved");
      if (!p) continue;
      const k = keyText(profileKey(p));
      if (seen.has(k) || disabled.has(k)) continue;
      seen.add(k);
      out.push(p);
    }
    return out;
  }
  const accountId = (p) => "a" + H.sha1(keyText(profileKey(p))).slice(0, 14);
  function findProfile(id) {
    const p = activeProfiles().find((x) => accountId(x) === id);
    if (!p) throw new WebError("This source is no longer saved", 404);
    return p;
  }
  function hostName(url) {
    try {
      return new URL(url).host;
    } catch (_) {
      return str(url).slice(0, 40);
    }
  }
  function displayName(p, index) {
    if (str(p.name)) return str(p.name);
    const kind = profileKind(p);
    const label = kind === "portal" ? "Portal" : kind === "xtream" ? "Xtream" : "M3U";
    return label + " " + (index + 1) + " · " + hostName(p.portal);
  }

  /* ------------------------------------------------------------ item cache */
  const ITEMS = new Map();
  function identity(media, item) {
    const order = {
      itv: ["ch_id", "id", "channel_id", "cmd", "command", "url", "name", "title"],
      vod: ["movie_id", "id", "video_id", "tmdb_id", "imdb_id", "cmd", "command", "url", "name", "title"],
      series: ["series_id", "id", "series_uid", "tmdb_id", "imdb_id", "cmd", "command", "url", "name", "title"],
    }[media] || ["id", "movie_id", "series_id", "episode_id", "ch_id", "cmd", "command", "url", "name", "title"];
    for (const k of order) {
      const v = item && item[k];
      if (!empty(v)) return k + ":" + String(v).trim().slice(0, 420);
    }
    const title = str(item && (item.original_name || item.original_title || item.name || item.title)) || "unknown";
    const year = str(item && (item.year || item.release_year || item.first_air_date)).slice(0, 10);
    return { title: title.slice(0, 280), year };
  }
  /* The receiver's content_key(): sha256 of [portal, MAC, media, identity] as compact JSON. */
  function sortedJson(v) {
    if (Array.isArray(v)) return "[" + v.map(sortedJson).join(",") + "]";
    if (v && typeof v === "object") return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + sortedJson(v[k])).join(",") + "}";
    return JSON.stringify(v);
  }
  function contentKey(profile, media, item) {
    const portal = str(profile.portal).replace(/\/+$/, "").toLowerCase();
    const mac = str(profile.mac).toUpperCase();
    return H.sha256(sortedJson([portal, mac, media, identity(media, item)]));
  }
  function remember(account, media, row, extra = {}) {
    const ident = identity(media, row);
    const token = media.slice(0, 2) + H.sha1(account + "|" + media + "|" + sortedJson(ident) + "|" + (extra.parent || "")).slice(0, 18);
    const entry = Object.assign({ account, media, item: row }, extra);
    ITEMS.set(token, entry);
    try {
      sessionStorage.setItem("usi:" + token, JSON.stringify(entry));
    } catch (_) {
      try {
        Object.keys(sessionStorage).filter((k) => k.startsWith("usi:")).forEach((k) => sessionStorage.removeItem(k));
      } catch (__) {}
    }
    return token;
  }
  function cached(token) {
    const t = str(token);
    let e = ITEMS.get(t);
    if (!e) {
      try {
        e = JSON.parse(sessionStorage.getItem("usi:" + t) || "null");
      } catch (_) {
        e = null;
      }
      if (e) ITEMS.set(t, e);
    }
    if (!e) throw new WebError("This item expired; open it again from its folder", 410);
    return e;
  }

  /* ------------------------------------------------------------- Stalker */
  function portalIdentity(mac) {
    const sn = H.md5(mac).toUpperCase().slice(0, 13);
    const deviceId = H.sha256(mac).toUpperCase();
    const deviceId2 = H.sha256(deviceId).toUpperCase();
    const hw2 = H.sha1(mac);
    const prehash = H.sha1(sn + mac);
    const signature = H.sha256(deviceId + deviceId).toUpperCase();
    return { sn, deviceId, deviceId2, hw2, prehash, signature };
  }
  function portalEndpoints(url) {
    let u;
    try {
      u = new URL(str(url));
    } catch (_) {
      return [];
    }
    const base = u.origin;
    const path = u.pathname.replace(/\/+$/, "");
    const low = path.toLowerCase();
    const c = [];
    if (low.endsWith("portal.php") || low.endsWith("server/load.php")) c.push(base + path);
    if (low.includes("stalker_portal")) c.push(base + path.slice(0, low.indexOf("stalker_portal")).replace(/\/+$/, "") + "/stalker_portal/server/load.php");
    if (low.endsWith("/c")) c.push(base + path.slice(0, -2) + "/server/load.php");
    c.push(base + "/portal.php", base + "/stalker_portal/server/load.php", base + "/server/load.php", base + "/c/portal.php");
    return [...new Set(c)].slice(0, 6);
  }
  const SESSIONS = new Map();
  class Stalker {
    constructor(profile, transport = relayFetch) {
      this.p = profile;
      this.transport = transport;
      this.mac = canonicalMac(profile.mac);
      this.key = accountId(profile);
      const saved = load("us-web-sess-" + this.key, null);
      this.endpoint = (saved && saved.endpoint) || "";
      this.uaIndex = (saved && Number.isInteger(saved.uaIndex) && UA_PROFILES[saved.uaIndex]) ? saved.uaIndex : 0;
      this.token = "";
      this.random = "";
      this.authing = null;
    }
    headers(token) {
      const prof = UA_PROFILES[this.uaIndex] || UA_PROFILES[0];
      const h = {
        "User-Agent": prof.ua,
        "X-User-Agent": prof.xua,
        Cookie: "mac=" + this.mac + "; stb_lang=en; timezone=Europe%2FLondon",
        Accept: "*/*",
        "Accept-Language": "en-US,en;q=0.9",
      };
      try {
        const u = new URL(this.endpoint || this.p.portal);
        const low = u.pathname.toLowerCase();
        h.Referer = u.origin + (low.includes("stalker_portal") ? "/stalker_portal/c/" : "/c/");
      } catch (_) {}
      if (token) h.Authorization = "Bearer " + token;
      return h;
    }
    async raw(endpoint, params, token) {
      const url = endpoint + (endpoint.includes("?") ? "&" : "?") + new URLSearchParams(params).toString();
      const res = await this.transport(url, this.headers(token));
      const text = await res.text();
      const obj = parseJsonText(text);
      if (obj === undefined) {
        if (this.transport !== relayFetch && !res.ok) throw new WebError("Portal answered " + res.status, res.status);
        if (!res.ok && !text) throw new WebError("Portal answered " + res.status, 502);
        if (/authoriz|token/i.test(text)) throw new WebError("invalid token", 401);
        throw new WebError("Portal sent an unreadable answer", 502);
      }
      const js = obj && typeof obj === "object" && "js" in obj ? obj.js : obj;
      if (!res.ok && !(js && typeof js === "object" && (js.token || js.id || js.account_status || js.status !== undefined || js.phone || js.end_date))) {
        throw new WebError("Portal answered " + res.status, res.status);
      }
      return { js, text };
    }
    async handshakeOn(endpoint) {
      const tries = [
        { type: "stb", action: "handshake", token: "", JsHttpRequest: "1-xml" },
        { type: "stb", action: "handshake", token: "", mac: this.mac, JsHttpRequest: "1-xml" },
      ];
      let lastErr = null;
      for (const params of tries) {
        try {
          const { js } = await this.raw(endpoint, params, "");
          if (js && js.token) return { token: String(js.token), random: str(js.random) };
        } catch (e) {
          lastErr = e;
          if (e.status === 404 || e.status === 405 || e.status === 504) throw e;
        }
      }
      try {
        const fake = H.sha1(String(Math.random()) + Date.now()).slice(0, 32).toUpperCase();
        const { js } = await this.raw(endpoint, { type: "stb", action: "handshake", JsHttpRequest: "1-xml", mac: this.mac, prehash: H.sha1(fake) }, fake);
        if (js && js.token) return { token: String(js.token), random: str(js.random) };
      } catch (e) {
        lastErr = e;
      }
      if (lastErr && (lastErr.status === 403 || lastErr.status === 504 || lastErr.status === 502)) throw lastErr;
      throw new WebError("Portal refused the MAC address", 401);
    }
    profileParams(full) {
      const id = portalIdentity(this.mac);
      const ts = String(Math.floor(Date.now() / 1000));
      if (!full) return { type: "stb", action: "get_profile", JsHttpRequest: "1-xml", sn: id.sn, device_id: "", timestamp: ts };
      return {
        type: "stb", action: "get_profile", JsHttpRequest: "1-xml", hd: "1",
        ver: "ImageDescription: 0.2.18-r23-254; PORTAL version: 5.3.0; API Version: JS API version: 343; STB API version: 146; Player Engine version: 0x58c",
        num_banks: "2", sn: id.sn, stb_type: "MAG254", client_type: "STB", image_version: "218", video_out: "hdmi",
        device_id: id.deviceId, device_id2: id.deviceId2, signature: id.signature, auth_second_step: "1",
        hw_version: "2.6-IB-00", not_valid_token: "0",
        metrics: JSON.stringify({ type: "STB", model: "MAG254", mac: this.mac, sn: id.sn, uid: "", random: this.random || "" }),
        hw_version_2: id.hw2, timestamp: ts, api_signature: "262", prehash: id.prehash,
      };
    }
    async authorize(force = false) {
      if (this.token && !force) return;
      if (this.authing) return this.authing;
      this.authing = (async () => {
        const list = this.endpoint ? [this.endpoint].concat(portalEndpoints(this.p.portal).filter((e) => e !== this.endpoint)) : portalEndpoints(this.p.portal);
        const uaOrder = [this.uaIndex];
        for (let i = 0; i < UA_PROFILES.length; i++) if (!uaOrder.includes(i)) uaOrder.push(i);
        let last = null;
        for (const uaIdx of uaOrder) {
          this.uaIndex = uaIdx;
          let saw403OrUnreadable = false;
          for (const ep of list) {
            try {
              const hs = await this.handshakeOn(ep);
              this.endpoint = ep;
              this.token = hs.token;
              this.random = hs.random;
              let prof = null;
              for (const full of [true, false]) {
                try {
                  const { js } = await this.raw(ep, this.profileParams(full), this.token);
                  if (js && typeof js === "object") {
                    prof = js;
                    if (!(/error/i.test(str(js.msg)) && !js.play_token)) break;
                  }
                } catch (e) {
                  if (e.status === 401) break;
                }
              }
              if (prof && prof.status === 2 && /block/i.test(str(prof.msg))) throw new WebError("Portal reports this account blocked", 403);
              this.authorizedProfile = prof;
              if (this.transport === relayFetch) save("us-web-sess-" + this.key, { endpoint: ep, uaIndex: uaIdx });
              return;
            } catch (e) {
              last = e;
              if (e.status === 403 && /block/i.test(e.message)) throw e;
              if (e.status === 403 || e.status === 401 || e.status === 502) saw403OrUnreadable = true;
            }
          }
          if (!saw403OrUnreadable) break;
        }
        throw last || new WebError("Portal unreachable", 502);
      })();
      try {
        await this.authing;
      } finally {
        this.authing = null;
      }
    }
    async call(params) {
      await this.authorize();
      for (let attempt = 0; attempt < 2; attempt++) {
        let out;
        try {
          out = await this.raw(this.endpoint, params, this.token);
        } catch (e) {
          const transient = !e.status || e.status === 401 || e.status === 403 || e.status === 429 || e.status >= 500;
          if (transient && attempt === 0) {
            await new Promise((r) => setTimeout(r, 350));
            await this.authorize(true);
            continue;
          }
          throw e;
        }
        const bad = out.js == null || (typeof out.js === "string" && !out.js.trim());
        if (bad && attempt === 0) {
          await new Promise((r) => setTimeout(r, 350));
          await this.authorize(true);
          continue;
        }
        return out.js;
      }
      throw new WebError("Portal session expired", 401);
    }
    static rows(js) {
      if (Array.isArray(js)) return js.filter((x) => x && typeof x === "object");
      if (js && typeof js === "object") {
        for (const k of ["data", "items", "channels", "results"]) if (Array.isArray(js[k])) return js[k].filter((x) => x && typeof x === "object");
      }
      return [];
    }
    portalPrefix() {
      const ep = this.endpoint || portalEndpoints(this.p.portal)[0] || "";
      return ep.replace(/server\/load\.php$|portal\.php$/i, "");
    }
    /* Folders, pages, search and seasons ask the portal exactly the way the receiver
       does (client_mixin_catalogue.py / client_mixin_series.py), so portals answer
       the site the same way they answer Ultra Stalker. */
    async categoryRows(media, action) {
      for (const sortby of [false, true]) {
        const params = { type: media, action, JsHttpRequest: "1-xml" };
        if (sortby) params.sortby = "number";
        const js = await this.call(params);
        const rows = Stalker.rows(js);
        if (rows.length || Array.isArray(js)) return rows;
      }
      return [];
    }
    async categories(media) {
      const label = (r) => str(r.title || r.name || r.category_name || r.genre_name || r.label || r.alias);
      let rows = [];
      if (media === "itv") {
        rows = await this.categoryRows("itv", "get_genres");
        // Some portals answer get_genres with short routing labels (AR, AR, AR…); their real folders are in get_categories.
        const counts = {};
        rows.forEach((r) => { const k = label(r).toLowerCase(); if (k) counts[k] = (counts[k] || 0) + 1; });
        if (rows.length >= 8 && Object.entries(counts).some(([k, n]) => n >= 3 && k.length <= 4)) {
          const alt = await this.categoryRows("itv", "get_categories").catch(() => []);
          if (new Set(alt.map(label)).size > new Set(rows.map(label)).size) rows = alt;
        }
      } else {
        rows = await this.categoryRows(media, "get_categories");
        if (!rows.length) rows = await this.categoryRows(media, "get_genres");
      }
      let mapped = rows
        .map((r) => ({ id: str(r.id ?? r.category_id ?? r.genre_id), title: label(r), censored: String(r.censored ?? "") === "1" || r.censored === true }))
        .filter((r) => r.id !== "" && r.title);
      if (!mapped.length && !this._catRetry) {
        this._catRetry = true;
        try {
          await new Promise((r) => setTimeout(r, 400));
          await this.authorize(true);
          mapped = await this.categories(media);
        } catch (_) {}
        this._catRetry = false;
      }
      return mapped;
    }
    listParams(media, category, page) {
      const params = { type: media, action: "get_ordered_list", p: String(page), JsHttpRequest: "1-xml" };
      if (media === "itv") Object.assign(params, { genre: category, force_ch_link_check: "0" });
      else if (media === "vod") params.category = category;
      else Object.assign(params, { movie_id: "0", season_id: "0", episode_id: "0", category });
      return params;
    }
    async page(media, category, page, search) {
      let js, rows = [];
      for (const sortby of [false, true]) {
        const params = this.listParams(media, category, page);
        if (sortby) params.sortby = "number";
        if (search) params[search.key] = search.query;
        js = await this.call(params);
        rows = Stalker.rows(js);
        if (rows.length || search) break;
      }
      if (!rows.length && !search && page === 1 && !this._pageRetry) {
        this._pageRetry = true;
        try {
          await new Promise((r) => setTimeout(r, 380));
          await this.authorize(true);
          const retryRes = await this.page(media, category, page, search);
          this._pageRetry = false;
          if (retryRes && retryRes.rows && retryRes.rows.length) return retryRes;
        } catch (_) {
          this._pageRetry = false;
        }
      }
      const meta = js && typeof js === "object" && !Array.isArray(js) ? js : {};
      const total = Number(meta.total_items || meta.total || 0) || 0;
      const per = Number(meta.max_page_items || meta.page_size || rows.length || 1) || 1;
      return { rows, total, hasNext: rows.length > 0 && (total ? page * per < total : rows.length >= per) };
    }
    async categoryMatches(media, category, query, signal) {
      const key = JSON.stringify([media, category, query]);
      this.categoryQueries ||= new Map();
      const cached = this.categoryQueries.get(key);
      if (cached && cached.until > Date.now()) return cached.rows;
      const rows = await this.findCategoryMatches(media, category, query, signal);
      this.categoryQueries.delete(key);
      if (this.categoryQueries.size >= 8) this.categoryQueries.delete(this.categoryQueries.keys().next().value);
      this.categoryQueries.set(key, { rows, until: Date.now() + 120000 });
      return rows;
    }
    async findCategoryMatches(media, category, query, signal) {
      const cacheKey = media + "|" + category;
      this.categorySearchCache ||= new Map();
      const hit = this.categorySearchCache.get(cacheKey);
      if (hit && Date.now() < hit.until) return searchRows(hit.rows, query);
      // Portal dialects vary. Accept a native search only when its rows really match.
      for (const key of ["search", "search_str", "name"]) {
        signal?.throwIfAborted();
        const options = { key, query };
        const first = await this.page(media, category, 1, options).catch(() => null);
        if (!first?.rows.length || searchRows(first.rows, query).length !== first.rows.length) continue;
        const result = await catalogueRows((page) => this.page(media, category, page, options), signal, first);
        if (searchRows(result, query).length === result.length) return result;
      }
      const rows = await catalogueRows((page) => this.page(media, category, page), signal);
      this.categorySearchCache.delete(cacheKey);
      if (this.categorySearchCache.size >= 4) this.categorySearchCache.delete(this.categorySearchCache.keys().next().value);
      this.categorySearchCache.set(cacheKey, { rows, until: Date.now() + 120000 });
      return searchRows(rows, query);
    }
    async search(media, q) {
      // Like the receiver: the first search key that gets rows is used, then every row is checked against the words.
      const ident = (r) => str(r.id || r.series_id || r.movie_id || r.cmd || r.name);
      let key = null, first = null;
      for (const k of ["search", "search_str", "name"]) {
        try {
          const params = this.listParams(media, "*", 1);
          params[k] = q;
          const js = await this.call(params);
          if (Stalker.rows(js).length) {
            key = k;
            first = js;
            break;
          }
        } catch (_) {}
      }
      if (!key) return [];
      const needle = str(q).toLowerCase(), words = normTitle(q).split(" ").filter(Boolean);
      const out = [], seen = new Set();
      let js = first;
      for (let p = 1; p <= 4; p++) {
        if (p > 1) {
          const params = this.listParams(media, "*", p);
          params[key] = q;
          try {
            js = await this.call(params);
          } catch (_) {
            break;
          }
        }
        const rows = Stalker.rows(js);
        let fresh = 0;
        for (const r of rows) {
          const k = ident(r);
          if (seen.has(k)) continue;
          seen.add(k);
          fresh++;
          const hay = str(r.name || r.title) + " " + str(r.o_name) + " " + str(r.description || r.descr);
          const norm = normTitle(hay);
          if (hay.toLowerCase().includes(needle) || words.every((w) => norm.includes(w))) out.push(r);
        }
        const total = Number((js && js.total_items) || 0), per = Number((js && js.max_page_items) || rows.length || 1);
        if (!rows.length || !fresh || (total && seen.size >= total) || (!total && rows.length < per)) break;
      }
      return out;
    }
    seriesId(item) {
      return item.series_id || item.id || item.movie_id;
    }
    static rowIdentity(row, index) {
      const ep = row.episode_id || row.episode;
      if (!empty(ep)) return "episode|" + str(row.season || row.season_number || row.season_id) + "|" + str(ep) + "|" + str(row.id);
      const n = Stalker.seasonNumber(row, "");
      if (!empty(n)) return "season|" + str(n);
      if (!empty(row.season_id)) return "season_id|" + str(row.season_id);
      if (!empty(row.id)) return "id|" + str(row.id);
      return "row|" + str(row.name || row.title) + "|" + index;
    }
    static mergeRows(...lists) {
      const merged = new Map();
      for (const list of lists) {
        (list || []).forEach((row, i) => {
          if (!row || typeof row !== "object") return;
          const k = Stalker.rowIdentity(row, i);
          const prev = merged.get(k);
          if (!prev) merged.set(k, Object.assign({}, row));
          else for (const [f, v] of Object.entries(row)) if (!(v == null || v === "" || (Array.isArray(v) && !v.length))) prev[f] = v;
        });
      }
      return [...merged.values()];
    }
    static suspicious(rows) {
      if (!rows.length) return true;
      if (rows.some((r) => r.episode_id || r.episode)) return false;
      const nums = [];
      rows.forEach((r, i) => {
        let t = str(Stalker.seasonNumber(r, i + 1));
        if (t.includes(":")) t = t.split(":").pop();
        const n = parseInt(t, 10);
        if (Number.isFinite(n)) nums.push(n);
      });
      if (!nums.length) return false;
      const u = [...new Set(nums)].sort((a, b) => a - b);
      if (u[0] > 1) return true;
      return u.length !== u[u.length - 1] - u[0] + 1;
    }
    async seriesRowsPage(seriesId, page) {
      const params = { type: "series", action: "get_ordered_list", movie_id: String(seriesId), season_id: "0", episode_id: "0", JsHttpRequest: "1-xml" };
      if (page != null) Object.assign(params, { p: String(page), page: String(page) });
      const js = await this.call(params);
      const rows = Stalker.rows(js);
      const total = Number((js && js.total_items) || 0) || 0;
      const per = Number((js && js.max_page_items) || 0) || 0;
      return { rows, total, per };
    }
    async seriesRowsOnce(seriesId, page) {
      return (await this.seriesRowsPage(seriesId, page)).rows;
    }
    async seriesRows(seriesId) {
      const first = await this.seriesRowsPage(seriesId);
      const fresh = first.rows;
      let total = first.total;
      let per = first.per || fresh.length || 0;
      let combined = Stalker.mergeRows(fresh);
      const hasMorePages = (total > combined.length) || (!total && per >= 10 && fresh.length >= per);
      const isSuspicious = Stalker.suspicious(fresh);
      if (hasMorePages || isSuspicious) {
        if (isSuspicious && !hasMorePages) {
          try {
            combined = Stalker.mergeRows(combined, await this.seriesRowsOnce(seriesId));
          } catch (_) {}
        }
        let seen = combined.length;
        const maxPages = total > 0 && per > 0 ? Math.min(Math.ceil(total / per) + 1, 25) : 15;
        // Start from page 1 if suspicious (some portals differ between no p and p=1), otherwise page 2
        const startPage = isSuspicious ? 1 : 2;
        for (let page = startPage; page <= maxPages; page++) {
          let res;
          try {
            res = await this.seriesRowsPage(seriesId, page);
          } catch (_) {
            break;
          }
          const rows = res.rows;
          if (res.total > total) total = res.total;
          if (res.per > per) per = res.per;
          if (!rows.length) break;
          const merged = Stalker.mergeRows(combined, rows);
          if (merged.length <= seen) {
            if (page === 1) continue;
            break;
          }
          combined = merged;
          seen = combined.length;
          if (total > 0 && seen >= total) break;
          if (!total && per > 0 && rows.length < per && !Stalker.suspicious(combined)) break;
        }
      }
      // Seasons carry their episode list; rows without one are other titles some portals add to later pages.
      if (combined.some((r) => Array.isArray(r.series) && r.series.length)) {
        combined = combined.filter((r) => (Array.isArray(r.series) && r.series.length) || (Array.isArray(r.episodes) && r.episodes.length) || str(r.id).includes(":"));
      }
      return combined;
    }
    static seasonNumber(season, fallback) {
      const entries = Array.isArray(season.episodes) ? season.episodes : season.series;
      const episodeNumbers = new Set((Array.isArray(entries) ? entries : [])
        .map((episode) => numericSeason(episode?.season ?? episode?.season_number)).filter((number) => number !== undefined));
      if (episodeNumbers.size === 1) return episodeNumbers.values().next().value;
      const sid = str(season.season_id || season.id);
      const suffix = sid.includes(":") ? numericSeason(sid.split(":").pop()) : undefined;
      return numericSeason(season.season ?? season.season_number) ?? suffix ?? fallback;
    }
    async seasons(series) {
      const sid = this.seriesId(series);
      if (empty(sid)) return [];
      const rows = await this.seriesRows(sid);
      let result = rows.map((row, i) => {
        const s = Object.assign({}, row);
        const number = Stalker.seasonNumber(s, s.episode || s.episode_id ? 1 : i + 1);
        const id = s.id || s.season_id || sid + ":" + number;
        Object.assign(s, { id, season_id: id, season: number, parent_series_id: sid });
        if (!s.name) s.name = "Season " + number;
        return s;
      });
      if (result.length && !result.some((x) => Array.isArray(x.series)) && result.some((x) => x.episode || x.episode_id)) {
        const groups = new Map();
        for (const ep of result) {
          const n = String(ep.season);
          if (!groups.has(n)) groups.set(n, []);
          groups.get(n).push(ep);
        }
        result = [...groups].map(([n, eps]) => ({ id: sid + ":" + n, season_id: sid + ":" + n, season: n, name: "Season " + n, episodes: eps, parent_series_id: sid }));
      }
      return result;
    }
    episodes(series, season) {
      const sid = this.seriesId(series);
      const seasonId = season.id || season.season_id || sid + ":1";
      const number = Stalker.seasonNumber(season, 1);
      const values = Array.isArray(season.episodes) && season.episodes.length ? season.episodes : season.series;
      if (!Array.isArray(values)) return [];
      const command = season.cmd || season.command || season.url || "";
      return values.map((v, i) => {
        let ep, epId;
        if (v && typeof v === "object") {
          ep = Object.assign({}, v);
          epId = ep.episode_id || ep.episode || ep.number || ep.episode_num || ep.episode_number || ep.id || i + 1;
          if (!ep.cmd) ep.cmd = command;
        } else {
          epId = v;
          ep = { cmd: command };
        }
        const episodeNumber = Number(ep.episode_num || ep.episode_number || ep.episode || ep.number || epId) || i + 1;
        Object.assign(ep, { id: epId, episode_id: epId, episode: episodeNumber, number: episodeNumber, season: number, season_id: seasonId, stream_id: seasonId, movie_id: sid });
        if (!ep.name) ep.name = "Episode " + epId;
        for (const k of ["description", "actors", "director", "genres_str", "rating_imdb", "year", "screenshot_uri", "cover", "poster", "backdrop"]) {
          if (empty(ep[k]) && !empty(season[k])) ep[k] = season[k];
        }
        return ep;
      });
    }
    static stripWrapper(v) {
      let t = str(v).replace(/^["']|["']$/g, "");
      if (!t) return "";
      const parts = t.split(" ");
      if (parts.length > 1 && ["ffmpeg", "auto"].includes(parts[0].toLowerCase())) t = parts.slice(1).join(" ").trim();
      const m = t.match(/(https?|rtmp|rtsp|udp|rtp):\/\/\S+/i);
      if (m) t = m[0];
      return t.replace(/^["']|["']$/g, "");
    }
    cleanLive(v) {
      let t = Stalker.stripWrapper(v).replace(/%mac%/gi, this.mac);
      try {
        const u = new URL(t);
        if (!/^(https?|rtmp|rtsp|udp|rtp):$/i.test(u.protocol)) return "";
        if (["localhost", "127.0.0.1", "::1"].includes(u.hostname.toLowerCase()) || t.toLowerCase().includes("///")) return "";
        return t;
      } catch (_) {
        return "";
      }
    }
    static flag(v) {
      return ["1", "true", "yes", "on"].includes(String(v).trim().toLowerCase());
    }
    async vodMediaCommand(item, media) {
      const command = str(item.cmd || item.command || item.url);
      if (!command.startsWith("/media/")) return command;
      const sid = item.stream_id || item.season_id || item.id || item.movie_id;
      if (empty(sid)) return command;
      try {
        const rows = Stalker.rows(await this.call({ type: media === "vod" ? "vod" : "series", action: "get_ordered_list", movie_id: String(sid), season_id: "0", episode_id: "0", category: "1", sortby: "", p: "1", JsHttpRequest: "1-xml" }));
        const mid = rows[0] && rows[0].id;
        if (!empty(mid)) {
          const last = (command.split("?")[0].split("/").pop() || "");
          const ext = last.includes(".") ? "." + last.split(".").pop() : "";
          return "/media/file_" + mid + ext;
        }
      } catch (_) {}
      return command;
    }
    async link(row, media, seriesNumber) {
      let raw = str(row.cmd || row.command || row.url);
      if (media !== "itv") raw = await this.vodMediaCommand(row, media);
      raw = raw.replace(/^["']|["']$/g, "");
      if (!raw) throw new WebError("This item has no stream", 404);
      if (media === "itv") {
        const meta = ["use_http_tmp_link", "use_load_balancing", "disable_ad"].some((k) => k in row);
        const force = Stalker.flag(row.force_ch_link_check);
        const low = raw.toLowerCase();
        const dynamicUrl = low.includes("play_token") || low.includes("/play/") || low.includes("live.php") || low.includes("localhost") || low.includes("127.0.0.1") || low.includes("///") || low.includes("/ch/") || !low.includes("http");
        const needs = dynamicUrl || (meta ? Stalker.flag(row.use_http_tmp_link) || Stalker.flag(row.use_load_balancing) || force : force);
        const direct = this.cleanLive(raw);
        if (!needs && direct) return direct;
        const js = await this.call({ type: "itv", action: "create_link", cmd: raw, series: "0", forced_storage: "0", disable_ad: Stalker.flag(row.disable_ad) ? "1" : "0", download: "0", force_ch_link_check: force ? "1" : "0", JsHttpRequest: "1-xml" });
        const value = js && typeof js === "object" ? js.cmd || js.url || js.link : js;
        const clean = this.cleanLive(value);
        if (clean) return clean;
        if (direct) return direct;
        throw new WebError("Portal did not return a playable link", 502);
      }
      const directFallback = Stalker.stripWrapper(raw);
      const directOk = /^(https?|rtmp|rtsp):\/\//i.test(directFallback) && !/localhost|\/\/\//i.test(raw);
      const js = await this.call({ type: "vod", action: "create_link", cmd: raw, series: empty(seriesNumber) ? "" : String(seriesNumber), forced_storage: "", disable_ad: "0", download: "0", force_ch_link_check: "0", JsHttpRequest: "1-xml" });
      const value = js && typeof js === "object" ? js.cmd || js.url || js.link : js;
      const clean = Stalker.stripWrapper(value);
      if (/^(https?|rtmp|rtsp|udp|rtp):\/\//i.test(clean)) return clean;
      if (directOk) return directFallback;
      throw new WebError("Portal did not return a playable link", 502);
    }
    /* How to get this item's stream, for the relay's /play tickets: the relay asks the
       portal for a fresh link every time a player opens it (see worker/src/index.js). */
    async ticket(row, media, seriesNumber, altSeries) {
      await this.authorize();
      let raw = str(row.cmd || row.command || row.url);
      if (media !== "itv") raw = await this.vodMediaCommand(row, media);
      raw = raw.replace(/^["']|["']$/g, "");
      if (!raw) throw new WebError("This item has no stream", 404);
      const fullHdrs = this.headers("");
      const streamHeaders = { "User-Agent": fullHdrs["User-Agent"], "X-User-Agent": fullHdrs["X-User-Agent"], Cookie: fullHdrs.Cookie };
      if (fullHdrs.Referer) streamHeaders.Referer = fullHdrs.Referer;
      const base = {
        mode: "stalker", endpoint: this.endpoint, headers: fullHdrs, token: this.token, mac: this.mac,
        handshake: { type: "stb", action: "handshake", token: "", JsHttpRequest: "1-xml" },
        profile: this.profileParams(true),
        accountInfo: { type: "account_info", action: "get_main_info", JsHttpRequest: "1-xml" },
        streamHeaders,
      };
      if (media === "itv") {
        const meta = ["use_http_tmp_link", "use_load_balancing", "disable_ad"].some((k) => k in row);
        const force = Stalker.flag(row.force_ch_link_check);
        const low = raw.toLowerCase();
        const dynamicUrl = low.includes("play_token") || low.includes("/play/") || low.includes("live.php") || low.includes("localhost") || low.includes("127.0.0.1") || low.includes("///") || low.includes("/ch/") || !low.includes("http");
        const needs = dynamicUrl || (meta ? Stalker.flag(row.use_http_tmp_link) || Stalker.flag(row.use_load_balancing) || force : force);
        const direct = this.cleanLive(raw);
        if (!needs && direct) return { mode: "direct", u: direct, h: streamHeaders, ext: /\.m3u8/i.test(direct) ? "m3u8" : "ts" };
        return Object.assign(base, {
          create: { type: "itv", action: "create_link", cmd: raw, series: "0", forced_storage: "0", disable_ad: Stalker.flag(row.disable_ad) ? "1" : "0", download: "0", force_ch_link_check: force ? "1" : "0", JsHttpRequest: "1-xml" },
          fallback: direct, ext: /m3u8/i.test(raw) ? "m3u8" : "ts",
        });
      }
      const directFallback = Stalker.stripWrapper(raw);
      const directOk = /^(https?|rtmp|rtsp):\/\//i.test(directFallback) && !/localhost|\/\/\//i.test(raw);
      const extm = (raw.split("?")[0].match(/\.(mp4|mkv|avi|m4v|mov|ts|m3u8|mpg)$/i) || [])[1];
      return Object.assign(base, {
        create: { type: "vod", action: "create_link", cmd: raw, series: empty(seriesNumber) ? "" : String(seriesNumber), forced_storage: "", disable_ad: "0", download: "0", force_ch_link_check: "0", JsHttpRequest: "1-xml" },
        altSeries: empty(altSeries) || String(altSeries) === String(seriesNumber) ? undefined : String(altSeries),
        fallback: directOk ? directFallback : "", ext: extm && extm.toLowerCase() !== "mpg" ? extm.toLowerCase() : "mp4",
      });
    }
    async accountInfo(accept = () => true) {
      let first = null;
      for (const type of ["account_info", "account"]) {
        try {
          const js = await this.call({ type, action: "get_main_info", JsHttpRequest: "1-xml" });
          if (js && typeof js === "object") {
            first ||= js;
            if (accept(js)) return js;
          }
        } catch (_) {}
      }
      return first;
    }
    art(row, media) {
      const base = this.portalPrefix() || this.p.portal;
      const pick = (...keys) => keys.map((k) => row[k]).find((v) => !empty(v) && String(v) !== "0");
      if (media === "itv") {
        let logo = str(pick("logo", "logo_url", "picon"));
        if (logo && !/^(https?:)?\//i.test(logo) && !logo.includes("/")) logo = "misc/logos/320/" + logo;
        return logo ? imageUrl(logo, base) : "";
      }
      const v = str(pick("screenshot_uri", "cover_big", "cover", "poster", "poster_url", "logo"));
      return v ? imageUrl(v, base) : "";
    }
  }

  /* --------------------------------------------------------- Xtream / M3U */
  function xtreamCreds(portal) {
    try {
      const u = new URL(portal);
      const user = u.searchParams.get("username"), pass = u.searchParams.get("password");
      if (!user || !pass) return null;
      const path = u.pathname.replace(/\/(get|player_api)\.php$/i, "").replace(/\/+$/, "");
      return { base: u.origin + path, user, pass };
    } catch (_) {
      return null;
    }
  }
  function xtreamPlaylist(host, user, pass) {
    const h = str(host).replace(/\/+$/, "");
    if (!h || !user || !pass) return "";
    return h + "/get.php?" + new URLSearchParams({ username: user, password: pass, type: "m3u_plus", output: "ts" }).toString();
  }
  const cleanTitle = (v) => str(v).replace(/\s+/g, " ");

  class Xtream {
    constructor(profile, transport = relayFetch) {
      this.p = profile;
      this.transport = transport;
      this.c = xtreamCreds(profile.portal);
      if (!this.c) throw new WebError("Xtream details are incomplete", 400);
      this.cache = new Map();
      this.groups = {};
      this.seriesInfoCache = new Map();
    }
    async api(action, extra = {}, key, ua) {
      const k = key || action + JSON.stringify(extra);
      if (this.cache.has(k)) return this.cache.get(k);
      const q = new URLSearchParams(Object.assign({ username: this.c.user, password: this.c.pass }, action ? { action } : {}, extra));
      const url = this.c.base + "/player_api.php?" + q.toString();
      const hdr = { "User-Agent": ua || this.ua || "VLC/3.0.20 LibVLC/3.0.20" };
      let js, lastErr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await this.transport(url, hdr, { timeout: 45000 });
          const text = await res.text();
          if (this.transport !== relayFetch && !res.ok) throw new WebError("Server answered " + res.status, res.status);
          const parsed = parseJsonText(text);
          if (parsed === undefined) throw new WebError(res.ok ? "Server sent an unreadable answer" : "Server answered " + res.status, 502);
          js = parsed;
          const nonEmpty = Array.isArray(js) ? js.length > 0 : (js && typeof js === "object" && Object.keys(js).length > 0);
          if (nonEmpty || !action || attempt === 1) break;
        } catch (e) {
          lastErr = e;
          if (attempt === 1) throw e;
        }
        await new Promise((r) => setTimeout(r, 450));
      }
      if (js === undefined && lastErr) throw lastErr;
      const shouldCache = action && !/info$/.test(action) && (Array.isArray(js) ? js.length > 0 : (js && typeof js === "object" && Object.keys(js).length > 0));
      if (shouldCache) this.cache.set(k, js);
      return js;
    }
    streamUrl(kind, sid, ext) {
      const u = encodeURIComponent(this.c.user), p = encodeURIComponent(this.c.pass);
      if (kind === "itv") {
        const isIOS = typeof navigator !== "undefined" && (/iPhone|iPad|iPod/i.test(navigator.userAgent || "") || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
        return `${this.c.base}/live/${u}/${p}/${sid}.${ext || (isIOS ? "m3u8" : "ts")}`;
      }
      if (kind === "vod") return `${this.c.base}/movie/${u}/${p}/${sid}.${ext || "mp4"}`;
      return `${this.c.base}/series/${u}/${p}/${sid}.${ext || "mp4"}`;
    }
    /* Some panels answer with an object keyed by id instead of a list. */
    static asRows(js) {
      if (Array.isArray(js)) return js.filter((r) => r && typeof r === "object");
      if (js && typeof js === "object" && !js.user_info) {
        const vals = Object.values(js).filter((r) => r && typeof r === "object" && !Array.isArray(r));
        if (vals.length && vals.every((r) => "category_id" in r || "stream_id" in r || "series_id" in r)) return vals;
      }
      return [];
    }
    async categories(media) {
      const action = { itv: "get_live_categories", vod: "get_vod_categories", series: "get_series_categories" }[media];
      let out = [], lastErr = null;
      // Many panels only answer known player apps: try a few identities before giving up.
      for (const ua of [this.ua || "VLC/3.0.20 LibVLC/3.0.20", "IPTVSmartersPlayer", "okhttp/4.9.3", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"]) {
        try {
          const js = await this.api(action, {}, action + "|" + ua, ua);
          out = Xtream.asRows(js).map((r) => ({ id: str(r.category_id), title: str(r.category_name) || "Other" }));
          if (out.length) {
            this.ua = ua;
            break;
          }
        } catch (e) {
          lastErr = e;
        }
      }
      if (!out.length) {
        // Why is it empty? Ask for the account itself.
        let info = null;
        try {
          info = await this.api("", {}, "account|" + (this.ua || ""));
        } catch (e) {
          lastErr = lastErr || e;
        }
        const ui = info && info.user_info;
        if (ui && (String(ui.auth) === "0" || ui.auth === false)) throw new WebError("The server refused this login (wrong details, an expired line, or it does not accept web connections)", 401);
        if (ui && ui.status && !/^active$/i.test(String(ui.status))) throw new WebError("This line is " + String(ui.status).toLowerCase() + (ui.exp_date ? " (ended " + new Date(Number(ui.exp_date) * 1000).toLocaleDateString() + ")" : ""), 403);
        // Last way in: the same line's M3U playlist.
        try {
          const m = new M3U(Object.assign({}, this.p, { portal: xtreamPlaylist(this.c.base, this.c.user, this.c.pass), playlist_mode: "m3u" }));
          const cats = await m.categories(media);
          if (cats.length) {
            CLIENTS.set(accountId(this.p), m);
            return cats;
          }
        } catch (e) {
          lastErr = lastErr || e;
        }
        if (!ui && lastErr) throw lastErr;
      }
      this.groups[media] = new Map(out.map((r) => [r.id, r.title]));
      return out;
    }
    normalise(media, rows, cid) {
      const groups = this.groups[media] || new Map();
      return Xtream.asRows(rows).map((row, pos) => {
        const c = str(row.category_id || cid);
        const group = groups.get(c) || str(row.category_name) || "Other";
        if (media === "itv") {
          const sid = row.stream_id, name = str(row.name) || "Channel", icon = str(row.stream_icon);
          const url = this.streamUrl("itv", sid, "ts");
          return { id: "xt-live-" + sid, ch_id: "xt-live-" + sid, stream_id: sid, name, title: name, number: row.num || pos + 1, cmd: url, url, logo: icon, logo_url: icon, picon: icon, stream_icon: icon, genre: group, category: group, category_id: group, _xtream_category_id: c, tvg_id: str(row.epg_channel_id), epg_channel_id: str(row.epg_channel_id), _xtream: true, _xtream_kind: "itv" };
        }
        if (media === "vod") {
          const sid = row.stream_id, rawName = str(row.name) || "Movie", ext = str(row.container_extension) || "mp4";
          const cover = str(row.cover_big || row.movie_image || row.cover_tmdb || row.stream_icon || row.cover);
          let bd = row.backdrop_path || row.backdrop || "";
          if (Array.isArray(bd)) bd = bd[0] || "";
          const url = this.streamUrl("vod", sid, ext);
          return { added: row.added || "", id: "xt-vod-" + sid, movie_id: "xt-vod-" + sid, stream_id: sid, name: cleanTitle(rawName), title: cleanTitle(rawName), _raw_name: rawName, cmd: url, url, logo: cover, logo_url: cover, cover, cover_url: cover, poster: cover, poster_url: cover, backdrop: str(bd), backdrop_url: str(bd), genre: group, category: group, category_id: group, _xtream_category_id: c, rating: row.rating || row.rating_5based || "", rating_imdb: row.rating_imdb || row.rating || "", year: row.year || row.releaseDate || row.release_date || "", tmdb_id: row.tmdb_id || row.tmdb || "", imdb_id: row.imdb_id || "", plot: row.plot || row.description || "", container_extension: ext, _xtream: true, _xtream_kind: "vod" };
        }
        const sid = row.series_id, rawName = str(row.name) || "Series";
        const cover = str(row.cover_tmdb || row.cover_big || row.cover || row.stream_icon || row.movie_image);
        let bd = row.backdrop_path || row.backdrop || "";
        if (Array.isArray(bd)) bd = bd[0] || "";
        return { added: row.last_modified || row.added || "", id: "xt-series-" + sid, series_id: str(sid), movie_id: "xt-series-" + sid, name: cleanTitle(rawName), title: cleanTitle(rawName), _raw_name: rawName, genre: group, category: group, category_id: group, _xtream_category_id: c, logo: cover, cover, cover_url: cover, poster: cover, poster_url: cover, backdrop: str(bd), backdrop_url: str(bd), rating: row.rating || row.rating_5based || "", rating_imdb: row.rating_imdb || row.rating || "", year: row.year || row.releaseDate || row.release_date || "", tmdb_id: row.tmdb_id || row.tmdb || "", imdb_id: row.imdb_id || "", plot: row.plot || "", season_count: suppliedSeasonCount(row), _m3u_series: true, _xtream: true, _xtream_kind: "series" };
      });
    }
    async list(media, category) {
      if (!this.groups[media]) await this.categories(media).catch(() => []);
      const action = { itv: "get_live_streams", vod: "get_vod_streams", series: "get_series" }[media];
      const extra = category && category !== "*" ? { category_id: category } : {};
      const key = "list:" + media + ":" + (extra.category_id || "*");
      if (this.cache.has(key)) return this.cache.get(key);
      let rows = this.normalise(media, await this.api(action, extra, "raw:" + key), extra.category_id);
      if (!rows.length) {
        this.cache.delete("raw:" + key);
        await new Promise((r) => setTimeout(r, 450));
        try {
          rows = this.normalise(media, await this.api(action, extra, "raw:" + key), extra.category_id);
        } catch (_) {}
      }
      if (rows.length) this.cache.set(key, rows);
      return rows;
    }
    async page(media, category, page) {
      const rows = await this.list(media, category);
      const start = (page - 1) * PAGE;
      return { rows: rows.slice(start, start + PAGE), total: rows.length, hasNext: start + PAGE < rows.length };
    }
    async search(media, q) {
      const rows = await this.list(media, "*");
      return searchRows(rows, q);
    }
    seriesInfo(series) {
      const id = String(series.series_id || str(series.id).replace(/^xt-series-/, ""));
      const cached = this.seriesInfoCache.get(id);
      if (cached && cached.until > Date.now()) return cached.request;
      if (this.seriesInfoCache.size >= 32) this.seriesInfoCache.delete(this.seriesInfoCache.keys().next().value);
      const record = { until: Infinity };
      record.request = this.api("get_series_info", { series_id: id }).then(data => {
        record.until = Date.now() + (data?.episodes ? 60000 : 5000);
        return data;
      }).catch(error => {
        if (this.seriesInfoCache.get(id) === record) this.seriesInfoCache.delete(id);
        throw error;
      });
      this.seriesInfoCache.set(id, record);
      return record.request;
    }
    async seasons(series) {
      const info = await this.seriesInfo(series);
      const eps = (info && info.episodes) || {};
      let list = {};
      if (Array.isArray(eps)) {
        eps.forEach((entry, idx) => {
          if (Array.isArray(entry)) {
            if (!entry.length) return;
            const sn = String((entry[0] && (entry[0].season ?? entry[0].season_num)) ?? (idx + 1));
            list[sn] = (list[sn] || []).concat(entry);
          } else if (entry && typeof entry === "object") {
            const sn = String(entry.season ?? entry.season_num ?? 1);
            if (!list[sn]) list[sn] = [];
            list[sn].push(entry);
          }
        });
      } else if (eps && typeof eps === "object") {
        list = eps;
      }
      const sid = str(series.series_id || series.id);
      const meta = new Map(((info && info.seasons) || []).map((s) => [String(s.season_number), s]));
      return Object.keys(list)
        .sort((a, b) => Number(a) - Number(b))
        .map((n) => {
          const episodes = (list[n] || []).map((e) => {
            const eid = e.id, num = Number(e.episode_num || 0) || 0, ext = str(e.container_extension) || "mp4";
            const url = this.streamUrl("series", eid, ext);
            const inf = e.info || {};
            return { id: "xt-ep-" + eid, episode_id: str(eid), episode: num, number: num, episode_num: num, season: Number(n) || n, season_id: String(n), series_id: sid, movie_id: "xt-series-" + sid, name: str(e.title) || "Episode " + num, title: str(e.title) || "Episode " + num, cmd: url, url, container_extension: ext, plot: str(inf.plot), cover: str(inf.movie_image), _xtream: true, _xtream_kind: "episode" };
          });
          const m = meta.get(String(n)) || {};
          return { id: "xs-" + sid + "-" + n, season_id: String(n), season: Number(n) || n, name: str(m.name) || "Season " + n, episodes, cover: str(m.cover_big || m.cover), air_date: m.air_date };
        });
    }
    episodes(series, season) {
      return Array.isArray(season.episodes) ? season.episodes : [];
    }
    async link(row) {
      const u = str(row.url || row.cmd);
      if (!u) throw new WebError("This item has no stream", 404);
      return u;
    }
    art(row, media) {
      return imageUrl(media === "itv" ? row.stream_icon || row.logo : row.cover || row.poster || row.logo, this.c.base);
    }
    async details(entry) {
      const row = entry.item;
      if (entry.media === "vod") {
        const js = await this.api("get_vod_info", { vod_id: String(row.stream_id) }).catch(() => null);
        const inf = (js && js.info) || {};
        let bd = inf.backdrop_path || row.backdrop || "";
        if (Array.isArray(bd)) bd = bd[0] || "";
        return {
          overview: str(inf.plot || inf.description || row.plot), genres: splitGenres(inf.genre || row.genre_str),
          year: yearOf(inf.releasedate || inf.release_date || row.year), rating: num(inf.rating || row.rating),
          runtime: inf.duration_secs ? Math.round(Number(inf.duration_secs) / 60) : parseInt(inf.episode_run_time || inf.runtime || 0, 10) || "",
          backdrop: str(bd), poster: str(inf.movie_image || inf.cover_big), identity: desktopProviderIdentity(inf),
        };
      }
      const js = await this.seriesInfo(row).catch(() => null);
      const inf = (js && js.info) || {};
      let bd = inf.backdrop_path || row.backdrop || "";
      if (Array.isArray(bd)) bd = bd[0] || "";
      return { overview: str(inf.plot || row.plot), genres: splitGenres(inf.genre), year: yearOf(inf.releaseDate || inf.release_date || row.year), rating: num(inf.rating || row.rating), runtime: parseInt(inf.episode_run_time || 0, 10) || "", backdrop: str(bd), poster: str(inf.cover), identity: desktopProviderIdentity(inf) };
    }
  }

  const EP = [/\bS(\d{1,2})\s*E(\d{1,3})\b/i, /\b(\d{1,2})x(\d{1,3})\b/i, /\bseason[\s._-]*(\d{1,2}).{0,12}episode[\s._-]*(\d{1,3})\b/i];
  const EP_CLEAN = [/[\s._-]*\bS\d{1,2}\s*E\d{1,3}\b.*$/i, /[\s._-]*\b\d{1,2}x\d{1,3}\b.*$/i, /[\s._-]*\bseason[\s._-]*\d{1,2}.{0,12}episode[\s._-]*\d{1,3}\b.*$/i];
  function wordMatcher(words) {
    const latin = words.filter((w) => /^[\x00-\x7f]+$/.test(w)).map((w) => w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const other = words.filter((w) => !/^[\x00-\x7f]+$/.test(w));
    const rx = latin.length ? new RegExp("(?<![\\p{L}])(?:" + latin.join("|") + ")(?![\\p{L}])", "u") : null;
    return (g) => (rx && rx.test(g)) || other.some((w) => g.includes(w));
  }
  const isSeriesGroup = wordMatcher(["series", "tv series", "shows", "show", "مسلسل", "مسلسلات", "دراما"]);
  const isMovieGroup = wordMatcher(["movie", "movies", "vod", "film", "films", "cinema", "افلام", "أفلام", "فيلم"]);
  const isLiveGroup = wordMatcher(["live", "channel", "channels", "قنوات", "قناة", "sports", "news", "bein", "osn"]);
  function episodeNumbers(name) {
    const text = String(name || "").replace(/(?<![\w])24\s*[x/]\s*(?:7|365)(?![\d])/gi, " ");
    for (const rx of EP) {
      const m = text.match(rx);
      if (m) return [parseInt(m[1], 10), parseInt(m[2], 10)];
    }
    return null;
  }
  function seriesBase(name) {
    const t = str(name);
    for (const rx of EP_CLEAN) {
      const c = t.replace(rx, "").replace(/^[ ._\-|]+|[ ._\-|]+$/g, "");
      if (c && c !== t) return c;
    }
    return t;
  }
  function m3uKind(group, name, url) {
    const g = String(group || "").toLowerCase();
    if (episodeNumbers(name)) return "series";
    if (isSeriesGroup(g)) return "series";
    if (isMovieGroup(g)) return "vod";
    if (isLiveGroup(g)) return "itv";
    let path = "";
    try {
      path = new URL(url).pathname.toLowerCase();
    } catch (_) {}
    return /\.(mp4|mkv|avi|mov|wmv|m4v)$/.test(path) ? "vod" : "itv";
  }
  function attrMap(info) {
    const attrs = {};
    const text = String(info || "");
    for (const m of text.matchAll(/([\w-]+)=(?:"([^"]*)"|'([^']*)')/g)) attrs[m[1].toLowerCase()] = m[2] !== undefined && m[2] !== "" ? m[2] : m[3] || "";
    for (const m of text.matchAll(/([\w-]+)=([^"'\s,]+)/g)) if (!(m[1].toLowerCase() in attrs)) attrs[m[1].toLowerCase()] = m[2];
    return attrs;
  }
  const slugId = (...parts) => H.sha1(parts.map((x) => (x == null ? "" : String(x))).join("|")).slice(0, 20);

  class M3U {
    constructor(profile) {
      this.p = profile;
      this.data = null;
      this.loading = null;
    }
    async load() {
      if (this.data) return this.data;
      if (this.loading) return this.loading;
      this.loading = (async () => {
        if (str(this.p.portal).toLowerCase().startsWith("file://")) throw new WebError("This playlist is a file on the receiver", 400);
        const res = await relayFetch(this.p.portal, { "User-Agent": "VLC/3.0.20 LibVLC/3.0.20" }, { timeout: 90000 });
        if (!res.ok) throw new WebError("Playlist answered " + res.status, 502);
        const text = await res.text();
        if (!/#EXTM3U|#EXTINF/i.test(text.slice(0, 4096))) throw new WebError("This address is not an M3U playlist", 400);
        this.data = this.parse(text);
        return this.data;
      })();
      try {
        return await this.loading;
      } finally {
        this.loading = null;
      }
    }
    parse(text) {
      const live = [], movies = [], groups = new Map();
      let pending = null;
      for (let line of text.split(/\r?\n/)) {
        line = line.trim();
        if (!line) continue;
        if (/^#EXTINF/i.test(line)) {
          const body = line.slice(line.indexOf(":") + 1);
          let quote = "", split = -1;
          for (let i = 0; i < body.length; i++) {
            const ch = body[i];
            if (ch === '"' || ch === "'") {
              if (!quote) quote = ch;
              else if (ch === quote) quote = "";
            } else if (ch === "," && !quote) {
              split = i;
              break;
            }
          }
          const left = split < 0 ? body : body.slice(0, split);
          const title = split < 0 ? "" : body.slice(split + 1);
          const a = attrMap(left);
          pending = {
            name: str(a["tvg-name"] || a.tvg_name || title || "Untitled"),
            group: str(a["group-title"] || a.group_title || a.group || "Other") || "Other",
            logo: str(a["tvg-logo"] || a.tvg_logo || a.logo || a.icon || a["channel-logo"]),
            tvg_id: str(a["tvg-id"] || a.tvg_id),
          };
          continue;
        }
        if (line.startsWith("#")) {
          if (pending && /^#EXTGRP:/i.test(line)) {
            const g = str(line.split(":").slice(1).join(":"));
            if (g && ["", "Other"].includes(pending.group)) pending.group = g;
          } else if (pending && /^#EXTIMG:/i.test(line) && !pending.logo) pending.logo = str(line.split(":").slice(1).join(":"));
          continue;
        }
        const e = pending || { name: "Stream", group: "Other", logo: "", tvg_id: "" };
        pending = null;
        const { name, group, logo } = e, url = line;
        const kind = m3uKind(group, name, url);
        const common = { name, title: name, cmd: url, url, logo, logo_url: logo, picon: logo, stream_icon: logo, genre: group, category: group, category_id: group, tvg_id: e.tvg_id || "" };
        if (kind === "series") {
          const nums = episodeNumbers(name);
          if (!nums) {
            movies.push(Object.assign({}, common, { id: "m3u-vod-" + slugId(url, name), movie_id: "m3u-vod-" + slugId(url, name) }));
            continue;
          }
          const [season, episode] = nums;
          const base = seriesBase(name) || name;
          const gk = group.toLowerCase() + "\u0000" + base.toLowerCase();
          const sid = "m3u-series-" + slugId(group, base);
          if (!groups.has(gk)) groups.set(gk, { id: sid, name: base, group, logo, episodes: [] });
          groups.get(gk).episodes.push(Object.assign({}, common, { id: "m3u-ep-" + slugId(url, name), episode_id: String(episode), episode, number: episode, season, season_id: String(season), movie_id: sid, series_id: sid }));
        } else if (kind === "vod") {
          const id = "m3u-vod-" + slugId(url, name);
          movies.push(Object.assign({}, common, { id, movie_id: id }));
        } else {
          const id = "m3u-live-" + slugId(url, name);
          live.push(Object.assign({}, common, { id, ch_id: id, number: live.length + 1 }));
        }
      }
      const series = [...groups.values()].map((b) => {
        const eps = b.episodes.sort((x, y) => x.season - y.season || x.episode - y.episode);
        return { id: b.id, series_id: b.id, movie_id: b.id, name: b.name, title: b.name, genre: b.group, category: b.group, category_id: b.group, logo: b.logo, cover: b.logo, cover_url: b.logo, season_count: new Set(eps.map((episode) => episode.season)).size, _m3u_series: true, _episodes: eps };
      });
      return { itv: live, vod: movies, series };
    }
    async categories(media) {
      const d = await this.load();
      const seen = new Map();
      for (const r of d[media]) if (!seen.has(r.category)) seen.set(r.category, { id: r.category, title: r.category });
      return [...seen.values()];
    }
    async page(media, category, page) {
      const d = await this.load();
      const rows = category && category !== "*" ? d[media].filter((r) => r.category === category) : d[media];
      const start = (page - 1) * PAGE;
      const out = rows.slice(start, start + PAGE).map((r) => {
        if (media !== "series") return r;
        const copy = Object.assign({}, r);
        delete copy._episodes;
        return copy;
      });
      return { rows: out, total: rows.length, hasNext: start + PAGE < rows.length };
    }
    async search(media, q) {
      const d = await this.load();
      return searchRows(d[media], q).map((r) => {
        const c = Object.assign({}, r);
        delete c._episodes;
        return c;
      });
    }
    async seasons(series) {
      const d = await this.load();
      const full = d.series.find((s) => s.id === series.id);
      const eps = (full && full._episodes) || [];
      const by = new Map();
      for (const e of eps) {
        const n = String(e.season);
        if (!by.has(n)) by.set(n, []);
        by.get(n).push(e);
      }
      return [...by].map(([n, list]) => ({ id: series.id + ":" + n, season_id: String(n), season: Number(n), name: "Season " + n, episodes: list }));
    }
    episodes(series, season) {
      return Array.isArray(season.episodes) ? season.episodes : [];
    }
    async link(row) {
      const u = str(row.url || row.cmd);
      if (!u) throw new WebError("This item has no stream", 404);
      return u;
    }
    art(row) {
      return imageUrl(row.logo || row.cover || row.stream_icon, this.p.portal);
    }
  }

  const CLIENTS = new Map();
  function client(profile) {
    const id = accountId(profile);
    if (CLIENTS.has(id)) return CLIENTS.get(id);
    const kind = profileKind(profile);
    const c = kind === "portal" ? new Stalker(profile) : kind === "xtream" ? new Xtream(profile) : new M3U(profile);
    CLIENTS.set(id, c);
    return c;
  }

  /* Series counts come from the same provider and season list used by Details. */
  const SEASON_COUNTS = new Map();
  const SEASON_JOBS = new Map();
  function suppliedSeasonCount(row) {
    const values = [row.season_count, row.seasons_count, row.total_seasons, row.num_seasons, row.number_of_seasons];
    if (Array.isArray(row.seasons)) values.push(row.seasons.length);
    return values.map(Number).find((count) => Number.isSafeInteger(count) && count > 0) || 0;
  }
  function recentSeasonCount(token) {
    const known = SEASON_COUNTS.get(token);
    if (known && known.until > Date.now()) return known.count;
    SEASON_COUNTS.delete(token);
  }
  function providerSeasons(token, entry) {
    if (SEASON_JOBS.has(token)) return SEASON_JOBS.get(token);
    const profile = findProfile(entry.account);
    const request = client(profile).seasons(entry.item).then((seasons) => {
      if (SEASON_COUNTS.size >= 512) SEASON_COUNTS.delete(SEASON_COUNTS.keys().next().value);
      SEASON_COUNTS.set(token, { count: seasons.length, until: Date.now() + (seasons.length ? 300000 : 60000) });
      return seasons;
    }).finally(() => SEASON_JOBS.delete(token));
    SEASON_JOBS.set(token, request);
    return request;
  }

  /* ---------------------------------------------------------- card fields */
  function yearOf(v) {
    const m = str(v).match(/(19|20)\d{2}/);
    return m ? m[0] : "";
  }
  function num(v) {
    const n = parseFloat(String(v || "").replace(",", "."));
    return Number.isFinite(n) && n > 0 ? Math.min(n, 10) : 0;
  }
  function splitGenres(v) {
    return str(v).split(/\s*[,/|]\s*/).filter(Boolean).slice(0, 4);
  }
  function normTitle(v) {
    return str(v).toLowerCase().normalize("NFKD").replace(/[\u064B-\u065F\u0670]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  }
  function numericSeason(value) {
    const label = str(value).trim();
    return /^\d{1,3}$/.test(label) ? Number(label) : undefined;
  }
  function seasonTitle(row, number) {
    const label = str(row.name || row.title).trim();
    return !label || /^(?:season|s)\s*0*\d{1,3}$/i.test(label) ? "Season " + number : label;
  }
  function searchRows(rows, q) {
    const words = normTitle(q).split(" ").filter(Boolean);
    if (!words.length) return [];
    return rows.filter((r) => {
      const t = normTitle(r.name || r.title);
      return words.every((w) => t.includes(w));
    });
  }
  async function catalogueRows(loadPage, signal, first) {
    const rows = [];
    const seen = new Set();
    for (let page = 1; ; page++) {
      signal?.throwIfAborted();
      const result = page === 1 && first ? first : await loadPage(page);
      signal?.throwIfAborted();
      const start = rows.length;
      for (const row of result.rows) {
        const id = str(row.id || row.stream_id || row.series_id || row.movie_id || row.cmd) || sortedJson(row);
        if (seen.has(id)) continue;
        seen.add(id);
        rows.push(row);
      }
      if (!result.hasNext) return rows;
      if (rows.length === start) {
        if (result.total > rows.length) throw new WebError("The source repeated a catalogue page. Try again.", 502);
        return rows;
      }
    }
  }
  function favoriteKeys(profile) {
    const portal = str(profile.portal).replace(/\/+$/, "").toLowerCase();
    const mac = str(profile.mac).toUpperCase();
    return new Set(
      store.favorites().filter((f) => str(f.portal).replace(/\/+$/, "").toLowerCase() === portal && str(f.mac).toUpperCase() === mac).map((f) => f.key),
    );
  }
  function publicItem(account, profile, media, row, extra = {}, favs) {
    const token = remember(account, media, row, extra);
    const keys = favs || favoriteKeys(profile);
    const item = {
      id: token,
      media_type: media,
      title: str(row.name || row.title || row.o_name) || (media === "itv" ? "Channel" : media === "vod" ? "Movie" : "Series"),
      raw_title: str(row._raw_name || row.name || row.title),
      favorite: keys.has(contentKey(profile, media, row)),
      source_kind: profileKind(profile),
    };
    if (media === "series") {
      const count = recentSeasonCount(token) ?? suppliedSeasonCount(row);
      if (count > 0) item.season_count = count;
    }
    if (media !== "itv") {
      const y = yearOf(row.year || row.releaseDate || row.release_date || row.added);
      if (y && (row.year || row.releaseDate || row.release_date)) item.year = y;
      const r = num(row.rating_imdb || row.rating || row.rating_kinopoisk);
      if (r) item.rating = r;
      if (!empty(row.age) && /\d/.test(String(row.age))) item.age_rating = str(row.age);
    } else {
      const n = row.number || row.num;
      if (!empty(n)) item.number = String(n);
      item.has_picon = !!client(profile).art(row, "itv");
    }
    return item;
  }

  /* --------------------------------------------------------- API handlers */
  function q(url, name) {
    return str(url.searchParams.get(name));
  }
  const API = {};

  API["browse/accounts"] = () => ({
    ok: true,
    accounts: activeProfiles()
      .filter((p) => !str(p.portal).toLowerCase().startsWith("file://"))
      .map((p, i) => ({ id: accountId(p), name: displayName(p, i), kind: profileKind(p) })),
  });
  API["browse/ownership"] = () => ({ ok: true });

  /* ----------------------------------- Recently Added and Watched folders
     Like the receiver: two folders at the top of Live, Movies and Series.
     Watched (Recent Channels in Live) is kept on this computer per server;
     Recently Added is what the server added in the last 30 days. */
  const WATCHED = "us:watched", ADDED = "us:added";
  const HIST_KEY = "us-watch-history-v1";
  const ADDED_LABELS = new Set(["recently added", "newly added", "latest additions", "new additions", "new movies", "new series",
    "vod recently added", "movies recently added", "series recently added", "المضاف حديثا", "اضيف حديثا", "الاضافات الجديده",
    "احدث الاضافات", "افلام مضافه حديثا", "مسلسلات مضافه حديثا", "المضافه حديثا", "جديد الافلام", "جديد المسلسلات", "احدث الافلام", "احدث المسلسلات"]);
  const labelKey = (t) => tmdbNorm(t);
  function history() {
    try {
      return JSON.parse(localStorage.getItem(HIST_KEY) || "{}") || {};
    } catch (_) {
      return {};
    }
  }
  function noteWatched(entry) {
    try {
      let media = entry.media, row = entry.item;
      if (media === "episode") {
        const season = cached(entry.parent);
        row = cached(season.parent).item;
        media = "series";
      }
      if (!MEDIA.includes(media) || !row) return;
      const all = history();
      const key = entry.account + "|" + media;
      const id = sortedJson(identity(media, row));
      const list = (all[key] || []).filter((x) => x.k !== id);
      list.unshift({ k: id, row, at: Date.now() });
      all[key] = list.slice(0, 60);
      localStorage.setItem(HIST_KEY, JSON.stringify(all));
      try { document.dispatchEvent(new CustomEvent("us-history-changed")); } catch (_) {}
    } catch (_) {}
  }
  function recentLive(account, limit = 4) {
    try {
      const profile = findProfile(account);
      const seen = (history()[account + "|itv"] || []).slice(0, Math.max(0, Math.min(20, limit)));
      return seen.filter((entry) => entry?.row).map(({ row, at }) => ({
        id: remember(account, "itv", row),
        title: str(row.name || row.title || row.o_name),
        logo: client(profile).art(row, "itv") || "",
        account, at,
      })).filter((entry) => entry.title);
    } catch (_) {
      return [];
    }
  }
  function noteLiveStarted(account, id) {
    try {
      const entry = cached(id);
      if (entry.media !== "itv" || entry.account !== account) return;
      noteWatched(entry);
      document.dispatchEvent(new CustomEvent("us-history-changed"));
    } catch (_) {}
  }
  function watchedRows(account, media) {
    return (history()[account + "|" + media] || []).map((x) => x.row).filter(Boolean);
  }
  function stampOf(row) {
    for (const f of ["added", "added_at", "date_added", "time_added", "created_at", "last_modified", "_provider_added"]) {
      const v = row && row[f];
      if (v == null || v === "") continue;
      if (/^\d{9,13}$/.test(String(v).trim())) {
        const n = Number(v);
        return n > 1e11 ? n : n * 1000;
      }
      const t = Date.parse(String(v).replace(" ", "T"));
      if (Number.isFinite(t)) return t;
    }
    return 0;
  }
  const ADDED_CACHE = new Map();
  async function addedRows(account, p, media) {
    const key = account + "|" + media;
    const hit = ADDED_CACHE.get(key);
    if (hit && Date.now() - hit.at < 3600e3) return hit.rows;
    const c = client(p);
    let rows = [];
    if (c instanceof Xtream) rows = await c.list(media, "*");
    else if (c instanceof Stalker) {
      for (let page = 1; page <= 4; page++) {
        const params = c.listParams(media, "*", page);
        params.sortby = "added";
        const batch = Stalker.rows(await c.call(params).catch(() => null));
        if (!batch.length) break;
        rows.push(...batch);
        const stamps = batch.map(stampOf).filter(Boolean);
        if (stamps.length && Math.max(...stamps) < Date.now() - 30 * 864e5) break;
      }
    }
    const dated = rows.map((r) => [stampOf(r), r]).filter((x) => x[0] > 0 && x[0] < Date.now() + 864e5).sort((a, b) => b[0] - a[0]);
    let out = dated.filter((x) => x[0] >= Date.now() - 30 * 864e5).map((x) => x[1]);
    if (!out.length) out = dated.slice(0, 60).map((x) => x[1]);
    if (!out.length && c instanceof Stalker) out = rows.slice(0, 2 * PAGE); // already newest first
    ADDED_CACHE.set(key, { at: Date.now(), rows: out });
    return out;
  }

  API["browse/categories"] = async (url) => {
    const account = q(url, "account");
    const p = findProfile(account);
    const media = q(url, "type");
    if (!MEDIA.includes(media)) throw new WebError("invalid media type");
    let rows = (await client(p).categories(media)).slice();
    if (!rows.length) {
      CLIENTS.delete(accountId(p));
      await new Promise((r) => setTimeout(r, 450));
      try { rows = (await client(p).categories(media)).slice(); } catch (_) {}
    }
    const special = [];
    if (media !== "itv" && profileKind(p) !== "m3u") {
      const own = rows.findIndex((r) => ADDED_LABELS.has(labelKey(r.title)));
      const mine = own >= 0 ? rows.splice(own, 1)[0] : null;
      special.push({ id: mine ? mine.id : ADDED, title: "Recently Added", special: "added" });
    }
    special.push({ id: WATCHED, title: media === "itv" ? "Recent Channels" : "Watched", special: "history" });
    const all = rows.findIndex((r) => r.id === "*");
    rows.splice(all >= 0 ? all + 1 : 0, 0, ...special);
    return { ok: true, categories: rows, count: rows.length };
  };

  API["browse/items"] = async (url, _body, signal) => {
    const account = q(url, "account");
    const p = findProfile(account);
    const media = q(url, "type");
    if (!MEDIA.includes(media)) throw new WebError("invalid media type");
    const category = q(url, "category") || "*";
    const query = q(url, "q").trim();
    const page = Math.max(1, parseInt(q(url, "page") || "1", 10) || 1);
    const provider = client(p);
    let res;
    if (query || category === WATCHED || category === ADDED) {
      let all;
      if (category === WATCHED) all = watchedRows(account, media);
      else if (category === ADDED) all = await addedRows(account, p, media);
      else if (provider instanceof Stalker) all = await provider.categoryMatches(media, category, query, signal);
      else if (provider instanceof Xtream) all = await provider.list(media, category);
      else all = await catalogueRows((n) => provider.page(media, category, n), signal);
      if (query && (!(provider instanceof Stalker) || category === WATCHED || category === ADDED)) all = searchRows(all, query);
      signal?.throwIfAborted();
      const start = (page - 1) * PAGE;
      res = { rows: all.slice(start, start + PAGE), total: all.length, hasNext: start + PAGE < all.length };
    } else res = await provider.page(media, category, page);
    const favs = favoriteKeys(p);
    const items = res.rows.map((row) => publicItem(account, p, media, row, { category, category_title: q(url, "title") }, favs));
    return { ok: true, page, count: items.length, total: res.total || 0, has_next: !!res.hasNext, items };
  };

  /* ------------------------------------------------ TMDB (via the relay) */
  const TMDB_IMG = "https://image.tmdb.org/t/p/";
  const ROUTE = new Set("4K 8K UHD FHD HD SD AR EN TR DO S D AS KR JP CN IN US UK EG FR DE ES IT RU SUBS SUB DUB DUBS VIP TOP RAW ARA ENG MOVIES MOVIE SERIES TV VOD NF OSN SHAHID".split(" "));
  // Catalogue identity rules ported from the Enigma2 TMDB client and its search stages.
// The browser supplies the existing TMDB transport and title normalizer.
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


function desktopEpisodeTitle(raw) {
  const title = String(raw || "");
  const patterns = [
    { re: /\bS(?:eason\s*)?(\d{1,3})\s*[- ._]*E(?:pisode\s*)?(\d{1,4})\b/iu, season: 1, episode: 2 },
    { re: /\b(\d{1,3})\s*x\s*(\d{1,4})\b/iu, season: 1, episode: 2 },
    { re: /(?:\b(?:b[oö]l[uü]m|episode|ep)\.?\s*|(?:الحلقة|حلقة)\s*)(\d{1,4})(?!\d)/iu, episode: 1 },
    { re: /\b(\d{1,4})\s*\.?\s*b[oö]l[uü]m\b/iu, episode: 1 },
  ];
  // Convert Arabic digits so explicit episode numbers can also be recognized.
  const normalized = title.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660));
  for (const pattern of patterns) {
    const m = normalized.match(pattern.re);
    if (!m) continue;
    const season = pattern.season ? Number(m[pattern.season]) : null;
    const episode = Number(m[pattern.episode]);
    if (!episode || (season !== null && !season)) continue;
    let left = title.slice(0, m.index), right = title.slice(m.index + m[0].length);
    left = left.replace(/\s*[(\[]\s*$/, "");
    right = right.replace(/^\s*[)\]]\s*/, " ");
    const base = (left + " " + right).replace(/\s+/g, " ").trim().replace(/[\s|:._\-–—]+$/g, "").trim();
    if (base.replace(/[^\p{L}\p{N}]/gu, "").length >= 2) return { base, season, episode };
  }
  return null;
}
// Provider routing labels are stripped only at a boundary. Keep real numeric
// titles, sequels and parenthetical subtitles intact for display and matching.
const CATALOGUE_ROUTE = /^(?:AR|ARA|EN|ENG|DE|FR|TR|ES|IT|NL|KR|KO|JP|JA|CN|ZH|RU|HI|IN|PT|GB|UK|US|EG|SA|AE|TH|MY|PH|PL|SE|DK|NO|AS|D|A|NORDIC|LATINO|MULTI|VOSTFR|VF|VO|NF|NETFLIX|AMZ|AMZN|DSNP|ATVP|HMAX|PMTP|VIP|TOP|NEW|MOVIES?|TV|SERIES|VOD|SD|HD|FHD|UHD|[48]K|(?:2160|1080|720)P|HDR(?:10)?|DV|DOVI|DOLBY|VISION|ATMOS|HEVC|X26[45]|WEB|DL|RIP|RAW|SUBS?|DUBS?|PLUS|3D)$/iu;
const CATALOGUE_RELEASE = /(?:WEB[ ._-]?(?:DL|RIP)|BLU[ ._-]?RAY|(?:BD|BR|HD)RIP|DOLBY[ ._-]+VISION|(?:DUAL|MULTI)[ ._-]+AUDIO|H[. ]?26[45]|X26[45]|(?:AR(?:ABIC)?|EN(?:GLISH)?|TR)[ ._-]+(?:SUBS?|DUBS?)|SUBS|DUBS|DUBBED|HDR(?:10)?\+?|(?:2160|1080|720)P|[48]K|UHD|FHD|HEVC|DOVI)/iu;
const CATALOGUE_ANNOUNCE = /^(?:coming soon|exclusive|premiere|new|قريب(?:اً?|ًا)?|حصري(?:اً?|ًا)?|جديد|قادم|يعرض الآن|مترجم|مدبلج)$/iu;

function catalogueDigits(value) {
  return String(value || "").replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) & 15));
}

function catalogueNoise(value) {
  const label = value.trim();
  const codes = label.split(/[\s_./+-]+/u).filter(Boolean);
  return /^(?:19|20)\d{2}$/u.test(label) || CATALOGUE_ANNOUNCE.test(label) ||
    (codes.length > 0 && codes.length <= 7 && codes.every((code) => CATALOGUE_ROUTE.test(code))) ||
    new RegExp(`^(?:${CATALOGUE_RELEASE.source})$`, "iu").test(label);
}

function desktopMetadataTitle(raw) {
  const original = catalogueDigits(raw).normalize("NFC").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();
  let title = original.replace(/^[[(]?\d{1,4}[\])]?(?:\s*[-–—|:.])\s+(?=\S)/u, (prefix) => /^(?:19|20)\d{2}\s/u.test(prefix) ? prefix : "");
  const wrapper = title.match(/^[[(]\s*([^()[\]]+)\s*[)\]]$/u);
  if (wrapper && !catalogueNoise(wrapper[1])) title = wrapper[1].trim();
  const strong = /\s+[-–—]\s+|\s*[|┃•·]\s*|:\s+/u;
  for (let pass = 0; pass < 4; pass++) {
    const before = title;
    const separators = [...title.matchAll(new RegExp(strong.source, "gu"))];
    const first = separators[0];
    if (first && catalogueNoise(title.slice(0, first.index))) title = title.slice(first.index + first[0].length).trim();
    const last = [...title.matchAll(new RegExp(strong.source, "gu"))].at(-1);
    if (last && catalogueNoise(title.slice(last.index + last[0].length))) title = title.slice(0, last.index).trim();
    title = title.replace(/^[([{]?([^()[\]{}]{1,40})[)\]}]\s+(?=\S)/u, (match, label) => catalogueNoise(label) ? "" : match)
      .replace(/\s+[([{]([^()[\]{}]{1,40})[)\]}]?\s*$/u, (match, label) => catalogueNoise(label) ? "" : match)
      .replace(/\s+((?:19|20)\d{2})[)\]}]\s*$/u, "")
      .replace(new RegExp(`(?<=\\S)[\\s._-]+${CATALOGUE_RELEASE.source}$`, "iu"), "")
      .trim();
    if (!title || title === before) break;
  }
  return title || original;
}

function desktopTitleYear(raw) {
  return catalogueDigits(raw).match(/[([]\s*((?:19|20)\d{2})\s*(?:[)\]]|$)/u)?.[1] ||
    catalogueDigits(raw).match(/\b((?:19|20)\d{2})(?=\s+(?:[48]K|UHD|FHD|HDR|WEB|BLU))/iu)?.[1] || "";
}

function desktopImagePath(value) {
  return typeof value === "string" && /^\/[\w.-]+$/.test(value) ? value : "";
}

function desktopImageChoice(rows, kind, language, original) {
  const rank = (row) => {
    const iso = row.iso_639_1 || "";
    const lang = kind === "backdrop"
      ? !iso ? 5 : iso === language ? 4 : iso === original ? 3 : iso === "en" ? 2 : 0
      : iso === language ? 5 : iso === original ? 4 : iso === "en" ? 3 : !iso ? 2 : 0;
    const width = Number(row.width) || 0;
    const height = Number(row.height) || 0;
    const pixels = Math.min(width * height, 16_000_000);
    return [lang, kind === "backdrop" ? pixels : Number(row.vote_average) || 0,
      kind === "backdrop" ? Number(row.vote_average) || 0 : pixels, Number(row.vote_count) || 0];
  };
  const eligible = (Array.isArray(rows) ? rows : []).filter((row) => {
    if (!desktopImagePath(row?.file_path)) return false;
    const ratio = Number(row.aspect_ratio) || (row.width && row.height ? row.width / row.height : 0);
    return kind === "backdrop" ? (!ratio || ratio >= 1.45) : kind === "poster" ? (!ratio || ratio <= .85) : true;
  });
  const ranked = eligible.map((row) => ({ row, rank: rank(row) })).sort((a, b) => {
    for (let i = 0; i < a.rank.length; i++) if (a.rank[i] !== b.rank[i]) return b.rank[i] - a.rank[i];
    return 0;
  });
  return ranked[0]?.row.file_path || "";
}

function desktopBackdropPath(details, searchRow, language, original) {
  return desktopImageChoice(details?.images?.backdrops, "backdrop", language, original) ||
    desktopImagePath(details?.backdrop_path) || desktopImagePath(searchRow?.backdrop_path);
}

function desktopFoldTitle(raw) {
  return String(raw || "").normalize("NFKD").replace(/\p{M}/gu, "").replace(/ı/g, "i");
}
async function desktopEpisodeArtwork(raw, year, lookup, get) {
  const episode = desktopEpisodeTitle(raw);
  if (!episode) return null;
  const tv = await lookup(episode.base, year, "series");
  if (!tv || tv.type !== "tv" || !tv.id) return null;
  let backdrop = tv.backdrop || "";
  // An episode still is only safe when the season is explicit or there is one season.
  const season = episode.season || (Number(tv.seasons) === 1 ? 1 : null);
  if (!backdrop && season) {
    const payload = await get(`tv/${tv.id}/season/${season}`, { language: "en-US" });
    const still = payload?.episodes?.find(e => Number(e.episode_number) === episode.episode)?.still_path;
    if (typeof still === "string" && /^\/[^/\s]/.test(still) && !/[\s?#]/.test(still)) backdrop = "https://image.tmdb.org/t/p/w1280" + still;
  }
  return { backdrop, poster: tv.poster || "", portrait: tv.portrait || "" };
}
  function tmdbQueries(raw) {
    const t = desktopMetadataTitle(desktopEpisodeTitle(raw)?.base || raw);
    const out = [];
    const add = (q) => {
      q = str(q).replace(/\s+/g, " ").replace(/^[\s\-_|:.]+|[\s\-_|:.]+$/g, "");
      if (q.replace(/[^\p{L}\p{N}]+/gu, "").length >= 2 && !out.includes(q)) out.push(q);
    };
    const latin = /[A-Za-z]/.test(t), arabic = /[؀-ۿ]/.test(t);
    if (latin && arabic) {
      add(t.replace(/[؀-ۿ]+/g, " "));
      add(t.replace(/[A-Za-z]+/g, " "));
    }
    add(t);
    add(t.replace(/\s*\([^()]+\)\s*$/, ""));
    add(t.replace(/\s+[-|:]\s*\d{1,2}\s*$/, ""));
    // TMDB search is literal (راسا ≠ رأسا): fall back to one strong word and
    // let the normalised scoring below pick the right title.
    const words = t.replace(/[^\p{L}\p{N}\s]+/gu, " ").split(/\s+/).filter((w) => w.length >= 3);
    if (words.length > 1) {
      add(words[0]);
      add(words.slice().sort((x, y) => y.length - x.length)[0]);
    }
    const folded = desktopFoldTitle(t);
    if (/[A-Za-z]/.test(t) && folded !== t && !out.includes(folded)) {
      const pos = out.indexOf(t);
      out.splice(pos < 0 ? 0 : pos + 1, 0, folded);
    }
    out.base = t;
    return out;
  }
  function tmdbNorm(v) {
    return desktopFoldTitle(str(v).toLowerCase()).replace(/[ً-ٰٟـ]/g, "")
      .replace(/[أإآٱ]/g, "ا").replace(/[ىئ]/g, "ي").replace(/ؤ/g, "و").replace(/ة/g, "ه")
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
      .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  }
  const TMDB_STOP = new Set("the a an of and in on at to for la le el al de der die das il the ال و في من".split(" "));
  function tmdbSimilar(a, b) {
    const words = (v) => tmdbNorm(v).split(" ").filter((w) => w && !TMDB_STOP.has(w));
    const A = new Set(words(a)), B = new Set(words(b));
    if (!A.size || !B.size) return 0;
    if (tmdbNorm(a) === tmdbNorm(b)) return 1;
    let hit = 0;
    A.forEach((w) => B.has(w) && hit++);
    return hit / Math.max(A.size, B.size);
  }
  // v6: cast names in English (or as written in the original language), like the receiver.
  const TMDB_CACHE_KEY = "us-tmdb-v12-localized";
  let tmdbMem = null;
  function tmdbCache() {
    if (!tmdbMem) {
      try {
        tmdbMem = JSON.parse(localStorage.getItem(TMDB_CACHE_KEY) || "{}") || {};
      } catch (_) {
        tmdbMem = {};
      }
    }
    return tmdbMem;
  }
  function tmdbRemember(key, value) {
    const c = tmdbCache();
    c[key] = { t: Date.now(), v: value };
    const keys = Object.keys(c);
    if (keys.length > 350) keys.sort((a, b) => c[a].t - c[b].t).slice(0, keys.length - 300).forEach((k) => delete c[k]);
    try {
      localStorage.setItem(TMDB_CACHE_KEY, JSON.stringify(c));
    } catch (_) {
      // Storage full: keep it in memory only.
    }
  }
  async function tmdbGet(path, params) {
    const base = relayBase();
    if (!base) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    try {
      const res = await fetch(base + "/tmdb/" + path + "?" + new URLSearchParams(params).toString(), { signal: ctrl.signal });
      if (!res.ok) return null;
      return await res.json();
    } catch (_) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  const TMDB_PENDING = new Map();
  function tmdbLang() {
    return window.USLang && !window.USLang.ar ? "en-US" : "ar";
  }
  function tmdbLookup(title, year, media, item = {}) {
    const requested = media === "series" ? "tv" : "movie";
    const LANG = tmdbLang();
    const hint = desktopMetadataHint(item, title, year);
    const key = JSON.stringify([requested, LANG, desktopMetadataQueries(item, title), year || "", hint.country, hint.tmdb, hint.imdb, tmdbNorm(hint.overview).slice(0, 180)]);
    const hit = tmdbCache()[key];
    const needsCastIds = hit?.v?.cast?.some((person) => person.id === undefined);
    if (hit && Date.now() - hit.t < (hit.v?.complete && hit.v.backdrop ? 14 * 864e5 : hit.v ? 30 * 60e3 : 5 * 60e3) && !needsCastIds) return Promise.resolve(hit.v);
    if (TMDB_PENDING.has(key)) return TMDB_PENDING.get(key);
    const job = (async () => {
      const best = await desktopFindMetadata(title, year, media, item, LANG, tmdbGet);
      let out = null;
      if (best) {
        const type = best.type;
        const originalLang = /^[a-z]{2}$/i.test(best.row.original_language || "") ? best.row.original_language : "";
        const imageLangs = [...new Set(["ar", "en", "null", originalLang, "tr"].filter(Boolean))].join(",");
        const details = await tmdbGet(type + "/" + best.row.id, { language: LANG, append_to_response: "credits,images,translations", include_image_language: imageLangs });
        const d = details || best.row;
        if (d) {
          const img = d.images || {};
          const first = LANG === "ar" ? "ar" : "en";
          let backdropPath = desktopBackdropPath(d, best.row, first, originalLang);
          if (!backdropPath) {
            const alt = await tmdbGet(type + "/" + d.id, { language: LANG === "en-US" ? (originalLang && originalLang !== "en" ? originalLang : "ar") : "en-US", append_to_response: "images", include_image_language: imageLangs });
            backdropPath = desktopBackdropPath(alt, best.row, first, originalLang);
          }
          const logoPath = desktopImageChoice(img.logos, "logo", first, originalLang);
          const posterPath = desktopImageChoice(img.posters, "poster", first, originalLang) || desktopImagePath(d.poster_path) || desktopImagePath(best.row.poster_path);
          const tallPath = desktopImageChoice((img.posters || []).filter((poster) => !poster.iso_639_1), "poster", first, originalLang) || posterPath;
          const tr = ((d.translations || {}).translations || []).find((t) => t.iso_639_1 === (first === "ar" ? "en" : "ar"));
          const enOverview = tr && tr.data && tr.data.overview;
          out = {
            id: d.id,
            type,
            complete: !!details,
            title: str(d.title || d.name || best.row.title || best.row.name),
            backdrop: backdropPath ? TMDB_IMG + "w1280" + backdropPath : "",
            poster: posterPath ? TMDB_IMG + "w500" + posterPath : "",
            portrait: tallPath ? TMDB_IMG + "w780" + tallPath : "",
            logo: logoPath ? TMDB_IMG + "w500" + logoPath : "",
            overview: str(d.overview) || str(enOverview),
            genres: (d.genres || []).map((g) => g.name).slice(0, 4),
            rating: Math.round((d.vote_average || 0) * 10) / 10,
            runtime: d.runtime || (d.episode_run_time || [])[0] || "",
            year: yearOf(d.release_date || d.first_air_date),
            tagline: str(d.tagline),
            seasons: d.number_of_seasons || 0,
            seasonsList: (d.seasons || []).map((x) => ({ n: x.season_number, poster: x.poster_path ? TMDB_IMG + "w342" + x.poster_path : "", name: str(x.name), eps: x.episode_count || 0, year: yearOf(x.air_date) })),
            cast: ((d.credits || {}).cast || []).slice(0, 14).map((c) => ({ id: Number(c.id) || 0, name: c.name, role: c.character || "", photo: c.profile_path ? TMDB_IMG + "w185" + c.profile_path : "" })),
          };
          // Actor names: English when the actor has one, otherwise as written in the
          // original language (never an Arabic transliteration of a foreign name).
          if (LANG !== "en-US" && out.cast.length) {
            // (credits ride along with the title itself: one path the relay always allows)
            const en = await tmdbGet(type + "/" + d.id, { language: "en-US", append_to_response: "credits" }).catch(() => null);
            const byId = new Map(((en && en.credits && en.credits.cast) || []).map((c) => [Number(c.id) || 0, c]));
            out.cast.forEach((person) => {
              const c = byId.get(person.id);
              if (!c) return;
              const name = str(c.name), orig = str(c.original_name);
              if (name && !/[\u0600-\u06ff]/.test(name)) person.name = name;
              else if (orig && !/[\u0600-\u06ff]/.test(orig)) person.name = orig;
            });
          }
        }
      }
      if (!out && needsCastIds) return hit.v;
      tmdbRemember(key, out);
      return out;
    })().finally(() => TMDB_PENDING.delete(key));
    TMDB_PENDING.set(key, job);
    return job;
  }
  const EXTRAS = new Map();

  // Arabic diacritics (tashkeel) break the letters apart: shown without them.
  function noTashkeel(text) {
    return str(text).replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "");
  }
  // The story shown is the fullest one in the reader's language: a short provider
  // blurb never replaces TMDB's full story, and an Arabic reader gets Arabic first.
  function fullestStory(server, tmdb) {
    server = str(server).trim();
    tmdb = str(tmdb).trim();
    if (!server) return tmdb;
    if (!tmdb) return server;
    if (tmdbLang() === "ar") {
      const ar = (t) => /[\u0600-\u06ff]/.test(t);
      if (ar(server) !== ar(tmdb)) return ar(server) ? server : tmdb;
    }
    return tmdb.length > server.length ? tmdb : server;
  }
  // Only a real tagline is shown under the title: a short line that is not the
  // story itself (some providers put the story or the cast in that field).
  function realTagline(tag, story) {
    tag = noTashkeel(tag).replace(/\s+/g, " ").trim().replace(/^["'\u201c\u201d]+|["'\u201c\u201d]+$/g, "");
    if (!tag || tag.length > 140) return "";
    const flat = str(story).replace(/\s+/g, " ");
    if (flat && tag.length > 25 && flat.includes(tag.slice(0, 40))) return "";
    if (/^(director|cast|starring)\s*:/i.test(tag)) return "";
    return tag;
  }

  async function detailsFor(token, onProvider) {
    const entry = cached(token);
    const p = findProfile(entry.account);
    const c = client(p);
    const row = entry.item;
    let d = {
        overview: str(row.description || row.plot || row.overview),
        genres: splitGenres(row.genres_str || row.genre_str || ""),
        year: yearOf(row.year || row.releaseDate),
        rating: num(row.rating_imdb || row.rating || row.rating_kinopoisk),
        runtime: minutesOf(row.time || row.duration) || "", // "01:39:00" is 99 minutes, not 1
        backdrop: str(row.backdrop_url || row.backdrop || row.backdrop_path || ""),
    };
    if (c instanceof Xtream && (entry.media === "vod" || entry.media === "series")) {
      const provider = await c.details(entry).catch(() => null);
      if (provider) for (const [key, value] of Object.entries(provider)) {
        if (value && (!Array.isArray(value) || value.length)) d[key] = value;
      }
    }
    d.backdrop = desktopProviderBackdrop(d.backdrop, row, c, p);
    if (d.backdrop) entry.providerBackdrop = entry.backdrop = d.backdrop;
    onProvider?.(entry, d);
    if ((entry.media === "vod" || entry.media === "series") && !row.local) {
      try {
        const rawTitle = str(row._raw_name || row.name || row.title);
        const lookupYear = d.year || yearOf(row.year) || desktopTitleYear(rawTitle);
        const episode = entry.media === "vod" && desktopEpisodeTitle(rawTitle);
        const episodeArt = episode ? await desktopEpisodeArtwork(rawTitle, lookupYear, tmdbLookup, tmdbGet) : null;
        if (episodeArt) {
          if (episodeArt.backdrop) d.backdrop = episodeArt.backdrop;
          if (episodeArt.poster && !d.poster) d.poster = episodeArt.poster;
          if (episodeArt.portrait) d.portrait = episodeArt.portrait;
        }
        const t = episodeArt ? null : await tmdbLookup(rawTitle, lookupYear, entry.media, { ...row, ...d.identity, overview: d.overview });
        if (t) {
          d.tmdb = t;
          if (t.backdrop) d.backdrop = t.backdrop;
          if (t.portrait) d.portrait = t.portrait;
          if (t.poster && !d.poster) d.poster = t.poster;
          const wantedArabic = tmdbLang() === "ar";
          const tmdbMatches = /[؀-ۿ]/.test(t.overview) === wantedArabic;
          const serverMatches = /[؀-ۿ]/.test(d.overview) === wantedArabic;
          if (t.overview && (tmdbMatches || !d.overview || !serverMatches)) d.overview = t.overview;
          if (t.genres.length) d.genres = t.genres;
          if (t.rating) d.rating = t.rating;
          if (t.runtime) d.runtime = t.runtime;
          if (t.year) d.year = t.year;
          if (t.tagline) d.tagline = t.tagline;
        }
      } catch (_) {}
    }
    d.overview = noTashkeel(d.overview);
    d.tagline = realTagline(d.tagline, d.overview);
    if (d.backdrop) entry.backdrop = d.backdrop;
    if (d.portrait) entry.portrait = d.portrait;
    if (d.poster && !c.art(row, entry.media)) entry.poster = d.poster;
    return { entry, d };
  }
  function desktopDetailsPayload(token, row, d) {
    return {
      ok: true,
      item: token,
      title: d.tmdb?.title || desktopMetadataTitle(row.name || row.title),
      year: d.year || "",
      genres: d.genres || [],
      rating: d.rating || 0,
      runtime: d.runtime || "",
      status: "",
      tagline: d.tagline || "",
      overview: d.overview || "",
      has_backdrop: !!d.backdrop,
      tmdb_enriched: !!d.tmdb,
    };
  }
  API["browse/details"] = async (url) => {
    const token = q(url, "item");
    const publish = q(url, "progressive") === "1";
    const { entry, d } = await detailsFor(token, publish ? (entry, data) => {
      const payload = desktopDetailsPayload(token, entry.item, data);
      document.dispatchEvent(new CustomEvent("us-provider-details", { detail: { media: entry.media, payload } }));
    } : undefined);
    const out = desktopDetailsPayload(token, entry.item, d);
    out.provider_backdrop = entry.providerBackdrop || "";
    const extra = { item: token, media: entry.media, tmdb: d.tmdb ? d.tmdb.id : 0, logo: (d.tmdb && d.tmdb.logo) || "", backdrop: (d.tmdb && d.tmdb.backdrop) || "", cast: (d.tmdb && d.tmdb.cast) || [], seasons: (d.tmdb && d.tmdb.seasons) || 0, seasonsList: (d.tmdb && d.tmdb.seasonsList) || [], poster: (d.tmdb && d.tmdb.poster) || "" };
    EXTRAS.set(token, extra);
    setTimeout(() => document.dispatchEvent(new CustomEvent("us-details", { detail: extra })), 0);
    return out;
  };

  /* The Information card: everything worth knowing about one title, in one call. */
  API["browse/info"] = async (url) => {
    const token = q(url, "item");
    const { entry, d } = await detailsFor(token);
    const row = entry.item;
    const base = d.tmdb || null;
    const tv = base ? base.type === "tv" : entry.media === "series";
    let t = null;
    if (base && base.id) {
      t = await tmdbGet((tv ? "tv/" : "movie/") + base.id, { language: "en-US", append_to_response: tv ? "credits,content_ratings,external_ids" : "credits,release_dates,external_ids" }).catch(() => null);
    }
    const crew = (t && t.credits && t.credits.crew) || [];
    const names = (list, n) => [...new Set(list.map((x) => str(x.name)).filter(Boolean))].slice(0, n);
    const directors = tv ? names((t && t.created_by) || [], 3) : names(crew.filter((c) => c.job === "Director"), 3);
    const writers = names(crew.filter((c) => c.department === "Writing" && /^(Screenplay|Writer|Story|Novel|Author)$/.test(c.job)), 3);
    let age = str(row.age || row.age_rating || row.mpaa || row.certification).trim();
    if (!age && t) {
      const want = (list, pick) => {
        const by = (cc) => list.find((x) => x.iso_3166_1 === cc);
        for (const cc of ["US", "GB", "EG", "SA", "AE"]) {
          const hit = by(cc);
          const v = hit && pick(hit);
          if (v) return v;
        }
        for (const x of list) {
          const v = pick(x);
          if (v) return v;
        }
        return "";
      };
      if (tv) age = want((t.content_ratings && t.content_ratings.results) || [], (x) => str(x.rating));
      else age = want((t.release_dates && t.release_dates.results) || [], (x) => str(((x.release_dates || []).find((r) => str(r.certification)) || {}).certification));
    }
    const money = (n) => (n > 0 ? "$" + (n >= 1e9 ? (n / 1e9).toFixed(2).replace(/\.?0+$/, "") + "B" : (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M") : "");
    const ex = EXTRAS.get(token) || {};
    return {
      ok: true,
      item: token,
      media: entry.media,
      title: str(row.name || row.title),
      raw_title: str(row._raw_name || row.name || row.title),
      logo: (base && base.logo) || ex.logo || "",
      backdrop: d.backdrop || (base && base.backdrop) || "",
      poster: (base && base.poster) || "",
      tagline: d.tagline || "",
      overview: d.overview || "",
      genres: d.genres || [],
      year: d.year || "",
      imdb: num(row.rating_imdb),
      tmdb: t ? Math.round((t.vote_average || 0) * 10) / 10 : (base && base.rating) || 0,
      tmdb_votes: (t && t.vote_count) || 0,
      age,
      runtime: (t && (t.runtime || (t.episode_run_time || [])[0])) || minutesOf(d.runtime) || 0,
      release: str((t && (t.release_date || t.first_air_date)) || row.releaseDate || row.release_date || ""),
      last_air: str((t && t.last_air_date) || ""),
      status: str((t && t.status) || ""),
      seasons: (t && t.number_of_seasons) || 0,
      episodes: (t && t.number_of_episodes) || 0,
      directors,
      writers,
      countries: ((t && (t.production_countries || [])) || []).map((c) => str(c.name)).filter(Boolean).slice(0, 3),
      languages: ((t && t.spoken_languages) || []).map((l) => str(l.english_name || l.name)).filter(Boolean).slice(0, 3),
      studios: (((t && (tv ? t.networks : t.production_companies)) || []).map((c) => str(c.name)).filter(Boolean)).slice(0, 3),
      budget: money((t && t.budget) || 0),
      revenue: money((t && t.revenue) || 0),
      imdb_id: str((t && t.external_ids && t.external_ids.imdb_id) || (t && t.imdb_id) || row.imdb_id || ""),
      cast: (base && base.cast) || [],
    };
  };

  /* A movie's running time for its poster card: the server's own when it has one,
     else TMDB's (the same lookup the details page uses, so it is cached for both). */
  function minutesOf(v) {
    const t = str(v).trim();
    if (!t) return 0;
    const hms = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t);
    if (hms) return hms[3] !== undefined ? +hms[1] * 60 + +hms[2] : +hms[1] * 60 + +hms[2] > 300 ? +hms[1] : +hms[1] * 60 + +hms[2];
    const hm = /(\d+)\s*h(?:ours?)?\s*(\d+)?/i.exec(t);
    if (hm) return +hm[1] * 60 + (+hm[2] || 0);
    const n = parseInt(t, 10);
    return n > 0 && n < 600 ? n : n >= 600 && n < 36000 ? Math.round(n / 60) : 0;
  }
  API["browse/runtime"] = async (url) => {
    const token = q(url, "item");
    const entry = cached(token);
    if (entry.media !== "vod") return { ok: true, runtime: 0 };
    const row = entry.item;
    let m = minutesOf(row.time || row.duration || row.runtime || row.episode_run_time);
    if (!m && !row.local) {
      const t = await tmdbLookup(str(row._raw_name || row.name || row.title), yearOf(row.year || row.releaseDate || row.release_date), "vod").catch(() => null);
      m = (t && parseInt(t.runtime, 10)) || 0;
    }
    return { ok: true, runtime: m };
  };

  API["browse/season-count"] = async (url) => {
    const token = q(url, "item");
    const entry = cached(token);
    if (entry.media !== "series") throw new WebError("not a series");
    const supplied = suppliedSeasonCount(entry.item);
    const count = recentSeasonCount(token) ?? (supplied || (await providerSeasons(token, entry)).length);
    return { ok: true, count };
  };

  API["browse/seasons"] = async (url) => {
    const token = q(url, "item");
    const entry = cached(token);
    if (entry.media !== "series") throw new WebError("not a series");
    const seasons = await providerSeasons(token, entry);
    const provider = client(findProfile(entry.account));
    const out = seasons.map((s, i) => {
      const id = remember(entry.account, "season", s, { parent: token });
      const eps = Array.isArray(s.episodes) ? s.episodes.length : Array.isArray(s.series) ? s.series.length : undefined;
      const number = numericSeason(s.season) ?? i + 1;
      const cover = [s.cover_big, s.cover, s.poster, s.poster_url].find((value) => typeof value === "string" && value.trim() && value !== "0");
      const poster = provider.art({ cover }, "series") || provider.art(s, "series");
      const year = yearOf(s.air_date || s.release_date || s.year);
      return { id, title: seasonTitle(s, number), number: String(number), episode_count: eps, poster, year };
    });
    // Like the receiver: seasons from 1 upward, then Season 0 / specials, then unnumbered ones.
    const order = (x) => { const n = parseInt(x.number, 10); return Number.isFinite(n) ? (n >= 1 ? n : n === 0 ? 1e6 : 2e6) : 3e6; };
    out.sort((a, b) => order(a) - order(b));
    return { ok: true, count: out.length, seasons: out };
  };

  API["browse/episodes"] = async (url) => {
    const seriesToken = q(url, "series"), seasonToken = q(url, "season");
    const series = cached(seriesToken), season = cached(seasonToken);
    if (season.parent !== seriesToken || series.media !== "series" || season.media !== "season") throw new WebError("Season does not belong to this series", 404);
    const p = findProfile(series.account);
    const eps = await client(p).episodes(series.item, season.item);
    const out = eps.map((e, i) => {
      const id = remember(series.account, "episode", e, { parent: seasonToken });
      return { id, title: str(e.name || e.title) || "Episode " + (i + 1), season: numericSeason(e.season) ?? numericSeason(season.item.season) ?? "", episode: Number(e.episode || e.number || i + 1) || i + 1, media_type: "episode" };
    });
    return { ok: true, count: out.length, episodes: out, season_title: seasonTitle(season.item, numericSeason(season.item.season) ?? 1) };
  };

  async function resolve(token) {
    const entry = cached(token);
    if (!["itv", "vod", "episode"].includes(entry.media)) throw new WebError("this item is not directly playable");
    const p = findProfile(entry.account);
    const c = client(p);
    const row = entry.item;
    let url;
    if (c instanceof Stalker) {
      let epNum, alt;
      if (entry.media === "episode") {
        epNum = row.id ?? row.episode_id ?? row.series ?? row.number;
        try {
          const season = cached(entry.parent);
          alt = c.seriesId(cached(season.parent).item);
        } catch (_) {}
      }
      const t = await c.ticket(row, entry.media === "episode" ? "series" : entry.media, epNum, alt);
      return { entry, profile: p, url: await mintTicket(t), ticket: true };
    }
    url = await c.link(row);
    return { entry, profile: p, url };
  }
  async function mintTicket(data) {
    const base = relayBase();
    if (!base) throw new WebError("The website relay is not set up yet.", 503);
    let res;
    try {
      res = await fetch(base + "/ticket", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), cache: "no-store", __usNative: true });
    } catch (_) {
      throw new WebError("The website relay is unreachable", 502);
    }
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.url) throw new WebError(j.error || "Could not prepare the stream", res.status || 502);
    return j.url;
  }
  function playHeaders(profile) {
    return profileKind(profile) === "portal" ? { "User-Agent": UA } : {};
  }
  API["browse/prepare"] = async (url) => {
    const token = q(url, "item");
    const { entry, profile, url: stream, ticket } = await resolve(token);
    noteWatched(entry);
    const row = entry.item;
    const title = str(row.name || row.title) || "Ultra Stalker stream";
    return {
      ok: true,
      stream,
      url: stream,
      title,
      media_type: entry.media,
      live: entry.media === "itv",
      local: false,
      headers: ticket ? {} : playHeaders(profile),
      ticket: !!ticket,
    };
  };
  API["browse/vlc"] = async (url) => {
    const { entry, url: stream } = await resolve(q(url, "item"));
    noteWatched(entry);
    const title = str(entry.item.name || entry.item.title) || "Ultra Stalker";
    return { __file: { name: "ultra-stalker.m3u", type: "audio/x-mpegurl", body: "#EXTM3U\n#EXTINF:-1," + title + "\n" + stream + "\n" } };
  };

  API["browse/search"] = async (url) => {
    const account = q(url, "account");
    const p = findProfile(account);
    const query = q(url, "q");
    const mode = q(url, "mode") || "full";
    const limit = Math.min(200, parseInt(q(url, "limit") || "80", 10) || 80);
    const c = client(p);
    const favs = favoriteKeys(p);
    const name = displayName(p, activeProfiles().findIndex((x) => accountId(x) === account));
    const groups = new Map();
    const buckets = { vod: 0, series: 0 };
    let copies = 0;
    for (const media of ["vod", "series"]) {
      let rows = [];
      try {
        rows = (await c.search(media, query)).slice(0, limit);
      } catch (_) {
        rows = [];
      }
      for (const row of rows) {
        const item = publicItem(account, p, media, row, { category: "search", category_title: "Search" }, favs);
        item.source_name = name;
        const key = media + ":" + normTitle(item.raw_title || item.title);
        if (!groups.has(key)) {
          groups.set(key, { id: "g" + H.sha1(key).slice(0, 12), media_type: media, raw_title: item.raw_title || item.title, title: item.title, copies: [], copy_count: 0, portal_count: 1, poster_item: item.id });
          buckets[media]++;
        }
        const g = groups.get(key);
        g.copies.push(item);
        g.copy_count++;
        copies++;
      }
    }
    return { ok: true, query, mode, count: groups.size, copy_count: copies, matched_portals: groups.size ? 1 : 0, buckets, groups: [...groups.values()] };
  };

  API["browse/favorites"] = (url) => {
    const account = q(url, "account");
    const p = findProfile(account);
    const portal = str(p.portal).replace(/\/+$/, "").toLowerCase(), mac = str(p.mac).toUpperCase();
    const wanted = q(url, "type");
    const favs = favoriteKeys(p);
    const items = store
      .favorites()
      .filter((f) => str(f.portal).replace(/\/+$/, "").toLowerCase() === portal && str(f.mac).toUpperCase() === mac)
      .filter((f) => MEDIA.includes(f.media_type) && (!wanted || f.media_type === wanted))
      .map((f) => publicItem(account, p, f.media_type, f.item || {}, { category: "favorites", category_title: "Favorites" }, favs));
    return { ok: true, account, media_type: wanted, count: items.length, items };
  };
  API["browse/favorite"] = (url, body) => {
    const entry = cached(body && body.item);
    if (!MEDIA.includes(entry.media)) throw new WebError("this item cannot be saved to Favorites");
    const p = findProfile(entry.account);
    const key = contentKey(p, entry.media, entry.item);
    const list = store.favorites();
    const at = list.findIndex((f) => f.key === key);
    let favorite;
    if (at >= 0) {
      list.splice(at, 1);
      favorite = false;
    } else {
      list.push({ key, portal: p.portal, mac: p.mac, media_type: entry.media, item: entry.item, updated_at: Math.floor(Date.now() / 1000) });
      favorite = true;
    }
    store.setFavorites(list);
    return { ok: true, item: body.item, favorite };
  };
  /* Now / next for one live channel (Stalker get_short_epg, Xtream get_short_epg). */
  API["browse/epg"] = async (url) => {
    const entry = cached(q(url, "item"));
    const p = findProfile(entry.account);
    const c = client(p);
    const row = entry.item || {};
    const now = Math.floor(Date.now() / 1000);
    const dec = (v) => {
      try {
        return decodeURIComponent(escape(atob(String(v || ""))));
      } catch (_) {
        return str(v);
      }
    };
    let rows = [];
    try {
      if (c instanceof Stalker) {
        const js = await c.call({ type: "itv", action: "get_short_epg", ch_id: String(row.id || row.ch_id || ""), size: "4", JsHttpRequest: "1-xml" });
        rows = Stalker.rows(js).map((e) => ({ title: str(e.name || e.title), start: Number(e.start_timestamp) || 0, end: Number(e.stop_timestamp) || 0, description: str(e.descr || e.description) }));
      } else if (c instanceof Xtream && row.stream_id) {
        const js = await c.api("get_short_epg", { stream_id: String(row.stream_id), limit: "4" }, "epg:" + row.stream_id + ":" + Math.floor(now / 300));
        rows = ((js && js.epg_listings) || []).map((e) => ({ title: dec(e.title), start: Number(e.start_timestamp) || 0, end: Number(e.stop_timestamp) || 0, description: dec(e.description) }));
      }
    } catch (_) {
      rows = [];
    }
    rows = rows.filter((e) => e.title && e.end > now - 60).sort((a, b) => a.start - b.start);
    return { ok: true, now, rows };
  };
  API["browse/local"] = () => {
    throw new WebError("The Local library lives on the receiver's HDD and is only available on the receiver.", 404);
  };

  /* -------------------------------------------- Manage Servers (sources) */
  function editorRow(p) {
    const kind = profileKind(p);
    const row = { key: profileKey(p), kind, group: kind === "portal" ? "stalker" : "xtream", name: str(p.name), url: p.portal, mac: kind === "portal" ? p.mac : "", username: "", password: "", source: str(p.source) };
    if (kind === "xtream") {
      const c = xtreamCreds(p.portal);
      if (c) Object.assign(row, { url: c.base, username: c.user, password: c.pass });
    }
    return row;
  }
  function formPayload(body) {
    const kind = str(body && body.kind).toLowerCase();
    const name = str(body && body.name).slice(0, 80);
    if (kind === "portal") {
      const url = str(body.url).replace(/\/+$/, ""), mac = str(body.mac).toUpperCase().replace(/-/g, ":");
      if (!url || !mac) throw new WebError("Portal URL and MAC address are required");
      if (!MAC_RE.test(mac)) throw new WebError("The MAC address is not valid");
      return { kind, name, raw: { portal: url, mac, source_type: "stalker" } };
    }
    if (kind === "xtream") {
      const host = str(body.url || body.host).replace(/\/+$/, ""), user = str(body.username || body.user), pass = String(body.password || body.pass || "");
      if (!host || !user || !pass) throw new WebError("Server URL, username and password are required");
      const fixed = /^https?:\/\//i.test(host) ? host : "http://" + host;
      return { kind, name, raw: { portal: xtreamPlaylist(fixed, user, pass), source_type: "m3u", playlist_mode: "xtream" } };
    }
    if (kind === "m3u") {
      const url = str(body.url);
      if (!url) throw new WebError("M3U URL is required");
      return { kind, name, raw: { portal: url, source_type: "m3u", playlist_mode: "m3u" } };
    }
    throw new WebError("connection type must be portal, xtream or m3u");
  }
  API["connections"] = () => ({ ok: true, connections: activeProfiles().map(editorRow) });
  function appendProfiles(profiles) {
    const known = new Set(activeProfiles().map((p) => keyText(profileKey(p))));
    const rows = store.profiles();
    const added = new Set();
    for (const p of profiles) {
      const key = keyText(profileKey(p));
      if (known.has(key)) continue;
      known.add(key);
      added.add(key);
      const existing = rows.findIndex((row) => keyText(profileKey(row)) === key);
      if (existing < 0) rows.push(p);
      else rows[existing] = p;
    }
    if (added.size) {
      store.setProfiles(rows);
      const disabled = store.disabled();
      const remaining = disabled.filter((d) => !added.has(keyText(d)));
      if (remaining.length !== disabled.length) store.setDisabled(remaining);
    }
    return { saved: added.size, duplicates: profiles.length - added.size };
  }
  API["connection-save"] = (url, body) => {
    const f = formPayload(body);
    const p = normalizeProfile(Object.assign(f.raw, { name: f.name, source: "web", state: "Not checked", explicit_http_accepted: /^http:/i.test(f.raw.portal) }), "web");
    if (!p) throw new WebError("Connection details are not valid");
    if (!appendProfiles([p]).saved) return { ok: true, saved: false, duplicate: true, kind: f.kind, message: "Connection already exists" };
    return { ok: true, saved: true, duplicate: false, kind: f.kind, name: p.name, message: f.kind.toUpperCase() + " connection saved" };
  };
  API["connection-test"] = async (url, body) => {
    const f = formPayload(body);
    const p = normalizeProfile(Object.assign(f.raw, { name: f.name }), "web");
    if (!p) throw new WebError("Connection details are not valid");
    return { ok: true, kind: f.kind, name: f.name, result: await testProfile(p) };
  };
  async function testProfile(p) {
    const kind = profileKind(p);
    try {
      if (kind === "portal") {
        const c = new Stalker(p);
        await c.authorize(true);
        const info = await c.accountInfo();
        const acc = desktopAccountResult([info, c.authorizedProfile], "portal");
        if (acc.status === "expired") return { status: "expired", expiry: acc.expiry };
        if (acc.status === "rejected") return { status: "blocked", expiry: acc.expiry };
        const cats = await c.categories("itv").catch(() => []);
        if (!cats.length && acc.status !== "online") return { status: "no_content", expiry: acc.expiry };
        return { status: "working", expiry: acc.expiry, categories: cats.length };
      }
      if (kind === "xtream") {
        const c = new Xtream(p);
        const js = await c.api("", {}, "auth");
        const ui = (js && js.user_info) || {};
        if (String(ui.auth) === "0" || !js || !js.user_info) return { status: "auth_failed" };
        const st = str(ui.status).toLowerCase();
        const exp = Number(ui.exp_date || 0);
        if (st === "expired" || (exp && exp * 1000 < Date.now())) return { status: "expired", expiry: exp ? new Date(exp * 1000).toISOString().slice(0, 10) : "" };
        if (st && st !== "active") return { status: st };
        return { status: "working", expiry: exp ? new Date(exp * 1000).toISOString().slice(0, 10) : "Unlimited", max_connections: ui.max_connections };
      }
      const c = new M3U(p);
      const d = await c.load();
      return { status: d.itv.length + d.vod.length + d.series.length ? "working" : "no_content" };
    } catch (e) {
      const s = e.status === 403 ? "blocked" : e.status === 401 ? "auth_failed" : "unreachable";
      return { status: s, detail: e.message };
    }
  }

  // Import checks are cancellable and read just enough of each stream to verify media.
  async function readPrefix(response, limit, enough) {
    const bytes = new Uint8Array(limit);
    if (!response.body) return bytes.subarray(0, 0);
    const reader = response.body.getReader();
    let size = 0;
    try {
      while (size < limit) {
        const { value, done } = await reader.read();
        if (done) break;
        const part = value.subarray(0, limit - size);
        bytes.set(part, size);
        size += part.length;
        if (enough && enough(bytes.subarray(0, size))) break;
      }
      return bytes.subarray(0, size);
    } finally {
      reader.cancel().catch(() => {});
    }
  }

  function hasMediaBytes(bytes) {
    if (bytes.length < 12) return false;
    const tag = (offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));
    if (["ftyp", "styp", "moof"].includes(tag(4, 4)) || ["OggS", "FLV"].some((t) => tag(0, t.length) === t)) return true;
    if (tag(0, 4) === "RIFF" && ["WAVE", "AVI "].includes(tag(8, 4))) return true;
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return true;
    if (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0xba) return true;
    if (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) {
      const next = ((bytes[3] & 3) << 11) | (bytes[4] << 3) | (bytes[5] >> 5);
      if (next >= 7 && bytes[next] === 0xff && (bytes[next + 1] & 0xf6) === 0xf0) return true;
    }
    for (const step of [188, 192]) {
      for (let i = 0; i < step && i + 2 * step < bytes.length; i++) {
        if (bytes[i] === 0x47 && bytes[i + step] === 0x47 && bytes[i + 2 * step] === 0x47) return true;
      }
    }
    return false;
  }

  async function probeImportStream(url, headers, request, depth = 0) {
    const res = await request(url, headers, depth ? { Range: "bytes=0-16383" } : undefined);
    const bytes = await readPrefix(res, 256 * 1024, hasMediaBytes);
    if (hasMediaBytes(bytes)) return true;
    if (depth >= 3) return false;
    const text = new TextDecoder().decode(bytes).trimStart();
    if (!text.startsWith("#EXTM3U")) return false;
    const lines = text.split(/\r?\n/).map((line) => line.trim());
    // Ignore a partial final URL when the playlist is larger than the sample.
    if (bytes.length === 256 * 1024 && !text.endsWith("\n")) lines.pop();
    const entries = lines.filter((line) => line && !line.startsWith("#"));
    const candidates = lines.some((line) => /^#EXT-X-(?:TARGETDURATION|MEDIA-SEQUENCE):/.test(line)) ? entries.slice(-2).reverse() : entries.slice(0, 3);
    const base = res.headers.get("X-Final-Url") || url;
    for (const entry of candidates) {
      try {
        const target = new URL(entry, base);
        // The relay rewrites HLS links through its own /p endpoint.
        const next = target.origin === new URL(relayBase()).origin && target.pathname === "/p" ? target.searchParams.get("u") : target.href;
        if (next && next !== url && await probeImportStream(next, headers, request, depth + 1)) return true;
      } catch (_) {}
    }
    return false;
  }

  function importAccountStatus(info, kind) {
    const status = str(info.status || info.account_status).toLowerCase();
    const rawExpiry = str(info.end_date || info.exp_date || info.expire_billing_date || info.expire_date || info.expiration);
    const date = /^\d{9,13}$/.test(rawExpiry) ? new Date(Number(rawExpiry) * (rawExpiry.length <= 10 ? 1000 : 1))
      : new Date(/^\d{4}-\d{2}-\d{2}(?:$|[ T])/.test(rawExpiry) ? rawExpiry : NaN);
    const expiry = Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : "";
    if (Stalker.flag(info.blocked) || ["blocked", "banned"].includes(status)) return { status: "blocked", expiry };
    if (status === "expired" || (expiry && date.getTime() + (rawExpiry.length === 10 && rawExpiry.includes("-") ? 86400000 : 0) <= Date.now())) return { status: "expired", expiry };
    if (["disabled", "inactive", "not active", "not_active"].includes(status)) return { status: "inactive", expiry };
    if (kind === "xtream") {
      if (String(info.auth) === "0" || info.auth === false) return { status: "auth_failed", expiry };
      if (status && status !== "active") return { status: "inactive", expiry };
      if (String(info.auth) !== "1" && info.auth !== true && status !== "active") return { status: "auth_failed", expiry };
    }
    return { expiry };
  }

  // Read subscription metadata only. Catalogues and streams are not part of this check.
  const EXPIRY_DAY_MS = 86400000;
function portalExpiryDay(value, allowTimestamp = true) {
  const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
  const raw = String(value ?? "").trim().replace(/\s+/g, " ");
  if (allowTimestamp && /^(?:[1-9]\d{8,10}|[1-9]\d{11,12})$/.test(raw)) {
    const date = new Date(Number(raw) * (raw.length <= 11 ? 1000 : 1));
    return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / EXPIRY_DAY_MS);
  }
  let parts;
  let match = raw.match(/\b((?:19|20)\d{2})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/);
  if (match) parts = match.slice(1).map(Number);
  else if ((match = raw.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.]((?:19|20)\d{2})\b/))) {
    parts = [Number(match[3]), Number(match[2]), Number(match[1])];
  } else if ((match = raw.match(/\b(?:([a-z]{3,})\.?\s+(\d{1,2})|(\d{1,2})\s+([a-z]{3,})\.?),?\s+((?:19|20)\d{2})\b/i))) {
    const month = months.indexOf((match[1] || match[4]).slice(0, 3).toLowerCase()) + 1;
    parts = [Number(match[5]), month, Number(match[2] || match[3])];
  }
  if (!parts) return null;
  const [year, month, day] = parts;
  const stamp = Date.UTC(year, month - 1, day);
  const date = new Date(stamp);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) return null;
  return stamp / EXPIRY_DAY_MS;
}
function portalExpiryStatus(result, now = new Date()) {
  if (result?.expired) return { type: "expired", percent: 0 };
  const rawExp = String(result?.expiry ?? "").trim();
  if (/^(?:[1-9]\d{8,10}|[1-9]\d{11,12})$/.test(rawExp)) {
    const tsMs = Number(rawExp) * (rawExp.length <= 11 ? 1000 : 1);
    if (tsMs <= now.getTime()) return { type: "expired", percent: 0 };
  }
  const day = portalExpiryDay(result?.expiry);
  if (Number.isFinite(day)) {
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / EXPIRY_DAY_MS;
    const days = day - today;
    if (days < 0) return { type: "expired", percent: 0 };
    return { type: days === 0 ? "today" : days <= 14 ? "urgent" : days <= 60 ? "soon" : "active",
      days, percent: Math.min(100, days * 100 / 365) };
  }
  if (/^(unlimited|lifetime|never|no expiry)$/i.test(rawExp)) return { type: "unlimited" };
  return { type: "unknown" };
}
function portalExpiryValue(value, allowTimestamp = true) {
  if (typeof value !== "number" && typeof value !== "string") return "";
  const raw = String(value).trim().slice(0, 80);
  if (/^(unlimited|lifetime|never|no expiry)$/i.test(raw)) return "unlimited";
  return Number.isFinite(portalExpiryDay(raw, allowTimestamp)) ? raw : "";
}
function desktopAccountFields(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return [];
  return [payload, payload.user_info, payload.account_info, payload.account, payload.subscription]
    .filter(value => value && typeof value === "object" && !Array.isArray(value));
}
function desktopAccountExpiry(payload, kind) {
  const fields = desktopAccountFields(payload);
  const expiryKeys = ["end_date", "exp_date", "expire_billing_date", "expire_date", "expiration_date",
    "expiration", "expiry", "expiry_date", "expiration_time", "expires_at", "valid_until"];
  for (const field of fields) {
    for (const key of expiryKeys) {
      const expiry = portalExpiryValue(field[key]);
      if (expiry) return expiry;
    }
  }
  // MAG panels commonly return a formatted expiry in "phone". Plain phone numbers
  // must never be interpreted as Unix timestamps.
  return kind === "portal" ? fields.map(field => portalExpiryValue(field.phone, false)).find(Boolean) || "" : "";
}
function desktopAccountResult(payloads, kind) {
  const values = payloads.flatMap(desktopAccountFields);
  const statuses = values.map(x => String(x.account_status ?? x.status ?? "").trim().toLowerCase()).filter(Boolean);
  const msgs = values.map(x => String(x.msg ?? x.status_msg ?? x.message ?? "").trim().toLowerCase()).filter(Boolean);
  let expiry = payloads.map(payload => desktopAccountExpiry(payload, kind)).find(Boolean) || "";
  if (statuses.includes("expired") || msgs.some(m => /\bexpired\b/i.test(m)) || portalExpiryStatus({ expiry }).type === "expired") {
    return { status: "expired", expiry, expired: true };
  }
  if (
    values.some(x => Stalker.flag(x.blocked)) ||
    statuses.some(x => /^(blocked|banned|disabled|inactive|not.?active|suspended|revoked|deleted|off|deactivated)$/.test(x)) ||
    (kind === "portal" && values.some(x => String(x.status ?? "").trim() === "2" && /block|ban|disabl|denied|error/i.test(String(x.msg ?? "")))) ||
    msgs.some(m => /(account|stb|mac|access).*(block|ban|disabl|denied|suspend|not.?active|invalid)/i.test(m))
  ) {
    return { status: "rejected", expiry };
  }
  if (kind === "xtream" && values.some(x => x.auth === false || String(x.auth) === "0")) {
    return { status: "rejected", expiry };
  }
  const identified = kind === "portal" && values.some(x => {
    const id = String(x.id ?? x.account_id ?? "").trim();
    return id && id !== "0" && id !== "-1";
  });
  // On Stalker/Ministra get_profile, status 0 and 1 are both valid active states when not blocked!
  const active = statuses.some(x => x === "active" || x === "enabled" || (kind === "portal" && (x === "0" || x === "1"))) ||
    (kind === "xtream" && values.some(x => x.auth === true || String(x.auth) === "1"));
  if (kind === "xtream" && active && !expiry && values.some(x => "exp_date" in x && (x.exp_date === null || x.exp_date === "" || String(x.exp_date) === "0"))) {
    expiry = "unlimited";
  }
  return { status: identified || active || expiry ? "online" : "unverified", expiry };
}
async function checkPortalExpiry(profile, signal) {
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(14000)]);
  const request = async (url, headers) => {
    const response = await nativeFetch(relayUrl(url, headers), { signal: requestSignal, cache: "no-store" });
    if (!response.ok) {
      response.body?.cancel().catch(() => {});
      throw new WebError("Source did not return account information", response.status);
    }
    return response;
  };
  const kind = profileKind(profile);
  try {
    if (kind === "portal") {
      const portal = new Stalker(profile, request);
      // Authorize explicitly first so 401/403 (refused MAC / blocked account) are never swallowed by accountInfo()
      await portal.authorize(true);
      signal.throwIfAborted();
      const accounts = [];
      await portal.accountInfo(account => {
        accounts.push(account);
        return !!(desktopAccountExpiry(account, kind) || desktopAccountExpiry(portal.authorizedProfile, kind));
      });
      signal.throwIfAborted();
      return desktopAccountResult([...accounts, portal.authorizedProfile], kind);
    }
    if (kind === "xtream") {
      const xtream = new Xtream(profile, request);
      const data = await xtream.api("", {}, "expiry-auth");
      signal.throwIfAborted();
      return desktopAccountResult([data?.user_info], kind);
    }
  } catch (error) {
    signal.throwIfAborted();
    const st = Number(error?.status || 0);
    const msg = String(error?.message || "");
    if (st === 401 || st === 403 || /portal reports this account blocked|refused the mac|refused this login|access denied|unauthorized/i.test(msg)) {
      return { status: "rejected", expiry: "" };
    }
  }
  return { status: "unverified", expiry: "" };
}

  const IMPORT_HOST_CFG = new Map();
  async function checkImportedProfile(profile, signal) {
    const ctrl = new AbortController();
    const stop = () => ctrl.abort();
    if (signal.aborted) return { status: "pending" };
    signal.addEventListener("abort", stop, { once: true });
    // 35s overall budget with 10s per-request ceiling; winning endpoint + UA + scheme cached per host!
    const timeout = setTimeout(stop, 35000);
    const kind = profileKind(profile);
    const streamHeaders = { "User-Agent": kind === "portal" ? UA : "VLC/3.0.20 LibVLC/3.0.20" };
    const request = async (url, headers, range) => {
      if (!/^https?:\/\//i.test(url)) throw new WebError("Unsupported URL", 400);
      const reqSig = AbortSignal.any([ctrl.signal, AbortSignal.timeout(10000)]);
      const res = await nativeFetch(relayUrl(url, headers), { signal: reqSig, cache: "no-store", headers: range });
      if (!res.ok) {
        // Keep 401/403/500 bodies readable for Stalker.raw() in case the panel sent valid JSON with a non-200 status
        if (kind === "portal" && (res.status === 401 || res.status === 403 || res.status === 500)) {
          return res;
        }
        if (res.body) res.body.cancel().catch(() => {});
        throw new WebError("Server answered " + res.status, res.status);
      }
      return res;
    };
    let expiry = "";
    let catalogued = false;
    try {
      if (kind === "m3u") {
        const res = await request(profile.portal, streamHeaders);
        const bytes = await readPrefix(res, 64 * 1024, (buf) => {
          if (hasMediaBytes(buf)) return true;
          const head = new TextDecoder().decode(buf.subarray(0, 4096)).trimStart();
          return head.startsWith("#EXTM3U") && /#EXTINF:/i.test(head);
        });
        const head = new TextDecoder().decode(bytes.subarray(0, 8192)).trimStart();
        const ok = hasMediaBytes(bytes) || (head.startsWith("#EXTM3U") && /(?:#EXTINF:|https?:\/\/)/i.test(head));
        return { status: ok ? "working" : "no_stream" };
      }
      if (kind === "xtream") {
        const xt = new Xtream(profile, request);
        const auth = await xt.api("", {}, "import-auth");
        if (!auth?.user_info) return { status: "auth_failed" };
        const acc = desktopAccountResult([auth.user_info], kind);
        expiry = acc.expiry || "";
        if (acc.status === "expired") return { status: "expired", expiry };
        if (acc.status === "rejected") {
          const st = str(auth.user_info.status).toLowerCase();
          return { status: /^(blocked|banned)$/.test(st) ? "blocked" : (String(auth.user_info.auth) === "0" || auth.user_info.auth === false) ? "auth_failed" : "inactive", expiry };
        }
        if (acc.status === "online") return { status: "working", expiry };
        catalogued = true;
        const cats = Xtream.asRows(await xt.api("get_live_categories").catch(() => null));
        if (cats.length) return { status: "working", expiry };
      } else {
        let hostKey = "";
        try { hostKey = new URL(profile.portal).host; } catch (_) {}
        const cached = hostKey ? IMPORT_HOST_CFG.get(hostKey) : null;
        const runStalker = async (targetProfile) => {
          const portal = new Stalker(targetProfile, request);
          if (cached) {
            if (!portal.endpoint && cached.endpoint) portal.endpoint = cached.endpoint;
            if (Number.isInteger(cached.uaIndex)) portal.uaIndex = cached.uaIndex;
          }
          await portal.authorize(true);
          if (hostKey && portal.endpoint) {
            IMPORT_HOST_CFG.set(hostKey, { endpoint: portal.endpoint, uaIndex: portal.uaIndex, scheme: new URL(portal.endpoint).protocol });
          }
          const info = await portal.accountInfo((a) => !!desktopAccountExpiry(a, kind)).catch(() => null);
          const acc = desktopAccountResult([info, portal.authorizedProfile], kind);
          expiry = acc.expiry || "";
          if (acc.status === "expired") return { status: "expired", expiry };
          if (acc.status === "rejected") return { status: "blocked", expiry };
          if (acc.status === "online") return { status: "working", expiry };
          catalogued = true;
          const cats = await portal.categories("itv").catch(() => []);
          if (cats.length) return { status: "working", expiry };
          return null;
        };
        const initialProfile = (cached && cached.scheme === "http:" && /^https:\/\//i.test(profile.portal))
          ? Object.assign({}, profile, { portal: "http://" + profile.portal.slice(8) })
          : profile;
        let out = null;
        try {
          out = await runStalker(initialProfile);
        } catch (err) {
          // If an imported https:// URL failed (TLS/502/403/timeout), automatically try http:// once
          if (/^https:\/\//i.test(initialProfile.portal) && !ctrl.signal.aborted && (err.status === 502 || err.status === 403 || err.status === 504 || err?.name === "TimeoutError")) {
            out = await runStalker(Object.assign({}, initialProfile, { portal: "http://" + initialProfile.portal.slice(8) }));
          } else {
            throw err;
          }
        }
        if (out) return out;
      }
      return { status: ctrl.signal.aborted ? "timeout" : "no_stream", expiry };
    } catch (error) {
      const status = ctrl.signal.aborted ? "timeout" : error.status === 401 ? "auth_failed"
        : error.status === 403 ? (/account blocked/i.test(error.message) ? "blocked" : "access_denied")
          : error?.name === "TimeoutError" ? "timeout"
            : catalogued ? "no_stream" : "unreachable";
      return { status, expiry, detail: String(error?.message || "").slice(0, 120) };
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", stop);
    }
  }

  API["connection-update"] = (url, body) => {
    const oldKey = Array.isArray(body && body.key) ? keyText(body.key) : "";
    if (!oldKey) throw new WebError("missing connection identity");
    const saved = store.profiles(), text = store.textProfiles();
    const all = activeProfiles();
    const current = all.find((x) => keyText(profileKey(x)) === oldKey);
    if (!current) throw new WebError("connection no longer exists; reload the list");
    const kind = profileKind(current);
    const f = formPayload(Object.assign({}, body, { kind }));
    const updated = Object.assign({}, current, f.raw, { name: f.name, source: "web" });
    if (kind === "xtream") {
      const ed = editorRow(current);
      if (ed.url === str(body.url).replace(/\/+$/, "") && ed.username === str(body.username) && ed.password === String(body.password || "")) updated.portal = current.portal;
    }
    updated.explicit_http_accepted = /^http:/i.test(updated.portal);
    const changed = keyText(profileKey(normalizeProfile(updated) || current)) !== oldKey;
    if (changed) {
      Object.assign(updated, { state: "Not checked", health: "unknown" });
      ["account_state", "expiry", "last_error", "last_success", "active_connections", "max_connections", "connections_source"].forEach((k) => delete updated[k]);
    }
    const p = normalizeProfile(updated, "web");
    if (!p) throw new WebError("edited connection is not valid");
    const newKey = keyText(profileKey(p));
    if (all.some((x) => keyText(profileKey(x)) !== oldKey && keyText(profileKey(x)) === newKey)) throw new WebError("another saved connection already uses these details");

    // Edited rows become saved rows (like the receiver); the old text row is hidden.
    const inSaved = saved.findIndex((x) => { const n = normalizeProfile(x); return n && keyText(profileKey(n)) === oldKey; });
    let rows = saved.slice();
    if (inSaved >= 0) rows[inSaved] = p;
    else {
      rows.push(p);
      if (text.some((x) => { const n = normalizeProfile(x); return n && keyText(profileKey(n)) === oldKey; })) {
        const dis = store.disabled();
        dis.push(body.key);
        store.setDisabled(dis);
      }
    }
    if (changed && inSaved >= 0) {
      const dis = store.disabled().filter((d) => keyText(d) !== newKey);
      store.setDisabled(dis);
    }
    // Reorder inside the selected group, keeping the other group's slots fixed.
    const group = kind === "portal" ? "stalker" : "xtream";
    const groupOf = (x) => { const n = normalizeProfile(x); return n ? (profileKind(n) === "portal" ? "stalker" : "xtream") : ""; };
    const slots = rows.map((x, i) => (groupOf(x) === group ? i : -1)).filter((i) => i >= 0);
    const ordered = slots.map((i) => rows[i]);
    const cur = ordered.findIndex((x) => { const n = normalizeProfile(x); return n && keyText(profileKey(n)) === newKey; });
    const target = Math.max(1, Math.min(parseInt(body.position, 10) || cur + 1, ordered.length));
    if (cur >= 0) {
      const [moved] = ordered.splice(cur, 1);
      ordered.splice(target - 1, 0, moved);
      slots.forEach((slot, i) => (rows[slot] = ordered[i]));
    }
    store.setProfiles(rows);
    CLIENTS.delete(accountId(current));
    return { ok: true, message: "Connection updated", connection: editorRow(p), count: rows.length };
  };
  API["connection-delete"] = (url, body) => {
    const key = Array.isArray(body && body.key) ? keyText(body.key) : "";
    if (!key) throw new WebError("missing connection identity");
    const before = store.profiles();
    const rows = before.filter((x) => { const n = normalizeProfile(x); return !(n && keyText(profileKey(n)) === key); });
    store.setProfiles(rows);
    if (store.textProfiles().some((x) => { const n = normalizeProfile(x); return n && keyText(profileKey(n)) === key; })) {
      const dis = store.disabled();
      if (!dis.some((d) => keyText(d) === key)) dis.push(body.key);
      store.setDisabled(dis);
    }
    return { ok: true, removed: before.length - rows.length, message: "Connection removed" };
  };

  

  API["connection-delete-by-id"] = (url, body) => {
    const id = String((body && body.id) || "").trim();
    if (!id) throw new WebError("missing connection id");
    const all = activeProfiles();
    const match = all.find((p) => accountId(p) === id);
    if (!match) return { ok: false, removed: 0, message: "Connection not found" };
    const key = keyText(profileKey(match));
    const before = store.profiles();
    const rows = before.filter((x) => { const n = normalizeProfile(x); return !(n && keyText(profileKey(n)) === key); });
    store.setProfiles(rows);
    if (store.textProfiles().some((x) => { const n = normalizeProfile(x); return n && keyText(profileKey(n)) === key; })) {
      const dis = store.disabled();
      if (!dis.some((d) => keyText(d) === key)) dis.push(profileKey(match));
      store.setDisabled(dis);
    }
    return { ok: true, removed: 1, message: "Connection removed" };
  };

  API["connection-reorder"] = (url, body) => {
    const ids = Array.isArray(body && body.ids) ? body.ids.map(String) : [];
    if (!ids.length) return { ok: false };
    const rank = new Map(ids.map((id, i) => [id, i]));
    const saved = store.profiles().slice();
    const text = store.textProfiles().slice();
    // Promote any reordered text profiles into saved profiles so order persists cleanly
    const merged = saved.concat(text.filter((t) => {
      const nt = normalizeProfile(t);
      if (!nt) return false;
      const kt = keyText(profileKey(nt));
      return !saved.some((s) => { const ns = normalizeProfile(s); return ns && keyText(profileKey(ns)) === kt; });
    }));
    merged.sort((a, b) => {
      const na = normalizeProfile(a), nb = normalizeProfile(b);
      const ia = na ? accountId(na) : "", ib = nb ? accountId(nb) : "";
      const ra = rank.has(ia) ? rank.get(ia) : 999999;
      const rb = rank.has(ib) ? rank.get(ib) : 999999;
      return ra - rb;
    });
    store.setProfiles(merged);
    return { ok: true, count: merged.length };
  };

  const originalDesktopCategories = API["browse/categories"];
  if (typeof originalDesktopCategories !== "function") throw new Error("Missing categories API");
  API["browse/categories"] = async (url, body) => {
    const result = await originalDesktopCategories(url, body);
    const profile = findProfile(q(url, "account"));
    if (profileKind(profile) === "xtream" && Array.isArray(result?.categories)
        && !result.categories.some((row) => String(row.id) === "*")) {
      result.categories.unshift({ id: "*", title: "All" });
      result.count = result.categories.length;
    }
    return result;
  };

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

  installAdultFilter({ API, q, cached, WebError });

  /* --------------------------------------------------- fetch interception */
  const nativeFetch = window.fetch.bind(window);
  function apiPath(input) {
    const raw = typeof input === "string" ? input : (input && input.url) || "";
    let u;
    try {
      u = new URL(raw, location.href);
    } catch (_) {
      return null;
    }
    if (u.origin !== location.origin) return null;
    const m = u.pathname.match(/\/api\/(.+)$/);
    return m ? { name: m[1].replace(/\/+$/, ""), url: u } : null;
  }
  window.fetch = async function (input, init) {
    if (init && init.__usNative) {
      const clean = Object.assign({}, init);
      delete clean.__usNative;
      return nativeFetch(input, clean);
    }
    const hit = apiPath(input);
    if (!hit || !API[hit.name]) return nativeFetch(input, init);
    await ready;
    let body = null;
    if (init && init.body) {
      try {
        body = JSON.parse(init.body);
      } catch (_) {
        body = null;
      }
    }
    try {
      const out = await API[hit.name](hit.url, body, init?.signal);
      if (out && out.__file) {
        const blob = new Blob([out.__file.body], { type: out.__file.type });
        return new Response(blob, { status: 200, headers: { "Content-Type": out.__file.type } });
      }
      return new Response(JSON.stringify(out), { status: 200, headers: { "Content-Type": "application/json" } });
    } catch (e) {
      if (init?.signal?.aborted) throw init.signal.reason;
      const status = (e && e.status) || 500;
      if (!(e instanceof WebError)) console.error("[Ultra Stalker Web]", hit.name, e);
      return new Response(JSON.stringify({ ok: false, error: (e && e.message) || "Unavailable" }), { status, headers: { "Content-Type": "application/json" } });
    }
  };

  /* ---------------------------------------------- artwork for the pages */
  function art(token, media) {
    let entry;
    try {
      entry = cached(token);
    } catch (_) {
      return "";
    }
    try {
      const p = findProfile(entry.account);
      return client(p).art(entry.item, entry.media) || (entry.poster ? imageUrl(entry.poster) : "");
    } catch (_) {
      return "";
    }
  }
  function backdrop(token, { landscape = false } = {}) {
    let entry;
    try {
      entry = cached(token);
    } catch (_) {
      return "";
    }
    const row = entry.item || {};
    // Phones: a tall picture fits the screen; a wide backdrop would be cut to a slice.
    if (!landscape && !document.documentElement.classList.contains("us-app") && entry.portrait && window.matchMedia && window.matchMedia("(max-width: 1099px)").matches) return entry.portrait;
    if (entry.backdrop) return entry.backdrop;
    const v = row.backdrop_url || row.backdrop || row.backdrop_path || "";
    if (!v) return "";
    try {
      const p = findProfile(entry.account);
      const base = profileKind(p) === "xtream" ? (xtreamCreds(p.portal) || {}).base : p.portal;
      return imageUrl(Array.isArray(v) ? v[0] : v, base);
    } catch (_) {
      return imageUrl(v);
    }
  }

  /* Until the relay Worker is deployed the pages can't reach any server: say so once. */
  document.addEventListener("DOMContentLoaded", () => {
    if (relayBase()) return;
    const at = document.querySelector("main.shell");
    if (!at) return;
    const note = document.createElement("div");
    note.className = "empty";
    note.style.margin = "0 0 14px";
    note.textContent = "The website relay is being set up. Saved servers and backups work now; browsing and playing start working as soon as it is ready.";
    at.parentNode.insertBefore(note, at);
  });

  window.USEngine = {
    version: 2,
    ready,
    relayBase,
    relayUrl,
    art,
    backdrop,
    extras: (token) => EXTRAS.get(token) || null,
    tmdbGet,
    store,
    normalizeProfile,
    appendProfiles,
    checkImportedProfile,
    checkPortalExpiry,
    desktopMetadataTitle,
    desktopTitleYear,
    recentLive,
    noteLiveStarted,
    async featuredMedia(token, account, media) {
      const saved = cached(token);
      if (saved.account !== account || saved.media !== media) return null;
      const { entry, d } = await detailsFor(token);
      return {
        title: d.tmdb?.title || "", logo: d.tmdb?.logo || "", poster: d.tmdb?.poster || art(token, media),
        backdrop: entry.backdrop || "", year: d.year || "", genres: d.genres || [],
        rating: d.rating || 0, runtime: Number(d.runtime) || 0,
      };
    },
    xtreamCreds,
    xtreamPlaylist,
    looksLikeM3u,
    profileKey,
    keyText,
    profileKind,
    activeProfiles,
    contentKey,
    canonicalMac,
    parseTextImports,
    resetClients: () => CLIENTS.clear(),
    entry: (token) => cached(token),
    hasWatchItem(token, account, media) {
      try {
        const entry = cached(token);
        return entry.account === account && entry.media === media;
      } catch (_) {
        return false;
      }
    },
    adopt: (entry) => remember(entry.account, entry.media, entry.item, { parent: entry.parent || "", category: entry.category || "", category_title: entry.category_title || "" }),
    accountId,
    findProfile,
    playHeaders,
  };

  /* portals.txt / portal.txt from a receiver backup: one portal URL followed by its
     MAC addresses (or both on one line), M3U links and Xtream logins. */
  function parseTextImports(text) {
    const out = [];
    let current = "";
    let xt = { base: "", user: "", pass: "" };
    const flushXt = () => {
      if (xt.base && xt.user && xt.pass) out.push({ portal: xtreamPlaylist(/^https?:/i.test(xt.base) ? xt.base : "http://" + xt.base, xt.user, xt.pass), source: "text", source_type: "m3u", playlist_mode: "xtream" });
      xt = { base: "", user: "", pass: "" };
    };
    for (const rawLine of String(text || "").split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) {
        flushXt();
        current = "";
        continue;
      }
      if (/^(#|;|\/\/)/.test(line)) continue;
      const lab = (name) => {
        const m = line.match(new RegExp("\\b" + name + "\\s*[:=]\\s*(\\S+)", "i"));
        return m ? m[1] : "";
      };
      const user = lab("username") || lab("user"), pass = lab("password") || lab("pass");
      const urlMatch = line.match(/https?:\/\/[^\s"'<>]+/i);
      const url = urlMatch ? urlMatch[0].replace(/[.,;]+$/, "") : "";
      if (url && looksLikeM3u(url)) {
        out.push({ portal: url, source: "text", source_type: "m3u" });
        continue;
      }
      if (user || pass) {
        if (url) xt.base = url;
        if (user) xt.user = user;
        if (pass) xt.pass = pass;
        if (xt.base && xt.user && xt.pass) flushXt();
        continue;
      }
      if (url) current = url;
      const macs = line.match(/[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}/g) || [];
      if (current && macs.length) for (const mac of macs) out.push({ portal: current, mac: canonicalMac(mac), source: "text", source_type: "stalker" });
    }
    flushXt();
    return out;
  }
})();
