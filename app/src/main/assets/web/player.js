/* Ultra Stalker Web — the in-page player ("Ultra Player").

   One player, one set of controls, two engines underneath:
     • Browser engine: the page's own <video> (hardware decoding) fed by mpegts.js for
       live MPEG-TS, hls.js for HLS, or a plain src for movie files.
     • Ultra engine: libmedia AVPlayer — FFmpeg decoders compiled to WebAssembly, so it
       plays what browsers can't (AC-3 / E-AC-3 / MP2 sound, HEVC, MPEG-2, MKV…).

   Like a desktop app with VLC built in, the user never chooses: each stream walks a
   plan (browser → Ultra with hardware → Ultra in software → picture-only for live) and
   the first step that plays wins. The step that worked is remembered per channel, so
   the next time it opens straight away. A watchdog reconnects dropped live streams,
   a start timer reports streams that never answer, and the settings menu offers audio
   tracks, subtitles, picture fit, the engine choice, VLC and the link. */
(function () {
  "use strict";
  const HERE = ((document.currentScript && document.currentScript.src) || location.href).replace(/[^/]*$/, "");
  const ENGINE_WASM = "https://cdn.jsdelivr.net/gh/zhaohappy/libmedia@1.3.1/dist";
  const START_TIMEOUT = 22000; // ms without a picture before moving on
  const STALL_LIMIT = 9000; // ms a live picture may freeze before reconnecting
  const MAX_RECONNECT = 4;
  // One language at a time (English, or Arabic when the program is set to Arabic).
  const AR = !!(window.USLang && window.USLang.ar);
  const L = (en, ar) => (AR ? ar : en);

  const css = `
.usp{position:fixed;inset:0;z-index:200;display:flex;align-items:center;justify-content:center;background:rgba(4,3,2,.86);backdrop-filter:blur(14px);padding:18px}
.usp.hidden{display:none}
.usp-card{position:relative;width:min(1320px,100%);border-radius:24px;overflow:hidden;border:1.5px solid transparent;background:linear-gradient(155deg,rgba(26,20,12,.98),rgba(10,8,6,.98) 58%,rgba(31,25,16,.9)) padding-box,linear-gradient(var(--us-edge),var(--us-edge)) border-box;box-shadow:0 30px 90px rgba(0,0,0,.65),0 0 90px -40px rgba(240,190,80,.6)}
.usp-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px 12px 18px}
.usp-title{min-width:0}.usp-title strong{display:block;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#fbf6e6}.usp-title small{display:block;color:#e3c46f;font-size:11px;margin-top:3px;letter-spacing:.04em}
.usp-btns{display:flex;gap:8px;flex:none}
.usp-btn{appearance:none;height:40px;min-width:40px;padding:0 14px;border-radius:999px;border:1px solid rgba(240,222,180,.28);color:#fff3d0;font:inherit;font-size:12.5px;font-weight:700;line-height:1;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;background:rgba(30,23,13,.85);transition:background .2s,color .2s}
.usp-btn:hover{background:var(--foil);color:#1a1306}
.usp-btn.x{font-size:22px;padding:0;width:40px}
.usp-stage{position:relative;background:#000;aspect-ratio:16/9;max-height:calc(100vh - 140px);width:100%;overflow:hidden;user-select:none;-webkit-user-select:none}
.usp-stage video{width:100%;height:100%;display:block;background:#000;object-fit:contain}
.usp-stage[data-fit=fill] video,.usp-stage[data-fit=fill] .usp-engine video{object-fit:cover!important}
.usp-stage[data-fit=stretch] video{object-fit:fill!important}
.usp-stage.idle{cursor:none}
/* subtitles from the engine: clear white, above the controls while they show */
.usp-engine .ASS-box{transform:translateY(-78px);transition:transform .3s ease}
.usp-stage.idle .usp-engine .ASS-box{transform:translateY(-20px)}
.usp-engine .ASS-dialogue span{color:#fff!important;font-weight:600!important;text-shadow:0 2px 6px rgba(0,0,0,.95),0 0 2px #000,0 0 1px #000!important;-webkit-text-stroke:0!important}
.usp-mh{padding:2px 4px 10px;font-size:15px;font-weight:700;color:#fff}
.usp-empty{padding:9px 12px;border-radius:12px;font-size:13px;color:#a99f8c;background:rgba(255,240,210,.035)}
.usp-menu button.usp-cta{margin-top:14px;justify-content:center;text-align:center;background:var(--foil)!important;color:#1a1306!important;font-weight:700;border-radius:14px;box-shadow:0 10px 24px -12px rgba(226,192,124,.8)}
.usp-hint{margin:8px 4px 2px;font-size:11.5px;line-height:1.5;color:#a99f8c}
.usp-hint .ar{display:block;direction:rtl;margin-top:4px}
.usp-ic.stop svg{fill:currentColor;stroke:none;width:17px;height:17px}
.usp-vlchole{position:absolute;inset:0;z-index:1;background:#000;display:none}
.usp-stage.vlcmode .usp-vlchole{display:block}
.usp-stage.vlcmode video{visibility:hidden}
.usp-msg{position:absolute;inset:0;z-index:5;display:flex;flex-direction:column;gap:14px;align-items:center;justify-content:center;text-align:center;padding:24px;color:#eadfc5;font-size:14px;line-height:1.7;pointer-events:none}
.usp-msg.err{background:radial-gradient(70% 80% at 50% 40%,rgba(30,22,10,.92),rgba(4,3,2,.96));pointer-events:auto}
.usp-msg b{font-size:18px;color:#fff6dc}
.usp-msg .ar{direction:rtl;font-size:15px;color:#e5cfa4}
.usp-msg small{color:#cdb98a;font-size:12px;max-width:640px}
.usp-diag{max-width:640px;padding:10px 14px;border-radius:12px;background:rgba(0,0,0,.4);border:1px solid rgba(240,222,180,.14);font-size:11.5px;line-height:1.6;color:#bfb08e;text-align:left;font-family:ui-monospace,Menlo,Consolas,monospace;direction:ltr}
.usp-acts{display:flex;gap:10px;flex-wrap:wrap;justify-content:center}
.usp-msg .loader{margin-right:8px}
.usp-spin{width:46px;height:46px;border-radius:50%;border:3px solid rgba(240,222,180,.15);border-top-color:#e2c07c;animation:uspSpin .9s linear infinite;filter:drop-shadow(0 0 10px rgba(226,192,124,.6))}
@keyframes uspSpin{to{transform:rotate(360deg)}}
.usp-engine{position:absolute;inset:0;z-index:1;background:#000}
.usp-engine canvas,.usp-engine video{width:100%!important;height:100%!important;object-fit:contain}
/* controls */
.usp-ui{position:absolute;inset:0;z-index:4;pointer-events:none}
.usp-osd{position:absolute;left:18px;top:16px;display:flex;align-items:center;gap:10px;max-width:70%;padding:8px 14px 8px 10px;border-radius:14px;background:rgba(12,9,5,.72);border:1px solid rgba(240,222,180,.22);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);opacity:0;transform:translateY(-8px);transition:opacity .3s,transform .3s}
.usp-osd.on{opacity:1;transform:none}
.usp-facts{display:flex;gap:5px;flex-wrap:wrap}
.usp-facts em{font-style:normal;padding:2px 7px;border-radius:7px;font-size:10px;font-weight:600;letter-spacing:.04em;color:#f1e6cc;background:rgba(255,246,225,.08);border:1px solid rgba(232,211,164,.2)}
.usp-osd b{font-size:14px;color:#fff6dc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.usp-osd i,.usp-tag{font-style:normal;flex:none;padding:3px 8px;border-radius:999px;font-size:9.5px;font-weight:800;letter-spacing:.1em;color:#1a1306;background:var(--foil)}
.usp-osd i.b{color:#f3e2b4;background:rgba(240,222,180,.14)}
.usp-bar{position:absolute;left:0;right:0;bottom:0;padding:44px 14px 12px;background:linear-gradient(0deg,rgba(6,4,2,.92),rgba(6,4,2,.55) 55%,rgba(6,4,2,0));pointer-events:auto;transition:opacity .3s,transform .3s}
.usp-stage.idle .usp-bar,.usp-stage.idle .usp-osd{opacity:0;transform:translateY(10px);pointer-events:none}
.usp-seek{display:flex;align-items:center;gap:10px;margin:0 6px 6px;font-size:12px;color:#e9dcbc;font-variant-numeric:tabular-nums}
.usp-seek input{flex:1}
.usp-row{display:flex;align-items:center;gap:6px}
.usp-row .sp{flex:1}
.usp-ic{appearance:none;flex:none;width:40px;height:40px;border-radius:12px;border:0;background:none;color:#f6e7b8;cursor:pointer;display:grid;place-items:center;transition:background .2s,color .2s,transform .15s}
.usp-ic:hover{background:rgba(240,222,180,.12);color:#fff}
.usp-ic:active{transform:scale(.92)}
.usp-ic svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.usp-ic.pp{width:46px;height:46px;border-radius:50%;background:var(--foil);color:#1a1306;box-shadow:0 8px 24px -8px rgba(226,192,124,.8)}
.usp-ic.pp svg{fill:currentColor;stroke:none}
.usp-ic[hidden]{display:none}
.usp-ic.skip-back svg,.usp-ic.skip-forward svg{width:28px;height:28px;stroke-width:1.8}
.usp-ic:disabled{opacity:.35;cursor:default;transform:none}
.usp-live{display:inline-flex;align-items:center;gap:6px;margin:0 6px;padding:4px 10px;border-radius:999px;font-size:11px;font-weight:800;letter-spacing:.1em;color:#ffd9d9;background:rgba(255,70,70,.14);border:1px solid rgba(255,90,90,.35)}
.usp-live:before{content:"";width:7px;height:7px;border-radius:50%;background:#ff4d4d;box-shadow:0 0 10px #ff4d4d;animation:uspBlink 1.6s ease-in-out infinite}
@keyframes uspBlink{50%{opacity:.35}}
.usp-time{margin:0 6px;font-size:12.5px;color:#e9dcbc;font-variant-numeric:tabular-nums}
.usp-vol{display:flex;align-items:center}
.usp-vol input{width:0;opacity:0;transition:width .25s,opacity .25s}
.usp-vol:hover input,.usp-vol input:focus{width:90px;opacity:1}
.usp input[type=range]{-webkit-appearance:none;appearance:none;height:4px;border-radius:4px;background:linear-gradient(90deg,#e2c07c var(--p,0%),rgba(240,222,180,.22) var(--p,0%));cursor:pointer}
.usp input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;border-radius:50%;background:#fff3cf;box-shadow:0 0 0 3px rgba(226,192,124,.45)}
.usp input[type=range]::-moz-range-thumb{width:14px;height:14px;border:0;border-radius:50%;background:#fff3cf}
.usp-unmute{position:absolute;right:16px;top:16px;z-index:6;pointer-events:auto;display:none;align-items:center;gap:8px;padding:9px 14px;border-radius:999px;border:0;cursor:pointer;font:inherit;font-size:12.5px;font-weight:700;color:#1a1306;background:var(--foil);box-shadow:0 10px 30px -10px rgba(226,192,124,.9)}
.usp-unmute.on{display:inline-flex}
/* settings */
.usp-menu{position:absolute;right:14px;bottom:76px;z-index:7;width:min(300px,calc(100% - 28px));max-height:calc(100% - 100px);overflow:auto;pointer-events:auto;padding:8px;border-radius:18px;background:linear-gradient(165deg,rgba(60,44,18,.9),rgba(16,12,8,.95) 45%) padding-box,linear-gradient(var(--us-edge),var(--us-edge)) border-box;border:1px solid transparent;box-shadow:0 30px 60px -20px rgba(0,0,0,.9);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);display:none;scrollbar-width:thin}
.usp-menu.on{display:block;animation:uspPop .18s ease-out}
@keyframes uspPop{from{opacity:0;transform:translateY(6px) scale(.98)}}
.usp-menu h4{margin:8px 10px 6px;font-size:10.5px;font-weight:800;letter-spacing:.16em;text-transform:uppercase;color:#e2c07c}
.usp-menu button,.usp-menu a{appearance:none;display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:9px 10px;border:0;border-radius:11px;background:none;color:#efe4c9;font:inherit;font-size:13px;text-align:left;cursor:pointer;text-decoration:none}
.usp-menu button:hover,.usp-menu a:hover{background:rgba(240,222,180,.1)}
.usp-menu button.on{color:#fff6dc;background:rgba(226,192,124,.16)}
.usp-menu button.on:after{content:"";width:8px;height:8px;border-radius:50%;background:#e2c07c;box-shadow:0 0 10px #e2c07c}
.usp-menu small{color:#a99c80;font-size:11px}
.usp-seg{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:3px;margin:2px 4px 8px;padding:3px;border-radius:999px;background:rgba(8,7,6,.5);box-shadow:inset 0 1px 3px rgba(0,0,0,.55),0 0 0 1px rgba(232,211,164,.22)}
.usp-menu .usp-seg button{justify-content:center;height:32px;padding:0 8px;border:0;border-radius:999px;background:none;color:#cfc3a8;font-size:12.5px;font-weight:500}
.usp-menu .usp-seg button:hover{background:rgba(255,246,225,.06);color:#fff6e3}
.usp-menu .usp-seg button.on{color:#1a1306;font-weight:600;background:var(--foil);box-shadow:0 6px 16px -8px rgba(226,192,124,.8),inset 0 1px rgba(255,255,255,.5)}
.usp-menu .usp-seg button.on:after{display:none}
.usp-now{margin:0 10px 4px;font-size:11.5px;color:#a99f8a}.usp-now b{color:#e6cb8c;font-weight:600}
.usp-info{margin:2px 4px 6px;padding:4px 12px;border-radius:14px;background:rgba(8,7,6,.42);box-shadow:inset 0 1px 3px rgba(0,0,0,.5),0 0 0 1px rgba(232,211,164,.16)}
.usp-info div{display:flex;justify-content:space-between;gap:12px;padding:7px 0;font-size:12px;border-top:1px solid rgba(232,211,164,.08)}
.usp-info div:first-child{border-top:0}
.usp-info span{color:#a99f8a}.usp-info b{color:#f1e6cc;font-weight:500;text-align:right;font-variant-numeric:tabular-nums}
.usp-menu hr{border:0;border-top:1px solid rgba(240,222,180,.12);margin:6px 4px}
.usp-note{position:absolute;left:14px;right:14px;bottom:86px;z-index:6;display:none;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 14px;border-radius:14px;background:rgba(14,10,6,.9);border:1px solid rgba(226,192,124,.4);color:#eadfc8;font-size:12.5px;line-height:1.5;pointer-events:auto}
.usp-note .ar{direction:rtl;flex:1 1 100%;color:#d6c7a6}
.usp-note .usp-btn{height:32px;margin-inline-start:auto}
@media(max-width:760px){.usp{padding:0}.usp-card{border-radius:0;border-left:0;border-right:0}.usp-stage{max-height:none}.usp-head .usp-btn.vlc{display:none}.usp-vol input{display:none}.usp-ic{width:38px;height:38px}.usp-bar{padding:36px 8px 8px}.usp-ic.pip{display:none}}
.player-option.web{border-color:rgba(201,155,48,.5)!important}
body.usp-direct #playerSheet{display:none!important}
.usp.docked{position:absolute;inset:0;z-index:2;padding:0;background:#000;backdrop-filter:none;border-radius:inherit;overflow:hidden}
.usp.docked .usp-card{width:100%;height:100%;border:0;border-radius:inherit;background:#000;box-shadow:none;display:flex;flex-direction:column}
.usp.docked .usp-head{display:none}
.usp.docked .usp-stage{flex:1;aspect-ratio:auto;max-height:none;height:100%}
.usp-stage:fullscreen{width:100%;height:100%;max-height:none;aspect-ratio:auto}
.usp.expanded{position:fixed;inset:0;z-index:1000;width:100%;height:100%;height:100dvh;box-sizing:border-box;
  padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  background:#000;backdrop-filter:none;border-radius:0}
.usp.expanded .usp-card{width:100%;height:100%;display:flex;flex-direction:column;border:0;border-radius:0;background:#000;box-shadow:none}
.usp.expanded .usp-head{flex:none}
.usp.expanded .usp-stage{flex:1;min-height:0;height:auto;max-height:none;aspect-ratio:auto}
`;
  // mpegts.js posts a few late messages after a stream is unloaded (its emitter is gone by
  // then). They are harmless; keep them out of the console.
  window.addEventListener("unhandledrejection", (e) => {
    const r = e.reason;
    if (r && /reading 'emit'|reading "emit"|_emitter/.test(String(r.message || r)) && /mpegts/.test(String(r.stack || ""))) e.preventDefault();
  });
  const style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);

  const I = {
    back10: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4.5a8 8 0 1 1-7.4 4.9"/><path d="M14.6 1.9 12 4.5l2.6 2.6"/><text x="12" y="15.4" text-anchor="middle" fill="currentColor" stroke="none" font-size="7.4" font-weight="700" letter-spacing="-.2">10</text></svg>',
    forward10: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4.5a8 8 0 1 0 7.4 4.9"/><path d="M9.4 1.9 12 4.5 9.4 7.1"/><text x="12" y="15.4" text-anchor="middle" fill="currentColor" stroke="none" font-size="7.4" font-weight="700" letter-spacing="-.2">10</text></svg>',
    play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>',
    prev: '<svg viewBox="0 0 24 24"><path d="M18 6 9 12l9 6z"/><path d="M6 6v12"/></svg>',
    next: '<svg viewBox="0 0 24 24"><path d="m6 6 9 6-9 6z"/><path d="M18 6v12"/></svg>',
    vol: '<svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>',
    mute: '<svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="m16 9.5 5 5m0-5-5 5"/></svg>',
    gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/></svg>',
    tracks: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="3.2"/><path d="M6.8 12.6h3.4M12.6 12.6h4.6M6.8 15.6h6.2M15.4 15.6h1.8"/></svg>',
    stop: '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2.2"/></svg>',
    pip: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="11.5" width="7" height="5.5" rx="1"/></svg>',
    full: '<svg viewBox="0 0 24 24"><path d="M4 9V5a1 1 0 0 1 1-1h4M20 9V5a1 1 0 0 0-1-1h-4M4 15v4a1 1 0 0 0 1 1h4M20 15v4a1 1 0 0 1-1 1h-4"/></svg>',
    exitFull: '<svg viewBox="0 0 24 24"><path d="M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5"/></svg>',
  };

  const loaded = {};
  function lib(src) {
    if (!loaded[src]) {
      loaded[src] = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = src;
        s.onload = resolve;
        s.onerror = () => {
          delete loaded[src];
          reject(new Error("could not load " + src.split("/").pop()));
        };
        document.head.appendChild(s);
      });
    }
    return loaded[src];
  }
  const store = {
    get(k, d) {
      try {
        const v = localStorage.getItem(k);
        return v === null ? d : v;
      } catch (_) {
        return d;
      }
    },
    set(k, v) {
      try {
        if (v === null) localStorage.removeItem(k);
        else localStorage.setItem(k, String(v));
      } catch (_) {}
    },
  };
  function viaRelay(url, headers) {
    try {
      const base = window.USEngine.relayBase();
      if (base && url.indexOf(base + "/") === 0) return url;
      return window.USEngine.relayUrl(url, headers);
    } catch (_) {
      return url;
    }
  }
  const pictureFitKey = () => window.US_APP && current?.live ? "us-fit-live" : "us-fit";
  const pictureFit = () => store.get(pictureFitKey(), "fit");
  const esc = (t) => String(t || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  function vlcHref(ticket) {
    const url = String(ticket.stream || ticket.url || "");
    const ua = navigator.userAgent || "";
    if (/android/i.test(ua)) return "intent://" + url.replace(/^\w+:\/\//, "") + "#Intent;scheme=" + (url.split(":")[0] || "https") + ";package=org.videolan.vlc;action=android.intent.action.VIEW;type=video/*;end";
    if (/iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && "ontouchend" in document)) return "vlc-x-callback://x-callback-url/stream?url=" + encodeURIComponent(url);
    return "data:audio/x-mpegurl;charset=utf-8," + encodeURIComponent("#EXTM3U\n#EXTINF:-1," + (ticket.title || "Ultra Stalker") + "\n" + url + "\n");
  }
  function codecName(c) {
    const s = String(c || "").toLowerCase();
    if (/^(hvc1|hev1)/.test(s)) return "HEVC (H.265)";
    if (/^ec-?3/.test(s)) return "E-AC-3 (Dolby)";
    if (/^ac-?3/.test(s)) return "AC-3 (Dolby)";
    if (/mp4v|mpeg2|m2v/.test(s)) return "MPEG-2";
    return c || "";
  }
  function fmtClock(sec) {
    const t = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0");
  }

  /* ------------------------------------------------------------------ plans
     A plan is the ordered list of ways to try one stream. */
  const STEP_LABEL = { native: "Playing here", engine: "Ultra engine", soft: "Ultra engine · software", vlc: "VLC", mute: "Picture only" };
  /* Native GPU player inside the Windows program (VLC). */
  const NV = (window.usNative && window.usNative.vlc) || null;
  const hasVlc = () => !!(NV && NV.available);
  /* How many seconds to keep ahead before showing live video (like VLC's network
     caching). More = fewer stutters on shaky lines, a little later start. */
  const BUFFER = { fast: 1.2, normal: 3, smooth: 6 };
  function bufferSecs() {
    return BUFFER[store.get("us-buffer", "normal")] || 3;
  }
  function engineMode() {
    const m = store.get("us-player-engine", "auto"); // auto | vlc | browser | ultra
    if (m === "mpv") return "auto";
    if (m === "vlc" && !hasVlc()) return "auto";
    return m;
  }
  const isIOSDevice = () => /iPhone|iPad|iPod/i.test(navigator.userAgent || "") || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const IOS_SILENT_WAV = "data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";
  let iosBridge = null;
  function ensureIOSAudioBridge(startNow) {
    if (!isIOSDevice()) return;
    try {
      if (!iosBridge) {
        iosBridge = document.createElement("audio");
        iosBridge.setAttribute("playsinline", "");
        iosBridge.setAttribute("webkit-playsinline", "");
        iosBridge.setAttribute("x-webkit-airplay", "deny");
        iosBridge.loop = true;
        iosBridge.preload = "auto";
        iosBridge.volume = 0.01;
        iosBridge.src = IOS_SILENT_WAV;
      }
      if (startNow && iosBridge.paused) {
        const pr = iosBridge.play();
        if (pr && pr.catch) pr.catch(() => {});
      }
    } catch (_) {}
  }
  function stopIOSAudioBridge() {
    try {
      if (iosBridge && !iosBridge.paused) iosBridge.pause();
    } catch (_) {}
  }
  function unlockIOSWebAudio() {
    if (!isIOSDevice()) return;
    ensureIOSAudioBridge(true);
    try {
      const AV = window.AVPlayer && (window.AVPlayer.default || window.AVPlayer);
      const ctx = AV && AV.audioContext;
      if (ctx) {
        if (ctx.state === "suspended" || ctx.state === "interrupted") {
          ctx.resume().catch(() => {});
        }
        try {
          const buf = ctx.createBuffer(1, 1, ctx.sampleRate || 44100);
          const srcNode = ctx.createBufferSource();
          srcNode.buffer = buf;
          srcNode.connect(ctx.destination);
          srcNode.start(0);
        } catch (_) {}
      }
    } catch (_) {}
  }
  function setPlaybackAudioSession() {
    unlockIOSWebAudio();
  }
  if (isIOSDevice()) {
    const onGesture = () => {
      if (current && !current._noAudio) {
        unlockIOSWebAudio();
        if (isEngine() && eng) {
          try { eng.setVolume(A.muted() ? 0 : (A.vol() || 1), true); } catch (_) {}
          if (eng.isSuspended && eng.isSuspended() && typeof eng.resume === "function") {
            eng.resume().catch(() => {});
          }
        }
      }
    };
    document.addEventListener("touchend", onGesture, { capture: true, passive: true });
    document.addEventListener("click", onGesture, { capture: true, passive: true });
  }
  function planFor(ticket, key) {
    const live = !!ticket.live;
    const mode = engineMode();
    let plan;
    const mem = key ? store.get("us-eng:" + key, "") : "";
    const ext = streamExt(ticket);
    if (mode === "browser") plan = ["native"];
    else if (mode === "vlc") plan = ["vlc", "native", "engine", "soft"];
    else if (mode === "ultra") plan = ["engine", "soft", "native"];
    else if (hasVlc()) plan = mem ? ["vlc", "native", "engine", "soft"] : ["native", "vlc", "engine", "soft"];
    else if (isIOSDevice() && ext !== "mkv" && !(live && ext === "ts")) plan = ["native", "engine", "soft"];
    else if (mem === "1" || ext === "mkv") plan = ["engine", "soft", "native"];
    else plan = ["native", "engine", "soft"];
    if (live) plan.push("mute");
    return plan;
  }

  /* ------------------------------------------------------------------ state */
  let box, stage, video, msg, title, sub, vlc, copyBtn, ui, bar, osd, menu, unmuteBtn;
  let hls = null, ts = null, eng = null, engBox = null;
  let vs = null, vlcOn = false, nativeBackend = null, vlcPoll = 0, vlcPlace = 0, vlcLast = "", pausedAt = 0;
  let alive = 0, info = null, started = false, current = null, opts = {};
  let autoplayMuted = false;
  let lastT = 0, lastMove = 0, playingSince = 0, startTimer = 0, tick = 0, idleTimer = 0, gate = 0, clickTimer = 0, copyResetTimer = 0;
  function ahead() {
    try {
      const b = video.buffered;
      for (let i = b.length - 1; i >= 0; i--) if (b.start(i) <= video.currentTime + 0.3) return b.end(i) - video.currentTime;
      return b.length ? b.end(b.length - 1) - video.currentTime : 0;
    } catch (_) {
      return 0;
    }
  }
  /* Live: hold the picture until enough is buffered, then play smoothly. Used at the
     start and whenever the buffer runs dry (instead of stuttering every second). */
  function holdForBuffer(my, again) {
    if (!current || !current.live || isEngine() || !video) return false;
    const need = again ? Math.max(1.5, bufferSecs()) : bufferSecs();
    if (ahead() >= need) return false;
    clearInterval(gate);
    if (!video.paused) video.pause();
    current._holding = true;
    const t0 = Date.now();
    let best = ahead(), grewAt = Date.now();
    gate = setInterval(() => {
      if (my !== alive || !current) return clearInterval(gate);
      const a = ahead();
      if (a > best + 0.05) {
        best = a;
        grewAt = Date.now();
      } else if (Date.now() - grewAt > 8000) {
        // nothing new is arriving: the line dropped, open it again
        clearInterval(gate);
        current._holding = false;
        return reconnect("stall");
      }
      if (started) show('<div class="usp-spin"></div><small>Buffering ' + Math.min(100, Math.round((a / need) * 100)) + "%</small>");
      if (a >= need || Date.now() - t0 > 15000) {
        clearInterval(gate);
        current._holding = false;
        video.play().catch(() => {});
      }
    }, 200);
    return true;
  }

  const step = () => (current && current._plan ? current._plan[current._step || 0] : "native");
  const isEngine = () => step() === "engine" || step() === "soft";
  const isVlc = () => step() === "vlc";
  const activeNative = () => (nativeBackend || NV);

  /* Accumulate relative seeks while a backend is still reporting the old position.
   The bundle embeds this small, dependency-free controller in the shared player. */
function createSeekController({ read, duration, apply, changed = () => {}, delay = 120,
  now = Date.now, schedule = setTimeout, cancel = clearTimeout }) {
  let target = null, dirty = false, timer = null, flight = null, revision = 0, generation = 0, expires = 0;

  function time() {
    const actual = Number(read()) || 0;
    if (target !== null && !dirty && !flight && (Math.abs(actual - target) < 1.5 || now() > expires)) target = null;
    return target === null ? actual : target;
  }
  function arm(ms = delay) {
    if (timer !== null) cancel(timer);
    timer = schedule(flush, ms);
  }
  function flush() {
    timer = null;
    if (flight || !dirty || target === null) return;
    dirty = false;
    const value = target, sent = revision, session = generation;
    const pending = Promise.resolve().then(() => {
      if (session === generation) return apply(value);
    }).then(() => {
      if (sent === revision) expires = now() + 6000;
    }).catch(() => {
      if (sent === revision) target = null;
    }).finally(() => {
      if (flight !== pending) return;
      flight = null;
      if (dirty) arm(0);
      changed();
    });
    flight = pending;
  }
  function to(value) {
    const end = Number(duration());
    if (!Number.isFinite(value) || !(end > 0)) return;
    target = Math.max(0, Math.min(end, value));
    revision++;
    dirty = true;
    expires = now() + 6000;
    arm();
    changed();
  }
  function reset() {
    generation++;
    revision++;
    target = null;
    dirty = false;
    expires = 0;
    if (timer !== null) cancel(timer);
    timer = null;
  }
  return { time, to, by: (seconds) => to(time() + seconds), reset };
}

  const seeks = createSeekController({ read: () => A.rawTime(), duration: () => A.duration(),
    apply: (seconds) => A.seekBackend(seconds), changed: () => refresh() });

  /* ------------------------------------------------------------------ one API over both engines */
  const A = {
    paused() {
      if (current && current._halted) return true;
      if (isVlc()) return !vs || !!vs.paused;
      if (isEngine()) return !eng || eng.getStatus() === 8;
      return !video || video.paused;
    },
    async toggle() {
      if (soundBlocked() || A.muted()) enableSound();
      if (current && current._halted) return resume();
      const live = current && current.live;
      // Live: pause holds the picture; play jumps back to what is on air now.
      if (live && A.paused() && pausedAt && Date.now() - pausedAt > 1500) {
        pausedAt = 0;
        return restart(Object.assign({}, current, { _reconnects: 0 }));
      }
      pausedAt = A.paused() ? 0 : Date.now();
      if (isVlc()) {
        if (vs) vs.paused = !vs.paused;
        return activeNative().cmd(vs && vs.paused ? "pause" : "play");
      }
      if (isEngine()) {
        if (!eng) return;
        if (eng.getStatus() === 8) await eng.play().catch(() => {});
        else await eng.pause().catch(() => {});
      } else if (video) video.paused ? video.play().catch(() => {}) : video.pause();
    },
    time() { return seeks.time(); },
    rawTime() {
      if (isVlc()) return vs ? vs.time || 0 : 0;
      if (isEngine()) {
        try {
          return eng ? Number(eng.currentTime || 0) / 1000 : 0;
        } catch (_) {
          return 0;
        }
      }
      return video ? video.currentTime : 0;
    },
    duration() {
      if (current && current.live) return 0;
      if (isVlc()) return vs ? vs.length || 0 : 0;
      if (isEngine()) {
        try {
          return eng ? Number(eng.getDuration() || 0) / 1000 : 0;
        } catch (_) {
          return 0; // not loaded yet
        }
      }
      return video && isFinite(video.duration) ? video.duration : 0;
    },
    seek(sec) {
      if (current && current.live) return;
      return seeks.to(sec);
    },
    seekBy(delta) {
      if (current && current.live) return;
      return seeks.by(delta);
    },
    seekBackend(sec) {
      if (isVlc()) {
        return activeNative().cmd("seek", String(Math.max(0, Math.floor(sec))));
      }
      if (isEngine()) return eng && eng.seek(BigInt(Math.max(0, Math.floor(sec * 1000))));
      else if (video) video.currentTime = Math.max(0, sec);
    },
    vol() {
      return Math.min(1, Math.max(0, +store.get("us-vol", "1") || 0));
    },
    muted() {
      return store.get("us-muted", "0") === "1";
    },
    applyVol() {
      const v = A.vol(), m = A.muted();
      if (vlcOn && activeNative()) activeNative().cmd("volume", String(m ? 0 : Math.round(v * 256)));
      if (video) {
        video.volume = v;
        video.muted = m || autoplayMuted || !!(current && current._noAudio);
      }
      if (eng) {
        try {
          eng.setVolume(m ? 0 : v, true);
        } catch (_) {}
      }
    },
    setVol(v) {
      store.set("us-vol", Math.min(1, Math.max(0, v)).toFixed(2));
      if (v > 0) enableSound();
      else A.applyVol();
    },
    toggleMute() {
      if (A.muted() || !A.vol() || soundBlocked()) return enableSound();
      store.set("us-muted", "1");
      A.applyVol();
    },
    audioTracks() {
      try {
        return A._audioTracks();
      } catch (_) {
        return [];
      }
    },
    _audioTracks() {
      if (isVlc()) return vs && vs.atracks && vs.atracks.length > 1 ? vs.atracks : [];
      if (isEngine() && eng) {
        let cur = -1;
        try {
          cur = eng.getSelectedAudioStreamId();
        } catch (_) {}
        return (eng.getStreams() || [])
          .filter((s) => /audio/i.test(String(s.mediaType)))
          .map((s, i) => ({ id: s.id, on: s.id === cur, label: trackLabel(s.metadata, i, codecOf(s)) }));
      }
      if (hls && hls.audioTracks && hls.audioTracks.length > 1) return hls.audioTracks.map((t, i) => ({ id: i, on: i === hls.audioTrack, label: trackLabel({ language: t.lang, title: t.name }, i) }));
      if (video && video.audioTracks && video.audioTracks.length > 1) return [...video.audioTracks].map((t, i) => ({ id: i, on: t.enabled, label: trackLabel({ language: t.language, title: t.label }, i) }));
      return [];
    },
    selectAudio(id) {
      if (isVlc()) return activeNative().cmd("atrack", String(id)).then(vlcTracks);
      if (isEngine() && eng) eng.selectAudio(id).catch(() => {});
      else if (hls) hls.audioTrack = id;
      else if (video && video.audioTracks) [...video.audioTracks].forEach((t, i) => (t.enabled = i === id));
    },
    subTracks() {
      try {
        return A._subTracks();
      } catch (_) {
        return [];
      }
    },
    _subTracks() {
      if (isVlc()) return vs && vs.stracks ? vs.stracks : [];
      if (isEngine() && eng) {
        let cur = -1;
        try {
          cur = eng.getSelectedSubtitleStreamId();
        } catch (_) {}
        return (eng.getStreams() || [])
          .filter((s) => /subtitle/i.test(String(s.mediaType)))
          .map((s, i) => ({ id: s.id, on: s.id === cur && store.get("us-subs", "1") === "1", label: trackLabel(s.metadata, i) }));
      }
      if (hls && hls.subtitleTracks && hls.subtitleTracks.length) return hls.subtitleTracks.map((t, i) => ({ id: i, on: i === hls.subtitleTrack, label: trackLabel({ language: t.lang, title: t.name }, i) }));
      if (video && video.textTracks) return [...video.textTracks].filter((t) => /subtitles|captions/.test(t.kind)).map((t, i) => ({ id: i, on: t.mode === "showing", label: trackLabel({ language: t.language, title: t.label }, i) }));
      return [];
    },
    selectSub(id) {
      if (isVlc()) {
        store.set("us-subs", id < 0 ? "0" : "1");
        return activeNative().cmd("strack", String(id)).then(vlcTracks);
      }
      if (isEngine() && eng) {
        if (id < 0) {
          store.set("us-subs", "0");
          eng.setSubtitleEnable(false);
        } else {
          store.set("us-subs", "1");
          eng.setSubtitleEnable(true);
          eng.selectSubtitle(id).catch(() => {});
        }
      } else if (hls) hls.subtitleTrack = id;
      else if (video && video.textTracks) [...video.textTracks].filter((t) => /subtitles|captions/.test(t.kind)).forEach((t, i) => (t.mode = i === id ? "showing" : "disabled"));
    },
    setFit(fit) {
      store.set(pictureFitKey(), fit);
      if (stage) stage.dataset.fit = fit;
      if (vlcOn && activeNative()) activeNative().fit(fit);
      if (eng) {
        try {
          eng.setRenderMode(fit === "fill" ? 1 : 0);
        } catch (_) {}
      }
    },
  };
  const LANGS = { ar: "Arabic", ara: "Arabic", en: "English", eng: "English", fr: "French", fre: "French", fra: "French", de: "German", ger: "German", deu: "German", es: "Spanish", spa: "Spanish", tr: "Turkish", tur: "Turkish", it: "Italian", ita: "Italian", ru: "Russian", rus: "Russian", fa: "Persian", per: "Persian", ku: "Kurdish", kur: "Kurdish", und: "" };
  function soundBlocked() {
    return autoplayMuted || (isEngine() && !!eng?.isSuspended?.());
  }
  function enableSound() {
    setPlaybackAudioSession();
    const my = alive;
    const wasBlocked = autoplayMuted;
    autoplayMuted = false;
    store.set("us-muted", "0");
    if (!A.vol()) store.set("us-vol", "1");
    A.applyVol();
    if (isEngine() && eng) {
      unlockIOSWebAudio();
      try { eng.setVolume(A.vol() || 1, true); } catch (_) {}
      if (typeof eng.resume === "function") {
        eng.resume().catch(() => {}).finally(() => {
          try { eng.setVolume(A.vol() || 1, true); } catch (_) {}
          if (my === alive) refresh();
        });
      }
    } else if (wasBlocked) {
      video.play().catch((error) => {
        if (my !== alive || error?.name !== "NotAllowedError") return;
        autoplayMuted = true;
        A.applyVol();
        video.play().catch(() => {});
        refresh();
      });
    }
    refresh();
  }
  function trackLabel(meta, i, codec) {
    const m = meta || {};
    const lang = String(m.language || m.lang || "").toLowerCase();
    const name = LANGS[lang] !== undefined ? LANGS[lang] : lang.toUpperCase();
    const t = String(m.title || m.name || m.label || "").trim();
    return [t || name || "Track " + (i + 1), codec].filter(Boolean).join(" · ");
  }
  function codecOf(s) {
    try {
      const id = s.codecparProxy && s.codecparProxy.codecId;
      return { 86019: "AC-3", 86056: "E-AC-3", 86017: "MP3", 86016: "MP2", 86018: "AAC", 86076: "Opus", 86020: "DTS" }[id] || "";
    } catch (_) {
      return "";
    }
  }

  /* ------------------------------------------------------------------ UI */
  function build() {
    if (box) return;
    box = document.createElement("div");
    box.className = "usp hidden";
    box.innerHTML =
      '<div class="usp-card" role="dialog" aria-modal="true"><div class="usp-head"><div class="usp-title"><strong></strong><small></small></div>' +
      '<div class="usp-btns"><button type="button" class="usp-btn copy-link" aria-label="Copy stream link" hidden></button><a class="usp-btn vlc">▶ VLC</a><button type="button" class="usp-btn x" aria-label="Close">×</button></div></div>' +
      '<div class="usp-stage"><video playsinline autoplay></video><div class="usp-vlchole"></div><div class="usp-msg"></div>' +
      '<div class="usp-ui"><div class="usp-osd"><b></b><i></i><span class="usp-facts"></span></div>' +
      '<div class="usp-bar"><div class="usp-seek"><span class="c">0:00</span><input type="range" min="0" max="1000" value="0" aria-label="Seek"><span class="d">0:00</span></div>' +
      '<div class="usp-row">' +
      `<button type="button" class="usp-ic prev" aria-label="Previous channel" title="Previous channel (↑)">${I.prev}</button>` +
      `<button type="button" class="usp-ic skip-back" aria-label="Back 10 seconds" title="${L("Back 10 seconds", "رجوع 10 ثواني")}">${I.back10}</button>` +
      `<button type="button" class="usp-ic pp" aria-label="Play / pause" title="Pause (Space)">${I.pause}</button>` +
      `<button type="button" class="usp-ic skip-forward" aria-label="Forward 10 seconds" title="${L("Forward 10 seconds", "قدّام 10 ثواني")}">${I.forward10}</button>` +
      `<button type="button" class="usp-ic stop" aria-label="Stop" title="Stop">${I.stop}</button>` +
      `<button type="button" class="usp-ic next" aria-label="Next channel" title="Next channel (↓)">${I.next}</button>` +
      '<span class="usp-live">LIVE</span><span class="usp-time"></span>' +
      `<div class="usp-vol"><button type="button" class="usp-ic mute" aria-label="Sound (M)">${I.vol}</button><input type="range" min="0" max="100" aria-label="Volume"></div>` +
      '<span class="sp"></span><span class="usp-tag" hidden>ULTRA</span>' +
      `<button type="button" class="usp-ic trk" aria-label="Audio &amp; subtitles" title="Audio &amp; subtitles">${I.tracks}</button>` +
      `<button type="button" class="usp-ic gear" aria-label="Settings">${I.gear}</button>` +
      `<button type="button" class="usp-ic pip" aria-label="Picture in picture">${I.pip}</button>` +
      `<button type="button" class="usp-ic full" aria-label="Full screen (F)">${I.full}</button>` +
      "</div></div><div class=\"usp-menu\" role=\"menu\"></div></div>" +
      '<button type="button" class="usp-unmute">' + I.mute.replace("<svg", '<svg width="16" height="16" style="fill:none;stroke:currentColor;stroke-width:2"') + " " + L("Tap for sound", "اضغط لتشغيل الصوت") + "</button>" +
      "</div></div>";
    document.body.appendChild(box);
    stage = box.querySelector(".usp-stage");
    video = box.querySelector("video");
    msg = box.querySelector(".usp-msg");
    title = box.querySelector(".usp-title strong");
    sub = box.querySelector(".usp-title small");
    vlc = box.querySelector(".usp-btn.vlc");
    copyBtn = box.querySelector(".usp-btn.copy-link");
    const COPY_ICO = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
    const CHECK_ICO = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
    const resetCopyBtn = () => {
      if (!copyBtn) return;
      copyBtn.classList.remove("copied");
      copyBtn.innerHTML = COPY_ICO + "<span>" + L("Copy Link", "نسخ الرابط") + "</span>";
      copyBtn.title = L("Copy direct stream link for download manager", "نسخ الرابط المباشر للتحميل");
    };
    resetCopyBtn();
    if (copyBtn) {
      copyBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const rawUrl = String((current && (current.stream || current.url)) || "").trim();
        if (!rawUrl) return;
        let ok = false;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(rawUrl);
            ok = true;
          }
        } catch (_) {}
        if (!ok) {
          try {
            const ta = document.createElement("textarea");
            ta.value = rawUrl;
            ta.setAttribute("readonly", "");
            ta.style.cssText = "position:fixed;opacity:0;pointer-events:none";
            document.body.appendChild(ta);
            ta.select();
            ok = document.execCommand("copy");
            ta.remove();
          } catch (_) {}
        }
        if (ok) {
          clearTimeout(copyResetTimer);
          copyBtn.classList.add("copied");
          copyBtn.innerHTML = CHECK_ICO + "<span>" + L("Copied", "تم النسخ") + "</span>";
          if (usX && usX.toast) usX.toast(L("Stream link copied", "تم نسخ رابط الفيلم/الحلقة"));
          copyResetTimer = setTimeout(resetCopyBtn, 1600);
        }
      });
    }
    ui = box.querySelector(".usp-ui");
    bar = box.querySelector(".usp-bar");
    osd = box.querySelector(".usp-osd");
    menu = box.querySelector(".usp-menu");
    unmuteBtn = box.querySelector(".usp-unmute");
    stage.dataset.fit = pictureFit();
    box.querySelector(".usp-btn.x").addEventListener("click", close);
    box.addEventListener("click", (e) => e.target === box && !box.classList.contains("docked") && close());

    const q = (s) => bar.querySelector(s);
    q(".pp").onclick = () => Promise.resolve(A.toggle()).then(refresh);
    q(".stop").onclick = halt;
    q(".skip-back").onclick = () => A.seekBy(-10);
    q(".skip-forward").onclick = () => A.seekBy(10);
    q(".prev").onclick = () => opts.onPrev && opts.onPrev();
    q(".next").onclick = () => opts.onNext && opts.onNext();
    q(".mute").onclick = () => {
      A.toggleMute();
      refresh();
    };
    q(".usp-vol input").oninput = (e) => {
      A.setVol(+e.target.value / 100);
      refresh();
    };
    const seek = q(".usp-seek input");
    seek.oninput = () => {
      const d = A.duration();
      q(".usp-seek .c").textContent = fmtClock((seek.value / 1000) * d);
      paint(seek);
    };
    seek.onchange = () => A.seek((seek.value / 1000) * A.duration());
    q(".gear").onclick = (e) => {
      e.stopPropagation();
      menu.classList.contains("on") && menu.dataset.kind !== "tracks" ? menu.classList.remove("on") : openMenu();
    };
    q(".trk").onclick = (e) => {
      e.stopPropagation();
      menu.classList.contains("on") && menu.dataset.kind === "tracks" ? menu.classList.remove("on") : openMenu("tracks");
    };
    q(".pip").onclick = () => {
      if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
      else if (video && video.requestPictureInPicture && !isEngine()) video.requestPictureInPicture().catch(() => {});
    };
    q(".full").onclick = fullscreen;
    document.addEventListener("fullscreenchange", updateFullscreenButton);
    video.addEventListener("webkitbeginfullscreen", updateFullscreenButton);
    video.addEventListener("webkitendfullscreen", updateFullscreenButton);
    if (window.ResizeObserver) new ResizeObserver(resizeEngine).observe(stage);
    box.addEventListener("touchend", () => {
      setPlaybackAudioSession();
      if (current && !current._noAudio && (soundBlocked() || A.muted())) enableSound();
    }, { passive: true });
    unmuteBtn.onclick = (e) => {
      e.stopPropagation();
      enableSound();
    };
    menu.addEventListener("click", (e) => e.stopPropagation());

    // show the controls on movement, hide them when idle
    const wake = () => {
      stage.classList.remove("idle");
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => !menu.classList.contains("on") && !A.paused() && stage.classList.add("idle"), 3200);
    };
    stage.addEventListener("mousemove", wake);
    stage.addEventListener("touchstart", wake, { passive: true });
    stage.addEventListener("click", (e) => {
      if (e.button !== 0) return;
      if (e.target.closest(".usp-bar,.usp-menu,.usx-drawer,.usp-msg.err,.usp-unmute,.usp-note,.usp-head")) return;
      if (menu.classList.contains("on")) return menu.classList.remove("on");
      if (matchMedia("(hover: none)").matches) return; // touch: a tap only wakes the controls
      if (current && !current.live) {
        clearTimeout(clickTimer);
        clickTimer = setTimeout(() => {
          clickTimer = 0;
          if (current && !current.live) Promise.resolve(A.toggle()).then(refresh);
          wake();
        }, 230);
      }
    });
    stage.addEventListener("dblclick", (e) => {
      if (e.target.closest(".usp-bar,.usp-menu,.usx-drawer,.usp-head")) return;
      clearTimeout(clickTimer);
      clickTimer = 0;
      fullscreen();
    });
    usX.build(wake);

    document.addEventListener("keydown", (e) => {
      if (box.classList.contains("hidden")) return;
      const docked = box.classList.contains("docked");
      if (/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || "") && document.activeElement.type !== "range") return;
      const k = e.key;
      const live = current && current.live;
      if (usX.key(e)) {
        e.preventDefault();
        wake();
        refresh();
        return;
      }
      if (k === "Escape") {
        if (menu.classList.contains("on")) menu.classList.remove("on");
        else if (box.classList.contains("expanded") || document.fullscreenElement === stage) fullscreen();
        else if (!docked) close();
        else return;
      } else if (k === " " || k === "k") Promise.resolve(A.toggle()).then(refresh);
      else if (k === "m" || k === "M") A.toggleMute();
      else if (k === "f" || k === "F") fullscreen();
      else if (!live && (k === "ArrowRight" || k === "ArrowLeft")) A.seekBy(k === "ArrowRight" ? 10 : -10);
      else if (live && (k === "ArrowUp" || k === "PageUp" || k === "ChannelUp") && opts.onPrev) opts.onPrev();
      else if (live && (k === "ArrowDown" || k === "PageDown" || k === "ChannelDown") && opts.onNext) opts.onNext();
      else if (!live && (k === "ArrowUp" || k === "ArrowDown")) A.setVol(A.vol() + (k === "ArrowUp" ? 0.1 : -0.1));
      else return;
      e.preventDefault();
      wake();
      refresh();
    });

    video.addEventListener("playing", () => {
      if (isEngine()) return;
      onStarted();
      if (current && current._noAudio) note("Playing without sound — this channel's audio doesn't decode here. Use VLC for sound.", "القناة شغالة من غير صوت لأن صيغة الصوت مش بتشتغل هنا. للصوت شغّلها بـ VLC.");
    });
    video.addEventListener("waiting", () => {
      if (!started || isEngine()) return;
      if (!holdForBuffer(alive, true)) show('<div class="usp-spin"></div>');
    });
    video.addEventListener("timeupdate", () => {
      if (isEngine()) return;
      if (msg.classList.contains("err") && video.currentTime > lastT + 1 && !video.paused) show("");
      else if (started && !msg.classList.contains("err") && msg.style.display !== "none" && video.currentTime > lastT) show("");
    });
    video.addEventListener("error", () => {
      if (isEngine() || !current) return;
      const fmt = video.error && (video.error.code === 4 || video.error.code === 3);
      if ((video.error?.code === 2 && retryViaRelay()) || tryNativeHls() || escalate(fmt ? "format" : "")) return;
      fail(fmt ? "format" : "");
    });
    video.addEventListener("ended", () => current && (current.live ? reconnect("ended") : usX.ended()));
  }
  function paint(range) {
    range.style.setProperty("--p", (range.value / range.max) * 100 + "%");
  }
  function refresh() {
    if (!box || box.classList.contains("hidden")) return;
    const q = (s) => bar.querySelector(s);
    const live = !!(current && current.live);
    const paused = A.paused();
    q(".pp").innerHTML = paused ? I.play : I.pause;
    q(".pp").hidden = !current || (!current.stream && !current.url);
    q(".stop").hidden = !current || (!current.stream && !current.url) || !!current._halted;
    q(".prev").hidden = q(".next").hidden = !(live && opts.onPrev);
    q(".usp-live").style.display = live ? "" : "none";
    const d = A.duration(), t = A.time();
    q(".skip-back").hidden = q(".skip-forward").hidden = live;
    q(".skip-back").disabled = q(".skip-forward").disabled = !(d > 0) || !!current?._halted;
    q(".usp-seek").style.display = !live && d > 0 ? "" : "none";
    q(".usp-time").textContent = !live && !d && t ? fmtClock(t) : "";
    if (!live && d > 0) {
      q(".usp-seek .c").textContent = fmtClock(t);
      q(".usp-seek .d").textContent = fmtClock(d);
      const s = q(".usp-seek input");
      if (document.activeElement !== s) {
        s.value = Math.round((t / d) * 1000) || 0;
        paint(s);
      }
    }
    const muted = A.muted() || !!(current && current._noAudio);
    const blocked = !!current && !current._noAudio && soundBlocked();
    unmuteBtn.classList.toggle("on", !!current && !current._noAudio && (blocked || muted || A.vol() === 0));
    q(".mute").innerHTML = muted || blocked || !A.vol() ? I.mute : I.vol;
    const v = q(".usp-vol input");
    if (document.activeElement !== v) v.value = muted ? 0 : Math.round(A.vol() * 100);
    paint(v);
    const tag = q(".usp-tag");
    tag.hidden = !isEngine() && !isVlc();
    tag.textContent = isVlc() ? "VLC" : "ULTRA";
    q(".pip").hidden = isEngine() || isVlc() || !document.pictureInPictureEnabled;
    // Audio & subtitles: always for movies and episodes; for live when there is a choice
    q(".trk").hidden = !current || (!current.stream && !current.url) || (live && A.audioTracks().length < 2 && !A.subTracks().length);
    usX.refresh();
    if (paused) stage.classList.remove("idle");
  }
  function osdShow() {
    if (!osd || !current) return;
    osd.querySelector("b").textContent = current.title || "Ultra Stalker";
    const i = osd.querySelector("i");
    i.textContent = isVlc() ? "VLC" : isEngine() ? "ULTRA ENGINE" : current._noAudio ? "PICTURE ONLY" : current.live ? "LIVE" : "HD";
    i.className = isEngine() || isVlc() ? "" : "b";
    osd.classList.add("on");
    clearTimeout(osdShow.t);
    osdShow.t = setTimeout(() => osd.classList.remove("on"), 3500);
  }
  /* Can this way of playing list the file's own audio and subtitle tracks? (A browser
     playing an MP4 / MKV directly can't: only the first sound track and no subtitles.) */
  function canListTracks() {
    return isEngine() || isVlc() || !!hls || !!(video && video.audioTracks);
  }
  function tracksHtml(at, st) {
    const list = canListTracks();
    let h = "<h4>Audio</h4>";
    if (at.length) h += at.map((t) => `<button type="button" data-a="${t.id}" class="${t.on ? "on" : ""}">${esc(t.label)}</button>`).join("");
    else h += `<div class="usp-empty">${list ? "One sound track" : "Main sound track"}</div>`;
    h += "<h4>Subtitles</h4>";
    if (st.length) h += `<button type="button" data-s="-1" class="${st.some((t) => t.on) ? "" : "on"}">Off</button>` + st.map((t) => `<button type="button" data-s="${t.id}" class="${t.on ? "on" : ""}">${esc(t.label)}</button>`).join("");
    else h += `<div class="usp-empty">${list ? "No subtitles in this video" : "Not shown by this player"}</div>`;
    if (!list && current && !current.live)
      h += `<button type="button" data-x="alltracks" class="usp-cta">Show all audio &amp; subtitles</button><div class="usp-hint">Continues from the same moment with ${hasVlc() ? "VLC" : "the Ultra engine"}, which reads every track in the file.<span class="ar">بيكمّل من نفس اللحظة بمحرك بيقرا كل الأصوات والترجمات.</span></div>`;
    return h;
  }
  function openMenu(kind) {
    const at = A.audioTracks(), st = A.subTracks();
    const fit = pictureFit();
    const mode = engineMode();
    if (kind === "tracks") {
      menu.innerHTML = '<div class="usp-mh">Audio &amp; subtitles</div>' + tracksHtml(at, st);
      menu.dataset.kind = "tracks";
      menu.onclick = menuClick;
      menu.classList.add("on");
      menu.scrollTop = 0;
      return;
    }
    const fits = isEngine() || isVlc() ? [["fit", "Fit"], ["fill", "Fill"]] : [["fit", "Fit"], ["fill", "Fill"], ["stretch", "Stretch"]];
    let h = '<div class="usp-mh">Settings</div>' + usX.menuTop() + qualityMenu();
    h += '<h4>Picture</h4><div class="usp-seg">' + fits.map(([k, l]) => `<button type="button" data-f="${k}" class="${fit === k ? "on" : ""}">${l}</button>`).join("") + "</div>";
    if (current && current.live) {
      const bf = store.get("us-buffer", "normal");
      h += '<h4>Buffer</h4><div class="usp-seg">' + [["fast", "Fast"], ["normal", "Normal"], ["smooth", "Smooth"]].map(([k, l]) => `<button type="button" data-b="${k}" class="${bf === k ? "on" : ""}">${l}</button>`).join("") + "</div>";
    }
    h += usX.menuHtml();
    const engOpts = [["auto", "Auto"]];
    if (hasVlc()) engOpts.push(["vlc", "VLC"]);
    engOpts.push(["browser", "Browser"], ["ultra", "Ultra"]);
    h +=
      '<h4>Player engine</h4><div class="usp-seg">' +
      engOpts.map(([k, l]) => `<button type="button" data-e="${k}" class="${mode === k ? "on" : ""}">${l}</button>`).join("") +
      `</div><div class="usp-now">Now: <b>${esc(STEP_LABEL[step()] || "")}</b></div>`;
    if (hasVlc() && step() !== "vlc") h += '<button type="button" data-x="vlc">Play this with VLC</button>';
    else if (!isEngine() && !isVlc() && mode !== "browser") h += '<button type="button" data-x="ultra">Play this with Ultra engine</button>';
    h += '<h4>Stream info</h4><div class="usp-info">' + streamInfo().map((l) => {
      const i = l.indexOf(": ");
      return i > 0 ? `<div><span>${esc(l.slice(0, i))}</span><b>${esc(l.slice(i + 2))}</b></div>` : `<div><b>${esc(l)}</b></div>`;
    }).join("") + "</div>";
    const href = vlcHref(current || {});
    if (window.usNative && window.usNative.openLogs) h += '<button type="button" data-x="logs">Open program log</button>';
    h += `<hr><a href="${esc(href)}"${/^data:/.test(href) ? ' download="ultra-stalker.m3u"' : ""}>Open in VLC <small>▶</small></a><button type="button" data-x="copy">Copy stream link</button>`;
    h += usX.menuEnd();
    menu.innerHTML = h;
    menu.dataset.kind = "";
    menu.onclick = menuClick;
    menu.classList.add("on");
    menu.scrollTop = 0;
  }
  function menuClick(e) {
      e.stopPropagation();
      const b = e.target.closest("button");
      if (!b || b.disabled) return;
      if (usX.menuClick(b)) return;
      if (b.dataset.a !== undefined) A.selectAudio(+b.dataset.a);
      else if (b.dataset.s !== undefined) A.selectSub(+b.dataset.s);
      else if (b.dataset.q !== undefined && hls) {
        const level = Number(b.dataset.q);
        if (level === -1 || hls.levels[level]) {
          current._quality = level < 0 ? "" : qualityKey(hls.levels[level]);
          hls.nextLevel = level;
        }
      } else if (b.dataset.f) A.setFit(b.dataset.f);
      else if (b.dataset.b) {
        store.set("us-buffer", b.dataset.b);
        if (current) restart(Object.assign({}, current, { _reconnects: 0 }));
        return menu.classList.remove("on");
      }
      else if (b.dataset.e) {
        store.set("us-player-engine", b.dataset.e);
        if (current) restart(Object.assign({}, current, { _plan: null, _step: 0 }));
        return menu.classList.remove("on");
      } else if (b.dataset.x === "alltracks") {
        // same movie, same moment, with an engine that reads every track
        const plan = (hasVlc() ? ["vlc"] : []).concat(["engine", "soft", "native"]);
        restart(Object.assign({}, current, { _plan: plan, _step: 0, _manual: true, _resumeAt: A.time(), _openTracks: true }));
        return menu.classList.remove("on");
      } else if (b.dataset.x === "logs") {
        window.usNative.openLogs();
        return;
        return menu.classList.remove("on");
      } else if (b.dataset.x === "vlc") {
        restart(Object.assign({}, current, { _plan: ["vlc", "native", "engine", "soft"], _step: 0, _manual: true }));
        return menu.classList.remove("on");
      } else if (b.dataset.x === "ultra") {
        const plan = ["engine", "soft", "native"].concat(current.live ? ["mute"] : []);
        restart(Object.assign({}, current, { _plan: plan, _step: 0, _manual: true }));
        return menu.classList.remove("on");
      } else if (b.dataset.x === "copy") {
        const url = String((current && (current.stream || current.url)) || "");
        if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => (b.textContent = "Copied ✓"));
        return;
      }
      setTimeout(() => openMenu(menu.dataset.kind), 60);
  }
  /* Stream facts for badges: quality, frame rate, video / audio codec, channels. */
  const VCODEC = { 27: "H.264", 173: "HEVC", 2: "MPEG-2", 1: "MPEG-1", 225: "AV1", 167: "VP9", 12: "MPEG-4" };
  const ACODEC = { 86018: "AAC", 86019: "AC-3", 86056: "E-AC-3", 86017: "MPEG audio", 86016: "MPEG audio", 86076: "Opus", 86020: "DTS", 86028: "Vorbis", 86065: "AAC" };
  function prettyCodec(c) {
    const s = String(c || "").toLowerCase();
    if (/^avc|h264/.test(s)) return "H.264";
    if (/^(hvc|hev)|hevc|h265/.test(s)) return "HEVC";
    if (/^mp4a\.40/.test(s) || s === "aac") return "AAC";
    if (/^ec-?3/.test(s)) return "E-AC-3";
    if (/^ac-?3/.test(s)) return "AC-3";
    if (/mp3|mp4a\.6b|mpeg audio/.test(s)) return "MPEG audio";
    if (/opus/.test(s)) return "Opus";
    if (/mpeg2|mp2v|m2v/.test(s)) return "MPEG-2";
    return c ? String(c).split(".")[0].toUpperCase() : "";
  }
  function qualityOf(w, h) {
    const v = Math.max(h || 0, Math.round(((w || 0) * 9) / 16));
    if (!v) return "";
    if (v >= 2000) return "4K UHD";
    if (v >= 1400) return "QHD 1440p";
    if (v >= 1000) return "FHD 1080p";
    if (v >= 700) return "HD 720p";
    return "SD " + (h || v) + "p";
  }
  function qualityKey(level) {
    return [level.width, level.height, level.frameRate, level.bitrate, level.videoCodec].join("|");
  }
  function qualityMenu() {
    if (!hls || hls.levels.length < 2) return "";
    const active = hls.levels[hls.currentLevel];
    const selected = hls.manualLevel;
    const labelFor = (level) => qualityOf(level.width, level.height) || level.name;
    const activeLabel = active ? labelFor(active) : "";
    const autoLabel = activeLabel ? "Auto · " + activeLabel : "Auto";
    const auto = `<button type="button" data-q="-1" class="${selected < 0 ? "on" : ""}">${esc(autoLabel)}</button>`;
    const levels = hls.levels.map((level, index) => {
      const fps = level.frameRate > 0 ? Math.round(level.frameRate) + " fps" : "";
      const rate = level.bitrate > 0 ? (level.bitrate / 1e6).toFixed(1) + " Mb/s" : "";
      const label = [labelFor(level) || "Quality " + (index + 1), fps, rate].filter(Boolean).join(" · ");
      return `<button type="button" data-q="${index}" class="${index === selected ? "on" : ""}">${esc(label)}</button>`;
    });
    return "<h4>Quality</h4>" + auto + levels.join("");
  }
  function channelsOf(n) {
    return !n ? "" : n === 1 ? "Mono" : n === 2 ? "Stereo" : n === 6 ? "5.1" : n === 8 ? "7.1" : n + " ch";
  }
  function facts() {
    const f = { quality: "", fps: "", video: "", audio: "", channels: "", engine: isVlc() ? "VLC" : isEngine() ? "Ultra engine" : current && current._noAudio ? "Picture only" : "Browser" };
    try {
      if (isVlc()) {
        const v = (vs && vs.info) || {};
        f.quality = qualityOf(v.width, v.height);
        f.fps = v.fps > 1 ? Math.round(v.fps) + " fps" : "";
        f.video = prettyCodec(v.vcodec);
        f.audio = prettyCodec(v.acodec);
        f.channels = v.channels || "";
        return f;
      }
      if (isEngine() && eng) {
        const streams = eng.getStreams() || [];
        const vs = streams.find((x) => /video/i.test(String(x.mediaType)));
        const as = streams.find((x) => x.id === eng.getSelectedAudioStreamId()) || streams.find((x) => /audio/i.test(String(x.mediaType)));
        const st = eng.getStats();
        if (vs) {
          const cp = vs.codecparProxy || {};
          f.quality = qualityOf(cp.width || (st && st.width), cp.height || (st && st.height));
          f.video = VCODEC[cp.codecId] || "";
          const fr = cp.framerate || vs.avgFramerate || vs.rFrameRate;
          const fps = fr && fr.den ? fr.num / fr.den : 0;
          if (fps > 1) f.fps = Math.round(fps) + " fps";
        }
        if (as) {
          const cp = as.codecparProxy || {};
          f.audio = ACODEC[cp.codecId] || codecOf(as) || "";
          f.channels = channelsOf((cp.chLayout && cp.chLayout.nbChannels) || cp.channels);
        }
      } else {
        if (video && video.videoWidth) f.quality = qualityOf(video.videoWidth, video.videoHeight);
        else if (info && info.height) f.quality = qualityOf(info.width, info.height);
        if (info) {
          f.video = prettyCodec(info.videoCodec);
          f.audio = current && current._noAudio ? "" : prettyCodec(info.audioCodec);
          if (info.fps) f.fps = Math.round(info.fps) + " fps";
          f.channels = current && current._noAudio ? "" : channelsOf(info.channels);
        }
      }
    } catch (_) {}
    return f;
  }
  let lastFacts = "";
  function announceFacts() {
    if (!current || !started) return;
    const f = facts();
    const key = JSON.stringify(f);
    if (key === lastFacts) return;
    lastFacts = key;
    window.dispatchEvent(new CustomEvent("usp:facts", { detail: f }));
    const chips = [f.quality, f.fps, f.video, [f.audio, f.channels].filter(Boolean).join(" ")].filter(Boolean);
    const box = osd && osd.querySelector(".usp-facts");
    if (box) box.innerHTML = chips.map((c) => `<em>${esc(c)}</em>`).join("");
  }

  /* What is playing and how well: picture size, codecs, decode speed, CPU threads. */
  function streamInfo() {
    const out = [];
    try {
      if (isVlc()) {
        const v = (vs && vs.info) || {};
        if (v.width) out.push("Picture: " + v.width + "×" + v.height + (v.fps ? " · " + Math.round(v.fps) + " fps" : ""));
        if (v.vcodec || v.acodec) out.push("Codecs: " + [prettyCodec(v.vcodec), [prettyCodec(v.acodec), v.channels].filter(Boolean).join(" ")].filter(Boolean).join(" + "));
        if (vs && vs.stats && vs.stats.shown != null) out.push("Frames: " + vs.stats.shown + " shown · " + (vs.stats.lost || 0) + " lost");
        if (vs && vs.version) out.push("VLC: " + vs.version);
      } else if (isEngine() && eng) {
        const st = eng.getStats();
        const vs = (eng.getStreams() || []).find((x) => /video/i.test(String(x.mediaType)));
        const w = (st && st.width) || (vs && vs.codecparProxy && vs.codecparProxy.width) || 0;
        const hgt = (st && st.height) || (vs && vs.codecparProxy && vs.codecparProxy.height) || 0;
        if (w) out.push("Picture: " + w + "×" + hgt);
        if (st) out.push("Decoding: " + Math.round(st.videoDecodeFramerate || 0) + " fps · shown " + Math.round(st.videoRenderFramerate || 0) + " fps");
      } else if (video && video.videoWidth) {
        out.push("Picture: " + video.videoWidth + "×" + video.videoHeight);
        const q = video.getVideoPlaybackQuality && video.getVideoPlaybackQuality();
        if (q) out.push("Frames: " + q.totalVideoFrames + " · dropped " + q.droppedVideoFrames);
      }
      if (info && (info.videoCodec || info.audioCodec)) out.push("Codecs: " + [info.videoCodec, info.audioCodec].filter(Boolean).map(codecName).join(" + "));
    } catch (_) {}
    out.push("Engine: " + STEP_LABEL[step()] + (isVlc() ? " · graphics card" : "") + (isEngine() ? (self.crossOriginIsolated ? " · multi-core" : " · single-core") : ""));
    out.push("CPU threads: " + (navigator.hardwareConcurrency || "?"));
    for (const l of (current && current._log) || []) out.push("Tried: " + l);
    return out;
  }
  function note(en, ar) {
    if (!box) return;
    let n = box.querySelector(".usp-note");
    if (!n) {
      n = document.createElement("div");
      n.className = "usp-note";
      stage.appendChild(n);
    }
    n.innerHTML = `<span>${esc(L(en, ar))}</span><a class="usp-btn" href="${esc(vlcHref(current || {}))}">▶ VLC</a>`;
    n.style.display = "flex";
    clearTimeout(note.t);
    note.t = setTimeout(() => (n.style.display = "none"), 12000);
  }
  function show(html, err) {
    msg.innerHTML = html || "";
    msg.classList.toggle("err", !!err);
    msg.style.display = html ? "flex" : "none";
  }

  /* ------------------------------------------------------------------ lifecycle */
  function onStarted() {
    if (started) return;
    started = true;
    playingSince = Date.now();
    lastMove = Date.now();
    clearTimeout(startTimer);
    show("");
    A.applyVol();
    osdShow();
    refresh();
    usX.started();
    if (current?.live && current.recentLive) {
      const { account, id } = current.recentLive;
      window.USEngine?.noteLiveStarted?.(account, id);
    }
    lastFacts = "";
    setTimeout(announceFacts, 600);
    // Remember which way this channel plays, so next time it opens on the first try.
    const key = opts.key;
    if (key && !current._manual && engineMode() === "auto") {
      if (isEngine()) store.set("us-eng:" + key, "1");
      else if (isVlc()) store.set("us-eng:" + key, "vlc");
      else if (step() === "native") store.set("us-eng:" + key, null);
    }
    if (isVlc()) vlcTracks();
    const duration = A.duration();
    const progress = Number(current._resumeProgress) || 0;
    const saved = Number(current._resumeAt) || (progress > 0 && progress < .95 ? duration * progress : 0);
    if (saved > 1 && !current.live) {
      const at = duration > 2 ? Math.min(saved, duration - 2) : saved;
      current._resumeProgress = 0;
      const my = alive;
      current._resumeAt = 0;
      const doSeek = () => {
        if (my !== alive) return;
        const dNow = A.duration();
        const target = dNow > 2 ? Math.min(at, dNow - 2) : at;
        if (Math.abs((Number(A.time()) || 0) - target) > 4) A.seek(target);
      };
      setTimeout(() => {
        doSeek();
        // Single gentle check only if browser snapped back to 0 right after first frame
        setTimeout(() => {
          if (my !== alive) return;
          if ((Number(A.time()) || 0) < 3 && at > 8) doSeek();
        }, 1200);
      }, isVlc() ? 350 : 150);
    }
    if (current._openTracks) {
      current._openTracks = false;
      setTimeout(() => started && openMenu("tracks"), 1400);
    }
    const vlcWhy = (current._log || []).find((l) => /^VLC: /.test(l));
    if (!isVlc() && hasVlc() && vlcWhy) note("VLC couldn't play this channel, so it plays here instead (" + vlcWhy.replace(/^VLC: /, "") + ").", "VLC مقدرش يشغّل القناة دي فاشتغلت هنا. السبب في الإعدادات ← Stream info");
  }
  /* Move on to the next way of playing this stream. */
  function escalate(why) {
    if (!current || !current._plan) return false;
    const n = (current._step || 0) + 1;
    if (n >= current._plan.length) return false;
    note_step(why);
    if (current._plan[n] === "mute" && info && badPart("video")) return false;
    restart(Object.assign({}, current, { _step: n, _why: why || "" }));
    return true;
  }
  function note_step(why) {
    if (!current) return;
    current._log = (current._log || []).concat(STEP_LABEL[step()] + ": " + describe(why));
    try {
      console.info("[player] " + STEP_LABEL[step()] + " → next: " + describe(why));
    } catch (_) {}
  }
  function describe(why) {
    const w = String(why || "").trim();
    const codecs = info ? [info.videoCodec, info.audioCodec].filter(Boolean).map(codecName).join(" + ") : "";
    if (w === "codec") return "can't decode " + (unsupported() || codecs || "this format");
    if (w === "timeout") return "no picture after " + Math.round(START_TIMEOUT / 1000) + "s" + (codecs ? " (" + codecs + ")" : "");
    if (w === "format") return "unsupported format" + (codecs ? " (" + codecs + ")" : "");
    if (w === "media") return "decoder error" + (codecs ? " (" + codecs + ")" : "");
    return w.replace(/\[[^\]]*\]\s*/g, "").replace(/,\s*$/, "").slice(0, 90) || "failed";
  }
  /* What did the stream server actually send? (status, type, first bytes) */
  async function probe(url) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 8000);
      const r = await fetch(url, { headers: { Range: "bytes=0-2047" }, cache: "no-store", signal: ctl.signal });
      const type = (r.headers.get("content-type") || "").split(";")[0];
      let kind = "";
      if (r.ok && r.body) {
        const rd = r.body.getReader();
        let got = new Uint8Array(0);
        while (got.length < 400) {
          const { value, done } = await rd.read();
          if (done || !value) break;
          const m = new Uint8Array(got.length + value.length);
          m.set(got);
          m.set(value, got.length);
          got = m;
        }
        ctl.abort();
        const txt = new TextDecoder().decode(got.slice(0, 60)).trim();
        if (!got.length) kind = "empty reply";
        else if (got[0] === 0x47 && (got.length < 189 || got[188] === 0x47)) kind = "MPEG-TS data";
        else if (/^#EXTM3U/.test(txt)) kind = "HLS playlist";
        else if (/ftyp/.test(new TextDecoder().decode(got.slice(4, 8)))) kind = "MP4 data";
        else if (/^</.test(txt)) kind = "a web page, not video";
        else if (got[0] === 0x1a && got[1] === 0x45) kind = "MKV data";
        else kind = "unknown data (" + [...got.slice(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join(" ") + ")";
      } else if (!r.ok) kind = ((await r.text().catch(() => "")) || "").slice(0, 120);
      clearTimeout(t);
      return "Server: HTTP " + r.status + (type ? " · " + type : "") + (kind ? " · " + kind : "");
    } catch (e) {
      return "Server: no answer (" + String((e && e.name) || e).slice(0, 40) + ")";
    }
  }
  /* The stream dropped: open it again the same way (like VLC's http-reconnect). */
  function reconnect(why) {
    if (!current) return;
    const n = (current._reconnects || 0) + 1;
    if (n > MAX_RECONNECT) return fail("dropped");
    show('<div class="usp-spin"></div><small>' + L("Reconnecting…", "بيعيد الاتصال…") + '</small>');
    restart(Object.assign({}, current, { _reconnects: n, _why: why || "" }));
  }
  function restart(t) {
    if (started && !t.live) t._resumeAt = Math.max(t._resumeAt || 0, A.time() || 0);
    play(t, Object.assign({}, opts, { _again: true }));
  }

  function retryViaRelay() {
    const url = String(current.stream || current.url || "");
    if (current.ticket || current._viaRelay || !/^https:/i.test(url) || current._src !== url) return false;
    const alternate = viaRelay(url, current.headers);
    if (alternate === url) return false;
    restart(Object.assign({}, current, { _viaRelay: true }));
    return true;
  }

  function tryNativeHls() {
    if (!hls || current._nativeHls || !video.canPlayType("application/vnd.apple.mpegurl")) return false;
    restart(Object.assign({}, current, { _nativeHls: true }));
    return true;
  }
  function watchdog() {
    if (!current || !box || box.classList.contains("hidden")) return;
    refresh();
    announceFacts();
    if (!started) return;
    const t = A.time();
    if (Math.abs(t - lastT) > 0.05) {
      lastT = t;
      lastMove = Date.now();
      if (current._reconnects && Date.now() - playingSince > 60000) current._reconnects = 0;
    } else if (current._holding) {
      lastMove = Date.now();
    } else if (current.live && !A.paused() && Date.now() - lastMove > STALL_LIMIT && navigator.onLine !== false) {
      reconnect("stall");
    }
  }

  function badPart(kind) {
    if (!info || !window.MediaSource || !MediaSource.isTypeSupported) return false;
    const c = kind === "audio" ? info.audioCodec : info.videoCodec;
    return !!c && !MediaSource.isTypeSupported((kind === "audio" ? "audio" : "video") + '/mp4; codecs="' + c + '"');
  }
  function unsupported() {
    if (!info || !window.MediaSource || !MediaSource.isTypeSupported) return "";
    const bad = [];
    if (info.videoCodec && !MediaSource.isTypeSupported('video/mp4; codecs="' + info.videoCodec + '"')) bad.push(codecName(info.videoCodec));
    if (info.audioCodec && !MediaSource.isTypeSupported('audio/mp4; codecs="' + info.audioCodec + '"')) bad.push(codecName(info.audioCodec));
    return bad.join(" + ");
  }
  async function fail(detail) {
    const my = alive;
    if (!current) return;
    if (started && !isEngine() && video && video.readyState >= 2 && !video.paused && !video.error) return;
    clearTimeout(startTimer);
    const url = String(current.stream || current.url || "");
    let en = "This stream could not play inside the browser.", ar = "الستريم ده مش راضي يشتغل جوه المتصفح.";
    const bad = unsupported();
    if (detail === "timeout") {
      en = "The stream timed out or is not supported.";
      ar = "الستريم مردش أو صيغته مش مدعومة.";
    } else if (detail === "dropped") {
      en = "The stream keeps dropping. The server may be busy or the line is in use elsewhere.";
      ar = "الستريم بيقطع كتير. ممكن السيرفر مشغول أو الاشتراك شغال في مكان تاني.";
    } else if (bad && engineMode() === "browser") {
      en = "This stream uses " + bad + ". Switch the player engine to Auto or Ultra to play it here.";
      ar = "الستريم ده بصيغة " + bad + ". خلّي محرّك التشغيل Auto أو Ultra من الإعدادات وهيشتغل هنا.";
    }
    const log = (current._log || []).concat(STEP_LABEL[step()] + ": " + describe(detail));
    show('<div class="usp-spin"></div><small>Checking the stream…</small>');
    const via = String(current._src || url).replace(/[?&]fresh=[^&]*$/, "");
    const server = /^https?:/i.test(via) ? await probe(/\/play\/[^?]+$/.test(via) ? via + "?fresh=probe" + Date.now().toString(36) : via) : "";
    if (my !== alive) return;
    if (/web page|empty reply|HTTP 4\d\d|HTTP 5\d\d|no answer/.test(server)) {
      en = "The stream server didn't send video to the website (it may only allow its own apps or one connection at a time).";
      ar = "سيرفر القناة مبعتش فيديو للموقع. ممكن يكون مش بيسمح غير لأجهزته أو لاتصال واحد في نفس الوقت.";
    }
    const href = vlcHref(current);
    show(
      `<b>${L("Can't play here", "مش هيشتغل هنا")}</b><small>${esc(L(en, ar))}</small>` +
        `<div class="usp-diag">${log.map((l) => "<div>" + esc(l) + "</div>").join("")}${server ? "<div>" + esc(server) + "</div>" : ""}</div>` +
        `<div class="usp-acts"><button type="button" class="usp-btn" data-retry>↻ ${L("Try again", "جرّب تاني")}</button><a class="usp-btn" href="${esc(href)}"${/^data:/.test(href) ? ' download="ultra-stalker.m3u"' : ""}>▶ VLC</a><button type="button" class="usp-btn" data-copy>Copy link · انسخ الرابط</button></div>`,
      true,
    );
    const copy = msg.querySelector("[data-copy]");
    if (copy) copy.onclick = () => navigator.clipboard && navigator.clipboard.writeText(url).then(() => (copy.textContent = L("Copied", "اتنسخ")));
    const again = msg.querySelector("[data-retry]");
    if (again) again.onclick = () => restart(Object.assign({}, current, { _plan: null, _step: 0, _reconnects: 0, _log: [] }));
  }
  function stopEngine() {
    stopIOSAudioBridge();
    const e = eng;
    eng = null;
    if (e) e.destroy().catch(() => {});
    if (engBox) engBox.remove();
    engBox = null;
    if (video) video.style.visibility = "";
  }
  function resizeEngine() {
    if (eng && stage.clientWidth && stage.clientHeight) eng.resize(stage.clientWidth, stage.clientHeight);
  }
  function stop() {
    seeks.reset();
    usX.stop();
    alive++;
    clearTimeout(startTimer);
    clearInterval(gate);
    const h = hls, t = ts;
    hls = ts = null;
    try {
      if (h) h.destroy();
    } catch (_) {}
    if (t) {
      // Let mpegts finish its own teardown first; its late callbacks then find nothing.
      try {
        t.pause();
        t.unload();
        t.detachMediaElement();
      } catch (_) {}
      setTimeout(() => {
        try {
          t.destroy();
        } catch (_) {}
      }, 2500);
    }
    stopEngine();
    stopVlc();
    pausedAt = 0;
    autoplayMuted = false;
    info = null;
    const n = box && box.querySelector(".usp-note");
    if (n) n.style.display = "none";
    if (menu) menu.classList.remove("on");
    if (unmuteBtn) unmuteBtn.classList.remove("on");
    started = false;
    lastT = 0;
    if (video) {
      video.removeAttribute("src");
      try {
        video.load();
      } catch (_) {}
    }
    if (bar) {
      try {
        const sk = bar.querySelector(".usp-seek");
        if (sk) {
          sk.style.display = "none";
          const inp = sk.querySelector("input");
          if (inp) { inp.value = 0; paint(inp); }
          const cEl = sk.querySelector(".c");
          const dEl = sk.querySelector(".d");
          if (cEl) cEl.textContent = "0:00";
          if (dEl) dEl.textContent = "0:00";
        }
        const tm = bar.querySelector(".usp-time");
        if (tm) tm.textContent = "";
      } catch (_) {}
    }
  }
  function close() {
    try { document.dispatchEvent(new CustomEvent("us-player-closing")); } catch (_) {}
    usX.closed();
    if (stage && document.fullscreenElement === stage) document.exitFullscreen().catch(() => {});
    if (box) {
      box.classList.remove("expanded");
      updateFullscreenButton();
    }
    stop();
    current = null;
    if (directWatch) directWatch.disconnect();
    if (document.body.classList.contains("usp-direct")) {
      document.body.classList.remove("usp-direct");
      const sheet = document.getElementById("playerSheet");
      if (sheet) {
        sheet.classList.add("hidden");
        sheet.setAttribute("aria-hidden", "true");
      }
    }
    clearInterval(tick);
    tick = 0;
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
    if (box) box.classList.add("hidden");
    document.documentElement.style.overflow = "";
    try { document.dispatchEvent(new CustomEvent("us-player-closed")); } catch (_) {}
  }

  function streamExt(ticket) {
    const url = String(ticket.stream || ticket.url || "");
    let ext = "";
    try {
      const outer = new URL(url);
      const inner = outer.searchParams.get("u");
      const actual = inner && /^https?:\/\//i.test(inner) ? new URL(inner) : outer;
      const m = actual.pathname.toLowerCase().match(/\.([a-z0-9]{2,4})$/);
      ext = m ? m[1] : "";
      const q = actual.search.match(/[?&](?:extension|output|type)=(ts|m3u8|hls|mp4|mkv)(?:&|$)/i);
      if (q) ext = q[1].toLowerCase() === "hls" ? "m3u8" : q[1].toLowerCase();
    } catch (_) {}
    if (!ext || !/^(ts|m3u8|mp4|mkv|m4v|mov|webm|avi|flv|mpg|mpeg)$/.test(ext)) ext = ticket.live ? "ts" : "mp4";
    return ext;
  }
  async function startEngine(ticket, src, my, soft) {
    await lib(HERE + "vendor/libmedia/avplayer.js");
    if (my !== alive) return;
    const AV = window.AVPlayer && (window.AVPlayer.default || window.AVPlayer);
    if (!AV) throw new Error("engine unavailable");
    engBox = document.createElement("div");
    engBox.className = "usp-engine";
    stage.insertBefore(engBox, msg);
    video.style.visibility = "hidden";
    // Hardware first, software if that fails — like VLC's avcodec-hw then none.
    // The engine decodes everything itself (WebCodecs hardware, else WebAssembly) and never
    // hands the stream back to the browser's own player: that path is what already failed
    // (e.g. 4K HEVC/HDR with MP2 sound -> "the element has no supported sources").
    eng = new AV({ container: engBox, wasmBaseUrl: ENGINE_WASM, isLive: !!ticket.live, enableHardware: !soft, enableWebCodecs: !soft, enableWorker: true, enableAudioWorklet: !isIOSDevice(), lowLatency: false, preLoadTime: ticket.live ? 1.5 : 1, enableJitterBuffer: false, checkUseMSE: () => false });
    const me = eng;
    const onErr = (e) => {
      if (my !== alive || eng !== me) return;
      if (started && ticket.live) return reconnect("engine");
      if (!escalate(String((e && e.message) || e || "engine"))) fail(String((e && e.message) || e));
    };
    eng.on("error", onErr);
    eng.on("timeout", onErr);
    eng.on("resume", () => my === alive && refresh());
    eng.on("audioContextRunning", () => my === alive && refresh());
    eng.on("ended", () => my === alive && (ticket.live ? reconnect("ended") : (refresh(), usX.ended())));
    eng.on("firstVideoRendered", () => {
      if (my !== alive) return;
      resizeEngine();
      onStarted();
    });
    eng.on("firstAudioRendered", () => my === alive && setTimeout(() => my === alive && onStarted(), 1500));
    // The engine picks its demuxer from the file extension; relay links (/p?u=…) have
    // none, so tell it what the original link was (ts, m3u8, mp4, mkv…).
    await eng.load(src, { isLive: !!ticket.live, ext: streamExt(ticket) });
    if (my !== alive) return;
    A.setFit(pictureFit() === "fill" ? "fill" : "fit");
    A.applyVol();
    setPlaybackAudioSession();
    try {
      await eng.play();
      if (eng && typeof eng.setVolume === "function") eng.setVolume(A.muted() ? 0 : (A.vol() || 1), true);
      unlockIOSWebAudio();
      refresh();
    } catch (e) {
      if (my !== alive) return;
      if (e && e.name === "NotAllowedError") return askTap(() => {
        me.resume().catch(() => {});
        return me.play();
      });
      throw e;
    }
    if (my !== alive) return;
    if (store.get("us-subs", "1") === "0") {
      try {
        eng.setSubtitleEnable(false);
      } catch (_) {}
    }
    setTimeout(() => my === alive && eng === me && !started && eng.getStatus() >= 5 && onStarted(), 2500);
  }

  /* ------------------------------------------------------------------ Native GPU player (VLC) */
  async function startVlc(ticket, src, my) {
    const backend = NV;
    const label = "VLC";
    if (!backend || !backend.available) throw new Error(label + " isn't available");
    nativeBackend = backend;
    vlcOn = true;
    vs = { paused: false, time: 0, length: 0 };
    stage.classList.add("vlcmode");
    const url = new URL(src, location.href).href;
    const r = await backend.play({
      url,
      title: (ticket && ticket.title) || "",
      live: !!ticket.live,
      caching: Math.round((ticket.live ? bufferSecs() : 3) * 1000),
      volume: A.muted() ? 0 : Math.round(A.vol() * 256),
      fit: pictureFit(),
      subs: store.get("us-subs", "1") === "1",
    });
    if (my !== alive) return;
    if (!r || !r.ok) throw new Error((r && r.error) || "couldn't start");
    ticket._vlcRetry = ticket._vlcRetry || 0;
    if (r.version) vs.version = r.version;
    const t0 = Date.now();
    let polling = false;
    clearInterval(vlcPoll);
    vlcPoll = setInterval(async () => {
      if (polling) return;
      polling = true;
      let s;
      try {
        s = await backend.status();
      } catch (_) {
        return;
      } finally {
        polling = false;
      }
      if (my !== alive || !vlcOn || !s) return;
      const keep = { atracks: vs.atracks, stracks: vs.stracks, version: vs.version };
      vs = Object.assign(keep, s, { paused: s.state === "paused" });
      if (!started && /playing|paused/.test(s.state) && (s.time > 0 || (s.info && s.info.width))) onStarted();
      const over = /stopped|ended|error/.test(s.state) && (Date.now() - t0 > (s.error ? 2500 : 10000));
      if (over && started && ticket.live) return reconnect("ended");
      if (over && !started) {
        clearInterval(vlcPoll);
        const why = s.error || "couldn't open this stream";
        // One more try first: the line may still have been busy with the last channel.
        if (!ticket._vlcRetry) {
          show('<div class="usp-spin"></div><small>' + label + ' · trying again</small>');
          setTimeout(() => my === alive && restart(Object.assign({}, current, { _vlcRetry: 1, _vlcWhy: why })), 1500);
          return;
        }
        if (!escalate(why)) fail(why);
      }
      if (over && started && !ticket.live) {
        refresh();
        usX.ended();
      }
    }, 1000);
    placeVlc();
  }
  async function vlcTracks() {
    if (!vlcOn || !activeNative()) return;
    const my = alive;
    try {
      const t = await activeNative().tracks();
      if (my !== alive || !vs || !t) return;
      vs.atracks = (t.audio || []).filter((x) => x.id >= 0).map((x, i) => ({ id: x.id, on: x.on, label: trackLabel({ title: x.name }, i) }));
      vs.stracks = (t.subs || []).filter((x) => x.id >= 0).map((x, i) => ({ id: x.id, on: x.on, label: trackLabel({ title: x.name }, i) }));
      if (menu && menu.classList.contains("on")) openMenu(menu.dataset.kind);
    } catch (_) {}
  }
  /* Keep VLC's picture exactly over the free part of the player: above the control bar,
     left of the settings panel, hidden while something else covers the player. */
  function vlcRect() {
    if (!box || box.classList.contains("hidden") || !started || document.hidden) return null;
    if (msg && msg.style.display !== "none" && msg.classList.contains("err")) return null;
    const r = stage.getBoundingClientRect();
    if (r.width < 40 || r.height < 40) return null;
    let right = r.right, bottom = r.bottom;
    const b = bar.getBoundingClientRect();
    if (b.height && b.top > r.top && !stage.classList.contains("idle")) bottom = Math.min(bottom, b.top - 2);
    if (menu.classList.contains("on")) {
      const m = menu.getBoundingClientRect();
      if (m.width) right = Math.min(right, m.left - 6);
    }
    const x = Math.max(r.left, 0), y = Math.max(r.top, 0);
    right = Math.min(right, innerWidth);
    bottom = Math.min(bottom, innerHeight);
    if (right - x < 40 || bottom - y < 40) return null;
    // something else on top (a list, a dialog, the side menu)?
    const pts = [[(x + right) / 2, (y + bottom) / 2], [x + 8, y + 8], [right - 8, y + 8], [x + 8, bottom - 8], [right - 8, bottom - 8]];
    for (const [px, py] of pts) {
      const el = document.elementFromPoint(px, py);
      if (el && !stage.contains(el)) return null;
      if (el && el.closest(".usp-menu,.usp-note,.usp-unmute")) return null;
    }
    return { x: Math.round(x), y: Math.round(y), w: Math.round(right - x), h: Math.round(bottom - y) };
  }
  function placeVlc() {
    clearInterval(vlcPlace);
    const go = () => {
      if (!vlcOn) return;
      const r = vlcRect();
      const key = r ? r.x + "," + r.y + "," + r.w + "," + r.h : "";
      if (key === vlcLast) return;
      vlcLast = key;
      if (activeNative()) activeNative().place(r);
    };
    vlcPlace = setInterval(go, 150);
    go();
  }
  function stopVlc() {
    clearInterval(vlcPoll);
    clearInterval(vlcPlace);
    if (stage) stage.classList.remove("vlcmode");
    if (!vlcOn) return;
    vlcOn = false;
    vlcLast = "";
    vs = null;
    const prev = nativeBackend;
    nativeBackend = null;
    if (prev) { prev.place(null); prev.stop(); }
    else if (NV) { NV.place(null); NV.stop(); }
  }
  /* Stop: end the stream but stay on the page (the line is freed). */
  function halt() {
    if (!current || current._halted) return;
    const t = Object.assign({}, current);
    if (!box.classList.contains("docked")) return close();
    stop();
    current = Object.assign({}, t, { _halted: true });
    show(`<button type="button" class="usp-ic pp" style="pointer-events:auto;width:64px;height:64px" aria-label="Play">${I.play}</button><small>${L("Stopped", "متوقف")}</small>`);
    const b = msg.querySelector(".pp");
    if (b) b.onclick = (e) => (e.stopPropagation(), resume());
    refresh();
  }
  function resume() {
    if (!current) return;
    const t = Object.assign({}, current, { _halted: false, _reconnects: 0 });
    restart(t);
  }

  async function startNative(ticket, src, my) {
    const ext = streamExt(ticket);
    A.applyVol();
    if (ext === "m3u8") {
      const nativeHls = video.canPlayType("application/vnd.apple.mpegurl");
      // Keep Safari's own HLS path when only Managed Media Source is available.
      if (nativeHls && (isIOSDevice() || ticket._nativeHls || !window.MediaSource)) video.src = src;
      else {
        await startHls(ticket, src, my, nativeHls);
        if (my !== alive) return;
      }
    } else if (ext === "ts") {
      await lib(HERE + "vendor/mpegts.min.js");
      if (my !== alive) return;
      const M = window.mpegts;
      if (!M || !M.isSupported()) video.src = src;
      else {
        const ds = { type: "mpegts", isLive: !!ticket.live, url: src };
        if (ticket._noAudio) ds.hasAudio = false;
        ts = M.createPlayer(ds, { enableStashBuffer: true, stashInitialSize: 512 * 1024, liveBufferLatencyChasing: false, liveSync: false, lazyLoad: !ticket.live, autoCleanupSourceBuffer: true, autoCleanupMaxBackwardDuration: 60, autoCleanupMinBackwardDuration: 30 });
        ts.on(M.Events.MEDIA_INFO, (mi) => {
          if (my !== alive) return;
          info = { videoCodec: mi && mi.videoCodec, audioCodec: ticket._noAudio ? "" : mi && mi.audioCodec, hasVideo: mi && mi.hasVideo, fps: mi && mi.fps, width: mi && mi.width, height: mi && mi.height, channels: mi && mi.audioChannelCount };
          if (unsupported()) escalate("codec") || fail();
        });
        ts.on(M.Events.ERROR, (type, detail) => {
          if (my !== alive) return;
          if (/MSE|Media/i.test(String(detail || type))) return escalate("media") || fail(String(detail || type));
          if (started && ticket.live) return reconnect("network");
          if (/network/i.test(String(type)) && retryViaRelay()) return;
          escalate(String(detail || type)) || fail(String(detail || type));
        });
        ts.attachMediaElement(video);
        ts.load();
      }
    } else {
      video.preload = "auto";
      const wantAt = !ticket.live && Number(ticket._resumeAt) > 2 ? Number(ticket._resumeAt) : 0;
      if (wantAt > 2) {
        const onMeta = () => {
          if (my !== alive) return;
          try {
            if (Number.isFinite(video.duration) && video.duration > wantAt + 2) {
              video.currentTime = wantAt;
            }
          } catch (_) {}
        };
        video.addEventListener("loadedmetadata", onMeta, { once: true });
      }
      video.src = src;
    }
    if (ticket.live && ts) {
      // let a few seconds build up before the first frame
      await new Promise((r) => setTimeout(r, 120));
      if (my !== alive) return;
      const t0 = Date.now();
      await new Promise((r) => {
        const iv = setInterval(() => {
          if (my !== alive || ahead() >= bufferSecs() || Date.now() - t0 > 9000) {
            clearInterval(iv);
            r();
          }
        }, 150);
      });
      if (my !== alive) return;
    }
    if (ticket.live) video.playbackRate = 1;
    const p = video.play();
    if (p && p.catch)
      p.catch((e) => {
        if (my !== alive || started || !e || e.name !== "NotAllowedError") return;
        // Autoplay with sound refused: start muted, one tap brings the sound back.
        autoplayMuted = true;
        A.applyVol();
        refresh();
        video.play().catch(() => my === alive && !started && askTap(() => {
          autoplayMuted = false;
          A.applyVol();
          return video.play();
        }));
      });
  }

  async function startHls(ticket, src, my, nativeHls) {
    if (!ticket._nativeHls) {
      try {
        await lib(HERE + "vendor/hls.min.js");
      } catch (error) {
        if (!nativeHls) throw error;
      }
      if (my !== alive) return;
      const H = window.Hls;
      if (H?.isSupported()) {
        const player = hls = new H({ autoStartLoad: false, lowLatencyMode: false, maxBufferLength: 30, manifestLoadingMaxRetry: 3, levelLoadingMaxRetry: 4, fragLoadingMaxRetry: 6 });
        player.on(H.Events.MANIFEST_PARSED, () => {
          if (my !== alive) return;
          const selected = ticket._quality ? player.levels.findIndex((level) => qualityKey(level) === ticket._quality) : -1;
          if (selected >= 0) {
            player.startLevel = selected;
            player.loadLevel = selected;
          } else ticket._quality = "";
          player.startLoad(ticket._resumeAt > 1 ? ticket._resumeAt : -1);
        });
        player.on(H.Events.LEVEL_SWITCHED, (_, data) => {
          if (my !== alive) return;
          const level = player.levels[data.level];
          if (level) info = { videoCodec: level.videoCodec, audioCodec: level.audioCodec, width: level.width, height: level.height, fps: level.frameRate };
          if (!player.audioTracks.length && badPart("audio")) tryNativeHls() || escalate("codec");
        });
        player.on(H.Events.ERROR, (_, data) => {
          if (!data?.fatal || my !== alive) return;
          const network = data.type === H.ErrorTypes.NETWORK_ERROR;
          if (network && !started && retryViaRelay()) return;
          if (network && started && ticket.live) return reconnect("network");
          tryNativeHls() || escalate(data.details) || fail(data.details);
        });
        player.loadSource(src);
        player.attachMedia(video);
        return;
      }
    }
    if (!nativeHls) throw new Error("HLS playback is unavailable in this browser");
    video.src = src;
  }

  /* The browser refused to start playback by itself (autoplay blocked): that is not a
     broken stream, so stop the clock and ask for one tap. */
  function askTap(go) {
    clearTimeout(startTimer);
    show('<button type="button" class="usp-ic pp" style="pointer-events:auto;width:72px;height:72px" aria-label="Play">' + I.play + '</button><small>' + L("Tap to play", "دوس للتشغيل") + '</small>');
    const b = msg.querySelector(".pp");
    if (b)
      b.onclick = (e) => {
        e.stopPropagation();
        show('<div class="usp-spin"></div>');
        Promise.resolve(go()).catch(() => {});
      };
  }
  /* opts.host: play inside that element (the Live TV screen) instead of the pop-up.
     opts.key: a stable id for remembering how this stream plays.
     opts.onPrev / opts.onNext: channel zapping for live. */
  async function play(ticket, o) {
    setPlaybackAudioSession();
    if (isIOSDevice() || window.innerWidth <= 900) {
      if (store.get("us-muted", "0") === "1") store.set("us-muted", "0");
      if (!(Number(store.get("us-vol", "1")) > 0)) store.set("us-vol", "1");
    }

    build();
    stop();
    o = o || {};
    if (!o._again) opts = o;
    const host = opts.host;
    if (host) {
      if (box.parentNode !== host && !usX.mini) host.appendChild(box);
      box.classList.add("docked");
    } else if (box.classList.contains("docked") || box.parentNode !== document.body) {
      box.classList.remove("docked");
      document.body.appendChild(box);
    }
    const my = alive;
    ticket = Object.assign({}, ticket);
    if (!opts.key) opts.key = String(ticket.item || ticket.id || ticket.title || "");
    if (!ticket._plan) {
      ticket._plan = planFor(ticket, opts.key);
      ticket._step = 0;
      ticket._log = [];
    }
    current = ticket;
    stage.dataset.fit = pictureFit();
    const how = step();
    ticket._noAudio = how === "mute";
    const url = String(ticket.stream || ticket.url || "");
    const headers = ticket.headers || {};
    title.textContent = ticket.title || "Ultra Stalker";
    sub.textContent = (ticket.live ? "Live · " : "") + STEP_LABEL[how];
    const href = vlcHref(ticket);
    vlc.href = href;
    if (/^data:/.test(href)) vlc.setAttribute("download", "ultra-stalker.m3u");
    else vlc.removeAttribute("download");
    if (copyBtn) {
      const hasDirect = /^https?:\/\//i.test(url);
      copyBtn.hidden = !hasDirect;
      copyBtn.classList.remove("copied");
      copyBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg><span>' + L("Copy Link", "نسخ الرابط") + "</span>";
    }
    box.classList.remove("hidden");
    if (!host) document.documentElement.style.overflow = "hidden";
    if (!ticket._reconnects || !msg.innerHTML) show('<div class="usp-spin"></div>' + (how === "engine" || how === "soft" ? "<small>Ultra engine</small>" : how === "vlc" ? "<small>VLC</small>" : ""));
    stage.classList.remove("idle");
    refresh();
    if (!tick) tick = setInterval(watchdog, 1000);
    // A stream that never shows a picture: try the next way, then explain.
    startTimer = setTimeout(() => {
      if (my !== alive || started) return;
      if (how === "native" && video.readyState >= 2 && video.paused) return askTap(() => video.play());
      tryNativeHls() || escalate("timeout") || fail("timeout");
    }, how === "native" ? START_TIMEOUT : how === "vlc" ? START_TIMEOUT + 35000 : START_TIMEOUT + 8000);
    let src = (ticket.ticket || (!ticket._viaRelay && /^https:/i.test(url) && !Object.keys(headers).length)) ? url : viaRelay(url, headers);
    // Retries ask the relay for a fresh portal link (live links usually work once).
    if ((ticket._step || ticket._reconnects || ticket._nativeHls) && /\/play\/[^?]+$/.test(src)) src += "?fresh=" + Date.now().toString(36);
    // Give the previous connection a moment to close: many lines allow one stream at a time.
    if (o._again && ticket.live) await new Promise((r) => setTimeout(r, 700));
    if (my !== alive) return;
    ticket._src = src;
    try {
      if (how === "vlc") await startVlc(ticket, src, my);
      else if (how === "engine" || how === "soft") await startEngine(ticket, src, my, how === "soft");
      else await startNative(ticket, src, my);
    } catch (e) {
      if (my !== alive) return;
      const reason = String((e && e.message) || e);
      if (/failed to fetch|networkerror|cors/i.test(reason) && retryViaRelay()) return;
      if (!escalate(reason)) fail(reason);
    }
  }

  /* Called by the page right after a stream link is ready. */
  function offer(ticket) {
    const a = document.getElementById("playerWeb");
    if (!a) return;
    a.classList.remove("unavailable");
    a.removeAttribute("aria-disabled");
    a.href = "#play";
    a.onclick = (e) => {
      e.preventDefault();
      const sheet = document.getElementById("playerSheet");
      if (sheet) {
        sheet.classList.add("hidden");
        sheet.setAttribute("aria-hidden", "true");
      }
      play(ticket);
    };
  }
  /* Computer: Play starts the stream in the page straight away (no chooser sheet).
     pending() runs when the page starts preparing a stream, offer() when it is ready. */
  const direct = () => document.body.classList.contains("desk");
  let directWatch = null;
  function pending() {
    const a = document.getElementById("playerWeb");
    if (a) {
      a.classList.add("unavailable");
      a.setAttribute("aria-disabled", "true");
      a.removeAttribute("href");
      a.onclick = null;
    }
    if (!direct()) return;
    document.body.classList.add("usp-direct");
    build();
    stop();
    current = { title: "Preparing stream…", _plan: ["native"], _step: 0 };
    opts = {};
    if (box.classList.contains("docked") || box.parentNode !== document.body) {
      box.classList.remove("docked");
      document.body.appendChild(box);
    }
    title.textContent = "Preparing stream…";
    sub.textContent = "";
    box.classList.remove("hidden");
    document.documentElement.style.overflow = "hidden";
    show('<div class="usp-spin"></div>');
    const subEl = document.getElementById("playerSheetSub");
    if (directWatch) directWatch.disconnect();
    if (subEl) {
      const check = () => {
        const t = subEl.textContent || "";
        if (/preparing stream|choose a player/i.test(t)) {
          const name = t.split(" • ")[0];
          if (name && current && !current.stream) title.textContent = name;
          return;
        }
        // The page could not prepare the stream: say why in the player.
        directWatch.disconnect();
        if (current && !current.stream) show(`<b>Can't open this</b><small>${esc(t)}</small>`, true);
      };
      directWatch = new MutationObserver(check);
      directWatch.observe(subEl, { childList: true, characterData: true, subtree: true });
    }
  }
  function offer(ticket) {
    const a = document.getElementById("playerWeb");
    if (direct()) {
      if (directWatch) directWatch.disconnect();
      const sheet = document.getElementById("playerSheet");
      if (sheet) {
        sheet.classList.add("hidden");
        sheet.setAttribute("aria-hidden", "true");
      }
      if (box && !box.classList.contains("hidden") && current && !current.stream) play(ticket);
    }
    if (!a) return;
    a.classList.remove("unavailable");
    a.removeAttribute("aria-disabled");
    a.href = "#play";
    a.onclick = (e) => {
      e.preventDefault();
      const sheet = document.getElementById("playerSheet");
      if (sheet) {
        sheet.classList.add("hidden");
        sheet.setAttribute("aria-hidden", "true");
      }
      play(ticket);
    };
  }
  function updateFullscreenButton() {
    const active = box.classList.contains("expanded") || document.fullscreenElement === stage || !!(video && video.webkitDisplayingFullscreen);
    const button = bar.querySelector(".full");
    if (!button) return;
    button.innerHTML = active ? I.exitFull : I.full;
    button.setAttribute("aria-label", active ? "Exit full screen" : "Full screen (F)");
    button.setAttribute("aria-pressed", String(active));
  }
  async function fullscreen() {
    if (!box || box.classList.contains("hidden")) return;
    // iPhone / iOS Safari native AVPlayer fullscreen (landscape rotation, native scrub, AirPlay, PiP)
    if (video && video.webkitDisplayingFullscreen) {
      try { video.webkitExitFullscreen(); } catch (_) {}
      updateFullscreenButton();
      return;
    }
    if (!isEngine() && !isVlc() && video && (typeof video.webkitEnterFullscreen === "function" || typeof video.webkitEnterFullScreen === "function")) {
      try {
        if (video.paused && video.readyState >= 1) video.play().catch(() => {});
        if (typeof video.webkitEnterFullscreen === "function") video.webkitEnterFullscreen();
        else video.webkitEnterFullScreen();
        updateFullscreenButton();
        return;
      } catch (_) {
        // Fall through to standard fullscreen / expanded viewport if iOS declines
      }
    }
    if (box.classList.contains("expanded")) {
      box.classList.remove("expanded");
      try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch (_) {}
      updateFullscreenButton();
      return;
    }
    if (document.fullscreenElement === stage) return document.exitFullscreen().catch(() => {});
    if (stage.requestFullscreen && document.fullscreenEnabled !== false) {
      try {
        await stage.requestFullscreen();
        if (document.fullscreenElement === stage) return;
      } catch (_) {
        // The player can still fill the browser viewport if fullscreen is denied.
      }
    }
    if (box.classList.contains("hidden")) return;
    box.classList.add("expanded");
    try { if (screen.orientation && screen.orientation.lock) screen.orientation.lock("landscape").catch(() => {}); } catch (_) {}
    updateFullscreenButton();
  }
  function _vlcClick(kind) {
    if (!box || box.classList.contains("hidden")) return;
    if (kind === "double") {
      clearTimeout(clickTimer);
      clickTimer = 0;
      fullscreen();
      return;
    }
    if (kind === "single") {
      if (menu && menu.classList.contains("on")) {
        menu.classList.remove("on");
        return;
      }
      if (current && !current.live) {
        Promise.resolve(A.toggle()).then(refresh);
        if (usX && usX.wake) usX.wake();
      }
      return;
    }
    if (kind === "wheel:1" || kind === "wheel:-1") {
      A.setVol(A.vol() + (kind === "wheel:1" ? 0.05 : -0.05));
      if (usX && usX.wake) usX.wake();
      refresh();
    }
  }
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
  window.usxState = () => (playing() ? { t: A.time() || 0, d: A.duration() || 0, live: isLive() } : null);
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
.usp-ic.usx-epbtn.on,.usp-ic.usx-chbtn.on{color:var(--us-gold-1,#f0d28b);background:rgba(226,192,124,.16)}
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
.usx-drawer-list{flex:1;overflow:auto;padding:8px 10px 12px;display:flex;flex-direction:column;gap:5px;scrollbar-width:thin;scrollbar-color:var(--us-gold-1,#c99b30) transparent}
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
body.us-mini .usp-vol input,body.us-mini .usp-ic.prev,body.us-mini .usp-ic.next,body.us-mini .usp-ic.stop,body.us-mini .usp-ic.usx-snap,body.us-mini .usp-ic.usx-epbtn,body.us-mini .usp-ic.usx-chbtn,body.us-mini .usp-ic.trk,body.us-mini .usp-ic.gear,body.us-mini .usp-ic.full,body.us-mini .usp-osd,body.us-mini .usp-live,body.us-mini .usp-tag,body.us-mini .usx-pill.sleep,body.us-mini .usx-card .usx-ar,body.us-mini .usx-hud,body.us-mini .usx-drawer{display:none!important}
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
    q(".trk").before(epBtn, chBtn, rc, sn, mn);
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
  }
  function toggleDrawer(kind) {
    if (!drawerEl) return;
    if (drawerKind === kind) return closeDrawer();
    if (menu) menu.classList.remove("on");
    drawerKind = kind;
    drawerEl.classList.add("on");
    stage.classList.remove("idle");
    const q = (s) => bar && bar.querySelector(s);
    q(".usx-epbtn")?.classList.toggle("on", kind === "episodes");
    q(".usx-chbtn")?.classList.toggle("on", kind === "channels");
    if (kind === "episodes") renderEpisodesDrawer();
    else renderChannelsDrawer();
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
    drawerEl.innerHTML =
      `<div class="usx-drawer-head"><b>${esc(L("Live Channels", "القنوات المباشرة"))} (${cards.length})</b><button type="button" class="usx-dx" aria-label="${esc(L("Close", "إغلاق"))}">${IC.x}</button></div>` +
      `<div class="usx-drawer-find"><input type="search" placeholder="${esc(L("Quick zap channel…", "ابحث عن قناة…"))}" autocomplete="off"></div>` +
      `<div class="usx-drawer-list"></div>`;
    drawerEl.querySelector(".usx-dx").onclick = closeDrawer;
    const list = drawerEl.querySelector(".usx-drawer-list");
    const input = drawerEl.querySelector("input");
    const rows = cards.map((el, idx) => ({
      idx,
      el,
      title: (el.querySelector(".item-title")?.textContent || el.title || "").trim(),
      logo: el.querySelector(".live-picon")?.getAttribute("src") || "",
      on: el.classList.contains("dk-on"),
    }));
    const draw = () => {
      const q = input.value.trim().toLowerCase();
      list.innerHTML = rows
        .filter((r) => !q || r.title.toLowerCase().includes(q))
        .slice(0, 200)
        .map((r) => `<button type="button" class="usx-drawer-item${r.on ? " on" : ""}" data-ch-i="${r.idx}">${r.logo ? `<img src="${esc(r.logo)}" alt="" loading="lazy">` : ""}<span>${esc(r.title)}</span>${r.on ? `<i>LIVE</i>` : ""}</button>`)
        .join("") || `<div style="padding:18px;text-align:center;opacity:.65">${esc(L("No channels found", "لا توجد قنوات"))}</div>`;
    };
    list.onclick = (e) => {
      const b = e.target.closest("button[data-ch-i]");
      if (!b) return;
      const target = rows[+b.dataset.chI];
      closeDrawer();
      if (target && target.el) target.el.click();
    };
    input.oninput = draw;
    draw();
    list.querySelector(".on")?.scrollIntoView({ block: "center" });
    input.focus();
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
    return `<div class="usx-menu-row">` +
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
    return false;
  }

  /* ------------------------------------------------------------ the player stops (new stream, close) */
  function stopX() {
    cancelCountdown();
    closeDrawer();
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

  window.USPlayer = { play, offer, pending, close, vlcHref, fullscreen, _vlcClick, video: () => video, engine: () => step(), facts };
})();
