/* UltraStalker Mobile — Royal Cinema ULTRA-PREMIUM v5 */
(function () {
  "use strict";
  const KEY = "us-desk-theme";
  const THEMES = [
    { id: "emerald", color: "#102c24", en: "Royal Emerald", ar: "الزمردي الملكي" },
    { id: "obsidian", color: "#080a0d", en: "Obsidian Noir", ar: "الأسود الفاخر" },
    { id: "sapphire", color: "#091324", en: "Royal Sapphire", ar: "الأزرق الياقوتي" }
  ];

  // Hydrate restored API keys (OpenSubtitles, SubDL, TMDB, etc.) into window.usWebKeys on boot
  try {
    const savedKeys = JSON.parse(localStorage.getItem("us_api_keys") || "{}");
    if (savedKeys && typeof savedKeys === "object") window.usWebKeys = savedKeys;
  } catch (_) {}

  const isAr = () => !!(window.USLang && window.USLang.ar) || document.documentElement.lang === "ar";

  function getSaved() {
    try {
      const v = localStorage.getItem(KEY);
      if (THEMES.some((t) => t.id === v)) return v;
    } catch (_) {}
    return "emerald";
  }

  let toastTimer = 0;
  function showToast(msg) {
    let el = document.querySelector(".us-mob-toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "us-mob-toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("on"), 1600);
  }
  window.usMobToast = showToast;

  function applyTheme(id, notify) {
    const info = THEMES.find((t) => t.id === id) || THEMES[0];
    document.documentElement.setAttribute("data-us-theme", info.id); document.documentElement.dataset.usTheme = info.id;
    try { localStorage.setItem(KEY, info.id); } catch (_) {}
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "theme-color";
      document.head.appendChild(meta);
    }
    meta.setAttribute("content", info.color);
    if (notify) showToast(isAr() ? ("الثيم: " + info.ar) : ("Theme: " + info.en));
  }

  function cycleTheme() {
    const cur = document.documentElement.getAttribute("data-us-theme") || "emerald";
    const idx = THEMES.findIndex((t) => t.id === cur);
    applyTheme(THEMES[(idx + 1) % THEMES.length].id, true);
  }

  function upgradeTopBar() {
    if (!document.body || !document.body.classList.contains("ph")) return;
    const top = document.querySelector(".dk-top");
    if (!top) return;

    // Swap top-left icon to our new Royal Emerald + Gold Eagle icon
    const brandImg = top.querySelector("img");
    if (brandImg && !brandImg.dataset.usmEmerald) {
      brandImg.dataset.usmEmerald = "1";
      brandImg.src = "icons/emerald-192.png";
    }

    if (!top.querySelector(".us-mob-theme-btn")) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "us-mob-theme-btn";
      btn.setAttribute("aria-label", "Switch theme");
      btn.title = "Switch theme";
      btn.innerHTML = '<span class="us-mob-dot" aria-hidden="true"></span>';
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        cycleTheme();
      });
      const src = top.querySelector("#dkSource");
      if (src && src.parentNode === top) top.insertBefore(btn, src);
      else top.appendChild(btn);
    }
  }

  /* === Auto-Hide Top Bar on Scroll Down (Full-Screen Cinema Browsing) === */
  let lastY = 0;
  let scrollTick = false;
  function onScroll() {
    if (scrollTick) return;
    scrollTick = true;
    requestAnimationFrame(() => {
      scrollTick = false;
      if (!document.body || !document.body.classList.contains("ph")) return;
      const y = window.scrollY || document.documentElement.scrollTop || 0;
      if (y <= 32) {
        document.body.classList.remove("usm-scrolled-down");
      } else if (y > lastY + 8 && y > 64) {
        document.body.classList.add("usm-scrolled-down");
      } else if (y < lastY - 8) {
        document.body.classList.remove("usm-scrolled-down");
      }
      lastY = y;
    });
  }
  window.addEventListener("scroll", onScroll, { passive: true });

  /* === Exact PC Title Cleaner + 4-Corner Frosted Capsules === */
  const QUALITY_RE = /\b(8K|4K|UHD|2160P|FHD|1080P|HEVC|H\.?265|HDR10?\+?|DV)\b/i;
  const YEAR_RE = /(?:^|[\s(\[|._-])((?:19|20)\d{2})(?:[\s)\]|._-]|$)/;
  const TRAIL_LANG_RE = /\s+(?:DE|AR|EN|TR|FR|ES|IT|NL|PL|RU|PT|BR|UK|US|GER|DEU|ARA|ENG|TUR|MULTI|SUBS?|DUBS?)$/i;
  const LAYERS_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l9 4.8-9 4.8-9-4.8z"/><path d="M3.5 12.6L12 17.2l8.5-4.6"/><path d="M3.5 16.6L12 21.2l8.5-4.6"/></svg>';

  function normQuality(q) {
    const u = q.toUpperCase().replace(/\./g, "");
    if (u === "2160P" || u === "UHD") return "4K";
    if (u === "1080P") return "FHD";
    if (u === "H265") return "HEVC";
    return u;
  }

  function stripJunkTitle(s) {
    return String(s || "")
      .replace(/[\u2705\u2714\u2B50\u{1F300}-\u{1FAFF}\uFE0F]/gu, " ")
      .replace(/\b\d{1,2}[.\/-]\d{1,2}[.\/-](?:19|20)\d{2}\b/g, " ")
      .replace(/\b(?:19|20)\d{2}[.\/-]\d{1,2}[.\/-]\d{1,2}\b/g, " ")
      .replace(/\s+/g, " ")
      .replace(/[\s\-|:•]+$/, "")
      .trim();
  }

  function cleanTitle(raw) {
    let s = String(raw || "").trim();
    if (!s) return s;
    const tc = window.usTitleClean;
    if (tc && typeof tc.displayTitle === "function") s = tc.displayTitle(s) || s;
    const stripped = stripJunkTitle(s.replace(TRAIL_LANG_RE, "").trim());
    if (stripped.length >= 2) s = stripped;
    return s;
  }

  function syncCardBadges(card) {
    if (!card) return;
    // Let pc/cards.js own the 4-corner .usc-cap capsules (Year/Quality, Rating, lazy Seasons/Runtime, Age)
    card.querySelectorAll(".usm-pill").forEach((n) => n.remove());
    const titleEl = card.querySelector(".item-title");
    if (titleEl && !card.dataset.usmTitleCleaned) {
      card.dataset.usmTitleCleaned = "1";
      const orig = titleEl.textContent.trim();
      card.dataset.usmOrigTitle = orig;
      const cleaned = cleanTitle(orig);
      if (cleaned && cleaned !== orig) titleEl.textContent = cleaned;
    }
    // Move Favorite star button out of poster corner into title row with a crisp golden SVG star
    const copy = card.querySelector(".poster-copy");
    const fav = card.querySelector(".poster-frame .favorite-action, .item-actions .favorite-action, .poster-copy .favorite-action");
    if (copy && fav) {
      fav.classList.add("usm-fav-circle");
      if (fav.parentNode !== copy) copy.appendChild(fav);
      if (!fav.querySelector("svg.usm-star-svg")) {
        const starSvg = '<svg class="usm-star-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.75 5.7 6.25.85-4.55 4.35 1.12 6.2L12 16.9l-5.57 3 1.12-6.2L3 9.35l6.25-.85z"/></svg>';
        fav.innerHTML = starSvg;
      }
    }
  }

  function cleanDetailHeadings() {
    document.querySelectorAll("#movieStage .series-cinematic h1, #seasonsStage .series-cinematic h1").forEach((h) => {
      const cur = h.textContent.trim();
      if (!cur || h.dataset.usmLast === cur) return;
      const cleaned = cleanTitle(cur);
      h.dataset.usmLast = cleaned;
      if (cleaned && cleaned !== cur) h.textContent = cleaned;
    });
  }

  let badgeRaf = 0;
  function scanUI() {
    if (!document.body || !document.body.classList.contains("ph")) return;
    const cards = document.querySelectorAll(".poster-card");
    for (let i = 0; i < cards.length; i++) syncCardBadges(cards[i]);
    cleanDetailHeadings();
  }
  function scheduleScan() {
    if (badgeRaf) return;
    badgeRaf = requestAnimationFrame(() => {
      badgeRaf = 0;
      scanUI();
    });
  }

  applyTheme(getSaved(), false);

  function init() {
    upgradeTopBar();
    scanUI();
    const obs = new MutationObserver(() => {
      upgradeTopBar();
      scheduleScan();
    });
    if (document.body) {
      obs.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class"] });
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

/* === v11 GUARANTEED-LAST @layer cinema STYLE INJECTOR === */
(function () {
  const CSS_V11 = `
/* ============================================================================
   ULTRASTALKER MOBILE v11 — @layer cinema MASTER OVERRIDE
   Placed inside @layer cinema (highest !important layer in CSS Cascade Level 5)
   so it GUARANTEES 100% cascade victory over pc-suite.css, windowsGlass, and desktop.css
   while leaving Windows PC (body.desk) 100% untouched.
   ============================================================================ */
@layer cinema {
  /* 1. TOP-LEFT APP ICON (.ph-brand): ZERO outer box/padding, BIG proud Eagle icon */
  html body.ph .dk-top .ph-brand,
  html.us-app body.ph .dk-top .ph-brand {
    width: 48px !important;
    height: 48px !important;
    min-width: 48px !important;
    min-height: 48px !important;
    padding: 0 !important;
    margin: 0 !important;
    border: 0 !important;
    outline: 0 !important;
    background: transparent !important;
    background-image: none !important;
    box-shadow: none !important;
    border-radius: 0 !important;
    overflow: visible !important;
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
  }
  html body.ph .dk-top .ph-brand img,
  html.us-app body.ph .dk-top .ph-brand img {
    width: 48px !important;
    height: 48px !important;
    min-width: 48px !important;
    min-height: 48px !important;
    max-width: none !important;
    max-height: none !important;
    padding: 0 !important;
    border: 0 !important;
    border-radius: 13px !important;
    object-fit: cover !important;
    display: block !important;
    filter: drop-shadow(0 4px 10px rgba(0, 0, 0, 0.45)) !important;
  }

  /* 2. WELCOME "ADD CONNECTION" (+) GOLD MEDALLION MATCHING MANAGE SERVERS & BACKUP */
  html body.ph .dk-hero-tools a span,
  html body.ph .dk-hero-tools a:first-child span,
  html body.ph .dk-hero-tools button span,
  html.us-app body.ph .dk-hero-tools a span,
  html.us-app body.ph .dk-hero-tools a:first-child span,
  html.us-app body.ph .dk-hero-tools button span {
    background: #e6c67c linear-gradient(135deg, #f6e1ae 0%, #d8ae5e 100%) !important;
    background-image: linear-gradient(135deg, #f6e1ae 0%, #d8ae5e 100%) !important;
    color: #161108 !important;
    -webkit-text-fill-color: #161108 !important;
    border: 1px solid rgba(255, 248, 224, 0.55) !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.55), 0 6px 14px -4px rgba(212, 168, 87, 0.45) !important;
  }
  html body.ph .dk-hero-tools a span svg,
  html body.ph .dk-hero-tools a:first-child span svg,
  html.us-app body.ph .dk-hero-tools a:first-child span svg {
    color: #161108 !important;
    stroke: #161108 !important;
  }

  /* 3. SEASON CARD SKYSCRAPER FIX: COMPACT 2:3 CINEMA POSTER CARDS IN HORIZONTAL ROW */
  html.us-app body.ph #seasonsStage #seriesSeasonStack,
  html body.ph #seasonsStage #seriesSeasonStack {
    display: flex !important;
    flex-direction: row !important;
    flex-wrap: nowrap !important;
    align-items: flex-start !important;
    justify-content: flex-start !important;
    gap: 12px !important;
    width: 100% !important;
    overflow-x: auto !important;
    overflow-y: hidden !important;
    padding: 6px 2px 12px !important;
    -webkit-overflow-scrolling: touch !important;
    grid-template-columns: none !important;
  }
  html.us-app body.ph #seasonsStage #seriesSeasonStack .series-season-btn.dk-season,
  html body.ph #seasonsStage #seriesSeasonStack .series-season-btn.dk-season {
    flex: 0 0 138px !important;
    width: 138px !important;
    min-width: 138px !important;
    max-width: 138px !important;
    height: auto !important;
    min-height: 0 !important;
    max-height: 276px !important;
    align-self: flex-start !important;
    display: flex !important;
    flex-direction: column !important;
    align-items: stretch !important;
    padding: 0 0 10px !important;
    border-radius: 16px !important;
    overflow: hidden !important;
    background: rgba(255, 255, 255, 0.10) !important;
    background-image: none !important;
    border: 1px solid rgba(255, 255, 255, 0.20) !important;
    backdrop-filter: blur(18px) saturate(145%) !important;
    -webkit-backdrop-filter: blur(18px) saturate(145%) !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18), 0 10px 24px -10px rgba(0, 0, 0, 0.55) !important;
  }
  html.us-app body.ph #seasonsStage #seriesSeasonStack .series-season-btn.dk-season.season-selected,
  html body.ph #seasonsStage #seriesSeasonStack .series-season-btn.dk-season.season-selected {
    border-color: rgba(245, 220, 165, 0.80) !important;
    box-shadow: 0 0 0 1px rgba(245, 220, 165, 0.45), 0 12px 26px -10px rgba(212, 168, 87, 0.40) !important;
  }
  html.us-app body.ph #seasonsStage #seriesSeasonStack .dk-season-art,
  html body.ph #seasonsStage #seriesSeasonStack .dk-season-art {
    position: relative !important;
    display: block !important;
    width: 138px !important;
    height: 204px !important;
    min-height: 204px !important;
    max-height: 204px !important;
    flex: 0 0 204px !important;
    aspect-ratio: 2 / 3 !important;
    overflow: hidden !important;
    margin: 0 0 8px 0 !important;
    border-radius: 15px 15px 10px 10px !important;
    background: #10201a !important;
  }
  html.us-app body.ph #seasonsStage #seriesSeasonStack .dk-season-image,
  html body.ph #seasonsStage #seriesSeasonStack .dk-season-image {
    position: absolute !important;
    inset: 0 !important;
    width: 100% !important;
    height: 100% !important;
    object-fit: cover !important;
    object-position: center top !important;
    display: block !important;
  }
  html.us-app body.ph #seasonsStage #seriesSeasonStack .dk-season strong,
  html body.ph #seasonsStage #seriesSeasonStack .dk-season strong {
    padding: 0 10px !important;
    font-size: 14px !important;
    font-weight: 800 !important;
    color: #fffaf0 !important;
    -webkit-text-fill-color: #fffaf0 !important;
    text-align: start !important;
  }
  html.us-app body.ph #seasonsStage #seriesSeasonStack .dk-season.season-selected strong,
  html body.ph #seasonsStage #seriesSeasonStack .dk-season.season-selected strong {
    color: #f3dcab !important;
    -webkit-text-fill-color: #f3dcab !important;
  }
  html.us-app body.ph #seasonsStage #seriesSeasonStack .dk-season small,
  html body.ph #seasonsStage #seriesSeasonStack .dk-season small {
    padding: 2px 10px 0 !important;
    font-size: 11px !important;
    color: rgba(244, 240, 232, 0.78) !important;
    -webkit-text-fill-color: rgba(244, 240, 232, 0.78) !important;
    text-align: start !important;
  }

  /* 4. EPISODES GRID: UNIFORM 100% FULL-WIDTH 16:9 CINEMA CARDS (Fixes shrunk Ep 04/05/06!) */
  html.us-app body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episodes-grid,
  html body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episodes-grid {
    display: grid !important;
    grid-template-columns: minmax(0, 1fr) !important;
    gap: 14px !important;
    width: 100% !important;
    justify-items: stretch !important;
    align-items: stretch !important;
  }
  html.us-app body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode,
  html body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode {
    width: 100% !important;
    min-width: 100% !important;
    max-width: 100% !important;
    justify-self: stretch !important;
    align-self: stretch !important;
    box-sizing: border-box !important;
    aspect-ratio: 16 / 9 !important;
    height: auto !important;
    min-height: 176px !important;
    display: flex !important;
    flex-direction: column !important;
    justify-content: flex-end !important;
    align-items: flex-start !important;
    border-radius: 18px !important;
    overflow: hidden !important;
  }

  /* 5. ALL CAPSULES & ACTION PILLS UNIFIED TO EXACT TMDB 8.7 FROSTED GLASS LUXURY */
  html.us-app body.ph .series-cinematic :is(
    .series-kicker,
    .series-chip:not(.dk-year):not(.dk-gold),
    .favorite-action,
    .us-trailer,
    .usi-btn,
    .usi-info,
    .detail-back
  ),
  html body.ph .series-cinematic :is(
    .series-kicker,
    .series-chip:not(.dk-year):not(.dk-gold),
    .favorite-action,
    .us-trailer,
    .usi-btn,
    .usi-info,
    .detail-back
  ) {
    background: rgba(255, 255, 255, 0.11) !important;
    background-color: rgba(255, 255, 255, 0.11) !important;
    background-image: none !important;
    border: 1px solid rgba(255, 255, 255, 0.22) !important;
    color: #ffffff !important;
    -webkit-text-fill-color: #ffffff !important;
    backdrop-filter: blur(18px) saturate(150%) !important;
    -webkit-backdrop-filter: blur(18px) saturate(150%) !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.20), 0 6px 16px -8px rgba(0, 0, 0, 0.45) !important;
  }

  /* Year Pill (2026) + View Episodes CTA: Gleaming Champagne Gold with Crisp Dark Ink */
  html.us-app body.ph .series-cinematic .series-chip.dk-year,
  html body.ph .series-cinematic .series-chip.dk-year,
  html.us-app body.ph .series-cinematic .series-view-episodes,
  html body.ph .series-cinematic .series-view-episodes {
    background: #e6c67c linear-gradient(135deg, #f6e1ae 0%, #d8ae5e 100%) !important;
    background-color: #e6c67c !important;
    background-image: linear-gradient(135deg, #f6e1ae 0%, #d8ae5e 100%) !important;
    border: 1px solid rgba(255, 248, 224, 0.58) !important;
    color: #161108 !important;
    -webkit-text-fill-color: #161108 !important;
    font-weight: 800 !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.58), 0 6px 16px -6px rgba(212, 168, 87, 0.45) !important;
  }

  /* Gold Rating Chip (when TMDB/IMDb badge isn't shown) */
  html.us-app body.ph .series-cinematic .series-chip.dk-gold,
  html body.ph .series-cinematic .series-chip.dk-gold {
    background: rgba(255, 255, 255, 0.11) !important;
    background-image: none !important;
    border: 1px solid rgba(240, 215, 154, 0.45) !important;
    color: #f6dc9b !important;
    -webkit-text-fill-color: #f6dc9b !important;
    backdrop-filter: blur(18px) saturate(150%) !important;
    -webkit-backdrop-filter: blur(18px) saturate(150%) !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18) !important;
  }

  /* Story Card & العربية / English Segmented Toggle: Exact TMDB 8.7 Frosted Glass + Gold Active */
  html.us-app body.ph .series-cinematic :is(#movieOverview, #seriesOverview:not(.episodes-mode), .us-story),
  html body.ph .series-cinematic :is(#movieOverview, #seriesOverview:not(.episodes-mode), .us-story) {
    background: rgba(255, 255, 255, 0.08) !important;
    background-image: none !important;
    border: 1px solid rgba(255, 255, 255, 0.18) !important;
    border-radius: 20px !important;
    backdrop-filter: blur(20px) saturate(150%) !important;
    -webkit-backdrop-filter: blur(20px) saturate(150%) !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 12px 28px -12px rgba(0, 0, 0, 0.50) !important;
  }
  html.us-app body.ph .series-cinematic .us-story-head [role="group"],
  html body.ph .series-cinematic .us-story-head [role="group"] {
    display: inline-flex !important;
    align-items: center !important;
    gap: 3px !important;
    padding: 3px !important;
    border-radius: 999px !important;
    background: rgba(255, 255, 255, 0.11) !important;
    background-image: none !important;
    border: 1px solid rgba(255, 255, 255, 0.22) !important;
    backdrop-filter: blur(16px) saturate(150%) !important;
    -webkit-backdrop-filter: blur(16px) saturate(150%) !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18) !important;
  }
  html.us-app body.ph .series-cinematic .us-story-head button,
  html body.ph .series-cinematic .us-story-head button {
    border: 0 !important;
    border-radius: 999px !important;
    padding: 5px 13px !important;
    min-height: 28px !important;
    font-size: 12.5px !important;
    font-weight: 700 !important;
    background: transparent !important;
    background-color: transparent !important;
    background-image: none !important;
    color: rgba(255, 255, 255, 0.88) !important;
    -webkit-text-fill-color: rgba(255, 255, 255, 0.88) !important;
    box-shadow: none !important;
  }
  html.us-app body.ph .series-cinematic .us-story-head button[aria-pressed="true"],
  html body.ph .series-cinematic .us-story-head button[aria-pressed="true"] {
    background: #e6c67c linear-gradient(135deg, #f6e1ae 0%, #d8ae5e 100%) !important;
    background-color: #e6c67c !important;
    background-image: linear-gradient(135deg, #f6e1ae 0%, #d8ae5e 100%) !important;
    color: #161108 !important;
    -webkit-text-fill-color: #161108 !important;
    font-weight: 800 !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.55), 0 4px 12px -4px rgba(212, 168, 87, 0.55) !important;
  }

  /* 6. CAST GRID: PERFECT 3-COLUMN FULL-WIDTH SYMMETRY (Zero Empty Right Space!) */
  html.us-app body.ph .series-cinematic .dk-cast,
  html body.ph .series-cinematic .dk-cast {
    width: 100% !important;
    max-width: 100% !important;
    box-sizing: border-box !important;
  }
  html.us-app body.ph .series-cinematic .dk-cast-row,
  html body.ph .series-cinematic .dk-cast-row {
    display: grid !important;
    grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
    gap: 18px 8px !important;
    width: 100% !important;
    max-width: 100% !important;
    justify-items: center !important;
    align-items: start !important;
    overflow: visible !important;
    padding: 4px 0 !important;
  }
  html.us-app body.ph .series-cinematic .dk-cast-row .dk-person,
  html body.ph .series-cinematic .dk-cast-row .dk-person {
    width: 100% !important;
    min-width: 0 !important;
    max-width: none !important;
    flex: none !important;
    display: flex !important;
    flex-direction: column !important;
    align-items: center !important;
    text-align: center !important;
    padding: 2px !important;
    margin: 0 !important;
  }
  html.us-app body.ph .series-cinematic .dk-cast-row .dk-person .dk-face,
  html body.ph .series-cinematic .dk-cast-row .dk-person .dk-face {
    width: 78px !important;
    height: 78px !important;
    min-width: 78px !important;
    min-height: 78px !important;
    max-width: 78px !important;
    max-height: 78px !important;
    border-radius: 50% !important;
    overflow: hidden !important;
    margin: 0 auto 8px !important;
    border: 1.5px solid rgba(234, 207, 154, 0.42) !important;
    box-shadow: 0 8px 20px -8px rgba(0, 0, 0, 0.60) !important;
  }
  html.us-app body.ph .series-cinematic .dk-cast-row .dk-person .dk-face img,
  html body.ph .series-cinematic .dk-cast-row .dk-person .dk-face img {
    width: 100% !important;
    height: 100% !important;
    object-fit: cover !important;
    object-position: center top !important;
    display: block !important;
  }
  html.us-app body.ph .series-cinematic .dk-cast-row .dk-person b,
  html body.ph .series-cinematic .dk-cast-row .dk-person b {
    width: 100% !important;
    font-size: 12.5px !important;
    font-weight: 700 !important;
    line-height: 1.25 !important;
    text-align: center !important;
    white-space: normal !important;
    overflow-wrap: anywhere !important;
    color: #fffaf0 !important;
  }
  html.us-app body.ph .series-cinematic .dk-cast-row .dk-person small,
  html body.ph .series-cinematic .dk-cast-row .dk-person small {
    width: 100% !important;
    font-size: 11px !important;
    line-height: 1.2 !important;
    text-align: center !important;
    color: rgba(244, 240, 232, 0.72) !important;
  }
}
`;
  function ensureLastV11() {
    const head = document.head || document.documentElement;
    if (!head) return;
    let el = document.getElementById("usMobFinalV11");
    if (!el) {
      el = document.createElement("style");
      el.id = "usMobFinalV11";
      el.textContent = CSS_V11;
    }
    if (head.lastElementChild !== el) head.appendChild(el);
  }
  ensureLastV11();
  document.addEventListener("DOMContentLoaded", ensureLastV11);
  window.addEventListener("load", ensureLastV11);
  setTimeout(ensureLastV11, 400);
})();

/* === v12 NETFLIX FULL-BLEED DETAIL MODE + CORS-SAFE ADAPTIVE BACKDROP TINTING === */
(function () {
  const CSS_V12 = `
/* ============================================================================
   ULTRASTALKER MOBILE v12 — NETFLIX FULL-BLEED HERO + ADAPTIVE BACKDROP COLOR
   + CLEAN MICRO-EYEBROW KICKER + LUXURY FROSTED TOPBAR SWITCHER
   ============================================================================ */
@layer cinema {
  /* A. TOP-RIGHT PORTAL SWITCHER (#dkSource) & THEME BUTTON: SLEEK FROSTED MEDALLIONS */
  html body.ph .dk-top .us-mob-theme-btn,
  html.us-app body.ph .dk-top .us-mob-theme-btn,
  html body.ph .dk-top #dkSource,
  html.us-app body.ph .dk-top #dkSource,
  html body.ph .dk-top #dkSource > button,
  html.us-app body.ph .dk-top #dkSource > button,
  html body.ph .dk-top #dkSource .dk-pick,
  html.us-app body.ph .dk-top #dkSource .dk-pick {
    width: 40px !important;
    height: 40px !important;
    min-width: 40px !important;
    min-height: 40px !important;
    padding: 0 !important;
    border-radius: 999px !important;
    background: rgba(255, 255, 255, 0.11) !important;
    background-image: none !important;
    border: 1px solid rgba(255, 255, 255, 0.22) !important;
    color: #f3dcab !important;
    -webkit-text-fill-color: #f3dcab !important;
    backdrop-filter: blur(18px) saturate(150%) !important;
    -webkit-backdrop-filter: blur(18px) saturate(150%) !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.20), 0 6px 16px -8px rgba(0, 0, 0, 0.48) !important;
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    overflow: hidden !important;
  }
  html body.ph .dk-top #dkSource > button,
  html.us-app body.ph .dk-top #dkSource > button {
    background: transparent !important;
    border: 0 !important;
    box-shadow: none !important;
    backdrop-filter: none !important;
    width: 100% !important;
    height: 100% !important;
  }
  html body.ph .dk-top #dkSource svg,
  html.us-app body.ph .dk-top #dkSource svg,
  html body.ph .dk-top .us-mob-theme-btn svg,
  html.us-app body.ph .dk-top .us-mob-theme-btn svg {
    width: 19px !important;
    height: 19px !important;
    color: #f3dcab !important;
    stroke: #f3dcab !important;
  }

  /* B. REMOVE UGLY BOX AROUND "SERIES · TMDB" / "MOVIE · TMDB" (.series-kicker) */
  html.us-app body.ph .series-cinematic .series-kicker,
  html body.ph .series-cinematic .series-kicker {
    background: transparent !important;
    background-color: transparent !important;
    background-image: none !important;
    border: 0 !important;
    box-shadow: none !important;
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    padding: 0 2px !important;
    margin: 0 auto 6px !important;
    height: auto !important;
    min-height: 0 !important;
    border-radius: 0 !important;
    color: rgba(243, 220, 171, 0.86) !important;
    -webkit-text-fill-color: rgba(243, 220, 171, 0.86) !important;
    font-size: 11px !important;
    font-weight: 800 !important;
    letter-spacing: 0.20em !important;
    text-transform: uppercase !important;
    text-shadow: 0 2px 10px rgba(0, 0, 0, 0.65) !important;
  }
  html.us-app body.ph .series-cinematic .series-kicker::before,
  html body.ph .series-cinematic .series-kicker::before {
    width: 6px !important;
    height: 6px !important;
    background: #f3dcab !important;
    box-shadow: 0 0 8px rgba(243, 220, 171, 0.7) !important;
  }

  /* C. NETFLIX FULL-BLEED EDGE-TO-EDGE BACKDROP + AUTO-HIDE/REVEAL TOPBAR ON DETAIL PAGES */
  html body.ph.us-detail-open:not(.us-detail-scrolled) .dk-top,
  html.us-app body.ph.us-detail-open:not(.us-detail-scrolled) .dk-top {
    display: none !important;
    background: transparent !important;
    background-image: none !important;
    pointer-events: none !important;
  }
  html body.ph.us-detail-open.us-detail-scrolled .dk-top,
  html.us-app body.ph.us-detail-open.us-detail-scrolled .dk-top {
    transform: translateY(0) !important;
    opacity: 1 !important;
    pointer-events: auto !important;
    background: rgba(var(--us-adapt-scrim-rgb, 11, 31, 25), 0.78) !important;
    backdrop-filter: blur(22px) saturate(150%) !important;
    -webkit-backdrop-filter: blur(22px) saturate(150%) !important;
    border-bottom: 1px solid rgba(255, 255, 255, 0.14) !important;
  }

  html body.ph.us-detail-open main.shell,
  html.us-app body.ph.us-detail-open main.shell,
  html body.ph.us-detail-open :is(#movieStage, #seasonsStage),
  html.us-app body.ph.us-detail-open :is(#movieStage, #seasonsStage) {
    padding: 0 !important;
    margin: 0 !important;
    width: 100% !important;
    max-width: 100vw !important;
    border: 0 !important;
    border-radius: 0 !important;
    background: transparent !important;
    box-shadow: none !important;
  }

  html body.ph.us-detail-open .series-cinematic,
  html.us-app body.ph.us-detail-open .series-cinematic {
    width: 100% !important;
    max-width: 100vw !important;
    margin: 0 !important;
    padding: 0 0 116px 0 !important;
    border: 0 !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    overflow-x: hidden !important;
    background: transparent !important;
  }

  html body.ph.us-detail-open .series-cinematic .series-backdrop,
  html.us-app body.ph.us-detail-open .series-cinematic .series-backdrop {
    position: absolute !important;
    top: 0 !important;
    left: 0 !important;
    right: 0 !important;
    width: 100% !important;
    height: 54vh !important;
    min-height: 360px !important;
    max-height: 480px !important;
    border-radius: 0 !important;
    object-fit: cover !important;
    object-position: center 18% !important;
    z-index: 0 !important;
  }

  html body.ph.us-detail-open .series-cinematic .series-backdrop-shade,
  html.us-app body.ph.us-detail-open .series-cinematic .series-backdrop-shade {
    position: absolute !important;
    top: 0 !important;
    left: 0 !important;
    right: 0 !important;
    width: 100% !important;
    height: calc(54vh + 40px) !important;
    min-height: 400px !important;
    max-height: 520px !important;
    border-radius: 0 !important;
    z-index: 1 !important;
    background: linear-gradient(
      180deg,
      rgba(var(--us-adapt-scrim-rgb, 10, 28, 22), 0.34) 0%,
      rgba(var(--us-adapt-scrim-rgb, 10, 28, 22), 0.08) 32%,
      rgba(var(--us-adapt-scrim-rgb, 10, 28, 22), 0.68) 72%,
      var(--us-adapt-bg, #0d241d) 96%,
      var(--us-adapt-bg, #0d241d) 100%
    ) !important;
  }

  /* Floating Frosted-Glass Back Pill over the Full-Bleed Hero */
  html body.ph.us-detail-open .series-cinematic .detail-back,
  html.us-app body.ph.us-detail-open .series-cinematic .detail-back {
    position: fixed !important;
    top: calc(env(safe-area-inset-top, 8px) + 12px) !important;
    inset-inline-start: 14px !important;
    z-index: 55 !important;
    margin: 0 !important;
    transition: opacity 0.22s ease, transform 0.22s ease !important;
  }
  html body.ph.us-detail-open.us-detail-scrolled .series-cinematic .detail-back,
  html.us-app body.ph.us-detail-open.us-detail-scrolled .series-cinematic .detail-back {
    opacity: 0 !important;
    pointer-events: none !important;
  }

  /* Clean Netflix Vertical Content Flow: Hero Backdrop -> Title -> Ratings -> Actions -> Story -> Seasons -> Cast */
  html body.ph.us-detail-open .series-cinematic .series-cinematic-content,
  html.us-app body.ph.us-detail-open .series-cinematic .series-cinematic-content {
    position: relative !important;
    z-index: 2 !important;
    display: flex !important;
    flex-direction: column !important;
    align-items: stretch !important;
    padding: clamp(290px, 43vh, 390px) 16px 0 !important;
    gap: 14px !important;
    width: 100% !important;
    box-sizing: border-box !important;
  }
  html body.ph.us-detail-open .series-cinematic .series-detail-poster,
  html.us-app body.ph.us-detail-open .series-cinematic .series-detail-poster {
    display: none !important;
  }
  html body.ph.us-detail-open .series-cinematic .series-info,
  html.us-app body.ph.us-detail-open .series-cinematic .series-info {
    order: 1 !important;
    display: flex !important;
    flex-direction: column !important;
    align-items: center !important;
    text-align: center !important;
    gap: 10px !important;
    width: 100% !important;
  }
  html body.ph.us-detail-open .series-cinematic .series-info .series-kicker { order: 1 !important; }
  html body.ph.us-detail-open .series-cinematic .series-info :is(h1, h2, .series-title, .us-logo) { order: 2 !important; }
  html body.ph.us-detail-open .series-cinematic .series-info .series-meta { order: 3 !important; justify-content: center !important; }
  html body.ph.us-detail-open .series-cinematic .series-info .detail-actions { order: 4 !important; width: 100% !important; }
  html body.ph.us-detail-open .series-cinematic .series-info .series-tagline { order: 5 !important; }
  html body.ph.us-detail-open .series-cinematic .series-info .detail-overview { order: 6 !important; width: 100% !important; text-align: start !important; }
  html body.ph.us-detail-open .series-cinematic #seriesSeasonStack,
  html.us-app body.ph.us-detail-open .series-cinematic #seriesSeasonStack {
    order: 2 !important;
    margin-top: 4px !important;
  }
  html body.ph.us-detail-open .series-cinematic .dk-cast,
  html.us-app body.ph.us-detail-open .series-cinematic .dk-cast {
    order: 3 !important;
    margin-top: 6px !important;
  }

  /* D. DYNAMIC ADAPTIVE BACKDROP COLOR TINTING ACROSS THE ENTIRE DETAIL PAGE */
  html.us-adaptive-detail,
  html.us-adaptive-detail body.ph,
  html.us-app.us-adaptive-detail body.ph {
    background: radial-gradient(ellipse 92% 52% at 50% 18%, var(--us-adapt-glow, rgba(30, 82, 66, 0.35)), transparent 74%),
                linear-gradient(180deg, var(--us-adapt-bg, #0d241d) 0%, var(--us-adapt-bg-deep, #071410) 100%) !important;
    background-color: var(--us-adapt-bg, #0d241d) !important;
    transition: background-color 0.45s ease !important;
  }
  html.us-adaptive-detail body.ph .dk-nav,
  html.us-app.us-adaptive-detail body.ph .dk-nav {
    background: rgba(var(--us-adapt-scrim-rgb, 11, 31, 25), 0.78) !important;
    border-color: rgba(255, 255, 255, 0.16) !important;
  }
}
`;
  function ensureLastV12() {
    const head = document.head || document.documentElement;
    if (!head) return;
    let el = document.getElementById("usMobFinalV12");
    if (!el) {
      el = document.createElement("style");
      el.id = "usMobFinalV12";
      el.textContent = CSS_V12;
    }
    if (head.lastElementChild !== el) head.appendChild(el);
  }
  ensureLastV12();
  document.addEventListener("DOMContentLoaded", ensureLastV12);
  window.addEventListener("load", ensureLastV12);
  setTimeout(ensureLastV12, 450);

  // --- Adaptive HSL Palette Extractor (CORS-safe via anonymous Image load) ---
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0, l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
  }
  function hslToRgb(h, s, l) {
    h /= 360; s /= 100; l /= 100;
    if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue2rgb = (t) => {
      if (t < 0) t += 1; if (t > 1) t -= 1;
      if (t < 1/6) return p + (q - p) * 6 * t;
      if (t < 1/2) return q;
      if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
      return p;
    };
    return [Math.round(hue2rgb(h + 1/3) * 255), Math.round(hue2rgb(h) * 255), Math.round(hue2rgb(h - 1/3) * 255)];
  }
  function extractPaletteFromImg(img) {
    try {
      const cv = document.createElement("canvas");
      cv.width = 36; cv.height = 20;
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
        if (max < 20 || min > 238) continue;
        const [h, s, l] = rgbToHsl(r, g, b);
        fbR += r; fbG += g; fbB += b; fbW += 1;
        if (s < 14) continue;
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
        .map((b, i) => ({ w: b.w, h: b.w ? (Math.round((Math.atan2(b.hSin, b.hCos) * 180) / Math.PI) + 360) % 360 : i * 30, s: b.w ? Math.round(b.sSum / b.w) : 0 }))
        .filter((b) => b.w > 0)
        .sort((a, b) => b.w - a.w);
      let h1 = 210, s1 = 18, h2 = 210, s2 = 20;
      if (ranked.length) {
        h1 = ranked[0].h; s1 = ranked[0].s;
        const sec = ranked.find((b) => Math.min(Math.abs(b.h - h1), 360 - Math.abs(b.h - h1)) >= 48 && b.w >= ranked[0].w * 0.22) || ranked[0];
        h2 = sec.h; s2 = sec.s;
      } else if (fbW > 0) {
        const [fh, fs] = rgbToHsl(fbR / fbW, fbG / fbW, fbB / fbW);
        h1 = h2 = fh; s1 = s2 = fs;
      } else return null;
      const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      const baseSat = s1 < 12 ? 14 : clamp(Math.round(s1 * 0.82), 38, 64);
      const deepSat = s1 < 12 ? 10 : clamp(baseSat - 6, 28, 54);
      const glowSat = s2 < 12 ? 18 : clamp(Math.round(s2 * 0.94), 46, 76);
      const scrimRgb = hslToRgb(h1, clamp(baseSat - 4, 28, 56), 11);
      return {
        bg: `hsl(${h1}, ${baseSat}%, 13%)`,
        bgDeep: `hsl(${h1}, ${deepSat}%, 7%)`,
        glow: `hsla(${h2}, ${glowSat}%, 34%, 0.52)`,
        scrimRgb: `${scrimRgb[0]}, ${scrimRgb[1]}, ${scrimRgb[2]}`,
      };
    } catch (_) { return null; }
  }

  let lastSrc = "";
  function applyMobPalette(pal) {
    const root = document.documentElement;
    if (!pal) {
      root.classList.remove("us-adaptive-detail");
      document.body.classList.remove("us-adaptive-detail");
      ["--us-adapt-bg", "--us-adapt-bg-deep", "--us-adapt-glow", "--us-adapt-scrim-rgb"].forEach((k) => root.style.removeProperty(k));
      lastSrc = "";
      return;
    }
    root.style.setProperty("--us-adapt-bg", pal.bg, "important");
    root.style.setProperty("--us-adapt-bg-deep", pal.bgDeep, "important");
    root.style.setProperty("--us-adapt-glow", pal.glow, "important");
    root.style.setProperty("--us-adapt-scrim-rgb", pal.scrimRgb, "important");
    root.classList.add("us-adaptive-detail");
    document.body.classList.add("us-adaptive-detail");
  }

  function sampleUrl(url) {
    if (!url || url === lastSrc || url.startsWith("data:") || /placeholder|poster-/.test(url)) return;
    lastSrc = url;
    const probe = new Image();
    probe.crossOrigin = "anonymous";
    probe.onload = function () {
      if (url !== lastSrc) return;
      const pal = extractPaletteFromImg(probe);
      if (pal) applyMobPalette(pal);
    };
    // Use w300 thumbnail for instant bandwidth-free color sampling on TMDB
    probe.src = url.replace(/\/t\/p\/(original|w1280|w780)\//, "/t/p/w300/");
  }

  function syncDetailState() {
    if (!document.body || !document.body.classList.contains("ph")) return;
    const ms = document.getElementById("movieStage");
    const ss = document.getElementById("seasonsStage");
    const mOpen = !!(ms && !ms.classList.contains("hidden"));
    const sOpen = !!(ss && !ss.classList.contains("hidden"));
    const open = mOpen || sOpen;
    document.body.classList.toggle("us-detail-open", open);
    if (!open) {
      document.body.classList.remove("us-detail-scrolled");
      applyMobPalette(null);
      return;
    }
    const img = document.getElementById(mOpen ? "movieBackdrop" : "seriesBackdrop");
    if (img && img.src) sampleUrl(img.src);
  }

  function onScrollCheck() {
    if (!document.body.classList.contains("us-detail-open")) return;
    const y = window.scrollY || document.documentElement.scrollTop || 0;
    document.body.classList.toggle("us-detail-scrolled", y > 130);
  }

  function bootV12() {
    syncDetailState();
    window.addEventListener("scroll", onScrollCheck, { passive: true });
    const mo = new MutationObserver(() => syncDetailState());
    ["movieStage", "seasonsStage", "movieBackdrop", "seriesBackdrop"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) mo.observe(el, { attributes: true, attributeFilter: ["class", "src", "data-backdrop-state"] });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bootV12);
  else bootV12();
})();

/* === v13 TRUE FULL-BLEED BACKDROP + STATUS BAR THEME-COLOR SYNC === */
(function () {
  const CSS_V13 = `
/* ============================================================================
   ULTRASTALKER MOBILE v13 — TRUE EDGE-TO-EDGE NETFLIX FULL-BLEED BACKDROP
   + CLEAN ADAPTIVE BOTTOM DOCK (.dk-side) + REMOVE UGLY .series-kicker BOX
   ============================================================================ */
@layer cinema {
  /* 1. HIDE UGLY THIN "SERIES · TMDB" / "MOVIE · TMDB" BAR ON MOBILE DETAIL PAGES */
  html.us-app body.ph .series-cinematic .series-kicker,
  html body.ph .series-cinematic .series-kicker {
    display: none !important;
  }

  /* 2. FIX BOTTOM FLOATING DOCK (.dk-side): ZERO EMERALD LAYER CLASH ON ADAPTIVE DETAIL PAGES */
  html.us-adaptive-detail body.ph .dk-side,
  html.us-app.us-adaptive-detail body.ph .dk-side,
  html.us-adaptive-detail body.ph .dk-side:not(#_):not(#__),
  html.us-app.us-adaptive-detail body.ph .dk-side:not(#_):not(#__) {
    background: rgba(var(--us-adapt-scrim-rgb, 12, 22, 32), 0.78) !important;
    background-color: rgba(var(--us-adapt-scrim-rgb, 12, 22, 32), 0.78) !important;
    background-image: none !important;
    border: 1px solid rgba(255, 255, 255, 0.18) !important;
    backdrop-filter: blur(22px) saturate(150%) !important;
    -webkit-backdrop-filter: blur(22px) saturate(150%) !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 14px 36px -8px rgba(0, 0, 0, 0.65) !important;
  }
  html.us-adaptive-detail body.ph .dk-side #dkNav,
  html.us-app.us-adaptive-detail body.ph .dk-side #dkNav {
    background: transparent !important;
    background-color: transparent !important;
    background-image: none !important;
    border: 0 !important;
    box-shadow: none !important;
  }

  /* 3. TRUE 100% EDGE-TO-EDGE FULL-BLEED BACKDROP (TOP 0, LEFT 0, RIGHT 0, 100vw!) */
  html body.ph.us-detail-open,
  html.us-app body.ph.us-detail-open,
  html body.ph.us-detail-open .wrap,
  html.us-app body.ph.us-detail-open .wrap,
  html body.ph.us-detail-open .wrap:has(> .dk-top),
  html.us-app body.ph.us-detail-open .wrap:has(> .dk-top),
  html body.ph.us-detail-open .wrap:has(> .dk-top):not(#_),
  html.us-app body.ph.us-detail-open .wrap:has(> .dk-top):not(#_),
  html body.ph.us-detail-open main.shell,
  html.us-app body.ph.us-detail-open main.shell,
  html body.ph.us-detail-open :is(#movieStage, #seasonsStage),
  html.us-app body.ph.us-detail-open :is(#movieStage, #seasonsStage) {
    padding: 0 !important;
    padding-top: 0 !important;
    padding-left: 0 !important;
    padding-right: 0 !important;
    margin: 0 !important;
    width: 100% !important;
    max-width: 100vw !important;
    border: 0 !important;
    border-radius: 0 !important;
    box-shadow: none !important;
  }

  html body.ph.us-detail-open .series-cinematic,
  html.us-app body.ph.us-detail-open .series-cinematic {
    position: relative !important;
    width: 100vw !important;
    max-width: 100vw !important;
    margin: 0 !important;
    padding: 0 0 120px 0 !important;
    border: 0 !important;
    border-radius: 0 !important;
    overflow-x: hidden !important;
  }

  html body.ph.us-detail-open .series-cinematic .series-backdrop,
  html.us-app body.ph.us-detail-open .series-cinematic .series-backdrop {
    position: absolute !important;
    top: 0 !important;
    left: 0 !important;
    right: 0 !important;
    inset-inline: 0 !important;
    width: 100vw !important;
    max-width: 100vw !important;
    height: 64vh !important;
    min-height: 430px !important;
    max-height: 560px !important;
    margin: 0 !important;
    padding: 0 !important;
    border: 0 !important;
    border-radius: 0 !important;
    object-fit: cover !important;
    object-position: center top !important;
    z-index: 0 !important;
  }

  html body.ph.us-detail-open .series-cinematic .series-backdrop-shade,
  html.us-app body.ph.us-detail-open .series-cinematic .series-backdrop-shade {
    position: absolute !important;
    top: 0 !important;
    left: 0 !important;
    right: 0 !important;
    inset-inline: 0 !important;
    width: 100vw !important;
    max-width: 100vw !important;
    height: calc(64vh + 48px) !important;
    min-height: 478px !important;
    max-height: 608px !important;
    margin: 0 !important;
    border-radius: 0 !important;
    z-index: 1 !important;
    background: linear-gradient(
      180deg,
      rgba(var(--us-adapt-scrim-rgb, 10, 28, 22), 0.30) 0%,
      rgba(var(--us-adapt-scrim-rgb, 10, 28, 22), 0.04) 28%,
      rgba(var(--us-adapt-scrim-rgb, 10, 28, 22), 0.62) 72%,
      var(--us-adapt-bg, #0d241d) 94%,
      var(--us-adapt-bg, #0d241d) 100%
    ) !important;
  }

  html body.ph.us-detail-open .series-cinematic .series-cinematic-content,
  html.us-app body.ph.us-detail-open .series-cinematic .series-cinematic-content {
    padding: clamp(325px, 46vh, 430px) 16px 0 !important;
  }
}
`;
  function ensureLastV13() {
    const head = document.head || document.documentElement;
    if (!head) return;
    let el = document.getElementById("usMobFinalV13");
    if (!el) {
      el = document.createElement("style");
      el.id = "usMobFinalV13";
      el.textContent = CSS_V13;
    }
    if (head.lastElementChild !== el) head.appendChild(el);
  }
  ensureLastV13();
  document.addEventListener("DOMContentLoaded", ensureLastV13);
  window.addEventListener("load", ensureLastV13);
  setTimeout(ensureLastV13, 500);

  /* v24: old v13 syncStatusBarColor disabled — handled by single authoritative chromeMo */
})();

/* === v14 ZERO-GAP FULL-BLEED + CLEAN PORTAL SWITCHER INJECTOR === */
(function () {
  const CSS_V14 = `
/* ============================================================================
   ULTRASTALKER MOBILE v14 — ZERO-GAP TRUE FULL-BLEED BACKDROP (KILLS .inner PADDING!)
   + ZERO RIGHT-EDGE OVERFLOW (100% NOT 100vw!) + CRISP TOP-RIGHT PORTAL SWITCHER
   ============================================================================ */
@layer cinema {
  /* 1. FIX TOP-RIGHT PORTAL SWITCHER (#dkSource): HIDE <select> TEXT OVERLAPPING ↑↓ ICON! */
  html body.ph .dk-top #dkSource,
  html.us-app body.ph .dk-top #dkSource {
    position: relative !important;
    width: 40px !important;
    height: 40px !important;
    min-width: 40px !important;
    min-height: 40px !important;
    padding: 0 !important;
    border-radius: 999px !important;
    background: rgba(255, 255, 255, 0.11) !important;
    background-image: none !important;
    border: 1px solid rgba(255, 255, 255, 0.22) !important;
    backdrop-filter: blur(18px) saturate(150%) !important;
    -webkit-backdrop-filter: blur(18px) saturate(150%) !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.20), 0 6px 16px -8px rgba(0, 0, 0, 0.48) !important;
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    overflow: hidden !important;
  }
  html body.ph .dk-top #dkSource .dk-label,
  html body.ph .dk-top #dkSource .source-field-head,
  html body.ph .dk-top #dkSource #sourceKindBadge,
  html.us-app body.ph .dk-top #dkSource .dk-label,
  html.us-app body.ph .dk-top #dkSource .source-field-head,
  html.us-app body.ph .dk-top #dkSource #sourceKindBadge {
    display: none !important;
  }
  html body.ph .dk-top #dkSource .source-field,
  html body.ph .dk-top #dkSource .source-select-wrap,
  html.us-app body.ph .dk-top #dkSource .source-field,
  html.us-app body.ph .dk-top #dkSource .source-select-wrap {
    position: relative !important;
    width: 40px !important;
    height: 40px !important;
    margin: 0 !important;
    padding: 0 !important;
    border: 0 !important;
    background: transparent !important;
    box-shadow: none !important;
    display: flex !important;
    align-items: center !important;
    justify-content: center !important;
  }
  html body.ph .dk-top #dkSource select,
  html body.ph .dk-top #dkSource #browseAccount,
  html.us-app body.ph .dk-top #dkSource select,
  html.us-app body.ph .dk-top #dkSource #browseAccount {
    position: absolute !important;
    inset: 0 !important;
    width: 100% !important;
    height: 100% !important;
    opacity: 0 !important;
    color: transparent !important;
    -webkit-text-fill-color: transparent !important;
    font-size: 0 !important;
    border: 0 !important;
    background: transparent !important;
    cursor: pointer !important;
    z-index: 5 !important;
  }
  html body.ph .dk-top #dkSource .source-chevron,
  html.us-app body.ph .dk-top #dkSource .source-chevron {
    position: relative !important;
    inset: auto !important;
    right: auto !important;
    top: auto !important;
    transform: none !important;
    width: 20px !important;
    height: 20px !important;
    display: flex !important;
    align-items: center !important;
    justify-content: center !important;
    pointer-events: none !important;
    color: #f3dcab !important;
  }
  html body.ph .dk-top #dkSource .source-chevron svg,
  html.us-app body.ph .dk-top #dkSource .source-chevron svg {
    width: 18px !important;
    height: 18px !important;
    stroke: #f3dcab !important;
    stroke-width: 2.2 !important;
    fill: none !important;
  }

  /* 2. ZERO OUT EVERY ANCESTOR (INCLUDING main.shell > .inner!) SO BACKDROP IS TRUE EDGE-TO-EDGE
        AND ZERO CONTENT EVER CLIPS OFF THE RIGHT SIDE! */
  html body.ph.us-detail-open,
  html.us-app body.ph.us-detail-open,
  html body.ph.us-detail-open .wrap,
  html.us-app body.ph.us-detail-open .wrap,
  html body.ph.us-detail-open main.shell,
  html.us-app body.ph.us-detail-open main.shell,
  html body.ph.us-detail-open main.shell > .inner,
  html.us-app body.ph.us-detail-open main.shell > .inner,
  html body.ph.us-detail-open :is(#movieStage, #seasonsStage),
  html.us-app body.ph.us-detail-open :is(#movieStage, #seasonsStage) {
    padding: 0 !important;
    margin: 0 !important;
    width: 100% !important;
    max-width: 100% !important;
    min-width: 0 !important;
    border: 0 !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    box-sizing: border-box !important;
    overflow-x: hidden !important;
  }

  html body.ph.us-detail-open .series-cinematic,
  html.us-app body.ph.us-detail-open .series-cinematic {
    position: relative !important;
    width: 100% !important;
    max-width: 100% !important;
    min-width: 0 !important;
    margin: 0 !important;
    padding: 0 0 120px 0 !important;
    border: 0 !important;
    border-radius: 0 !important;
    box-sizing: border-box !important;
    overflow-x: hidden !important;
  }

  /* 3. HERO BACKDROP: TRUE 0px TOP / LEFT / RIGHT FULL-BLEED STAR OF THE PAGE */
  html body.ph.us-detail-open .series-cinematic .series-backdrop,
  html.us-app body.ph.us-detail-open .series-cinematic .series-backdrop {
    position: absolute !important;
    top: 0 !important;
    left: 0 !important;
    right: 0 !important;
    inset-inline: 0 !important;
    width: 100% !important;
    max-width: 100% !important;
    height: 62vh !important;
    min-height: 430px !important;
    max-height: 550px !important;
    margin: 0 !important;
    padding: 0 !important;
    border: 0 !important;
    border-radius: 0 !important;
    object-fit: cover !important;
    object-position: center 15% !important;
    z-index: 0 !important;
  }

  html body.ph.us-detail-open .series-cinematic .series-backdrop-shade,
  html.us-app body.ph.us-detail-open .series-cinematic .series-backdrop-shade {
    position: absolute !important;
    top: 0 !important;
    left: 0 !important;
    right: 0 !important;
    inset-inline: 0 !important;
    width: 100% !important;
    max-width: 100% !important;
    height: calc(62vh + 48px) !important;
    min-height: 478px !important;
    max-height: 598px !important;
    margin: 0 !important;
    border-radius: 0 !important;
    z-index: 1 !important;
    background: linear-gradient(
      180deg,
      rgba(var(--us-adapt-scrim-rgb, 10, 28, 22), 0.24) 0%,
      rgba(var(--us-adapt-scrim-rgb, 10, 28, 22), 0.02) 28%,
      rgba(var(--us-adapt-scrim-rgb, 10, 28, 22), 0.56) 68%,
      var(--us-adapt-bg, #0d241d) 93%,
      var(--us-adapt-bg, #0d241d) 100%
    ) !important;
  }

  /* 4. SYMMETRIC 16px CONTENT CONTAINER — ZERO RIGHT-EDGE CLIPPING ON BUTTONS/CARDS! */
  html body.ph.us-detail-open .series-cinematic .series-cinematic-content,
  html.us-app body.ph.us-detail-open .series-cinematic .series-cinematic-content {
    width: 100% !important;
    max-width: 100% !important;
    min-width: 0 !important;
    padding: clamp(330px, 46vh, 430px) 16px 0 !important;
    margin: 0 !important;
    box-sizing: border-box !important;
  }
  html body.ph.us-detail-open .series-cinematic .detail-actions,
  html.us-app body.ph.us-detail-open .series-cinematic .detail-actions {
    width: 100% !important;
    max-width: 100% !important;
    box-sizing: border-box !important;
  }
  html body.ph.us-detail-open .series-cinematic .detail-actions > *,
  html.us-app body.ph.us-detail-open .series-cinematic .detail-actions > * {
    min-width: 0 !important;
    max-width: 100% !important;
    box-sizing: border-box !important;
  }
}
`;
  function ensureLastV14() {
    const head = document.head || document.documentElement;
    if (!head) return;
    let el = document.getElementById("usMobFinalV14");
    if (!el) {
      el = document.createElement("style");
      el.id = "usMobFinalV14";
      el.textContent = CSS_V14;
    }
    if (head.lastElementChild !== el) head.appendChild(el);
  }
  ensureLastV14();
  document.addEventListener("DOMContentLoaded", ensureLastV14);
  window.addEventListener("load", ensureLastV14);
  setTimeout(ensureLastV14, 550);
})();

/* === v15 SERVERS STUDIO + API KEYS + MOBILE VIDEO PLAYER INJECTOR === */
(function () {
  const CSS_V15 = `
/* ============================================================================
   ULTRASTALKER MOBILE v15 — SERVERS STUDIO (sources.html) + API KEYS + VIDEO PLAYER
   100% MOBILE-RESPONSIVE OVERFLOW & CLIPPING FIXES (Zero PC Impact)
   ============================================================================ */
@layer cinema {
  /* 1. SERVERS STUDIO GLOBAL CONTAINER: ZERO HORIZONTAL OVERFLOW + BOTTOM DOCK CLEARANCE */
  html body.ph #usSrv,
  html.us-app body.ph #usSrv,
  html body.ph #usSrv .us-srv-grid,
  html.us-app body.ph #usSrv .us-srv-grid,
  html body.ph #usSrv .us-srv-main,
  html.us-app body.ph #usSrv .us-srv-main,
  html body.ph #usSrv .us-srv-hero,
  html.us-app body.ph #usSrv .us-srv-hero,
  html body.ph #usSrv .us-srv-sec,
  html.us-app body.ph #usSrv .us-srv-sec {
    width: 100% !important;
    max-width: 100% !important;
    min-width: 0 !important;
    box-sizing: border-box !important;
    overflow-x: hidden !important;
  }
  html body.ph #usSrv,
  html.us-app body.ph #usSrv {
    padding-bottom: 128px !important;
  }
  html body.ph #usSrv .us-srv-grid,
  html.us-app body.ph #usSrv .us-srv-grid {
    display: flex !important;
    flex-direction: column !important;
    gap: 14px !important;
  }

  /* 2. SERVERS STUDIO HERO (.us-srv-brandrow): CLEAN CENTERED STACK (Fixes cut-off "Your") */
  html body.ph #usSrv .us-srv-brandrow,
  html.us-app body.ph #usSrv .us-srv-brandrow {
    display: flex !important;
    flex-direction: column !important;
    align-items: center !important;
    text-align: center !important;
    gap: 12px !important;
    width: 100% !important;
  }
  html body.ph #usSrv .us-srv-logo,
  html.us-app body.ph #usSrv .us-srv-logo {
    height: 60px !important;
    width: auto !important;
    max-width: 210px !important;
    margin: 0 auto !important;
  }
  html body.ph #usSrv .us-srv-headtxt,
  html.us-app body.ph #usSrv .us-srv-headtxt {
    width: 100% !important;
    min-width: 0 !important;
    border: 0 !important;
    padding: 0 !important;
    margin: 0 !important;
    display: flex !important;
    flex-direction: column !important;
    align-items: center !important;
    text-align: center !important;
  }
  html body.ph #usSrv .us-srv-headtxt h1,
  html.us-app body.ph #usSrv .us-srv-headtxt h1 {
    font-size: 24px !important;
    line-height: 1.2 !important;
    white-space: normal !important;
    word-break: break-word !important;
    max-width: 100% !important;
  }
  html body.ph #usSrv .us-srv-headtxt p,
  html.us-app body.ph #usSrv .us-srv-headtxt p {
    font-size: 13.5px !important;
    line-height: 1.45 !important;
    max-width: 100% !important;
  }
  html body.ph #usSrv .us-srv-stats,
  html.us-app body.ph #usSrv .us-srv-stats {
    width: 100% !important;
    max-width: 100% !important;
    box-sizing: border-box !important;
    display: grid !important;
    grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
  }

  /* 3. SERVERS STUDIO NAV TABS (.us-srv-nav): CLEAN 2-COL GRID — ZERO OVERLAPPING ICONS! */
  html body.ph #usSrv .us-srv-nav,
  html.us-app body.ph #usSrv .us-srv-nav {
    position: static !important;
    display: grid !important;
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
    gap: 8px !important;
    padding: 10px !important;
    width: 100% !important;
    max-width: 100% !important;
    box-sizing: border-box !important;
  }
  html body.ph #usSrv .us-srv-nav a,
  html.us-app body.ph #usSrv .us-srv-nav a {
    width: 100% !important;
    min-width: 0 !important;
    max-width: 100% !important;
    box-sizing: border-box !important;
    overflow: hidden !important;
    padding: 10px 9px !important;
    gap: 8px !important;
    border-radius: 14px !important;
    display: flex !important;
    align-items: center !important;
    justify-content: flex-start !important;
  }
  html body.ph #usSrv .us-srv-nav a i,
  html.us-app body.ph #usSrv .us-srv-nav a i {
    width: 30px !important;
    height: 30px !important;
    min-width: 30px !important;
    flex: 0 0 30px !important;
    border-radius: 9px !important;
  }
  html body.ph #usSrv .us-srv-nav a i svg,
  html.us-app body.ph #usSrv .us-srv-nav a i svg {
    width: 16px !important;
    height: 16px !important;
  }
  html body.ph #usSrv .us-srv-nav a :is(b, span, strong),
  html.us-app body.ph #usSrv .us-srv-nav a :is(b, span, strong) {
    min-width: 0 !important;
    flex: 1 1 auto !important;
    font-size: 12.5px !important;
    line-height: 1.2 !important;
    white-space: nowrap !important;
    overflow: hidden !important;
    text-overflow: ellipsis !important;
  }

  /* 4. MANAGE SERVERS (#managerPanel) & ALL SECTION PANELS: ZERO RIGHT-EDGE CLIPPING! */
  html body.ph #usSrv :is(#connectionPanel, #managerPanel, #importPanel, #backupPanel, #keysPanel),
  html.us-app body.ph #usSrv :is(#connectionPanel, #managerPanel, #importPanel, #backupPanel, #keysPanel) {
    padding: 14px !important;
    width: 100% !important;
    max-width: 100% !important;
    min-width: 0 !important;
    box-sizing: border-box !important;
    overflow-x: hidden !important;
  }
  html body.ph #usSrv :is(#managerPanel, #keysPanel) *,
  html.us-app body.ph #usSrv :is(#managerPanel, #keysPanel) * {
    max-width: 100% !important;
    box-sizing: border-box !important;
  }
  html body.ph #managerPanel .connection-tabs.source-group-tabs,
  html.us-app body.ph #managerPanel .connection-tabs.source-group-tabs {
    display: grid !important;
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
    gap: 6px !important;
    width: 100% !important;
    padding: 4px !important;
  }
  html body.ph #managerPanel .connection-tabs .connection-tab,
  html.us-app body.ph #managerPanel .connection-tabs .connection-tab {
    width: 100% !important;
    min-width: 0 !important;
    padding: 8px 6px !important;
    font-size: 12.5px !important;
    justify-content: center !important;
  }
  html body.ph #managerPanel .us-mgr-wrap,
  html.us-app body.ph #managerPanel .us-mgr-wrap,
  html body.ph #managerPanel .us-mgr-grid,
  html.us-app body.ph #managerPanel .us-mgr-grid,
  html body.ph #managerPanel .manager-grid,
  html.us-app body.ph #managerPanel .manager-grid {
    display: grid !important;
    grid-template-columns: minmax(0, 1fr) !important;
    gap: 12px !important;
    width: 100% !important;
    min-width: 0 !important;
  }
  html body.ph #managerPanel :is(.us-mgr-list, .us-mgr-pane, .us-mgr-empty, .us-mgr-row, .us-mgr-search, input, select),
  html.us-app body.ph #managerPanel :is(.us-mgr-list, .us-mgr-pane, .us-mgr-empty, .us-mgr-row, .us-mgr-search, input, select) {
    width: 100% !important;
    min-width: 0 !important;
    max-width: 100% !important;
  }

  /* 5. API KEYS (#keysPanel, .us-rkeys-*): 1-COL FULL-FIT CARDS — ZERO RIGHT OVERFLOW! */
  html body.ph :is(#keysPanel, .us-rkeys-card),
  html.us-app body.ph :is(#keysPanel, .us-rkeys-card) {
    width: 100% !important;
    max-width: 100% !important;
    min-width: 0 !important;
    padding: 14px !important;
    overflow: hidden !important;
  }
  html body.ph .us-rkeys-grid,
  html.us-app body.ph .us-rkeys-grid,
  html body.ph .us-rkeys-list,
  html.us-app body.ph .us-rkeys-list {
    display: grid !important;
    grid-template-columns: minmax(0, 1fr) !important;
    gap: 12px !important;
    width: 100% !important;
    min-width: 0 !important;
  }
  html body.ph .us-rkeys-item,
  html.us-app body.ph .us-rkeys-item {
    width: 100% !important;
    min-width: 0 !important;
    max-width: 100% !important;
    padding: 13px !important;
    overflow: hidden !important;
  }
  html body.ph .us-rkeys-top,
  html.us-app body.ph .us-rkeys-top,
  html body.ph .us-rkeys-input-row,
  html.us-app body.ph .us-rkeys-input-row,
  html body.ph .us-rkeys-row,
  html.us-app body.ph .us-rkeys-row {
    display: flex !important;
    align-items: center !important;
    justify-content: space-between !important;
    gap: 8px !important;
    width: 100% !important;
    min-width: 0 !important;
  }
  html body.ph .us-rkeys-item input,
  html.us-app body.ph .us-rkeys-item input {
    flex: 1 1 0 !important;
    min-width: 0 !important;
    width: 100% !important;
    max-width: 100% !important;
    font-size: 13px !important;
    padding: 10px 11px !important;
  }
  html body.ph .us-rkeys-item button,
  html.us-app body.ph .us-rkeys-item button {
    flex: 0 0 auto !important;
  }
  html body.ph .us-rkeys-save-bar,
  html.us-app body.ph .us-rkeys-save-bar {
    width: 100% !important;
    margin-top: 14px !important;
    margin-bottom: 12px !important;
  }
  html body.ph .us-rkeys-save,
  html.us-app body.ph .us-rkeys-save {
    width: 100% !important;
  }

  /* 6. MOBILE VIDEO PLAYER (.usp): CLEAN FRAME + ALL CONTROLS FIT INSIDE 390px WITH ZERO CLIPPING! */
  html body.ph .usp,
  html.us-app body.ph .usp {
    padding: 8px !important;
    box-sizing: border-box !important;
  }
  html body.ph .usp .usp-card,
  html.us-app body.ph .usp .usp-card {
    width: 100% !important;
    max-width: 100% !important;
    border-radius: 18px !important;
    overflow: hidden !important;
    box-sizing: border-box !important;
    border: 1px solid rgba(234, 207, 154, 0.36) !important;
  }
  html body.ph .usp .usp-head,
  html.us-app body.ph .usp .usp-head {
    padding: 10px 12px !important;
    gap: 8px !important;
    width: 100% !important;
    box-sizing: border-box !important;
  }
  html body.ph .usp .usp-head .usp-title,
  html.us-app body.ph .usp .usp-head .usp-title {
    min-width: 0 !important;
    flex: 1 1 auto !important;
    overflow: hidden !important;
  }
  html body.ph .usp .usp-btn.copy-link,
  html.us-app body.ph .usp .usp-btn.copy-link {
    padding: 0 10px !important;
    height: 34px !important;
    font-size: 12px !important;
    flex-shrink: 0 !important;
    white-space: nowrap !important;
  }
  html body.ph .usp .usp-bar,
  html.us-app body.ph .usp .usp-bar {
    padding: 8px 10px !important;
    gap: 6px !important;
    width: 100% !important;
    max-width: 100% !important;
    box-sizing: border-box !important;
    display: flex !important;
    align-items: center !important;
    justify-content: space-between !important;
    flex-wrap: nowrap !important;
    overflow: hidden !important;
  }
  html body.ph .usp .usp-bar .usp-row,
  html.us-app body.ph .usp .usp-bar .usp-row {
    width: 100% !important;
    min-width: 0 !important;
    gap: 5px !important;
    flex-wrap: nowrap !important;
  }
  html body.ph .usp .usp-bar .usp-play,
  html.us-app body.ph .usp .usp-bar .usp-play {
    width: 38px !important;
    height: 38px !important;
    min-width: 38px !important;
    flex-shrink: 0 !important;
  }
  html body.ph .usp .usp-bar .usp-ic,
  html.us-app body.ph .usp .usp-bar .usp-ic {
    width: 32px !important;
    height: 32px !important;
    min-width: 32px !important;
    padding: 0 !important;
    flex-shrink: 0 !important;
  }
  html body.ph .usp .usp-bar :is(.usp-live, .usp-badge, .usp-pill, .usp-engine, .usp-qual),
  html.us-app body.ph .usp .usp-bar :is(.usp-live, .usp-badge, .usp-pill, .usp-engine, .usp-qual) {
    padding: 3px 8px !important;
    height: 26px !important;
    font-size: 10.5px !important;
    flex-shrink: 0 !important;
    white-space: nowrap !important;
  }
  html body.ph .usp .usp-bar .usp-vol,
  html.us-app body.ph .usp .usp-bar .usp-vol {
    display: none !important;
  }
}
`;
  function ensureLastV15() {
    const head = document.head || document.documentElement;
    if (!head) return;
    let el = document.getElementById("usMobFinalV15");
    if (!el) {
      el = document.createElement("style");
      el.id = "usMobFinalV15";
      el.textContent = CSS_V15;
    }
    if (head.lastElementChild !== el) head.appendChild(el);
  }
  ensureLastV15();
  document.addEventListener("DOMContentLoaded", ensureLastV15);
  window.addEventListener("load", ensureLastV15);
  setTimeout(ensureLastV15, 600);
})();

/* === v16 dialog.usi POLISH + iOS SAFARI SCROLL-UNLOCK WATCHDOG === */
(function () {
  const CSS_V16 = `
/* ============================================================================
   ULTRASTALKER MOBILE v16 — dialog.usi FULL-WIDTH BACKDROP + 3-COL CLEAN CAST
   + iOS SAFARI PERMANENT SCROLL-FREEZE FIX (overflow-x: clip, NEVER hidden on html/body!)
   ============================================================================ */
@layer cinema {
  /* 1. iOS SAFARI SCROLL-FREEZE PERMANENT FIX:
        Never use overflow-x: hidden on html/body (triggers WebKit touch scroll lock!).
        Use overflow-x: clip + explicit overflow-y: auto + touch-action: pan-y! */
  html:has(body.ph),
  html body.ph,
  html.us-app body.ph,
  html body.ph.us-detail-open,
  html.us-app body.ph.us-detail-open,
  html body.ph.us-detail-open .wrap,
  html.us-app body.ph.us-detail-open .wrap,
  html body.ph.us-detail-open main.shell,
  html.us-app body.ph.us-detail-open main.shell,
  html body.ph.us-detail-open main.shell > .inner,
  html.us-app body.ph.us-detail-open main.shell > .inner {
    overflow-x: clip !important;
    overflow-y: visible !important;
    touch-action: pan-y !important;
  }
  html:has(body.ph) {
    overflow-y: auto !important;
    -webkit-overflow-scrolling: touch !important;
  }

  /* 2. INFO MODAL (dialog.usi): FULL-WIDTH EDGE-TO-EDGE BACKDROP (ZERO TOP GAP!) */
  html body.ph dialog.usi,
  html.us-app body.ph dialog.usi,
  html.us-app body.ph dialog.usi:not(#_):not(#__) {
    width: 95vw !important;
    max-width: 95vw !important;
    max-height: 88dvh !important;
    border-radius: 22px !important;
    padding: 0 !important;
    overflow: hidden !important;
  }
  html body.ph dialog.usi .usi-in,
  html.us-app body.ph dialog.usi .usi-in {
    position: relative !important;
    max-height: 88dvh !important;
    overflow-y: auto !important;
    overflow-x: hidden !important;
    -webkit-overflow-scrolling: touch !important;
    overscroll-behavior: contain !important;
    padding: 0 !important;
  }
  html body.ph dialog.usi .usi-bg,
  html.us-app body.ph dialog.usi .usi-bg {
    position: absolute !important;
    top: 0 !important;
    left: 0 !important;
    right: 0 !important;
    bottom: auto !important;
    width: 100% !important;
    height: 275px !important;
    margin: 0 !important;
    padding: 0 !important;
    border-radius: 22px 22px 0 0 !important;
    background-size: cover !important;
    background-position: center 22% !important;
    background-repeat: no-repeat !important;
    opacity: 0.78 !important;
  }
  html body.ph dialog.usi .usi-bg::after,
  html.us-app body.ph dialog.usi .usi-bg::after {
    content: "" !important;
    position: absolute !important;
    inset: 0 !important;
    background: linear-gradient(
      180deg,
      rgba(0, 0, 0, 0.14) 0%,
      rgba(0, 0, 0, 0.08) 38%,
      rgba(12, 18, 16, 0.72) 78%,
      var(--us-dialog-bg, #0d2a22) 100%
    ) !important;
  }
  html body.ph dialog.usi .usi-top,
  html.us-app body.ph dialog.usi .usi-top {
    display: flex !important;
    flex-direction: column !important;
    gap: 14px !important;
    padding: 175px 18px 14px !important;
    width: 100% !important;
    box-sizing: border-box !important;
  }
  html body.ph dialog.usi .usi-x,
  html.us-app body.ph dialog.usi .usi-x {
    position: fixed !important;
    top: calc(6dvh + 12px) !important;
    inset-inline-end: calc(2.5vw + 12px) !important;
    z-index: 20 !important;
  }

  /* 3. INFO MODAL FACTS GRID: CLEAN 2 COLUMNS (Fixes "Decembe / r 2026" word wrap!) */
  html body.ph dialog.usi .usi-facts,
  html.us-app body.ph dialog.usi .usi-facts {
    display: grid !important;
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
    gap: 12px 14px !important;
    padding: 16px !important;
    margin-top: 10px !important;
    width: 100% !important;
    box-sizing: border-box !important;
  }
  html body.ph dialog.usi .usi-facts dd,
  html.us-app body.ph dialog.usi .usi-facts dd {
    word-break: normal !important;
    overflow-wrap: break-word !important;
    font-size: 13.5px !important;
  }

  /* 4. INFO MODAL CAST (.usi-people): CLEAN 3-COLUMN GRID — ZERO OVERLAPPING FACES! */
  html body.ph dialog.usi .usi-cast,
  html.us-app body.ph dialog.usi .usi-cast {
    padding: 10px 16px 28px !important;
    width: 100% !important;
    box-sizing: border-box !important;
  }
  html body.ph dialog.usi .usi-people,
  html.us-app body.ph dialog.usi .usi-people {
    display: grid !important;
    grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
    gap: 16px 10px !important;
    width: 100% !important;
    overflow: visible !important;
    justify-items: center !important;
    align-items: start !important;
    padding: 4px 0 !important;
  }
  html body.ph dialog.usi .usi-people > *,
  html.us-app body.ph dialog.usi .usi-people > * {
    width: 100% !important;
    min-width: 0 !important;
    max-width: none !important;
    flex: none !important;
    margin: 0 !important;
    display: flex !important;
    flex-direction: column !important;
    align-items: center !important;
    text-align: center !important;
  }
  html body.ph dialog.usi .usi-people > * > :first-child,
  html.us-app body.ph dialog.usi .usi-people > * > :first-child {
    width: 74px !important;
    height: 74px !important;
    min-width: 74px !important;
    min-height: 74px !important;
    max-width: 74px !important;
    max-height: 74px !important;
    margin: 0 auto 8px !important;
    border-radius: 50% !important;
    overflow: hidden !important;
    flex-shrink: 0 !important;
  }
  html body.ph dialog.usi .usi-people > * > :first-child img,
  html.us-app body.ph dialog.usi .usi-people > * > :first-child img {
    width: 100% !important;
    height: 100% !important;
    object-fit: cover !important;
    object-position: center top !important;
    display: block !important;
  }
  html body.ph dialog.usi .usi-people :is(b, strong, span, small, div),
  html.us-app body.ph dialog.usi .usi-people :is(b, strong, span, small, div) {
    max-width: 100% !important;
    white-space: normal !important;
    overflow-wrap: break-word !important;
    word-break: normal !important;
    text-align: center !important;
  }
}
`;
  function ensureLastV16() {
    const head = document.head || document.documentElement;
    if (!head) return;
    let el = document.getElementById("usMobFinalV16");
    if (!el) {
      el = document.createElement("style");
      el.id = "usMobFinalV16";
      el.textContent = CSS_V16;
    }
    if (head.lastElementChild !== el) head.appendChild(el);
  }
  ensureLastV16();
  document.addEventListener("DOMContentLoaded", ensureLastV16);
  window.addEventListener("load", ensureLastV16);
  setTimeout(ensureLastV16, 650);

  // iOS Safari Scroll-Unlock Watchdog: clears any stuck modal scroll lock immediately
  function unlockScrollIfIdle() {
    if (!document.body || !document.body.classList.contains("ph")) return;
    const anyDialog = document.querySelector("dialog[open]");
    const anyPlayer = document.querySelector(".usp.on, .usp.open");
    if (anyDialog || anyPlayer) return;
    const root = document.documentElement;
    if (root.style.overflow === "hidden") root.style.overflow = "";
    if (root.style.position === "fixed") root.style.position = "";
    if (document.body.style.overflow === "hidden") document.body.style.overflow = "";
    if (document.body.style.position === "fixed") document.body.style.position = "";
    root.classList.remove("us-mini");
    document.body.classList.remove("us-mini");
  }
  document.addEventListener("close", unlockScrollIfIdle, true);
  document.addEventListener("cancel", unlockScrollIfIdle, true);
  document.addEventListener("touchstart", unlockScrollIfIdle, { passive: true });
  window.addEventListener("hashchange", unlockScrollIfIdle);
})();

/* === v17 2-COL EPISODES + CHAMPAGNE TITLES + ACCURATE BACKDROP COLOR SAMPLER === */
(function () {
  const CSS_V17 = `
/* ============================================================================
   ULTRASTALKER MOBILE v17 — 2-COLUMN COMPACT EPISODES + TRANSPARENT ADAPTIVE
   EPISODE CONTAINER + CLEAN CHAMPAGNE-GOLD FULL-WIDTH POSTER TITLES (NO STAR!)
   ============================================================================ */
@layer cinema {
  /* 1. EPISODES CONTAINER: TRANSPARENT FROSTED GLASS THAT ADOPTS BACKDROP COLOR (NO GREEN BOX!) */
  html.us-app body.ph #seasonsStage #seriesOverview.episodes-mode,
  html body.ph #seasonsStage #seriesOverview.episodes-mode {
    background: rgba(255, 255, 255, 0.06) !important;
    background-color: rgba(255, 255, 255, 0.06) !important;
    background-image: none !important;
    border: 1px solid rgba(255, 255, 255, 0.14) !important;
    border-radius: 20px !important;
    padding: 12px 11px 14px !important;
    backdrop-filter: blur(16px) saturate(140%) !important;
    -webkit-backdrop-filter: blur(16px) saturate(140%) !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12) !important;
  }

  /* 2. EPISODES GRID: COMPACT 2-COLUMN SIDE-BY-SIDE CINEMA CARDS */
  html.us-app body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episodes-grid,
  html body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episodes-grid {
    display: grid !important;
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
    gap: 10px !important;
    width: 100% !important;
    justify-items: stretch !important;
    align-items: stretch !important;
  }
  html.us-app body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode,
  html body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode {
    width: 100% !important;
    min-width: 0 !important;
    max-width: 100% !important;
    aspect-ratio: 16 / 10 !important;
    height: auto !important;
    min-height: 112px !important;
    padding: 8px 9px !important;
    border-radius: 14px !important;
    gap: 2px !important;
  }
  html.us-app body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode .dk-ep-n,
  html body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode .dk-ep-n {
    font-size: 26px !important;
    top: 4px !important;
    inset-inline-end: 7px !important;
  }
  html.us-app body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode .dk-ep-name,
  html body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode .dk-ep-name,
  html.us-app body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode strong,
  html body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode strong {
    font-size: 12px !important;
    line-height: 1.24 !important;
    display: -webkit-box !important;
    -webkit-line-clamp: 2 !important;
    -webkit-box-orient: vertical !important;
    white-space: normal !important;
    overflow: hidden !important;
  }
  html.us-app body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode .dk-ep-sub,
  html body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode .dk-ep-sub {
    font-size: 10px !important;
    gap: 4px !important;
  }
  html.us-app body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode .dk-ep-sub small,
  html body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode .dk-ep-sub small {
    font-size: 10px !important;
  }

  /* 3. MOVIES & SERIES POSTER CARDS: REMOVE FAVORITE STAR + FULL-WIDTH GLEAMING CHAMPAGNE GOLD TITLE */
  html.us-app body.ph .poster-card .favorite-action,
  html body.ph .poster-card .favorite-action {
    display: none !important;
  }
  html.us-app body.ph .poster-card .poster-copy,
  html body.ph .poster-card .poster-copy {
    display: flex !important;
    flex-direction: column !important;
    align-items: center !important;
    justify-content: center !important;
    width: 100% !important;
    padding: 10px 8px 11px !important;
    gap: 0 !important;
    box-sizing: border-box !important;
  }
  html.us-app body.ph .poster-card .poster-copy .item-title,
  html body.ph .poster-card .poster-copy .item-title {
    width: 100% !important;
    max-width: 100% !important;
    text-align: center !important;
    padding: 0 !important;
    margin: 0 !important;
    font-size: 14px !important;
    font-weight: 800 !important;
    line-height: 1.28 !important;
    letter-spacing: -0.01em !important;
    background: linear-gradient(180deg, #fffdf5 0%, #f5dfae 52%, #d4a64c 100%) !important;
    -webkit-background-clip: text !important;
    background-clip: text !important;
    color: transparent !important;
    -webkit-text-fill-color: transparent !important;
    filter: drop-shadow(0 1px 4px rgba(0, 0, 0, 0.55)) !important;
    display: -webkit-box !important;
    -webkit-line-clamp: 2 !important;
    -webkit-box-orient: vertical !important;
    overflow: hidden !important;
    white-space: normal !important;
  }
}
`;
  function ensureLastV17() {
    const head = document.head || document.documentElement;
    if (!head) return;
    let el = document.getElementById("usMobFinalV17");
    if (!el) {
      el = document.createElement("style");
      el.id = "usMobFinalV17";
      el.textContent = CSS_V17;
    }
    if (head.lastElementChild !== el) head.appendChild(el);
  }
  ensureLastV17();
  document.addEventListener("DOMContentLoaded", ensureLastV17);
  window.addEventListener("load", ensureLastV17);
  setTimeout(ensureLastV17, 700);

  // Accurate Adaptive Backdrop Palette Sampler v17:
  // - Resets immediately when switching items so previous title's color NEVER bleeds over
  // - Samples upper 80% hero area with perceptual vibrancy weighting
  // - Falls back cleanly to poster image if provider backdrop blocks CORS
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0, l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
  }
  function hslToRgb(h, s, l) {
    h /= 360; s /= 100; l /= 100;
    if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const f = (t) => {
      if (t < 0) t += 1; if (t > 1) t -= 1;
      if (t < 1/6) return p + (q - p) * 6 * t;
      if (t < 1/2) return q;
      if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
      return p;
    };
    return [Math.round(f(h + 1/3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1/3) * 255)];
  }
  function extractAccuratePalette(img) {
    try {
      const cv = document.createElement("canvas");
      cv.width = 48; cv.height = 28;
      const ctx = cv.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, 48, 28);
      const data = ctx.getImageData(0, 0, 48, 24).data;
      const buckets = Array.from({ length: 18 }, () => ({ w: 0, hSin: 0, hCos: 0, sSum: 0 }));
      let fbR = 0, fbG = 0, fbB = 0, fbW = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 180) continue;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        if (max < 18 || min > 240) continue;
        const [h, s, l] = rgbToHsl(r, g, b);
        fbR += r; fbG += g; fbB += b; fbW += 1;
        if (s < 16 || l < 12 || l > 86) continue;
        // Down-weight muddy skin/brown hues slightly unless dominant so sky/neon/suit colors shine
        const isMuddyBrown = (h >= 18 && h <= 46 && s < 48 && l < 52);
        const lBoost = Math.max(0.25, 1 - Math.abs(l - 46) / 48);
        const w = Math.pow(s / 100, 1.6) * lBoost * (isMuddyBrown ? 0.55 : 1.0);
        const bi = Math.floor(h / 20) % 18;
        const rad = (h * Math.PI) / 180;
        buckets[bi].w += w;
        buckets[bi].hSin += Math.sin(rad) * w;
        buckets[bi].hCos += Math.cos(rad) * w;
        buckets[bi].sSum += s * w;
      }
      const ranked = buckets
        .map((b, i) => ({ w: b.w, h: b.w ? (Math.round((Math.atan2(b.hSin, b.hCos) * 180) / Math.PI) + 360) % 360 : i * 20, s: b.w ? Math.round(b.sSum / b.w) : 0 }))
        .filter((b) => b.w > 0)
        .sort((a, b) => b.w - a.w);
      let h1 = 210, s1 = 16, h2 = 210, s2 = 18;
      if (ranked.length) {
        h1 = ranked[0].h; s1 = ranked[0].s;
        const sec = ranked.find((b) => Math.min(Math.abs(b.h - h1), 360 - Math.abs(b.h - h1)) >= 42 && b.w >= ranked[0].w * 0.28) || ranked[0];
        h2 = sec.h; s2 = sec.s;
      } else if (fbW > 0) {
        const [fh, fs] = rgbToHsl(fbR / fbW, fbG / fbW, fbB / fbW);
        h1 = h2 = fh; s1 = s2 = Math.min(fs, 28);
      } else return null;
      const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      const baseSat = s1 < 14 ? 14 : clamp(Math.round(s1 * 0.72), 30, 54);
      const deepSat = s1 < 14 ? 10 : clamp(baseSat - 6, 22, 46);
      const glowSat = s2 < 14 ? 18 : clamp(Math.round(s2 * 0.85), 38, 66);
      const scrimRgb = hslToRgb(h1, clamp(baseSat - 4, 24, 50), 11);
      return {
        bg: `hsl(${h1}, ${baseSat}%, 13%)`,
        bgDeep: `hsl(${h1}, ${deepSat}%, 7%)`,
        glow: `hsla(${h2}, ${glowSat}%, 34%, 0.48)`,
        scrimRgb: `${scrimRgb[0]}, ${scrimRgb[1]}, ${scrimRgb[2]}`,
      };
    } catch (_) { return null; }
  }

  let v17Token = 0;
  let v17LastUrl = "";
  function applyV17Pal(pal) {
    const root = document.documentElement;
    if (!pal) {
      root.classList.remove("us-adaptive-detail");
      document.body.classList.remove("us-adaptive-detail");
      ["--us-adapt-bg", "--us-adapt-bg-deep", "--us-adapt-glow", "--us-adapt-scrim-rgb"].forEach((k) => root.style.removeProperty(k));
      return;
    }
    root.style.setProperty("--us-adapt-bg", pal.bg, "important");
    root.style.setProperty("--us-adapt-bg-deep", pal.bgDeep, "important");
    root.style.setProperty("--us-adapt-glow", pal.glow, "important");
    root.style.setProperty("--us-adapt-scrim-rgb", pal.scrimRgb, "important");
    root.classList.add("us-adaptive-detail");
    document.body.classList.add("us-adaptive-detail");
  }

  function probeUrls(urls, tok) {
    const list = urls.filter((u) => u && !u.startsWith("data:") && !/placeholder|poster-movie|poster-series/.test(u));
    if (!list.length) return;
    let idx = 0;
    function next() {
      if (tok !== v17Token || idx >= list.length) return;
      const raw = list[idx++];
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = function () {
        if (tok !== v17Token) return;
        const pal = extractAccuratePalette(img);
        if (pal) applyV17Pal(pal);
        else next();
      };
      img.onerror = next;
      img.src = raw.replace(/\/t\/p\/(original|w1280|w780|w500)\//, "/t/p/w300/");
    }
    next();
  }

  function refreshV17Tint() {
    if (!document.body || !document.body.classList.contains("ph")) return;
    const ms = document.getElementById("movieStage");
    const ss = document.getElementById("seasonsStage");
    const mOpen = !!(ms && !ms.classList.contains("hidden"));
    const sOpen = !!(ss && !ss.classList.contains("hidden"));
    if (!mOpen && !sOpen) {
      v17LastUrl = "";
      v17Token++;
      applyV17Pal(null);
      return;
    }
    const bg = document.getElementById(mOpen ? "movieBackdrop" : "seriesBackdrop");
    const poster = document.getElementById(mOpen ? "moviePoster" : "seriesPoster");
    const key = (bg ? bg.src : "") + "|" + (poster ? poster.src : "");
    if (!key || key === v17LastUrl) return;
    v17LastUrl = key;
    const tok = ++v17Token;
    applyV17Pal(null);
    probeUrls([bg && bg.src, poster && poster.src], tok);
  }

  function bootV17() {
    const mo = new MutationObserver(() => setTimeout(refreshV17Tint, 40));
    ["movieStage", "seasonsStage", "movieBackdrop", "seriesBackdrop", "moviePoster", "seriesPoster"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) mo.observe(el, { attributes: true, attributeFilter: ["class", "src", "data-backdrop-state"] });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bootV17);
  else bootV17();
})();

