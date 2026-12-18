/* UltraStalker Android Native Bridge (v1.0.0)
 * Connects the v44 Mobile Royal Web UI to Native Media3/ExoPlayer,
 * SubDL + SubSource Native Subtitle Engine, Offline Foreground Downloader,
 * and Optional External VLC Player (with direct Google Play install).
 */
(function () {
  "use strict";
  const A = window.USAndroid;
  if (!A) return;

  window.US_ANDROID_APP = true;

  /* ------------------------------------------------ 0. Native Disk Persistence (Zero Data Loss) */
  const PERSIST_KEYS = [
    "us-web-profiles", "us-web-text-profiles", "us-web-disabled",
    "us-web-favorites", "us-portal-favorites", "us-watch-history-v1", "us-desk-watching", "us_api_keys_v1", "us_theme", "us-web-last-src", "us-web-ptab"
  ];
  (function restoreFromNativeDisk() {
    try {
      if (!A.loadWebState) return;
      const hasLocal = !!localStorage.getItem("us-web-profiles") || !!localStorage.getItem("us-web-text-profiles");
      if (hasLocal) return;
      const raw = A.loadWebState();
      if (!raw) return;
      const snap = JSON.parse(raw);
      if (!snap || typeof snap !== "object") return;
      let restored = false;
      for (const k of PERSIST_KEYS) {
        if (snap[k] != null && localStorage.getItem(k) === null) {
          localStorage.setItem(k, String(snap[k]));
          restored = true;
        }
      }
      if (restored && !sessionStorage.getItem("us_restored_once")) {
        sessionStorage.setItem("us_restored_once", "1");
        location.reload();
      }
    } catch (_) {}
  })();
  let diskSaveTimer = null;
  function scheduleDiskSave() {
    if (!A.saveWebState) return;
    clearTimeout(diskSaveTimer);
    diskSaveTimer = setTimeout(() => {
      try {
        const snap = {};
        for (const k of PERSIST_KEYS) {
          const v = localStorage.getItem(k);
          if (v !== null) snap[k] = v;
        }
        A.saveWebState(JSON.stringify(snap));
      } catch (_) {}
    }, 250);
  }

  /* ------------------------------------------------ 1. Seed Built-in TMDB Key & Sync API Keys to Native */
  (function seedDefaultTmdbKey() {
    try {
      const raw = localStorage.getItem("us_api_keys_v1");
      const obj = raw ? (JSON.parse(raw) || {}) : {};
      if (!obj.TMDB_API_KEY && !obj.TMDB_READ_TOKEN) {
        obj.TMDB_API_KEY = "2208020ff9a4a8cf342d479c71495b10";
        obj.TMDB_READ_TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiIyMjA4MDIwZmY5YTRhOGNmMzQyZDQ3OWM3MTQ5NWIxMCIsIm5iZiI6MTc5NzU5MTQzNS4xNiwic3ViIjoiNmIyNTExOGI3NDU4MDlhMTM1NDA1MDIxIiwic2NvcGVzIjpbImFwaV9yZWFkIl0sInZlcnNpb24iOjF9._hOkzUzncb7sE0jGpA1YOg24qOTE3QqqP89RgXeV8Zg";
        localStorage.setItem("us_api_keys_v1", JSON.stringify(obj));
      }
    } catch (_) {}
  })();
  function syncKeysToNative() {
    try {
      const raw = localStorage.getItem("us_api_keys_v1");
      if (!raw) return;
      const obj = JSON.parse(raw) || {};
      A.syncApiKeys(String(obj.SUBDL_API_KEY || ""), String(obj.SUBSOURCE_API_KEY || ""));
    } catch (_) {}
  }
  syncKeysToNative();
  scheduleDiskSave();
  const origSetItem = localStorage.setItem.bind(localStorage);
  localStorage.setItem = function (k, v) {
    origSetItem(k, v);
    if (k === "us_api_keys_v1") setTimeout(syncKeysToNative, 50);
    if (PERSIST_KEYS.includes(k)) scheduleDiskSave();
  };

  /* ------------------------------------------------ 2. Sync Status Bar Theme */
  const THEME_HEX = {
    emerald: "#102c24",
    obsidian: "#080a0d",
    sapphire: "#091324",
  };
  function syncThemeBar() {
    try {
      const cls = (document.documentElement.className + " " + document.body.className).toLowerCase();
      const attr = (document.documentElement.getAttribute("data-theme") || localStorage.getItem("us_theme") || "emerald").toLowerCase();
      let hex = THEME_HEX.emerald;
      if (cls.includes("obsidian") || attr.includes("obsidian")) hex = THEME_HEX.obsidian;
      else if (cls.includes("sapphire") || attr.includes("sapphire")) hex = THEME_HEX.sapphire;
      A.setThemeColor(hex);
    } catch (_) {}
  }
  syncThemeBar();
  const themeObs = new MutationObserver(syncThemeBar);
  themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme"] });

  /* ------------------------------------------------ 3. Hook Native Playback */
  function toast(msg) {
    if (typeof window.usMobToast === "function") {
      window.usMobToast(msg);
    }
  }

  async function prepareAndPlayNative(row) {
    if (!row || !row.id) return;
    const title = row.title || row.raw_title || row.name || "UltraStalker";
    toast("جاري تجهيز البث…");
    try {
      const res = await fetch("api/browse/prepare?item=" + encodeURIComponent(row.id), { cache: "no-store" });
      const j = await res.json();
      if (!res.ok || !j.stream) throw new Error(j.error || "Stream unavailable");
      const streamUrl = new URL(j.stream, location.href).href;
      const isLive = !!(j.live || j.media_type === "itv" || row.live || row.media_type === "itv");
      const headersJson = JSON.stringify(j.headers || {});
      let resumeSec = Number(row.resumeAt) || 0;
      if (!isLive && !row.forceRestart && resumeSec <= 0 && typeof window.usGetWatchProgress === "function") {
        const saved = window.usGetWatchProgress(row);
        if (saved && saved.seconds >= 10) resumeSec = saved.seconds;
      }
      const resumeMs = Math.max(0, Math.floor(resumeSec * 1000));
      const actSer = (function(){ try { return typeof activeSeries !== "undefined" ? activeSeries : null; } catch(_) { return null; } })();
      const actSea = (function(){ try { return typeof activeSeason !== "undefined" ? activeSeason : null; } catch(_) { return null; } })();
      const seriesObj = row.watchSeries || ((row.season || row.episode || row.media_type === "episode") ? actSer : null);
      const watchMeta = {
        id: String(row.id || ""),
        title: j.title || title,
        media_type: isLive ? "itv" : (seriesObj ? "episode" : (j.media_type || row.media_type || "vod")),
        season: row.season || row.season_num || (actSea ? (actSea.season_number || actSea.number || 0) : 0),
        episode: row.episode || row.episode_num || row.number || 0,
        seriesId: seriesObj ? String(seriesObj.id || "") : "",
        seriesTitle: seriesObj ? String(seriesObj.title || seriesObj.raw_title || seriesObj.name || "") : "",
        poster: (seriesObj && (seriesObj.poster || seriesObj.cover)) || row.poster || row.cover || row.screenshot_uri || "",
        account: (document.getElementById("browseAccount") && document.getElementById("browseAccount").value) || "",
      };
      scheduleDiskSave();
      if (A.playWithMeta) {
        A.playWithMeta(streamUrl, j.title || title, isLive, headersJson, "", "", resumeMs, JSON.stringify(watchMeta));
      } else {
        A.play(streamUrl, j.title || title, isLive, headersJson, "", "", resumeMs);
      }
    } catch (e) {
      toast("تعذر تشغيل البث: " + (e && e.message ? e.message : "خطأ"));
    }
  }

  async function prepareAndDownload(row) {
    if (!row || !row.id) return;
    const title = row.title || row.raw_title || row.name || "Video";
    toast("جاري تحضير رابط التحميل…");
    try {
      const res = await fetch("api/browse/prepare?item=" + encodeURIComponent(row.id), { cache: "no-store" });
      const j = await res.json();
      if (!res.ok || !j.stream) throw new Error(j.error || "Stream unavailable");
      if (j.live || j.media_type === "itv") {
        toast("التحميل متاح للأفلام والمسلسلات فقط");
        return;
      }
      const streamUrl = new URL(j.stream, location.href).href;
      const poster = row.poster || row.screenshot_uri || row.cover || "";
      A.startDownload(String(row.id), j.title || title, streamUrl, poster, j.media_type || "vod");
      toast("بدأ التحميل في الخلفية ✓");
      openAndroidSheet("downloads");
    } catch (e) {
      toast("تعذر بدء التحميل: " + (e && e.message ? e.message : "خطأ"));
    }
  }
  window.usAndroidDownloadRow = prepareAndDownload;

  window.usAndroidSyncProgress = function () {
    try {
      if (!A.consumeLastProgress) return;
      const raw = A.consumeLastProgress();
      if (!raw) return;
      const data = JSON.parse(raw);
      if (!data || !data.meta) return;
      if (typeof window.usRecordWatchProgress === "function") {
        window.usRecordWatchProgress(data.meta, data.seconds, data.duration);
        scheduleDiskSave();
      }
    } catch (_) {}
  };
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) window.usAndroidSyncProgress();
  });


  // Hook openPlayerSheet once DOM + scripts finish loading
  function installPlayerHook() {
    if (window.__usAndroidPlayerHooked) return;
    if (typeof window.openPlayerSheet !== "function") return;
    window.__usAndroidPlayerHooked = true;
    window.openPlayerSheet = function (row) {
      return prepareAndPlayNative(row);
    };
  }
  setTimeout(installPlayerHook, 250);
  setTimeout(installPlayerHook, 1000);
  window.addEventListener("load", installPlayerHook);

  /* ------------------------------------------------ 4. Inject Download Button in Movie/Series Modals */
  function injectDownloadButtons() {
    // Watch for movie/episode play buttons in detail sheets and attach a sibling Download pill
    const detailPlayBtns = document.querySelectorAll(
      "[data-action='play'], .usm-detail-play, .usx-play-btn, #detailPlayBtn"
    );
    detailPlayBtns.forEach((btn) => {
      if (btn.dataset.usDlAttached) return;
      const parent = btn.parentElement;
      if (!parent) return;
      btn.dataset.usDlAttached = "1";
      const dlBtn = document.createElement("button");
      dlBtn.type = "button";
      dlBtn.className = "us-and-dl-btn";
      dlBtn.textContent = "⬇ تحميل أوفلاين";
      dlBtn.onclick = (ev) => {
        ev.stopPropagation();
        const row = window.__usActiveDetailItem || window.currentDetailItem || null;
        if (row && row.id) {
          prepareAndDownload(row);
        } else {
          openAndroidSheet("downloads");
        }
      };
      parent.appendChild(dlBtn);
    });
  }
  setInterval(injectDownloadButtons, 1200);

  /* ------------------------------------------------ 5. Luxury Downloads & Player Settings UI */
  const style = document.createElement("style");
  style.textContent = `
    .us-and-top-btn {
      position: relative;
      width: 36px; height: 36px;
      border-radius: 50%;
      border: 1px solid rgba(230,200,140,.32);
      background: rgba(255,255,255,.07);
      color: #E6C88C;
      display: inline-flex; align-items: center; justify-content: center;
      font-size: 16px; cursor: pointer;
      backdrop-filter: blur(12px);
      margin-inline-start: 6px;
    }
    .us-and-badge {
      position: absolute; top: -3px; right: -3px;
      min-width: 16px; height: 16px; padding: 0 4px;
      border-radius: 999px;
      background: #E6C88C; color: #111;
      font-size: 10px; font-weight: 800;
      display: none; align-items: center; justify-content: center;
    }
    .us-and-dl-btn {
      margin-inline-start: 8px;
      padding: 10px 14px;
      border-radius: 999px;
      border: 1px solid rgba(230,200,140,.45);
      background: rgba(230,200,140,.14);
      color: #E6C88C;
      font-weight: 700; font-size: 13px;
      cursor: pointer;
    }
    #usAndroidSheet {
      position: fixed; inset: 0; z-index: 99999;
      background: rgba(0,0,0,.68);
      backdrop-filter: blur(8px);
      display: none; align-items: flex-end; justify-content: center;
      font-family: system-ui, -apple-system, sans-serif;
    }
    #usAndroidSheet.open { display: flex; }
    .us-and-card {
      width: 100%; max-width: 540px; max-height: 82vh;
      background: linear-gradient(180deg, rgba(18,46,38,.97), rgba(10,24,20,.99));
      border-top: 1px solid rgba(230,200,140,.35);
      border-radius: 22px 22px 0 0;
      padding: 16px 16px 22px;
      color: #fff;
      display: flex; flex-direction: column; gap: 12px;
      overflow: hidden;
    }
    .us-and-head {
      display: flex; align-items: center; justify-content: space-between;
    }
    .us-and-tabs {
      display: grid; grid-template-columns: 1fr 1fr; gap: 8px;
      background: rgba(0,0,0,.28); padding: 4px; border-radius: 14px;
      border: 1px solid rgba(255,255,255,.08);
    }
    .us-and-tab {
      border: 0; border-radius: 11px; padding: 9px 10px;
      background: transparent; color: rgba(255,255,255,.72);
      font-weight: 700; font-size: 13px; cursor: pointer;
    }
    .us-and-tab.active {
      background: linear-gradient(135deg, #E6C88C, #c6a15b);
      color: #111;
    }
    .us-and-body {
      overflow-y: auto; display: flex; flex-direction: column; gap: 10px;
      padding-bottom: 6px;
    }
    .us-and-item {
      background: rgba(255,255,255,.06);
      border: 1px solid rgba(230,200,140,.22);
      border-radius: 14px; padding: 12px;
      display: flex; flex-direction: column; gap: 8px;
    }
    .us-and-progress {
      height: 6px; border-radius: 999px;
      background: rgba(255,255,255,.12); overflow: hidden;
    }
    .us-and-progress > div {
      height: 100%; background: linear-gradient(90deg, #E6C88C, #f7e3b5);
      transition: width .3s ease;
    }
    .us-and-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .us-and-pill {
      border: 1px solid rgba(230,200,140,.35);
      background: rgba(230,200,140,.14); color: #E6C88C;
      border-radius: 999px; padding: 6px 12px;
      font-size: 12px; font-weight: 700; cursor: pointer;
    }
    .us-and-pill.gold {
      background: linear-gradient(135deg, #E6C88C, #c6a15b);
      color: #111; border: 0;
    }
    .us-and-pill.danger {
      border-color: rgba(255,100,100,.4); color: #ff8e8e; background: rgba(255,80,80,.12);
    }
    #usVlcTipBanner {
      position: fixed; left: 12px; right: 12px; bottom: 86px; z-index: 99990;
      background: linear-gradient(135deg, rgba(16,44,36,.97), rgba(10,22,18,.98));
      border: 1px solid rgba(230,200,140,.45);
      border-radius: 16px; padding: 12px 14px;
      box-shadow: 0 12px 32px rgba(0,0,0,.55);
      color: #fff; font-size: 13px; direction: rtl;
      display: flex; flex-direction: column; gap: 10px;
    }
  `;
  document.head.appendChild(style);

  let activeTab = "downloads";
  let refreshTimer = null;

  const sheet = document.createElement("div");
  sheet.id = "usAndroidSheet";
  sheet.innerHTML = `
    <div class="us-and-card" dir="rtl">
      <div class="us-and-head">
        <strong style="color:#E6C88C;font-size:15px;">UltraStalker Android</strong>
        <button id="usAndClose" class="us-and-pill" type="button">إغلاق ✕</button>
      </div>
      <div class="us-and-tabs">
        <button class="us-and-tab active" data-tab="downloads" type="button">⬇ التحميلات الأوفلاين</button>
        <button class="us-and-tab" data-tab="player" type="button">🎬 المشغل و VLC</button>
      </div>
      <div class="us-and-body" id="usAndBody"></div>
    </div>
  `;
  document.body.appendChild(sheet);

  sheet.addEventListener("click", (e) => {
    if (e.target === sheet) closeAndroidSheet();
  });
  sheet.querySelector("#usAndClose").onclick = closeAndroidSheet;
  sheet.querySelectorAll(".us-and-tab").forEach((btn) => {
    btn.onclick = () => {
      activeTab = btn.dataset.tab;
      sheet.querySelectorAll(".us-and-tab").forEach((b) => b.classList.toggle("active", b === btn));
      renderSheetBody();
    };
  });

  function formatBytes(b) {
    if (!b || b <= 0) return "0 MB";
    if (b >= 1024 * 1024 * 1024) return (b / (1024 * 1024 * 1024)).toFixed(2) + " GB";
    return (b / (1024 * 1024)).toFixed(1) + " MB";
  }

  function renderSheetBody() {
    const body = document.getElementById("usAndBody");
    if (!body) return;

    if (activeTab === "player") {
      const pref = A.getDefaultPlayer();
      const hasVlc = A.isVlcInstalled();
      body.innerHTML = `
        <div class="us-and-item">
          <div class="us-and-row">
            <strong>المشغل المدمج الشامل (LibVLC Engine)</strong>
            <button class="us-and-pill ${pref === "builtin" ? "gold" : ""}" id="usPickBuiltin" type="button">
              ${pref === "builtin" ? "مُفعّل ✓" : "اختيار"}
            </button>
          </div>
          <div style="font-size:12px;color:rgba(255,255,255,.72);">
            يشغّل كل صيغ الفيديو والصوت (TS / HLS / MKV / 4K / HEVC / DTS / EAC3) مباشرة جوا التطبيق مع الترجمة الأونلاين (SubDL + SubSource) ومزامنة فورية بدون تقطيع.
          </div>
        </div>
        <div class="us-and-item">
          <div class="us-and-row">
            <strong>مشغل VLC الخارجي (اختياري)</strong>
            <span style="font-size:11px;color:${hasVlc ? "#8ef0b0" : "#E6C88C"};">
              ${hasVlc ? "مثبت على جهازك ✓" : "غير مثبت"}
            </span>
          </div>
          <div style="font-size:12px;color:rgba(255,255,255,.72);">
            لمشاهدة مثالية مع كل صيغ الصوت والفيديو النادرة (DTS / EAC3 / 4K TS) بدون زيادة حجم التطبيق.
          </div>
          <div class="us-and-row" style="margin-top:4px;">
            ${
              hasVlc
                ? `<button class="us-and-pill ${pref === "vlc" ? "gold" : ""}" id="usPickVlc" type="button">${pref === "vlc" ? "مُفعّل كافتراضي ✓" : "تعيين VLC كافتراضي"}</button>`
                : `<button class="us-and-pill gold" id="usGetVlc" type="button">تحميل VLC من Google Play</button>`
            }
          </div>
        </div>
        <div class="us-and-item">
          <div class="us-and-row">
            <strong>تحديثات التطبيق (GitHub)</strong>
            <span style="font-size:11px;color:#E6C88C;">v${A.getVersion ? A.getVersion() : "1.0.0"}</span>
          </div>
          <div style="font-size:12px;color:rgba(255,255,255,.72);">
            يتحقق التطبيق تلقائياً من K3bOra/UltraStalker-Android ويُحدث مباشرة من الداخل.
          </div>
          <div class="us-and-row" style="margin-top:4px;">
            <button class="us-and-pill gold" id="usCheckUpd" type="button">فحص التحديثات الآن</button>
          </div>
        </div>
      `;
      const b1 = document.getElementById("usPickBuiltin");
      if (b1) b1.onclick = () => { A.setDefaultPlayer("builtin"); renderSheetBody(); toast("تم تفعيل المشغل المدمج"); };
      const b2 = document.getElementById("usPickVlc");
      if (b2) b2.onclick = () => { A.setDefaultPlayer("vlc"); renderSheetBody(); toast("تم تفعيل VLC كمشغل افتراضي"); };
      const b3 = document.getElementById("usGetVlc");
      if (b3) b3.onclick = () => { A.openVlcPlayStore(); };
      const b4 = document.getElementById("usCheckUpd");
      if (b4) b4.onclick = () => { if (A.checkForUpdates) A.checkForUpdates(true); };
      return;
    }

    // Downloads tab
    let items = [];
    try { items = JSON.parse(A.getDownloadsJson() || "[]"); } catch (_) {}
    if (!items.length) {
      body.innerHTML = `
        <div class="us-and-item" style="text-align:center;padding:24px 12px;color:rgba(255,255,255,.7);">
          لا توجد أفلام أو حلقات محملة حالياً.<br/>
          افتح أي فيلم أو حلقة واضغط <b>تحميل أوفلاين</b> لمشاهدته بدون إنترنت.
        </div>
      `;
      return;
    }

    body.innerHTML = items.map((it) => {
      const pct = it.progress || 0;
      const statusLabel = {
        QUEUED: "في الانتظار…",
        DOWNLOADING: `جاري التحميل (${pct}%)`,
        PAUSED: `متوقف مؤقتاً (${pct}%)`,
        COMPLETED: "مكتمل — جاهز أوفلاين ✓",
        FAILED: "فشل: " + (it.error || "خطأ"),
      }[it.status] || it.status;
      return `
        <div class="us-and-item" data-dl-id="${it.id}">
          <div class="us-and-row">
            <strong style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${it.title}</strong>
            <span style="font-size:11px;color:#E6C88C;">${formatBytes(it.downloadedBytes)}${it.totalBytes ? " / " + formatBytes(it.totalBytes) : ""}</span>
          </div>
          <div class="us-and-progress"><div style="width:${pct}%"></div></div>
          <div class="us-and-row">
            <span style="font-size:11px;color:rgba(255,255,255,.72);">${statusLabel}</span>
            <div style="display:flex;gap:6px;">
              ${it.status === "COMPLETED" ? `<button class="us-and-pill gold" data-act="play" data-id="${it.id}" type="button">▶ تشغيل</button>` : ""}
              ${it.status === "DOWNLOADING" ? `<button class="us-and-pill" data-act="pause" data-id="${it.id}" type="button">إيقاف</button>` : ""}
              ${(it.status === "PAUSED" || it.status === "FAILED") ? `<button class="us-and-pill gold" data-act="resume" data-id="${it.id}" type="button">استكمال</button>` : ""}
              <button class="us-and-pill danger" data-act="delete" data-id="${it.id}" type="button">حذف</button>
            </div>
          </div>
        </div>
      `;
    }).join("");

    body.querySelectorAll("button[data-act]").forEach((btn) => {
      btn.onclick = () => {
        const id = btn.dataset.id;
        const act = btn.dataset.act;
        if (act === "play") { closeAndroidSheet(); A.playOffline(id); }
        else if (act === "pause") { A.pauseDownload(id); setTimeout(renderSheetBody, 250); }
        else if (act === "resume") { A.resumeDownload(id); setTimeout(renderSheetBody, 250); }
        else if (act === "delete") { A.deleteDownload(id); setTimeout(renderSheetBody, 250); }
      };
    });
  }

  function openAndroidSheet(tab) {
    if (tab) activeTab = tab;
    sheet.querySelectorAll(".us-and-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === activeTab));
    sheet.classList.add("open");
    renderSheetBody();
    clearInterval(refreshTimer);
    refreshTimer = setInterval(() => {
      if (sheet.classList.contains("open") && activeTab === "downloads") renderSheetBody();
    }, 1000);
  }

  function closeAndroidSheet() {
    sheet.classList.remove("open");
    clearInterval(refreshTimer);
  }
  window.usAndroidOpenSheet = openAndroidSheet;

  /* ------------------------------------------------ 6. Top-Bar Downloads/Player Button */
  function attachTopButton() {
    if (document.getElementById("usAndroidTopBtn")) return;
    const anchor = document.querySelector(".top-actions, .dk-top-actions, header .actions, #themeBtn")?.parentElement;
    if (!anchor) return;
    const btn = document.createElement("button");
    btn.id = "usAndroidTopBtn";
    btn.type = "button";
    btn.className = "us-and-top-btn";
    btn.title = "التحميلات والمشغل";
    btn.innerHTML = `⬇<span class="us-and-badge" id="usAndDlBadge"></span>`;
    btn.onclick = () => openAndroidSheet("downloads");
    anchor.appendChild(btn);

    setInterval(() => {
      try {
        const list = JSON.parse(A.getDownloadsJson() || "[]");
        const active = list.filter((x) => x.status === "DOWNLOADING" || x.status === "QUEUED").length;
        const badge = document.getElementById("usAndDlBadge");
        if (badge) {
          badge.style.display = active > 0 ? "inline-flex" : "none";
          badge.textContent = String(active);
        }
      } catch (_) {}
    }, 2000);
  }
  setTimeout(attachTopButton, 400);
  setTimeout(attachTopButton, 1500);

  /* ------------------------------------------------ 7. Optional First-Run VLC Banner */
  function maybeShowVlcBanner() {
    if (A.isVlcInstalled() || A.hasSeenVlcPrompt()) return;
    if (document.getElementById("usVlcTipBanner")) return;
    const tip = document.createElement("div");
    tip.id = "usVlcTipBanner";
    tip.innerHTML = `
      <div><strong style="color:#E6C88C;">لمشاهدة مثالية 🎬</strong><br/>التطبيق يعمل بمشغل مدمج سريع وخفيف، ولأفضل دعم لكل صيغ الصوت (DTS/EAC3) يمكنك تحميل مشغل <b>VLC</b> اختيارياً من Google Play.</div>
      <div style="display:flex;gap:8px;justify-content:flex-end;">
        <button class="us-and-pill" id="usVlcDismiss" type="button">لاحقاً</button>
        <button class="us-and-pill gold" id="usVlcInstall" type="button">تحميل VLC من Google Play</button>
      </div>
    `;
    document.body.appendChild(tip);
    document.getElementById("usVlcDismiss").onclick = () => {
      A.markVlcPromptSeen();
      tip.remove();
    };
    document.getElementById("usVlcInstall").onclick = () => {
      A.markVlcPromptSeen();
      tip.remove();
      A.openVlcPlayStore();
    };
  }
  // VLC prompt is inside Player & Settings sheet (clean home screen)
  setTimeout(() => { try { if (A.checkForUpdates) A.checkForUpdates(false); } catch (_) {} }, 4500);

  /* ------------------------------------------------ 8. Android Hardware Back Handler */
  window.usAndroidHandleBack = function () {
    if (sheet.classList.contains("open")) {
      closeAndroidSheet();
      return true;
    }
    const ps = document.getElementById("playerSheet");
    if (ps && !ps.classList.contains("hidden")) {
      ps.classList.add("hidden");
      return true;
    }
    const openModal = document.querySelector(".usm-sheet.open, .modal:not(.hidden), .usx-modal:not(.hidden)");
    if (openModal) {
      const closeBtn = openModal.querySelector(".close, [data-close], .usm-sheet-close");
      if (closeBtn) { closeBtn.click(); return true; }
      openModal.classList.add("hidden");
      openModal.classList.remove("open");
      return true;
    }
    return false;
  };
})();
