/* Ultra Stalker Web — the app shell (phone and computer).

   Computer (1100px and wider): a menu on the right, a top bar, the content using
   the whole width, and the Live TV screen.
   Phone and tablet: a top bar with the source picker and a tab bar at the bottom.
   The receiver page's own elements are moved, not copied, so all of its code keeps
   working unchanged. */
(function () {
  "use strict";
  const WIDE = window.matchMedia("(min-width: 1100px)");
  // The Windows program is always laid out for a computer, whatever its window size.
  const DESK = (WIDE.matches || (document.documentElement.classList.contains("us-app") && !document.documentElement.classList.contains("us-web")) || /[?&]desk=1/.test(location.search)) && !/[?&]phone=1/.test(location.search);
  // (not in the program: its layout never changes, and the mini player is a small window)
  WIDE.addEventListener("change", () => !document.documentElement.classList.contains("us-app") && location.reload());
  const $ = (id) => document.getElementById(id);
  const AR = !(window.USLang && !window.USLang.ar);
  const T = (en, ar) => (AR ? ar : en);
  /* Calendar days and a 365-day scale, as on the receiver's Portals cards. */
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

function portalExpiryValue(value, allowTimestamp = true) {
  if (typeof value !== "number" && typeof value !== "string") return "";
  const raw = String(value).trim().slice(0, 80);
  if (/^(unlimited|lifetime|never|no expiry)$/i.test(raw)) return "unlimited";
  return Number.isFinite(portalExpiryDay(raw, allowTimestamp)) ? raw : "";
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

function createPortalExpiry({ check, translate, getProfiles }) {
  const key = "us-desktop-portal-expiry-v1";
  const ttl = 6 * 60 * 60 * 1000;
  const retryDelay = 15 * 60 * 1000;
  let cache;
  try { cache = new Map(Object.entries(JSON.parse(localStorage.getItem(key)) || {})); }
  catch (_) { cache = new Map(); }
  for (const [cid, rec] of [...cache]) {
    if (rec && rec.status === "rejected" && rec.expiry && portalExpiryStatus(rec).type !== "expired") cache.delete(cid);
  }
  const cards = new Map();
  const inFlight = new Map();
  const retryAt = new Map();
  const deleting = new Set();
  let active = false;
  let pending = 0;
  let saveTimer = 0;
  let displayDay;
  let batch = null;
  let lastBatch = null;
  let checkButton = null, cleanButton = null;
  let checkNote = null;
  let grid = null;
  let originalOrder = [];
  let activeFirst = false;
  let orderFrame = 0;

  function queueSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { localStorage.setItem(key, JSON.stringify(Object.fromEntries(cache))); }
      catch (_) { /* Storage is optional. */ }
    }, 200);
  }

  function applyOrder() {
    cancelAnimationFrame(orderFrame);
    orderFrame = 0;
    if (!grid) return;
    const original = originalOrder.filter(element => element.parentNode === grid);
    const ordered = activeFirst
      ? original.filter(element => element.dataset.accountActive === "true")
        .concat(original.filter(element => element.dataset.accountActive !== "true"))
      : original;
    let next = grid.querySelector(".dk-src-none");
    for (const element of ordered.reverse()) {
      if (element.nextElementSibling !== next) {
        if (grid.moveBefore) grid.moveBefore(element, next);
        else grid.insertBefore(element, next);
      }
      next = element;
    }
  }

  function paint(id) {
    const card = cards.get(id);
    if (!card) return;
    const record = cache.get(id);
    const state = portalExpiryStatus(record || { expiry: card.profile.expiry });
    const status = record?.status;
    const isActive = String(status === "online" && state.type !== "expired");
    if (card.element.dataset.accountActive !== isActive) {
      card.element.dataset.accountActive = isActive;
      if (activeFirst && !orderFrame) orderFrame = requestAnimationFrame(applyOrder);
    }
    let label;
    switch (state.type) {
      case "expired": label = translate("Expired", "انتهى الاشتراك"); break;
      case "today": label = translate("Expires today", "ينتهي اليوم"); break;
      case "unlimited": label = translate("Unlimited", "غير محدد المدة"); break;
      case "unknown": label = status === "online"
        ? translate("Expiry not reported", "السيرفر لم يرسل تاريخ الانتهاء")
        : translate("Expiry unavailable", "تاريخ الانتهاء غير متاح"); break;
      default:
        label = translate(state.days === 1 ? "1 day left" : `${state.days} days left`,
          state.days === 1 ? "متبقي يوم واحد" : state.days === 2 ? "متبقي يومان" :
          state.days <= 10 ? `متبقي ${state.days} أيام` : `متبقي ${state.days} يومًا`);
    }
    card.row.dataset.state = state.type;
    card.label.textContent = label;
    const isCheckingNow = !!(batch && inFlight.has(id));
    const shownStatus = isCheckingNow ? "checking" : (status === "online" && state.type === "expired" ? "expired" : status);
    card.connection.dataset.status = shownStatus || "";
    const statusLabels = {
      checking: translate("Checking…", "جاري الفحص…"),
      online: translate("Account active", "الحساب نشط"),
      expired: translate("Expired", "منتهي"),
      rejected: translate("Account rejected", "الحساب مرفوض"),
      unverified: translate("Check inconclusive", "الفحص غير حاسم"),
    };
    card.connection.textContent = state.type === "expired" && shownStatus === "expired" ? "" : statusLabels[shownStatus] || "";
    card.connection.hidden = !card.connection.textContent;
    card.track.hidden = state.percent === undefined;
    if (!card.track.hidden) card.fill.style.width = `${Math.max(state.percent, state.days > 0 ? 1 : 0)}%`;
    updateCleanButton();
  }

  function deadIds() {
    const out = [];
    for (const [id, card] of cards) {
      const rec = cache.get(id);
      const st = portalExpiryStatus(rec || { expiry: card.profile.expiry });
      const s = rec?.status || "";
      if (st.type === "expired" || s === "expired" || s === "rejected") out.push(id);
    }
    return out;
  }
  function updateCleanButton() {
    if (!cleanButton) return;
    const n = deadIds().length;
    cleanButton.hidden = n === 0;
    cleanButton.disabled = n === 0 || !!batch;
    const lbl = cleanButton.querySelector("span");
    if (lbl) lbl.textContent = translate(`Clean Dead (${n})`, `تنظيف المنتهي (${n})`);
  }
  async function cleanDeadPortals() {
    const ids = deadIds();
    if (!ids.length) return;
    const ok = window.confirm(
      translate(
        `Remove ${ids.length} expired or rejected portals permanently?`,
        `هل تريد حذف ${ids.length} بورتال منتهي أو مرفوض نهائياً؟`
      )
    );
    if (!ok) return;
    if (cleanButton) cleanButton.disabled = true;
    for (const id of ids) {
      const card = cards.get(id);
      if (card) {
        const del = card.row.querySelector(".dk-expiry-delete");
        await remove(id, del);
      }
    }
    updateCleanButton();
  }
  function updateCheckButton() {
    if (!checkButton) return;
    const total = [...cards.values()].filter(card => card.kind !== "m3u").length;
    checkButton.disabled = !!batch || !total;
    checkButton.setAttribute("aria-busy", String(!!batch));
    updateCleanButton();
    checkButton.querySelector("span").textContent = batch
      ? translate(`Checking ${batch.done}/${batch.total}`, `جاري الفحص ${batch.done}/${batch.total}`)
      : translate("Check All", "فحص الكل");
    if (checkNote) {
      const s = batch || lastBatch;
      checkNote.textContent = s ? translate(
        `${s.done}/${s.total} checked · ${s.online} active · ${s.expired} expired · ${s.rejected} rejected · ${s.unverified} inconclusive${s.skipped ? ` · ${s.skipped} M3U skipped` : ""}`,
        `تم فحص ${s.done}/${s.total} · ${s.online} نشط · ${s.expired} منتهي · ${s.rejected} مرفوض · ${s.unverified} غير حاسم${s.skipped ? ` · ${s.skipped} M3U تم تخطيه` : ""}`) : "";
      checkNote.hidden = !s;
    }
  }

  function finishItem(id, outcome) {
    if (!batch || !batch.ids.delete(id)) return;
    if (outcome === "skipped") { batch.skipped++; batch.total--; }
    else { batch.done++; batch[outcome]++; }
    if (!batch.ids.size) { lastBatch = batch; batch = null; }
    updateCheckButton();
  }

  function startAll() {
    if (batch) return;
    const ids = new Set([...cards].filter(([id, card]) => card.kind !== "m3u" && !deleting.has(id)).map(([id]) => id));
    if (!ids.size) return;
    batch = { ids, total: ids.size, done: 0, online: 0, expired: 0, rejected: 0, unverified: 0,
      skipped: [...cards.values()].filter(card => card.kind === "m3u").length };
    lastBatch = null;
    updateCheckButton();
    schedule(0);
  }

  function schedule(delay = 100) {
    clearTimeout(pending);
    if ((batch || (active && !document.hidden)) && cards.size) pending = setTimeout(pump, batch ? 10 : delay);
  }

  function pump() {
    const maxConcurrent = batch ? 6 : 3;
    if ((!batch && (!active || document.hidden)) || inFlight.size >= maxConcurrent) return;
    const now = Date.now();
    const day = new Date(now).toDateString();
    if (day !== displayDay) {
      displayDay = day;
      for (const id of cards.keys()) paint(id);
    }
    let next = now + ttl;
    for (const [id, card] of cards) {
      if (card.kind === "m3u" || inFlight.has(id) || deleting.has(id)) continue;
      if (batch && !batch.ids.has(id)) continue;
      const record = cache.get(id);
      const needsExpiryRefresh = record?.status === "online" && !record.expiryChecked && !portalExpiryValue(record.expiry);
      const due = Math.max(Number(retryAt.get(id)) || 0, !needsExpiryRefresh && record?.checkedAt ? record.checkedAt + ttl : 0);
      if (!batch && due > now) { next = Math.min(next, due); continue; }
      const controller = new AbortController();
      let timedOut = false;
      const checkTimer = setTimeout(() => { timedOut = true; controller.abort(); }, 15000);
      inFlight.set(id, controller);
      if (batch) paint(id);
      let outcome = "unverified";
      Promise.resolve().then(() => check(card.profile, controller.signal)).then((result) => {
        if (!controller.signal.aborted && result && cards.has(id) && !deleting.has(id)) {
          const state = portalExpiryStatus(result);
          outcome = state.type === "expired" && result.status !== "unverified" ? "expired" : result.status || "unverified";
          const keep = state.type === "unknown";
          const previous = portalExpiryValue(record?.expiry) || portalExpiryValue(card.profile.expiry);
          const expiry = keep && outcome === "online" && portalExpiryStatus({ expiry: previous }).type === "expired"
            ? "" : keep ? previous : result.expiry;
          cache.set(id, { expiry, status: outcome, expiryChecked: true,
            expired: keep ? outcome === "unverified" && !!record?.expired : !!result.expired,
            checkedAt: outcome === "unverified" ? 0 : Date.now() });
          if (outcome === "unverified") retryAt.set(id, Date.now() + retryDelay);
          else retryAt.delete(id);
          queueSave();
        }
      }).catch(() => {
        if ((!controller.signal.aborted || timedOut) && cards.has(id)) {
          retryAt.set(id, Date.now() + retryDelay);
          cache.set(id, { ...record, expiry: record?.expiry || card.profile.expiry, status: "unverified", checkedAt: 0 });
          queueSave();
        }
      }).finally(() => {
        clearTimeout(checkTimer);
        inFlight.delete(id);
        if (cards.has(id)) paint(id);
        if (!controller.signal.aborted || timedOut) finishItem(id, outcome);
        try { window.dispatchEvent(new CustomEvent("us-portal-expiry-updated")); } catch (_) {}
        schedule();
      });
      if (inFlight.size >= maxConcurrent) return;
    }
    if (!batch) schedule(Math.max(1000, Math.min(next - now, 60 * 1000)));
  }

  function refresh() {
    clearTimeout(pending);
    if (batch || (active && !document.hidden)) {
      for (const id of cards.keys()) paint(id);
      schedule(400);
    } else {
      for (const controller of inFlight.values()) controller.abort();
    }
  }
  document.addEventListener("visibilitychange", refresh);

  async function remove(id, button) {
    if (deleting.has(id)) return;
    const entry = getProfiles().get(id);
    if (!entry) return;
    const name = cards.get(id)?.element.querySelector(".dk-src-name")?.textContent || entry.profile.name || translate("this source", "هذا السيرفر");
    if (!window.confirm(translate(`Remove “${name}” from your saved sources?`, `حذف «${name}» من السيرفرات المحفوظة؟`))) return;
    deleting.add(id);
    button.disabled = true;
    try {
      const engine = window.USEngine;
      const response = await fetch("api/connection-delete", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: engine.profileKey(entry.profile) }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error("Remove failed");
      inFlight.get(id)?.abort();
      cards.get(id)?.element.remove();
      cards.delete(id);
      cache.delete(id);
      retryAt.delete(id);
      try {
        const favs = new Set(JSON.parse(localStorage.getItem("us-portal-favorites") || "[]"));
        if (favs.delete(id)) localStorage.setItem("us-portal-favorites", JSON.stringify([...favs]));
        const boxEl = document.getElementById("dkWelcome");
        if (boxEl) {
          const favCount = [...boxEl.querySelectorAll('.dk-src[data-fav="1"]')].filter(el => el.dataset.v !== id).length;
          const favBadge = boxEl.querySelector('.dk-ptabs button[data-g="favorites"] i');
          if (favBadge) favBadge.textContent = String(favCount);
          const favEmpty = boxEl.querySelector(".dk-src-fav-empty");
          const gridEl = boxEl.querySelector(".dk-sources");
          if (favEmpty && gridEl) favEmpty.hidden = !(gridEl.dataset.show === "favorites" && favCount === 0);
        }
      } catch (_) {}
      finishItem(id, "skipped");
      queueSave();
      try { if (localStorage.getItem("us-web-last-src") === id) localStorage.removeItem("us-web-last-src"); } catch (_) {}
      // The existing desktop observer redraws the cards and counts on option changes.
      const select = document.getElementById("browseAccount");
      if (select) {
        [...select.options].find(option => option.value === id)?.remove();
        const count = document.getElementById("accountCount");
        const n = [...select.options].filter(option => option.value).length;
        if (count) count.textContent = `${n} saved source${n === 1 ? "" : "s"}`;
      }
      updateCheckButton();
    } catch (_) {
      window.alert(translate("Unable to remove this source. Please try again.", "تعذر حذف السيرفر. حاول مرة أخرى."));
    } finally {
      deleting.delete(id);
      button.disabled = false;
      schedule(0);
    }
  }

  function installControls(box) {
    if (!document.getElementById("us-portal-controls-style")) {
      const style = document.createElement("style");
      style.id = "us-portal-controls-style";
      style.textContent = `
        #dkWelcome .dk-expiry-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-inline:auto 12px}
        #dkWelcome .dk-expiry-check{display:inline-flex;align-items:center;gap:8px;white-space:nowrap;background:linear-gradient(135deg,#f6e4b8,#d9b775);color:#201709;border:1px solid #ead09b;border-radius:11px;padding:8px 13px;font:inherit;font-weight:750;cursor:pointer}
        #dkWelcome .dk-expiry-check:disabled{opacity:.65;cursor:default}
        #dkWelcome .dk-active-sort{white-space:nowrap;background:#ffffff0c;color:#f0dab2;border:1px solid #ead09b42;border-radius:11px;padding:8px 13px;font:inherit;font-weight:750;cursor:pointer}
        #dkWelcome .dk-active-sort[aria-pressed="true"]{background:#d9b775;color:#201709;border-color:#ead09b}
        #dkWelcome .dk-expiry-check svg,#dkWelcome .dk-expiry-delete svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
        #dkWelcome .dk-expiry-check[aria-busy="true"] svg{animation:dkExpirySpin 1.4s linear infinite}
        @keyframes dkExpirySpin{to{transform:rotate(360deg)}}
        #dkWelcome .dk-expiry-note{display:block;margin:0 0 12px;padding:8px 12px;border-inline-start:2px solid #d9b775;border-radius:6px;background:rgba(255,255,255,.07);color:#dfd4b5;font-size:12px}
        #dkWelcome .dk-expiry-note[hidden]{display:none}
        #dkWelcome .dk-src-expiry-lines{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;min-width:0}
        #dkWelcome .dk-src-expiry-state{display:inline-flex;align-items:center;gap:5px;max-width:100%;padding:3px 7px;border-radius:7px;background:rgba(255,255,255,.08);font-size:10.5px;font-weight:600;color:#c7d0c0}
        #dkWelcome .dk-src-expiry-state::before{content:"";width:5px;height:5px;flex:none;border-radius:50%;background:currentColor}
        #dkWelcome .dk-src-expiry-state[hidden]{display:none}
        #dkWelcome .dk-src-expiry-state[data-status="checking"]{color:#f0dab2}
        #dkWelcome .dk-src-expiry-state[data-status="online"]{color:#97d4ad}
        #dkWelcome .dk-src-expiry-state:is([data-status="rejected"],[data-status="expired"]){color:#ffac9d}
        #dkWelcome .dk-src-expiry{grid-template-columns:minmax(0,1fr) auto;align-items:center}
        #dkWelcome .dk-src-expiry-track{grid-column:1/-1}
        #dkWelcome .dk-expiry-delete{display:grid;place-items:center;width:26px;height:25px;padding:0;border:1px solid transparent;border-radius:8px;background:none;color:#b9bfa9;cursor:pointer}
        #dkWelcome .dk-expiry-delete:hover{background:rgba(245,90,78,.16);color:#ff9187;border-color:#c76e66}
        #dkWelcome .dk-expiry-delete:disabled{opacity:.4;cursor:default}
        #dkWelcome .dk-src-arrow{cursor:pointer;padding:0;font-family:inherit}
        #dkWelcome :is(.dk-active-sort,.dk-expiry-check,.dk-expiry-delete,.dk-src-arrow):focus-visible{outline:2px solid #f5d894;outline-offset:2px}
        html.us-app body.desk #dkWelcome.dk-compact .dk-src[hidden]:not(#_):not(#__){display:none!important}
      `;
      document.head.append(style);
    }
    const heading = box.querySelector(".dk-row-h");
    checkButton = null; checkNote = null;
    if (!heading) return;
    const wrap = document.createElement("span");
    wrap.className = "dk-expiry-actions";
    const sortButton = document.createElement("button");
    sortButton.type = "button";
    sortButton.className = "dk-active-sort";
    sortButton.textContent = translate("Active first", "النشطة أولًا");
    sortButton.setAttribute("aria-pressed", String(activeFirst));
    sortButton.addEventListener("click", () => {
      activeFirst = !activeFirst;
      sortButton.setAttribute("aria-pressed", String(activeFirst));
      applyOrder();
    });
    checkButton = document.createElement("button");
    checkButton.type = "button";
    checkButton.className = "dk-expiry-check";
    checkButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5M20 12a8 8 0 0 0-14-5M4 12a8 8 0 0 0 14 5"/></svg><span></span>';
    checkButton.addEventListener("click", event => { event.stopPropagation(); startAll(); });
    checkNote = document.createElement("span");
    checkNote.className = "dk-expiry-note";
    checkNote.setAttribute("role", "status");
    cleanButton = document.createElement("button");
    cleanButton.type = "button";
    cleanButton.className = "dk-clean-dead";
    cleanButton.hidden = true;
    cleanButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/></svg><span></span>';
    cleanButton.addEventListener("click", event => { event.stopPropagation(); void cleanDeadPortals(); });
    wrap.append(cleanButton, sortButton, checkButton);
    heading.insertBefore(wrap, heading.lastElementChild);
    (box.querySelector(".dk-ptabs") || heading).after(checkNote);
    updateCheckButton();
  }

  return {
    setActive(value) {
      if (active === value) return;
      active = value;
      refresh();
    },
    render(box) {
      const profiles = getProfiles();
      let removed = false;
      for (const id of cache.keys()) {
        if (!profiles.has(id)) { cache.delete(id); removed = true; }
      }
      for (const [id, controller] of inFlight) if (!profiles.has(id)) controller.abort();
      if (batch) for (const id of [...batch.ids]) if (!profiles.has(id)) finishItem(id, "skipped");
      if (removed) queueSave();
      cards.clear();
      grid = box.querySelector(".dk-sources");
      if (!grid) { checkButton = null; checkNote = null; return; }
      const buttons = [...grid.querySelectorAll(".dk-src[data-v]")];
      buttons.sort((a, b) => Number(b.dataset.g === grid.dataset.show) - Number(a.dataset.g === grid.dataset.show));
      for (const button of buttons) {
        const id = button.dataset.v;
        const entry = profiles.get(id);
        if (!entry) continue;
        // Separate native Open and Delete buttons; no nested interactive buttons.
        const element = document.createElement("div");
        for (const attr of button.attributes) if (attr.name !== "type") element.setAttribute(attr.name, attr.value);
        element.append(...button.childNodes);
        button.replaceWith(element);
        const arrow = element.querySelector(".dk-src-arrow");
        if (arrow) {
          const open = document.createElement("button");
          open.type = "button";
          open.className = arrow.className;
          open.textContent = arrow.textContent;
          open.setAttribute("aria-label", translate("Open source", "فتح السيرفر") + ": " + (element.querySelector(".dk-src-name")?.textContent || ""));
          arrow.replaceWith(open);
        }
        const row = document.createElement("span");
        row.className = "dk-src-expiry";
        row.innerHTML = '<span class="dk-src-expiry-lines"><span class="dk-src-expiry-label"></span><small class="dk-src-expiry-state" hidden></small></span><span class="dk-card-actions"><button class="dk-expiry-copy" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button><button class="dk-expiry-fav" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.85 5.78 6.38.93-4.62 4.5 1.09 6.36L12 17.36l-5.7 3.01 1.09-6.36-4.62-4.5 6.38-.93L12 2.8z"/></svg></button><button class="dk-expiry-delete" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7"/></svg></button></span><span class="dk-src-expiry-track" aria-hidden="true"><span></span></span>';
        const copyBtn = row.querySelector(".dk-expiry-copy");
        const copyLbl = translate("Copy portal & MAC", "نسخ البورتال والـ MAC");
        copyBtn.title = copyLbl;
        copyBtn.setAttribute("aria-label", copyLbl);
        copyBtn.addEventListener("click", event => {
          event.preventDefault();
          event.stopPropagation();
          const p = entry.profile || {};
          const text = p.mac && String(p.source_type || "").toLowerCase() !== "m3u"
            ? `${p.portal || ""}\nMAC: ${p.mac}`
            : String(p.portal || "");
          const done = () => {
            copyBtn.classList.add("copied");
            const prev = copyBtn.innerHTML;
            copyBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
            setTimeout(() => {
              copyBtn.classList.remove("copied");
              copyBtn.innerHTML = prev;
            }, 1400);
          };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done).catch(() => {
              const ta = document.createElement("textarea");
              ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
              document.body.appendChild(ta); ta.select();
              try { document.execCommand("copy"); } catch (_) {}
              ta.remove(); done();
            });
          } else {
            const ta = document.createElement("textarea");
            ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
            document.body.appendChild(ta); ta.select();
            try { document.execCommand("copy"); } catch (_) {}
            ta.remove(); done();
          }
        });
        const favBtn = row.querySelector(".dk-expiry-fav");
        const syncFavBtn = (on) => {
          element.dataset.fav = on ? "1" : "0";
          favBtn.classList.toggle("on", on);
          favBtn.setAttribute("aria-pressed", String(on));
          const favLbl = on ? translate("Remove from Favorites", "إزالة من المفضلة") : translate("Add to Favorites", "إضافة للمفضلة");
          favBtn.title = favLbl;
          favBtn.setAttribute("aria-label", favLbl + ": " + (element.querySelector(".dk-src-name")?.textContent || ""));
        };
        let initFav = element.dataset.fav === "1";
        try {
          const savedFavs = new Set(JSON.parse(localStorage.getItem("us-portal-favorites") || "[]"));
          initFav = savedFavs.has(id);
        } catch (_) {}
        syncFavBtn(initFav);
        favBtn.addEventListener("click", event => {
          event.preventDefault();
          event.stopPropagation();
          let favSet = new Set();
          try { favSet = new Set(JSON.parse(localStorage.getItem("us-portal-favorites") || "[]")); } catch (_) {}
          const next = !favSet.has(id);
          if (next) favSet.add(id);
          else favSet.delete(id);
          try { localStorage.setItem("us-portal-favorites", JSON.stringify([...favSet])); } catch (_) {}
          syncFavBtn(next);
          const favCount = [...grid.querySelectorAll('.dk-src[data-fav="1"]')].length;
          const favBadge = box.querySelector('.dk-ptabs button[data-g="favorites"] i');
          if (favBadge) favBadge.textContent = String(favCount);
          const favEmpty = grid.querySelector(".dk-src-fav-empty");
          if (favEmpty) favEmpty.hidden = !(grid.dataset.show === "favorites" && favCount === 0);
        });
        const del = row.querySelector(".dk-expiry-delete");
        const label = translate("Remove saved source", "حذف السيرفر المحفوظ");
        del.title = label;
        del.setAttribute("aria-label", label + ": " + (element.querySelector(".dk-src-name")?.textContent || ""));
        del.disabled = deleting.has(id);
        del.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); void remove(id, del); });
        element.append(row);
        cards.set(id, { ...entry, element, row, label: row.querySelector(".dk-src-expiry-label"),
          connection: row.querySelector(".dk-src-expiry-state"), track: row.lastElementChild,
          fill: row.lastElementChild.firstElementChild });
        paint(id);
      }
      originalOrder = [...grid.querySelectorAll(".dk-src[data-v]")];
      applyOrder();
      installControls(box);
      schedule(400);
    },
  };
}

  const portalExpiry = DESK && document.documentElement.classList.contains("us-app") ? createPortalExpiry({
    translate: T,
    check: (profile, signal) => window.USEngine.checkPortalExpiry(profile, signal),
    getProfiles: () => {
      const engine = window.USEngine;
      return new Map(engine.activeProfiles().map((profile) =>
        [engine.accountId(profile), { profile, kind: engine.profileKind(profile) }]));
    },
  }) : null;
  const ICON = {
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>',
    star: '<svg viewBox="0 0 24 24"><path d="M12 2.8l2.8 5.9 6.4.9-4.7 4.5 1.2 6.4L12 17.4l-5.7 3.1 1.2-6.4L2.8 9.6l6.4-.9z"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    servers: '<svg viewBox="0 0 24 24"><rect x="3.5" y="4" width="17" height="6.5" rx="2"/><rect x="3.5" y="13.5" width="17" height="6.5" rx="2"/><path d="M7 7.3h.01M7 16.8h.01"/></svg>',
    importFile: '<svg viewBox="0 0 24 24"><path d="M13 3.5H6a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5zM13 3.5v6h6M12 11.5v6m-2.5-2.5L12 17.5l2.5-2.5"/></svg>',
    backup: '<svg viewBox="0 0 24 24"><path d="M6.5 17.5a4.5 4.5 0 0 1 .6-9 6 6 0 0 1 11.6 1.6 3.7 3.7 0 0 1 .3 7.4"/><path d="M12 11v9"/><path d="m8.6 16.6 3.4 3.4 3.4-3.4"/></svg>',
    home: '<svg viewBox="0 0 24 24"><path d="M3 10.8 12 3l9 7.8"/><path d="M5.6 9.6V21h12.8V9.6"/></svg>',
  };
  const eImg = (name) => `<img class="us-enigma-ic" src="ui/enigma/${name}.png" alt="">`;
  ICON.portals = eImg("portals");
  ICON.live = eImg("live");
  ICON.movies = eImg("movies");
  ICON.series = eImg("series");
  ICON.searchEnigma = eImg("search");
  ICON.favoritesEnigma = eImg("favorites");
  ICON.catchup = eImg("catchup");
  const NAV = [
    ["portals", "Portals", "البورتالات", ICON.portals],
    ["itv", "Live TV", "البث المباشر", ICON.live],
    ["vod", "Movies", "الأفلام", ICON.movies],
    ["series", "Series", "المسلسلات", ICON.series],
    ["search", "Search", "البحث", ICON.searchEnigma],
    ["fav", "Favorites", "المفضلة", ICON.favoritesEnigma],
  ];

  let BROWSE = false;
  // Cinematic details: mark rating / year chips and give episode cards artwork.
  function decorateDetails() {
    document.querySelectorAll(".series-cinematic .series-chip:not([data-dk])").forEach((c) => {
      c.dataset.dk = "1";
      const t = c.textContent.trim();
      if (t.startsWith("★")) c.classList.add("dk-gold");
      else if (/^(19|20)\d\d$/.test(t)) c.classList.add("dk-year");
    });
    decorateSeasons();
    const cards = document.querySelectorAll("#seriesOverview .inline-episode:not([data-dk])");
    if (!cards.length) return;
    const bg = document.getElementById("seriesBackdrop");
    const poster = document.getElementById("seriesPoster");
    const art = (seriesExtra && seriesExtra.backdrop) || (bg && bg.dataset.backdropState === "ready" && bg.src ? bg.src : poster && poster.src);
    cards.forEach((b) => {
      b.dataset.dk = "1";
      if (art) b.style.setProperty("--ep-bg", 'url("' + String(art).replace(/"/g, "%22") + '")');
      const bgLayer = document.createElement("span");
      bgLayer.className = "dk-ep-bg";
      const n = document.createElement("span");
      n.className = "dk-ep-n";
      n.textContent = (b.dataset.ep || "").padStart(2, "0");
      const play = document.createElement("span");
      play.className = "dk-ep-play";
      const sub = document.createElement("span");
      sub.className = "dk-ep-sub";
      const origSmall = b.querySelector("small");
      if (origSmall) sub.appendChild(origSmall);
      b.prepend(bgLayer, n, play);
      b.appendChild(sub);
    });
    episodeStills(cards);
  }

  /* Provider names often use stylised letters (ᵁᴴᴰ ᴿᴬᵂ ⁶⁰ᶠᵖˢ) that render as spaced-out
     glyphs: fold them to plain letters, then turn quality words into small badges. */
  const QUALITY = /^(4K|8K|UHD|FHD|QHD|HD|SD|HDR|HDR10|DV|DOLBY|ATMOS|AUDIO|VISION|\d{3,4}P|H\.?265|HEVC|H\.?264|\d{2,3}FPS|FPS|VIP|RAW|MULTI|SUBS?|DUB|DUBBED|NEW|TOP|BACKUP|LOW|LQ|HQ)$/i;
  function plain(t) {
    return String(t || "").normalize("NFKC").replace(/[\u2000-\u200b\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim();
  }
  function splitName(raw) {
    let text = plain(raw);
    const tags = [];
    // "UK| GENERAL", "8K | SPORT": short codes before a bar are tags.
    const bar = text.match(/^([A-Za-z0-9 ]{1,12})\s*[|│┃]\s*(.+)$/);
    if (bar && bar[1].trim().split(/\s+/).every((w) => w.length <= 4)) {
      bar[1].trim().split(/\s+/).forEach((w) => tags.push(w.toUpperCase()));
      text = bar[2];
    }
    const words = text.split(/\s+/).flatMap((w) => (/^[A-Za-z0-9]+\/[A-Za-z0-9/]+$/.test(w) ? w.split("/") : [w]));
    const keep = [];
    const isTag = (w) => QUALITY.test(w.replace(/[|•·:,]+$/g, ""));
    words.forEach((w, i) => {
      const clean = w.replace(/[|•·:,]+$/g, "");
      if (!/[\p{L}\p{N}]/u.test(clean)) return; // lone symbols ☼ ★ ###
      // quality words count as tags at the start or the end of the name
      const edge = keep.length === 0 || words.slice(i + 1).every((x) => isTag(x) || !/[\p{L}\p{N}]/u.test(x));
      if (isTag(clean) && edge && words.length > 1) {
        const up = clean.toUpperCase();
        if (/^(AUDIO|ATMOS|VISION)$/.test(up) && /^DOLBY$/.test(tags[tags.length - 1] || "")) tags[tags.length - 1] += " " + up;
        else if (!tags.includes(up)) tags.push(up);
      } else keep.push(clean);
    });
    const name = keep.join(" ").replace(/^#+\s*|\s*#+$/g, "").trim();
    return name ? { name, tags } : { name: plain(raw), tags: [] };
  }
  function decorateCategories() {
    document.querySelectorAll("#browseCategories .category:not([data-dk])").forEach((el) => {
      el.dataset.dk = "1";
      const t = el.querySelector(".category-title");
      if (!t) return;
      const { name, tags } = splitName(t.textContent);
      t.textContent = name === "All" && AR ? "الكل" : name;
      t.setAttribute("dir", "auto");
      const mono = document.createElement("span");
      mono.className = "dk-cat-mono";
      const mediaKey = (document.querySelector(".type.active") || {}).dataset?.media || "itv";
      const sp = String(el.dataset.special || "").toLowerCase();
      const rawCatTitle = String(name || el.title || "");
      const isRecentCat =
        sp === "recent" || sp === "history" || sp === "catchup" || sp === "latest" ||
        /\b(recent|recently|history|catch[\s-]?up|last\s*watched|continue\s*watching)\b|المشاهد|الأخير|المضافة\s*حديث|أحدث/i.test(rawCatTitle);
      mono.innerHTML = isRecentCat ? ICON.catchup : (mediaKey === "vod" ? ICON.movies : mediaKey === "series" ? ICON.series : ICON.live);
      el.prepend(mono);
      const row = document.createElement("span");
      row.className = "dk-cat-tags";
      row.innerHTML = tags.map((x) => `<i>${esc(x)}</i>`).join("");
      if (row.innerHTML) t.after(row);
      const chev = document.createElement("span");
      chev.className = "dk-cat-chev";
      chev.textContent = AR ? "‹" : "›";
      el.appendChild(chev);
    });
  }
  /* Programme guide on channel rows: what's on now, with a progress bar. */
  const EPG = new Map(); // id -> { t, now }
  const epgQueue = [];
  let epgBusy = 0;
  const epgSeen = new WeakSet();
  const epgIO = "IntersectionObserver" in window ? new IntersectionObserver((list) => list.forEach((e) => e.isIntersecting && wantEpg(e.target)), { rootMargin: "200px 0px" }) : null;
  function epgLine(card, now) {
    let box = card.querySelector(".dk-live-epg");
    if (!now) {
      if (box) box.remove();
      card.classList.remove("has-epg");
      return;
    }
    if (!box) {
      box = document.createElement("div");
      box.className = "dk-live-epg";
      box.innerHTML = '<span class="dk-le-t"></span><span class="dk-le-tm"></span><i class="dk-le-bar"><b></b></i>';
      const copy = card.querySelector(".live-copy") || card;
      copy.appendChild(box);
    }
    card.classList.add("has-epg");
    const sec = Date.now() / 1000;
    const pct = Math.max(0, Math.min(100, ((sec - now.start) / Math.max(1, now.end - now.start)) * 100));
    box.querySelector(".dk-le-t").textContent = now.title;
    box.querySelector(".dk-le-t").setAttribute("dir", "auto");
    box.querySelector(".dk-le-tm").textContent = fmtTime(now.start) + " – " + fmtTime(now.end);
    box.querySelector(".dk-le-bar b").style.width = pct.toFixed(1) + "%";
  }
  function wantEpg(card) {
    const id = card.dataset.item;
    if (!id) return;
    const hit = EPG.get(id);
    if (hit && Date.now() - hit.t < 5 * 60000 && (!hit.now || hit.now.end * 1000 > Date.now())) return epgLine(card, hit.now);
    if (card.dataset.epgQ) return;
    card.dataset.epgQ = "1";
    epgQueue.push(card);
    pumpEpg();
  }
  function pumpEpg() {
    while (epgBusy < 3 && epgQueue.length) {
      const card = epgQueue.shift();
      if (!card.isConnected) continue;
      epgBusy++;
      const id = card.dataset.item;
      fetch("api/browse/epg?item=" + encodeURIComponent(id), { cache: "no-store" })
        .then((r) => r.json())
        .then((j) => {
          const sec = Date.now() / 1000;
          const now = ((j && j.rows) || []).find((r) => r.start <= sec && r.end > sec) || null;
          EPG.set(id, { t: Date.now(), now });
          if (card.isConnected) epgLine(card, now);
        })
        .catch(() => EPG.set(id, { t: Date.now(), now: null }))
        .finally(() => {
          delete card.dataset.epgQ;
          epgBusy--;
          pumpEpg();
        });
    }
  }
  function watchEpg(cards) {
    if (!epgIO) return;
    cards.filter((card) => card.matches(".live-card[data-item]")).forEach((c) => {
      if (epgSeen.has(c)) return;
      epgSeen.add(c);
      if (document.documentElement.classList.contains("us-app")) {
        const title = c.querySelector(".live-copy .item-title");
        const raw = title?.textContent || "";
        const { name, tags } = splitName(raw);
        const quality = tags.filter((tag) => /^(8K|4K|UHD|FHD|QHD|HD|SD|HDR10?|DV|HEVC|RAW|HQ|LQ|\d{3,4}P|\d{2,3}FPS)$/.test(tag));
        if (title && quality.length) {
          c.dataset.t = raw;
          title.textContent = name;
          title.dir = "auto";
          const row = document.createElement("span");
          row.className = "us-live-tags";
          quality.slice(0, 3).forEach((label) => {
            const tag = document.createElement("span");
            tag.textContent = label;
            row.appendChild(tag);
          });
          title.after(row);
        }
      }
      epgIO.observe(c);
    });
  }
  setInterval(() => {
    if (document.hidden) return;
    document.querySelectorAll("#browseItems .live-card.has-epg").forEach((c) => {
      const hit = EPG.get(c.dataset.item);
      if (hit && hit.now) {
        if (hit.now.end * 1000 <= Date.now()) {
          EPG.delete(c.dataset.item);
          wantEpg(c);
        } else epgLine(c, hit.now);
      }
    });
  }, 30000);

  function cleanItemTitles(cards) {
    cards.forEach((card) => {
      const t = card.querySelector(".item-title:not([data-n])");
      if (!t) return;
      t.dataset.n = "1";
      const v = plain(t.textContent).replace(/^#+\s*|\s*#+$/g, "");
      if (v && v !== t.textContent) t.textContent = v;
      t.setAttribute("dir", "auto");
    });
    const it = $("itemsTitle");
    if (it && /[\u1d00-\u1dbf\u2070-\u209f]/.test(it.textContent)) it.textContent = plain(it.textContent);
  }

  /* Prefer artwork for the numbered season, then fall back to the series cover. */
  function decorateSeasons() {
    const ex = seriesExtra?.item === openItemId('series') ? seriesExtra : null;
    const list = new Map((ex?.seasonsList || []).map((season) => [Number(season.n), season]));
    const fallback = ex?.poster || ($("seriesPoster") || {}).src || "";
    const app = Boolean(window.US_APP);
    document.querySelectorAll("#seriesSeasonStack .series-season-btn").forEach((b) => {
      const n = b.dataset.seasonNumber || "";
      const info = n ? list.get(Number(n)) : null;
      const art = [info?.poster, b.dataset.seasonPoster, fallback];
      if (app) art.push("poster-series.png");
      const posters = [...new Set(art.filter(Boolean))];
      const year = info?.year || b.dataset.seasonYear || "";
      const sig = JSON.stringify([n, year, posters]);
      if (b.dataset.dkSeason === sig) return;
      b.dataset.dkSeason = sig;
      b.classList.add("dk-season");
      let pic = b.querySelector(".dk-season-art");
      if (!pic) {
        pic = document.createElement("span");
        pic.className = "dk-season-art";
        pic.setAttribute("aria-hidden", "true");
        pic.innerHTML = '<i class="dk-season-n"></i>';
        b.prepend(pic);
      }
      if (app) {
        let image = pic.querySelector(".dk-season-image");
        if (!image) {
          image = document.createElement("img");
          image.className = "dk-season-image";
          image.alt = "";
          image.loading = "lazy";
          image.decoding = "async";
          pic.prepend(image);
        }
        let next = 0;
        const showPoster = () => {
          const source = posters[next++];
          if (source) image.src = source;
          else image.removeAttribute("src");
        };
        image.onerror = showPoster;
        showPoster();
      } else {
        pic.style.backgroundImage = posters[0] ? 'url("' + posters[0].replace(/"/g, "%22") + '")' : "";
      }
      pic.querySelector(".dk-season-n").textContent = n ? n.padStart(2, "0") : "";
      let yr = b.querySelector(".dk-season-year");
      if (year) {
        if (!yr) {
          yr = document.createElement("em");
          yr.className = "dk-season-year";
          (app ? b.querySelector("small") : b).appendChild(yr);
        }
        yr.textContent = year;
      } else yr?.remove();
    });
  }

  /* TMDB extras: title logo, cast and episode stills. */
  let seriesExtra = null;
  const SEASONS = new Map();
  function episodeStills(cards) {
    const bySeason = new Map();
    for (const card of cards) {
      const season = card.dataset.season;
      if (!season) continue;
      if (!bySeason.has(season)) bySeason.set(season, []);
      bySeason.get(season).push(card);
    }
    for (const [season, episodes] of bySeason) seasonStills(episodes, season).catch(() => {});
  }
  async function seasonStills(cards, season) {
    const ex = seriesExtra;
    if (ex?.item !== openItemId("series") || !ex.tmdb || !window.USEngine.tmdbGet) return;
    const key = ex.tmdb + ":" + season;
    if (!SEASONS.has(key)) SEASONS.set(key, window.USEngine.tmdbGet("tv/" + ex.tmdb + "/season/" + season, { language: AR ? "ar" : "en-US" }));
    const data = await SEASONS.get(key);
    if (!data || !Array.isArray(data.episodes) || seriesExtra !== ex) return;
    const byNum = new Map(data.episodes.map((e) => [e.episode_number, e]));
    cards.forEach((b) => {
      const e = byNum.get(+b.dataset.ep);
      if (!e) return;
      if (e.still_path) b.style.setProperty("--ep-bg", 'url("https://image.tmdb.org/t/p/w500' + e.still_path + '")');
      const sub = b.querySelector(".dk-ep-sub");
      if (sub && e.runtime && Number(e.runtime) > 0 && !sub.querySelector(".dk-ep-dur")) {
        const dur = document.createElement("span");
        dur.className = "dk-ep-dur";
        dur.textContent = "· " + Number(e.runtime) + "m";
        sub.appendChild(dur);
      }
      if (sub && e.vote_average && Number(e.vote_average) > 0 && !sub.querySelector(".dk-ep-rate")) {
        const rate = document.createElement("span");
        rate.className = "dk-ep-rate";
        rate.textContent = "★ " + Number(e.vote_average).toFixed(1);
        sub.appendChild(rate);
      }
      const name = String(e.name || "").replace(/[\u064B-\u065F\u0670]/g, "").trim();
      if (name && !/^(الحلقة|episode)\s*\d+$/i.test(name) && !b.querySelector(".dk-ep-name")) {
        const t = document.createElement("span");
        t.className = "dk-ep-name";
        t.textContent = name;
        const st = b.querySelector("strong");
        if (st) st.after(t);
      }
    });
  }
  function esc(t) {
    return String(t || "").replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]);
  }
  function showExtras(ex) {
    const stage = $(ex.media === "series" ? "seasonsStage" : "movieStage");
    if (!stage || stage.classList.contains("hidden")) return;
    if (ex.media === "series") {
      seriesExtra = ex;
      decorateSeasons();
      const cards = [...stage.querySelectorAll(".inline-episode[data-ep]")];
      if (cards.length) episodeStills(cards);
    }
    const info = stage.querySelector(".series-info");
    const content = stage.querySelector(".series-cinematic-content");
    stage.querySelectorAll(".dk-logo,.dk-cast").forEach((n) => n.remove());
    info.classList.remove("dk-has-logo");
    const poster = stage.querySelector(".series-detail-poster");
    if (ex.poster && poster) {
      const curSrc = poster.getAttribute("src") || "";
      const isPlaceholder = !curSrc || /poster-(movie|series)\.png/i.test(curSrc);
      const isBroken = poster.complete && poster.naturalWidth === 0;
      if (isPlaceholder || isBroken) {
        const fallback = curSrc;
        poster.onerror = () => {
          poster.onerror = null;
          if (fallback) poster.src = fallback;
        };
        poster.src = ex.poster;
      } else {
        const prevErr = poster.onerror;
        poster.onerror = () => {
          poster.onerror = prevErr || null;
          if (poster.getAttribute("src") !== ex.poster) poster.src = ex.poster;
        };
      }
    }
    if (ex.logo) {
      const img = new Image();
      img.className = "dk-logo";
      img.alt = info.querySelector("h3")?.textContent || "";
      img.onload = () => info.classList.add("dk-has-logo");
      img.onerror = () => img.remove();
      img.src = ex.logo;
      info.querySelector("h3").before(img);
    }
    const cast = (ex.cast || []).filter((c) => c.name).slice(0, 12);
    if (cast.length) {
      const box = document.createElement("div");
      box.className = "dk-cast";
      box.innerHTML =
        '<div class="dk-cast-h">' + T("Cast", "الأبطال") + '</div><div class="dk-cast-row"></div>';
      const row = box.querySelector(".dk-cast-row");
      for (const person of cast) {
        const clickable = /^[1-9]\d{0,8}$/.test(String(person.id)) && window.USPerson;
        const card = document.createElement(clickable ? "button" : "div");
        card.className = "dk-person";
        card.innerHTML = `<span class="dk-face">${person.photo ? `<img loading="lazy" src="${esc(person.photo)}" alt="">` : `<i>${esc(person.name.trim()[0] || "")}</i>`}</span><b>${esc(person.name)}</b><small>${esc(person.role)}</small>`;
        const photo = card.querySelector(".dk-face img");
        if (photo) photo.onerror = () => {
          const initial = document.createElement("i");
          initial.textContent = person.name.trim()[0] || "";
          photo.replaceWith(initial);
        };
        if (clickable) {
          card.type = "button";
          card.setAttribute("aria-label", T("Open profile for ", "افتح صفحة ") + person.name);
          card.addEventListener("click", () => window.USPerson.open(person));
        }
        row.appendChild(card);
      }
      content.appendChild(box);
    }
  }
  function openItemId(media) {
    try {
      // The receiver page keeps the open movie / series in these globals.
      // eslint-disable-next-line no-undef
      if (media === "series") return typeof activeSeries !== "undefined" && activeSeries ? String(activeSeries.id) : "";
      // eslint-disable-next-line no-undef
      return typeof activeMovie !== "undefined" && activeMovie ? String(activeMovie.id) : "";
    } catch (_) {
      return "";
    }
  }
  document.addEventListener("us-details", (e) => {
    const ex = e.detail || {};
    if (ex.item && ex.item !== openItemId(ex.media)) return; // details fetched for the featured banner
    showExtras(ex);
  });

  /* ------------------------------------------------ featured banner over poster walls */
  const FEATURE_OFF = true;
  const feat = { key: "", ids: [], i: 0, timer: 0, data: new Map(), hold: false };
  function featBuild() {
    if ($("dkFeature")) return $("dkFeature");
    const el = document.createElement("section");
    el.id = "dkFeature";
    el.className = "dk-feature";
    el.innerHTML =
      '<div class="dk-f-bg"><img alt=""><img alt=""></div><div class="dk-f-shade"></div>' +
      '<div class="dk-f-copy"><small class="dk-f-k">' + T("FEATURED", "مختارات") + '</small><img class="dk-f-logo" alt=""><h2 class="dk-f-title"></h2>' +
      '<div class="dk-f-meta"></div><p class="dk-f-plot"></p><div class="dk-f-acts"><button type="button" class="dk-f-go"><i></i><span>' + T("View details", "شاهد التفاصيل") + '</span></button></div></div>' +
      '<div class="dk-f-dots"></div>';
    const head = $("itemsStage").querySelector(".items-head");
    head.after(el);
    feat.home = head;
    el.addEventListener("mouseenter", () => (feat.hold = true));
    el.addEventListener("mouseleave", () => (feat.hold = false));
    el.querySelector(".dk-f-go").onclick = () => {
      const sel = CSS.escape(feat.ids[feat.i] || "");
      const card = document.querySelector(`#dkRails .dk-rc[data-item="${sel}"]`) || document.querySelector(`#browseItems .poster-card[data-item="${sel}"]`);
      if (card) (card.querySelector(".item-title") || card).click();
    };
    el.querySelector(".dk-f-dots").onclick = (e) => {
      const d = e.target.closest("i[data-i]");
      if (d) featShow(+d.dataset.i);
    };
    return el;
  }
  async function featData(id) {
    if (feat.data.has(id)) return feat.data.get(id);
    const job = fetch("api/browse/details?item=" + encodeURIComponent(id), { cache: "no-store" })
      .then((r) => r.json())
      .catch(() => null);
    feat.data.set(id, job);
    return job;
  }
  async function featShow(i) {
    const el = $("dkFeature");
    if (!el || !feat.ids.length) return;
    feat.i = (i + feat.ids.length) % feat.ids.length;
    const id = feat.ids[feat.i];
    const key = feat.key;
    const d = await featData(id);
    if (key !== feat.key || feat.ids[feat.i] !== id) return;
    const ex = (window.USEngine.extras && window.USEngine.extras(id)) || {};
    const back = window.USEngine.backdrop(id);
    const art = back || window.USEngine.art(id, document.body.dataset.media) || "";
    const imgs = el.querySelectorAll(".dk-f-bg img");
    const front = imgs[0].classList.contains("on") ? imgs[1] : imgs[0];
    const other = front === imgs[0] ? imgs[1] : imgs[0];
    front.classList.toggle("soft", !back);
    front.onload = () => {
      front.classList.add("on");
      other.classList.remove("on");
    };
    if (art) front.src = art;
    const copy = el.querySelector(".dk-f-copy");
    copy.classList.remove("in");
    void copy.offsetWidth;
    copy.classList.add("in");
    const logo = el.querySelector(".dk-f-logo");
    const title = el.querySelector(".dk-f-title");
    title.textContent = (d && d.title) || (document.querySelector(`#browseItems [data-item="${CSS.escape(id)}"] .item-title, #dkRails .dk-rc[data-item="${CSS.escape(id)}"] .dk-rc-t`) || {}).textContent || "";
    logo.classList.remove("on");
    if (ex.logo) {
      logo.onload = () => logo.classList.add("on");
      logo.src = ex.logo;
    } else logo.removeAttribute("src");
    el.classList.toggle("has-logo", !!ex.logo);
    const chips = [];
    if (d) {
      if (d.year) chips.push(`<span class="y">${d.year}</span>`);
      if (d.rating) chips.push(`<span class="r">★ ${Number(d.rating).toFixed(1)}</span>`);
      (d.genres || []).slice(0, 3).forEach((g) => chips.push(`<span>${esc(g)}</span>`));
      if (d.runtime) chips.push(`<span>${d.runtime} ${T("min", "دقيقة")}</span>`);
    }
    el.querySelector(".dk-f-meta").innerHTML = chips.join("");
    el.querySelector(".dk-f-plot").textContent = (d && d.overview) || "";
    el.querySelector(".dk-f-dots").innerHTML = feat.ids.map((_, k) => `<i data-i="${k}" class="${k === feat.i ? "on" : ""}"></i>`).join("");
    // Warm the next one so the change is instant.
    if (feat.ids.length > 1) featData(feat.ids[(feat.i + 1) % feat.ids.length]);
  }
  function featSync() {
    // The featured banner is switched off: the poster walls start right away.
    const off = $("dkFeature");
    if (off) off.classList.add("hidden");
    clearInterval(feat.timer);
    if (FEATURE_OFF) return;
    const media = document.body.dataset.media;
    const active = !!$("browseAccount").value && (media === "vod" || media === "series");
    let cards = [];
    let where = null;
    if (active && visible("itemsStage")) {
      cards = [...document.querySelectorAll("#browseItems .poster-card[data-item]")];
      where = "items";
    } else if (active && DESK && visible("categoryStage") && $("dkRails")) {
      cards = [...document.querySelectorAll("#dkRails .dk-rail:not(.empty) .dk-rc[data-item]")];
      where = "rails";
    }
    const el = $("dkFeature");
    if (!cards.length) {
      if (el) el.classList.add("hidden");
      feat.key = "";
      clearInterval(feat.timer);
      return;
    }
    const ids = cards.slice(0, 5).map((c) => c.dataset.item);
    const key = where + "|" + media + "|" + ids.join(",");
    if (key === feat.key) return;
    feat.key = key;
    feat.ids = ids;
    const box = featBuild();
    if (where === "rails") $("dkRails").prepend(box);
    else if (feat.home && box.previousElementSibling !== feat.home) feat.home.after(box);
    box.classList.remove("hidden");
    featShow(0);
    clearInterval(feat.timer);
    feat.timer = setInterval(() => {
      if (!feat.hold && !document.hidden && feat.ids.length > 1 && (visible("itemsStage") || visible("categoryStage"))) featShow(feat.i + 1);
    }, 9000);
  }

  /* ------------------------------------------------ computer: poster rails for Movies / Series */
  const rails = { key: "", io: null };
  function railRow(el) {
    return { id: el.dataset.categoryId || "*", title: el.title || (el.querySelector(".category-title") || {}).textContent || "" };
  }
  function openRow(row, media) {
    // Make "back" return to this page, then open the details like the page does.
    try {
      if (!(history.state && history.state.usBrowse)) {
        // eslint-disable-next-line no-undef
        history.replaceState(Object.assign({ usBrowse: 1, view: "categories", depth: 0, scrollY: window.scrollY }, typeof baseHistory === "function" ? baseHistory() : {}), document.title);
      }
      // eslint-disable-next-line no-undef
      if (media === "series") openSeries(row, "items", true);
      // eslint-disable-next-line no-undef
      else openMovie(row, "items", true);
    } catch (e) {
      console.error(e);
    }
  }
  const railQ = [];
  let railBusy = 0;
  function queueRail(rail) {
    if (rail.dataset.state) return;
    rail.dataset.state = "queued";
    railQ.push(rail);
    pumpRails();
  }
  function pumpRails() {
    while (railBusy < 2 && railQ.length) {
      const r = railQ.shift();
      if (!r.isConnected) continue;
      railBusy++;
      fillRail(r).finally(() => {
        railBusy--;
        pumpRails();
      });
    }
  }
  async function fillRail(rail) {
    if (rail.dataset.state && rail.dataset.state !== "queued") return;
    rail.dataset.state = "loading";
    const media = rails.media;
    const account = $("browseAccount").value;
    const track = rail.querySelector(".dk-rail-track");
    const url = "api/browse/items?account=" + encodeURIComponent(account) + "&type=" + encodeURIComponent(media) + "&category=" + encodeURIComponent(rail.dataset.cat) + "&title=" + encodeURIComponent(rail.dataset.title) + "&page=1";
    // Portals often answer a burst of requests slowly or with an empty reply:
    // try again (with a pause) before deciding a category is really empty.
    let items = null, failed = false;
    for (let attempt = 0; attempt < 3 && rail.isConnected; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 900 * attempt));
      try {
        const res = await fetch(url, { cache: "no-store" });
        const j = await res.json();
        if (!res.ok) throw new Error((j && j.error) || "HTTP " + res.status);
        items = ((j && j.items) || []).slice(0, 24);
        failed = false;
        if (items.length || (j && j.total === 0 && attempt)) break;
      } catch (_) {
        failed = true;
      }
    }
    if (!rail.isConnected || media !== rails.media) return;
    if (!items || !items.length) {
      if (failed) {
        rail.dataset.state = "";
        track.innerHTML = `<button type="button" class="dk-rail-retry">${T("Couldn't load this category · Try again", "القسم ماتحملش · حاول تاني")}</button>`;
        track.querySelector("button").onclick = () => {
          track.innerHTML = '<span class="dk-rc sk"></span>'.repeat(8);
          queueRail(rail);
        };
      } else {
        rail.dataset.state = "done";
        rail.classList.add("empty");
      }
      return;
    }
    const fb = media === "series" ? "poster-series.png" : "poster-movie.png";
    track.innerHTML = items
      .map((row, i) => {
        const art = window.USEngine.art(row.id, media) || fb;
        const facts = [row.year, row.rating ? "★ " + Number(row.rating).toFixed(1) : ""].filter(Boolean).join(" · ");
        return `<button type="button" class="dk-rc" data-item="${esc(row.id)}" data-i="${i}"><span class="dk-rc-art"><img loading="lazy" decoding="async" src="${esc(art)}" alt="" onerror="this.onerror=null;this.src='${fb}'"></span><span class="dk-rc-t" dir="auto">${esc(plain(row.title || ""))}</span>${facts ? `<span class="dk-rc-m">${esc(facts)}</span>` : ""}</button>`;
      })
      .join("");
    track.onclick = (e) => {
      const b = e.target.closest(".dk-rc");
      if (b) openRow(items[+b.dataset.i], media);
    };
    rail.dataset.state = "done";
    featSync();
  }
  function railsSync() {
    const media = (document.querySelector(".type.active") || {}).dataset?.media || "itv";
    // Movies / Series on the computer now open as a category column + poster wall (see liveSync).
    const on = false && DESK && !!$("browseAccount").value && (media === "vod" || media === "series") && visible("categoryStage");
    document.body.classList.toggle("dk-rails-on", on);
    if (!on) return;
    const label = media === "vod" ? "Movies" : "Series";
    const ready = catsShown(label);
    const box0 = $("dkRails");
    if (!ready) {
      // The other section's categories are still on screen: hide the old rails until ours arrive.
      if (box0 && rails.media !== media) box0.classList.add("dk-rails-wait");
      return;
    }
    const cats = [...document.querySelectorAll("#browseCategories .category")];
    if (!cats.length) return;
    const key = $("browseAccount").value + "|" + media + "|" + cats.map((c) => c.dataset.categoryId || "*").join(",");
    if (box0) box0.classList.remove("dk-rails-wait");
    let box = $("dkRails");
    if (key === rails.key && box) return;
    rails.key = key;
    rails.media = media;
    if (!box) {
      box = document.createElement("section");
      box.id = "dkRails";
      box.className = "dk-rails";
      $("categoryStage").prepend(box);
    }
    if (rails.io) rails.io.disconnect();
    let pick = cats.map(railRow);
    if (pick.length > 3) pick = pick.filter((r) => r.id !== "*");
    const feature = $("dkFeature");
    box.innerHTML = pick
      .map(
        (r) =>
          `<div class="dk-rail" data-cat="${esc(r.id)}" data-title="${esc(r.title)}"><div class="dk-rail-h"><h3 dir="auto">${esc(splitName(r.title).name)}</h3><button type="button" class="dk-rail-all">${T("See all", "عرض الكل")} <i>${AR ? "‹" : "›"}</i></button></div>` +
          `<div class="dk-rail-wrap"><button type="button" class="dk-rail-nav prev" aria-label="Previous">‹</button><div class="dk-rail-track">${'<span class="dk-rc sk"></span>'.repeat(8)}</div><button type="button" class="dk-rail-nav next" aria-label="Next">›</button></div></div>`
      )
      .join("");
    const browse = document.createElement("div");
    browse.className = "dk-rails-top";
    browse.innerHTML = `<button type="button" class="dk-cats-open"><svg viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/></svg><span>${T("All categories", "كل الأقسام")}</span><i>${pick.length}</i></button>`;
    box.prepend(browse);
    if (feature && feature.parentNode === box) box.prepend(feature);
    box.onclick = (e) => {
      if (e.target.closest(".dk-cats-open")) return catsModal(cats);
      const all = e.target.closest(".dk-rail-all");
      if (all) {
        const rail = all.closest(".dk-rail");
        const el = cats.find((c) => (c.dataset.categoryId || "*") === rail.dataset.cat);
        if (el) el.click();
        return;
      }
      const nav = e.target.closest(".dk-rail-nav");
      if (nav) {
        const track = nav.parentNode.querySelector(".dk-rail-track");
        const dir = nav.classList.contains("next") ? 1 : -1;
        track.scrollBy({ left: dir * track.clientWidth * 0.85 * (getComputedStyle(track).direction === "rtl" ? -1 : 1), behavior: "smooth" });
      }
    };
    rails.io = new IntersectionObserver((list) => list.forEach((en) => en.isIntersecting && queueRail(en.target)), { rootMargin: "500px 0px" });
    box.querySelectorAll(".dk-rail").forEach((r) => rails.io.observe(r));
  }

  /* All categories in a searchable sheet (instead of a wall of chips). */
  function catsModal(cats) {
    let m = $("dkCats");
    if (!m) {
      m = document.createElement("div");
      m.id = "dkCats";
      m.className = "dk-cats";
      m.innerHTML =
        `<div class="dk-cats-card"><div class="dk-cats-head"><h3>${T("All categories", "كل الأقسام")}</h3><input type="search" placeholder="${T("Find a category…", "دوّر على قسم…")}" autocomplete="off"><button type="button" class="dk-bar-icon" aria-label="Close">${SVG.close}</button></div><div class="dk-cats-grid"></div></div>`;
      document.body.appendChild(m);
      m.addEventListener("click", (e) => {
        if (e.target === m || e.target.closest(".dk-cats-head .dk-bar-icon")) m.classList.remove("on");
      });
      m.querySelector("input").addEventListener("input", (e) => {
        const q = plain(e.target.value).toLowerCase();
        m.querySelectorAll(".dk-cats-grid button").forEach((b) => (b.hidden = !!q && !b.dataset.q.includes(q)));
      });
      document.addEventListener("keydown", (e) => e.key === "Escape" && m.classList.remove("on"));
    }
    const grid = m.querySelector(".dk-cats-grid");
    grid.innerHTML = cats
      .map((c, i) => {
        const r = railRow(c);
        const n = splitName(r.title);
        const name = r.id === "*" && AR ? "الكل" : n.name;
        return `<button type="button" data-i="${i}" data-q="${esc((name + " " + n.tags.join(" ")).toLowerCase())}"><b dir="auto">${esc(name)}</b>${n.tags.length ? `<span>${n.tags.map((t) => `<i>${esc(t)}</i>`).join("")}</span>` : ""}</button>`;
      })
      .join("");
    grid.onclick = (e) => {
      const b = e.target.closest("button[data-i]");
      if (!b) return;
      m.classList.remove("on");
      cats[+b.dataset.i].click();
    };
    m.querySelector("input").value = "";
    m.classList.add("on");
    setTimeout(() => m.querySelector("input").focus(), 50);
  }

  /* ------------------------------------------------ computer: Live opens straight into the TV screen */
  const live = { auto: "" };
  /* "12 categories • Movies" is on the status line (also when it was put into Arabic). */
  function catsShown(section) {
    const t = ($("browseStatus").textContent || "").trim();
    if (new RegExp("^\\d+ categories • " + section + "(?: TV)?$").test(t)) return true;
    const L = window.USLang;
    if (!L || !L.ar || !L.tr) return false;
    const want = String(L.tr("1 categories • " + section) || "").replace(/^1/, "");
    return !!want && /^\d+/.test(t) && t.endsWith(want);
  }
  const SECTION = { itv: "Live", vod: "Movies", series: "Series" };
  const catKey = (media, account) => (media === "itv" ? "us-web-livecat:" : "us-web-cat:" + media + ":") + account;
  function liveSync() {
    if (!DESK) return;
    const media = (document.querySelector(".type.active") || {}).dataset?.media || "itv";
    const account = $("browseAccount").value;
    if (!account || !SECTION[media]) return;
    // Wait until this section's categories themselves are on screen (not the previous section's).
    if (!catsShown(SECTION[media])) return;
    const cats = [...document.querySelectorAll("#browseCategories .category")];
    // On the computer Live never shows the bare category grid: open a category straight away
    // (the remembered one). Debounced, and re-checked, because the page may reload its
    // categories right after (history restore) which would cancel an earlier open.
    if (visible("categoryStage") && cats.length) {
      clearTimeout(live.autoT);
      live.autoT = setTimeout(() => {
        const media2 = (document.querySelector(".type.active") || {}).dataset?.media || "itv";
        if (media2 !== media || !visible("categoryStage") || $("browseAccount").value !== account) return;
        const now = [...document.querySelectorAll("#browseCategories .category")];
        if (!now.length) return;
        let want = "";
        try {
          want = localStorage.getItem(catKey(media, account)) || "";
        } catch (_) {}
        // the remembered folder, else the first real one (not Recently Added / Watched)
        const el = now.find((c) => (c.dataset.categoryId || "*") === want) || now.find((c) => !c.dataset.special) || now[0];
        // eslint-disable-next-line no-undef
        if (el && typeof openCategory === "function") openCategory(railRow(el), false);
      }, 40);
    }
    tvCats(cats, media);
  }
  function tvCats(cats, media) {
    const col = $("dkTvCats") && $("dkTvCats").querySelector(".dk-tvc-body");
    if (!col) return;
    media = media || "itv";
    const account = $("browseAccount").value;
    // eslint-disable-next-line no-undef
    const cur = typeof activeCategory !== "undefined" && activeCategory ? String(activeCategory.id) : "";
    const sig = cats && (media + "|" + account + "|" + cats.map((c) => c.dataset.categoryId || "*").join(","));
    if (cats && col.dataset.sig !== sig) {
      col.dataset.sig = sig;
      col.innerHTML =
        `<div class="dk-tvc-h">${T("Categories", "الأقسام")} <i>${cats.length}</i></div><label class="dk-find">${SVG.search}<input type="search" aria-label="${T("Search categories", "ابحث في الأقسام")}" placeholder="${T("Search categories", "ابحث في الأقسام")}" autocomplete="off"></label><div class="dk-tvc-list">` +
        cats
          .map((c) => {
            const r = railRow(c);
            if (c.dataset.special) {
              const icon = c.dataset.special === "history" ? "history" : "added";
              const title = c.querySelector(".category-title")?.textContent || r.title;
              const label = `<span dir="auto">${esc(title)}</span>`;
              const image = `<img alt="" src="ui/gold/${icon}.svg">`;
              return window.US_APP
                ? `<button type="button" data-shortcut data-cat="${esc(r.id)}">${label}${image}</button>`
                : `<button type="button" class="sp" data-cat="${esc(r.id)}">${image}${label}</button>`;
            }
            // Movies / Series: the category's whole name as the server has it ("4K Movies")
            if (media !== "itv") return `<button type="button" data-cat="${esc(r.id)}"><span dir="auto">${esc(r.id === "*" && AR ? "الكل" : plain(r.title) || r.title)}</span></button>`;
            const n = splitName(r.title);
            return `<button type="button" data-cat="${esc(r.id)}"><span dir="auto">${esc(r.id === "*" && AR ? "الكل" : n.name)}</span>${n.tags.length ? `<i>${esc(n.tags.slice(0, 2).join(" · "))}</i>` : ""}</button>`;
          })
          .join("") +
        "</div>";
      col.querySelector("input").oninput = (e) => {
        const q = plain(e.target.value).toLowerCase();
        col.querySelectorAll(".dk-tvc-list button").forEach((b) => (b.hidden = !!q && !b.textContent.toLowerCase().includes(q)));
      };
      col.onclick = (e) => {
        const b = e.target.closest("button[data-cat]");
        if (!b) return;
        const el = cats.find((c) => (c.dataset.categoryId || "*") === b.dataset.cat);
        try {
          localStorage.setItem(catKey(media, account), b.dataset.cat);
        } catch (_) {}
        // eslint-disable-next-line no-undef
        if (el) openCategory(railRow(el), false);
        if (media !== "itv") window.scrollTo(0, 0);
        const find = $("dkTvFind");
        if (find && find.value) {
          find.value = "";
          find.dispatchEvent(new Event("input"));
        }
        tvCats(cats, media);
      };
    }
    if (cats) col.querySelectorAll("button[data-cat]").forEach((b) => {
      const selected = b.dataset.cat === cur;
      b.classList.toggle("on", selected);
      if (!b.hasAttribute("data-shortcut") && b.dataset.cat !== "*") return;
      if (selected) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    });
    // eslint-disable-next-line no-undef
    const curTitle = typeof activeCategory !== "undefined" && activeCategory ? activeCategory.title : "";
    const ALL = { itv: T("All channels", "كل القنوات"), vod: T("All movies", "كل الأفلام"), series: T("All series", "كل المسلسلات") };
    if ($("dkTvCat")) $("dkTvCat").textContent = cur === "*" ? ALL[media] : (media === "itv" ? splitName(curTitle).name : plain(curTitle) || curTitle) || "—";
    if ($("dkTvCount")) {
      const raw = ($("itemsSummary") || {}).textContent || "";
      const m = raw.match(/of\s+([\d,]+)/i);
      const word = media === "itv" ? "" : media === "series" ? T("series", "مسلسل") : T("titles", "فيلم");
      const label = media !== "itv" && m ? m[1] + " " + word : raw;
      if ($("dkTvCount").textContent !== label) $("dkTvCount").textContent = label;
    }
    const find = $("dkTvFind");
    if (find) {
      const prompt = media === "itv" ? T("Search channels", "ابحث في القنوات") : media === "series" ? T("Search series in this category", "ابحث عن مسلسل في القسم ده") : T("Search movies in this category", "ابحث عن فيلم في القسم ده");
      find.placeholder = prompt;
      find.setAttribute("aria-label", prompt);
    }
  }

  function langSwitch() {
    // English first; Arabic is the second language.
    const el = document.createElement("div");
    el.className = "dk-lang";
    el.setAttribute("data-no-tr", "");
    el.setAttribute("role", "group");
    el.setAttribute("aria-label", "Language");
    el.innerHTML = `<span class="dk-lang-t">${T("Language", "اللغة")}</span><button type="button" data-l="en" class="${AR ? "" : "on"}" title="English">English</button><button type="button" data-l="ar" class="${AR ? "on" : ""}" title="العربية" lang="ar">العربية</button>`;
    el.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-l]");
      if (b && window.USLang && b.dataset.l !== window.USLang.lang) window.USLang.set(b.dataset.l);
    });
    return el;
  }

  /* Computer: a top bar (logo, sections, search, source) and the old side menu
     becomes a drawer that slides in from the menu button. */
  const SVG = {
    menu: '<svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h10"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>',
    close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  };
  function deskBar(side) {
    const bar = document.createElement("header");
    bar.className = "dk-bar";
    bar.id = "dkBar";
    bar.innerHTML =
      `<button type="button" class="dk-bar-icon" id="dkMenuBtn" aria-label="Menu">${SVG.menu}</button>` +
      '<a class="dk-bar-brand" href="index.html" aria-label="Ultra Stalker"><img src="brand-logo-gold.webp" alt="Ultra Stalker"></a>' +
      '<nav class="dk-bar-nav" id="dkBarNav"></nav>' +
      `<div class="dk-bar-right"><div class="dk-bar-search" id="dkBarSearch"><button type="button" class="dk-bar-icon" id="dkSearchBtn" aria-label="Search">${SVG.search}</button></div><div class="dk-bar-src" id="dkBarSrc"></div></div>`;
    document.body.prepend(bar);
    $("dkBarNav").appendChild($("dkNav"));
    // Portals and Favorites sit on the right, next to search
    const quick = document.createElement("div");
    quick.className = "dk-bar-quick";
    quick.innerHTML = [["portals", T("Portals", "البورتلات"), NAV[0][3]], ["fav", T("Favorites", "المفضلة"), ICON.star]].map(([k, l, ic]) => `<button type="button" class="dk-qb" data-go="${k}"><span class="dk-ic">${ic}</span><span>${l}</span></button>`).join("");
    bar.querySelector(".dk-bar-right").prepend(quick);
    quick.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-go]");
      const nav = b && $("dkNav").querySelector(`button[data-go="${b.dataset.go}"]`);
      if (nav) nav.click();
    });
    if ($("dkSource")) $("dkBarSrc").appendChild($("dkSource"));
    side.classList.add("dk-drawer");
    const close = document.createElement("button");
    close.type = "button";
    close.className = "dk-bar-icon dk-drawer-x";
    close.setAttribute("aria-label", "Close");
    close.innerHTML = SVG.close;
    side.prepend(close);
    const shade = document.createElement("div");
    shade.className = "dk-drawer-shade";
    document.body.appendChild(shade);
    const toggle = (on) => document.body.classList.toggle("dk-drawer-open", on);
    $("dkMenuBtn").onclick = () => toggle(!document.body.classList.contains("dk-drawer-open"));
    close.onclick = shade.onclick = () => toggle(false);
    side.addEventListener("click", (e) => e.target.closest("a[href]") && toggle(false));
    $("dkSearchBtn").onclick = (e) => {
      if (BROWSE && !requireSource(e)) return;
      const on = !bar.classList.contains("searching");
      bar.classList.toggle("searching", on);
      const i = $("browseSearch");
      if (on && i) setTimeout(() => i.focus(), 60);
      if (!on && !BROWSE) location.href = "index.html";
    };
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      toggle(false);
      bar.classList.remove("searching");
    });
    const solid = () => bar.classList.toggle("solid", window.scrollY > 40 || !document.body.classList.contains("dk-hero-top"));
    window.addEventListener("scroll", solid, { passive: true });
    new MutationObserver(solid).observe(document.body, { attributes: true, attributeFilter: ["class"] });
    solid();
  }

  function build() {
    BROWSE = !!document.getElementById("browseAccount");
    document.body.classList.add("app", DESK ? "desk" : "ph", BROWSE ? "desk-browse" : "desk-sources");
    if (!document.getElementById("usAura")) {
      const aura = document.createElement("div");
      aura.id = "usAura";
      aura.setAttribute("aria-hidden", "true");
      aura.innerHTML = '<i class="a1"></i><i class="a2"></i><i class="a3"></i><i class="a4"></i><b class="rays"></b><span class="dust d1"></span><span class="dust d2"></span>';
      document.body.prepend(aura);
    }
    const side = document.createElement("aside");
    side.className = "dk-side";
    side.innerHTML =
      '<a class="dk-brand" href="index.html" title="Ultra Stalker"><img src="brand-logo-gold.webp" alt="Ultra Stalker"><span>' + T("From anywhere", "من أي مكان") + '</span></a>' +
      (BROWSE ? '<div class="dk-source" id="dkSource"><div class="dk-label">' + T("Source <span>المصدر</span>", "المصدر <span>Source</span>") + '</div></div>' : "") +
      '<nav class="dk-nav" id="dkNav">' +
      NAV.map(([k, en, ar, ic]) => `<button type="button" data-go="${k}"><span class="dk-ic">${ic}</span><span class="dk-tx"><b>${T(en, ar)}</b></span></button>`).join("") +
      "</nav>" +
      '<div class="dk-sep"><i></i></div>' +
      '<nav class="dk-nav dk-tools">' +
      `<a href="sources.html#connectionPanel" data-sec="connectionPanel"><span class="dk-ic">${ICON.plus}</span><span class="dk-tx"><b>${T("Add Connection", "إضافة مصدر")}</b></span></a>` +
      `<a href="sources.html#managerPanel" data-sec="managerPanel"><span class="dk-ic">${ICON.servers}</span><span class="dk-tx"><b>${T("Manage Servers", "إدارة السيرفرات")}</b></span></a>` +
      `<a href="sources.html#importPanel" data-sec="importPanel"><span class="dk-ic">${ICON.importFile}</span><span class="dk-tx"><b>${T("Import Servers", "استيراد السيرفرات")}</b></span></a>` +
      `<a href="sources.html#backupPanel" data-sec="backupPanel"><span class="dk-ic">${ICON.backup}</span><span class="dk-tx"><b>${T("Backup &amp; Restore", "باك اب الرسيفر")}</b></span></a>` +
      "</nav>" +
      '<div class="dk-credit"><small>' + T("Design &amp; development", "تصميم وتطوير") + "</small>" + '<b>Ahmed L-HadarY</b><span id="dkVer"></span></div>';
    document.body.appendChild(side);
    if (DESK) deskBar(side);
    // The language switch lives in the side menu, under the logo, on every page.
    if (DESK || BROWSE) side.querySelector(".dk-brand").after(langSwitch());
    if (!BROWSE) {
      if (DESK) {
        // already in the side menu
      } else {
        const hero = document.querySelector(".hero");
        if (hero) hero.prepend(langSwitch());
      }
    }

    if (!BROWSE) {
      // Sources & Backup page: the menu goes back to Browse, tools scroll to their panel.
      $("dkNav").addEventListener("click", (e) => {
        const b = e.target.closest("button[data-go]");
        if (b) location.href = "index.html" + (b.dataset.go === "search" ? "" : "");
      });
      document.querySelectorAll(".dk-tools a[data-sec]").forEach((a) =>
        a.addEventListener("click", (e) => {
          const el = document.getElementById(a.dataset.sec);
          if (!el) return;
          e.preventDefault();
          history.replaceState(null, "", "#" + a.dataset.sec);
          el.scrollIntoView({ behavior: "smooth", block: "start" });
          markTool();
        }),
      );
      const markTool = () => document.querySelectorAll(".dk-tools a").forEach((a) => a.classList.toggle("on", "#" + a.dataset.sec === (location.hash || "#connectionPanel")));
      markTool();
      return;
    }
    // The source picker moves into the menu (computer) or the top bar (phone).
    const field = document.querySelector(".source-field");
    if (field) $("dkSource").appendChild(field);
    const brandMini = '<a class="ph-brand" href="index.html"><img src="ui/gold/emblem.png" alt="Ultra Stalker"></a>';
    const ver = document.querySelector(".footer");
    if (ver) $("dkVer").textContent = ver.textContent.replace(/^Ultra Stalker\s*·\s*/, "");

    // A top bar over the content: where you are, and a wide search.
    const top = document.createElement("header");
    top.className = "dk-top";
    top.innerHTML = (DESK ? "" : brandMini) + '<div class="dk-where"><small id="dkKicker">Ultra Stalker</small><h1 id="dkTitle">Browse</h1><span id="dkSub"></span></div><div class="dk-search" id="dkSearch"></div>';
    const shell = document.querySelector("main.shell");
    shell.parentNode.insertBefore(top, shell);
    top.insertBefore(langSwitch(), $("dkSearch"));
    if (!DESK) top.appendChild($("dkSource"));
    const sb = document.querySelector(".search-box");
    if (sb) {
      (DESK ? $("dkBarSearch") : $("dkSearch")).appendChild(sb);
      const input = $("browseSearch");
      input.placeholder = T("Search movies and series…", "ابحث عن فيلم أو مسلسل…");
      const sbtn = $("searchBtn");
      if (sbtn) sbtn.textContent = T("Search", "بحث");
    }

    // Welcome wall when no source is chosen: every saved source as a big card.
    const welcome = document.createElement("section");
    welcome.className = "dk-welcome";
    welcome.id = "dkWelcome";
    shell.parentNode.insertBefore(welcome, shell);

    $("dkNav").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-go]");
      if (!b) return;
      const go = b.dataset.go;
      if (go === "portals") {
        document.body.classList.add("dk-home");
        $("sourceHomeBtn").click();
        try { sync(); } catch (_) {}
        return;
      }
      if (!requireSource(e)) return;
      document.body.classList.toggle("ph-search", go === "search");
      if (go === "search") {
        const i = $("browseSearch");
        i.focus();
        i.select();
        return;
      }
      if (go === "fav") $("favoritesBtn").click();
      else {
        const t = document.querySelector(`.type[data-media="${go}"]`);
        if (t) t.click();
      }
    });
  }

  /* ------------------------------------------------ computer: premium source picker
     The page's own <select> stays the source of truth (hidden); this panel replaces
     the operating system's plain drop-down list. */
  function srcMeta(o) {
    const k = String(o.dataset.kind || "portal");
    let host = "", id = "";
    try {
      const p = window.USEngine.findProfile(o.value);
      const kind = window.USEngine.profileKind(p);
      const u = new URL(p.portal);
      host = u.host;
      id = kind === "portal" ? p.mac || "" : kind === "xtream" ? u.searchParams.get("username") || "" : "";
    } catch (_) {}
    let shown = String(o.textContent || "").trim();
    if (host) shown = shown.replace(new RegExp("\\s*[·•\\-|]\\s*" + host.split(":")[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(:\\d+)?\\s*$"), "") || shown;
    const words = plain(shown).replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).filter(Boolean);
    const mono = ((words[0] || "?")[0] + (words.length > 1 ? (/^\d+$/.test(words[1]) ? words[1].slice(0, 2) : words[1][0]) : (words[0] || "")[1] || "")).toUpperCase();
    let hash = 0;
    for (const ch of shown) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    return { value: o.value, group: k === "portal" ? "portal" : "xtream", shown, mono, tint: hash % 6, host, id };
  }
  function srcPicker() {
    const sel = $("browseAccount");
    const holder = $("dkBarSrc");
    if (!DESK || !sel || !holder || $("dkSrcBtn")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "dkSrcBtn";
    btn.className = "dk-srcbtn";
    btn.setAttribute("aria-haspopup", "listbox");
    holder.appendChild(btn);
    const panel = document.createElement("div");
    panel.id = "dkSrcPanel";
    panel.className = "dk-srcpanel";
    panel.setAttribute("role", "listbox");
    document.body.appendChild(panel);
    let filter = "all";
    const label = () => {
      const o = sel.selectedOptions[0];
      if (!o || !o.value) {
        btn.innerHTML = `<span class="dk-src-av dk-sp-av is-empty">＋</span><span class="dk-sp-t"><b>Choose a source</b><small>${[...sel.options].filter((x) => x.value).length} saved</small></span><i>${SVG.chev || "⌄"}</i>`;
        return;
      }
      const m = srcMeta(o);
      btn.innerHTML = `<span class="dk-src-av dk-sp-av" data-t="${m.tint}">${esc(m.mono)}</span><span class="dk-sp-t"><b>${esc(m.shown)}</b><small>${esc(m.host)}</small></span><i>⌄</i>`;
    };
    const draw = () => {
      const q = plain(panel.querySelector("input") ? panel.querySelector("input").value : "").toLowerCase();
      const all = [...sel.options].filter((o) => o.value).map(srcMeta);
      const count = { portal: all.filter((m) => m.group === "portal").length, xtream: all.filter((m) => m.group === "xtream").length };
      const rows = all.filter((m) => (filter === "all" || m.group === filter) && (!q || (m.shown + " " + m.host + " " + m.id).toLowerCase().includes(q)));
      const section = (g, title) => {
        const list = rows.filter((m) => m.group === g);
        if (!list.length) return "";
        return `<div class="dk-sp-sec">${title}<i>${list.length}</i></div>` + list.map((m) => `<button type="button" role="option" class="dk-sp-row${m.value === sel.value ? " on" : ""}" data-v="${esc(m.value)}"><span class="dk-src-av dk-sp-av" data-t="${m.tint}">${esc(m.mono)}</span><span class="dk-sp-t"><b>${esc(m.shown)}</b><small>${esc(m.host)}${m.id ? ` · <code>${esc(m.id)}</code>` : ""}</small></span>${m.value === sel.value ? '<em>✓</em>' : ""}</button>`).join("");
      };
      const list = panel.querySelector(".dk-sp-list");
      list.innerHTML = section("portal", "Stalker portals") + section("xtream", "Xtream / M3U") || '<div class="dk-sp-none">No source matches</div>';
      panel.querySelectorAll(".dk-sp-tabs button").forEach((b) => {
        b.classList.toggle("on", b.dataset.f === filter);
        const n = b.querySelector("i");
        if (n) n.textContent = b.dataset.f === "all" ? all.length : count[b.dataset.f];
      });
    };
    const open = () => {
      panel.innerHTML =
        `<div class="dk-sp-head"><label class="dk-find">${SVG.search}<input type="search" placeholder="Find a source" autocomplete="off"></label>` +
        '<div class="dk-sp-tabs"><button type="button" data-f="all">All <i></i></button><button type="button" data-f="portal">Stalker <i></i></button><button type="button" data-f="xtream">Xtream / M3U <i></i></button></div></div>' +
        '<div class="dk-sp-list"></div>' +
        '<a class="dk-sp-add" href="sources.html#connectionPanel">＋ Add connection</a>';
      const r = btn.getBoundingClientRect();
      panel.style.top = Math.round(r.bottom + 10) + "px";
      panel.style.right = Math.round(innerWidth - r.right) + "px";
      panel.classList.add("on");
      btn.classList.add("on");
      draw();
      const input = panel.querySelector("input");
      input.oninput = draw;
      setTimeout(() => input.focus(), 30);
      const cur = panel.querySelector(".dk-sp-row.on");
      if (cur) cur.scrollIntoView({ block: "center" });
    };
    const close = () => {
      panel.classList.remove("on");
      btn.classList.remove("on");
    };
    const choose = (v) => {
      close();
      if (!v || v === sel.value) return;
      try {
        localStorage.setItem("us-web-last-src", v);
      } catch (_) {}
      sel.value = v;
      sel.dispatchEvent(new Event("change"));
    };
    btn.onclick = (e) => {
      e.stopPropagation();
      panel.classList.contains("on") ? close() : open();
    };
    panel.addEventListener("click", (e) => {
      e.stopPropagation();
      const t = e.target.closest(".dk-sp-tabs button");
      if (t) {
        filter = t.dataset.f;
        return draw();
      }
      const row = e.target.closest(".dk-sp-row");
      if (row) choose(row.dataset.v);
    });
    panel.addEventListener("keydown", (e) => {
      const rows = [...panel.querySelectorAll(".dk-sp-row")];
      let i = rows.indexOf(document.activeElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        i = e.key === "ArrowDown" ? Math.min(rows.length - 1, i + 1) : Math.max(0, i - 1);
        if (rows[i]) rows[i].focus();
      } else if (e.key === "Enter" && document.activeElement.tagName === "INPUT" && rows[0]) {
        e.preventDefault();
        choose(rows[0].dataset.v);
      } else if (e.key === "Escape") {
        close();
        btn.focus();
      }
    });
    document.addEventListener("click", (e) => panel.classList.contains("on") && !panel.contains(e.target) && close());
    window.addEventListener("resize", close);
    sel.addEventListener("change", label);
    new MutationObserver(label).observe(sel, { childList: true });
    holder.classList.add("dk-has-picker");
    label();
  }

  function requireSource(e) {
    const select = $("browseAccount");
    if (select.value) return true;
    if (![...select.options].some((option) => option.value)) {
      location.href = "sources.html#connectionPanel";
    } else if (DESK) {
      e.stopPropagation();
      if (!$("dkSrcPanel").classList.contains("on")) $("dkSrcBtn").click();
    } else {
      select.focus();
      try {
        select.showPicker?.();
      } catch (_) {
        // The focused select is still available on browsers that restrict showPicker.
      }
    }
    return false;
  }

  function drawWelcome() {
    const box = $("dkWelcome");
    if (!box) return;
    const sel = $("browseAccount");
    const opts = [...sel.options].filter((o) => o.value);
    const kinds = { portal: "Stalker Portal", xtream: "Xtream Codes", m3u: "M3U Playlist" };
    const icons = { portal: "ui/gold/live.png", xtream: "ui/gold/movies.png", m3u: "ui/gold/series.png" };
    const host = (id) => {
      try {
        const p = window.USEngine.findProfile(id);
        const k = window.USEngine.profileKind(p);
        const u = new URL(p.portal);
        return { host: u.host, mac: k === "portal" ? p.mac : k === "xtream" ? u.searchParams.get("username") || "" : "" };
      } catch (_) {
        return { host: "", mac: "" };
      }
    };
    let favSet = new Set();
    try {
      const savedFavs = JSON.parse(localStorage.getItem("us-portal-favorites") || "[]");
      if (Array.isArray(savedFavs)) favSet = new Set(savedFavs);
    } catch (_) {}
    const counts = { portal: 0, xtream: 0, favorites: 0 };
    opts.forEach((o) => {
      counts[String(o.dataset.kind || "portal") === "portal" ? "portal" : "xtream"] += 1;
      if (favSet.has(o.value)) counts.favorites += 1;
    });
    let group = "portal";
    try {
      group = localStorage.getItem("us-web-ptab") || "";
    } catch (_) {}
    if (group !== "portal" && group !== "xtream" && group !== "favorites") group = counts.portal || !counts.xtream ? "portal" : "xtream";
    const tools = opts.length ?
      '<div class="dk-hero-tools">' +
      `<a href="sources.html#connectionPanel"><span>${ICON.plus}</span><b>${T("Add Connection", "إضافة مصدر")}</b></a>` +
      `<a href="sources.html#managerPanel"><span>${ICON.servers}</span><b>${T("Manage Servers", "إدارة السيرفرات")}</b></a>` +
      `<a href="sources.html#backupPanel"><span>${ICON.backup}</span><b>${T("Backup", "باك اب الرسيفر")}</b></a>` +
      `<a class="dk-import-tool" href="sources.html#importPanel"><span>${ICON.importFile}</span><b>${T("Import Servers", "استيراد السيرفرات")}</b></a>` +
      "</div>" :
      '<div class="dk-start-actions">' +
      `<a class="dk-btn" href="sources.html#connectionPanel">${ICON.plus}${T("Add Connection", "إضافة مصدر")}</a>` +
      `<a class="dk-btn ghost" href="sources.html#backupPanel">${ICON.backup}${T("Load receiver backup", "ارفع باك اب الرسيفر")}</a>` +
      '</div><div class="dk-start-tools">' +
      `<a href="sources.html#managerPanel">${T("Manage Servers", "إدارة السيرفرات")}</a>` +
      `<a href="sources.html#importPanel">${T("Import Servers", "استيراد السيرفرات")}</a>` +
      "</div>";
    let lastSrc = "";
    try {
      lastSrc = localStorage.getItem("us-web-last-src") || "";
    } catch (_) {}
    const kindsAr = AR ? { portal: "بورتال ستالكر", xtream: "Xtream Codes", m3u: "قائمة M3U" } : kinds;
    box.innerHTML =
      '<div class="dk-hero"><div class="dk-hero-copy"><small>ULTRA STALKER · WEB</small>' +
      `<div class="dk-hero-sum"><b>Your sources, <span class="gold-text">everywhere.</span></b><span><i>${opts.length}</i> sources<em></em><i>${counts.portal}</i> Stalker portals<em></em><i>${counts.xtream}</i> Xtream / M3U</span></div>` +
      T('<h2>Your sources,<br><span class="gold-text">everywhere.</span></h2>', '<h2>مصادرك<br><span class="gold-text">في أي مكان</span></h2>') +
      T("<p>Live TV, movies and series from your own servers, on your phone and computer.</p>", "<p>البث المباشر والأفلام والمسلسلات من سيرفراتك، على الموبايل والكمبيوتر.</p>") +
      tools +
      '</div><img src="brand-logo-gold.webp" alt=""></div>' +
      (opts.length
        ? '<div class="dk-row-h"><h3>' + T("Portals <span>البورتالات</span>", "البورتالات <span>Portals</span>") + "</h3><span>" + opts.length + T(" saved · ", " محفوظة · ") + '<a href="sources.html#connectionPanel">＋ ' + T("Add", "إضافة") + "</a></span></div>" +
          `<div class="dk-ptabs" role="tablist"><button type="button" data-g="portal" class="${group === "portal" ? "on" : ""}"><img src="ui/gold/live.png" alt=""><b>${T("Stalker Portal", "بورتال ستالكر")}</b><i>${counts.portal}</i></button>` +
          `<button type="button" data-g="xtream" class="${group === "xtream" ? "on" : ""}"><img src="ui/gold/movies.png" alt=""><b>${T("Xtream / M3U", "Xtream / M3U")}</b><i>${counts.xtream}</i></button>` +
          `<button type="button" data-g="favorites" class="${group === "favorites" ? "on" : ""}"><span class="dk-ptab-star" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 2.8l2.85 5.78 6.38.93-4.62 4.5 1.09 6.36L12 17.36l-5.7 3.01 1.09-6.36-4.62-4.5 6.38-.93L12 2.8z"/></svg></span><b>${T("Favorites", "المفضلة")}</b><i>${counts.favorites}</i></button>` +
          (opts.length > 0 ? `<label class="dk-find dk-src-find">${SVG.search}<input type="search" placeholder="${T("Find a server", "دوّر على سيرفر")}" autocomplete="off"></label>` : "") +
          "</div>" +
          `<div class="dk-sources" data-show="${group}">` +
          opts
            .map((o) => {
              const k = String(o.dataset.kind || "portal");
              const h = host(o.value);
              const safe = (t) => String(t || "").replace(/[<>&"]/g, "");
              // "Portal 4 · 204.52.191.254" shows as "Portal 4": the address is on the line below.
              let shown = String(o.textContent || "").trim();
              if (h.host) shown = shown.replace(new RegExp("\\s*[·•\\-|]\\s*" + h.host.split(":")[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(:\\d+)?\\s*$"), "") || shown;
              const words = plain(shown).replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).filter(Boolean);
              const mono = ((words[0] || "?")[0] + (words.length > 1 ? (/^\d+$/.test(words[1]) ? words[1].slice(0, 2) : words[1][0]) : (words[0] || "")[1] || "")).toUpperCase();
              let hash = 0;
              for (const ch of shown) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
              const last = o.value === lastSrc;
              return `<button type="button" class="dk-src ${k}${last ? " dk-last" : ""}" data-v="${o.value}" data-g="${k === "portal" ? "portal" : "xtream"}" data-fav="${favSet.has(o.value) ? "1" : "0"}">
                <span class="dk-src-av" data-t="${hash % 6}">${safe(mono)}</span>
                <span class="dk-src-name">${safe(shown)}</span>
                <span class="dk-src-meta"><span>${safe(h.host)}</span>${h.mac ? `<code>${safe(h.mac)}</code>` : ""}</span>
                <span class="dk-src-arrow" aria-hidden="true">›</span>${last ? '<span class="dk-src-last">LAST OPENED</span>' : ""}
                <span class="dk-src-art"><img src="${icons[k] || icons.portal}" alt=""></span>
                <span class="dk-src-k">${kindsAr[k] || kinds[k] || "Portal"}</span>
                <b>${safe(o.textContent)}</b>
                <span class="dk-src-host" dir="ltr" data-id="${safe(h.mac)}">${safe(h.host)}</span>
                ${h.mac ? `<span class="dk-src-id" dir="ltr">${safe(h.mac)}</span>` : ""}
                <span class="dk-src-go">${T("Open portal <i>›</i>", "افتح البورتال <i>‹</i>")}</span><span class="dk-src-chev">${AR ? "‹" : "›"}</span></button>`;
            })
            .join("") +
          `<div class="dk-src-none">${T("Nothing saved here yet.", "مفيش مصادر هنا لسه.")} <a href="sources.html#connectionPanel">＋ ${T("Add", "إضافة")}</a></div>` +
          `<div class="dk-src-fav-empty"${group === "favorites" && counts.favorites === 0 ? "" : " hidden"}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.85 5.78 6.38.93-4.62 4.5 1.09 6.36L12 17.36l-5.7 3.01 1.09-6.36-4.62-4.5 6.38-.93L12 2.8z"/></svg><span>${T("No favorite portals yet — click the star icon on any portal card to pin it here.", "مفيش بورتلات مفضلة لسه — اضغط على النجمة في أي كارت بورتال لإضافته هنا.")}</span></div>` +
          "</div>"
        : "");
    const hero = box.querySelector(".dk-hero");
    if (hero) hero.appendChild(langSwitch());
    box.classList.toggle("dk-compact", opts.length > 0);
    const find = box.querySelector(".dk-src-find input");
    if (find)
      find.oninput = () => {
        const q = plain(find.value).toLowerCase();
        box.querySelectorAll(".dk-src").forEach((c) => {
          const fields = [...c.children].filter((child) => !child.classList.contains("dk-src-expiry"));
          c.hidden = !!q && !fields.some((child) => child.textContent.toLowerCase().includes(q));
        });
      };
    box.onclick = (e) => {
      const tab = e.target.closest(".dk-ptabs button[data-g]");
      if (tab) {
        box.querySelectorAll(".dk-ptabs button").forEach((x) => x.classList.toggle("on", x === tab));
        const gridEl = box.querySelector(".dk-sources");
        gridEl.dataset.show = tab.dataset.g;
        const favEmpty = gridEl.querySelector(".dk-src-fav-empty");
        if (favEmpty) {
          const favCount = gridEl.querySelectorAll('.dk-src[data-fav="1"]').length;
          favEmpty.hidden = !(tab.dataset.g === "favorites" && favCount === 0);
        }
        try {
          localStorage.setItem("us-web-ptab", tab.dataset.g);
        } catch (_) {}
        return;
      }
      const b = e.target.closest(".dk-src");
      if (!b) return;
      try {
        localStorage.setItem("us-web-last-src", b.dataset.v);
      } catch (_) {}
      sel.value = b.dataset.v;
      sel.dispatchEvent(new Event("change"));
    };
    portalExpiry?.render(box);
  }

  const visible = (id) => {
    const el = $(id);
    return el && !el.classList.contains("hidden");
  };
  /* ------------------------------------------------ Live TV screen */
  const tv = { on: false, id: "", timer: 0, gen: 0 };
  function tvBuild() {
    if ($("dkTv")) return;
    const stage = $("itemsStage");
    const panel = document.createElement("div");
    panel.id = "dkTv";
    panel.className = "dk-tv";
    panel.innerHTML =
      '<div class="dk-tv-screen" id="dkTvScreen"><div class="dk-tv-idle"><img src="brand-logo-gold.webp" alt=""><b>' + T("Choose a channel", "اختار قناة") + "</b><span>" + T("Pick one from the list", "من القايمة اللي جنبك") + '</span></div></div>' +
      '<div class="dk-tv-info" id="dkTvInfo">' +
      '<div class="dk-tv-ch"><span class="dk-tv-logo" id="dkTvLogo"></span><div class="dk-tv-name"><small>' + T("LIVE", "مباشر") + '</small><b id="dkTvName">—</b><span class="dk-tv-facts" id="dkTvFacts"></span></div>' +
      '<div class="dk-tv-acts"><a class="dk-tv-btn" id="dkTvVlc">▶ VLC</a><button type="button" class="dk-tv-btn" id="dkTvFull" title="Full screen">⛶</button></div></div>' +
      '<div class="dk-tv-epg" id="dkTvEpg"></div></div>';
    const list = document.createElement("div");
    list.id = "dkTvList";
    list.className = "dk-tv-list";
    const cats = document.createElement("nav");
    cats.id = "dkTvCats";
    cats.className = "dk-tv-cats";
    // Live · Movies · Series as one capsule at the top of the column
    const SEC = [
      ["itv", T("Live", "لايف"), '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12.5" rx="2.6"/><path d="M8.5 21h7M9 2.8l3 3 3-3"/><circle cx="17.6" cy="9.4" r=".9" class="f"/></svg>'],
      ["vod", T("Movies", "أفلام"), '<svg viewBox="0 0 24 24"><rect x="3" y="9" width="18" height="11" rx="2.2"/><path d="m3.6 9-.8-3.3 16.6-4 .8 3.3z"/><path d="m7.4 4.9 2.4 3.4M12.4 3.7l2.4 3.4"/></svg>'],
      ["series", T("Series", "مسلسلات"), '<svg viewBox="0 0 24 24"><rect x="3" y="7.5" width="18" height="12.5" rx="2.6"/><path d="M6 4.5h12M8.5 2h7"/><path d="m10.4 11.3 4.2 2.45-4.2 2.45z" class="f"/></svg>'],
    ];
    cats.innerHTML = '<div class="dk-secseg" role="tablist">' + SEC.map(([k, l, ic]) => `<button type="button" role="tab" data-go="${k}">${ic}<span>${l}</span></button>`).join("") + '</div><div class="dk-tvc-body"></div>';
    const changeSection = (e) => {
      const b = e.target.closest("button[data-go]");
      const nav = b && $("dkNav").querySelector(`button[data-go="${b.dataset.go}"]`);
      if (nav && !b.classList.contains("on")) nav.click();
    };
    const sections = cats.querySelector(".dk-secseg");
    sections.addEventListener("click", changeSection);
    const categorySections = sections.cloneNode(true);
    categorySections.id = "usCategorySections";
    categorySections.addEventListener("click", changeSection);
    $("categoryStage").prepend(categorySections);
    stage.querySelector(".items-head").after(cats);
    cats.after(panel);
    panel.after(list);
    const head = document.createElement("div");
    head.className = "dk-tvl-head";
    head.innerHTML = `<div><b id="dkTvCat">—</b><small id="dkTvCount"></small></div><label class="dk-find">${SVG.search}<input type="search" id="dkTvFind" aria-label="${T("Search this category", "ابحث في القسم ده")}" placeholder="${T("Search this category", "ابحث في القسم ده")}" autocomplete="off"></label>`;
    list.appendChild(head);
    // Movies / Series: soft poster placeholders while a category loads
    const sk = document.createElement("div");
    sk.id = "dkVgSk";
    sk.className = "dk-vg-sk";
    sk.setAttribute("aria-hidden", "true");
    sk.innerHTML = "<i><b></b><s></s><u></u></i>".repeat(12);
    list.appendChild(sk);
    list.appendChild($("browseItems"));
    list.appendChild($("itemInfinite"));
    $("dkTvFind").addEventListener("input", (e) => {
      if (e.isComposing) return;
      if (browseMedia !== "itv") {
        searchCategoryItems(e.target.value);
        return;
      }
      const q = plain(e.target.value).toLowerCase();
      document.querySelectorAll("#browseItems .live-card").forEach((c) => (c.hidden = !!q && !plain(c.dataset.t || c.title || c.textContent).toLowerCase().includes(q)));
    });
    $("dkTvFind").addEventListener("compositionend", (e) => {
      if (browseMedia !== "itv") searchCategoryItems(e.target.value);
    });
    $("dkTvFull").onclick = () => window.USPlayer.fullscreen();
    // The screen and the list fit the window: keep the page itself at the top.
    window.addEventListener("scroll", () => tv.on && window.scrollY > 0 && window.scrollTo(0, 0), { passive: true });
    // Channels play on the screen instead of opening the player chooser.
    $("browseItems").addEventListener(
      "click",
      (e) => {
        if (!tv.on) return;
        const card = e.target.closest(".live-card");
        if (!card || e.target.closest(".favorite-action")) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        tune(card);
      },
      true
    );
    $("browseItems").addEventListener(
      "keydown",
      (e) => {
        if (!tv.on || e.key !== "Enter") return;
        const card = e.target.closest(".live-card");
        if (!card) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        tune(card);
      },
      true
    );
    // channel up/down keys are handled by the player (see zap)
  }
  function fmtTime(t) {
    const d = new Date(t * 1000);
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  async function loadEpg(id, gen) {
    const box = $("dkTvEpg");
    try {
      const j = await (await fetch("api/browse/epg?item=" + encodeURIComponent(id), { cache: "no-store" })).json();
      if (gen !== tv.gen) return;
      const now = Date.now() / 1000;
      const rows = (j && j.rows) || [];
      const cur = rows.find((r) => r.start <= now && r.end > now) || null;
      const later = rows.filter((r) => r.start >= (cur ? cur.end - 1 : now)).slice(0, 2);
      if (!cur && !later.length) {
        box.innerHTML = '<div class="dk-epg-none">' + T("No programme guide for this channel", "مفيش دليل برامج للقناة دي") + "</div>";
        return;
      }
      const esc2 = (t) => String(t || "").replace(/[<>&"]/g, "");
      let html = "";
      if (cur) {
        const pct = Math.max(0, Math.min(100, ((now - cur.start) / Math.max(1, cur.end - cur.start)) * 100));
        html += `<div class="dk-epg-now"><div class="dk-epg-row"><span class="dk-epg-tag">${T("NOW", "الآن")}</span><span class="dk-epg-time">${fmtTime(cur.start)} – ${fmtTime(cur.end)}</span></div><b>${esc2(cur.title)}</b>${cur.description ? `<p>${esc2(cur.description).slice(0, 260)}</p>` : ""}<div class="dk-epg-bar"><i style="width:${pct.toFixed(1)}%"></i></div></div>`;
      }
      if (later.length) html += '<div class="dk-epg-next">' + later.map((r) => `<div><span class="dk-epg-time">${fmtTime(r.start)}</span><b>${esc2(r.title)}</b></div>`).join("") + "</div>";
      box.innerHTML = html;
    } catch (_) {
      if (gen === tv.gen) box.innerHTML = "";
    }
  }
  /* Channel up / down from the player (buttons, arrow keys). */
  function zap(dir) {
    const cards = [...document.querySelectorAll("#browseItems .live-card")].filter((c) => !c.hidden && c.offsetParent !== null);
    if (!cards.length) return;
    const at = cards.findIndex((c) => c.classList.contains("dk-on"));
    const next = cards[(at + dir + cards.length) % cards.length];
    next.scrollIntoView({ block: "nearest" });
    tune(next);
  }
  async function tune(card) {
    const id = card.dataset.item;
    if (!id) return;
    const gen = ++tv.gen;
    const account = $("browseAccount").value;
    tv.id = id;
    document.querySelectorAll("#browseItems .live-card.dk-on").forEach((c) => c.classList.remove("dk-on"));
    card.classList.add("dk-on");
    const name = card.dataset.t || card.title || (card.querySelector(".item-title") || {}).textContent || "Channel";
    $("dkTvName").textContent = name;
    if ($("dkTvFacts")) $("dkTvFacts").innerHTML = "";
    const pic = card.querySelector("img.live-picon");
    window.setLivePicon($("dkTvLogo"), pic?.src);
    $("dkTv").classList.add("playing");
    $("dkTvEpg").innerHTML = '<div class="dk-epg-none"><span class="loader"></span></div>';
    clearInterval(tv.timer);
    tv.timer = setInterval(() => tv.on && tv.id === id && loadEpg(id, gen), 60000);
    loadEpg(id, gen);
    const screen = $("dkTvScreen");
    try {
      const j = await (await fetch("api/browse/prepare?item=" + encodeURIComponent(id), { cache: "no-store" })).json();
      if (gen !== tv.gen || $("browseAccount").value !== account) return;
      if (!j || !j.stream) throw new Error((j && j.error) || "Stream unavailable");
      j.live = true;
      if (window.US_APP) j.recentLive = { account, id };
      j.title = j.title || name;
      const vlc = $("dkTvVlc");
      const href = window.USPlayer.vlcHref(j);
      vlc.href = href;
      if (/^data:/.test(href)) vlc.setAttribute("download", "ultra-stalker.m3u");
      window.USPlayer.play(j, { host: screen, key: "live:" + ($("browseAccount").value || "") + ":" + id, onPrev: () => zap(-1), onNext: () => zap(1) });
    } catch (err) {
      if (gen !== tv.gen) return;
      window.USPlayer.close();
      screen.querySelector(".dk-tv-idle b").textContent = T("Channel unavailable", "القناة مش متاحة");
      screen.querySelector(".dk-tv-idle span").textContent = String((err && err.message) || T("Channel unavailable", "القناة مش متاحة دلوقتي"));
      $("dkTv").classList.remove("playing");
    }
  }
  function tvMode(on) {
    if (on === tv.on) return;
    tv.on = on;
    document.body.classList.toggle("dk-tv-mode", on);
    if (on) window.scrollTo(0, 0);
    if (!on) {
      tv.gen++;
      clearInterval(tv.timer);
      if (tv.id) window.USPlayer.close();
      tv.id = "";
      const panel = $("dkTv");
      if (panel) {
        panel.classList.remove("playing");
        panel.querySelector(".dk-tv-idle b").textContent = T("Choose a channel", "اختار قناة");
        panel.querySelector(".dk-tv-idle span").textContent = T("Pick one from the list", "من القايمة اللي جنبك");
      }
    }
  }

  function sync() {
    const active = !!$("browseAccount").value;
    const inSubStage = visible("favoritesStage") || visible("searchStage") || visible("personStage");
    document.body.classList.add("dk-ready");
    document.body.classList.toggle("dk-home", !active && !inSubStage);
    portalExpiry?.setActive(!active);
    const media = (document.querySelector(".type.active") || {}).dataset?.media || "itv";
    let go = media;
    if (visible("favoritesStage")) go = "fav";
    else if (visible("searchStage")) go = "search";
    document.querySelectorAll("#dkNav button, .dk-bar-quick button, .dk-secseg button").forEach((b) => b.classList.toggle("on", active ? b.dataset.go === go : b.dataset.go === "portals"));
    document.body.dataset.media = media;
    const ar = { itv: "Live TV", vod: "Movies", series: "Series", search: "Search", fav: "Favorites" };
    const names = { itv: "البث المباشر", vod: "الأفلام", series: "المسلسلات", search: "البحث", fav: "المفضلة" };
    const opt = $("browseAccount").selectedOptions[0];
    $("dkKicker").textContent = active && opt ? opt.textContent : "Ultra Stalker";
    let title = active ? T(ar[go], names[go]) : T("Welcome", "أهلاً بيك");
    // One language: the subtitle never repeats the title in the other language.
    let sub = "";
    if (active && visible("personStage")) title = T("Cast profile", "صفحة الممثل");
    if (active && visible("itemsStage")) {
      // eslint-disable-next-line no-undef
      const cat = typeof activeCategory !== "undefined" && activeCategory ? activeCategory.title : "";
      const shown = $("itemsTitle").textContent;
      title = splitName(cat || (shown && shown !== "Items" ? shown : "")).name || title;
      sub = T(ar[go], names[go]);
    }
    $("dkTitle").textContent = title;
    $("dkSub").textContent = sub;
    railsSync();
    liveSync();
    document.body.classList.toggle(
      "dk-hero-top",
      DESK && (visible("seasonsStage") || visible("movieStage"))
    );
    featSync();
    tvMode(DESK && active && media === "itv" && visible("itemsStage") && !visible("favoritesStage") && !visible("searchStage"));
    const vg = DESK && active && (media === "vod" || media === "series") && visible("itemsStage") && !visible("favoritesStage") && !visible("searchStage");
    document.body.classList.toggle("dk-frame", vg || document.body.classList.contains("dk-tv-mode"));
    if (vg !== document.body.classList.contains("dk-vg-mode")) {
      document.body.classList.toggle("dk-vg-mode", vg);
      if (vg) wallReturn();
    }
    if (vg) {
      const cats = [...document.querySelectorAll("#browseCategories .category")];
      if (cats.length) tvCats(cats, media);
    }
  }

  /* Stream facts from the player (quality, fps, codecs, engine) under the channel name. */
  window.addEventListener("usp:facts", (e) => {
    const box = $("dkTvFacts");
    const f = e.detail || {};
    if (!box) return;
    const chip = (t, cls) => (t ? `<em class="${cls || ""}">${esc(t)}</em>` : "");
    box.innerHTML = chip(f.quality, "q") + chip(f.fps) + chip(f.video) + chip([f.audio, f.channels].filter(Boolean).join(" ")) + chip(f.engine === "Ultra engine" ? "ULTRA ENGINE" : "", "u");
  });

  /* Movies / Series wall: the page scrolls to the first poster after a category loads
     (right on a phone); on the computer the wall starts at the top under its header. */
  const wall = { y: 0, key: "", until: 0 };
  // eslint-disable-next-line no-undef
  const wallKey = () => $("browseAccount").value + "|" + document.body.dataset.media + "|" + (typeof activeCategory !== "undefined" && activeCategory ? activeCategory.id : "");
  /* Back from a movie or series: the wall comes back where it was. */
  function wallReturn() {
    if (!wall.y || wall.key !== wallKey()) return;
    const y = wall.y;
    wall.y = 0;
    wall.until = Date.now() + 1500;
    const go = () => window.scrollTo(0, y);
    requestAnimationFrame(go);
    setTimeout(go, 120);
    setTimeout(go, 450);
  }
  function keepWallTop() {
    document.addEventListener(
      "click",
      (e) => {
        if (!document.body.classList.contains("dk-vg-mode") || !e.target.closest("#browseItems .poster-card")) return;
        wall.y = window.scrollY;
        wall.key = wallKey();
      },
      true
    );
    const orig = window.scrollElementToTop;
    if (typeof orig !== "function" || orig._us) return;
    const wrapped = function (el) {
      const media = document.body.dataset.media;
      if (DESK && (media === "vod" || media === "series") && el && $("itemsStage") && $("itemsStage").contains(el)) {
        if (Date.now() > wall.until) window.scrollTo(0, 0);
        return;
      }
      return orig.apply(this, arguments);
    };
    wrapped._us = true;
    window.scrollElementToTop = wrapped;
  }

  function start() {
    keepWallTop();
    build();
    if (!BROWSE) return;
    if (DESK) tvBuild();
    srcPicker();
    new MutationObserver(() => {
      decorateCategories();
      sync();
    }).observe($("browseCategories"), { childList: true });
    decorateCategories();
    const paintedCards = new WeakSet();
    new MutationObserver((records) => {
      const cards = [];
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1 || !node.matches(".item-card") || paintedCards.has(node)) continue;
          paintedCards.add(node);
          cards.push(node);
        }
        for (const node of record.removedNodes) {
          if (node.nodeType !== 1 || node.isConnected || !node.matches(".live-card")) continue;
          epgIO?.unobserve(node);
          epgSeen.delete(node);
        }
      }
      cleanItemTitles(cards);
      watchEpg(cards);
      if (document.body.dataset.media === "itv") liveSync();
      if (document.body.classList.contains("dk-vg-mode")) tvCats(null, document.body.dataset.media);
      // computer: no browser tooltip over cards (the name is already on the card)
      if (DESK) {
        cards.forEach((c) => {
          if (!c.title) return;
          c.dataset.t ||= c.title;
          c.removeAttribute("title");
        });
        const liveQuery = plain($("dkTvFind")?.value || "").toLowerCase();
        if (liveQuery) cards.filter((card) => card.matches(".live-card")).forEach((card) => {
          card.hidden = !plain(card.dataset.t || card.textContent).toLowerCase().includes(liveQuery);
        });
      }
      // posters fade in once their picture has arrived
      cards.forEach((card) => {
        const img = card.querySelector(".poster-image");
        if (!img) return;
        const done = () => img.classList.add("dk-in");
        if (img.complete && img.naturalWidth) done();
        else {
          img.addEventListener("load", done, { once: true });
          img.addEventListener("error", done, { once: true });
        }
      });
    }).observe($("browseItems"), { childList: true });
    drawWelcome();
    sync();
    let t = 0;
    const stageObserver = new MutationObserver(() => {
      clearTimeout(t);
      t = setTimeout(sync, 16);
    });
    for (const id of ["usSourceSections", "categoryStage", "itemsStage", "seasonsStage", "episodesStage", "movieStage", "personStage", "favoritesStage", "searchStage", "localStage"]) {
      const stage = $(id);
      if (stage) stageObserver.observe(stage, { attributes: true, attributeFilter: ["class"] });
    }
    new MutationObserver(() => {
      drawWelcome();
      sync();
    }).observe($("browseAccount"), { childList: true });
    $("browseAccount").addEventListener("change", sync);
    $("browseStatus") && new MutationObserver(sync).observe($("browseStatus"), { childList: true, characterData: true, subtree: true });
    $("itemsTitle") && new MutationObserver(sync).observe($("itemsTitle"), { childList: true, characterData: true, subtree: true });
    ["seasonsStage", "movieStage"].forEach((id) => {
      const el = $(id);
      if (el) new MutationObserver(decorateDetails).observe(el, { childList: true, subtree: true });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