/* === v18 2-COLUMN EPISODES + iOS SAFARI STATUS BAR THEME-COLOR REPAINT === */
(function () {
  const CSS_V18 = `
/* ============================================================================
   ULTRASTALKER MOBILE v18 — 2-COLUMN EPISODES (BEATS pc-suite.css :not(#_):not(#__)!)
   + ZERO GREEN STATUS-BAR STRIP AT TOP OF iOS SAFARI
   ============================================================================ */
@layer cinema {
  /* 1. 2-COLUMN EPISODES GRID — 5-ID SPECIFICITY BEATS pc-suite.css! */
  html.us-app body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episodes-grid:not(#_):not(#__):not(#___),
  html body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episodes-grid:not(#_):not(#__):not(#___) {
    display: grid !important;
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
    gap: 10px !important;
    width: 100% !important;
    max-width: 100% !important;
    justify-items: stretch !important;
    align-items: stretch !important;
  }
  html.us-app body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode:not(#_):not(#__):not(#___),
  html body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode:not(#_):not(#__):not(#___) {
    width: 100% !important;
    min-width: 0 !important;
    max-width: 100% !important;
    aspect-ratio: 16 / 10 !important;
    height: auto !important;
    min-height: 108px !important;
    padding: 8px 9px !important;
    border-radius: 14px !important;
    gap: 2px !important;
    box-sizing: border-box !important;
  }
  html.us-app body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode:not(#_):not(#__):not(#___) .dk-ep-n {
    font-size: 26px !important;
    top: 4px !important;
    inset-inline-end: 7px !important;
  }
  html.us-app body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode:not(#_):not(#__):not(#___) .dk-ep-name,
  html.us-app body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode:not(#_):not(#__):not(#___) strong {
    font-size: 12px !important;
    line-height: 1.24 !important;
    white-space: normal !important;
    display: -webkit-box !important;
    -webkit-line-clamp: 2 !important;
    -webkit-box-orient: vertical !important;
    overflow: hidden !important;
  }
  html.us-app body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode:not(#_):not(#__):not(#___) .dk-ep-sub,
  html.us-app body.ph #seasonsStage #seriesOverview.episodes-mode .inline-episode:not(#_):not(#__):not(#___) .dk-ep-sub small {
    font-size: 10px !important;
    gap: 4px !important;
  }

  /* 2. ELIMINATE GREEN SAFE-AREA STRIP BEHIND iPHONE CLOCK ON ADAPTIVE DETAIL PAGES */
  html.us-adaptive-detail,
  html.us-adaptive-detail:has(body.ph) {
    background-color: var(--us-adapt-bg, #0d241d) !important;
    background: var(--us-adapt-bg, #0d241d) !important;
  }
  html.us-adaptive-detail body.ph.us-detail-open.us-detail-scrolled .dk-top,
  html.us-app.us-adaptive-detail body.ph.us-detail-open.us-detail-scrolled .dk-top {
    top: 0 !important;
    padding-top: calc(env(safe-area-inset-top, 0px) + 8px) !important;
    background: rgba(var(--us-adapt-scrim-rgb, 11, 31, 25), 0.90) !important;
  }
}
`;
  function ensureLastV18() {
    const head = document.head || document.documentElement;
    if (!head) return;
    let el = document.getElementById("usMobFinalV18");
    if (!el) {
      el = document.createElement("style");
      el.id = "usMobFinalV18";
      el.textContent = CSS_V18;
    }
    if (head.lastElementChild !== el) head.appendChild(el);
  }
  ensureLastV18();
  document.addEventListener("DOMContentLoaded", ensureLastV18);
  window.addEventListener("load", ensureLastV18);
  setTimeout(ensureLastV18, 750);

  // Force iOS Safari to IMMEDIATELY repaint top status bar by replacing <meta name="theme-color"> node
  let lastMetaHex = "";
  function forceRepaintThemeColor() {
    const root = document.documentElement;
    let hex = "#102c24";
    if (root.classList.contains("us-adaptive-detail")) {
      const rgb = root.style.getPropertyValue("--us-adapt-scrim-rgb").trim();
      if (rgb) {
        const parts = rgb.split(",").map((n) => Math.max(0, Math.min(255, parseInt(n.trim(), 10) || 0)));
        if (parts.length === 3) {
          hex = "#" + parts.map((n) => n.toString(16).padStart(2, "0")).join("");
        }
      }
    } else {
      const t = root.getAttribute("data-us-theme") || "emerald";
      hex = t === "obsidian" ? "#080a0d" : t === "sapphire" ? "#091324" : "#102c24";
    }
    if (hex === lastMetaHex) return;
    lastMetaHex = hex;
    const head = document.head || document.documentElement;
    if (!head) return;
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.remove());
    const fresh = document.createElement("meta");
    fresh.name = "theme-color";
    fresh.content = hex;
    head.appendChild(fresh);
  }
  /* v21 unified */ const mo = { observe(){} };
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-us-theme"] });
  /* v21 unified */
})();

