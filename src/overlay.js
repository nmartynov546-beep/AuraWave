(function () {
  if (window.top !== window || window.__auraWaveLyricsInit) return;
  window.__auraWaveLyricsInit = true;
  let lines = [], plain = '', source = '', state = 'idle', reqId = 0, cur = -1, curW = -1, key = '', open = false, pageOpen = false, showCfg = false, showSearch = false;
  let basePos = 0, baseTs = 0, playing = false, lastDur = 0, lastPosTxt = '', rafId = 0;
  let lastTrack = null, curTrackMeta = { title: '', artist: '', art: '', artHd: '' };
  let syncOffset = 0;
  try {
    const savedOff = parseFloat(localStorage.getItem('aw_lyrics_offset') || '0');
    if (Number.isFinite(savedOff)) syncOffset = Math.max(-5, Math.min(5, Math.round(savedOff * 10) / 10));
  } catch (_e) {}
  let milestone50 = false, milestone85 = false, lastPopPlaying = null, observedTimeEl = null, timeObserver = null;
  let lastReportedPos = 0, justSeeked = false, lastPopLineIdx = -1, lastPopAt = 0, lastVibeSection = -1, vibeMode = 0, hasWordSync = false;
  let uiPlaying = null, uiClock = '', uiTimecode = '', uiTimeCur = '', uiTimeRem = '', uiRingPct = -1, uiIslBadge = '', uiLivePill = '', uiProgW = '', uiVibeCount = '';
  const trackedAudio = new Set();
  let msState = null;

  function registerAudio(el) {
    if (!el || trackedAudio.has(el)) return;
    try {
      trackedAudio.add(el);
      if (!el.__awSeekHooked && typeof el.addEventListener === 'function') {
        el.__awSeekHooked = true;
        el.addEventListener('seeked', () => {
          if (Number.isFinite(el.currentTime)) {
            basePos = el.currentTime;
            baseTs = performance.now();
            lastReportedPos = el.currentTime;
            justSeeked = true;
          }
        }, true);
      }
    } catch (_e) {}
  }

  if (typeof HTMLMediaElement !== 'undefined' && HTMLMediaElement.prototype && !HTMLMediaElement.prototype.__awPlayHooked) {
    HTMLMediaElement.prototype.__awPlayHooked = true;
    const origMediaPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      registerAudio(this);
      return origMediaPlay.apply(this, arguments);
    };
  }
  if (typeof document !== 'undefined' && document.createElement && !document.__awCreateElHooked) {
    document.__awCreateElHooked = true;
    const origCreateEl = document.createElement.bind(document);
    document.createElement = function (tag) {
      const el = origCreateEl.apply(document, arguments);
      try {
        const tn = String(tag || '').toLowerCase();
        if (tn === 'audio' || tn === 'video') registerAudio(el);
      } catch (_e) {}
      return el;
    };
  }
  if (typeof window.Audio === 'function' && !window.Audio.__awAudioHooked) {
    const OrigAudio = window.Audio;
    const WrappedAudio = function () {
      const inst = new OrigAudio(...arguments);
      registerAudio(inst);
      return inst;
    };
    WrappedAudio.prototype = OrigAudio.prototype;
    WrappedAudio.__awAudioHooked = true;
    try { window.Audio = WrappedAudio; } catch (_e) {}
  }
  try {
    if (navigator.mediaSession && typeof navigator.mediaSession.setPositionState === 'function' && !navigator.mediaSession.__awPosHooked) {
      navigator.mediaSession.__awPosHooked = true;
      const origSetPos = navigator.mediaSession.setPositionState.bind(navigator.mediaSession);
      navigator.mediaSession.setPositionState = function (st) {
        try {
          if (st && typeof st.position === 'number' && Number.isFinite(st.position)) {
            const now = performance.now();
            const dur = (typeof st.duration === 'number' && Number.isFinite(st.duration)) ? st.duration : 0;
            const rate = (typeof st.playbackRate === 'number' && Number.isFinite(st.playbackRate) && st.playbackRate > 0) ? st.playbackRate : 1;
            msState = { pos: st.position, dur, rate, ts: now };
            if (Math.abs(st.position - lastReportedPos) > 0.6) {
              justSeeked = true;
              basePos = st.position;
              baseTs = now;
              lastReportedPos = st.position;
            }
          }
        } catch (_e) {}
        return origSetPos(st);
      };
    }
  } catch (_e) {}

  const waveSvg = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="flex-shrink:0"><defs><linearGradient id="awg" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#A855F7"/><stop offset="55%" stop-color="#EC4899"/><stop offset="100%" stop-color="#22D3EE"/></linearGradient></defs><rect x="2" y="9" width="3" height="7" rx="1.5" fill="url(#awg)"/><rect x="7" y="5" width="3" height="14" rx="1.5" fill="url(#awg)"/><path d="M12 19V9a6 6 0 0 1 10-4.4c-2.6-.2-4.7 1.4-5 4.1V19a1.5 1.5 0 0 1-3 0h-2z" fill="url(#awg)"/><rect x="19" y="12" width="3" height="7" rx="1.5" fill="url(#awg)"/></svg>';
  const prevSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/></svg>';
  const nextSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M16 6h2v12h-2zm-10 12 8.5-6L6 6z"/></svg>';
  const playSvg = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
  const pauseSvg = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>';

  const css = document.createElement('style');
  css.textContent = `
  #scl-panel,#scl-panel *,#scl-page,#scl-page *{box-sizing:border-box}
  #scl-panel{position:fixed;left:16px;bottom:64px;width:min(410px,calc(100vw - 32px));height:min(580px,calc(100vh - 80px));max-height:calc(100vh - 80px);z-index:2147483645;background:var(--sc-bg,rgba(14,14,20,.96));backdrop-filter:blur(18px);border:1px solid var(--sc-border,#28283A);border-radius:16px;color:var(--sc-text,#F0F0F7);font-family:"Segoe UI",system-ui,sans-serif;display:none;flex-direction:column;box-shadow:0 14px 40px #000c;overflow:hidden}
  #scl-panel.on{display:flex}
  #scl-head{display:flex;align-items:center;gap:6px;padding:10px 12px;font-size:12px;color:var(--sc-muted,#9898B0);border-bottom:1px solid var(--sc-border,#28283A);background:var(--sc-toolbar,#13131C)}
  #scl-brand{font-size:11px;font-weight:700;letter-spacing:.03em;color:var(--sc-accent,#A855F7);flex-shrink:0}
  #scl-title{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600;color:var(--sc-text,#F0F0F7)}
  .scl-src{font-size:11px;padding:2px 8px;border-radius:10px;background:rgba(255,255,255,.1);color:#fff;display:none;flex-shrink:0;font-weight:700;letter-spacing:.02em}
  .scl-src.on{display:inline-block}
  .scl-hbtn{background:transparent;border:1px solid var(--sc-border,#28283A);color:var(--sc-text,#F0F0F7);border-radius:8px;padding:3px 8px;font-size:11px;line-height:1.3;cursor:pointer;flex-shrink:0;white-space:nowrap}
  .scl-hbtn:hover{background:var(--sc-hover,#1F1F2E);border-color:var(--sc-accent,#A855F7)}
  #scl-cfg{display:none;flex-direction:column;gap:8px;padding:12px 14px;background:var(--sc-toolbar,#13131C);border-bottom:1px solid var(--sc-border,#28283A);font-size:12px;color:var(--sc-text,#F0F0F7);max-height:72%;overflow-y:auto}
  #scl-cfg.on{display:flex}
  #scl-cfg label{display:flex;flex-direction:column;gap:4px;color:var(--sc-muted,#9898B0)}
  #scl-cfg select,#scl-cfg input,#scl-page-search input{background:var(--sc-bg,#0E0E14);color:var(--sc-text,#F0F0F7);border:1px solid var(--sc-border,#28283A);border-radius:8px;padding:7px 9px;font-size:12px}
  .scl-cfg-sep{height:1px;background:var(--sc-border,#28283A);margin:2px 0}
  .scl-cfg-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
  .scl-cfg-row button,.scl-pbtn{background:var(--sc-accent,#A855F7);color:#fff;border:0;border-radius:10px;padding:6px 12px;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap}
  .scl-cfg-row button.sec,.scl-pbtn.sec{background:rgba(255,255,255,.08);color:#fff;border:1px solid rgba(255,255,255,.16)}
  .scl-cfg-row button.sec:hover,.scl-pbtn.sec:hover{background:rgba(255,255,255,.15);border-color:rgba(255,255,255,.32)}
  #scl-cfg-msg,#scl-proxy-msg{font-size:11px;color:#9fd49f;line-height:1.35}
  #scl-proxy-msg.warn{color:#fbbf24}
  #scl-body{position:relative;flex:1;overflow-y:auto;padding:40% 16px;scroll-behavior:smooth;scrollbar-width:none}
  .scl-l{font-size:21px;font-weight:700;line-height:1.35;margin:10px 0;color:var(--sc-text,#F0F0F7);opacity:.35;transition:all .32s ease;cursor:pointer;transform-origin:left}
  .scl-l.past{opacity:.2}
  .scl-l.cur{opacity:1;color:var(--sc-text,#F0F0F7);transform:scale(1.04)}
  .scl-w{display:inline-block;position:relative;will-change:transform,opacity,background-position;transition:color .14s ease,opacity .14s ease,transform .16s cubic-bezier(.22,1,.36,1),filter .16s ease}
  .scl-l.cur .scl-w{opacity:.44}
  .scl-l.cur .scl-w.done{color:var(--sc-accent,#A855F7);opacity:.92}
  .scl-l.cur .scl-w.now{opacity:1;color:var(--sc-accent,#A855F7);background-image:linear-gradient(90deg,var(--sc-accent,#A855F7) calc(var(--wp,0%) - 14%),#fff var(--wp,0%),rgba(240,240,247,.42) calc(var(--wp,0%) + 16%));-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;transform:translate3d(0,-1.5px,0) scale(1.045);filter:drop-shadow(0 0 10px rgba(var(--sc-accent-rgb,168,85,247),.48))}
  .scl-msg{text-align:center;color:var(--sc-muted,#9898B0);font-size:15px;padding-top:30%}
  .scl-plain{white-space:pre-wrap;font-size:15px;line-height:1.6;color:var(--sc-text,#F0F0F7)}

  /* Full-Screen Apple-Music / Dynamic-Island Lyrics Page */
  #scl-page{--lp-accent:var(--sc-accent,#A855F7);--lp-glow:rgba(var(--sc-accent-rgb,168,85,247),.52);--lp-tint:rgba(var(--sc-accent-rgb,168,85,247),.26);position:fixed;inset:0;width:100vw;height:100vh;z-index:2147483647;display:none;flex-direction:column;color:var(--sc-text,#fff);font-family:"Segoe UI",-apple-system,system-ui,sans-serif;background:var(--sc-bg,#0a0a0f);overflow:hidden}
  #scl-page.on{display:flex}
  #scl-page-bg{position:absolute;inset:-40px;background-size:cover;background-position:center;filter:blur(72px) saturate(1.35) brightness(.44);transform:scale(1.12);transition:background-image .7s ease;pointer-events:none;z-index:0}
  #scl-page-tint{position:absolute;inset:0;background:radial-gradient(circle at 22% 78%,var(--lp-tint),transparent 54%),radial-gradient(circle at 76% 30%,rgba(255,255,255,.06),transparent 48%),linear-gradient(135deg,rgba(var(--sc-bg-rgb,8,8,12),.72),rgba(var(--sc-bg-rgb,12,12,18),.58));transition:background .6s ease;pointer-events:none;z-index:1}
  #scl-page-top,#scl-page-stage{position:relative;z-index:2}

  #scl-page-top{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:12px;padding:14px 28px 10px}
  #scl-top-left{display:flex;align-items:center;gap:12px}
  #scl-clock{font-size:13px;font-weight:700;letter-spacing:.02em;color:rgba(255,255,255,.9);font-variant-numeric:tabular-nums}
  #scl-top-right{display:flex;align-items:center;justify-content:flex-end;gap:8px}
  #scl-island{display:flex;align-items:center;gap:10px;background:#000;border:1px solid rgba(255,255,255,.14);border-radius:999px;padding:5px 10px 5px 7px;min-width:220px;max-width:340px;box-shadow:0 8px 24px rgba(0,0,0,.55);cursor:pointer;will-change:transform}
  #scl-island.pulse{animation:sclIslandPulse .48s cubic-bezier(.22,1.28,.36,1)}
  @keyframes sclIslandPulse{0%{transform:scale(1);border-color:rgba(255,255,255,.14)}45%{transform:scale(1.06,1.04);border-color:var(--lp-accent);box-shadow:0 8px 28px var(--lp-tint)}100%{transform:scale(1);border-color:rgba(255,255,255,.14)}}
  #scl-isl-art{width:24px;height:24px;border-radius:6px;object-fit:cover;background:#1d1d26;display:none;flex-shrink:0}
  #scl-isl-art.on{display:block}
  #scl-isl-title{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:12px;font-weight:600;color:#fff}
  #scl-isl-eq{display:flex;align-items:flex-end;gap:2px;height:12px;flex-shrink:0}
  #scl-isl-eq span{width:2.5px;height:4px;border-radius:2px;background:var(--lp-accent);transition:height .2s}
  #scl-page.playing #scl-isl-eq span{animation:sclEq .7s ease-in-out infinite alternate}
  #scl-page.playing #scl-isl-eq span:nth-child(2){animation-delay:.18s}
  #scl-page.playing #scl-isl-eq span:nth-child(3){animation-delay:.36s}
  @keyframes sclEq{from{height:4px}to{height:12px}}
  #scl-isl-badge{font-size:10px;font-weight:800;letter-spacing:.05em;padding:2px 7px;border-radius:999px;background:var(--lp-accent);color:var(--sc-accent-text,#fff);text-transform:uppercase;flex-shrink:0}

  #scl-page-stage{flex:1;min-height:0;display:grid;grid-template-columns:minmax(320px,400px) minmax(0,1fr);gap:42px;padding:8px 42px 26px;align-items:stretch}
  #scl-left-col{display:flex;flex-direction:column;gap:16px;min-height:0;justify-content:center}

  .scl-glass-card{background:rgba(var(--sc-bg-rgb,14,14,20),.68);backdrop-filter:blur(26px);border:1px solid var(--sc-border,rgba(255,255,255,.14));border-radius:22px;box-shadow:0 18px 46px rgba(0,0,0,.46);overflow:hidden}
  #scl-card-now{display:flex;flex-direction:column}
  #scl-art-wrap{position:relative;width:100%;aspect-ratio:1.28/1;max-height:270px;background:#161620;overflow:hidden}
  #scl-page-art{width:100%;height:100%;object-fit:cover;display:none}
  #scl-page-art.on{display:block}
  #scl-art-fallback{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:64px;color:rgba(255,255,255,.22)}
  #scl-art-wrap::after{content:'';position:absolute;inset:0;background:linear-gradient(to top,rgba(12,12,18,.94) 4%,rgba(12,12,18,.28) 46%,transparent 85%);pointer-events:none}
  #scl-art-top-pill{position:absolute;top:12px;left:12px;z-index:2;display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;background:rgba(0,0,0,.62);backdrop-filter:blur(10px);font-size:11px;font-weight:600;color:#fff;border:1px solid rgba(255,255,255,.12)}
  #scl-art-dot{width:7px;height:7px;border-radius:50%;background:var(--lp-accent);box-shadow:0 0 8px var(--lp-accent)}
  #scl-art-overlay{position:absolute;left:16px;right:16px;bottom:12px;z-index:2;display:flex;align-items:flex-end;justify-content:space-between;gap:10px}
  #scl-card-sub{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:rgba(255,255,255,.78);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #scl-timecode{font-size:12px;font-weight:700;font-variant-numeric:tabular-nums;font-family:Consolas,"Cascadia Mono",monospace;color:rgba(255,255,255,.86);flex-shrink:0}

  #scl-now-body{padding:14px 18px 16px;display:flex;flex-direction:column;gap:8px}
  #scl-page-track-title{font-size:20px;font-weight:800;line-height:1.2;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #scl-page-track-artist{font-size:13px;font-weight:600;color:rgba(255,255,255,.68);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #scl-prog-wrap{display:flex;flex-direction:column;gap:5px;margin-top:2px}
  #scl-prog-bar{position:relative;height:6px;border-radius:999px;background:rgba(255,255,255,.16);cursor:pointer;overflow:hidden}
  #scl-prog-bar:hover{height:8px}
  #scl-prog-fill{position:absolute;left:0;top:0;bottom:0;width:0%;border-radius:999px;background:rgba(255,255,255,.92);transition:width .12s linear}
  #scl-prog-times{display:flex;justify-content:space-between;font-size:11px;font-weight:600;color:rgba(255,255,255,.62);font-variant-numeric:tabular-nums}
  #scl-controls{display:flex;align-items:center;justify-content:center;gap:20px;padding-top:2px}
  .scl-cbtn{width:38px;height:38px;border-radius:50%;border:0;background:transparent;color:rgba(255,255,255,.86);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background-color .15s,transform .12s,color .15s}
  .scl-cbtn svg{pointer-events:none}
  .scl-cbtn:hover{background:rgba(255,255,255,.12);color:#fff;transform:scale(1.06)}
  .scl-cbtn.main{width:46px;height:46px;background:rgba(255,255,255,.16);color:#fff}
  .scl-cbtn.main:hover{background:rgba(255,255,255,.26)}

  #scl-card-vibe{padding:14px 16px;border:1px solid var(--lp-accent);box-shadow:0 12px 34px var(--lp-tint),inset 0 0 24px rgba(255,255,255,.03);transition:border-color .4s ease,box-shadow .4s ease,background .35s ease;display:flex;flex-direction:column;gap:10px;transform-style:preserve-3d;will-change:transform,opacity}
  #scl-card-vibe.flip{animation:sclCardFlip .48s cubic-bezier(.22,1.2,.36,1)}
  @keyframes sclCardFlip{0%{opacity:.42;transform:perspective(900px) rotateX(-12deg) rotateZ(-2deg) translate3d(0,10px,0) scale(.96)}100%{opacity:1;transform:perspective(900px) rotateX(0) rotateZ(0) translate3d(0,0,0) scale(1)}}
  #scl-vibe-head{display:flex;align-items:center;justify-content:space-between;font-size:12px;font-weight:700;color:rgba(255,255,255,.88)}
  #scl-vibe-head-l{display:flex;align-items:center;gap:7px}
  #scl-vibe-dot{width:8px;height:8px;border-radius:50%;background:var(--lp-accent);box-shadow:0 0 10px var(--lp-accent)}
  #scl-vibe-count{font-size:11px;color:rgba(255,255,255,.55);font-variant-numeric:tabular-nums}
  #scl-vibe-stripes{position:relative;width:100%;height:8px;border-radius:999px;background:rgba(255,255,255,.08);overflow:hidden}
  #scl-vibe-fill{width:100%;height:100%;border-radius:999px;overflow:hidden;position:relative}
  #scl-vibe-fill-in{position:absolute;top:0;bottom:0;left:-48px;right:-48px;background:repeating-linear-gradient(-45deg,var(--lp-accent) 0px 8px,rgba(0,0,0,.32) 8px 16px);will-change:transform}
  #scl-page.playing #scl-vibe-fill-in{animation:sclStripeSlide .9s linear infinite}
  @keyframes sclStripeSlide{0%{transform:translate3d(0,0,0)}100%{transform:translate3d(22.6274px,0,0)}}
  #scl-vibe-body{display:flex;align-items:center;gap:14px}
  #scl-vibe-badge{display:none;width:44px;height:44px;border-radius:13px;background:rgba(var(--sc-accent-rgb,168,85,247),.20);border:1px solid var(--lp-accent);box-shadow:0 0 18px var(--lp-tint);color:var(--lp-accent);align-items:center;justify-content:center;font-size:19px;font-weight:800;flex-shrink:0}
  #scl-card-vibe.vibe-mode-stripe #scl-ring-wrap{display:none}
  #scl-card-vibe.vibe-mode-stripe #scl-vibe-badge{display:flex}
  #scl-card-vibe.vibe-mode-stripe #scl-vibe-line{text-transform:uppercase;letter-spacing:.02em}
  #scl-card-vibe.vibe-mode-focus{background:linear-gradient(135deg,rgba(var(--sc-accent-rgb,168,85,247),.22),rgba(var(--sc-bg-rgb,14,14,20),.78))}
  #scl-card-vibe.vibe-mode-focus #scl-ring-wrap{display:none}
  #scl-card-vibe.vibe-mode-focus #scl-vibe-badge{display:flex;border-radius:50%}
  #scl-ring-wrap{position:relative;width:54px;height:54px;flex-shrink:0;display:flex;align-items:center;justify-content:center}
  #scl-ring-wrap svg{transform:rotate(-90deg)}
  #scl-ring-bg{fill:none;stroke:rgba(255,255,255,.14);stroke-width:4}
  #scl-ring-fg{fill:none;stroke:var(--lp-accent);stroke-width:4;stroke-linecap:round;stroke-dasharray:138.23;stroke-dashoffset:138.23;transition:stroke-dashoffset .2s linear,stroke .4s ease}
  #scl-ring-pct{position:absolute;font-size:11px;font-weight:800;color:#fff;font-variant-numeric:tabular-nums}
  #scl-vibe-text{flex:1;min-width:0}
  #scl-vibe-line{font-size:16px;font-weight:800;line-height:1.25;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #scl-vibe-next{font-size:12px;color:rgba(255,255,255,.62);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

  #scl-page-search{display:none;flex-direction:column;gap:8px}
  #scl-page-search.on{display:flex}
  #scl-card-vibe.search-mode #scl-vibe-content{display:none}
  #scl-vibe-content{display:flex;flex-direction:column;gap:10px}
  .scl-search-row{display:flex;gap:8px}
  #scl-page-search input{flex:1;min-width:0;width:100%}

  #scl-lyrics-col{position:relative;display:flex;flex-direction:column;min-width:0;min-height:0}
  #scl-lyrics-head{display:flex;align-items:center;gap:10px;padding:6px 0 10px;flex-shrink:0;flex-wrap:wrap}
  #scl-lyrics-label{font-size:14px;font-weight:700;color:rgba(255,255,255,.72)}
  #scl-live-pill{font-size:10px;font-weight:800;letter-spacing:.06em;padding:2px 8px;border-radius:6px;background:rgba(255,255,255,.14);color:rgba(255,255,255,.92);border:1px solid rgba(255,255,255,.16);text-transform:uppercase}
  #scl-sync-ctrl{display:inline-flex;align-items:center;gap:4px;margin-left:auto;padding:2px 6px;border-radius:999px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.14);font-size:11px;color:rgba(255,255,255,.86)}
  .scl-sync-lbl{font-size:10px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;opacity:.7;padding:0 3px}
  #scl-sync-ctrl button{background:transparent;border:0;color:inherit;cursor:pointer;font-size:11px;font-weight:700;padding:2px 6px;border-radius:999px;line-height:1.2;font-variant-numeric:tabular-nums}
  #scl-sync-ctrl button:hover{background:rgba(255,255,255,.14);color:var(--lp-accent)}
  #scl-popups{position:absolute;top:14px;right:20px;z-index:20;display:flex;flex-direction:column;gap:10px;width:min(340px,86vw);pointer-events:none}
  .scl-popup{pointer-events:auto;position:relative;display:flex;align-items:center;gap:10px;padding:10px 12px 13px;border-radius:16px;background:rgba(var(--sc-bg-rgb,18,18,24),.84);backdrop-filter:blur(22px);border:1px solid var(--sc-border,rgba(255,255,255,.16));box-shadow:0 14px 36px rgba(0,0,0,.46);overflow:hidden;will-change:transform,opacity;animation:sclPopIn .34s cubic-bezier(.22,1.28,.36,1) forwards}
  .scl-popup.out{animation:sclPopOut .24s ease forwards}
  @keyframes sclPopIn{from{opacity:0;transform:translate3d(0,-22px,0) scale(.92)}to{opacity:1;transform:translate3d(0,0,0) scale(1)}}
  @keyframes sclPopOut{to{opacity:0;transform:translate3d(0,-14px,0) scale(.95)}}
  .scl-pop-art{width:36px;height:36px;border-radius:10px;object-fit:cover;flex-shrink:0;background:rgba(255,255,255,.08)}
  .scl-pop-ico{width:36px;height:36px;border-radius:10px;background:var(--lp-accent);box-shadow:0 0 14px var(--lp-tint);color:var(--sc-accent-text,#fff);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:15px;flex-shrink:0}
  .scl-pop-body{flex:1;min-width:0}
  .scl-pop-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:2px}
  .scl-pop-tag{font-size:9.5px;font-weight:800;letter-spacing:.07em;text-transform:uppercase;color:var(--lp-accent)}
  .scl-pop-time{font-size:10px;font-weight:600;color:rgba(255,255,255,.48)}
  .scl-pop-title{font-size:12.5px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .scl-pop-sub{font-size:11px;color:rgba(255,255,255,.72);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .scl-pop-act{background:var(--lp-accent);color:var(--sc-accent-text,#fff);border:0;border-radius:8px;padding:4px 9px;font-size:11px;font-weight:700;cursor:pointer;flex-shrink:0}
  .scl-pop-close{background:transparent;border:0;color:rgba(255,255,255,.55);font-size:15px;line-height:1;padding:2px 4px;cursor:pointer;flex-shrink:0}
  .scl-pop-close:hover{color:#fff}
  .scl-pop-bar{position:absolute;left:0;right:0;bottom:0;height:2.5px;background:var(--lp-accent);transform-origin:left center;animation:sclPopBar var(--pop-dur,3600ms) linear forwards}
  @keyframes sclPopBar{from{transform:scaleX(1)}to{transform:scaleX(0)}}

  #scl-page-body{position:relative;flex:1;overflow-y:auto;padding:18vh 12px 38vh;scroll-behavior:smooth;scrollbar-width:none;-webkit-mask-image:linear-gradient(transparent,#000 12%,#000 84%,transparent)}
  #scl-page-body::-webkit-scrollbar{display:none}
  #scl-page-body .scl-l{font-size:clamp(26px,3.2vw,42px);font-weight:800;line-height:1.24;letter-spacing:-.015em;text-align:left;transform-origin:left center;margin:18px 0;color:rgba(255,255,255,.36);opacity:.36;filter:none;will-change:transform,opacity;transition:opacity .32s ease,transform .32s ease,filter .32s ease}
  #scl-page-body .scl-l:hover{opacity:.86;filter:none}
  #scl-page-body .scl-l.past{opacity:.28;filter:blur(1.2px)}
  #scl-page-body .scl-l.next{opacity:.56;filter:blur(.4px)}
  #scl-page-body .scl-l.cur{opacity:1;filter:none;color:#fff;transform:translate3d(0,0,0) scale(1.02)}
  #scl-page-body .scl-l.cur .scl-w{color:rgba(255,255,255,.46);opacity:1}
  #scl-page-body .scl-l.cur .scl-w.done{color:#fff;opacity:1}
  #scl-page-body .scl-l.cur .scl-w.now{opacity:1;color:#fff;background-image:linear-gradient(90deg,#ffffff calc(var(--wp,0%) - 14%),var(--lp-accent) var(--wp,0%),rgba(255,255,255,.44) calc(var(--wp,0%) + 16%));-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;transform:translate3d(0,-2px,0) scale(1.045);filter:drop-shadow(0 0 16px var(--lp-glow))}
  .scl-sparkle{position:absolute;top:-4px;pointer-events:none;font-size:11px;line-height:1;color:var(--lp-accent);-webkit-text-fill-color:var(--lp-accent);text-shadow:0 0 10px var(--lp-glow);will-change:transform,opacity;animation:sclSparkle .65s cubic-bezier(.2,.8,.2,1) forwards}
  @keyframes sclSparkle{0%{opacity:.95;transform:translate3d(0,0,0) scale(.75)}100%{opacity:0;transform:translate3d(var(--sx,6px),-18px,0) scale(1.15)}}
  #scl-page-body .scl-plain{font-size:20px;line-height:1.75;text-align:left;max-width:740px;color:rgba(255,255,255,.92)}
  #scl-page-body .scl-msg{padding-top:16vh;font-size:19px;text-align:left;color:rgba(255,255,255,.68)}

  html[data-sc-dark="0"] .scl-src{background:rgba(0,0,0,.08);color:#1a1a1d}
  html[data-sc-dark="0"] .scl-cfg-row button.sec{background:rgba(0,0,0,.06);color:#1a1a1d;border-color:rgba(0,0,0,.16)}
  html[data-sc-dark="0"] .scl-cfg-row button.sec:hover{background:rgba(0,0,0,.12);border-color:var(--sc-accent,#A855F7)}
  html[data-sc-dark="0"] #scl-page{background:var(--sc-bg,#f5f6f8);color:#1a1a1d}
  html[data-sc-dark="0"] #scl-page-bg{filter:blur(72px) saturate(1.25) brightness(1.12);opacity:.38}
  html[data-sc-dark="0"] #scl-page-tint{background:radial-gradient(circle at 22% 78%,var(--lp-tint),transparent 54%),radial-gradient(circle at 76% 30%,rgba(255,255,255,.55),transparent 50%),linear-gradient(135deg,rgba(248,249,252,.84),rgba(240,242,247,.76))}
  html[data-sc-dark="0"] #scl-page .scl-glass-card{background:rgba(255,255,255,.78);border-color:rgba(0,0,0,.1);box-shadow:0 16px 40px rgba(0,0,0,.1)}
  html[data-sc-dark="0"] #scl-page #scl-clock,
  html[data-sc-dark="0"] #scl-page #scl-page-track-title,
  html[data-sc-dark="0"] #scl-page #scl-vibe-head,
  html[data-sc-dark="0"] #scl-page #scl-ring-pct,
  html[data-sc-dark="0"] #scl-page #scl-vibe-line,
  html[data-sc-dark="0"] #scl-page .scl-pop-title{color:#1a1a1d}
  html[data-sc-dark="0"] #scl-page #scl-page-track-artist,
  html[data-sc-dark="0"] #scl-page #scl-prog-times,
  html[data-sc-dark="0"] #scl-page #scl-vibe-count,
  html[data-sc-dark="0"] #scl-page #scl-vibe-next,
  html[data-sc-dark="0"] #scl-page #scl-lyrics-label,
  html[data-sc-dark="0"] #scl-page .scl-pop-sub{color:rgba(26,26,29,.66)}
  html[data-sc-dark="0"] #scl-page .scl-pbtn.sec,
  html[data-sc-dark="0"] #scl-page #scl-live-pill,
  html[data-sc-dark="0"] #scl-page #scl-sync-ctrl{background:rgba(255,255,255,.78);color:#1a1a1d;border-color:rgba(0,0,0,.14)}
  html[data-sc-dark="0"] #scl-page #scl-sync-ctrl button:hover{background:rgba(0,0,0,.08)}
  html[data-sc-dark="0"] #scl-page .scl-pbtn.sec:hover{background:rgba(255,255,255,.95);border-color:var(--lp-accent)}
  html[data-sc-dark="0"] #scl-page .scl-cbtn{color:#1a1a1d}
  html[data-sc-dark="0"] #scl-page .scl-cbtn:hover{background:rgba(0,0,0,.08);color:#000}
  html[data-sc-dark="0"] #scl-page .scl-cbtn.main{background:rgba(0,0,0,.1);color:#1a1a1d}
  html[data-sc-dark="0"] #scl-page .scl-cbtn.main:hover{background:rgba(0,0,0,.16)}
  html[data-sc-dark="0"] #scl-page #scl-prog-bar{background:rgba(0,0,0,.12)}
  html[data-sc-dark="0"] #scl-page #scl-prog-fill{background:var(--lp-accent)}
  html[data-sc-dark="0"] #scl-page #scl-ring-bg{stroke:rgba(0,0,0,.12)}
  html[data-sc-dark="0"] #scl-page #scl-vibe-stripes{background:rgba(0,0,0,.08)}
  html[data-sc-dark="0"] #scl-page #scl-vibe-fill-in{background:repeating-linear-gradient(-45deg,var(--lp-accent) 0px 8px,rgba(0,0,0,.16) 8px 16px)}
  html[data-sc-dark="0"] #scl-page #scl-card-vibe.vibe-mode-focus{background:linear-gradient(135deg,rgba(var(--sc-accent-rgb,168,85,247),.16),rgba(255,255,255,.86))}
  html[data-sc-dark="0"] #scl-page .scl-popup{background:rgba(255,255,255,.92);border-color:rgba(0,0,0,.12);box-shadow:0 14px 36px rgba(0,0,0,.14)}
  html[data-sc-dark="0"] #scl-page .scl-pop-time{color:rgba(26,26,29,.48)}
  html[data-sc-dark="0"] #scl-page .scl-pop-close{color:rgba(26,26,29,.5)}
  html[data-sc-dark="0"] #scl-page .scl-pop-close:hover{color:#1a1a1d}
  html[data-sc-dark="0"] #scl-page #scl-page-body .scl-l{color:rgba(26,26,29,.34)}
  html[data-sc-dark="0"] #scl-page #scl-page-body .scl-l.cur{color:#1a1a1d}
  html[data-sc-dark="0"] #scl-page #scl-page-body .scl-l.cur .scl-w{color:rgba(26,26,29,.45)}
  html[data-sc-dark="0"] #scl-page #scl-page-body .scl-l.cur .scl-w.done{color:#1a1a1d;opacity:1}
  html[data-sc-dark="0"] #scl-page #scl-page-body .scl-l.cur .scl-w.now{opacity:1;color:var(--lp-accent);background-image:linear-gradient(90deg,#1a1a1d calc(var(--wp,0%) - 14%),var(--lp-accent) var(--wp,0%),rgba(26,26,29,.36) calc(var(--wp,0%) + 16%));-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;transform:translate3d(0,-2px,0) scale(1.045);filter:drop-shadow(0 0 12px var(--lp-glow))}
  html[data-sc-dark="0"] #scl-page #scl-page-body .scl-plain{color:rgba(26,26,29,.9)}
  html[data-sc-dark="0"] #scl-page #scl-page-body .scl-msg{color:rgba(26,26,29,.62)}

  @media (max-width:860px){
    #scl-page-top{padding:12px 16px;grid-template-columns:auto 1fr auto}
    #scl-clock{display:none}
    #scl-page-stage{grid-template-columns:1fr;gap:16px;padding:6px 18px 18px;overflow-y:auto}
    #scl-art-wrap{aspect-ratio:2/1;max-height:170px}
    #scl-page-body{padding:24px 4px 120px}
  }`;

  const cfgHtml = `
    <label>Primary Lyrics Provider
      <select id="scl-prov">
        <option value="lrclib">LRCLIB (Default, Yandex fallback)</option>
        <option value="yandex">Yandex Music (LRCLIB fallback)</option>
      </select>
    </label>
    <label>Yandex Music OAuth Token (<span id="scl-tok-state">not set</span>)
      <input id="scl-tok" type="password" autocomplete="off" placeholder="Paste OAuth token (leave blank to keep)" />
    </label>
    <label style="flex-direction:row;align-items:center;gap:6px;cursor:pointer">
      <input id="scl-hq" type="checkbox" checked style="width:auto;margin:0" />
      <span>Prefer best standard audio (Opus / SQ)</span>
    </label>
    <div class="scl-cfg-sep"></div>
    <label>Region / All-Countries Proxy (optional, for geo-locked tracks)
      <input id="scl-proxy" type="text" autocomplete="off" placeholder="socks5://127.0.0.1:40000 or http://host:port" />
    </label>
    <label>Proxy Scope (Split-Routing)
      <select id="scl-proxy-scope">
        <option value="soundcloud">SoundCloud &amp; Audio Only (keeps games low-ping)</option>
        <option value="all">All AuraWave Traffic</option>
      </select>
    </label>
    <div class="scl-cfg-row">
      <button id="scl-proxy-detect" class="sec" type="button">Auto-Detect</button>
      <button id="scl-proxy-check" class="sec" type="button">Check Region</button>
    </div>
    <div id="scl-proxy-msg"></div>
    <div class="scl-cfg-row">
      <button id="scl-save" type="button">Save &amp; Refetch</button>
      <button id="scl-clear" class="sec" type="button">Clear Token</button>
      <span id="scl-cfg-msg"></span>
    </div>`;

  const panel = document.createElement('div');
  panel.id = 'scl-panel';
  panel.setAttribute('translate', 'no');
  panel.classList.add('notranslate');
  panel.innerHTML = `
    <div id="scl-head">
      ${waveSvg}
      <span id="scl-brand">AuraWave</span>
      <span id="scl-title">Lyrics</span>
      <span id="scl-src" class="scl-src"></span>
      <button id="scl-expand-btn" class="scl-hbtn" title="Открыть страницу текста песни">Страница текста</button>
      <button id="scl-cfg-btn" class="scl-hbtn" title="AuraWave settings &amp; Region Proxy">⚙</button>
    </div>
    <div id="scl-cfg">${cfgHtml}</div>
    <div id="scl-body"></div>`;

  const page = document.createElement('div');
  page.id = 'scl-page';
  page.setAttribute('translate', 'no');
  page.classList.add('notranslate');
  page.innerHTML = `
    <div id="scl-page-bg"></div>
    <div id="scl-page-tint"></div>
    <div id="scl-popups"></div>
    <div id="scl-page-top">
      <div id="scl-top-left">
        <button id="scl-page-back" class="scl-pbtn sec" type="button">← Назад</button>
        <span id="scl-clock">00:00</span>
      </div>
      <div id="scl-island">
        <img id="scl-isl-art" alt="" />
        <span id="scl-isl-title">AuraWave</span>
        <div id="scl-isl-eq"><span></span><span></span><span></span></div>
        <span id="scl-isl-badge">ON</span>
      </div>
      <div id="scl-top-right">
        <span id="scl-page-src" class="scl-src"></span>
        <button id="scl-search-toggle" class="scl-pbtn sec" type="button" title="Вручную найти текст">🔍</button>
        <button id="scl-page-genius" class="scl-pbtn sec" type="button">Genius</button>
        <button id="scl-page-cfg-btn" class="scl-pbtn sec" type="button">⚙</button>
      </div>
    </div>
    <div id="scl-page-stage">
      <div id="scl-left-col">
        <div id="scl-card-now" class="scl-glass-card">
          <div id="scl-art-wrap">
            <div id="scl-art-fallback">♫</div>
            <img id="scl-page-art" alt="" />
            <div id="scl-art-top-pill"><span id="scl-art-dot"></span><span>Now playing</span></div>
            <div id="scl-art-overlay">
              <div id="scl-card-sub">SOUNDCLOUD</div>
              <div id="scl-timecode">00:00:00</div>
            </div>
          </div>
          <div id="scl-now-body">
            <div id="scl-page-track-title">Нет активного трека</div>
            <div id="scl-page-track-artist">Запустите трек в SoundCloud</div>
            <div id="scl-prog-wrap">
              <div id="scl-prog-bar" title="Кликните для перемотки"><div id="scl-prog-fill"></div></div>
              <div id="scl-prog-times"><span id="scl-time-cur">0:00</span><span id="scl-time-rem">-0:00</span></div>
            </div>
            <div id="scl-controls">
              <button id="scl-page-prev" class="scl-cbtn" type="button" title="Предыдущий">${prevSvg}</button>
              <button id="scl-page-play" class="scl-cbtn main" type="button" title="Play / Pause">${playSvg}</button>
              <button id="scl-page-next" class="scl-cbtn" type="button" title="Следующий">${nextSvg}</button>
            </div>
          </div>
        </div>

        <div id="scl-card-vibe" class="scl-glass-card vibe-mode-ring">
          <div id="scl-vibe-content">
            <div id="scl-vibe-head">
              <span id="scl-vibe-head-l"><span id="scl-vibe-dot"></span><span id="scl-vibe-tag">Synced Vibe</span></span>
              <span id="scl-vibe-count">0 / 0</span>
            </div>
            <div id="scl-vibe-stripes"><div id="scl-vibe-fill"><div id="scl-vibe-fill-in"></div></div></div>
            <div id="scl-vibe-body">
              <div id="scl-vibe-badge">✦</div>
              <div id="scl-ring-wrap">
                <svg width="54" height="54" viewBox="0 0 54 54">
                  <circle id="scl-ring-bg" cx="27" cy="27" r="22"></circle>
                  <circle id="scl-ring-fg" cx="27" cy="27" r="22"></circle>
                </svg>
                <span id="scl-ring-pct">0%</span>
              </div>
              <div id="scl-vibe-text">
                <div id="scl-vibe-line">Play a track</div>
                <div id="scl-vibe-next">Kinetic karaoke &amp; live sync</div>
              </div>
            </div>
          </div>
          <form id="scl-page-search">
            <div class="scl-search-row">
              <input id="scl-man-artist" type="text" placeholder="Исполнитель" />
              <input id="scl-man-title" type="text" placeholder="Название трека" />
            </div>
            <div class="scl-search-row">
              <button id="scl-man-go" class="scl-pbtn" type="submit" style="flex:1">Найти текст</button>
              <button id="scl-man-cancel" class="scl-pbtn sec" type="button">Готово</button>
            </div>
          </form>
        </div>
      </div>

      <div id="scl-lyrics-col">
        <div id="scl-lyrics-head">
          <span id="scl-lyrics-label">Lyrics</span>
          <span id="scl-live-pill">LIVE</span>
          <div id="scl-sync-ctrl">
            <span class="scl-sync-lbl">Sync</span>
            <button id="scl-sync-dec" type="button" title="-0.1s">−</button>
            <button id="scl-sync-val" type="button" title="Reset sync offset">0.0s</button>
            <button id="scl-sync-inc" type="button" title="+0.1s">+</button>
          </div>
        </div>
        <div id="scl-page-body"></div>
      </div>
    </div>`;

  function mount() {
    if (!document.body) return setTimeout(mount, 100);
    document.head.appendChild(css);
    document.body.append(panel, page);
  }
  mount();

  const q = s => panel.querySelector(s);
  const qp = s => page.querySelector(s);
  const body = () => q('#scl-body');
  const pageBody = () => qp('#scl-page-body');

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  function fmtTimecode(sec) {
    const ms = Math.max(0, Math.floor((sec || 0) * 100));
    const cs = ms % 100;
    const totalSec = Math.floor(ms / 100);
    const s = totalSec % 60;
    const m = Math.floor(totalSec / 60);
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s + ':' + (cs < 10 ? '0' : '') + cs;
  }

  function upscaleArt(url) {
    if (!url) return '';
    return url.replace(/-t\d+x\d+(?=\.[a-z0-9]+($|\?))/i, '-t500x500').replace(/-large(?=\.[a-z0-9]+($|\?))/i, '-t500x500');
  }

  function pulseIsland() {
    const isl = qp('#scl-island');
    if (!isl) return;
    isl.classList.remove('pulse');
    void isl.offsetWidth;
    isl.classList.add('pulse');
  }

  function pushPopup(opts) {
    const stack = qp('#scl-popups');
    if (!stack || !opts) return;
    while (stack.children.length >= 3) {
      stack.firstElementChild.remove();
    }
    const card = document.createElement('div');
    card.className = 'scl-popup';
    const dur = opts.duration || 3600;
    card.style.setProperty('--pop-dur', dur + 'ms');

    if (opts.art) {
      const img = document.createElement('img');
      img.className = 'scl-pop-art';
      img.alt = '';
      img.src = opts.art;
      img.onerror = () => img.remove();
      card.appendChild(img);
    } else {
      const ico = document.createElement('div');
      ico.className = 'scl-pop-ico';
      ico.textContent = opts.icon || '♪';
      card.appendChild(ico);
    }

    const bodyEl = document.createElement('div');
    bodyEl.className = 'scl-pop-body';
    const meta = document.createElement('div');
    meta.className = 'scl-pop-meta';
    const tagEl = document.createElement('span');
    tagEl.className = 'scl-pop-tag';
    tagEl.textContent = opts.tag || 'NOW';
    const timeEl = document.createElement('span');
    timeEl.className = 'scl-pop-time';
    timeEl.textContent = 'now';
    meta.append(tagEl, timeEl);

    const ttl = document.createElement('div');
    ttl.className = 'scl-pop-title';
    ttl.textContent = opts.title || '';
    const sub = document.createElement('div');
    sub.className = 'scl-pop-sub';
    sub.textContent = opts.sub || '';
    bodyEl.append(meta, ttl, sub);
    card.appendChild(bodyEl);

    const dismiss = () => {
      if (!card.parentNode || card.classList.contains('out')) return;
      card.classList.add('out');
      setTimeout(() => { if (card.parentNode) card.remove(); }, 240);
    };

    if (opts.actionLabel && typeof opts.onAction === 'function') {
      const act = document.createElement('button');
      act.type = 'button';
      act.className = 'scl-pop-act';
      act.textContent = opts.actionLabel;
      act.onclick = () => { dismiss(); opts.onAction(); };
      card.appendChild(act);
    }

    const cls = document.createElement('button');
    cls.type = 'button';
    cls.className = 'scl-pop-close';
    cls.textContent = '×';
    cls.onclick = dismiss;
    card.appendChild(cls);

    if (!opts.persistent) {
      const bar = document.createElement('div');
      bar.className = 'scl-pop-bar';
      card.appendChild(bar);
      setTimeout(dismiss, dur);
    }
    stack.appendChild(card);
    if (pageOpen) pulseIsland();
  }

  function renderSyncOffset() {
    const el = qp('#scl-sync-val');
    if (!el) return;
    if (Math.abs(syncOffset) < 0.05) el.textContent = '0.0s';
    else el.textContent = (syncOffset > 0 ? '+' : '') + syncOffset.toFixed(1) + 's';
  }

  function setSyncOffset(nextVal) {
    syncOffset = Math.max(-5, Math.min(5, Math.round(nextVal * 10) / 10));
    try { localStorage.setItem('aw_lyrics_offset', String(syncOffset)); } catch (_e) {}
    renderSyncOffset();
    update(curPos() + syncOffset, true);
    if (pageOpen) {
      const lbl = Math.abs(syncOffset) < 0.05 ? '0.0s' : ((syncOffset > 0 ? '+' : '') + syncOffset.toFixed(1) + 's');
      pushPopup({ tag: 'SYNC', title: 'Lyrics Sync Offset', sub: 'Timing offset: ' + lbl, icon: '⏱', duration: 2200 });
    }
  }

  function notifyLyricsState() {
    window.ipc && window.ipc.postMessage(JSON.stringify({ type: 'lyricsState', open: !!(open || pageOpen), pageOpen: !!pageOpen }));
  }

  function openRegionSettings() {
    pageOpen = false;
    page.classList.remove('on');
    open = true;
    showCfg = true;
    panel.classList.add('on');
    q('#scl-cfg').classList.add('on');
    notifyLyricsState();
    renderAll();
    window.ipc && window.ipc.postMessage(JSON.stringify({ type: 'getSettings' }));
    setTimeout(() => {
      const inp = q('#scl-proxy');
      if (inp) { inp.focus(); inp.scrollIntoView({ block: 'nearest' }); }
    }, 60);
  }

  function togglePanel(force) {
    open = typeof force === 'boolean' ? force : !open;
    panel.classList.toggle('on', open);
    notifyLyricsState();
    if (open) {
      renderAll();
      update(curPos() + syncOffset, true);
      ensureRaf();
      window.ipc.postMessage(JSON.stringify({ type: 'getSettings' }));
    }
  }

  function openPage() {
    pageOpen = true;
    open = false;
    panel.classList.remove('on');
    page.classList.add('on');
    lastPopPlaying = playing;
    lastPopLineIdx = -1;
    lastVibeSection = -1;
    renderSyncOffset();
    notifyLyricsState();
    updatePageHero();
    renderAll();
    update(curPos() + syncOffset, true);
    ensureRaf();
    if (curTrackMeta.title) {
      pushPopup({
        tag: 'NOW',
        title: curTrackMeta.title,
        sub: curTrackMeta.artist || 'SoundCloud',
        art: curTrackMeta.artHd || curTrackMeta.art,
        icon: '♫'
      });
    }
    window.ipc.postMessage(JSON.stringify({ type: 'getSettings' }));
  }

  function closePage() {
    pageOpen = false;
    page.classList.remove('on');
    notifyLyricsState();
  }

  window.__scToggleLyrics = togglePanel;
  window.__scLyricsOpenPage = openPage;
  window.__scOpenRegionSettings = openRegionSettings;

  q('#scl-expand-btn').onclick = openPage;
  qp('#scl-page-back').onclick = closePage;
  qp('#scl-page-cfg-btn').onclick = openRegionSettings;
  qp('#scl-sync-dec').onclick = () => setSyncOffset(syncOffset - 0.1);
  qp('#scl-sync-inc').onclick = () => setSyncOffset(syncOffset + 0.1);
  qp('#scl-sync-val').onclick = () => setSyncOffset(0);
  renderSyncOffset();

  qp('#scl-search-toggle').onclick = () => {
    showSearch = !showSearch;
    qp('#scl-card-vibe').classList.toggle('search-mode', showSearch);
    qp('#scl-page-search').classList.toggle('on', showSearch);
  };
  qp('#scl-man-cancel').onclick = () => {
    showSearch = false;
    qp('#scl-card-vibe').classList.remove('search-mode');
    qp('#scl-page-search').classList.remove('on');
  };

  function doTogglePlay() {
    const pb = document.querySelector('.playControls__play, .playControl, .playControls button[title*="Play" i], .playControls button[title*="Pause" i]');
    if (pb) {
      pb.click();
      return;
    }
    if (window.__scDesktop && window.__scDesktop.togglePlay) {
      window.__scDesktop.togglePlay();
      return;
    }
    const media = trackedAudio.size ? Array.from(trackedAudio) : Array.from(document.querySelectorAll('audio,video'));
    for (let i = 0; i < media.length; i++) {
      const a = media[i];
      if (a && Number.isFinite(a.duration) && a.duration > 0) {
        if (a.paused) a.play();
        else a.pause();
        return;
      }
    }
  }

  qp('#scl-page-play').onclick = doTogglePlay;
  qp('#scl-island').onclick = doTogglePlay;
  qp('#scl-page-prev').onclick = () => {
    const b = document.querySelector('.skipControl__previous');
    if (b) b.click();
    else if (window.__scDesktop && window.__scDesktop.prev) window.__scDesktop.prev();
  };
  qp('#scl-page-next').onclick = () => {
    const b = document.querySelector('.skipControl__next');
    if (b) b.click();
    else if (window.__scDesktop && window.__scDesktop.next) window.__scDesktop.next();
  };

  qp('#scl-prog-bar').onclick = e => {
    if (lastDur <= 0) return;
    const rect = qp('#scl-prog-bar').getBoundingClientRect();
    if (rect.width <= 0) return;
    const frac = Math.min(0.999, Math.max(0, (e.clientX - rect.left) / rect.width));
    seekTo(frac * lastDur);
  };

  qp('#scl-page-genius').onclick = () => {
    const query = ((curTrackMeta.artist || '') + ' ' + (curTrackMeta.title || '')).trim();
    const url = 'https://genius.com/search?q=' + encodeURIComponent(query || 'soundcloud');
    window.ipc.postMessage(JSON.stringify({ type: 'openExternal', url }));
  };

  qp('#scl-page-search').onsubmit = e => {
    e.preventDefault();
    const ma = qp('#scl-man-artist').value.trim();
    const mt = qp('#scl-man-title').value.trim();
    if (!ma && !mt) return;
    curTrackMeta = { title: mt || ma, artist: mt ? ma : '', art: curTrackMeta.art, artHd: curTrackMeta.artHd };
    showSearch = false;
    qp('#scl-card-vibe').classList.remove('search-mode');
    qp('#scl-page-search').classList.remove('on');
    updatePageHero();
    request({ artist: ma, title: mt || ma, dur: lastDur });
  };

  q('#scl-cfg-btn').onclick = () => {
    showCfg = !showCfg;
    q('#scl-cfg').classList.toggle('on', showCfg);
    if (showCfg) {
      q('#scl-cfg-msg').textContent = '';
      q('#scl-proxy-msg').textContent = '';
      window.ipc.postMessage(JSON.stringify({ type: 'getSettings' }));
    }
  };

  q('#scl-save').onclick = () => {
    const prov = q('#scl-prov').value;
    const tok = q('#scl-tok').value;
    const hq = !!q('#scl-hq').checked;
    const customProxy = q('#scl-proxy').value.trim();
    const proxyScope = q('#scl-proxy-scope').value;
    window.__scHqAudio = hq;
    q('#scl-tok').value = '';
    q('#scl-cfg-msg').textContent = 'Saved';
    window.ipc.postMessage(JSON.stringify({
      type: 'saveSettings',
      lyrics_provider: prov,
      yandex_music_token: tok,
      prefer_hq_audio: hq,
      clear_token: false,
      custom_proxy: customProxy,
      proxy_scope: proxyScope
    }));
    if (lastTrack) request(lastTrack);
  };

  q('#scl-proxy-detect').onclick = () => {
    q('#scl-proxy-msg').classList.remove('warn');
    q('#scl-proxy-msg').textContent = 'Scanning local proxy ports…';
    window.ipc.postMessage(JSON.stringify({ type: 'autoDetectProxy' }));
  };

  q('#scl-proxy-check').onclick = () => {
    q('#scl-proxy-msg').classList.remove('warn');
    q('#scl-proxy-msg').textContent = 'Checking active exit region…';
    window.ipc.postMessage(JSON.stringify({ type: 'checkRegion' }));
  };

  q('#scl-clear').onclick = () => {
    q('#scl-tok').value = '';
    q('#scl-cfg-msg').textContent = 'Token cleared';
    window.ipc.postMessage(JSON.stringify({
      type: 'saveSettings',
      lyrics_provider: q('#scl-prov').value,
      prefer_hq_audio: !!q('#scl-hq').checked,
      clear_token: true
    }));
    if (lastTrack) request(lastTrack);
  };

  window.addEventListener('aurawave-geoblock', e => {
    const d = (e && e.detail) || {};
    const track = d.title ? ((d.artist ? d.artist + ' — ' : '') + d.title) : 'Track geo-blocked';
    pushPopup({
      tag: 'DROP',
      title: 'Track unavailable in your region',
      sub: track + ' • Set Region Proxy to unlock all countries',
      icon: '!',
      actionLabel: 'Proxy',
      onAction: openRegionSettings,
      persistent: true
    });
  });

  addEventListener('keydown', e => {
    if (e.key === 'Escape' && pageOpen) {
      e.preventDefault();
      closePage();
      return;
    }
    if (pageOpen && (e.code === 'Space' || e.key === ' ') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const tgt = e.target;
      const tag = tgt && tgt.tagName ? tgt.tagName.toUpperCase() : '';
      if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT' && !(tgt && tgt.isContentEditable)) {
        e.preventDefault();
        doTogglePlay();
        return;
      }
    }
    if (e.altKey && e.code === 'KeyL') {
      e.preventDefault();
      if (pageOpen) closePage();
      else togglePanel();
    }
  }, true);

  const secs = t => {
    const p = (t || '').trim().split(':').map(Number);
    if (!p.length || p.some(isNaN)) return 0;
    return p.reduce((a, b) => a * 60 + b, 0);
  };

  function detectArtwork() {
    const img = document.querySelector('.playbackSoundBadge img');
    if (img && img.src) return img.src;
    const span = document.querySelector('.playbackSoundBadge .sc-artwork');
    if (span) {
      const bg = getComputedStyle(span).backgroundImage || span.style.backgroundImage || '';
      const m = bg.match(/url\(["']?(.*?)["']?\)/i);
      if (m && m[1]) return m[1];
    }
    if (navigator.mediaSession && navigator.mediaSession.metadata && navigator.mediaSession.metadata.artwork && navigator.mediaSession.metadata.artwork.length) {
      return navigator.mediaSession.metadata.artwork[0].src || '';
    }
    return '';
  }

  function getActiveAudioTime(refDur) {
    const checkEl = a => {
      if (!a || a.paused || !Number.isFinite(a.currentTime)) return null;
      if (!(a.currentTime > 0 || a.readyState >= 2)) return null;
      const finDur = (Number.isFinite(a.duration) && a.duration > 0) ? a.duration : 0;
      if (finDur > 0 && refDur > 0 && Math.abs(finDur - refDur) > 8.0) return null;
      return { t: a.currentTime, dur: finDur };
    };
    for (const a of trackedAudio) {
      const res = checkEl(a);
      if (res) return res;
    }
    const media = document.querySelectorAll('audio,video');
    for (let i = 0; i < media.length; i++) {
      const a = media[i];
      const res = checkEl(a);
      if (res) {
        registerAudio(a);
        return res;
      }
    }
    if (msState && playing) {
      const age = performance.now() - msState.ts;
      if (age >= 0 && age < 15000 && (refDur <= 0 || !msState.dur || Math.abs(msState.dur - refDur) < 8.0)) {
        return { t: msState.pos + (age / 1000) * (msState.rate || 1), dur: msState.dur || 0 };
      }
    }
    return null;
  }

  function attachTimeObserver(pe) {
    if (!pe || pe === observedTimeEl) return;
    if (timeObserver) timeObserver.disconnect();
    observedTimeEl = pe;
    timeObserver = new MutationObserver(() => {
      const txt = (pe.textContent || '').trim();
      if (txt && txt !== lastPosTxt) {
        lastPosTxt = txt;
        basePos = secs(txt);
        baseTs = performance.now();
      }
    });
    timeObserver.observe(pe, { characterData: true, childList: true, subtree: true });
  }

  function info() {
    const t = document.querySelector('.playbackSoundBadge__titleLink');
    const a = document.querySelector('.playbackSoundBadge__lightLink');
    let title = t ? (t.getAttribute('title') || t.textContent || '').trim() : '';
    let artist = a ? (a.textContent || '').trim() : '';

    if (!title && navigator.mediaSession && navigator.mediaSession.metadata) {
      title = (navigator.mediaSession.metadata.title || '').trim();
      if (!artist) artist = (navigator.mediaSession.metadata.artist || '').trim();
    }
    if (!title) return null;

    if (!artist && title.includes(' - ')) {
      const idx = title.indexOf(' - ');
      artist = title.slice(0, idx).trim();
      title = title.slice(idx + 3).trim();
    }

    const pe = document.querySelector('.playbackTimeline__timePassed span[aria-hidden="true"]') || document.querySelector('.playbackTimeline__timePassed');
    const de = document.querySelector('.playbackTimeline__duration span[aria-hidden="true"]') || document.querySelector('.playbackTimeline__duration');
    const pb = document.querySelector('.playControls__play') || document.querySelector('.playControl');
    const isPlaying = !!pb && (pb.classList.contains('playing') || /pause/i.test(pb.getAttribute('aria-label') || pb.getAttribute('title') || ''));
    attachTimeObserver(pe);

    const posTxt = pe ? (pe.textContent || '').trim() : '';
    const domPos = pe ? secs(posTxt) : 0;
    const domDur = de ? secs(de.textContent) : 0;
    const activeAudio = getActiveAudioTime(domDur);

    let pos = domPos;
    let dur = domDur;
    let hasExactAudio = false;
    if (activeAudio) {
      pos = activeAudio.t;
      if (activeAudio.dur > 0) dur = activeAudio.dur;
      hasExactAudio = true;
    } else if (domDur > 0) {
      const bar = document.querySelector('.playbackTimeline__progressBar');
      if (bar) {
        let frac = NaN;
        const wStr = bar.style && bar.style.width;
        if (wStr && wStr.endsWith('%')) frac = parseFloat(wStr) / 100;
        else if (bar.parentElement) {
          const pw = bar.parentElement.getBoundingClientRect().width;
          if (pw > 0) frac = bar.getBoundingClientRect().width / pw;
        }
        if (Number.isFinite(frac) && frac >= 0 && frac <= 1) {
          const barPos = frac * domDur;
          if (Math.abs(barPos - domPos) <= 1.2) pos = barPos;
        }
      }
    }

    return {
      title,
      artist,
      art: detectArtwork(),
      posTxt,
      pos,
      dur,
      playing: isPlaying,
      hasExactAudio
    };
  }

  function clean(s) {
    return (s || '').replace(/\s*[\(\[][^\)\]]*(official|lyrics?|audio|video|visuali[sz]er|hd|hq|remaster)[^\)\]]*[\)\]]/ig, '').trim();
  }

  function updatePageHero() {
    const title = curTrackMeta.title || 'Нет активного трека';
    const artist = curTrackMeta.artist || (curTrackMeta.title ? 'SoundCloud' : 'Запустите трек в SoundCloud');
    qp('#scl-page-track-title').textContent = title;
    qp('#scl-page-track-artist').textContent = artist;
    qp('#scl-isl-title').textContent = curTrackMeta.title || 'AuraWave';
    qp('#scl-card-sub').textContent = ((curTrackMeta.artist || 'SOUNDCLOUD') + (curTrackMeta.title ? ' · ' + curTrackMeta.title : '')).toUpperCase();

    const artUrl = curTrackMeta.artHd || upscaleArt(curTrackMeta.art) || curTrackMeta.art || '';
    const artEl = qp('#scl-page-art');
    const islArt = qp('#scl-isl-art');
    const bgEl = qp('#scl-page-bg');
    const fb = qp('#scl-art-fallback');

    if (artUrl) {
      artEl.onerror = () => {
        if (curTrackMeta.art && artEl.src !== curTrackMeta.art) {
          artEl.src = curTrackMeta.art;
          bgEl.style.backgroundImage = 'url("' + curTrackMeta.art + '")';
        }
      };
      if (artEl.src !== artUrl) artEl.src = artUrl;
      artEl.classList.add('on');
      if (islArt.src !== (curTrackMeta.art || artUrl)) islArt.src = curTrackMeta.art || artUrl;
      islArt.classList.add('on');
      bgEl.style.backgroundImage = 'url("' + artUrl + '")';
      if (fb) fb.style.display = 'none';
    } else {
      artEl.removeAttribute('src');
      artEl.classList.remove('on');
      islArt.removeAttribute('src');
      islArt.classList.remove('on');
      bgEl.style.backgroundImage = 'none';
      if (fb) fb.style.display = 'flex';
    }
    if (!qp('#scl-man-artist').value && curTrackMeta.artist) qp('#scl-man-artist').placeholder = curTrackMeta.artist;
    if (!qp('#scl-man-title').value && curTrackMeta.title) qp('#scl-man-title').placeholder = curTrackMeta.title;
  }

  function parseInlineTag(tag) {
    const m = tag.match(/^<(\d+):(\d+(?:[.:]\d+)?)>$/);
    if (!m) return null;
    const mins = Number(m[1]);
    let sStr = m[2];
    let sec = 0;
    if (sStr.includes(':')) {
      const sp = sStr.split(':');
      sec = Number(sp[0]) + Number(sp[1]) / Math.pow(10, sp[1].length);
    } else {
      sec = Number(sStr);
    }
    const total = mins * 60 + sec;
    return Number.isFinite(total) && total >= 0 ? total : null;
  }

  function cleanWordLen(w) {
    return w.replace(/[^\p{L}\p{N}]/gu, '').length;
  }

  function wordWeight(w) {
    const txt = String(w || '');
    const vowelGroups = (txt.match(/[aeiouyàáâäæãåèéêëìíîïòóôöœøùúûüýÿаеёиоуыэюя]+/gi) || []).length;
    const cjkSyllables = (txt.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) || []).length;
    const base = Math.max(1, vowelGroups + cjkSyllables);
    const punct = /[,;:.!?…]$/.test(txt) ? 0.25 : 0;
    return base + punct;
  }

  function distributeSegment(wordsSlice, segStart, segEnd) {
    const dur = Math.max(0.15, segEnd - segStart);
    let totalW = 0;
    const weights = wordsSlice.map(w => {
      const wt = wordWeight(w.text);
      totalW += wt;
      return wt;
    });
    let acc = segStart;
    for (let i = 0; i < wordsSlice.length; i++) {
      const wDur = dur * (weights[i] / totalW);
      wordsSlice[i].t = acc;
      wordsSlice[i].end = (i === wordsSlice.length - 1) ? (segStart + dur) : (acc + wDur);
      acc += wDur;
    }
  }

  function tokenizeLine(raw, lineStart, nextLineStart) {
    const text = String(raw || '');
    const tagRe = /(<\d+:\d+(?:[.:]\d+)?>)/g;
    const hasInlineTags = /<\d+:\d+(?:[.:]\d+)?>/.test(text);
    const parts = [];
    const words = [];

    if (hasInlineTags) {
      const chunks = text.split(tagRe);
      let curTagT = lineStart;
      let lastTagT = null;
      const groups = [];
      let curGroup = { start: lineStart, words: [] };

      for (const ch of chunks) {
        if (!ch) continue;
        const tagT = parseInlineTag(ch);
        if (tagT !== null) {
          if (curGroup.words.length) groups.push(curGroup);
          curTagT = tagT;
          lastTagT = tagT;
          curGroup = { start: curTagT, words: [] };
          continue;
        }
        for (const piece of ch.split(/(\s+)/)) {
          if (!piece) continue;
          if (/^\s+$/.test(piece)) {
            parts.push({ text: piece, isWs: true, wIdx: -1 });
          } else {
            const wObj = { text: piece, t: curTagT, end: curTagT + 0.5 };
            const wIdx = words.length;
            words.push(wObj);
            curGroup.words.push(wObj);
            parts.push({ text: piece, isWs: false, wIdx });
          }
        }
      }
      const trailingEndT = (!curGroup.words.length && lastTagT !== null && lastTagT > lineStart + 0.05) ? lastTagT : null;
      if (curGroup.words.length) groups.push(curGroup);

      const lineEnd = trailingEndT !== null
        ? trailingEndT
        : ((nextLineStart > lineStart + 0.05) ? nextLineStart : (curTagT + 3.0));
      for (let g = 0; g < groups.length; g++) {
        const gStart = groups[g].start;
        const gEnd = (g + 1 < groups.length) ? Math.max(gStart + 0.12, groups[g + 1].start) : Math.max(gStart + 0.15, lineEnd);
        distributeSegment(groups[g].words, gStart, gEnd);
      }
    } else {
      for (const piece of text.split(/(\s+)/)) {
        if (!piece) continue;
        if (/^\s+$/.test(piece)) {
          parts.push({ text: piece, isWs: true, wIdx: -1 });
        } else {
          const wObj = { text: piece, t: lineStart, end: lineStart + 0.5 };
          const wIdx = words.length;
          words.push(wObj);
          parts.push({ text: piece, isWs: false, wIdx });
        }
      }
      if (words.length) {
        const rawDur = (nextLineStart > lineStart + 0.05) ? (nextLineStart - lineStart) : 4.0;
        let charLen = 0;
        for (const w of words) charLen += cleanWordLen(w.text);
        const estVocal = charLen * 0.085 + words.length * 0.065;
        const singDur = Math.min(rawDur * 0.90, Math.max(0.45, Math.min(rawDur - 0.06, rawDur <= 5.0 ? Math.max(rawDur * 0.72, estVocal) : estVocal)));
        distributeSegment(words, lineStart, lineStart + singDur);
      }
    }

    if (!words.length) {
      const endT = (nextLineStart > lineStart + 0.05) ? nextLineStart : (lineStart + 2.0);
      words.push({ text: '♪', t: lineStart, end: endT });
      parts.length = 0;
      parts.push({ text: '♪', isWs: false, wIdx: 0 });
    }
    return { t: lineStart, s: text.replace(/<\d+:\d+(?:[.:]\d+)?>/g, '').trim(), parts, words, hasInlineTags };
  }

  function prepareLines(rawLines) {
    const src = Array.isArray(rawLines) ? rawLines : [];
    return src.map((l, i) => {
      const nextT = (i + 1 < src.length) ? src[i + 1].t : (l.t + 4.0);
      return tokenizeLine(l.s, l.t, nextT);
    });
  }

  function curPos() {
    let pos;
    const a = playing ? getActiveAudioTime(lastDur) : null;
    if (a) {
      pos = a.t;
    } else {
      pos = basePos + (playing ? (performance.now() - baseTs) / 1000 : 0);
    }
    if (playing && !justSeeked && pos < lastReportedPos && (lastReportedPos - pos) < 1.2) {
      pos = lastReportedPos;
    }
    if (justSeeked) justSeeked = false;
    lastReportedPos = pos;
    return pos;
  }

  function seekTo(targetSec) {
    const t = Math.max(0, targetSec || 0);
    basePos = t;
    baseTs = performance.now();
    lastReportedPos = t;
    justSeeked = true;
    if (lastDur > 0) {
      const wrap = document.querySelector('.playbackTimeline__progressWrapper') || document.querySelector('.playbackTimeline');
      if (wrap) {
        const rect = wrap.getBoundingClientRect();
        if (rect.width > 0) {
          const frac = Math.min(0.999, Math.max(0, t / lastDur));
          const cx = rect.left + rect.width * frac;
          const cy = rect.top + rect.height / 2;
          ['mousedown', 'mouseup', 'click'].forEach(ev => {
            wrap.dispatchEvent(new MouseEvent(ev, { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
          });
        }
      }
    }
    update(t + syncOffset, true);
  }

  function renderInto(b) {
    if (!b) return;
    if (state === 'loading') b.innerHTML = '<div class="scl-msg">Loading lyrics…</div>';
    else if (state === 'idle') b.innerHTML = '<div class="scl-msg">Play a track to see lyrics</div>';
    else if (lines.length) {
      b.innerHTML = '';
      lines.forEach(l => {
        const d = document.createElement('div');
        d.className = 'scl-l';
        const wEls = [];
        l.parts.forEach(p => {
          if (p.isWs) {
            d.appendChild(document.createTextNode(p.text));
          } else {
            const sp = document.createElement('span');
            sp.className = 'scl-w';
            sp.textContent = p.text;
            const wt = l.words[p.wIdx] ? l.words[p.wIdx].t : l.t;
            sp.onclick = e => { e.stopPropagation(); seekTo(wt); };
            wEls.push(sp);
            d.appendChild(sp);
          }
        });
        d._wEls = wEls;
        d.onclick = () => seekTo(l.t);
        b.appendChild(d);
      });
    } else if (plain.trim()) {
      b.innerHTML = '<div class="scl-plain"></div>';
      b.firstChild.textContent = plain;
    } else {
      b.innerHTML = '<div class="scl-msg">No lyrics found</div>';
    }
  }

  function renderAll() {
    cur = -1;
    curW = -1;
    [q('#scl-src'), qp('#scl-page-src')].forEach(el => {
      if (!el) return;
      el.textContent = source || '';
      el.classList.toggle('on', !!source);
    });
    if (open) renderInto(body());
    if (pageOpen) renderInto(pageBody());
  }

  window.__scLyrics = window.__scLyricsReply = function (json) {
    let r;
    try { r = (typeof json === 'string') ? JSON.parse(json) : json; } catch (e) { return; }
    if (!r || typeof r !== 'object') return;
    if (r.type === 'settings') {
      q('#scl-prov').value = r.lyrics_provider === 'yandex' ? 'yandex' : 'lrclib';
      q('#scl-tok-state').textContent = r.yandex_token_from_env ? 'set via env' : (r.has_yandex_token ? 'saved' : 'not set');
      if (typeof r.prefer_hq_audio === 'boolean') {
        q('#scl-hq').checked = r.prefer_hq_audio;
        window.__scHqAudio = r.prefer_hq_audio;
      }
      if (typeof r.custom_proxy === 'string') q('#scl-proxy').value = r.custom_proxy;
      if (typeof r.proxy_scope === 'string') q('#scl-proxy-scope').value = (r.proxy_scope === 'all' ? 'all' : 'soundcloud');
      return;
    }
    if (r.type === 'proxyDetect') {
      const msg = q('#scl-proxy-msg');
      if (r.found) {
        q('#scl-proxy').value = r.url || '';
        msg.classList.remove('warn');
        msg.textContent = 'Detected: ' + r.label + ' (' + r.url + ') — click Save & Refetch';
      } else {
        msg.classList.add('warn');
        msg.textContent = 'No local proxy detected (run WARP / v2rayN / Hiddify / Clash or paste URL)';
      }
      return;
    }
    if (r.type === 'regionStatus') {
      const msg = q('#scl-proxy-msg');
      if (r.ok) {
        msg.classList.toggle('warn', !r.unrestricted);
        msg.textContent = 'Exit region: ' + r.country + (r.unrestricted ? ' • All regions unlocked' : ' • Regional locks may apply');
      } else {
        msg.classList.add('warn');
        msg.textContent = 'Region check failed: ' + (r.error || 'network error');
      }
      return;
    }
    if (r.id !== reqId) return;
    lines = prepareLines(r.synced);
    hasWordSync = lines.some(l => !!l.hasInlineTags);
    plain = r.plain || '';
    source = r.source || '';
    uiLivePill = '';
    if (pageOpen) {
      const lpEl = qp('#scl-live-pill');
      if (lpEl) {
        const lp = playing ? (hasWordSync ? 'WORD SYNC' : 'LIVE') : 'PAUSED';
        uiLivePill = lp;
        lpEl.textContent = lp;
      }
    }
    state = 'done';
    renderAll();
    update(curPos() + syncOffset, true);
    ensureRaf();
    if (pageOpen && source) {
      const infoSub = lines.length
        ? (lines.length + ' synced lines • ' + (curTrackMeta.title || ''))
        : (plain.trim() ? ('Plain lyrics • ' + (curTrackMeta.title || '')) : (curTrackMeta.title || ''));
      pushPopup({ tag: 'VIBE', title: 'Lyrics via ' + source, sub: infoSub, icon: '✓' });
    }
  };

  function request(i) {
    lastTrack = i;
    reqId++;
    state = 'loading';
    lines = [];
    plain = '';
    source = '';
    renderAll();
    window.ipc.postMessage(JSON.stringify({
      type: 'lyrics',
      id: reqId,
      artist: clean(i.artist),
      title: clean(i.title),
      dur: i.dur || 0
    }));
  }

  function clearWordStates(el) {
    if (!el || !el._wEls) return;
    for (let i = 0; i < el._wEls.length; i++) el._wEls[i].className = 'scl-w';
  }

  function spawnSparkles(wEl) {
    if (!wEl) return;
    const xs = ['-7px', '7px'];
    const lefts = ['25%', '75%'];
    for (let s = 0; s < 2; s++) {
      const sp = document.createElement('span');
      sp.className = 'scl-sparkle';
      sp.textContent = '✦';
      sp.style.left = lefts[s];
      sp.style.setProperty('--sx', xs[s]);
      const rm = () => { if (sp.parentNode) sp.remove(); };
      sp.addEventListener('animationend', rm, { once: true });
      setTimeout(rm, 700);
      wEl.appendChild(sp);
    }
  }

  function syncContainer(b, idx, wIdx, lineChanged, force, prevIdx, isPage) {
    if (!b) return;
    const els = b.children;
    if (lineChanged || force) {
      if (force) {
        for (let i = 0; i < els.length; i++) clearWordStates(els[i]);
      } else if (prevIdx >= 0 && els[prevIdx] && els[prevIdx]._wEls) {
        const prevW = els[prevIdx]._wEls;
        for (let i = 0; i < prevW.length; i++) {
          if (prevW[i].className === 'scl-w now') prevW[i].className = 'scl-w done';
        }
      }
      for (let i = 0; i < els.length; i++) {
        let cls = 'scl-l';
        if (i < idx) cls += ' past';
        else if (i === idx) cls += ' cur';
        else if (isPage && i === idx + 1) cls += ' next';
        if (els[i].className !== cls) els[i].className = cls;
      }
      if (els[idx]) {
        const e = els[idx];
        b.scrollTo({ top: e.offsetTop - b.clientHeight / 2 + e.clientHeight / 2, behavior: 'smooth' });
      }
    }
    if (idx >= 0 && els[idx] && els[idx]._wEls) {
      const wEls = els[idx]._wEls;
      for (let i = 0; i < wEls.length; i++) {
        const nextCls = 'scl-w' + (i < wIdx ? ' done' : i === wIdx ? ' now' : '');
        if (wEls[i].className !== nextCls) {
          wEls[i].className = nextCls;
          if (i !== wIdx) wEls[i].style.removeProperty('--wp');
          if (isPage && i === wIdx && (cleanWordLen(wEls[i].textContent) >= 4 || wIdx === 0)) {
            spawnSparkles(wEls[i]);
          }
        }
      }
    }
  }

  function updateWordProgress(idx, wIdx, posNow) {
    if (idx < 0 || !lines[idx] || !lines[idx].words || wIdx < 0 || wIdx >= lines[idx].words.length) return;
    const w = lines[idx].words[wIdx];
    const span = Math.max(0.06, (w.end || (w.t + 0.35)) - w.t);
    const pct = Math.min(100, Math.max(0, ((posNow - w.t) / span) * 100)).toFixed(1) + '%';
    const apply = container => {
      if (!container) return;
      const lEl = container.children[idx];
      if (lEl && lEl._wEls && lEl._wEls[wIdx]) {
        lEl._wEls[wIdx].style.setProperty('--wp', pct);
      }
    };
    if (open) apply(body());
    if (pageOpen) apply(pageBody());
  }

  function findActiveIndices(p) {
    let idx = -1;
    for (let j = 0; j < lines.length; j++) {
      if (lines[j].t <= p + 0.02) idx = j;
      else break;
    }
    let wIdx = -1;
    if (idx >= 0 && lines[idx].words && lines[idx].words.length) {
      const ws = lines[idx].words;
      for (let k = 0; k < ws.length; k++) {
        if (ws[k].t <= p + 0.01) wIdx = k;
        else break;
      }
      if (wIdx >= 0 && p > ws[ws.length - 1].end) wIdx = ws.length;
    }
    return { idx, wIdx };
  }

  function applyVibeMode(modeIdx) {
    const card = qp('#scl-card-vibe');
    if (!card) return;
    vibeMode = Math.abs(modeIdx) % 3;
    card.classList.remove('vibe-mode-stripe', 'vibe-mode-ring', 'vibe-mode-focus', 'flip');
    card.classList.add(vibeMode === 0 ? 'vibe-mode-stripe' : vibeMode === 1 ? 'vibe-mode-ring' : 'vibe-mode-focus');
    const tagEl = qp('#scl-vibe-tag');
    const badgeEl = qp('#scl-vibe-badge');
    if (tagEl) tagEl.textContent = vibeMode === 0 ? 'Live Hook' : vibeMode === 1 ? 'Synced Vibe' : 'Mood Focus';
    if (badgeEl) badgeEl.textContent = vibeMode === 0 ? '⚡' : '✦';
    void card.offsetWidth;
    card.classList.add('flip');
  }

  function updateVibeCard(idx, p, lineChanged) {
    if (!pageOpen) return;
    const total = lines.length;
    const cntStr = total ? (Math.max(0, idx + 1) + ' / ' + total) : '0 / 0';
    if (cntStr !== uiVibeCount) {
      uiVibeCount = cntStr;
      qp('#scl-vibe-count').textContent = cntStr;
    }
    let pct = 0;
    if (lastDur > 0) pct = Math.min(100, Math.max(0, Math.round((p / lastDur) * 100)));
    else if (total > 0 && idx >= 0) pct = Math.min(100, Math.round(((idx + 1) / total) * 100));
    if (pct !== uiRingPct) {
      uiRingPct = pct;
      const offset = 138.23 * (1 - pct / 100);
      const fg = qp('#scl-ring-fg');
      if (fg) fg.style.strokeDashoffset = offset.toFixed(2);
      qp('#scl-ring-pct').textContent = pct + '%';
    }

    if (idx >= 0 && !showSearch) {
      const sec = Math.floor(idx / 4);
      if (sec !== lastVibeSection) {
        lastVibeSection = sec;
        applyVibeMode(sec);
        pulseIsland();
      }
    }

    if (lastDur > 20) {
      if (!milestone50 && pct >= 50 && pct < 85) {
        milestone50 = true;
        pushPopup({ tag: 'DROP', title: '50% Played', sub: curTrackMeta.title || 'Halfway through track', icon: '50%', duration: 2600 });
      }
      if (!milestone85 && pct >= 85) {
        milestone85 = true;
        pushPopup({ tag: 'NEXT', title: '85% Played', sub: 'Up next soon • ' + (curTrackMeta.title || ''), icon: '85%', duration: 2600 });
      }
    }

    if (lineChanged || !total) {
      if (idx >= 0 && lines[idx]) {
        qp('#scl-vibe-line').textContent = lines[idx].s || '♪';
        const nxt = lines[idx + 1] ? lines[idx + 1].s : '';
        qp('#scl-vibe-next').textContent = nxt || 'End of track';
      } else if (plain.trim()) {
        qp('#scl-vibe-line').textContent = curTrackMeta.title || 'Plain Lyrics';
        qp('#scl-vibe-next').textContent = source || 'Lyrics loaded';
      } else {
        qp('#scl-vibe-line').textContent = curTrackMeta.title || 'Play a track';
        qp('#scl-vibe-next').textContent = state === 'loading' ? 'Fetching synced lyrics…' : 'Kinetic karaoke ready';
      }
    }
  }

  function update(p, force) {
    const posNow = p;
    const rawPos = Math.max(0, curPos());
    if (pageOpen) {
      const tc = fmtTimecode(rawPos);
      if (tc !== uiTimecode) {
        uiTimecode = tc;
        qp('#scl-timecode').textContent = tc;
      }
      const tCur = fmtTime(rawPos);
      if (tCur !== uiTimeCur) {
        uiTimeCur = tCur;
        qp('#scl-time-cur').textContent = tCur;
      }
      const rem = Math.max(0, (lastDur || 0) - rawPos);
      const tRem = '-' + fmtTime(rem);
      if (tRem !== uiTimeRem) {
        uiTimeRem = tRem;
        qp('#scl-time-rem').textContent = tRem;
      }
      const wStr = (lastDur > 0 ? Math.min(100, Math.max(0, (rawPos / lastDur) * 100)) : 0).toFixed(2) + '%';
      if (wStr !== uiProgW) {
        uiProgW = wStr;
        const fill = qp('#scl-prog-fill');
        if (fill) fill.style.width = wStr;
      }
    }
    if (!lines.length) {
      updateVibeCard(-1, rawPos, !!force);
      return;
    }
    const { idx, wIdx } = findActiveIndices(posNow);
    const lineChanged = idx !== cur;
    const wordChanged = wIdx !== curW;
    if (!lineChanged && !wordChanged && !force) {
      updateWordProgress(idx, wIdx, posNow);
      if (pageOpen) updateVibeCard(idx, rawPos, false);
      return;
    }
    const prevIdx = cur;
    cur = idx;
    curW = wIdx;
    if (open) syncContainer(body(), idx, wIdx, lineChanged, force, prevIdx, false);
    if (pageOpen) {
      syncContainer(pageBody(), idx, wIdx, lineChanged, force, prevIdx, true);
      updateVibeCard(idx, rawPos, lineChanged || !!force);
      if (lineChanged && idx > 0 && idx % 4 === 0 && idx !== lastPopLineIdx && lines[idx] && lines[idx].s) {
        const nowMs = performance.now();
        if (nowMs - lastPopAt >= 6500) {
          lastPopLineIdx = idx;
          lastPopAt = nowMs;
          const nextHook = lines[idx + 1] && lines[idx + 1].s ? lines[idx + 1].s : (curTrackMeta.title || 'SoundCloud');
          pushPopup({ tag: 'LYRIC', title: lines[idx].s, sub: nextHook, art: curTrackMeta.artHd || curTrackMeta.art, icon: '✦', duration: 3600 });
        }
      }
    }
    updateWordProgress(idx, wIdx, posNow);
  }

  setInterval(() => {
    if (pageOpen) {
      const d = new Date();
      const hh = d.getHours(), mm = d.getMinutes();
      const clockStr = (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
      if (clockStr !== uiClock) {
        uiClock = clockStr;
        qp('#scl-clock').textContent = clockStr;
      }
    }
    const i = info();
    if (!i) return;
    lastDur = i.dur || 0;
    const k = i.artist + '|' + i.title;
    if (k !== key) {
      key = k;
      lastPosTxt = i.posTxt;
      basePos = i.pos;
      baseTs = performance.now();
      lastReportedPos = 0;
      justSeeked = false;
      lastPopLineIdx = -1;
      lastVibeSection = -1;
      milestone50 = false;
      milestone85 = false;
      curTrackMeta = { title: i.title, artist: i.artist, art: i.art, artHd: upscaleArt(i.art) };
      q('#scl-title').textContent = i.artist ? (i.artist + ' — ' + i.title) : i.title;
      qp('#scl-man-artist').value = '';
      qp('#scl-man-title').value = '';
      updatePageHero();
      if (pageOpen) {
        pushPopup({
          tag: 'NOW',
          title: i.title,
          sub: i.artist || 'SoundCloud',
          art: curTrackMeta.artHd || curTrackMeta.art,
          icon: '♫'
        });
      }
      request(i);
    } else if (i.art && i.art !== curTrackMeta.art) {
      curTrackMeta.art = i.art;
      curTrackMeta.artHd = upscaleArt(i.art);
      if (pageOpen) updatePageHero();
    }

    const est = curPos();
    const posTicked = i.posTxt !== lastPosTxt;
    lastPosTxt = i.posTxt;
    const threshold = i.hasExactAudio ? 0.08 : (posTicked ? 0.75 : 1.35);

    if (i.playing !== playing) {
      basePos = (i.hasExactAudio || posTicked || Math.abs(est - i.pos) > threshold) ? i.pos : est;
      baseTs = performance.now();
      playing = i.playing;
      if (pageOpen && lastPopPlaying !== null && lastPopPlaying !== playing) {
        pushPopup({ tag: 'NOW', title: playing ? 'Playing' : 'Paused', sub: curTrackMeta.title || 'SoundCloud', icon: playing ? '▶' : '⏸', duration: 2200 });
      }
      lastPopPlaying = playing;
      if (playing) ensureRaf();
    } else if (i.playing) {
      if (i.hasExactAudio || Math.abs(est - i.pos) > threshold) {
        basePos = i.pos;
        baseTs = performance.now();
      }
    } else if (i.hasExactAudio || posTicked || Math.abs(est - i.pos) > threshold) {
      basePos = i.pos;
      baseTs = performance.now();
    }

    if ((open || pageOpen) && !playing) {
      update(curPos() + syncOffset, false);
    }

    if (pageOpen) {
      if (playing !== uiPlaying) {
        uiPlaying = playing;
        page.classList.toggle('playing', !!playing);
        qp('#scl-page-play').innerHTML = playing ? pauseSvg : playSvg;
      }
      const islB = playing ? 'LIVE' : 'ON';
      if (islB !== uiIslBadge) {
        uiIslBadge = islB;
        qp('#scl-isl-badge').textContent = islB;
      }
      const lp = playing ? (hasWordSync ? 'WORD SYNC' : 'LIVE') : 'PAUSED';
      if (lp !== uiLivePill) {
        uiLivePill = lp;
        qp('#scl-live-pill').textContent = lp;
      }
    }
  }, 180);

  function rafLoop() {
    rafId = 0;
    if ((open || pageOpen) && playing) {
      update(curPos() + syncOffset, false);
      rafId = requestAnimationFrame(rafLoop);
    }
  }

  function ensureRaf() {
    if (!rafId && (open || pageOpen) && playing) {
      rafId = requestAnimationFrame(rafLoop);
    }
  }
})();
