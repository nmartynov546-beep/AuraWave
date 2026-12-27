(function () {
  if (window.top !== window || window.__auraWaveBridgeInit) return;
  window.__auraWaveBridgeInit = true;

  window.__awUserPaused = false;
  window.__awLastUserPlayIntentTs = 0;
  window.__awInternalPauseUntil = 0;

  function isNativeScPlaying() {
    const pb = document.querySelector('.playControls__play, .playControl');
    return !!pb && (pb.classList.contains('playing') || /pause|пауз|приостанов/i.test(pb.getAttribute('aria-label') || pb.getAttribute('title') || ''));
  }

  function isAnyPlaybackActive() {
    const es = window.__scEngineState;
    if (es && es.active) {
      const au = document.getElementById('aw-engine-audio');
      return !!(au && !au.paused && !au.ended) || !!es.playing;
    }
    if (isNativeScPlaying()) return true;
    const medias = document.querySelectorAll('audio,video');
    for (let i = 0; i < medias.length; i++) {
      if (medias[i] && !medias[i].paused && !medias[i].ended) return true;
    }
    return false;
  }

  function markUserPlayIntent() {
    window.__awUserPaused = false;
    window.__awLastUserPlayIntentTs = Date.now();
  }

  function markUserPaused() {
    window.__awUserPaused = true;
    try {
      if (navigator.mediaSession) navigator.mediaSession.playbackState = 'paused';
    } catch (_e) {}
  }

  function markInternalPause(ms) {
    window.__awInternalPauseUntil = Math.max(window.__awInternalPauseUntil || 0, Date.now() + (ms || 500));
  }

  // Guard navigator.mediaSession so OS/SMTC/external media events (e.g. YouTube in Chrome)
  // never toggle an already-paused track into playing or resume a user-paused track in background.
  (function installMediaSessionGuard() {
    try {
      const ms = navigator.mediaSession;
      if (!ms || typeof ms.setActionHandler !== 'function' || ms.__awGuardInstalled) return;
      ms.__awGuardInstalled = true;
      const origSetHandler = ms.setActionHandler.bind(ms);
      ms.setActionHandler = function (action, handler) {
        if (typeof handler !== 'function') {
          return origSetHandler(action, handler);
        }
        if (action === 'pause' || action === 'stop') {
          return origSetHandler(action, function () {
            if (!isAnyPlaybackActive()) {
              try { ms.playbackState = 'paused'; } catch (_e) {}
              return;
            }
            markUserPaused();
            return handler.apply(this, arguments);
          });
        }
        if (action === 'play') {
          return origSetHandler(action, function () {
            const recentIntent = (Date.now() - (window.__awLastUserPlayIntentTs || 0)) < 2000;
            if (window.__awUserPaused && !document.hasFocus() && !recentIntent) {
              try { ms.playbackState = 'paused'; } catch (_e) {}
              return;
            }
            markUserPlayIntent();
            return handler.apply(this, arguments);
          });
        }
        return origSetHandler(action, handler);
      };
    } catch (_e) {}
  })();

  // Track explicit user pause/play gestures in SoundCloud & AuraWave UI
  document.addEventListener('click', e => {
    if (!e || !e.isTrusted) return;
    const tgt = e.target;
    if (!tgt || !tgt.closest) return;
    const pauseOrToggle = tgt.closest('.playControls__play, .playControl, .sc-button-pause, .playButton.sc-button-pause, #aw-orb-play, #scl-page-play, #scl-island');
    if (pauseOrToggle) {
      const isPauseBtn = pauseOrToggle.classList.contains('playing')
        || pauseOrToggle.classList.contains('sc-button-pause')
        || /pause|пауз|приостанов/i.test(pauseOrToggle.getAttribute('aria-label') || pauseOrToggle.getAttribute('title') || '')
        || ((pauseOrToggle.id === 'aw-orb-play' || pauseOrToggle.id === 'scl-page-play' || pauseOrToggle.id === 'scl-island') && isAnyPlaybackActive());
      if (isPauseBtn) markUserPaused();
      else markUserPlayIntent();
      return;
    }
    if (tgt.closest('.playButton, .sc-button-play, .skipControl__next, .skipControl__previous, .queueItemView__playButton, .aw-unlock-btn, #aw-wave-next')) {
      markUserPlayIntent();
      markInternalPause(600);
    }
  }, true);

  window.addEventListener('keydown', e => {
    if (!e || !e.isTrusted || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Space' || e.key === ' ' || e.code === 'KeyK') {
      const tgt = e.target;
      const tag = tgt && tgt.tagName ? tgt.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (tgt && tgt.isContentEditable)) return;
      if (isAnyPlaybackActive()) markUserPaused();
      else markUserPlayIntent();
    }
  }, true);

  // Catch mid-track pauses initiated by OS SMTC directly on <audio> without JS action handlers
  document.addEventListener('pause', e => {
    const el = e && e.target;
    if (!(el instanceof HTMLMediaElement)) return;
    const now = Date.now();
    if (now < (window.__awInternalPauseUntil || 0)) return;
    if ((now - (window.__awLastUserPlayIntentTs || 0)) < 800) return;
    if (!el.ended && el.currentTime > 0 && Number.isFinite(el.duration) && el.duration > 2 && el.currentTime < el.duration - 1.5) {
      markUserPaused();
    }
  }, true);

  const STYLE_ID = 'aurawave-mini-style';
  function ensureMiniStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = `
      html.sc-desktop-mini body {
        overflow: hidden !important;
        background: var(--sc-bg, #0E0E14) !important;
      }
      html.sc-desktop-mini .header,
      html.sc-desktop-mini #content,
      html.sc-desktop-mini .announcements,
      html.sc-desktop-mini #scl-panel,
      html.sc-desktop-mini #scl-page,
      html.sc-desktop-mini #aw-wave-modal {
        visibility: hidden !important;
        pointer-events: none !important;
      }
      html.sc-desktop-mini .playControls {
        position: fixed !important;
        top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important;
        height: 100vh !important; width: 100vw !important;
        z-index: 999999 !important;
        background: var(--sc-toolbar, #13131C) !important;
        border-top: none !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        padding: 0 12px !important;
        box-sizing: border-box !important;
      }
      html.sc-desktop-mini .playControls__inner {
        width: 100% !important;
        max-width: 100% !important;
      }

      /* Smart Shuffle Badge & Engine Controls */
      #aw-smart-badge {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 26px;
        padding: 0 10px;
        margin: 0 6px;
        border-radius: 5px;
        border: 1px solid rgba(255,255,255,.08);
        background: rgba(255,255,255,.05);
        color: var(--sc-muted, #a0a0a0);
        font: 600 10.5px/1 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
        cursor: pointer;
        white-space: nowrap;
        transition: background-color .12s ease, border-color .12s ease, color .12s ease;
        flex-shrink: 0;
        align-self: center;
        position: relative;
        z-index: 30;
      }
      #aw-smart-badge:hover {
        color: var(--sc-text, #f3f3f3);
        border-color: rgba(255,255,255,.14);
        background: rgba(255,255,255,.08);
      }
      #aw-smart-badge:active {
        background: rgba(255,255,255,.03);
      }
      #aw-smart-badge.on {
        color: var(--sc-accent-text, #fff);
        background: var(--sc-accent, #a855f7);
        border-color: var(--sc-accent, #a855f7);
      }
      #aw-smart-badge .aw-dot {
        width: 5px; height: 5px; border-radius: 50%;
        background: currentColor; opacity: .85;
      }

      /* Geo-Block Unlocker Button */
      .aw-unlock-wrap, .aw-unlock-wrap * {
        pointer-events: auto !important;
      }
      .aw-unlock-wrap {
        position: relative;
      }
      .aw-unlock-btn {
        position: relative !important;
        z-index: 99 !important;
        pointer-events: auto !important;
        display: inline-flex !important;
        align-items: center;
        gap: 7px;
        margin-top: 8px;
        padding: 7px 14px;
        border-radius: 5px;
        border: 1px solid transparent;
        background: var(--sc-accent, #a855f7);
        color: #fff !important;
        font: 600 11.5px/1.2 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
        cursor: pointer !important;
        box-shadow: 0 4px 14px rgba(0,0,0,.35);
        transition: filter .12s ease, background-color .12s ease;
      }
      .aw-unlock-btn:hover {
        filter: brightness(1.06);
      }
      .aw-unlock-btn.loading {
        opacity: .82;
        cursor: wait !important;
      }
      .aw-unlock-overlay {
        position: absolute !important;
        left: 10px;
        bottom: 10px;
        z-index: 99 !important;
        margin-top: 0;
      }
      #aw-page-unlock-fab {
        position: fixed;
        right: 20px;
        bottom: 66px;
        z-index: 2147483640;
        display: none;
        align-items: center;
        gap: 8px;
        padding: 8px 14px;
        border-radius: 5px;
        border: 1px solid transparent;
        background: var(--sc-accent, #a855f7);
        color: #fff;
        font: 600 12px/1 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
        cursor: pointer;
        box-shadow: 0 8px 24px rgba(0,0,0,.45);
      }
      #aw-page-unlock-fab.on { display: inline-flex; }

      /* Моя волна Modal */
      #aw-wave-modal {
        position: fixed;
        inset: 0;
        z-index: 2147483646;
        display: none;
        align-items: center;
        justify-content: center;
        background: rgba(0, 0, 0, .55);
        backdrop-filter: blur(6px);
        -webkit-backdrop-filter: blur(6px);
        font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
        color: var(--sc-text, #f3f3f3);
      }
      #aw-wave-modal, #aw-wave-modal * { box-sizing: border-box; }
      #aw-wave-modal.on { display: flex; }
      #aw-wave-card {
        position: relative;
        width: min(820px, calc(100vw - 32px));
        max-height: calc(100vh - 36px);
        overflow-y: auto;
        border-radius: 8px;
        padding: 20px 22px;
        background: #2c2c2c;
        border: 1px solid rgba(255,255,255,.08);
        box-shadow: 0 8px 32px rgba(0,0,0,.45);
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .aw-w-top {
        display: flex; align-items: center; justify-content: space-between; gap: 12px;
      }
      .aw-w-brand {
        display: flex; align-items: center; gap: 10px;
        font-size: 16px; font-weight: 600; letter-spacing: 0;
      }
      .aw-w-pill {
        font-size: 10px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase;
        padding: 3px 8px; border-radius: 5px;
        background: rgba(var(--sc-accent-rgb, 168,85,247), .16);
        color: var(--sc-accent, #a855f7);
        border: 1px solid rgba(var(--sc-accent-rgb, 168,85,247), .32);
      }
      .aw-w-close {
        width: 30px; height: 30px; border-radius: 5px;
        border: 1px solid transparent;
        background: rgba(255,255,255,.05); color: var(--sc-text, #f3f3f3);
        font-size: 15px; cursor: pointer;
        display: inline-flex; align-items: center; justify-content: center;
      }
      .aw-w-close:hover { background: rgba(255,255,255,.08); }
      .aw-w-close:active { background: rgba(255,255,255,.03); }
      .aw-w-hero {
        display: grid; grid-template-columns: 204px minmax(0, 1fr); gap: 20px; align-items: center;
        padding: 14px 16px;
        border-radius: 6px;
        background: rgba(255,255,255,.04);
        border: 1px solid rgba(255,255,255,.06);
      }
      .aw-orb-wrap {
        position: relative; width: 204px; height: 204px;
        border-radius: 50%;
        background: rgba(255,255,255,.03);
        border: 1px solid rgba(255,255,255,.06);
        display: flex; align-items: center; justify-content: center;
      }
      #aw-wave-orb { width: 204px; height: 204px; display: block; cursor: pointer; }
      #aw-orb-play {
        position: absolute;
        width: 54px; height: 54px; border-radius: 50%;
        border: 1px solid rgba(255,255,255,.16);
        background: rgba(32,32,32,.88);
        color: #f3f3f3; font-size: 19px; font-weight: 600; line-height: 1;
        cursor: pointer;
        display: flex; align-items: center; justify-content: center;
        box-shadow: 0 4px 16px rgba(0,0,0,.4);
        transition: background-color .12s ease, border-color .12s ease;
      }
      #aw-orb-play.paused { padding-left: 3px; }
      #aw-orb-play:hover { background: var(--sc-accent, #a855f7); border-color: var(--sc-accent, #a855f7); color: var(--sc-accent-text, #fff); }
      .aw-w-info { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
      .aw-w-now-row { display: flex; align-items: center; gap: 12px; min-width: 0; }
      #aw-wave-art {
        width: 56px; height: 56px; border-radius: 6px; object-fit: cover;
        background: rgba(255,255,255,.06); flex-shrink: 0;
        border: 1px solid rgba(255,255,255,.08);
      }
      #aw-wave-art:not([src]), #aw-wave-art[src=""] { display: none; }
      .aw-w-titles { flex: 1; min-width: 0; }
      #aw-wave-title {
        font-size: 16px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      #aw-wave-artist {
        font-size: 13px; font-weight: 400; color: var(--sc-muted, #a0a0a0); margin-top: 2px;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      #aw-wave-status {
        font-size: 11.5px; color: var(--sc-accent, #a855f7); font-weight: 500;
      }
      .aw-w-prog {
        height: 5px; border-radius: 3px; background: rgba(255,255,255,.10);
        overflow: hidden; cursor: pointer;
      }
      #aw-wave-prog-fill {
        width: 0%; height: 100%; border-radius: 3px;
        background: var(--sc-accent, #a855f7);
        transition: width .12s linear;
      }
      .aw-w-times {
        display: flex; justify-content: space-between; font-size: 11px; color: var(--sc-muted, #a0a0a0);
        font-variant-numeric: tabular-nums;
      }
      .aw-w-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .aw-w-btn {
        height: 32px; padding: 0 12px; border-radius: 5px;
        border: 1px solid rgba(255,255,255,.08);
        background: rgba(255,255,255,.05); color: var(--sc-text, #f3f3f3);
        font: 500 12px/1 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
        cursor: pointer; display: inline-flex; align-items: center; gap: 6px;
        transition: background-color .12s ease, border-color .12s ease;
      }
      .aw-w-btn:hover { background: rgba(255,255,255,.08); border-color: rgba(255,255,255,.12); }
      .aw-w-btn:active { background: rgba(255,255,255,.03); }
      .aw-w-btn.pri { background: var(--sc-accent, #a855f7); border-color: var(--sc-accent, #a855f7); color: var(--sc-accent-text, #fff); }
      .aw-w-btn.liked { color: #f43f5e; border-color: rgba(244,63,94,.42); background: rgba(244,63,94,.12); }
      .aw-w-filters {
        display: flex; flex-direction: column; gap: 10px;
        padding: 12px 14px;
        border-radius: 6px;
        background: rgba(255,255,255,.04);
        border: 1px solid rgba(255,255,255,.06);
      }
      .aw-w-frow {
        display: grid;
        grid-template-columns: 96px minmax(0, 1fr);
        align-items: center;
        gap: 8px 12px;
      }
      .aw-w-chips { display: flex; flex-wrap: wrap; gap: 6px; }
      .aw-w-flbl {
        font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em;
        color: var(--sc-muted, #a0a0a0);
      }
      .aw-w-chip {
        height: 26px; padding: 0 10px; border-radius: 5px;
        border: 1px solid rgba(255,255,255,.08);
        background: rgba(255,255,255,.05); color: var(--sc-text, #f3f3f3);
        font: 500 11.5px/1 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
        cursor: pointer; transition: background-color .12s ease, border-color .12s ease;
      }
      .aw-w-chip:hover { background: rgba(255,255,255,.08); border-color: rgba(255,255,255,.14); }
      .aw-w-chip:active { background: rgba(255,255,255,.03); }
      .aw-w-chip.on {
        background: var(--sc-accent, #a855f7);
        border-color: var(--sc-accent, #a855f7);
        color: var(--sc-accent-text, #fff);
      }
      @media (max-width: 680px) {
        .aw-w-hero { grid-template-columns: 1fr; justify-items: center; }
        .aw-w-info { width: 100%; }
        .aw-w-frow { grid-template-columns: 1fr; gap: 6px; }
      }
    `;
    (document.head || document.documentElement).appendChild(st);
  }

  function parseClockEl(el) {
    if (!el) return { sec: 0, neg: false };
    let raw = el.textContent || '';
    if (el.querySelector && el.querySelector('.sc-visuallyhidden')) {
      const clone = el.cloneNode(true);
      clone.querySelectorAll('.sc-visuallyhidden').forEach(n => n.remove());
      raw = clone.textContent || '';
    }
    raw = raw.trim();
    const m = raw.match(/([-\u2212]?)(\d+(?::\d{2}){1,2})/);
    if (!m) return { sec: 0, neg: false };
    const parts = m[2].split(':').map(Number);
    if (parts.some(isNaN)) return { sec: 0, neg: false };
    return { sec: parts.reduce((a, b) => a * 60 + b, 0), neg: !!m[1] };
  }

  function queryClockEl(baseSel) {
    return document.querySelector(baseSel + ' span[aria-hidden]')
      || document.querySelector(baseSel + ' span:not(.sc-visuallyhidden)')
      || document.querySelector(baseSel);
  }

  function getTrackState() {
    const es = window.__scEngineState;
    if (es && es.active) {
      const au = document.getElementById('aw-engine-audio');
      const positionSec = (au && Number.isFinite(au.currentTime) && au.currentTime >= 0)
        ? au.currentTime
        : Math.max(0, Number(es.pos) || 0);
      const durationSec = (au && Number.isFinite(au.duration) && au.duration > 1)
        ? au.duration
        : Math.max(0, Number(es.dur) || 0);
      return {
        type: 'playerState',
        playing: !!es.playing,
        title: es.title || '',
        artist: es.artist || '',
        artworkUrl: es.art || '',
        trackUrl: es.trackUrl || location.href,
        pageUrl: location.href,
        positionSec,
        durationSec
      };
    }
    const t = document.querySelector('.playbackSoundBadge__titleLink');
    const a = document.querySelector('.playbackSoundBadge__lightLink');
    let title = t ? (t.getAttribute('title') || t.textContent || '').trim() : '';
    let artist = a ? (a.textContent || '').trim() : '';
    let artworkUrl = '';
    const artEl = document.querySelector('.playbackSoundBadge__avatar span[style*="background-image"]');
    if (artEl) {
      const m = (artEl.style.backgroundImage || '').match(/url\(["']?([^"')]+)["']?\)/i);
      if (m && m[1]) artworkUrl = m[1].replace('-t50x50.', '-t500x500.').replace('-large.', '-t500x500.');
    }
    if (!title && navigator.mediaSession && navigator.mediaSession.metadata) {
      title = (navigator.mediaSession.metadata.title || '').trim();
      if (!artist) artist = (navigator.mediaSession.metadata.artist || '').trim();
    }
    if (!artworkUrl && navigator.mediaSession && navigator.mediaSession.metadata && Array.isArray(navigator.mediaSession.metadata.artwork) && navigator.mediaSession.metadata.artwork.length) {
      artworkUrl = navigator.mediaSession.metadata.artwork[navigator.mediaSession.metadata.artwork.length - 1].src || '';
    }
    const href = t && t.getAttribute('href') ? t.getAttribute('href') : '';
    let trackUrl = '';
    if (href) {
      try { trackUrl = new URL(href, location.origin).href; } catch (_e) { trackUrl = ''; }
    }
    const pb = document.querySelector('.playControls__play') || document.querySelector('.playControl');
    const playing = !!pb && (pb.classList.contains('playing') || /pause|пауз/i.test(pb.getAttribute('aria-label') || pb.getAttribute('title') || ''));
    let positionSec = NaN;
    let durationSec = NaN;
    const tl = document.querySelector('.playbackTimeline__progressWrapper[aria-valuenow]');
    if (tl) {
      const av = parseFloat(tl.getAttribute('aria-valuenow'));
      const am = parseFloat(tl.getAttribute('aria-valuemax'));
      if (Number.isFinite(av) && av >= 0) positionSec = av;
      if (Number.isFinite(am) && am > 1) durationSec = am;
    }
    if (!Number.isFinite(positionSec)) {
      const posParsed = parseClockEl(queryClockEl('.playbackTimeline__timePassed'));
      if (posParsed.sec > 0 || !Number.isFinite(positionSec)) positionSec = posParsed.sec;
    }
    if (!Number.isFinite(durationSec)) {
      const durParsed = parseClockEl(queryClockEl('.playbackTimeline__duration'));
      if (durParsed.sec > 0) {
        durationSec = durParsed.neg ? (positionSec + durParsed.sec) : durParsed.sec;
      }
    }
    if (!(positionSec > 0) || !(durationSec > 1)) {
      const audios = document.querySelectorAll('audio');
      for (let i = 0; i < audios.length; i++) {
        const au = audios[i];
        if (!au.paused && !au.ended) {
          if (!(positionSec > 0) && Number.isFinite(au.currentTime) && au.currentTime >= 0) positionSec = au.currentTime;
          if (!(durationSec > 1) && Number.isFinite(au.duration) && au.duration > 1) durationSec = au.duration;
          break;
        }
      }
    }
    positionSec = Number.isFinite(positionSec) && positionSec >= 0 ? positionSec : 0;
    durationSec = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
    return {
      type: 'playerState',
      playing,
      title,
      artist,
      artworkUrl,
      trackUrl: trackUrl || location.href,
      pageUrl: location.href,
      positionSec,
      durationSec
    };
  }

  let lastSig = '';
  let lastPushPos = 0;
  let lastPushAt = 0;
  let lastPushDurValid = false;
  function pushState(force) {
    if (!(window.__scEngineState && window.__scEngineState.active)) {
      const oldOv = document.getElementById('aw-native-art-ov');
      if (oldOv) oldOv.remove();
    }
    const st = getTrackState();
    const sig = [st.playing, st.title, st.artist, st.artworkUrl, st.trackUrl, st.pageUrl].join('|');
    const now = Date.now();
    const durValid = st.durationSec > 1;
    const durJustBecameValid = durValid && !lastPushDurValid;
    const expectedPos = (st.playing && sig === lastSig && lastPushAt > 0)
      ? lastPushPos + (now - lastPushAt) / 1000
      : lastPushPos;
    const posJumped = sig === lastSig && st.playing && Math.abs(st.positionSec - expectedPos) > 2.5;
    if (force || sig !== lastSig || durJustBecameValid || posJumped) {
      lastSig = sig;
      lastPushPos = st.positionSec;
      lastPushAt = now;
      lastPushDurValid = durValid;
      window.ipc && window.ipc.postMessage(JSON.stringify(st));
    }
  }

  window.__awGetWaveformForTrack = function (trackUrl, title) {
    try {
      const es = window.__scEngineState;
      const wmap = window.__awWaveMap || {};
      let url = (es && es.active && es.waveformUrl) ? es.waveformUrl : '';
      if (!url && trackUrl) {
        url = wmap[trackUrl] || '';
        if (!url) {
          try { url = wmap[new URL(trackUrl, location.origin).pathname] || ''; } catch (_e) {}
        }
      }
      if (!url && title) url = wmap[String(title).trim().toLowerCase()] || '';
      if (!url) return null;

      const cache = window.__awWaveCache = window.__awWaveCache || Object.create(null);
      if (Array.isArray(cache[url]) || (cache[url] && cache[url].length)) return cache[url];
      if (cache[url] === 'pending' || cache[url] === 'err') return null;

      cache[url] = 'pending';
      fetch(url).then(r => r.ok ? r.json() : null).then(js => {
        if (js && Array.isArray(js.samples) && js.samples.length) {
          const maxH = Math.max(1, Number(js.height) || 140);
          const arr = new Float32Array(js.samples.length);
          for (let i = 0; i < js.samples.length; i++) {
            arr[i] = Math.max(0.04, Math.min(1, Number(js.samples[i] || 0) / maxH));
          }
          cache[url] = arr;
        } else {
          cache[url] = 'err';
        }
      }).catch(() => { cache[url] = 'err'; });
      return null;
    } catch (_e) {
      return null;
    }
  };

  window.__scDesktop = {
    getTrackState,
    pushState,
    togglePlay() {
      if (isAnyPlaybackActive()) {
        markUserPaused();
      } else {
        markUserPlayIntent();
      }
      if (window.__scEngineState && window.__scEngineState.active && window.__scSmartEngine) {
        window.__scSmartEngine.togglePlay();
        setTimeout(() => pushState(true), 80);
        return;
      }
      const b = document.querySelector('.playControl') || document.querySelector('.playControls__play');
      if (b) b.click();
      setTimeout(() => pushState(true), 120);
    },
    playPause() {
      this.togglePlay();
    },
    next() {
      markUserPlayIntent();
      markInternalPause(800);
      if (window.__scEngineState && window.__scEngineState.active && window.__scSmartEngine) {
        window.__scSmartEngine.next();
        setTimeout(() => pushState(true), 120);
        return;
      }
      if (window.__scSmartShuffle && window.__scSmartShuffle.isEnabled()) {
        window.__scSmartShuffle.next().then(ok => {
          if (!ok) {
            const b = document.querySelector('.skipControl__next');
            if (b) b.click();
          }
          setTimeout(() => pushState(true), 180);
        });
        return;
      }
      const b = document.querySelector('.skipControl__next');
      if (b) b.click();
      setTimeout(() => pushState(true), 180);
    },
    prev() {
      markUserPlayIntent();
      markInternalPause(800);
      if (window.__scEngineState && window.__scEngineState.active && window.__scSmartEngine) {
        window.__scSmartEngine.prev();
        setTimeout(() => pushState(true), 120);
        return;
      }
      if (window.__scSmartShuffle && window.__scSmartShuffle.isEnabled()) {
        if (window.__scSmartShuffle.prev()) {
          setTimeout(() => pushState(true), 180);
          return;
        }
      }
      const b = document.querySelector('.skipControl__previous');
      if (b) b.click();
      setTimeout(() => pushState(true), 180);
    },
    focusSearch() {
      const inp = document.querySelector('.headerSearch__input, input[type="search"]');
      if (inp) { inp.focus(); inp.select(); }
    },
    setMiniMode(enabled) {
      ensureMiniStyle();
      document.documentElement.classList.toggle('sc-desktop-mini', !!enabled);
    }
  };

  window.addEventListener('mouseup', e => {
    if (e.button === 3) {
      e.preventDefault();
      window.ipc && window.ipc.postMessage(JSON.stringify({ type: 'nav', action: 'back' }));
    } else if (e.button === 4) {
      e.preventDefault();
      window.ipc && window.ipc.postMessage(JSON.stringify({ type: 'nav', action: 'forward' }));
    }
  }, true);

  window.addEventListener('keydown', e => {
    const mod = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
    const k = (e.key || '').toLowerCase();
    if (mod && (k === 'k' || k === 'l')) {
      e.preventDefault();
      window.__scDesktop.focusSearch();
    } else if (mod && k === 'm') {
      e.preventDefault();
      window.ipc && window.ipc.postMessage(JSON.stringify({ type: 'shortcut', name: 'toggleMini' }));
    } else if (mod && k === 'h') {
      e.preventDefault();
      window.ipc && window.ipc.postMessage(JSON.stringify({ type: 'shortcut', name: 'toggleToolbar' }));
    } else if (mod && k === 'y') {
      e.preventDefault();
      window.ipc && window.ipc.postMessage(JSON.stringify({ type: 'shortcut', name: 'toggleLyrics' }));
    } else if (mod && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      window.ipc && window.ipc.postMessage(JSON.stringify({ type: 'shortcut', name: 'zoomIn' }));
    } else if (mod && e.key === '-') {
      e.preventDefault();
      window.ipc && window.ipc.postMessage(JSON.stringify({ type: 'shortcut', name: 'zoomOut' }));
    } else if (mod && e.key === '0') {
      e.preventDefault();
      window.ipc && window.ipc.postMessage(JSON.stringify({ type: 'shortcut', name: 'zoomReset' }));
    } else if (e.key === 'F11') {
      e.preventDefault();
      window.ipc && window.ipc.postMessage(JSON.stringify({ type: 'shortcut', name: 'toggleFullscreen' }));
    } else if (e.key === 'Escape') {
      const wm = document.getElementById('aw-wave-modal');
      if (wm && wm.classList.contains('on')) {
        wm.classList.remove('on');
      }
    }
  }, true);

  // =========================================================================
  // AuraWave SmartEngine: API Sniffer, Smart Shuffle, Geo-Unlock, Моя волна
  // =========================================================================
  (function initSmartEngine() {
    let clientId = '';
    let oauthToken = '';
    try {
      clientId = localStorage.getItem('aw_sc_cid') || '';
      const mCookie = document.cookie.match(/(?:^|;\s*)oauth_token=([^;]+)/);
      if (mCookie && mCookie[1]) oauthToken = decodeURIComponent(mCookie[1]);
    } catch (_e) {}

    const trackMap = new Map();
    const blockedTracks = new Map();
    const recentCollections = [];
    let lastRegionCountry = 'AUTO';
    let unblockReqSeq = 50000;
    const pendingUnblocks = new Map();

    const engineState = window.__scEngineState = {
      active: false,
      mode: 'idle',
      playing: false,
      title: '',
      artist: '',
      art: '',
      trackUrl: '',
      pos: 0,
      dur: 0,
      rate: 1,
      codec: 'MP3/HQ',
      region: 'AUTO',
      id: 0,
      liked: false,
      shuffleEnabled: false,
      queueCount: 0,
      waveFilters: {
        mood: 'Любое',
        char: 'Любимое',
        lang: 'Любой',
        act: 'Любое'
      }
    };

    function saveClientId(cid) {
      if (!cid || cid.length < 16 || cid === clientId) return;
      clientId = cid;
      try { localStorage.setItem('aw_sc_cid', cid); } catch (_e) {}
    }

    function normalizeTrack(t) {
      if (!t || typeof t !== 'object') return null;
      if (t.track && typeof t.track === 'object') t = t.track;
      if (t.origin && typeof t.origin === 'object') t = t.origin;
      if (!t.title || (!t.id && !t.permalink_url)) return null;
      const artist = (t.publisher_metadata && t.publisher_metadata.artist)
        || (t.user && t.user.username)
        || '';
      const art = t.artwork_url || (t.user && t.user.avatar_url) || '';
      const wfUrl = String(t.waveform_url || '');
      const transcodings = (t.media && Array.isArray(t.media.transcodings)) ? t.media.transcodings : [];
      const blocked = t.policy === 'BLOCK'
        || (t.monetization_model === 'BLACKBOX' && transcodings.length === 0)
        || !!t.snipped;
      const norm = {
        id: String(t.id || t.permalink_url || t.title),
        title: String(t.title || '').trim(),
        artist: String(artist || '').trim(),
        artwork: art ? String(art).replace('-large.', '-t500x500.') : '',
        waveformUrl: wfUrl,
        duration: Number(t.duration) || 0,
        permalink: t.permalink_url || '',
        transcodings,
        blocked: !!blocked,
        genre: String(t.genre || ''),
        tags: String(t.tag_list || ''),
        playback_count: Number(t.playback_count) || 0,
        likes_count: Number(t.likes_count) || 0,
        created_at: String(t.created_at || ''),
        directUrl: ''
      };
      if (wfUrl) {
        const wmap = window.__awWaveMap = window.__awWaveMap || Object.create(null);
        if (norm.permalink) {
          wmap[norm.permalink] = wfUrl;
          try { wmap[new URL(norm.permalink, 'https://soundcloud.com').pathname] = wfUrl; } catch (_e) {}
        }
        if (norm.title) wmap[norm.title.toLowerCase()] = wfUrl;
      }
      if (norm.blocked) {
        blockedTracks.set(norm.title.toLowerCase(), norm);
      } else if (norm.transcodings.length > 0) {
        trackMap.set(norm.id, norm);
      }
      return norm;
    }

    function ingestApiPayload(url, data) {
      if (!data || typeof data !== 'object') return;
      const list = [];
      const visit = (node, depth) => {
        if (!node || typeof node !== 'object' || depth > 4) return;
        if (Array.isArray(node)) {
          for (let i = 0; i < node.length; i++) visit(node[i], depth + 1);
          return;
        }
        if (node.kind === 'track' || (node.title && (node.media || node.permalink_url))) {
          const n = normalizeTrack(node);
          if (n && !n.blocked && n.transcodings.length) list.push(n);
        }
        if (node.track) visit(node.track, depth + 1);
        if (node.origin) visit(node.origin, depth + 1);
        if (Array.isArray(node.collection)) visit(node.collection, depth + 1);
        if (Array.isArray(node.tracks)) visit(node.tracks, depth + 1);
      };
      visit(data, 0);
      if (list.length > 0) {
        recentCollections.unshift({ url: String(url || ''), tracks: list, nextHref: data.next_href || '' });
        if (recentCollections.length > 18) recentCollections.length = 18;
      }
    }

    function sniffUrlAndHeaders(url, headers) {
      try {
        const u = String(url || '');
        const m = u.match(/[?&]client_id=([a-zA-Z0-9_-]{16,64})/);
        if (m && m[1]) saveClientId(m[1]);
        if (headers) {
          let auth = '';
          if (typeof headers.get === 'function') auth = headers.get('Authorization') || headers.get('authorization') || '';
          else if (typeof headers === 'object') auth = headers.Authorization || headers.authorization || '';
          const om = String(auth).match(/^OAuth\s+(.+)$/i);
          if (om && om[1]) oauthToken = om[1].trim();
        }
      } catch (_e) {}
    }

    if (typeof window.fetch === 'function' && !window.fetch.__awEngineSniffed) {
      const prevFetch = window.fetch;
      const wrappedFetch = async function () {
        const args = arguments;
        const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
        const reqInit = args[1] || (typeof args[0] === 'object' ? args[0] : null);
        sniffUrlAndHeaders(reqUrl, reqInit && reqInit.headers);
        const resp = await prevFetch.apply(this, args);
        try {
          if (reqUrl.includes('api-v2.soundcloud.com/')) {
            const ct = (resp.headers.get('content-type') || '').toLowerCase();
            if (ct.includes('application/json')) {
              resp.clone().json().then(d => ingestApiPayload(reqUrl, d)).catch(() => {});
            }
          }
        } catch (_e) {}
        return resp;
      };
      wrappedFetch.__awEngineSniffed = true;
      window.fetch = wrappedFetch;
    }

    if (typeof XMLHttpRequest !== 'undefined' && !XMLHttpRequest.prototype.__awEngineSniffed) {
      XMLHttpRequest.prototype.__awEngineSniffed = true;
      const origOpen = XMLHttpRequest.prototype.open;
      const origSetHdr = XMLHttpRequest.prototype.setRequestHeader;
      const origSend = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function (method, url) {
        this.__awUrl = String(url || '');
        sniffUrlAndHeaders(this.__awUrl, null);
        return origOpen.apply(this, arguments);
      };
      XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
        if (String(k).toLowerCase() === 'authorization') {
          const om = String(v).match(/^OAuth\s+(.+)$/i);
          if (om && om[1]) oauthToken = om[1].trim();
        }
        return origSetHdr.apply(this, arguments);
      };
      XMLHttpRequest.prototype.send = function () {
        this.addEventListener('load', function () {
          try {
            if (this.__awUrl && this.__awUrl.includes('api-v2.soundcloud.com/') && this.status === 200 && this.responseText) {
              const data = JSON.parse(this.responseText);
              ingestApiPayload(this.__awUrl, data);
            }
          } catch (_e) {}
        });
        return origSend.apply(this, arguments);
      };
    }

    function getOAuthFromCookie() {
      try {
        const m = document.cookie.match(/(?:^|;\s*)oauth_token=([^;]+)/);
        if (m && m[1]) {
          oauthToken = decodeURIComponent(m[1]).trim();
        }
      } catch (_e) {}
      return oauthToken;
    }

    function detectClientIdFallback() {
      if (clientId) return clientId;
      try {
        const cached = localStorage.getItem('aw_sc_cid') || localStorage.getItem('aw_sc_client_id');
        if (cached && cached.length >= 16) { clientId = cached; return clientId; }
      } catch (_e) {}
      try {
        const entries = performance.getEntriesByType('resource') || [];
        for (let i = entries.length - 1; i >= 0; i--) {
          const m = (entries[i].name || '').match(/[?&]client_id=([a-zA-Z0-9_-]{16,64})/);
          if (m && m[1]) { saveClientId(m[1]); return clientId; }
        }
      } catch (_e) {}
      return clientId;
    }

    let clientIdPromise = null;
    async function ensureClientId() {
      const existing = detectClientIdFallback();
      if (existing) return existing;
      if (clientIdPromise) return await clientIdPromise;
      clientIdPromise = (async () => {
        try {
          const scripts = Array.from(document.querySelectorAll('script[src*="sndcdn.com/assets"], script[src*="/assets/"]'))
            .map(s => s.src)
            .filter(Boolean);
          const tail = scripts.slice(-6).reverse();
          for (let i = 0; i < tail.length; i++) {
            try {
              const resp = await fetch(tail[i]);
              if (!resp || !resp.ok) continue;
              const txt = await resp.text();
              const m = txt.match(/client_id\s*[:=]\s*["']([a-zA-Z0-9_-]{20,40})["']/)
                || txt.match(/[?&]client_id=([a-zA-Z0-9_-]{20,40})/);
              if (m && m[1]) {
                saveClientId(m[1]);
                return clientId;
              }
            } catch (_e) {}
          }
        } catch (_e) {}
        return clientId;
      })();
      try {
        return await clientIdPromise;
      } finally {
        clientIdPromise = null;
      }
    }

    async function scApiGet(pathOrUrl) {
      const cid = await ensureClientId();
      const tok = oauthToken || getOAuthFromCookie();
      let u = pathOrUrl.startsWith('http') ? pathOrUrl : ('https://api-v2.soundcloud.com' + pathOrUrl);
      if (cid && !u.includes('client_id=')) {
        u += (u.includes('?') ? '&' : '?') + 'client_id=' + encodeURIComponent(cid);
      }
      const headers = {};
      if (tok) headers['Authorization'] = 'OAuth ' + tok;
      const resp = await fetch(u, { headers, credentials: 'include' });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      return await resp.json();
    }

    let hlsLoadPromise = null;
    function ensureHlsJs() {
      if (typeof window.Hls !== 'undefined') return Promise.resolve(window.Hls);
      if (hlsLoadPromise) return hlsLoadPromise;
      hlsLoadPromise = new Promise(resolve => {
        try {
          const s = document.createElement('script');
          s.src = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js';
          s.async = true;
          const timer = setTimeout(() => resolve(window.Hls || null), 6000);
          s.onload = () => { clearTimeout(timer); resolve(window.Hls || null); };
          s.onerror = () => { clearTimeout(timer); resolve(null); };
          (document.head || document.documentElement).appendChild(s);
        } catch (_e) {
          resolve(null);
        }
      });
      return hlsLoadPromise;
    }

    // Shared Engine Audio Element + HLS & Volume state
    let engineAudio = null;
    let activeHls = null;
    let activeMseUrl = '';
    let isSwitchingTrack = false;
    let lastTrackSwitchAt = 0;
    let engineVolume = 0.85;
    let engineMuted = false;
    try {
      const sv = parseFloat(localStorage.getItem('aw_volume'));
      if (Number.isFinite(sv) && sv >= 0 && sv <= 1) engineVolume = sv;
      engineMuted = localStorage.getItem('aw_muted') === '1';
    } catch (_e) {}

    let isSyncingToNative = false;
    let syncingTimer = 0;
    let nativeSyncDebounceTimer = 0;
    let calibTimer = 0;
    let pendingNativeVolSync = false;
    let lastNativeSyncTarget = null;
    let lastEngineSetAt = 0;

    function beginNativeSyncGuard() {
      isSyncingToNative = true;
      if (syncingTimer) clearTimeout(syncingTimer);
      syncingTimer = setTimeout(() => {
        isSyncingToNative = false;
        syncingTimer = 0;
      }, 400);
    }

    function shouldIgnoreNativeEcho(st) {
      return (
        Date.now() - lastEngineSetAt < 1500 &&
        lastNativeSyncTarget !== null &&
        st.volume !== null &&
        Math.abs(st.volume - lastNativeSyncTarget) <= 0.035 &&
        (st.muted === null || st.muted === !!engineMuted)
      );
    }

    function reapplyEngineAudioVolume() {
      if (!engineState.active || !engineAudio) return;
      const ev = Math.max(0, Math.min(1, engineVolume));
      const em = !!engineMuted;
      if (Math.abs(engineAudio.volume - ev) > 0.0001) engineAudio.volume = ev;
      if (engineAudio.muted !== em) engineAudio.muted = em;
    }

    function isAdPlayingDom() {
      try {
        const badge = document.querySelector('.playbackSoundBadge');
        if (!badge) return false;
        if (badge.querySelector('.playbackSoundBadge__ad,.sc-promoted-icon,[class*="AdBadge" i]')) return true;
        const titleEl = document.querySelector('.playbackSoundBadge__titleLink');
        const title = (titleEl ? (titleEl.getAttribute('title') || titleEl.textContent || '') : '').trim();
        return /^advertisement$/i.test(title) || /^sponsored$/i.test(title);
      } catch (_e) {
        return false;
      }
    }

    function readNativeVolumeSlider() {
      try {
        const sl = document.querySelector('.volume__sliderWrapper[aria-valuenow], .volume__sliderWrapper [role="slider"][aria-valuenow]');
        let volume = null;
        if (sl) {
          const nv = parseFloat(sl.getAttribute('aria-valuenow'));
          if (Number.isFinite(nv) && nv >= 0) {
            volume = Math.max(0, Math.min(1, nv > 1 ? nv / 100 : nv));
          }
        }
        const box = document.querySelector('.volume');
        const muted = box ? (box.classList.contains('muted') || volume === 0) : (volume === 0 ? true : null);
        return { volume, muted, hasBox: !!box, hasSlider: !!sl };
      } catch (_e) {
        return { volume: null, muted: null, hasBox: false, hasSlider: false };
      }
    }

    function dispatchSliderPointerClick(target, v) {
      const rect = target.getBoundingClientRect();
      if (!rect || rect.height <= 0) return false;
      const clientX = rect.left + rect.width / 2;
      const clientY = rect.bottom - Math.max(0, Math.min(1, v)) * rect.height;
      const base = {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX,
        clientY,
        button: 0,
        buttons: 1
      };
      try {
        if (typeof PointerEvent === 'function') {
          target.dispatchEvent(new PointerEvent('pointerdown', Object.assign({ pointerId: 1, pointerType: 'mouse', isPrimary: true }, base)));
        }
      } catch (_e) {}
      target.dispatchEvent(new MouseEvent('mousedown', base));
      try {
        if (typeof PointerEvent === 'function') {
          target.dispatchEvent(new PointerEvent('pointerup', Object.assign({ pointerId: 1, pointerType: 'mouse', isPrimary: true }, base, { buttons: 0 })));
        }
      } catch (_e) {}
      target.dispatchEvent(new MouseEvent('mouseup', Object.assign({}, base, { buttons: 0 })));
      return true;
    }

    function applySliderVisualOnly(box, v) {
      const clamped = Math.max(0, Math.min(1, v));
      const nodes = box.querySelectorAll('.volume__sliderWrapper[aria-valuenow], .volume__sliderWrapper [role="slider"]');
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i];
        const maxAttr = parseFloat(el.getAttribute('aria-valuemax'));
        const curAttr = parseFloat(el.getAttribute('aria-valuenow'));
        const usePct = Number.isFinite(maxAttr) ? maxAttr > 1 : (Number.isFinite(curAttr) && curAttr > 1);
        el.setAttribute('aria-valuenow', usePct ? String(Math.round(clamped * 100)) : clamped.toFixed(2));
      }
      const prog = box.querySelector('.volume__sliderProgress');
      if (prog) prog.style.height = (clamped * 100).toFixed(1) + '%';
    }

    function syncNativeVolumeDom(v, muted) {
      const clamped = Math.max(0, Math.min(1, Number(v)));
      if (!Number.isFinite(clamped)) return;
      if (calibTimer) {
        clearTimeout(calibTimer);
        calibTimer = 0;
      }
      lastNativeSyncTarget = clamped;
      lastEngineSetAt = Date.now();
      beginNativeSyncGuard();
      try {
        const box = document.querySelector('.volume');
        if (!box) return;
        const isDomMuted = box.classList.contains('muted');
        if (isDomMuted !== !!muted) {
          const muteBtn = box.querySelector('.volume__button');
          if (muteBtn) muteBtn.click();
        }
        if (!muted) {
          const target = box.querySelector('.volume__sliderBackground') || box.querySelector('.volume__sliderWrapper');
          if (target) {
            const prevActual = readNativeVolumeSlider().volume;
            if (!dispatchSliderPointerClick(target, clamped)) {
              pendingNativeVolSync = true;
              applySliderVisualOnly(box, clamped);
            } else {
              pendingNativeVolSync = false;
              const runCalibrate = actual => {
                if (actual !== null && Math.abs(actual - clamped) > 0.004) {
                  const corrected = Math.max(0, Math.min(1, clamped + (clamped - actual)));
                  dispatchSliderPointerClick(target, corrected);
                }
                reapplyEngineAudioVolume();
              };
              const actualNow = readNativeVolumeSlider().volume;
              if (actualNow !== null && actualNow !== prevActual) {
                runCalibrate(actualNow);
              } else {
                calibTimer = setTimeout(() => {
                  calibTimer = 0;
                  runCalibrate(readNativeVolumeSlider().volume);
                }, 20);
              }
            }
          }
        }
      } catch (_e) {}
    }

    function applyVolumeToEngineAndEvent() {
      const v = Math.max(0, Math.min(1, engineVolume));
      try {
        localStorage.setItem('aw_volume', String(v));
        localStorage.setItem('aw_muted', engineMuted ? '1' : '0');
      } catch (_e) {}
      if (engineState.active && engineAudio) {
        engineAudio.volume = v;
        engineAudio.muted = !!engineMuted;
      }
      if (engineState.active && window.__awSetAllVolume) window.__awSetAllVolume(v, !!engineMuted);
      try {
        window.dispatchEvent(new CustomEvent('aurawave-volume-changed', { detail: { volume: v, muted: !!engineMuted } }));
      } catch (_e) {}
    }

    function syncVolumeFromNativeDom() {
      if (isSyncingToNative || pendingNativeVolSync || isSwitchingTrack || (Date.now() - lastTrackSwitchAt < 1500)) return;
      try {
        const st = readNativeVolumeSlider();
        if (shouldIgnoreNativeEcho(st)) return;
        let changed = false;
        if (st.volume !== null && Math.abs(st.volume - engineVolume) > 0.001) {
          engineVolume = st.volume;
          changed = true;
        }
        if (st.muted !== null && st.muted !== !!engineMuted) {
          engineMuted = !!st.muted;
          changed = true;
        }
        if (changed) {
          pendingNativeVolSync = false;
          applyVolumeToEngineAndEvent();
        }
      } catch (_e) {}
    }

    function ensureNativeVolumeSync() {
      try {
        if (typeof document === 'undefined' || !document) return;
        const box = document.querySelector('.volume');
        if (box && !box.__awVolObs) {
          const mo = new MutationObserver(() => {
            if (isSyncingToNative || pendingNativeVolSync) return;
            syncVolumeFromNativeDom();
          });
          mo.observe(box, { attributes: true, attributeFilter: ['aria-valuenow', 'class'], subtree: true });
          box.__awVolObs = mo;

          const onEnter = () => {
            if (!pendingNativeVolSync) return;
            const tryFlush = () => {
              if (!pendingNativeVolSync) return;
              const target = box.querySelector('.volume__sliderBackground') || box.querySelector('.volume__sliderWrapper');
              if (!target) return;
              const rect = target.getBoundingClientRect();
              if (!rect || rect.height <= 0) return;
              pendingNativeVolSync = false;
              syncNativeVolumeDom(engineVolume, engineMuted);
            };
            tryFlush();
            setTimeout(tryFlush, 60);
          };
          box.addEventListener('mouseenter', onEnter);
          box.addEventListener('pointerenter', onEnter);
        }
      } catch (_e) {}
    }

    function applyVolumeToAllAudio() {
      const v = Math.max(0, Math.min(1, engineVolume));
      if (engineState.active && engineAudio) {
        engineAudio.volume = v;
        engineAudio.muted = !!engineMuted;
      }
      if (engineState.active && window.__awSetAllVolume) window.__awSetAllVolume(v, !!engineMuted);
      try {
        window.dispatchEvent(new CustomEvent('aurawave-volume-changed', { detail: { volume: v, muted: !!engineMuted } }));
      } catch (_e) {}
    }

    function setMasterVolume(val) {
      const n = Math.max(0, Math.min(1, Number(val)));
      if (!Number.isFinite(n)) return;
      engineVolume = n;
      if (n > 0 && engineMuted) engineMuted = false;
      lastNativeSyncTarget = engineVolume;
      lastEngineSetAt = Date.now();
      try {
        localStorage.setItem('aw_volume', String(engineVolume));
        localStorage.setItem('aw_muted', engineMuted ? '1' : '0');
      } catch (_e) {}
      if (calibTimer) {
        clearTimeout(calibTimer);
        calibTimer = 0;
      }
      beginNativeSyncGuard();
      applyVolumeToAllAudio();
      if (nativeSyncDebounceTimer) clearTimeout(nativeSyncDebounceTimer);
      nativeSyncDebounceTimer = setTimeout(() => {
        nativeSyncDebounceTimer = 0;
        syncNativeVolumeDom(engineVolume, engineMuted);
      }, 40);
    }

    function toggleMasterMute() {
      engineMuted = !engineMuted;
      lastNativeSyncTarget = engineVolume;
      lastEngineSetAt = Date.now();
      try { localStorage.setItem('aw_muted', engineMuted ? '1' : '0'); } catch (_e) {}
      if (nativeSyncDebounceTimer) {
        clearTimeout(nativeSyncDebounceTimer);
        nativeSyncDebounceTimer = 0;
      }
      if (calibTimer) {
        clearTimeout(calibTimer);
        calibTimer = 0;
      }
      syncNativeVolumeDom(engineVolume, engineMuted);
      applyVolumeToAllAudio();
      return engineMuted;
    }

    function cleanupHlsAndMse() {
      if (activeHls) {
        try { activeHls.destroy(); } catch (_e) {}
        activeHls = null;
      }
      if (activeMseUrl) {
        try { URL.revokeObjectURL(activeMseUrl); } catch (_e) {}
        activeMseUrl = '';
      }
    }

    async function playHlsViaMse(au, m3u8Url) {
      try {
        if (typeof MediaSource === 'undefined' || !MediaSource.isTypeSupported('audio/mpeg')) return false;
        const mResp = await fetch(m3u8Url);
        if (!mResp.ok) return false;
        const mText = await mResp.text();
        const segUrls = mText.split(/\r?\n/)
          .map(l => l.trim())
          .filter(l => l && !l.startsWith('#'))
          .map(l => {
            try { return new URL(l, m3u8Url).href; } catch (_e) { return ''; }
          })
          .filter(Boolean);
        if (!segUrls.length) return false;

        cleanupHlsAndMse();
        const ms = new MediaSource();
        const objUrl = URL.createObjectURL(ms);
        activeMseUrl = objUrl;
        au.src = objUrl;

        await new Promise((resolve, reject) => {
          ms.addEventListener('sourceopen', async () => {
            try {
              const sb = ms.addSourceBuffer('audio/mpeg');
              const appendBuf = buf => new Promise((res, rej) => {
                const onEnd = () => { sb.removeEventListener('updateend', onEnd); sb.removeEventListener('error', onErr); res(); };
                const onErr = e => { sb.removeEventListener('updateend', onEnd); sb.removeEventListener('error', onErr); rej(e); };
                sb.addEventListener('updateend', onEnd);
                sb.addEventListener('error', onErr);
                sb.appendBuffer(buf);
              });
              const firstN = Math.min(segUrls.length, 3);
              for (let i = 0; i < firstN; i++) {
                if (activeMseUrl !== objUrl) return;
                const sr = await fetch(segUrls[i]);
                if (!sr.ok) break;
                await appendBuf(await sr.arrayBuffer());
              }
              resolve(true);
              for (let i = firstN; i < segUrls.length; i++) {
                if (activeMseUrl !== objUrl) return;
                const sr = await fetch(segUrls[i]);
                if (!sr.ok) break;
                await appendBuf(await sr.arrayBuffer());
              }
              if (activeMseUrl === objUrl && ms.readyState === 'open' && !sb.updating) {
                try { ms.endOfStream(); } catch (_e) {}
              }
            } catch (err) {
              reject(err);
            }
          }, { once: true });
        });
        await au.play();
        return true;
      } catch (_e) {
        return false;
      }
    }

    function getEngineAudio() {
      if (engineAudio && document.contains(engineAudio)) return engineAudio;
      engineAudio = document.getElementById('aw-engine-audio');
      if (!engineAudio) {
        engineAudio = document.createElement('audio');
        engineAudio.id = 'aw-engine-audio';
        engineAudio.preload = 'auto';
        engineAudio.crossOrigin = 'anonymous';
        engineAudio.style.display = 'none';
        (document.body || document.documentElement).appendChild(engineAudio);
      }
      engineAudio.volume = engineVolume;
      engineAudio.muted = !!engineMuted;
      if (!engineAudio.__awEventsBound) {
        engineAudio.__awEventsBound = true;
        engineAudio.addEventListener('timeupdate', () => {
          if (!engineState.active) return;
          engineState.pos = engineAudio.currentTime || 0;
          if (Number.isFinite(engineAudio.duration) && engineAudio.duration > 0) {
            engineState.dur = engineAudio.duration;
          }
          engineState.playing = !engineAudio.paused;
          engineState.rate = engineAudio.playbackRate || 1;
          updateWavePlayerUi();
          syncNativePlayerBar();
          try {
            if (navigator.mediaSession && typeof navigator.mediaSession.setPositionState === 'function' && engineState.dur > 0) {
              navigator.mediaSession.setPositionState({
                duration: engineState.dur,
                playbackRate: engineState.rate,
                position: Math.min(engineState.dur, engineState.pos)
              });
            }
          } catch (_e) {}
        });
        engineAudio.addEventListener('play', () => {
          if (!engineState.active) return;
          engineState.playing = true;
          try { if (navigator.mediaSession) navigator.mediaSession.playbackState = 'playing'; } catch (_e) {}
          updateWavePlayerUi();
          syncNativePlayerBar();
          pushState(true);
        });
        engineAudio.addEventListener('pause', () => {
          if (!engineState.active) return;
          engineState.playing = false;
          try { if (navigator.mediaSession) navigator.mediaSession.playbackState = 'paused'; } catch (_e) {}
          updateWavePlayerUi();
          syncNativePlayerBar();
          pushState(true);
        });
        engineAudio.addEventListener('ended', () => {
          if (!engineState.active || isSwitchingTrack || window.__awUserPaused) return;
          if (engineState.mode === 'wave') {
            waveNext();
          } else if (engineState.mode === 'shuffle' || smartShuffleEnabled) {
            smartNext();
          } else {
            engineState.playing = false;
            try { if (navigator.mediaSession) navigator.mediaSession.playbackState = 'paused'; } catch (_e) {}
            updateWavePlayerUi();
            pushState(true);
          }
        });
        engineAudio.addEventListener('error', () => {
          if (isSwitchingTrack || !engineState.active || !engineState.playing || engineAudio.paused || window.__awUserPaused) return;
          if (engineState.mode === 'wave') {
            setTimeout(() => {
              if (!engineState.active || !engineState.playing || engineAudio.paused || window.__awUserPaused) return;
              waveNext();
            }, 600);
          } else if (engineState.mode === 'shuffle') {
            setTimeout(() => {
              if (!engineState.active || !engineState.playing || engineAudio.paused || window.__awUserPaused) return;
              smartNext();
            }, 600);
          }
        });
      }
      return engineAudio;
    }

    let bypassPlayHook = false;

    function syncNativePlayerBar() {
      if (!engineState.active) {
        const oldOv = document.getElementById('aw-native-art-ov');
        if (oldOv) oldOv.remove();
        return;
      }
      try {
        const tl = document.querySelector('.playbackSoundBadge__titleLink');
        if (tl && engineState.title) {
          tl.setAttribute('title', engineState.title);
          if (engineState.trackUrl) tl.setAttribute('href', engineState.trackUrl);
          const vis = tl.querySelector('span[aria-hidden], span:not(.sc-visuallyhidden)');
          if (vis) {
            if (vis.textContent !== engineState.title) vis.textContent = engineState.title;
          } else if (tl.textContent !== engineState.title) {
            tl.textContent = engineState.title;
          }
        }
        const al = document.querySelector('.playbackSoundBadge__lightLink');
        if (al && engineState.artist) {
          al.setAttribute('title', engineState.artist);
          if (al.textContent !== engineState.artist) al.textContent = engineState.artist;
        }
        const avBox = document.querySelector('.playbackSoundBadge__avatar');
        if (avBox) {
          if (engineState.art) {
            if (getComputedStyle(avBox).position === 'static') avBox.style.position = 'relative';
            let ov = document.getElementById('aw-native-art-ov');
            if (!ov || !avBox.contains(ov)) {
              if (ov) ov.remove();
              ov = document.createElement('img');
              ov.id = 'aw-native-art-ov';
              ov.alt = '';
              ov.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:inherit;z-index:2;pointer-events:none;display:block;';
              avBox.appendChild(ov);
            }
            if (ov.src !== engineState.art) ov.src = engineState.art;
            ov.style.display = 'block';
          } else {
            const ov = document.getElementById('aw-native-art-ov');
            if (ov) ov.remove();
          }
        }
        const pb = document.querySelector('.playControls__play, .playControl');
        if (pb) {
          pb.classList.toggle('playing', !!engineState.playing);
          const lbl = engineState.playing ? 'Pause current' : 'Play current';
          pb.setAttribute('title', lbl);
          pb.setAttribute('aria-label', lbl);
        }
        const dur = Number(engineState.dur) || 0;
        const pos = Math.max(0, Number(engineState.pos) || 0);
        const passedEl = document.querySelector('.playbackTimeline__timePassed span[aria-hidden], .playbackTimeline__timePassed span:not(.sc-visuallyhidden)');
        if (passedEl) {
          const tStr = fmtMmSs(pos);
          if (passedEl.textContent !== tStr) passedEl.textContent = tStr;
        }
        const durEl = document.querySelector('.playbackTimeline__duration span[aria-hidden], .playbackTimeline__duration span:not(.sc-visuallyhidden)');
        if (durEl && dur > 0) {
          const dStr = fmtMmSs(dur);
          if (durEl.textContent !== dStr) durEl.textContent = dStr;
        }
        const pct = dur > 0 ? Math.min(100, (pos / dur) * 100) : 0;
        const barEl = document.querySelector('.playbackTimeline__progressBar');
        if (barEl) barEl.style.width = pct.toFixed(2) + '%';
        const hdlEl = document.querySelector('.playbackTimeline__progressHandle');
        if (hdlEl) hdlEl.style.left = pct.toFixed(2) + '%';
        const wrapEl = document.querySelector('.playbackTimeline__progressWrapper');
        if (wrapEl && dur > 0) {
          wrapEl.setAttribute('aria-valuenow', String(Math.floor(pos)));
          wrapEl.setAttribute('aria-valuemax', String(Math.floor(dur)));
        }
      } catch (_e) {}
    }

    function pauseNativeSoundCloudAudio() {
      try {
        markInternalPause(600);
        const pb = document.querySelector('.playControls__play, .playControl');
        const isPlaying = pb && (pb.classList.contains('playing') || /pause|пауз/i.test(pb.getAttribute('aria-label') || pb.getAttribute('title') || ''));
        if (isPlaying && pb) {
          bypassPlayHook = true;
          try { pb.click(); } finally { setTimeout(() => { bypassPlayHook = false; }, 0); }
        }
        const medias = document.querySelectorAll('audio,video');
        for (let i = 0; i < medias.length; i++) {
          if (medias[i].id !== 'aw-engine-audio' && !medias[i].paused) medias[i].pause();
        }
        if (window.__awPauseAllExcept) {
          window.__awPauseAllExcept(document.getElementById('aw-engine-audio'));
        }
      } catch (_e) {}
    }

    // Stop engine audio when user manually starts a native SoundCloud card/track
    document.addEventListener('click', e => {
      const tgt = e.target;
      if (!tgt || tgt.closest('#aw-wave-modal') || tgt.closest('.aw-unlock-btn') || tgt.closest('#scl-page') || tgt.closest('#scl-panel')) return;
      if (tgt.closest('.playControls__play, .playControl, .playbackTimeline__progressWrapper, .playbackSoundBadge__showQueue')) return;
      if (tgt.closest('.playButton.disabled, .sc-button-play.sc-button-disabled')) return;
      if (tgt.closest('.playButton, .sc-button-play, .playbackSoundBadge__titleLink, .trackItem__trackTitle')) {
        if (engineState.active) {
          isSwitchingTrack = true;
          cleanupHlsAndMse();
          const au = getEngineAudio();
          au.pause();
          engineState.active = false;
          engineState.mode = 'idle';
          engineState.playing = false;
          updateWavePlayerUi();
          setTimeout(() => { isSwitchingTrack = false; }, 120);
        }
      }
    }, true);

    async function resolveStreamUrl(track) {
      if (!track) return null;
      const cid = await ensureClientId();
      const tok = oauthToken || getOAuthFromCookie();
      const headers = {};
      if (tok) headers['Authorization'] = 'OAuth ' + tok;

      if (track.directUrl) {
        let finalUrl = track.directUrl;
        if (finalUrl.includes('api-v2.soundcloud.com/media/')) {
          const sep = finalUrl.includes('?') ? '&' : '?';
          const u = cid ? (finalUrl + sep + 'client_id=' + encodeURIComponent(cid)) : finalUrl;
          try {
            const r = await fetch(u, { headers, credentials: 'include' });
            if (r.ok) {
              const j = await r.json();
              if (j && j.url) finalUrl = j.url;
              else finalUrl = '';
            } else {
              finalUrl = '';
            }
          } catch (_e) {
            finalUrl = '';
          }
        }
        if (finalUrl) {
          const isHls = /\.m3u8(\?|$)/i.test(finalUrl) || /\/hls(?:\/|\?|$)/i.test(finalUrl);
          return { url: finalUrl, codec: isHls ? 'HLS/UNBLOCK' : 'MP3/UNBLOCK', isHls };
        }
      }

      if (track.stub || (!track.transcodings || !track.transcodings.length)) {
        if (track.id && /^\d+$/.test(String(track.id)) && cid) {
          try {
            const arr = await scApiGet('/tracks?ids=' + encodeURIComponent(track.id));
            if (Array.isArray(arr) && arr.length) {
              const hyd = normalizeTrack(arr[0]);
              if (hyd) Object.assign(track, hyd, { stub: false });
            }
          } catch (_e) {}
        }
      }
      if (track.blocked) return null;

      const list = (track.transcodings || []).filter(t => t && !t.snipped && t.url);
      if (!list.length) return null;
      const rank = t => {
        const proto = ((t.format && t.format.protocol) || '').toLowerCase();
        const mime = ((t.format && t.format.mime_type) || '').toLowerCase();
        let s = proto === 'progressive' ? 1000 : 200;
        if (mime.includes('mpeg')) s += 300;
        else if (mime.includes('mp4a')) s += 240;
        else if (mime.includes('opus')) s += 180;
        if (t.quality === 'hq') s += 50;
        return s;
      };
      const sorted = [...list].sort((a, b) => rank(b) - rank(a));
      for (let i = 0; i < sorted.length; i++) {
        const tr = sorted[i];
        try {
          const sep = tr.url.includes('?') ? '&' : '?';
          const u = cid ? (tr.url + sep + 'client_id=' + encodeURIComponent(cid)) : tr.url;
          const r = await fetch(u, { headers, credentials: 'include' });
          if (!r.ok) continue;
          const j = await r.json();
          if (j && j.url) {
            const proto = ((tr.format && tr.format.protocol) || '').toLowerCase();
            const mime = ((tr.format && tr.format.mime_type) || '').toLowerCase();
            const isHls = proto === 'hls' || /\.m3u8(\?|$)/i.test(j.url) || /\/hls(?:\/|\?|$)/i.test(j.url);
            const codec = mime.includes('opus')
              ? (isHls ? 'HLS/OPUS' : 'OPUS')
              : mime.includes('mp4a')
                ? 'AAC/HLS'
                : (isHls ? 'HLS/MP3' : 'MP3/HQ');
            return { url: j.url, codec, isHls };
          }
        } catch (_e) {}
      }
      return null;
    }

    async function playEngineTrack(track, mode) {
      if (!track) return false;
      const au = getEngineAudio();
      pauseNativeSoundCloudAudio();
      const resolved = await resolveStreamUrl(track);
      if (!resolved || !resolved.url) return false;

      isSwitchingTrack = true;
      lastTrackSwitchAt = Date.now();
      markInternalPause(800);
      markUserPlayIntent();
      cleanupHlsAndMse();
      try { au.pause(); au.removeAttribute('src'); au.load(); } catch (_e) {}
      reapplyEngineAudioVolume();

      engineState.active = true;
      engineState.mode = mode || 'wave';
      engineState.title = track.title || 'Track';
      engineState.artist = track.artist || 'SoundCloud';
      engineState.art = track.artwork || '';
      engineState.waveformUrl = track.waveformUrl || '';
      engineState.trackUrl = track.permalink || location.href;
      engineState.pos = 0;
      const rawDur = Number(track.duration) || 0;
      engineState.dur = rawDur > 10000 ? (rawDur / 1000) : rawDur;
      engineState.codec = resolved.codec || 'MP3/HQ';
      engineState.region = lastRegionCountry;
      engineState.id = track.id || 0;
      engineState.liked = isTrackLiked(track);

      let started = false;
      try {
        if (resolved.isHls) {
          const HlsLib = await ensureHlsJs();
          if (HlsLib && HlsLib.isSupported()) {
            const hls = new HlsLib({ enableWorker: true, lowLatencyMode: false });
            activeHls = hls;
            started = await new Promise(resolve => {
              let settled = false;
              const finish = v => { if (!settled) { settled = true; resolve(v); } };
              const guard = setTimeout(() => finish(false), 7000);
              hls.on(HlsLib.Events.MANIFEST_PARSED, async () => {
                clearTimeout(guard);
                try {
                  await au.play();
                  finish(true);
                } catch (_e) {
                  finish(true);
                }
              });
              hls.on(HlsLib.Events.ERROR, (_ev, data) => {
                if (data && data.fatal) {
                  clearTimeout(guard);
                  finish(false);
                }
              });
              hls.loadSource(resolved.url);
              hls.attachMedia(au);
            });
            if (!started) {
              cleanupHlsAndMse();
              started = await playHlsViaMse(au, resolved.url);
            }
          } else if (au.canPlayType && au.canPlayType('application/vnd.apple.mpegurl')) {
            au.src = resolved.url;
            await au.play();
            started = true;
          } else {
            started = await playHlsViaMse(au, resolved.url);
          }
        } else {
          au.src = resolved.url;
          await au.play();
          started = true;
        }
      } catch (_e) {
        started = false;
      } finally {
        setTimeout(() => { isSwitchingTrack = false; }, 120);
      }

      engineState.playing = started && !au.paused;
      if (!started) {
        engineState.active = false;
        engineState.mode = 'idle';
        cleanupHlsAndMse();
        updateWavePlayerUi();
        return false;
      }

      if (track.id) markTrackRecent(track.id);
      syncMediaSession(track);
      updateWavePlayerUi();
      syncNativePlayerBar();
      pushState(true);
      return true;
    }

    function syncMediaSession(track) {
      try {
        if (!navigator.mediaSession) return;
        navigator.mediaSession.metadata = new MediaMetadata({
          title: track.title || '',
          artist: track.artist || 'SoundCloud',
          artwork: track.artwork ? [{ src: track.artwork, sizes: '500x500', type: 'image/jpeg' }] : []
        });
        navigator.mediaSession.setActionHandler('play', () => {
          if (!engineState.active) {
            if (!isNativeScPlaying()) {
              const b = document.querySelector('.playControl, .playControls__play');
              if (b) b.click();
            }
            return;
          }
          const a = getEngineAudio();
          if (a.paused) a.play().catch(() => {});
        });
        navigator.mediaSession.setActionHandler('pause', () => {
          if (!engineState.active) {
            if (isNativeScPlaying()) {
              const b = document.querySelector('.playControl, .playControls__play');
              if (b) b.click();
            }
            return;
          }
          const a = getEngineAudio();
          if (!a.paused) a.pause();
        });
        navigator.mediaSession.setActionHandler('nexttrack', () => {
          if (!engineState.active) {
            window.__scDesktop.next();
            return;
          }
          if (engineState.mode === 'wave') waveNext();
          else smartNext();
        });
        navigator.mediaSession.setActionHandler('previoustrack', () => {
          if (!engineState.active) {
            window.__scDesktop.prev();
            return;
          }
          if (engineState.mode === 'wave') wavePrev();
          else smartPrev();
        });
        navigator.mediaSession.setActionHandler('seekto', d => {
          if (engineState.active && d && typeof d.seekTime === 'number') getEngineAudio().currentTime = d.seekTime;
        });
      } catch (_e) {}
    }

    // -----------------------------------------------------------------------
    // Recent History Cooldown (24h anti-repeat)
    // -----------------------------------------------------------------------
    const RECENT_KEY = 'aw_shuffle_recent';
    function getRecentMap() {
      try {
        const raw = JSON.parse(localStorage.getItem(RECENT_KEY) || '{}');
        const now = Date.now();
        const out = {};
        for (const k of Object.keys(raw)) {
          if (now - raw[k] < 86400000) out[k] = raw[k];
        }
        return out;
      } catch (_e) { return {}; }
    }
    function markTrackRecent(id) {
      if (!id) return;
      try {
        const m = getRecentMap();
        m[String(id)] = Date.now();
        const keys = Object.keys(m);
        if (keys.length > 400) {
          keys.sort((a, b) => m[a] - m[b]).slice(0, keys.length - 300).forEach(k => delete m[k]);
        }
        localStorage.setItem(RECENT_KEY, JSON.stringify(m));
      } catch (_e) {}
    }

    function fisherYates(arr) {
      const a = [...arr];
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = a[i]; a[i] = a[j]; a[j] = tmp;
      }
      return a;
    }

    function antiRepeatArrange(tracks) {
      const recent = getRecentMap();
      const fresh = [];
      const cooled = [];
      for (const t of tracks) {
        if (recent[String(t.id)]) cooled.push(t);
        else fresh.push(t);
      }
      const ordered = fisherYates(fresh).concat(fisherYates(cooled));
      // Anti-same-artist spacing pass
      for (let i = 1; i < ordered.length; i++) {
        const prevA = (ordered[i - 1].artist || '').toLowerCase();
        const curA = (ordered[i].artist || '').toLowerCase();
        if (prevA && curA && prevA === curA) {
          for (let j = i + 1; j < Math.min(ordered.length, i + 12); j++) {
            if ((ordered[j].artist || '').toLowerCase() !== prevA) {
              const tmp = ordered[i]; ordered[i] = ordered[j]; ordered[j] = tmp;
              break;
            }
          }
        }
      }
      return ordered;
    }

    // -----------------------------------------------------------------------
    // Smart Fisher-Yates Anti-Repeat Shuffle (Full Playlist up to 1000+ tracks)
    // -----------------------------------------------------------------------
    let smartShuffleEnabled = false;
    let shuffleQueue = [];
    let shuffleIdx = -1;
    let shuffleBuilding = false;
    let lastShufflePath = '';
    let shuffleBuildSeq = 0;

    function makeTrackStub(rawId) {
      const id = String(rawId);
      const cached = trackMap.get(id);
      if (cached) return cached;
      return {
        id,
        stub: true,
        title: 'Track #' + id,
        artist: 'SoundCloud',
        artwork: '',
        duration: 0,
        permalink: '',
        transcodings: [],
        blocked: false,
        directUrl: ''
      };
    }

    function spaceArtistsLocal(arr) {
      for (let i = 1; i < arr.length; i++) {
        const prevA = (arr[i - 1].artist || '').toLowerCase();
        const curA = (arr[i].artist || '').toLowerCase();
        if (prevA && curA && prevA !== 'soundcloud' && prevA === curA) {
          for (let j = i + 1; j < Math.min(arr.length, i + 12); j++) {
            const candA = (arr[j].artist || '').toLowerCase();
            if (candA && candA !== prevA) {
              const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
              break;
            }
          }
        }
      }
      return arr;
    }

    async function hydrateStubSlice(items, start, count) {
      const slice = items.slice(start, start + count);
      const needIds = [];
      const idxById = new Map();
      for (let i = 0; i < slice.length; i++) {
        const it = slice[i];
        if (it && (it.stub || !it.transcodings || !it.transcodings.length) && /^\d+$/.test(String(it.id))) {
          needIds.push(String(it.id));
          idxById.set(String(it.id), start + i);
        }
      }
      if (!needIds.length) return;
      try {
        const resp = await scApiGet('/tracks?ids=' + needIds.join(','));
        const arr = Array.isArray(resp) ? resp : ((resp && Array.isArray(resp.collection)) ? resp.collection : []);
        for (const raw of arr) {
          const nt = normalizeTrack(raw);
          if (!nt) continue;
          const idx = idxById.get(String(nt.id));
          if (typeof idx === 'number' && idx < items.length) {
            items[idx] = nt;
          }
        }
      } catch (_e) {}
    }

    function spawnBackgroundHydration(seq) {
      (async () => {
        for (let offset = 50; offset < shuffleQueue.length; offset += 50) {
          if (seq !== shuffleBuildSeq || !smartShuffleEnabled) return;
          await new Promise(r => setTimeout(r, 200));
          if (seq !== shuffleBuildSeq || !smartShuffleEnabled) return;
          await hydrateStubSlice(shuffleQueue, offset, 50);
          syncShuffleBadge();
        }
      })();
    }

    async function collectContextTracks() {
      const byId = new Map();
      const addNode = n => {
        if (!n || typeof n !== 'object') return;
        if (n.track && typeof n.track === 'object') n = n.track;
        if (n.origin && typeof n.origin === 'object') n = n.origin;
        if (n.id && !n.title && (!n.media || !n.media.transcodings)) {
          const idStr = String(n.id);
          if (!byId.has(idStr)) byId.set(idStr, makeTrackStub(idStr));
          return;
        }
        const nt = normalizeTrack(n);
        if (nt && !nt.blocked && !byId.has(nt.id)) {
          if (nt.transcodings.length || /^\d+$/.test(nt.id)) {
            byId.set(nt.id, nt);
          }
        }
      };

      const walk = (node, dp) => {
        if (!node || typeof node !== 'object' || dp > 4) return;
        if (Array.isArray(node)) {
          for (let i = 0; i < node.length; i++) walk(node[i], dp + 1);
          return;
        }
        if (node.tracks && Array.isArray(node.tracks)) {
          for (let i = 0; i < node.tracks.length; i++) addNode(node.tracks[i]);
        }
        if (node.kind === 'track' || (node.title && node.media)) addNode(node);
        if (node.track) walk(node.track, dp + 1);
        if (Array.isArray(node.collection)) walk(node.collection, dp + 1);
      };

      const path = location.pathname || '';
      const cid = await ensureClientId();
      if (cid) {
        try {
          if (/\/sets\//i.test(path)) {
            const cleanUrl = location.origin + path.replace(/\/+$/, '');
            const d = await scApiGet('/resolve?url=' + encodeURIComponent(cleanUrl));
            walk(d, 0);
          } else if (/^\/you\/likes\b/i.test(path)) {
            let nextUrl = '/me/likes/tracks?limit=200&linked_partitioning=1';
            let pages = 0;
            while (nextUrl && pages < 6 && byId.size < 1000) {
              pages++;
              const d = await scApiGet(nextUrl);
              walk(d, 0);
              nextUrl = d && d.next_href ? d.next_href : '';
            }
          } else if (/\/likes\b/i.test(path)) {
            const userPath = location.origin + path.replace(/\/likes.*$/i, '');
            const u = await scApiGet('/resolve?url=' + encodeURIComponent(userPath));
            if (u && u.id) {
              let nextUrl = '/users/' + u.id + '/likes?limit=200&linked_partitioning=1';
              let pages = 0;
              while (nextUrl && pages < 6 && byId.size < 1000) {
                pages++;
                const d = await scApiGet(nextUrl);
                walk(d, 0);
                nextUrl = d && d.next_href ? d.next_href : '';
              }
            }
          } else if (path.includes('/feed') || path.includes('/stream')) {
            let nextUrl = '/stream?limit=100&linked_partitioning=1';
            let pages = 0;
            while (nextUrl && pages < 5 && byId.size < 500) {
              pages++;
              const d = await scApiGet(nextUrl);
              walk(d, 0);
              nextUrl = d && d.next_href ? d.next_href : '';
            }
          } else if (path.includes('/discover')) {
            const d = await scApiGet('/mixed-selections?limit=25');
            walk(d, 0);
          } else if (/^\/[^/]+(?:\/(tracks|popular-tracks))?\/?$/i.test(path) && !/^\/(?:search|charts|you|settings|upload|notifications|messages)\b/i.test(path)) {
            const userPath = location.origin + '/' + path.split('/').filter(Boolean)[0];
            const resObj = await scApiGet('/resolve?url=' + encodeURIComponent(location.origin + path.replace(/\/+$/, '')));
            walk(resObj, 0);
            if (resObj && resObj.kind === 'user' && resObj.id) {
              let nextUrl = '/users/' + resObj.id + '/tracks?limit=200&linked_partitioning=1';
              let pages = 0;
              while (nextUrl && pages < 5 && byId.size < 1000) {
                pages++;
                const d = await scApiGet(nextUrl);
                walk(d, 0);
                nextUrl = d && d.next_href ? d.next_href : '';
              }
            } else if (userPath && byId.size < 20) {
              const u = await scApiGet('/resolve?url=' + encodeURIComponent(userPath));
              if (u && u.id) {
                const d = await scApiGet('/users/' + u.id + '/tracks?limit=200&linked_partitioning=1');
                walk(d, 0);
              }
            }
          }
        } catch (_e) {}
      }

      const isPlaylistPage = /\/sets\//i.test(path);
      if (byId.size === 0 && !isPlaylistPage) {
        for (const col of recentCollections) {
          for (const t of col.tracks) {
            if (t && !t.blocked && t.transcodings && t.transcodings.length && !byId.has(t.id)) {
              byId.set(t.id, t);
            }
          }
          if (byId.size >= 400) break;
        }
      }
      // Strictly use current page/playlist tracks; never pull random Wave tracks from global trackMap.
      return Array.from(byId.values()).slice(0, 1000);
    }

    async function rebuildSmartQueue() {
      if (shuffleBuilding) return shuffleQueue;
      shuffleBuilding = true;
      const mySeq = ++shuffleBuildSeq;
      lastShufflePath = location.pathname || '';
      try {
        const pool = await collectContextTracks();
        const ordered = antiRepeatArrange(pool);
        await hydrateStubSlice(ordered, 0, 50);
        const firstSlice = ordered.slice(0, 50).filter(t => t && !t.blocked);
        spaceArtistsLocal(firstSlice);
        shuffleQueue = firstSlice.concat(ordered.slice(50));
        shuffleIdx = -1;
        engineState.queueCount = shuffleQueue.length;
        syncShuffleBadge();
        if (shuffleQueue.length > 50) {
          spawnBackgroundHydration(mySeq);
        }
      } finally {
        shuffleBuilding = false;
      }
      return shuffleQueue;
    }

    async function smartNext() {
      const curPath = location.pathname || '';
      if (!shuffleQueue.length || shuffleIdx + 1 >= shuffleQueue.length || (curPath !== lastShufflePath && /\/(?:sets|likes|tracks)\b/i.test(curPath))) {
        await rebuildSmartQueue();
      }
      if (!shuffleQueue.length) return false;
      for (let tries = 0; tries < 6 && shuffleQueue.length; tries++) {
        shuffleIdx = (shuffleIdx + 1) % shuffleQueue.length;
        const cand = shuffleQueue[shuffleIdx];
        if (!cand || cand.blocked) continue;
        const ok = await playEngineTrack(cand, 'shuffle');
        if (ok) {
          syncShuffleBadge();
          return true;
        }
      }
      return false;
    }

    function smartPrev() {
      if (!shuffleQueue.length) return false;
      shuffleIdx = shuffleIdx > 0 ? shuffleIdx - 1 : shuffleQueue.length - 1;
      playEngineTrack(shuffleQueue[shuffleIdx], 'shuffle');
      syncShuffleBadge();
      return true;
    }

    let bypassNextHook = false;
    let bypassPrevHook = false;

    function stopEngineAudioClean() {
      if (engineState.active) {
        markInternalPause(600);
        cleanupHlsAndMse();
        const au = getEngineAudio();
        try { au.pause(); au.removeAttribute('src'); au.load(); } catch (_e) {}
        engineState.active = false;
        engineState.mode = 'idle';
        engineState.playing = false;
        try { if (navigator.mediaSession) navigator.mediaSession.playbackState = 'none'; } catch (_e) {}
        updateWavePlayerUi();
        syncNativePlayerBar();
        pushState(true);
      }
    }

    function clickNativeNext() {
      const b = document.querySelector('.skipControl__next, .playControls__next, button[aria-label*="Next" i]');
      if (!b) return false;
      bypassNextHook = true;
      try { b.click(); } finally { setTimeout(() => { bypassNextHook = false; }, 0); }
      return true;
    }

    function clickNativePrev() {
      const b = document.querySelector('.skipControl__previous, .playControls__prev, button[aria-label*="Previous" i]');
      if (!b) return false;
      bypassPrevHook = true;
      try { b.click(); } finally { setTimeout(() => { bypassPrevHook = false; }, 0); }
      return true;
    }

    function syncShuffleBadge() {
      const btn = document.getElementById('aw-smart-badge');
      if (btn) {
        btn.classList.toggle('on', smartShuffleEnabled);
        const lbl = btn.querySelector('span:last-child');
        if (lbl) {
          lbl.textContent = (smartShuffleEnabled && shuffleQueue.length)
            ? ('Smart Shuffle (' + shuffleQueue.length + ')')
            : 'Smart Shuffle';
        }
        btn.title = smartShuffleEnabled
          ? ('Smart Shuffle (Fisher-Yates Anti-Repeat ON • ' + shuffleQueue.length + ' треков)')
          : 'Включить Smart Fisher-Yates Shuffle';
      }
      engineState.shuffleEnabled = smartShuffleEnabled;
    }

    function ensureShuffleUi() {
      const old = document.getElementById('aw-shuffle-btn');
      if (old) old.remove();
      return;
      const els = document.querySelector('.playControls__elements');
      if (!els) return;
      if (engineState.active) syncNativePlayerBar();
      const nativeShuf = els.querySelector('.shuffleControl');
      if (nativeShuf && !nativeShuf.__awShufHooked) {
        nativeShuf.__awShufHooked = true;
        nativeShuf.addEventListener('click', () => {
          setTimeout(() => {
            const on = nativeShuf.classList.contains('m-shuffling');
            smartShuffleEnabled = on;
            try { localStorage.setItem('aw_smart_shuffle', on ? '1' : '0'); } catch (_e) {}
            if (on) rebuildSmartQueue();
            syncShuffleBadge();
          }, 60);
        });
      }
      if (!document.getElementById('aw-smart-badge')) {
        const b = document.createElement('button');
        b.id = 'aw-smart-badge';
        b.type = 'button';
        b.innerHTML = '<span class="aw-dot"></span><span>Smart Shuffle</span>';
        b.onclick = e => {
          e.stopPropagation();
          window.__scSmartShuffle.toggle();
        };
        const directAnchor = els.querySelector('.playControls__repeat, .playControls__shuffle');
        if (directAnchor && directAnchor.parentNode === els) {
          els.insertBefore(b, directAnchor.nextSibling);
        } else if (nativeShuf && nativeShuf.parentNode === els) {
          els.insertBefore(b, nativeShuf.nextSibling);
        } else {
          els.appendChild(b);
        }
      }
      syncShuffleBadge();

      const volSlider = els.querySelector('.volume__sliderWrapper');
      if (volSlider && !volSlider.__awVolHooked) {
        volSlider.__awVolHooked = true;
        volSlider.addEventListener('pointerup', () => {
          setTimeout(() => syncVolumeFromNativeDom(), 40);
        });
      }

      const playBtn = els.querySelector('.playControls__play, .playControl');
      if (playBtn && !playBtn.__awPlayHooked) {
        playBtn.__awPlayHooked = true;
        playBtn.addEventListener('click', e => {
          if (bypassPlayHook || !engineState.active) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          const au = getEngineAudio();
          if (au.paused) au.play(); else au.pause();
          syncNativePlayerBar();
        }, true);
      }

      const tlWrap = els.querySelector('.playbackTimeline__progressWrapper');
      if (tlWrap && !tlWrap.__awSeekHooked) {
        tlWrap.__awSeekHooked = true;
        tlWrap.addEventListener('click', e => {
          if (!engineState.active || !(engineState.dur > 0)) return;
          const rect = tlWrap.getBoundingClientRect();
          if (!rect || rect.width <= 0) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          const frac = Math.max(0, Math.min(0.999, (e.clientX - rect.left) / rect.width));
          const au = getEngineAudio();
          au.currentTime = frac * engineState.dur;
          engineState.pos = au.currentTime;
          syncNativePlayerBar();
        }, true);
      }

      const nextBtn = els.querySelector('.skipControl__next');
      if (nextBtn && !nextBtn.__awNextHooked) {
        nextBtn.__awNextHooked = true;
        nextBtn.addEventListener('click', e => {
          if (bypassNextHook) return;
          if (engineState.active && engineState.mode === 'wave') {
            e.preventDefault();
            e.stopImmediatePropagation();
            waveNext(true).then(ok => {
              if (!ok) {
                stopEngineAudioClean();
                clickNativeNext();
              }
            });
          } else if (smartShuffleEnabled) {
            e.preventDefault();
            e.stopImmediatePropagation();
            smartNext().then(ok => {
              if (!ok) {
                stopEngineAudioClean();
                clickNativeNext();
              }
            });
          }
        }, true);
      }
      const prevBtn = els.querySelector('.skipControl__previous');
      if (prevBtn && !prevBtn.__awPrevHooked) {
        prevBtn.__awPrevHooked = true;
        prevBtn.addEventListener('click', e => {
          if (bypassPrevHook) return;
          if (engineState.active && engineState.mode === 'wave') {
            e.preventDefault();
            e.stopImmediatePropagation();
            if (!wavePrev()) {
              stopEngineAudioClean();
              clickNativePrev();
            }
          } else if (smartShuffleEnabled && engineState.active) {
            e.preventDefault();
            e.stopImmediatePropagation();
            if (!smartPrev()) {
              stopEngineAudioClean();
              clickNativePrev();
            }
          }
        }, true);
      }
    }

    window.__scSmartShuffle = {
      isEnabled: () => smartShuffleEnabled,
      toggle(force) {
        smartShuffleEnabled = typeof force === 'boolean' ? force : !smartShuffleEnabled;
        try { localStorage.setItem('aw_smart_shuffle', smartShuffleEnabled ? '1' : '0'); } catch (_e) {}
        if (smartShuffleEnabled) rebuildSmartQueue();
        syncShuffleBadge();
        return smartShuffleEnabled;
      },
      next: smartNext,
      prev: smartPrev,
      rebuild: rebuildSmartQueue,
      getQueue: () => shuffleQueue.slice(Math.max(0, shuffleIdx), Math.max(0, shuffleIdx) + 30).map((t, i) => ({
        index: Math.max(0, shuffleIdx) + i,
        id: t.id,
        title: t.title,
        artist: t.artist,
        artwork: t.artwork,
        duration: t.duration,
        active: (Math.max(0, shuffleIdx) + i) === shuffleIdx && engineState.active
      })),
      playAt(idx) {
        if (idx >= 0 && idx < shuffleQueue.length) {
          shuffleIdx = idx;
          return playEngineTrack(shuffleQueue[idx], 'shuffle');
        }
        return Promise.resolve(false);
      }
    };

    // -----------------------------------------------------------------------
    // Geo-Block Card Unlocker
    // -----------------------------------------------------------------------
    function extractCardMeta(card) {
      let title = '';
      let artist = '';
      if (card && card.querySelector) {
        const tEl = card.querySelector('.soundTitle__title, .trackItem__trackTitle, .compactTrackListItem__trackTitle, .playableTile__mainHeading, .audibleTile__mainHeading, h1');
        const aEl = card.querySelector('.soundTitle__username, .trackItem__username, .compactTrackListItem__userName, .playableTile__usernameHeading, .audibleTile__usernameHeading');
        if (tEl) title = (tEl.textContent || '').trim();
        if (aEl) artist = (aEl.textContent || '').trim();
      }
      if (!title) {
        const heroT = document.querySelector('.fullHero h1, .listenEngagement h1, .soundTitle__title span');
        const heroA = document.querySelector('.fullHero .soundTitle__username, .listenEngagement .soundTitle__username');
        if (heroT) title = (heroT.textContent || '').trim();
        if (heroA && !artist) artist = (heroA.textContent || '').trim();
      }
      if (!title && blockedTracks.size) {
        for (const bt of blockedTracks.values()) {
          if (bt && bt.title) { title = bt.title; artist = artist || bt.artist || ''; break; }
        }
      }
      if (!title && document.title && !/^SoundCloud$/i.test(document.title.trim())) {
        const rawT = document.title.replace(/\s*\|\s*Listen online.*$/i, '').replace(/\s*on SoundCloud$/i, '').trim();
        if (rawT) {
          const parts = rawT.split(/\s+by\s+|\s+[—-]\s+/i);
          title = parts[0].trim();
          if (parts.length > 1 && !artist) artist = parts[1].trim();
        }
      }
      if (!title) {
        const segs = (location.pathname || '').split('/').filter(Boolean);
        if (segs.length >= 2 && segs[1] !== 'sets') {
          title = segs[1].replace(/[-_]+/g, ' ').trim();
          if (!artist) artist = segs[0].replace(/[-_]+/g, ' ').trim();
        }
      }
      return { title, artist };
    }

    async function requestGeoUnlockPlay(meta, btn) {
      if (!meta || !meta.title) return;
      if (btn) {
        btn.classList.add('loading');
        btn.textContent = 'Разблокировка…';
      }
      const cid = await ensureClientId();
      const id = ++unblockReqSeq;
      pendingUnblocks.set(id, { btn, meta });
      window.ipc && window.ipc.postMessage(JSON.stringify({ type: 'autoUnlockRegion' }));
      window.ipc && window.ipc.postMessage(JSON.stringify({
        type: 'searchUnblockedTrack',
        id,
        artist: meta.artist || '',
        title: meta.title || '',
        client_id: cid || ''
      }));
    }

    window.__scRegionStatus = function (st) {
      if (!st || !st.ok) return;
      if (st.country) {
        lastRegionCountry = st.unrestricted ? (st.country + ' ★') : st.country;
        engineState.region = lastRegionCountry;
      }
      try {
        window.dispatchEvent(new CustomEvent('aurawave-region-updated', { detail: st }));
      } catch (_e) {}
    };

    window.__scUnblockResult = async function (res) {
      if (!res) return;
      const pending = pendingUnblocks.get(res.requestId);
      if (pending) pendingUnblocks.delete(res.requestId);
      const btn = pending && pending.btn;

      let played = false;
      if (res.found && res.transcodingUrl) {
        const rawDur = Number(res.duration) || 0;
        const durMs = rawDur > 0 && rawDur < 3600 ? (rawDur * 1000) : rawDur;
        played = await playEngineTrack({
          id: 'unblock-' + res.requestId,
          title: res.title || (pending && pending.meta.title) || 'Unlocked Track',
          artist: res.artist || (pending && pending.meta.artist) || 'SoundCloud',
          artwork: res.artwork || '',
          duration: durMs,
          permalink: res.permalink || '',
          directUrl: res.transcodingUrl,
          transcodings: []
        }, 'unblocked');
      }

      if (!played && pending && pending.meta) {
        const cid = await ensureClientId();
        if (cid) {
          // Fallback client-side mirror search
          try {
            const q = encodeURIComponent((pending.meta.artist + ' ' + pending.meta.title).trim());
            const d = await scApiGet('/search/tracks?q=' + q + '&limit=12');
            const items = (d && d.collection) || [];
            for (const it of items) {
              const nt = normalizeTrack(it);
              if (nt && !nt.blocked && nt.transcodings.length) {
                played = await playEngineTrack(nt, 'unblocked');
                if (played) break;
              }
            }
          } catch (_e) {}
        }
      }

      if (btn) {
        btn.classList.remove('loading');
        btn.textContent = played ? '▶ Играет (Все регионы)' : '▶ Слушать (Все регионы)';
      }
      if (played) {
        try {
          window.dispatchEvent(new CustomEvent('aurawave-unblock-played', {
            detail: { title: engineState.title, artist: engineState.artist, art: engineState.art, region: lastRegionCountry }
          }));
        } catch (_e) {}
      }
    };

    function ensurePageUnlockFab(show, meta, btnRef) {
      let fab = document.getElementById('aw-page-unlock-fab');
      if (!show) {
        if (fab) fab.classList.remove('on');
        return;
      }
      if (!fab) {
        fab = document.createElement('button');
        fab.id = 'aw-page-unlock-fab';
        fab.type = 'button';
        fab.textContent = '🌐 Слушать трек из другого региона';
        (document.body || document.documentElement).appendChild(fab);
      }
      fab.classList.add('on');
      fab.onclick = e => {
        e.preventDefault();
        e.stopPropagation();
        requestGeoUnlockPlay(meta || extractCardMeta(document), fab);
      };
    }

    function scanGeoBlockedCards() {
      const re = /not available in|недоступен в вашей стране|unavailable in your country|not available in russian|track is not available|blocked in your country|geo.?block/i;
      const candidates = document.querySelectorAll('.sound, .trackItem, .playableTile, .audibleTile, .soundList__item, .listenEngagement, .fullHero, .blockedTrackMessage');
      let anyBlockedOnPage = blockedTracks.size > 0;
      let firstBlockedMeta = null;
      for (let i = 0; i < candidates.length; i++) {
        const card = candidates[i];
        if (card.dataset.awUnlockBound === '1') {
          anyBlockedOnPage = true;
          continue;
        }
        const hasGeoEl = card.classList.contains('blockedTrackMessage') || card.querySelector('.sc-geoblock, .sound__unavailable, .trackItem__unavailable, .blockedTrackMessage, .playButton.disabled, .sc-button-play.sc-button-disabled');
        let txt = '';
        let isBlocked = !!hasGeoEl;
        if (!isBlocked) {
          txt = card.textContent || '';
          isBlocked = re.test(txt);
        }
        let meta = null;
        if (!isBlocked && blockedTracks.size > 0) {
          meta = extractCardMeta(card);
          isBlocked = !!(meta.title && blockedTracks.has(meta.title.toLowerCase()));
        }
        if (isBlocked) {
          if (!meta) meta = extractCardMeta(card);
          anyBlockedOnPage = true;
          if (!firstBlockedMeta && meta.title) firstBlockedMeta = meta;
          card.dataset.awUnlockBound = '1';
          card.classList.add('aw-unlock-wrap');
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'aw-unlock-btn' + (card.classList.contains('playableTile') || card.classList.contains('audibleTile') ? ' aw-unlock-overlay' : '');
          btn.textContent = '▶ Слушать (Все регионы)';
          btn.addEventListener('pointerdown', e => e.stopPropagation(), true);
          btn.addEventListener('click', e => {
            e.preventDefault();
            e.stopImmediatePropagation();
            requestGeoUnlockPlay(extractCardMeta(card), btn);
          }, true);
          const targetHost = card.querySelector('.sound__waveform, .playableTile__artwork, .audibleTile__artwork, .fullHero__artwork, .blockedTrackMessage') || card;
          if (targetHost !== card) {
            targetHost.classList.add('aw-unlock-wrap');
            targetHost.style.position = 'relative';
          }
          targetHost.appendChild(btn);

          const disabledPlay = card.querySelector('.playButton.disabled, .sc-button-play.sc-button-disabled');
          if (disabledPlay && !disabledPlay.__awUnlockHooked) {
            disabledPlay.__awUnlockHooked = true;
            disabledPlay.addEventListener('click', e => {
              e.preventDefault();
              e.stopImmediatePropagation();
              requestGeoUnlockPlay(extractCardMeta(card), btn);
            }, true);
          }
        }
      }
      ensurePageUnlockFab(anyBlockedOnPage, firstBlockedMeta);
    }

    if (!window.__awGeoClickCapture) {
      window.__awGeoClickCapture = true;
      document.addEventListener('click', e => {
        const tgt = e.target;
        if (!tgt) return;
        const ub = tgt.closest('.aw-unlock-btn');
        if (ub) {
          e.preventDefault();
          e.stopImmediatePropagation();
          const card = ub.closest('.sound, .trackItem, .playableTile, .audibleTile, .soundList__item, .listenEngagement, .fullHero') || document;
          requestGeoUnlockPlay(extractCardMeta(card), ub);
          return;
        }
        const dis = tgt.closest('.playButton.disabled, .sc-button-play.sc-button-disabled, .blockedTrackMessage');
        if (dis) {
          e.preventDefault();
          e.stopImmediatePropagation();
          const card = dis.closest('.sound, .trackItem, .playableTile, .audibleTile, .soundList__item, .listenEngagement, .fullHero') || document;
          const btn = card.querySelector('.aw-unlock-btn') || document.getElementById('aw-page-unlock-fab');
          requestGeoUnlockPlay(extractCardMeta(card), btn);
        }
      }, true);
    }

    window.addEventListener('aurawave-geoblock', e => {
      const d = (e && e.detail) || {};
      if (d.title) {
        blockedTracks.set(d.title.toLowerCase(), d);
      }
      setTimeout(scanGeoBlockedCards, 180);
    });

    // -----------------------------------------------------------------------
    // "Моя волна" (Yandex Music Style)
    // -----------------------------------------------------------------------
    const WAVE_FILTERS = {
      mood: [
        { label: 'Любое', query: '' },
        { label: 'Бодрое', query: 'electronic phonk energetic bass' },
        { label: 'Весёлое', query: 'dance pop upbeat summer' },
        { label: 'Спокойное', query: 'chill lo-fi ambient relax' },
        { label: 'Грустное', query: 'sad emotional indie acoustic' }
      ],
      char: [
        { label: 'Любимое', mode: 'likes' },
        { label: 'Незнакомое', mode: 'discovery' },
        { label: 'Популярное', mode: 'charts' },
        { label: 'Новое', mode: 'fresh' }
      ],
      lang: [
        { label: 'Любой', query: '' },
        { label: 'Русский', query: 'russian rap pop инди русский' },
        { label: 'Иностранный', query: 'english hip hop synthwave' }
      ],
      act: [
        { label: 'Любое', query: '' },
        { label: 'Для тренировок', query: 'workout gym phonk drum and bass' },
        { label: 'В дороге', query: 'synthwave driving house road' },
        { label: 'Для работы', query: 'lofi focus instrumental beats' },
        { label: 'Ночь', query: 'nightwave dark ambient deep house' },
        { label: 'Вечеринка', query: 'party club edm trap' }
      ]
    };

    const likedSet = new Set();
    const dislikedArtists = new Set();
    const dislikedIds = new Set();
    try {
      const dl = JSON.parse(localStorage.getItem('aw_wave_disliked') || '[]');
      if (Array.isArray(dl)) dl.forEach(x => dislikedArtists.add(String(x).toLowerCase()));
    } catch (_e) {}

    function isTrackLiked(t) {
      return !!(t && t.id && likedSet.has(String(t.id)));
    }

    let waveQueue = [];
    let waveHistory = [];
    let waveCursor = -1;
    let waveOrbRaf = 0;
    let wavePhase = 0;

    function buildWaveModal() {
      if (document.getElementById('aw-wave-modal')) return;
      const modal = document.createElement('div');
      modal.id = 'aw-wave-modal';
      modal.setAttribute('translate', 'no');
      modal.className = 'notranslate';
      modal.innerHTML = `
        <div id="aw-wave-card">
          <div class="aw-w-top">
            <div class="aw-w-brand">
              <span>Моя волна</span>
              <span class="aw-w-pill">AuraWave AI Radio</span>
            </div>
            <button id="aw-wave-close" class="aw-w-close" type="button" title="Закрыть">✕</button>
          </div>
          <div class="aw-w-hero">
            <div class="aw-orb-wrap">
              <canvas id="aw-wave-orb" width="408" height="408"></canvas>
              <button id="aw-orb-play" class="paused" type="button" title="Запустить / Пауза">▶</button>
            </div>
            <div class="aw-w-info">
              <div class="aw-w-now-row">
                <img id="aw-wave-art" alt="" />
                <div class="aw-w-titles">
                  <div id="aw-wave-title">Нажмите ▶ чтобы настроить волну</div>
                  <div id="aw-wave-artist">Персональный бесконечный поток SoundCloud</div>
                </div>
              </div>
              <div id="aw-wave-status">Готово к запуску • Адаптивный подбор</div>
              <div id="aw-wave-prog" class="aw-w-prog"><div id="aw-wave-prog-fill"></div></div>
              <div class="aw-w-times"><span id="aw-wave-tcur">0:00</span><span id="aw-wave-tdur">0:00</span></div>
              <div class="aw-w-actions">
                <button id="aw-wave-like" class="aw-w-btn" type="button">♥ Нравится</button>
                <button id="aw-wave-dislike" class="aw-w-btn" type="button">✕ Не моё</button>
                <button id="aw-wave-next" class="aw-w-btn pri" type="button">⏭ Следующий</button>
                <button id="aw-wave-lyrics" class="aw-w-btn" type="button">♫ Текст</button>
                <button id="aw-wave-stop" class="aw-w-btn" type="button" title="Остановить Мою волну">⏹ Стоп</button>
              </div>
            </div>
          </div>
          <div id="aw-wave-filters" class="aw-w-filters"></div>
        </div>
      `;
      (document.body || document.documentElement).appendChild(modal);

      modal.addEventListener('click', e => {
        if (e.target === modal) closeMyWave();
      });
      document.getElementById('aw-wave-close').onclick = closeMyWave;
      document.getElementById('aw-orb-play').onclick = toggleWavePlay;
      document.getElementById('aw-wave-orb').onclick = toggleWavePlay;
      document.getElementById('aw-wave-next').onclick = () => waveNext(true);
      document.getElementById('aw-wave-dislike').onclick = () => waveDislike();
      document.getElementById('aw-wave-like').onclick = () => waveToggleLike();
      document.getElementById('aw-wave-lyrics').onclick = () => {
        closeMyWave();
        if (window.__scLyricsOpenPage) window.__scLyricsOpenPage();
      };
      document.getElementById('aw-wave-stop').onclick = () => {
        if (window.__scSmartEngine && window.__scSmartEngine.stopWave) {
          window.__scSmartEngine.stopWave();
        } else {
          stopEngineAudioClean();
          closeMyWave();
        }
      };
      document.getElementById('aw-wave-prog').onclick = e => {
        const au = getEngineAudio();
        if (!(engineState.active && engineState.dur > 0)) return;
        const r = e.currentTarget.getBoundingClientRect();
        if (r.width > 0) au.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * engineState.dur;
      };

      renderWaveFilterChips();
    }

    function renderWaveFilterChips() {
      const host = document.getElementById('aw-wave-filters');
      if (!host) return;
      const rows = [
        { key: 'mood', label: 'Настроение', opts: WAVE_FILTERS.mood },
        { key: 'char', label: 'Характер', opts: WAVE_FILTERS.char },
        { key: 'lang', label: 'Язык', opts: WAVE_FILTERS.lang },
        { key: 'act', label: 'Занятие', opts: WAVE_FILTERS.act }
      ];
      host.innerHTML = '';
      for (const row of rows) {
        const rEl = document.createElement('div');
        rEl.className = 'aw-w-frow';
        const lEl = document.createElement('span');
        lEl.className = 'aw-w-flbl';
        lEl.textContent = row.label;
        rEl.appendChild(lEl);
        const chipsEl = document.createElement('div');
        chipsEl.className = 'aw-w-chips';
        for (const opt of row.opts) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'aw-w-chip' + (engineState.waveFilters[row.key] === opt.label ? ' on' : '');
          b.textContent = opt.label;
          b.onclick = () => {
            engineState.waveFilters[row.key] = opt.label;
            renderWaveFilterChips();
            waveQueue = [];
            if (engineState.active && engineState.mode === 'wave') {
              waveNext(true);
            }
          };
          chipsEl.appendChild(b);
        }
        rEl.appendChild(chipsEl);
        host.appendChild(rEl);
      }
    }

    function fmtMmSs(s) {
      const sec = Math.max(0, Math.floor(s || 0));
      return Math.floor(sec / 60) + ':' + (sec % 60 < 10 ? '0' : '') + (sec % 60);
    }

    function updateWavePlayerUi() {
      const orbBtn = document.getElementById('aw-orb-play');
      const ttl = document.getElementById('aw-wave-title');
      const artEl = document.getElementById('aw-wave-art');
      const artistEl = document.getElementById('aw-wave-artist');
      const fill = document.getElementById('aw-wave-prog-fill');
      const tcur = document.getElementById('aw-wave-tcur');
      const tdur = document.getElementById('aw-wave-tdur');
      const likeBtn = document.getElementById('aw-wave-like');
      if (!orbBtn) return;

      const activeWave = engineState.active;
      const isPlaying = !!(activeWave && engineState.playing);
      orbBtn.textContent = isPlaying ? '❚❚' : '▶';
      orbBtn.classList.toggle('paused', !isPlaying);
      if (activeWave) {
        ttl.textContent = engineState.title || 'Моя волна';
        artistEl.textContent = engineState.artist || 'SoundCloud';
        if (engineState.art) {
          artEl.src = engineState.art;
          artEl.style.visibility = 'visible';
        } else {
          artEl.removeAttribute('src');
        }
        const pct = engineState.dur > 0 ? Math.min(100, (engineState.pos / engineState.dur) * 100) : 0;
        fill.style.width = pct.toFixed(1) + '%';
        tcur.textContent = fmtMmSs(engineState.pos);
        tdur.textContent = fmtMmSs(engineState.dur);
      } else {
        artEl.removeAttribute('src');
      }
      if (likeBtn) likeBtn.classList.toggle('liked', !!engineState.liked);
    }

    function resolveRgbTriplet(cs) {
      const rawRgb = (cs.getPropertyValue('--sc-accent-rgb') || '').trim();
      const rgbParts = rawRgb.match(/\d+/g);
      if (rgbParts && rgbParts.length >= 3) {
        return rgbParts.slice(0, 3).join(',');
      }
      const rawAccent = (cs.getPropertyValue('--sc-accent') || '').trim();
      const fnParts = rawAccent.match(/\d+/g);
      if (rawAccent.startsWith('rgb') && fnParts && fnParts.length >= 3) {
        return fnParts.slice(0, 3).join(',');
      }
      const hex = rawAccent.match(/^#?([0-9a-f]{6})$/i);
      if (hex) {
        const n = parseInt(hex[1], 16);
        return ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255);
      }
      return '168,85,247';
    }

    function drawWaveOrb() {
      waveOrbRaf = 0;
      const modal = document.getElementById('aw-wave-modal');
      const canvas = document.getElementById('aw-wave-orb');
      if (!modal || !modal.classList.contains('on') || !canvas) return;
      const ctx = canvas.getContext('2d');
      const w = canvas.width, h = canvas.height;
      const cx = w / 2, cy = h / 2;
      ctx.clearRect(0, 0, w, h);

      const cs = getComputedStyle(document.documentElement);
      const accentRgb = resolveRgbTriplet(cs);
      const mood = engineState.waveFilters.mood;
      const secRgb = mood === 'Бодрое' ? '255,77,109'
        : mood === 'Весёлое' ? '251,191,36'
        : mood === 'Спокойное' ? '34,211,238'
        : mood === 'Грустное' ? '99,102,241'
        : '236,72,153';

      const playingNow = engineState.active && engineState.playing;
      wavePhase += playingNow ? 0.042 : 0.015;
      const energy = playingNow ? (1.0 + 0.14 * Math.sin(wavePhase * 2.3)) : 0.88;

      // Ambient outer glow
      const glow = ctx.createRadialGradient(cx, cy, 34, cx, cy, w * 0.48);
      glow.addColorStop(0, 'rgba(' + accentRgb + ',0.44)');
      glow.addColorStop(0.55, 'rgba(' + secRgb + ',0.18)');
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, w * 0.48, 0, Math.PI * 2);
      ctx.fill();

      // Swirling layered organic ribbons
      for (let layer = 0; layer < 4; layer++) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(wavePhase * (layer % 2 === 0 ? 0.45 : -0.35) + layer * 0.9);
        ctx.beginPath();
        const baseR = (w * 0.25 - layer * 9) * energy;
        const pts = 54;
        for (let i = 0; i <= pts; i++) {
          const ang = (i / pts) * Math.PI * 2;
          const ripple = Math.sin(ang * (3 + layer) + wavePhase * (2.2 + layer * 0.4)) * (8 + layer * 2.8);
          const r = baseR + ripple;
          const x = Math.cos(ang) * r;
          const y = Math.sin(ang) * r;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        const g = ctx.createLinearGradient(-baseR, -baseR, baseR, baseR);
        g.addColorStop(0, 'rgba(' + accentRgb + ',' + (layer === 0 ? '0.82' : '0.52') + ')');
        g.addColorStop(0.5, 'rgba(' + secRgb + ',0.68)');
        g.addColorStop(1, 'rgba(34,211,238,0.55)');
        ctx.fillStyle = 'rgba(' + accentRgb + ',' + (0.20 - layer * 0.035).toFixed(3) + ')';
        ctx.fill();
        ctx.strokeStyle = g;
        ctx.lineWidth = layer === 0 ? 3.5 : 2.2;
        ctx.stroke();
        ctx.restore();
      }

      // Soft inner core highlight around the play button
      const core = ctx.createRadialGradient(cx, cy, 12, cx, cy, 68);
      core.addColorStop(0, 'rgba(' + secRgb + ',0.32)');
      core.addColorStop(0.65, 'rgba(' + accentRgb + ',0.16)');
      core.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(cx, cy, 68, 0, Math.PI * 2);
      ctx.fill();

      waveOrbRaf = requestAnimationFrame(drawWaveOrb);
    }

    async function fetchWaveCandidates() {
      const f = engineState.waveFilters;
      const stEl = document.getElementById('aw-wave-status');
      if (stEl) stEl.textContent = 'Поиск треков: ' + ([f.mood, f.char, f.lang, f.act].filter(x => x !== 'Любое' && x !== 'Любой').join(' · ') || 'Авто-поток') + '…';

      const pool = [];
      const seen = new Set();
      const pushTracks = arr => {
        if (!Array.isArray(arr)) return;
        for (const raw of arr) {
          const nt = normalizeTrack(raw);
          if (!nt || nt.blocked || !nt.transcodings.length) continue;
          if (dislikedIds.has(nt.id) || (nt.artist && dislikedArtists.has(nt.artist.toLowerCase()))) continue;
          if (!seen.has(nt.id)) {
            seen.add(nt.id);
            pool.push(nt);
          }
        }
      };

      const cid = await ensureClientId();
      const tok = oauthToken || getOAuthFromCookie();
      const queries = [];
      const mObj = WAVE_FILTERS.mood.find(x => x.label === f.mood);
      const lObj = WAVE_FILTERS.lang.find(x => x.label === f.lang);
      const aObj = WAVE_FILTERS.act.find(x => x.label === f.act);
      const tagStr = [mObj && mObj.query, lObj && lObj.query, aObj && aObj.query].filter(Boolean).join(' ').trim();
      if (tagStr) queries.push(tagStr);

      let seedId = (engineState.id && !String(engineState.id).startsWith('unblock-')) ? String(engineState.id) : '';
      if (!seedId && cid) {
        const curMeta = getTrackState();
        if (curMeta.trackUrl && curMeta.trackUrl.includes('soundcloud.com/') && !curMeta.trackUrl.includes('/discover')) {
          try {
            const res = await scApiGet('/resolve?url=' + encodeURIComponent(curMeta.trackUrl.split('?')[0]));
            if (res && res.id) seedId = String(res.id);
          } catch (_e) {}
        }
      }
      if (!seedId && trackMap.size) {
        for (const t of trackMap.values()) {
          if (/^\d+$/.test(String(t.id))) { seedId = String(t.id); break; }
        }
      }

      const tasks = [];
      if (cid) {
        if (f.char === 'Любимое' && tok) {
          tasks.push(scApiGet('/me/likes/tracks?limit=50').then(d => pushTracks(d.collection)).catch(() => {}));
          tasks.push(scApiGet('/me/play-history/tracks?limit=30').then(d => pushTracks(d.collection)).catch(() => {}));
        }
        if (f.char === 'Популярное' || !tok || f.char === 'Любимое') {
          tasks.push(scApiGet('/charts?kind=top&genre=soundcloud%3Agenres%3Aall-music&limit=40').then(d => pushTracks(d.collection)).catch(() => {}));
        }
        if (f.char === 'Новое') {
          tasks.push(scApiGet('/charts?kind=trending&genre=soundcloud%3Agenres%3Aall-music&limit=40').then(d => pushTracks(d.collection)).catch(() => {}));
        }
        if (seedId) {
          tasks.push(scApiGet('/tracks/' + encodeURIComponent(seedId) + '/related?limit=30').then(d => pushTracks(d.collection)).catch(() => {}));
        }
        if (queries.length) {
          tasks.push(scApiGet('/search/tracks?q=' + encodeURIComponent(queries[0]) + '&limit=40').then(d => pushTracks(d.collection)).catch(() => {}));
        } else {
          tasks.push(scApiGet('/search/tracks?q=' + encodeURIComponent('electronic indie hiphop phonk') + '&limit=30').then(d => pushTracks(d.collection)).catch(() => {}));
        }
      }
      await Promise.all(tasks);

      if (pool.length < 15) {
        pushTracks(Array.from(trackMap.values()));
      }
      waveQueue = antiRepeatArrange(pool);
      engineState.queueCount = waveQueue.length;
      if (stEl) {
        stEl.textContent = waveQueue.length
          ? ('В потоке: ' + waveQueue.length + ' треков • ' + f.mood + ' · ' + f.char)
          : (cid ? 'Не удалось загрузить поток (проверьте сеть)' : 'Включите любой трек в SoundCloud для запуска волны');
      }
      return waveQueue;
    }

    async function waveNext(manual) {
      const stEl = document.getElementById('aw-wave-status');
      if (stEl) stEl.textContent = 'Загрузка потока…';
      if (!waveQueue.length) await fetchWaveCandidates();
      for (let tries = 0; tries < 8 && waveQueue.length; tries++) {
        const nextT = waveQueue.shift();
        if (!nextT || dislikedIds.has(nextT.id)) continue;
        const ok = await playEngineTrack(nextT, 'wave');
        if (ok) {
          waveHistory.push(nextT);
          waveCursor = waveHistory.length - 1;
          if (stEl) stEl.textContent = 'Играет Моя волна • Осталось в очереди: ' + waveQueue.length;
          return true;
        }
      }
      if (manual) {
        await fetchWaveCandidates();
        for (let tries = 0; tries < 5 && waveQueue.length; tries++) {
          const t = waveQueue.shift();
          const ok = await playEngineTrack(t, 'wave');
          if (ok) {
            waveHistory.push(t);
            waveCursor = waveHistory.length - 1;
            if (stEl) stEl.textContent = 'Играет Моя волна • Осталось в очереди: ' + waveQueue.length;
            return true;
          }
        }
      }
      if (stEl) stEl.textContent = 'Поток пуст — нажмите ⏭ или проверьте подключение';
      return false;
    }

    function wavePrev() {
      if (waveCursor > 0) {
        waveCursor--;
        playEngineTrack(waveHistory[waveCursor], 'wave');
        return true;
      }
      const au = getEngineAudio();
      if (engineState.active && au) {
        try { au.currentTime = 0; return true; } catch (_e) {}
      }
      return false;
    }

    let lastQueueSnapshot = [];

    function collectDomQueueTracks() {
      const items = [];
      const seen = new Set();
      const pushRow = (domEl, title, artist, permalink, trackObj) => {
        const tt = (title || '').trim();
        if (!tt) return;
        const link = (permalink || '').split('?')[0];
        const k = link || (artist + '|' + tt).toLowerCase();
        if (seen.has(k)) return;
        seen.add(k);
        items.push({
          id: (trackObj && trackObj.id) || k,
          title: tt,
          artist: (artist || 'SoundCloud').trim(),
          artwork: (trackObj && trackObj.artwork) || '',
          permalink: permalink || '',
          domEl: domEl || null,
          track: trackObj || null,
          source: domEl && domEl.classList && domEl.classList.contains('queueItemView') ? 'queue' : (trackObj ? 'api' : 'page'),
          active: !!(domEl && (domEl.classList.contains('m-active') || domEl.classList.contains('m-playing')))
        });
      };

      // 1. SoundCloud Next-Up Queue rows
      const qRows = document.querySelectorAll('.queueItemView');
      for (let i = 0; i < qRows.length && items.length < 25; i++) {
        const row = qRows[i];
        const tEl = row.querySelector('.queueItemView__title, a[title], .queueItemView__trackTitle');
        const aEl = row.querySelector('.queueItemView__username, .queueItemView__artist');
        const title = tEl ? (tEl.getAttribute('title') || tEl.textContent || '') : '';
        const artist = aEl ? (aEl.textContent || '') : 'SoundCloud';
        const href = tEl && tEl.href ? tEl.href : '';
        pushRow(row, title, artist, href, null);
      }

      // 2. Visible page track cards
      const cards = document.querySelectorAll('.trackItem, .soundList__item, .compactTrackListItem, .playableTile, .trackList__item');
      for (let i = 0; i < cards.length && items.length < 25; i++) {
        const c = cards[i];
        const tEl = c.querySelector('.trackItem__trackTitle, .soundTitle__title, .compactTrackListItem__trackTitle, .playableTile__mainHeading, a[href*="/"]');
        const aEl = c.querySelector('.trackItem__username, .soundTitle__username, .compactTrackListItem__userName, .playableTile__usernameHeading');
        if (!tEl) continue;
        const title = tEl.getAttribute('title') || tEl.textContent || '';
        const artist = aEl ? (aEl.textContent || '') : 'SoundCloud';
        const href = tEl.href || (tEl.closest('a') ? tEl.closest('a').href : '');
        pushRow(c, title, artist, href, null);
      }

      // 3. Sniffed SoundCloud API collections
      for (let ci = 0; ci < recentCollections.length && items.length < 25; ci++) {
        const trs = recentCollections[ci].tracks || [];
        for (let ti = 0; ti < trs.length && items.length < 25; ti++) {
          const t = trs[ti];
          if (t && !t.blocked) pushRow(null, t.title, t.artist, t.permalink, t);
        }
      }
      return items;
    }

    function getQueueList() {
      let list = [];
      if (engineState.active && engineState.mode === 'wave' && waveQueue.length) {
        list = waveQueue.slice(0, 25).map((t, i) => ({
          index: i,
          id: t.id,
          title: t.title,
          artist: t.artist,
          artwork: t.artwork,
          permalink: t.permalink,
          track: t,
          domEl: null,
          source: 'wave',
          active: false
        }));
      } else if (smartShuffleEnabled && shuffleQueue.length) {
        const start = Math.max(0, shuffleIdx);
        list = shuffleQueue.slice(start, start + 25).map((t, i) => ({
          index: i,
          rawIndex: start + i,
          id: t.id,
          title: t.title,
          artist: t.artist,
          artwork: t.artwork,
          permalink: t.permalink,
          track: t,
          domEl: null,
          source: 'shuffle',
          active: (start + i) === shuffleIdx && engineState.active
        }));
      } else {
        list = collectDomQueueTracks().map((item, i) => Object.assign({}, item, { index: i }));
      }
      lastQueueSnapshot = list;
      return list.map(x => ({
        index: x.index,
        id: x.id,
        title: x.title,
        artist: x.artist,
        artwork: x.artwork || '',
        permalink: x.permalink || '',
        source: x.source,
        active: !!x.active
      }));
    }

    async function playQueueItem(index) {
      const list = lastQueueSnapshot.length ? lastQueueSnapshot : (getQueueList(), lastQueueSnapshot);
      const item = list[index];
      if (!item) return false;

      if (item.source === 'shuffle' && typeof item.rawIndex === 'number') {
        shuffleIdx = item.rawIndex;
      }

      if (item.domEl && item.domEl.isConnected) {
        stopEngineAudioClean();
        const btn = item.domEl.querySelector('.queueItemView__playButton, .sc-button-play, .playButton, .soundTitle__playButton');
        if (btn) {
          btn.click();
          return true;
        }
        const lnk = item.domEl.querySelector('a[href]');
        if (lnk) {
          lnk.click();
          return true;
        }
      }

      if (item.track) {
        const ok = await playEngineTrack(item.track, item.source === 'wave' ? 'wave' : 'shuffle');
        if (ok) {
          if (item.source === 'wave') {
            waveQueue.splice(index, 1);
            waveHistory.push(item.track);
            waveCursor = waveHistory.length - 1;
          }
          return true;
        }
      }

      if (item.permalink) {
        try {
          const path = new URL(item.permalink, location.origin).pathname;
          const links = document.querySelectorAll('a[href]');
          for (let i = 0; i < links.length; i++) {
            const a = links[i];
            if (a.closest('#scl-page') || a.closest('#scl-panel')) continue;
            if ((a.getAttribute('href') || '').split('?')[0] === path) {
              const card = a.closest('.queueItemView, .trackItem, .soundList__item, .compactTrackListItem, .playableTile, .trackList__item');
              const btn = card && card.querySelector('.queueItemView__playButton, .sc-button-play, .playButton');
              if (btn) {
                stopEngineAudioClean();
                btn.click();
                return true;
              }
            }
          }
        } catch (_e) {}
        stopEngineAudioClean();
        location.href = item.permalink;
        setTimeout(() => {
          const heroPlay = document.querySelector('.listenEngagement .sc-button-play, .fullHero .sc-button-play, .sc-button-play');
          if (heroPlay && !heroPlay.classList.contains('sc-button-pause')) heroPlay.click();
        }, 1400);
        return true;
      }
      return false;
    }

    function toggleWavePlay() {
      if (engineState.active && engineState.mode === 'wave') {
        const au = getEngineAudio();
        if (au.paused) { markUserPlayIntent(); au.play(); }
        else { markUserPaused(); au.pause(); }
      } else {
        markUserPlayIntent();
        waveNext(true);
      }
    }

    function waveDislike() {
      if (engineState.id) dislikedIds.add(String(engineState.id));
      if (engineState.artist) {
        dislikedArtists.add(engineState.artist.toLowerCase());
        try { localStorage.setItem('aw_wave_disliked', JSON.stringify(Array.from(dislikedArtists).slice(-200))); } catch (_e) {}
      }
      waveNext(true);
    }

    function waveToggleLike() {
      if (!engineState.id) return;
      if (likedSet.has(String(engineState.id))) likedSet.delete(String(engineState.id));
      else likedSet.add(String(engineState.id));
      engineState.liked = likedSet.has(String(engineState.id));
      updateWavePlayerUi();
    }

    async function openMyWave() {
      ensureMiniStyle();
      buildWaveModal();
      const modal = document.getElementById('aw-wave-modal');
      modal.classList.add('on');
      updateWavePlayerUi();
      if (!waveOrbRaf) waveOrbRaf = requestAnimationFrame(drawWaveOrb);
      if (!engineState.active) {
        await fetchWaveCandidates();
      }
    }

    function closeMyWave() {
      const modal = document.getElementById('aw-wave-modal');
      if (modal) modal.classList.remove('on');
      if (waveOrbRaf) { cancelAnimationFrame(waveOrbRaf); waveOrbRaf = 0; }
    }

    window.__scOpenMyWave = openMyWave;
    window.__scSmartEngine = {
      openMyWave,
      closeMyWave,
      stopWave() {
        waveQueue = [];
        waveIndex = -1;
        shuffleQueue = [];
        shuffleIdx = -1;
        lastShufflePath = '';
        engineState.queueCount = 0;
        engineState.title = '';
        engineState.artist = '';
        engineState.art = '';
        stopEngineAudioClean();
        closeMyWave();
        setTimeout(() => {
          const pb = document.querySelector('.playControls__play, .playControl');
          if (pb && !pb.classList.contains('playing')) pb.click();
        }, 80);
      },
      togglePlay() {
        const au = getEngineAudio();
        if (au.paused) { markUserPlayIntent(); au.play(); }
        else { markUserPaused(); au.pause(); }
      },
      next() {
        if (engineState.active && engineState.mode === 'wave') return waveNext(true);
        if (smartShuffleEnabled) return smartNext();
        return Promise.resolve(false);
      },
      prev() {
        if (engineState.active && engineState.mode === 'wave') return wavePrev();
        if (smartShuffleEnabled && engineState.active) return smartPrev();
        return false;
      },
      clickNativeNext,
      clickNativePrev,
      getQueueList,
      playQueueItem,
      playQueueTrack: playQueueItem,
      seekTo(sec) {
        const au = getEngineAudio();
        if (engineState.active && Number.isFinite(sec)) au.currentTime = Math.max(0, sec);
      },
      getVolume: () => engineVolume,
      setVolume: setMasterVolume,
      isMuted: () => !!engineMuted,
      toggleMute: toggleMasterMute,
      syncFromNative: syncVolumeFromNativeDom,
      likeCurrent: waveToggleLike,
      dislikeCurrent: waveDislike,
      setFilter(key, label) {
        if (engineState.waveFilters && key in engineState.waveFilters) {
          engineState.waveFilters[key] = label;
          renderWaveFilterChips();
          waveQueue = [];
          if (engineState.active && engineState.mode === 'wave') waveNext(true);
        }
      },
      getWaveInfo: () => ({
        filters: Object.assign({}, engineState.waveFilters),
        filterOptions: WAVE_FILTERS,
        queueLen: waveQueue.length,
        active: engineState.active && engineState.mode === 'wave'
      }),
      getAudioElement: getEngineAudio
    };

    let obsTimer = 0;
    const obs = new MutationObserver(() => {
      if (obsTimer) return;
      obsTimer = setTimeout(() => {
        obsTimer = 0;
        ensureShuffleUi();
        ensureNativeVolumeSync();
        scanGeoBlockedCards();
      }, 220);
    });
    const onMediaTrackEvent = e => {
      const el = e && e.target;
      if (!(el instanceof HTMLMediaElement)) return;
      if (e.type === 'emptied' || e.type === 'loadedmetadata') lastTrackSwitchAt = Date.now();
      if (isAdPlayingDom()) return;
      reapplyEngineAudioVolume();
    };
    ['play', 'playing', 'loadedmetadata', 'emptied'].forEach(ev => {
      document.addEventListener(ev, onMediaTrackEvent, true);
    });

    const startObservers = () => {
      ensureShuffleUi();
      ensureNativeVolumeSync();
      scanGeoBlockedCards();
      if (document.body) obs.observe(document.body, { childList: true, subtree: true });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startObservers);
    else startObservers();
    setInterval(() => {
      ensureShuffleUi();
      ensureNativeVolumeSync();
      scanGeoBlockedCards();
    }, 1200);
  })();

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { ensureMiniStyle(); pushState(true); });
  } else {
    ensureMiniStyle();
    pushState(true);
  }
  setInterval(() => pushState(false), 450);
})();