/* === v19 2-ROW PLAYER + BRIGHT POSTER BADGES + CLEAR PALETTE ICON + TOP-EDGE STATUS BAR === */
(function () {
  const CSS_V19 = `
/* ============================================================================
   ULTRASTALKER MOBILE v19 — 2-ROW CINEMA PLAYER BAR (PROGRESS ABOVE BUTTONS!)
   + CRISP BOTTOM POSTER CAPSULES ABOVE GRADIENT + FULL-TOP BACKDROP BLEED
   ============================================================================ */
@layer cinema {
  /* 1. MOBILE VIDEO PLAYER (.usp-bar): CLEAN 2-ROW LAYOUT — PROGRESS BAR ON TOP, ALL BUTTONS BELOW! */
  html body.ph .usp .usp-bar,
  html.us-app body.ph .usp .usp-bar {
    display: flex !important;
    flex-direction: column !important;
    align-items: stretch !important;
    justify-content: flex-end !important;
    gap: 8px !important;
    padding: 22px 10px 10px !important;
    width: 100% !important;
    max-width: 100% !important;
    box-sizing: border-box !important;
    overflow: visible !important;
  }
  html body.ph .usp .usp-bar .usp-seek,
  html.us-app body.ph .usp .usp-bar .usp-seek {
    display: flex !important;
    align-items: center !important;
    gap: 8px !important;
    width: 100% !important;
    margin: 0 !important;
    padding: 0 2px !important;
    font-size: 11.5px !important;
    font-weight: 700 !important;
    box-sizing: border-box !important;
  }
  html body.ph .usp .usp-bar .usp-seek input,
  html.us-app body.ph .usp .usp-bar .usp-seek input {
    flex: 1 1 auto !important;
    min-width: 0 !important;
    width: 100% !important;
  }
  html body.ph .usp .usp-bar .usp-row,
  html.us-app body.ph .usp .usp-bar .usp-row {
    display: flex !important;
    align-items: center !important;
    justify-content: space-between !important;
    gap: 4px !important;
    width: 100% !important;
    min-width: 0 !important;
    flex-wrap: nowrap !important;
    overflow: visible !important;
  }
  html body.ph .usp .usp-bar .usp-row .sp,
  html.us-app body.ph .usp .usp-bar .usp-row .sp {
    flex: 1 1 4px !important;
    min-width: 2px !important;
  }
  html body.ph .usp .usp-bar .usp-ic,
  html.us-app body.ph .usp .usp-bar .usp-ic {
    width: 32px !important;
    height: 32px !important;
    min-width: 32px !important;
    padding: 0 !important;
    flex: 0 0 auto !important;
  }
  html body.ph .usp .usp-bar .usp-ic svg,
  html.us-app body.ph .usp .usp-bar .usp-ic svg {
    width: 18px !important;
    height: 18px !important;
  }
  html body.ph .usp .usp-bar .usp-ic.pp,
  html.us-app body.ph .usp .usp-bar .usp-ic.pp {
    width: 38px !important;
    height: 38px !important;
    min-width: 38px !important;
  }
  html body.ph .usp .usp-bar .usp-ic.skip-back svg,
  html body.ph .usp .usp-bar .usp-ic.skip-forward svg,
  html.us-app body.ph .usp .usp-bar .usp-ic.skip-back svg,
  html.us-app body.ph .usp .usp-bar .usp-ic.skip-forward svg {
    width: 22px !important;
    height: 22px !important;
  }

  /* 2. BOTTOM POSTER CAPSULES (1 Season / Runtime & 12+): BRIGHT & CRISP ABOVE GRADIENT! */
  html.us-app body.ph .poster-frame :is(.usc-cap-bl, .usc-cap-br),
  html body.ph .poster-frame :is(.usc-cap-bl, .usc-cap-br) {
    position: absolute !important;
    z-index: 35 !important;
    bottom: 10px !important;
    opacity: 1 !important;
    background: rgba(8, 22, 17, 0.80) !important;
    background-image: none !important;
    border: 1px solid rgba(255, 255, 255, 0.30) !important;
    color: #ffffff !important;
    -webkit-text-fill-color: #ffffff !important;
    font-weight: 700 !important;
    backdrop-filter: blur(12px) saturate(140%) !important;
    -webkit-backdrop-filter: blur(12px) saturate(140%) !important;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.50), inset 0 1px 0 rgba(255, 255, 255, 0.20) !important;
  }
  html.us-app body.ph .poster-frame :is(.usc-cap-bl, .usc-cap-br) svg,
  html body.ph .poster-frame :is(.usc-cap-bl, .usc-cap-br) svg {
    color: #f3dcab !important;
    stroke: #f3dcab !important;
    opacity: 1 !important;
  }
  html.us-app body.ph .poster-frame .usc-cap-age,
  html body.ph .poster-frame .usc-cap-age {
    color: #fff6dc !important;
    -webkit-text-fill-color: #fff6dc !important;
    border-color: rgba(243, 220, 171, 0.45) !important;
  }

  /* 3. STRETCH HERO BACKDROP ALL THE WAY INTO TOP SAFE-AREA BEHIND iPHONE CLOCK! */
  html body.ph.us-detail-open .series-cinematic .series-backdrop,
  html.us-app body.ph.us-detail-open .series-cinematic .series-backdrop {
    top: calc(-1 * env(safe-area-inset-top, 0px)) !important;
    height: calc(64vh + env(safe-area-inset-top, 0px)) !important;
  }
  html body.ph.us-detail-open .series-cinematic .series-backdrop-shade,
  html.us-app body.ph.us-detail-open .series-cinematic .series-backdrop-shade {
    top: calc(-1 * env(safe-area-inset-top, 0px)) !important;
    height: calc(64vh + 48px + env(safe-area-inset-top, 0px)) !important;
  }
  html.us-adaptive-detail,
  html.us-adaptive-detail:has(body.ph) {
    background-color: var(--us-adapt-top, var(--us-adapt-bg, #0d241d)) !important;
  }
}
`;
  function ensureLastV19() {
    const head = document.head || document.documentElement;
    if (!head) return;
    let el = document.getElementById("usMobFinalV19");
    if (!el) {
      el = document.createElement("style");
      el.id = "usMobFinalV19";
      el.textContent = CSS_V19;
    }
    if (head.lastElementChild !== el) head.appendChild(el);
  }
  ensureLastV19();
  document.addEventListener("DOMContentLoaded", ensureLastV19);
  window.addEventListener("load", ensureLastV19);
  setTimeout(ensureLastV19, 800);

  // Upgrade theme switcher button icon to a crystal-clear Artist Palette icon
  const PALETTE_ICON = '<img class="us-enigma-ic" src="ui/enigma/themes.png" alt="">';
  function upgradeThemeIcon() {
    document.querySelectorAll(".us-mob-theme-btn").forEach((btn) => {
      if (btn.dataset.v19Icon === "1") return;
      btn.dataset.v19Icon = "1";
      btn.innerHTML = PALETTE_ICON;
    });
  }
  upgradeThemeIcon();
  document.addEventListener("DOMContentLoaded", upgradeThemeIcon);
  setTimeout(upgradeThemeIcon, 350);
  setTimeout(upgradeThemeIcon, 1200);

  // Sample exact TOP-EDGE color of the active backdrop so Safari's status bar matches the top of the photo!
  let lastTopSrc = "";
  function setMetaColor(hex) {
    if (!hex) return;
    document.documentElement.style.setProperty("--us-adapt-top", hex, "important");
  }
  function sampleTopEdge(url) {
    if (!url || url === lastTopSrc || url.startsWith("data:") || /placeholder|poster-/.test(url)) return;
    lastTopSrc = url;
    const im = new Image();
    im.crossOrigin = "anonymous";
    im.onload = function () {
      if (url !== lastTopSrc) return;
      try {
        const cv = document.createElement("canvas");
        cv.width = 24; cv.height = 6;
        const ctx = cv.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(im, 0, 0, im.naturalWidth, Math.max(8, Math.round(im.naturalHeight * 0.16)), 0, 0, 24, 6);
        const d = ctx.getImageData(0, 0, 24, 6).data;
        let r = 0, g = 0, b = 0, c = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 160) continue;
          r += d[i]; g += d[i + 1]; b += d[i + 2]; c++;
        }
        if (!c) return;
        const hex = "#" + [r / c, g / c, b / c]
          .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0"))
          .join("");
        setMetaColor(hex);
      } catch (_) {}
    };
    im.src = url.replace(/\/t\/p\/(original|w1280|w780|w500)\//, "/t/p/w300/");
  }
  function syncTopEdge() {
    if (!document.body || !document.body.classList.contains("ph")) return;
    const ms = document.getElementById("movieStage");
    const ss = document.getElementById("seasonsStage");
    const mOpen = !!(ms && !ms.classList.contains("hidden"));
    const sOpen = !!(ss && !ss.classList.contains("hidden"));
    if (!mOpen && !sOpen) {
      lastTopSrc = "";
      document.documentElement.style.removeProperty("--us-adapt-top");
      return;
    }
    const bg = document.getElementById(mOpen ? "movieBackdrop" : "seriesBackdrop");
    if (bg && bg.src) sampleTopEdge(bg.src);
  }
  function bootV19() {
    syncTopEdge();
    const mo = new MutationObserver(() => setTimeout(syncTopEdge, 50));
    ["movieStage", "seasonsStage", "movieBackdrop", "seriesBackdrop"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) mo.observe(el, { attributes: true, attributeFilter: ["class", "src", "data-backdrop-state"] });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bootV19);
  else bootV19();
})();

/* === v20 FULL 1-COLUMN MOBILE FIT FOR ALL sources.html PANELS === */
(function () {
  const CSS_V20 = `
/* ============================================================================
   ULTRASTALKER MOBILE v20 — COMPLETE 1-COLUMN MOBILE FIT FOR ALL sources.html PANELS
   Fixes .us-srv-body, .us-srv-manage, .backup-grid, .connection-form, .connection-tabs
   ============================================================================ */
@layer cinema {
  html.us-app body.ph.us-srv-page .us-srv-body,
  html body.ph.us-srv-page .us-srv-body,
  html.us-app body.ph .us-srv-body,
  html.us-app body.ph.us-srv-page .us-srv-manage,
  html body.ph.us-srv-page .us-srv-manage,
  html.us-app body.ph .us-srv-manage,
  html.us-app body.ph.us-srv-page .backup-grid,
  html body.ph.us-srv-page .backup-grid,
  html.us-app body.ph .backup-grid,
  html.us-app body.ph.us-srv-page :is(.connection-form, .manager-grid:not(.hidden)),
  html body.ph.us-srv-page :is(.connection-form, .manager-grid:not(.hidden)),
  html.us-app body.ph :is(.connection-form, .manager-grid:not(.hidden)) {
    display: grid !important;
    grid-template-columns: minmax(0, 1fr) !important;
    width: 100% !important;
    max-width: 100% !important;
    min-width: 0 !important;
    gap: 14px !important;
    box-sizing: border-box !important;
  }

  html.us-app body.ph.us-srv-page :is(.us-srv-manage, .backup-grid, .connection-form, .manager-grid) > *,
  html body.ph.us-srv-page :is(.us-srv-manage, .backup-grid, .connection-form, .manager-grid) > *,
  html.us-app body.ph :is(.us-srv-manage, .backup-grid, .connection-form, .manager-grid) > * {
    width: 100% !important;
    max-width: 100% !important;
    min-width: 0 !important;
    box-sizing: border-box !important;
  }

  /* Segmented Tabs (Stalker Portal / Xtream / M3U) in Add Connection & Manage Servers */
  html.us-app body.ph.us-srv-page .connection-tabs,
  html body.ph.us-srv-page .connection-tabs,
  html.us-app body.ph .connection-tabs {
    display: grid !important;
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
    width: 100% !important;
    max-width: 100% !important;
    min-width: 0 !important;
    gap: 6px !important;
    padding: 4px !important;
    box-sizing: border-box !important;
  }
  html.us-app body.ph.us-srv-page .connection-tabs .connection-tab,
  html body.ph.us-srv-page .connection-tabs .connection-tab,
  html.us-app body.ph .connection-tabs .connection-tab {
    width: 100% !important;
    min-width: 0 !important;
    padding: 9px 6px !important;
    font-size: 13px !important;
    justify-content: center !important;
    white-space: nowrap !important;
    overflow: hidden !important;
    text-overflow: ellipsis !important;
    box-sizing: border-box !important;
  }

  /* Full-width clean inputs, buttons & backup cards on mobile */
  html.us-app body.ph.us-srv-page :is(.backup-card, .us-srv-list, .us-srv-empty, .us-srv-detail),
  html body.ph.us-srv-page :is(.backup-card, .us-srv-list, .us-srv-empty, .us-srv-detail),
  html.us-app body.ph :is(.backup-card, .us-srv-list, .us-srv-empty, .us-srv-detail) {
    width: 100% !important;
    max-width: 100% !important;
    min-width: 0 !important;
    padding: 16px 14px !important;
    box-sizing: border-box !important;
    overflow-wrap: break-word !important;
  }
  html.us-app body.ph.us-srv-page .connection-form :is(input, select, textarea, button),
  html body.ph.us-srv-page .connection-form :is(input, select, textarea, button),
  html.us-app body.ph.us-srv-page .connection-actions :is(button, a),
  html body.ph.us-srv-page .connection-actions :is(button, a) {
    width: 100% !important;
    max-width: 100% !important;
    min-width: 0 !important;
    box-sizing: border-box !important;
  }
  html.us-app body.ph.us-srv-page .backup-card code,
  html body.ph.us-srv-page .backup-card code {
    max-width: 100% !important;
    overflow-wrap: anywhere !important;
    word-break: break-word !important;
    white-space: normal !important;
  }
}
`;
  function ensureLastV20() {
    const head = document.head || document.documentElement;
    if (!head) return;
    let el = document.getElementById("usMobFinalV20");
    if (!el) {
      el = document.createElement("style");
      el.id = "usMobFinalV20";
      el.textContent = CSS_V20;
    }
    if (head.lastElementChild !== el) head.appendChild(el);
  }
  ensureLastV20();
  document.addEventListener("DOMContentLoaded", ensureLastV20);
  window.addEventListener("load", ensureLastV20);
  setTimeout(ensureLastV20, 850);
})();

/* === v21 BEYOND-PREMIUM: UNIFIED TOP STATUS-BAR COLOR + LUXURY PORTAL ICON + DELETE + LONG-PRESS DRAG === */
(function () {
  const CSS_V21 = `
/* ============================================================================
   ULTRASTALKER MOBILE v21 — ZERO GREEN LEAKS ON OBSIDIAN/SAPPHIRE
   + PURE FROSTED-GLASS BOTTOM DOCK + LUXURY PORTAL ICONS + DELETE & DRAG REORDER
   ============================================================================ */
@layer cinema {
  /* 1. PURE TRANSLUCENT FROSTED-GLASS BOTTOM DOCK (.dk-side) — ZERO GREEN TINT EVER! */
  html body.ph .dk-side,
  html.us-app body.ph .dk-side,
  html body.ph .dk-side:not(#_):not(#__),
  html.us-app body.ph .dk-side:not(#_):not(#__) {
    background: rgba(12, 16, 22, 0.56) !important;
    background-color: rgba(12, 16, 22, 0.56) !important;
    background-image: none !important;
    border: 1px solid rgba(255, 255, 255, 0.18) !important;
    backdrop-filter: blur(26px) saturate(165%) !important;
    -webkit-backdrop-filter: blur(26px) saturate(165%) !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 14px 36px -8px rgba(0, 0, 0, 0.62) !important;
  }
  html.us-adaptive-detail body.ph .dk-side,
  html.us-app.us-adaptive-detail body.ph .dk-side,
  html.us-adaptive-detail body.ph .dk-side:not(#_):not(#__),
  html.us-app.us-adaptive-detail body.ph .dk-side:not(#_):not(#__) {
    background: rgba(var(--us-adapt-scrim-rgb, 12, 16, 22), 0.62) !important;
    background-color: rgba(var(--us-adapt-scrim-rgb, 12, 16, 22), 0.62) !important;
    background-image: none !important;
  }
  html body.ph .dk-side #dkNav,
  html.us-app body.ph .dk-side #dkNav {
    background: transparent !important;
    background-image: none !important;
    border: 0 !important;
    box-shadow: none !important;
  }

  /* 2. ZERO GREEN LEAKS ON OBSIDIAN (PURE BLACK) & SAPPHIRE (ROYAL BLUE) THEMES! */
  html[data-us-theme="obsidian"],
  html[data-us-theme="obsidian"] body.ph,
  html.us-app[data-us-theme="obsidian"] body.ph {
    --usm-bg-top: #090b0f !important;
    --usm-bg-mid: #07090c !important;
    --usm-bg-bot: #040507 !important;
    --usm-dock: rgba(14, 17, 23, 0.62) !important;
    --cinema-canvas: #080a0d !important;
    --cinema-panel: #11151d !important;
    --us-dialog-bg: #0c0f15 !important;
    background: linear-gradient(180deg, #0b0e14 0%, #07090d 55%, #040507 100%) !important;
    background-color: #080a0d !important;
  }
  html[data-us-theme="obsidian"] body.ph :is(.dk-top, .dk-hero, .dk-src, .poster-card, .live-card, .us-srv-hero, .us-srv-nav, .us-srv-sec) {
    background-color: rgba(18, 22, 30, 0.78) !important;
    border-color: rgba(255, 255, 255, 0.12) !important;
  }
  html[data-us-theme="obsidian"] body.ph .poster-frame :is(.usc-cap-bl, .usc-cap-br) {
    background: rgba(10, 12, 18, 0.82) !important;
  }

  html[data-us-theme="sapphire"],
  html[data-us-theme="sapphire"] body.ph,
  html.us-app[data-us-theme="sapphire"] body.ph {
    --usm-bg-top: #0c1b33 !important;
    --usm-bg-mid: #091324 !important;
    --usm-bg-bot: #050c18 !important;
    --usm-dock: rgba(12, 26, 50, 0.62) !important;
    --cinema-canvas: #091324 !important;
    --cinema-panel: #10213d !important;
    --us-dialog-bg: #0b182e !important;
    background: linear-gradient(180deg, #0e203d 0%, #091428 55%, #050c18 100%) !important;
    background-color: #091324 !important;
  }
  html[data-us-theme="sapphire"] body.ph :is(.dk-top, .dk-hero, .dk-src, .poster-card, .live-card, .us-srv-hero, .us-srv-nav, .us-srv-sec) {
    background-color: rgba(15, 32, 60, 0.76) !important;
    border-color: rgba(160, 198, 255, 0.16) !important;
  }
  html[data-us-theme="sapphire"] body.ph .poster-frame :is(.usc-cap-bl, .usc-cap-br) {
    background: rgba(8, 20, 40, 0.82) !important;
  }

  /* Ensure adaptive detail page color ALWAYS beats Obsidian/Sapphire/Emerald on detail views */
  html.us-adaptive-detail,
  html.us-adaptive-detail body.ph,
  html.us-app.us-adaptive-detail body.ph {
    background: radial-gradient(ellipse 92% 52% at 50% 18%, var(--us-adapt-glow, rgba(30, 60, 90, 0.35)), transparent 74%),
                linear-gradient(180deg, var(--us-adapt-bg, #0b0e14) 0%, var(--us-adapt-bg-deep, #05070a) 100%) !important;
    background-color: var(--us-adapt-top, var(--us-adapt-bg, #0b0e14)) !important;
  }

  /* 3. ULTRA-PREMIUM PORTAL CARD ICON MEDALLION + DIRECT DELETE BUTTON + LONG-PRESS DRAG */
  html body.ph #dkWelcome .dk-src,
  html.us-app body.ph #dkWelcome .dk-src {
    position: relative !important;
    user-select: none !important;
    -webkit-user-select: none !important;
    -webkit-touch-callout: none !important;
    transition: transform 0.18s ease, box-shadow 0.18s ease, border-color 0.18s ease !important;
  }
  html body.ph #dkWelcome .dk-src .dk-src-ic,
  html body.ph #dkWelcome .dk-src .dk-src-av,
  html.us-app body.ph #dkWelcome .dk-src .dk-src-ic,
  html.us-app body.ph #dkWelcome .dk-src .dk-src-av {
    width: 44px !important;
    height: 44px !important;
    min-width: 44px !important;
    min-height: 44px !important;
    border-radius: 14px !important;
    background: linear-gradient(145deg, rgba(246, 225, 174, 0.20), rgba(212, 168, 87, 0.06)) !important;
    border: 1px solid rgba(240, 215, 154, 0.38) !important;
    box-shadow: inset 0 1px 0 rgba(255, 248, 225, 0.28), 0 6px 14px -6px rgba(0, 0, 0, 0.55) !important;
    color: #f3dcab !important;
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    flex-shrink: 0 !important;
  }
  html body.ph #dkWelcome .dk-src .dk-src-ic svg,
  html body.ph #dkWelcome .dk-src .dk-src-av svg {
    width: 22px !important;
    height: 22px !important;
    stroke: #f3dcab !important;
    color: #f3dcab !important;
  }

  /* Direct Delete Trash Button on each Portal Card */
  html body.ph #dkWelcome .dk-src {
    position: relative !important;
    padding-inline-end: 74px !important;
  }
  html body.ph #dkWelcome .dk-src .dk-src-av {
    display: none !important;
  }
  html body.ph #dkWelcome .dk-src .us-mob-del-btn {
    position: absolute !important;
    inset-inline-end: 32px !important;
    top: 50% !important;
    transform: translateY(-50%) !important;
    width: 32px !important;
    height: 32px !important;
    min-width: 32px !important;
    border-radius: 10px !important;
    border: 1px solid rgba(255, 118, 118, 0.30) !important;
    background: rgba(235, 76, 76, 0.14) !important;
    color: #ff9c9c !important;
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    cursor: pointer !important;
    z-index: 4 !important;
    padding: 0 !important;
    margin: 0 !important;
    transition: background 0.16s ease, transform 0.14s ease !important;
  }
  html body.ph #dkWelcome .dk-src .us-mob-del-btn:active {
    transform: scale(0.90) !important;
    background: rgba(235, 76, 76, 0.32) !important;
  }
  html body.ph #dkWelcome .dk-src .us-mob-del-btn svg {
    width: 16px !important;
    height: 16px !important;
    fill: none !important;
    stroke: currentColor !important;
    stroke-width: 2 !important;
    stroke-linecap: round !important;
    stroke-linejoin: round !important;
  }

  /* Long-Press Dragging State */
  html body.ph #dkWelcome .dk-src.us-dragging {
    transform: scale(1.03) !important;
    z-index: 95 !important;
    border-color: rgba(246, 225, 174, 0.85) !important;
    box-shadow: 0 22px 48px -10px rgba(0, 0, 0, 0.78), 0 0 0 1.5px rgba(246, 225, 174, 0.72) !important;
    opacity: 0.96 !important;
  }
}
`;
  function ensureLastV21() {
    const head = document.head || document.documentElement;
    if (!head) return;
    let el = document.getElementById("usMobFinalV21");
    if (!el) {
      el = document.createElement("style");
      el.id = "usMobFinalV21";
      el.textContent = CSS_V21;
    }
    if (head.lastElementChild !== el) head.appendChild(el);
  }
  ensureLastV21();
  document.addEventListener("DOMContentLoaded", ensureLastV21);
  window.addEventListener("load", ensureLastV21);
  setTimeout(ensureLastV21, 900);

  // --- 1. SINGLE AUTHORITATIVE STATUS-BAR THEME-COLOR CONTROLLER (ZERO GREEN CONFLICTS!) ---
  let activeMetaHex = "";
  function paintSystemChrome(hex) {
    if (!hex) return;
    const root = document.documentElement;
    root.style.setProperty("background-color", hex, "important");
    if (document.body) document.body.style.setProperty("background-color", hex, "important");
    if (hex === activeMetaHex) return;
    activeMetaHex = hex;
    const head = document.head || root;
    if (!head) return;
    const metas = head.querySelectorAll('meta[name="theme-color"]');
    if (metas.length) {
      metas[0].setAttribute("content", hex);
      for (let i = 1; i < metas.length; i++) metas[i].remove();
    } else {
      const m = document.createElement("meta");
      m.name = "theme-color";
      m.content = hex;
      head.appendChild(m);
    }
  }

  function computeAuthoritativeHex() {
    const root = document.documentElement;
    const t = root.getAttribute("data-us-theme") || localStorage.getItem("us-desk-theme") || "emerald";
    return t === "obsidian" ? "#080a0d" : t === "sapphire" ? "#091324" : "#102c24";
  }

  function syncChromeNow() {
    paintSystemChrome(computeAuthoritativeHex());
  }
  const chromeMo = new MutationObserver(syncChromeNow);
  chromeMo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-us-theme"] });
  syncChromeNow();
  setTimeout(syncChromeNow, 250);
  setTimeout(syncChromeNow, 800);
  ["movieStage", "seasonsStage"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      new MutationObserver(() => {
        syncChromeNow();
        setTimeout(syncChromeNow, 180);
        setTimeout(syncChromeNow, 650);
      }).observe(el, { attributes: true, attributeFilter: ["class"] });
    }
  });

  // --- 2. LUXURY PORTAL ICON + DIRECT DELETE BUTTON + LONG-PRESS DRAG REORDER ---
  const PORTAL_ICON_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="9"/>' +
    '<path d="M3.6 9h16.8M3.6 15h16.8"/>' +
    '<path d="M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18"/>' +
    '</svg>';
  const TRASH_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M3 6h18"/>' +
    '<path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>' +
    '<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>' +
    '<path d="M10 11v6M14 11v6"/>' +
    '</svg>';

  const isAr = () => !!(window.USLang && window.USLang.ar) || document.documentElement.lang === "ar";

  async function saveNewOrder(listEl) {
    if (!listEl) return;
    const ids = [...listEl.querySelectorAll(".dk-src[data-v]")].map((el) => el.dataset.v).filter(Boolean);
    if (!ids.length) return;
    try {
      await fetch("api/connection-reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      if (window.usMobToast) window.usMobToast(isAr() ? "تم حفظ ترتيب السيرفرات ✓" : "Server order saved ✓");
    } catch (_) {}
  }

  function attachLongPressDrag(card) {
    if (card.dataset.v21Drag === "1") return;
    card.dataset.v21Drag = "1";
    let timer = 0, dragging = false, startY = 0;

    function startDrag(clientY) {
      dragging = true;
      startY = clientY;
      card.classList.add("us-dragging");
      card.dataset.justDragged = "1";
      try { if (navigator.vibrate) navigator.vibrate(22); } catch (_) {}
    }

    function moveDrag(clientY) {
      if (!dragging) return;
      const parent = card.parentElement;
      if (!parent) return;
      const siblings = [...parent.querySelectorAll(":scope > .dk-src")];
      for (const other of siblings) {
        if (other === card) continue;
        const r = other.getBoundingClientRect();
        const mid = r.top + r.height / 2;
        if (clientY < mid && card.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_PRECEDING) {
          parent.insertBefore(card, other);
          break;
        } else if (clientY > mid && card.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) {
          parent.insertBefore(card, other.nextSibling);
          break;
        }
      }
    }

    function endDrag() {
      clearTimeout(timer);
      if (!dragging) return;
      dragging = false;
      card.classList.remove("us-dragging");
      saveNewOrder(card.parentElement);
      setTimeout(() => { delete card.dataset.justDragged; }, 220);
    }

    card.addEventListener("touchstart", (e) => {
      if (e.target.closest(".us-mob-del-btn, .us-mob-fav-btn, .us-mob-card-acts")) return;
      if (e.touches.length !== 1) return;
      const y = e.touches[0].clientY;
      startY = y;
      clearTimeout(timer);
      timer = setTimeout(() => startDrag(y), 380);
    }, { passive: true });

    card.addEventListener("touchmove", (e) => {
      if (!e.touches.length) return;
      const y = e.touches[0].clientY;
      if (!dragging) {
        if (Math.abs(y - startY) > 10) clearTimeout(timer);
        return;
      }
      e.preventDefault();
      moveDrag(y);
    }, { passive: false });

    card.addEventListener("touchend", endDrag);
    card.addEventListener("touchcancel", endDrag);

    // Block accidental portal open right after a drag drop
    card.addEventListener("click", (e) => {
      if (card.dataset.justDragged === "1") {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
  }

  const STAR_OUTLINE_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2.8 14.9 8.7 21.4 9.6 16.7 14.2 17.8 20.7 12 17.6 6.2 20.7 7.3 14.2 2.6 9.6 9.1 8.7 12 2.8"/></svg>';
  const STAR_FILLED_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2.8 14.9 8.7 21.4 9.6 16.7 14.2 17.8 20.7 12 17.6 6.2 20.7 7.3 14.2 2.6 9.6 9.1 8.7 12 2.8"/></svg>';

  function getPortalFavSet() {
    try {
      const arr = JSON.parse(localStorage.getItem("us-portal-favorites") || "[]");
      return new Set(Array.isArray(arr) ? arr : []);
    } catch (_) {
      return new Set();
    }
  }

  function syncPortalFavUI(box) {
    if (!box) return;
    const grid = box.querySelector(".dk-sources");
    const favCount = box.querySelectorAll('.dk-src[data-fav="1"]').length;
    const favBadge = box.querySelector('.dk-ptabs button[data-g="favorites"] i');
    if (favBadge) favBadge.textContent = String(favCount);
    const favEmpty = box.querySelector(".dk-src-fav-empty");
    if (favEmpty && grid) {
      favEmpty.hidden = !(grid.dataset.show === "favorites" && favCount === 0);
    }
  }

  function syncLastOpenedBadge(box) {
    if (!box) return;
    const lastId = localStorage.getItem("us-last-portal-id") || "";
    const cards = [...box.querySelectorAll(".dk-src[data-v]")];
    const hasNativeLast = cards.some((c) => c.classList.contains("dk-last"));
    cards.forEach((card) => {
      const id = card.dataset.v || "";
      if (!hasNativeLast && lastId && id === lastId) {
        card.classList.add("dk-last");
      }
      if (card.classList.contains("dk-last")) {
        if (!card.querySelector(".dk-src-last")) {
          const badge = document.createElement("span");
          badge.className = "dk-src-last";
          badge.textContent = isAr() ? "آخر استخدام" : "LAST OPENED";
          card.appendChild(badge);
        }
      }
    });
  }

  function enhancePortalCards() {
    const box = document.getElementById("dkWelcome");
    if (!box) return;
    const favSet = getPortalFavSet();
    box.querySelectorAll(".dk-src").forEach((card) => {
      const id = card.dataset.v || "";
      // 1) Replace the black-box .dk-src-art image IN PLACE with a sleek champagne-gold Server Hub icon
      const art = card.querySelector(".dk-src-art");
      if (art && art.dataset.v24Art !== "1") {
        art.dataset.v24Art = "1";
        art.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<rect x="3" y="4" width="18" height="6.5" rx="2"/>' +
          '<rect x="3" y="13.5" width="18" height="6.5" rx="2"/>' +
          '<circle cx="7.2" cy="7.25" r="1" fill="currentColor" stroke="none"/>' +
          '<circle cx="7.2" cy="16.75" r="1" fill="currentColor" stroke="none"/>' +
          '<path d="M11 7.25h6M11 16.75h6"/>' +
          '</svg>';
      }

      // Track last opened portal on click
      if (id && card.dataset.v31Track !== "1") {
        card.dataset.v31Track = "1";
        card.addEventListener("click", (e) => {
          if (e.target.closest(".us-mob-card-acts, .us-mob-del-btn, .us-mob-fav-btn")) return;
          if (card.dataset.justDragged === "1") return;
          try { localStorage.setItem("us-last-portal-id", id); } catch (_) {}
        });
      }

      // 2) Add stacked Delete (top) + Favorite Star (bottom) buttons on the right side
      if (id && !card.querySelector(".us-mob-card-acts")) {
        // Remove any legacy standalone delete button if present
        const oldDel = card.querySelector(".us-mob-del-btn");
        if (oldDel) oldDel.remove();

        const stack = document.createElement("div");
        stack.className = "us-mob-card-acts";

        // Delete Button (Top)
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "us-mob-del-btn";
        delBtn.setAttribute("aria-label", isAr() ? "حذف السيرفر" : "Delete server");
        delBtn.title = isAr() ? "حذف السيرفر" : "Delete server";
        delBtn.innerHTML = TRASH_SVG;
        delBtn.addEventListener("click", async (e) => {
          e.preventDefault();
          e.stopPropagation();
          const nameEl = card.querySelector("b, strong, .dk-src-name");
          const label = (nameEl && nameEl.textContent.trim()) || "this server";
          const msg = isAr() ? `حذف السيرفر "${label}" نهائياً؟` : `Delete "${label}"?`;
          if (!window.confirm(msg)) return;
          delBtn.disabled = true;
          try {
            const res = await fetch("api/connection-delete-by-id", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id }),
            });
            const data = await res.json().catch(() => ({}));
            if (data && data.ok) {
              const fs = getPortalFavSet();
              if (fs.delete(id)) {
                try { localStorage.setItem("us-portal-favorites", JSON.stringify([...fs])); } catch (_) {}
              }
              card.style.transition = "opacity 0.2s ease, transform 0.2s ease";
              card.style.opacity = "0";
              card.style.transform = "scale(0.94)";
              setTimeout(() => {
                card.remove();
                syncPortalFavUI(box);
              }, 210);
              if (window.usMobToast) window.usMobToast(isAr() ? "تم حذف السيرفر" : "Server deleted");
            } else {
              delBtn.disabled = false;
            }
          } catch (_) {
            delBtn.disabled = false;
          }
        });

        // Favorite Star Button (Bottom)
        const favBtn = document.createElement("button");
        favBtn.type = "button";
        favBtn.className = "us-mob-fav-btn";
        const isFavNow = favSet.has(id) || card.dataset.fav === "1";
        card.dataset.fav = isFavNow ? "1" : "0";
        const paintFav = (on) => {
          card.dataset.fav = on ? "1" : "0";
          favBtn.classList.toggle("on", on);
          favBtn.setAttribute("aria-pressed", String(on));
          favBtn.innerHTML = on ? STAR_FILLED_SVG : STAR_OUTLINE_SVG;
          const lbl = on ? (isAr() ? "إزالة من المفضلة" : "Remove from Favorites") : (isAr() ? "إضافة للمفضلة" : "Add to Favorites");
          favBtn.setAttribute("aria-label", lbl);
          favBtn.title = lbl;
        };
        paintFav(isFavNow);
        favBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const fs = getPortalFavSet();
          const next = !fs.has(id);
          if (next) fs.add(id);
          else fs.delete(id);
          try { localStorage.setItem("us-portal-favorites", JSON.stringify([...fs])); } catch (_) {}
          paintFav(next);
          syncPortalFavUI(box);
          if (window.usMobToast) {
            window.usMobToast(next ? (isAr() ? "تمت الإضافة للمفضلة ★" : "Added to Favorites ★") : (isAr() ? "تمت الإزالة من المفضلة" : "Removed from Favorites"));
          }
        });

        stack.appendChild(delBtn);
        stack.appendChild(favBtn);
        card.appendChild(stack);
      }

      // 3) Enable long-press drag-and-drop reordering
      attachLongPressDrag(card);
    });
    syncLastOpenedBadge(box);
  }

  function bootV21() {
    enhancePortalCards();
    const obs = new MutationObserver(() => enhancePortalCards());
    obs.observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bootV21);
  else bootV21();
})();


/* === v32 QUICK SETTINGS GEAR BUTTON (⚙️) + SHORTCUTS POPOVER === */
(function () {
  "use strict";
  if (window.__usMobV32Gear) return;
  window.__usMobV32Gear = true;

  const isAr = () => (document.documentElement.lang || "").toLowerCase().startsWith("ar");

  const GEAR_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="3.2"/>' +
    '<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>' +
    '</svg>';

  const ITEMS = [
    {
      href: "sources.html#connectionPanel",
      en: "Add Portal / Server",
      ar: "إضافة بورتال / سيرفر",
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    },
    {
      href: "sources.html#importPanel",
      en: "Import Servers",
      ar: "استيراد سيرفرات",
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0-4-4m4 4 4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>',
    },
    {
      href: "sources.html#keysPanel",
      en: "API Keys (TMDB / OMDB)",
      ar: "مفاتيح الـ API",
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="4.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg>',
    },
    {
      href: "sources.html#backupPanel",
      en: "Backup & Restore",
      ar: "النسخ الاحتياطي",
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>',
    },
    {
      href: "sources.html#managerPanel",
      en: "Manage Servers",
      ar: "إدارة السيرفرات",
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="6.5" rx="2"/><rect x="3" y="13.5" width="18" height="6.5" rx="2"/><circle cx="7" cy="7.25" r="0.8" fill="currentColor"/><circle cx="7" cy="16.75" r="0.8" fill="currentColor"/></svg>',
    },
  ];

  let pop = null;
  let gearBtn = null;

  function closePop() {
    if (pop) pop.hidden = true;
    if (gearBtn) {
      gearBtn.classList.remove("on");
      gearBtn.setAttribute("aria-expanded", "false");
    }
  }

  function buildPop() {
    if (pop && document.body.contains(pop)) return pop;
    pop = document.createElement("div");
    pop.className = "us-mob-gear-pop";
    pop.setAttribute("role", "menu");
    pop.hidden = true;
    const ar = isAr();
    pop.innerHTML =
      '<div class="us-mob-gear-head">' + (ar ? "اختصارات سريعة" : "Quick Settings") + "</div>" +
      ITEMS.map((it) =>
        '<a class="us-mob-gear-item" role="menuitem" href="' + it.href + '">' +
        '<span class="us-mob-gear-ic">' + it.svg + "</span>" +
        "<span>" + (ar ? it.ar : it.en) + "</span>" +
        '<span class="us-mob-gear-chev">' + (ar ? "‹" : "›") + "</span>" +
        "</a>"
      ).join("");
    document.body.appendChild(pop);
    return pop;
  }

  function injectGearButton() {
    if (!document.body.classList.contains("ph")) return;
    const top = document.querySelector(".dk-top");
    if (!top) return;
    if (top.querySelector(".us-mob-gear-btn")) return;

    gearBtn = document.createElement("button");
    gearBtn.type = "button";
    gearBtn.className = "us-mob-gear-btn";
    gearBtn.setAttribute("aria-label", isAr() ? "الإعدادات والاختصارات" : "Quick settings");
    gearBtn.setAttribute("aria-haspopup", "menu");
    gearBtn.setAttribute("aria-expanded", "false");
    gearBtn.title = isAr() ? "الإعدادات والاختصارات" : "Quick settings";
    gearBtn.innerHTML = '<img class="us-enigma-ic" src="ui/enigma/settings.png" alt="">';

    gearBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const p = buildPop();
      const willOpen = p.hidden;
      p.hidden = !willOpen;
      gearBtn.classList.toggle("on", willOpen);
      gearBtn.setAttribute("aria-expanded", String(willOpen));
    });

    const themeBtn = top.querySelector(".us-mob-theme-btn");
    const srcWrap = top.querySelector("#dkSource");
    if (themeBtn && themeBtn.parentNode === top) {
      top.insertBefore(gearBtn, themeBtn);
    } else if (srcWrap && srcWrap.parentNode === top) {
      top.insertBefore(gearBtn, srcWrap);
    } else {
      top.appendChild(gearBtn);
    }
  }

  document.addEventListener("click", (e) => {
    if (!pop || pop.hidden) return;
    if (e.target.closest(".us-mob-gear-pop, .us-mob-gear-btn")) return;
    closePop();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closePop();
  });

  function bootV32() {
    injectGearButton();
    const obs = new MutationObserver(() => injectGearButton());
    obs.observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bootV32);
  else bootV32();
})();
