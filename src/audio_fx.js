(() => {
  'use strict';
  if (window.__awAudioFxLoaded) return;
  if (!location.hostname || location.hostname.indexOf('soundcloud.com') === -1) return;
  window.__awAudioFxLoaded = true;

  const STORAGE_KEY = 'aw_audio_fx_v1';
  const BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const BAND_LABELS = ['32', '64', '125', '250', '500', '1K', '2K', '4K', '8K', '16K'];

  const PRESETS = {
    flat:      { name: 'Flat',         gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],     bass: 0,  boost: 100 },
    bass:      { name: 'Bass Boost',   gains: [7, 6, 4, 2, 0, 0, 1, 2, 2, 2],     bass: 8,  boost: 115 },
    phonk:     { name: 'Phonk / Trap', gains: [8, 7, 5, 1, -1, 0, 2, 4, 5, 4],    bass: 10, boost: 125 },
    vocal:     { name: 'Vocal',        gains: [-2, -1, 0, 2, 4, 5, 4, 2, 1, 0],   bass: 0,  boost: 105 },
    club:      { name: 'Club',         gains: [4, 4, 3, 1, 0, 1, 3, 4, 4, 3],     bass: 5,  boost: 120 },
    night:     { name: 'Night',        gains: [-3, -2, 0, 1, 2, 2, 1, 0, -1, -2], bass: 0,  boost: 85  }
  };

  function defaultState() {
    return {
      enabled: true,
      preset: 'flat',
      gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      bassDb: 0,
      boostPct: 100,
      limiter: true,
      visualizer: true
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      const s = defaultState();
      if (typeof parsed.enabled === 'boolean') s.enabled = parsed.enabled;
      if (typeof parsed.preset === 'string' && PRESETS[parsed.preset]) s.preset = parsed.preset;
      else s.preset = 'custom';
      if (Array.isArray(parsed.gains) && parsed.gains.length === BANDS.length) {
        s.gains = parsed.gains.map(v => Math.max(-12, Math.min(12, Number(v) || 0)));
      }
      if (typeof parsed.bassDb === 'number') s.bassDb = Math.max(0, Math.min(15, parsed.bassDb));
      if (typeof parsed.boostPct === 'number') s.boostPct = Math.max(50, Math.min(300, Math.round(parsed.boostPct)));
      if (typeof parsed.limiter === 'boolean') s.limiter = parsed.limiter;
      if (typeof parsed.visualizer === 'boolean') s.visualizer = parsed.visualizer;
      return s;
    } catch (_) {
      return defaultState();
    }
  }

  let state = loadState();
  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) {}
  }

  // ---- Shared Web Audio Graph & Multi-Context FX Chains ----
  let ctx = null;
  let preamp = null;
  let filters = [];
  let bassFilter = null;
  let limiterNode = null;
  let analyser = null;
  let activeAnalyser = null;
  let graphReady = false;
  let internalConnectDepth = 0;
  const fxChains = new Set();
  const hookedMedia = new WeakSet();
  const activeMedia = new Set();

  function applyParamsToChain(chain, resumeCtx) {
    if (!chain || !chain.ctx) return;
    if (chain.ctx.state === 'closed') {
      fxChains.delete(chain);
      return;
    }
    if (resumeCtx && chain.ctx.state === 'suspended') {
      try { chain.ctx.resume().catch(() => {}); } catch (_) {}
    }
    const now = chain.ctx.currentTime || 0;
    const running = chain.ctx.state === 'running';
    const active = !!state.enabled;
    const gainVal = active ? (state.boostPct / 100) : 1.0;
    const bassVal = active ? (state.bassDb || 0) : 0;
    const threshVal = (active && state.limiter) ? -3 : 0;
    const ratioVal = (active && state.limiter) ? 12 : 1;
    try {
      if (running) {
        chain.preamp.gain.setTargetAtTime(gainVal, now, 0.02);
        for (let i = 0; i < chain.filters.length; i++) {
          chain.filters[i].gain.setTargetAtTime(active ? (state.gains[i] || 0) : 0, now, 0.02);
        }
        chain.bassFilter.gain.setTargetAtTime(bassVal, now, 0.02);
        chain.limiterNode.threshold.setTargetAtTime(threshVal, now, 0.02);
        chain.limiterNode.ratio.setTargetAtTime(ratioVal, now, 0.02);
      } else {
        chain.preamp.gain.value = gainVal;
        for (let i = 0; i < chain.filters.length; i++) {
          chain.filters[i].gain.value = active ? (state.gains[i] || 0) : 0;
        }
        chain.bassFilter.gain.value = bassVal;
        chain.limiterNode.threshold.value = threshVal;
        chain.limiterNode.ratio.value = ratioVal;
      }
    } catch (_) {}
  }

  function buildChainForContext(audioCtx) {
    if (!audioCtx) return null;
    if (audioCtx.__awFxChain) return audioCtx.__awFxChain;
    try {
      const cPreamp = audioCtx.createGain();
      const cFilters = BANDS.map(freq => {
        const f = audioCtx.createBiquadFilter();
        f.type = 'peaking';
        f.frequency.value = freq;
        f.Q.value = 1.4;
        f.gain.value = 0;
        return f;
      });
      const cBass = audioCtx.createBiquadFilter();
      cBass.type = 'lowshelf';
      cBass.frequency.value = 85;
      cBass.gain.value = 0;

      const cLimiter = audioCtx.createDynamicsCompressor();
      cLimiter.threshold.value = -3;
      cLimiter.knee.value = 6;
      cLimiter.ratio.value = 12;
      cLimiter.attack.value = 0.003;
      cLimiter.release.value = 0.15;

      const cAnalyser = audioCtx.createAnalyser();
      cAnalyser.fftSize = 512;
      cAnalyser.smoothingTimeConstant = 0.65;

      internalConnectDepth++;
      try {
        let prev = cPreamp;
        for (const f of cFilters) {
          prev.connect(f);
          prev = f;
        }
        prev.connect(cBass);
        cBass.connect(cLimiter);
        cLimiter.connect(cAnalyser);
        cAnalyser.connect(audioCtx.destination);
      } finally {
        internalConnectDepth--;
      }

      const chain = {
        ctx: audioCtx,
        preamp: cPreamp,
        filters: cFilters,
        bassFilter: cBass,
        limiterNode: cLimiter,
        analyser: cAnalyser
      };
      audioCtx.__awFxChain = chain;
      fxChains.add(chain);
      activeAnalyser = cAnalyser;
      applyParamsToChain(chain, false);
      return chain;
    } catch (_) {
      return null;
    }
  }

  // Intercept page/SoundCloud Web Audio graphs connecting to AudioContext.destination
  if (typeof AudioNode !== 'undefined' && AudioNode.prototype && !AudioNode.prototype.__awFxConnectHooked) {
    AudioNode.prototype.__awFxConnectHooked = true;
    const origConnect = AudioNode.prototype.connect;
    const origDisconnect = AudioNode.prototype.disconnect;
    AudioNode.prototype.connect = function (dest) {
      if (internalConnectDepth === 0 && dest && this.context && dest === this.context.destination) {
        const c = this.context;
        const isOffline = typeof OfflineAudioContext !== 'undefined' && c instanceof OfflineAudioContext;
        if (!isOffline) {
          const chain = buildChainForContext(c);
          if (chain && chain.preamp && this !== chain.analyser && this !== chain.preamp) {
            const args = Array.prototype.slice.call(arguments);
            args[0] = chain.preamp;
            activeAnalyser = chain.analyser;
            origConnect.apply(this, args);
            return dest;
          }
        }
      }
      return origConnect.apply(this, arguments);
    };
    AudioNode.prototype.disconnect = function (dest) {
      if (internalConnectDepth === 0 && dest && this.context && dest === this.context.destination && this.context.__awFxChain) {
        const chain = this.context.__awFxChain;
        if (chain && chain.preamp && this !== chain.analyser) {
          const args = Array.prototype.slice.call(arguments);
          args[0] = chain.preamp;
          try { return origDisconnect.apply(this, args); } catch (_) {}
        }
      }
      return origDisconnect.apply(this, arguments);
    };
  }

  function ensureGraph() {
    if (graphReady && ctx && ctx.state !== 'closed') return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      ctx = new AC();
      const chain = buildChainForContext(ctx);
      if (!chain) return false;
      preamp = chain.preamp;
      filters = chain.filters;
      bassFilter = chain.bassFilter;
      limiterNode = chain.limiterNode;
      analyser = chain.analyser;
      graphReady = true;
      applyParamsToChain(chain, false);
      return true;
    } catch (_) {
      return false;
    }
  }

  function applyAudioParams(fromUserGesture) {
    if (fromUserGesture) {
      scanExistingMedia();
    }
    fxChains.forEach(chain => applyParamsToChain(chain, !!fromUserGesture));
  }

  function getActiveAnalyser() {
    if (activeAnalyser && activeAnalyser.context && activeAnalyser.context.state === 'running') {
      return activeAnalyser;
    }
    for (const chain of fxChains) {
      if (chain && chain.analyser && chain.ctx && chain.ctx.state === 'running') {
        activeAnalyser = chain.analyser;
        return chain.analyser;
      }
    }
    return activeAnalyser || analyser;
  }

  function isSoundCloudCdnUrl(url) {
    if (!url || typeof url !== 'string') return false;
    try {
      const u = new URL(url, location.href);
      return u.hostname === 'soundcloud.com' ||
        u.hostname.endsWith('.soundcloud.com') ||
        u.hostname.endsWith('.sndcdn.com');
    } catch (_) {
      return false;
    }
  }

  function prepareAudioElement(el) {
    if (!el) return;
    activeMedia.add(el);
    if (el.__awFxPrepared) return;
    el.__awFxPrepared = true;
    try {
      if (!el.crossOrigin && !el.currentSrc && !el.src && !el.__awCorsRetried) {
        el.crossOrigin = 'anonymous';
        el.__awAutoCors = true;
      }
      el.addEventListener('playing', () => {
        hookMediaElement(el);
        if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
        startVisualizerLoop();
      });
      el.addEventListener('loadedmetadata', () => {
        hookMediaElement(el);
      });
      el.addEventListener('error', () => {
        if (el.__awAutoCors && !el.__awCorsRetried && !hookedMedia.has(el) && el.crossOrigin) {
          const curSrc = el.currentSrc || el.src || '';
          if (curSrc && curSrc.indexOf('http') === 0) {
            el.__awCorsRetried = true;
            el.__awAutoCors = false;
            try {
              const wasPlaying = !el.paused && !window.__awUserPaused;
              el.removeAttribute('crossorigin');
              el.crossOrigin = null;
              el.src = curSrc;
              el.load();
              if (wasPlaying) el.play().catch(() => {});
            } catch (_) {}
          }
        }
      });
    } catch (_) {}
  }

  function isWebAudioSafe(el) {
    if (!el) return false;
    const srcUrl = el.currentSrc || el.src || '';
    if (!srcUrl) return false;
    if (srcUrl.indexOf('blob:') === 0 || srcUrl.indexOf('data:') === 0) return true;
    if (el.id === 'aw-engine-audio' || !!el.crossOrigin) return true;
    try {
      const u = new URL(srcUrl, location.href);
      if (u.origin === location.origin || u.hostname === '127.0.0.1' || u.hostname === 'localhost') return true;
    } catch (_) {}
    return false;
  }

  function hookMediaElement(el) {
    if (!el) return;
    prepareAudioElement(el);
    if (hookedMedia.has(el) || !isWebAudioSafe(el)) return;
    if (!ensureGraph()) return;
    try {
      const node = ctx.createMediaElementSource(el);
      internalConnectDepth++;
      try {
        node.connect(preamp);
      } finally {
        internalConnectDepth--;
      }
      hookedMedia.add(el);
      activeAnalyser = analyser;
      if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
      el.addEventListener('play', () => {
        if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
        startVisualizerLoop();
      });
    } catch (_) {}
  }

  window.__awSetAllVolume = function (vol, muted) {
    try {
      const v = Math.max(0, Math.min(1, Number(vol)));
      const m = !!muted;
      activeMedia.forEach(el => {
        if (!el) return;
        try {
          if (Number.isFinite(v)) el.volume = v;
          el.muted = m;
        } catch (_) {}
      });
      document.querySelectorAll('audio, video').forEach(el => {
        if (!el) return;
        try {
          if (Number.isFinite(v)) el.volume = v;
          el.muted = m;
        } catch (_) {}
      });
    } catch (_) {}
  };

  window.__awPauseAllExcept = function (keepEl) {
    try {
      window.__awInternalPauseUntil = Math.max(window.__awInternalPauseUntil || 0, Date.now() + 500);
      activeMedia.forEach(el => {
        if (el && el !== keepEl && !el.paused) {
          try { el.pause(); } catch (_) {}
        }
      });
      document.querySelectorAll('audio, video').forEach(el => {
        if (el && el !== keepEl && !el.paused) {
          try { el.pause(); } catch (_) {}
        }
      });
    } catch (_) {}
  };

  // Ensure newly created <audio>/<video> elements default to CORS-safe before src is loaded
  if (typeof document !== 'undefined' && document.createElement && !document.__awFxCreateElHooked) {
    document.__awFxCreateElHooked = true;
    const prevCreateEl = document.createElement.bind(document);
    document.createElement = function (tag) {
      const el = prevCreateEl.apply(document, arguments);
      try {
        const tn = String(tag || '').toLowerCase();
        if (tn === 'audio' || tn === 'video') prepareAudioElement(el);
      } catch (_) {}
      return el;
    };
  }
  if (typeof window.Audio === 'function' && !window.Audio.__awFxAudioHooked) {
    const PrevAudio = window.Audio;
    const FxAudio = function () {
      const inst = new PrevAudio();
      prepareAudioElement(inst);
      if (arguments.length && arguments[0] != null && String(arguments[0])) {
        inst.src = arguments[0];
      }
      return inst;
    };
    FxAudio.prototype = PrevAudio.prototype;
    FxAudio.__awFxAudioHooked = true;
    try { window.Audio = FxAudio; } catch (_) {}
  }
  try {
    const srcDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
    if (srcDesc && typeof srcDesc.set === 'function' && !HTMLMediaElement.prototype.__awFxSrcHooked) {
      HTMLMediaElement.prototype.__awFxSrcHooked = true;
      Object.defineProperty(HTMLMediaElement.prototype, 'src', {
        configurable: true,
        enumerable: srcDesc.enumerable,
        get: srcDesc.get,
        set: function (val) {
          try {
            if (!this.crossOrigin && !this.__awCorsRetried && !hookedMedia.has(this) && isSoundCloudCdnUrl(String(val || ''))) {
              this.crossOrigin = 'anonymous';
              this.__awAutoCors = true;
            }
          } catch (_) {}
          prepareAudioElement(this);
          return srcDesc.set.call(this, val);
        }
      });
    }
  } catch (_) {}

  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    const now = Date.now();
    const recentPlayIntent = (now - (window.__awLastUserPlayIntentTs || 0)) < 2000;
    if (window.__awUserPaused && !document.hasFocus() && !recentPlayIntent) {
      try { if (!this.paused) this.pause(); } catch (_) {}
      return Promise.resolve();
    }
    window.__awUserPaused = false;
    window.__awPauseAllExcept(this);
    if (this && this.id !== 'aw-engine-audio' && window.__scEngineState && window.__scEngineState.active) {
      window.__scEngineState.active = false;
      window.__scEngineState.mode = 'idle';
      window.__scEngineState.playing = false;
    }
    hookMediaElement(this);
    fxChains.forEach(chain => {
      if (chain && chain.ctx && chain.ctx.state === 'suspended') {
        try { chain.ctx.resume().catch(() => {}); } catch (_) {}
      }
    });
    startVisualizerLoop();
    return origPlay.apply(this, arguments);
  };

  document.addEventListener('playing', e => {
    if (e && e.target instanceof HTMLMediaElement) {
      hookMediaElement(e.target);
    }
  }, true);

  function scanExistingMedia() {
    activeMedia.forEach(el => hookMediaElement(el));
    document.querySelectorAll('audio, video').forEach(el => hookMediaElement(el));
  }

  // ---- Sleep Timer ----
  let sleepEndAt = 0;
  let sleepInterval = 0;
  let sleepFading = false;

  function formatRemaining(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function pausePlayback() {
    window.__awUserPaused = true;
    let pausedAny = false;
    activeMedia.forEach(el => {
      try {
        if (!el.paused) { el.pause(); pausedAny = true; }
      } catch (_) {}
    });
    document.querySelectorAll('audio, video').forEach(el => {
      try {
        if (!el.paused) { el.pause(); pausedAny = true; }
      } catch (_) {}
    });
    const btn = document.querySelector('.playControl.playing, button.playControls__play.playing');
    if (btn && !pausedAny) btn.click();
    else if (btn) {
      // ensure SoundCloud UI state reflects pause
      setTimeout(() => {
        const stillPlaying = document.querySelector('.playControl.playing, button.playControls__play.playing');
        if (stillPlaying) stillPlaying.click();
      }, 80);
    }
  }

  function triggerSleepFinish() {
    if (sleepFading) return;
    sleepFading = true;
    clearSleepTimer(false);
    fxChains.forEach(chain => {
      if (chain && chain.ctx && chain.preamp && chain.ctx.state !== 'closed') {
        try {
          const now = chain.ctx.currentTime;
          chain.preamp.gain.cancelScheduledValues(now);
          chain.preamp.gain.setValueAtTime(chain.preamp.gain.value, now);
          chain.preamp.gain.linearRampToValueAtTime(0.01, now + 2.8);
        } catch (_) {}
      }
    });
    showToast('Sleep Timer: затухание и пауза...');
    setTimeout(() => {
      pausePlayback();
      sleepFading = false;
      applyAudioParams();
      updateTimerUi();
    }, 3000);
  }

  function setSleepMinutes(mins) {
    if (!mins || mins <= 0) {
      clearSleepTimer(true);
      return;
    }
    sleepEndAt = Date.now() + mins * 60 * 1000;
    if (!sleepInterval) {
      sleepInterval = setInterval(() => {
        if (!sleepEndAt) return;
        const left = sleepEndAt - Date.now();
        if (left <= 0) {
          triggerSleepFinish();
        } else {
          updateTimerUi();
        }
      }, 500);
    }
    updateTimerUi();
    showToast('Таймер сна: ' + mins + ' мин');
  }

  function clearSleepTimer(announce) {
    sleepEndAt = 0;
    if (sleepInterval) {
      clearInterval(sleepInterval);
      sleepInterval = 0;
    }
    updateTimerUi();
    if (announce) showToast('Таймер сна выключен');
  }

  // ---- Like helper for Global Hotkeys ----
  window.__awToggleLike = function () {
    const btn =
      document.querySelector('.playbackSoundBadge__like') ||
      document.querySelector('.playControls button[aria-label*="Like"], .playControls button[title*="Like"]');
    if (btn) {
      btn.click();
      const liked = btn.classList.contains('sc-button-selected') || btn.getAttribute('aria-pressed') === 'true';
      showToast(liked ? 'Убрано из лайков' : 'Добавлено в лайки ♥');
    }
  };

  // ---- Accent Color Helper ----
  function getAccentColor() {
    try {
      const cs = getComputedStyle(document.documentElement);
      const ac = cs.getPropertyValue('--sc-accent') || cs.getPropertyValue('--tb-accent');
      if (ac && ac.trim()) return ac.trim();
    } catch (_) {}
    return '#60cdff';
  }

  function colorWithAlpha(color, alpha) {
    const a = Math.max(0, Math.min(1, alpha));
    const c = String(color || '#60cdff').trim();
    if (c[0] === '#') {
      let hex = c.slice(1);
      if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
      if (hex.length === 6) {
        const n = parseInt(hex, 16);
        if (Number.isFinite(n)) {
          return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
        }
      }
    }
    const m = c.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (m) return 'rgba(' + m[1] + ',' + m[2] + ',' + m[3] + ',' + a + ')';
    return 'rgba(96,205,255,' + a + ')';
  }

  // ---- Logarithmic FFT Sampler ----
  let fftBuf = null;
  function sampleLogSpectrum(curAnalyser, barCount) {
    if (!curAnalyser) return null;
    const binCount = curAnalyser.frequencyBinCount;
    if (!binCount) return null;
    if (!fftBuf || fftBuf.length !== binCount) fftBuf = new Uint8Array(binCount);
    curAnalyser.getByteFrequencyData(fftBuf);

    const out = new Float32Array(barCount);
    const minBin = 1;
    const maxBin = Math.max(minBin + 1, Math.floor(binCount * 0.85));
    const ratio = maxBin / minBin;
    let maxVal = 0;

    for (let i = 0; i < barCount; i++) {
      const f0 = minBin * Math.pow(ratio, i / barCount);
      const f1 = minBin * Math.pow(ratio, (i + 1) / barCount);
      const b0 = Math.min(binCount - 1, Math.floor(f0));
      const b1 = Math.min(binCount - 1, Math.floor(f1));
      let v = 0;
      if (b1 > b0) {
        let sum = 0;
        let peak = 0;
        for (let j = b0; j <= b1; j++) {
          const val = fftBuf[j];
          sum += val;
          if (val > peak) peak = val;
        }
        v = ((sum / (b1 - b0 + 1)) * 0.65 + peak * 0.35) / 255;
      } else {
        const frac = f0 - b0;
        const n0 = fftBuf[b0];
        const n1 = fftBuf[Math.min(binCount - 1, b0 + 1)];
        v = (n0 + (n1 - n0) * frac) / 255;
      }
      if (v > maxVal) maxVal = v;
      out[i] = Math.min(1, v);
    }
    return maxVal > 0.01 ? out : null;
  }

  // ---- Live Spectrum Visualizer (Windows 11 Fluent Dark) ----
  const VIS_BARS = 56;
  let visCanvas = null;
  let visCtx = null;
  let visRaf = 0;
  const visLevels = new Float32Array(VIS_BARS);
  const visPeaks = new Float32Array(VIS_BARS);
  const visPeakVel = new Float32Array(VIS_BARS);

  function ensureVisualizer() {
    if (visCanvas) return;
    visCanvas = document.createElement('canvas');
    visCanvas.id = 'aw-visualizer';
    visCanvas.style.cssText = [
      'position:fixed',
      'left:0',
      'right:0',
      'bottom:48px',
      'width:100%',
      'height:34px',
      'pointer-events:none',
      'z-index:890',
      'opacity:0.95',
      'transition:opacity .2s ease'
    ].join(';');
    document.documentElement.appendChild(visCanvas);
    visCtx = visCanvas.getContext('2d');
    window.addEventListener('resize', resizeVisualizer);
    resizeVisualizer();
  }

  function resizeVisualizer() {
    if (!visCanvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(320, window.innerWidth);
    const h = 34;
    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (visCanvas.width !== targetW || visCanvas.height !== targetH) {
      visCanvas.width = targetW;
      visCanvas.height = targetH;
    }
    if (visCtx) visCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function anyPlaying() {
    for (const el of activeMedia) {
      if (!el.paused && !el.ended) return true;
    }
    return !!document.querySelector('.playControl.playing, button.playControls__play.playing');
  }

  function drawVisualizer() {
    visRaf = 0;
    if (!visCanvas || !visCtx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(320, window.innerWidth);
    const h = 34;
    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (visCanvas.width !== targetW || visCanvas.height !== targetH) {
      visCanvas.width = targetW;
      visCanvas.height = targetH;
    }
    visCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    visCtx.clearRect(0, 0, w, h);

    if (!state.visualizer) {
      visCanvas.style.opacity = '0';
      return;
    }
    visCanvas.style.opacity = '0.95';

    const playing = anyPlaying();
    const curAnalyser = playing ? getActiveAnalyser() : null;
    const spec = (playing && curAnalyser) ? sampleLogSpectrum(curAnalyser, VIS_BARS) : null;

    const accent = getAccentColor();
    const gap = 3;
    const maxTotalW = Math.min(w - 24, 920);
    const barW = Math.max(2, Math.floor((maxTotalW - gap * (VIS_BARS - 1)) / VIS_BARS));
    const actualW = barW * VIS_BARS + gap * (VIS_BARS - 1);
    const startX = Math.round((w - actualW) * 0.5);
    const baseY = h - 1;
    const usableH = h - 5;

    // Subtle 1px baseline
    visCtx.shadowBlur = 0;
    visCtx.fillStyle = 'rgba(255,255,255,0.08)';
    visCtx.fillRect(startX, baseY, actualW, 1);

    const barGrad = visCtx.createLinearGradient(0, baseY, 0, 2);
    barGrad.addColorStop(0, colorWithAlpha(accent, 0.42));
    barGrad.addColorStop(1, colorWithAlpha(accent, 0.92));

    let keepRunning = playing;
    for (let i = 0; i < VIS_BARS; i++) {
      const val = spec ? spec[i] : 0;
      visLevels[i] = visLevels[i] * 0.72 + val * 0.28;
      if (visLevels[i] < 0.002) visLevels[i] = 0;

      const bh = Math.max(2, Math.round(visLevels[i] * usableH));
      const x = startX + i * (barW + gap);
      const y = baseY - bh;

      if (bh >= visPeaks[i]) {
        visPeaks[i] = bh;
        visPeakVel[i] = 0;
      } else {
        visPeakVel[i] = Math.min(1.8, visPeakVel[i] + 0.08);
        visPeaks[i] = Math.max(2, visPeaks[i] - visPeakVel[i]);
      }

      if (visLevels[i] > 0.004 || visPeaks[i] > 2.1) keepRunning = true;

      visCtx.fillStyle = bh > 2 ? barGrad : colorWithAlpha(accent, 0.26);
      if (visCtx.roundRect) {
        visCtx.beginPath();
        visCtx.roundRect(x, y, barW, bh, [2, 2, 0, 0]);
        visCtx.fill();
      } else {
        visCtx.fillRect(x, y, barW, bh);
      }

      if (visPeaks[i] > 2.5) {
        const py = Math.max(0, baseY - Math.round(visPeaks[i]) - 2);
        visCtx.fillStyle = 'rgba(255,255,255,0.75)';
        visCtx.fillRect(x, py, barW, 2);
      }
    }

    if (keepRunning) {
      visRaf = requestAnimationFrame(drawVisualizer);
    }
  }

  function startVisualizerLoop() {
    ensureVisualizer();
    if (!visRaf && state.visualizer) {
      visRaf = requestAnimationFrame(drawVisualizer);
    }
  }

  // ---- Toast ----
  let toastEl = null;
  let toastTimer = 0;
  function showToast(msg) {
    return;
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.id = 'aw-fx-toast';
      toastEl.style.cssText = [
        'position:fixed',
        'bottom:96px',
        'right:18px',
        'padding:8px 14px',
        'border-radius:6px',
        'background:#2c2c2c',
        'color:#f3f3f3',
        'border:1px solid rgba(255,255,255,.08)',
        'font:500 12px/1.3 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif',
        'box-shadow:0 8px 32px rgba(0,0,0,.45)',
        'z-index:2147483647',
        'pointer-events:none',
        'opacity:0',
        'transform:translateY(6px)',
        'transition:opacity .18s,transform .18s'
      ].join(';');
      document.documentElement.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.style.borderColor = getAccentColor();
    toastEl.style.opacity = '1';
    toastEl.style.transform = 'translateY(0)';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastEl) {
        toastEl.style.opacity = '0';
        toastEl.style.transform = 'translateY(6px)';
      }
    }, 1800);
  }

  // ---- Audio Studio UI (Pill + Drawer) ----
  let pillBtn = null;
  let drawerEl = null;
  let drawerOpen = false;
  let sliderEls = [];
  let valLabelEls = [];
  let boostSlider = null;
  let boostLabel = null;
  let bassSlider = null;
  let bassLabel = null;
  let masterBtn = null;
  let limiterBtn = null;
  let visBtn = null;
  let clutchBtn = null;
  let timerBadge = null;

  // ---- Clutch Mode (Ctrl+Alt+C -> smooth 12% ducking) ----
  let clutchActive = false;
  let clutchSavedVol = 0.85;
  let clutchRampTimer = 0;

  function getCurrentPlayerVol() {
    try {
      if (window.__scSmartEngine && typeof window.__scSmartEngine.getVolume === 'function') {
        const v = Number(window.__scSmartEngine.getVolume());
        if (Number.isFinite(v)) return Math.max(0, Math.min(1, v));
      }
      for (const el of activeMedia) {
        if (el && !el.paused && Number.isFinite(el.volume)) return el.volume;
      }
      const dom = document.querySelector('audio, video');
      if (dom && Number.isFinite(dom.volume)) return dom.volume;
    } catch (_) {}
    return 0.85;
  }

  function applyRampedVol(val) {
    const v = Math.max(0, Math.min(1, Number(val)));
    try {
      if (window.__scSmartEngine && typeof window.__scSmartEngine.setVolume === 'function') {
        window.__scSmartEngine.setVolume(v);
      }
      if (typeof window.__awSetAllVolume === 'function') {
        window.__awSetAllVolume(v, false);
      }
    } catch (_) {}
  }

  window.__awToggleClutch = function () {
    if (clutchRampTimer) {
      clearInterval(clutchRampTimer);
      clutchRampTimer = 0;
    }
    const startVol = getCurrentPlayerVol();
    if (!clutchActive) {
      clutchSavedVol = startVol > 0.16 ? startVol : 0.85;
      clutchActive = true;
    } else {
      clutchActive = false;
    }
    const targetVol = clutchActive ? 0.12 : clutchSavedVol;
    let step = 0;
    const steps = 8;
    clutchRampTimer = setInterval(() => {
      step++;
      const t = step / steps;
      const v = startVol + (targetVol - startVol) * t;
      applyRampedVol(v);
      if (step >= steps) {
        clearInterval(clutchRampTimer);
        clutchRampTimer = 0;
        applyRampedVol(targetVol);
      }
    }, 30);
    updateUiFromState();
    showToast(clutchActive
      ? 'Clutch Mode: ON (12%)'
      : 'Clutch Mode: OFF (' + Math.round(targetVol * 100) + '%)');
  };
  let presetBtns = {};

  function injectStyles() {
    if (document.getElementById('aw-fx-style')) return;
    const st = document.createElement('style');
    st.id = 'aw-fx-style';
    st.textContent = `
      #aw-fx-pill{
        display:none!important;
      }
      #aw-fx-drawer{
        position:fixed;right:14px;bottom:94px;top:auto;max-height:calc(100vh - 160px);width:430px;max-width:calc(100vw - 28px);
        z-index:2147483646;overflow-y:auto;
        background:#2c2c2c;
        border:1px solid rgba(255,255,255,.08);border-radius:8px;padding:14px 16px;
        color:#f3f3f3;font:12px/1.35 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;
        box-shadow:0 8px 32px rgba(0,0,0,.45);
        display:none;
      }
      #aw-fx-drawer.open{display:block;}
      .aw-fx-hd{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;gap:8px;}
      .aw-fx-title{font-weight:600;font-size:13.5px;letter-spacing:0;}
      .aw-fx-btn{
        padding:5px 10px;border-radius:5px;border:1px solid rgba(255,255,255,.08);
        background:rgba(255,255,255,.05);color:#f3f3f3;font:500 11.5px/1 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;
        cursor:pointer;transition:background .12s,border-color .12s;
      }
      .aw-fx-btn:hover{background:rgba(255,255,255,.08);}
      .aw-fx-btn:active{background:rgba(255,255,255,.03);}
      .aw-fx-btn.act{background:var(--sc-accent,#a855f7);color:#0c0c12;border-color:transparent;font-weight:600;}
      .aw-fx-presets{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;}
      .aw-fx-eq{
        display:grid;grid-template-columns:repeat(10,1fr);gap:4px;
        padding:10px 6px;border-radius:6px;background:rgba(255,255,255,.04);
        border:1px solid rgba(255,255,255,.06);margin-bottom:12px;
      }
      .aw-eq-col{display:flex;flex-direction:column;align-items:center;gap:5px;}
      .aw-eq-val{font-size:10px;color:#b8b8b8;font-variant-numeric:tabular-nums;}
      .aw-eq-lbl{font-size:10px;color:#a0a0a0;font-weight:500;}
      .aw-eq-wrap{height:96px;display:flex;align-items:center;justify-content:center;}
      .aw-eq-range{
        writing-mode:vertical-lr;direction:rtl;
        width:18px;height:88px;accent-color:var(--sc-accent,#a855f7);cursor:pointer;
      }
      .aw-fx-row{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:9px;}
      .aw-fx-row label{font-weight:500;color:#d6d6d6;min-width:118px;font-size:11.5px;}
      .aw-fx-row input[type=range]{flex:1;accent-color:var(--sc-accent,#a855f7);cursor:pointer;}
      .aw-fx-num{min-width:48px;text-align:right;font-weight:600;font-variant-numeric:tabular-nums;}
      .aw-fx-toggles{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;}
      .aw-fx-sleep{padding-top:9px;border-top:1px solid rgba(255,255,255,.08);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;}
      .aw-fx-sleep-btns{display:flex;gap:5px;flex-wrap:wrap;}
    `;
    document.documentElement.appendChild(st);
  }

  function updateUiFromState() {
    if (!drawerEl) return;
    if (masterBtn) {
      masterBtn.textContent = state.enabled ? 'FX: ON' : 'FX: OFF';
      masterBtn.classList.toggle('act', !!state.enabled);
    }
    if (limiterBtn) limiterBtn.classList.toggle('act', !!state.limiter);
    if (visBtn) visBtn.classList.toggle('act', !!state.visualizer);
    if (clutchBtn) clutchBtn.classList.toggle('act', !!clutchActive);
    Object.keys(presetBtns).forEach(k => {
      presetBtns[k].classList.toggle('act', state.preset === k);
    });
    for (let i = 0; i < BANDS.length; i++) {
      if (sliderEls[i]) sliderEls[i].value = String(state.gains[i]);
      if (valLabelEls[i]) {
        const g = state.gains[i];
        valLabelEls[i].textContent = (g > 0 ? '+' : '') + g;
      }
    }
    if (boostSlider) boostSlider.value = String(state.boostPct);
    if (boostLabel) boostLabel.textContent = state.boostPct + '%';
    if (bassSlider) bassSlider.value = String(state.bassDb);
    if (bassLabel) bassLabel.textContent = '+' + state.bassDb + ' dB';
    updateTimerUi();
  }

  function updateTimerUi() {
    const active = sleepEndAt > 0 && sleepEndAt > Date.now();
    const txt = active ? formatRemaining(sleepEndAt - Date.now()) : '';
    if (pillBtn) {
      pillBtn.textContent = active ? ('FX · ' + txt) : (state.enabled ? 'FX' : 'FX (Off)');
    }
    if (timerBadge) {
      timerBadge.textContent = active ? ('Осталось: ' + txt) : 'Сон: выкл';
    }
  }

  function buildUi() {
    if (pillBtn) return;
    injectStyles();

    pillBtn = document.createElement('button');
    pillBtn.id = 'aw-fx-pill';
    pillBtn.title = 'Audio Studio (Ctrl+E): 10-band EQ, Bass Boost, Booster 300%, Visualizer, Sleep Timer';
    pillBtn.textContent = state.enabled ? 'FX' : 'FX (Off)';
    pillBtn.onclick = () => window.__awToggleAudioFx();
    document.documentElement.appendChild(pillBtn);

    drawerEl = document.createElement('div');
    drawerEl.id = 'aw-fx-drawer';

    const hd = document.createElement('div');
    hd.className = 'aw-fx-hd';
    const title = document.createElement('div');
    title.className = 'aw-fx-title';
    title.textContent = 'Audio Studio · EQ & Booster';

    const hdBtns = document.createElement('div');
    hdBtns.style.cssText = 'display:flex;gap:6px;align-items:center;';
    masterBtn = document.createElement('button');
    masterBtn.className = 'aw-fx-btn';
    masterBtn.onclick = () => {
      state.enabled = !state.enabled;
      saveState();
      applyAudioParams(true);
      updateUiFromState();
    };
    const closeBtn = document.createElement('button');
    closeBtn.className = 'aw-fx-btn';
    closeBtn.textContent = '×';
    closeBtn.onclick = () => window.__awToggleAudioFx(false);
    hdBtns.appendChild(masterBtn);
    hdBtns.appendChild(closeBtn);
    hd.appendChild(title);
    hd.appendChild(hdBtns);
    drawerEl.appendChild(hd);

    const presetsRow = document.createElement('div');
    presetsRow.className = 'aw-fx-presets';
    Object.keys(PRESETS).forEach(key => {
      const b = document.createElement('button');
      b.className = 'aw-fx-btn';
      b.textContent = PRESETS[key].name;
      b.onclick = () => {
        const p = PRESETS[key];
        state.preset = key;
        state.gains = p.gains.slice();
        state.bassDb = p.bass;
        state.boostPct = p.boost;
        state.enabled = true;
        saveState();
        applyAudioParams(true);
        updateUiFromState();
      };
      presetBtns[key] = b;
      presetsRow.appendChild(b);
    });
    drawerEl.appendChild(presetsRow);

    const eqGrid = document.createElement('div');
    eqGrid.className = 'aw-fx-eq';
    sliderEls = [];
    valLabelEls = [];
    for (let i = 0; i < BANDS.length; i++) {
      const col = document.createElement('div');
      col.className = 'aw-eq-col';

      const val = document.createElement('div');
      val.className = 'aw-eq-val';

      const wrap = document.createElement('div');
      wrap.className = 'aw-eq-wrap';
      const rng = document.createElement('input');
      rng.type = 'range';
      rng.className = 'aw-eq-range';
      rng.min = '-12';
      rng.max = '12';
      rng.step = '1';
      rng.oninput = () => {
        state.gains[i] = Number(rng.value) || 0;
        state.preset = 'custom';
        saveState();
        applyAudioParams(true);
        updateUiFromState();
      };
      wrap.appendChild(rng);

      const lbl = document.createElement('div');
      lbl.className = 'aw-eq-lbl';
      lbl.textContent = BAND_LABELS[i];

      col.appendChild(val);
      col.appendChild(wrap);
      col.appendChild(lbl);
      eqGrid.appendChild(col);
      sliderEls.push(rng);
      valLabelEls.push(val);
    }
    drawerEl.appendChild(eqGrid);

    const boostRow = document.createElement('div');
    boostRow.className = 'aw-fx-row';
    const boostLblTitle = document.createElement('label');
    boostLblTitle.textContent = 'Громкость (Booster)';
    boostSlider = document.createElement('input');
    boostSlider.type = 'range';
    boostSlider.min = '50';
    boostSlider.max = '300';
    boostSlider.step = '5';
    boostSlider.oninput = () => {
      state.boostPct = Number(boostSlider.value) || 100;
      state.preset = 'custom';
      saveState();
      applyAudioParams(true);
      updateUiFromState();
    };
    boostLabel = document.createElement('span');
    boostLabel.className = 'aw-fx-num';
    boostRow.appendChild(boostLblTitle);
    boostRow.appendChild(boostSlider);
    boostRow.appendChild(boostLabel);
    drawerEl.appendChild(boostRow);

    const bassRow = document.createElement('div');
    bassRow.className = 'aw-fx-row';
    const bassLblTitle = document.createElement('label');
    bassLblTitle.textContent = 'Bass Boost (85 Hz)';
    bassSlider = document.createElement('input');
    bassSlider.type = 'range';
    bassSlider.min = '0';
    bassSlider.max = '15';
    bassSlider.step = '1';
    bassSlider.oninput = () => {
      state.bassDb = Number(bassSlider.value) || 0;
      state.preset = 'custom';
      saveState();
      applyAudioParams(true);
      updateUiFromState();
    };
    bassLabel = document.createElement('span');
    bassLabel.className = 'aw-fx-num';
    bassRow.appendChild(bassLblTitle);
    bassRow.appendChild(bassSlider);
    bassRow.appendChild(bassLabel);
    drawerEl.appendChild(bassRow);

    const toggles = document.createElement('div');
    toggles.className = 'aw-fx-toggles';
    limiterBtn = document.createElement('button');
    limiterBtn.className = 'aw-fx-btn';
    limiterBtn.textContent = 'Лимитер (без хрипа)';
    limiterBtn.onclick = () => {
      state.limiter = !state.limiter;
      saveState();
      applyAudioParams(true);
      updateUiFromState();
    };
    visBtn = document.createElement('button');
    visBtn.className = 'aw-fx-btn';
    visBtn.textContent = 'Визуализатор спектра';
    visBtn.onclick = () => {
      state.visualizer = !state.visualizer;
      saveState();
      updateUiFromState();
      if (state.visualizer) startVisualizerLoop();
      else if (visCanvas) visCanvas.style.opacity = '0';
    };
    clutchBtn = document.createElement('button');
    clutchBtn.className = 'aw-fx-btn';
    clutchBtn.textContent = 'Clutch 12%';
    clutchBtn.title = 'Приглушить музыку для шагов (Ctrl+Alt+C)';
    clutchBtn.onclick = () => {
      if (window.__awToggleClutch) window.__awToggleClutch();
    };
    toggles.appendChild(limiterBtn);
    toggles.appendChild(visBtn);
    toggles.appendChild(clutchBtn);
    drawerEl.appendChild(toggles);

    const sleepRow = document.createElement('div');
    sleepRow.className = 'aw-fx-sleep';
    timerBadge = document.createElement('span');
    timerBadge.style.cssText = 'font-weight:500;color:#d6d6d6;font-size:11.5px;';
    const sleepBtns = document.createElement('div');
    sleepBtns.className = 'aw-fx-sleep-btns';
    [15, 30, 45, 60].forEach(m => {
      const sb = document.createElement('button');
      sb.className = 'aw-fx-btn';
      sb.textContent = m + 'м';
      sb.onclick = () => setSleepMinutes(m);
      sleepBtns.appendChild(sb);
    });
    const offBtn = document.createElement('button');
    offBtn.className = 'aw-fx-btn';
    offBtn.textContent = 'Выкл';
    offBtn.onclick = () => clearSleepTimer(true);
    sleepBtns.appendChild(offBtn);

    sleepRow.appendChild(timerBadge);
    sleepRow.appendChild(sleepBtns);
    drawerEl.appendChild(sleepRow);

    document.documentElement.appendChild(drawerEl);
    updateUiFromState();
  }

  window.__awGetFftSnapshot = function (targetBuf) {
    let curAnalyser = getActiveAnalyser();
    if (anyPlaying() && !curAnalyser) {
      ensureGraph();
      scanExistingMedia();
      curAnalyser = getActiveAnalyser();
    }
    if (!curAnalyser) return null;
    try {
      const binCount = curAnalyser.frequencyBinCount;
      if (!binCount) return null;
      const buf = (targetBuf instanceof Uint8Array && targetBuf.length === binCount)
        ? targetBuf
        : ((fftBuf && fftBuf.length === binCount) ? fftBuf : (fftBuf = new Uint8Array(binCount)));
      curAnalyser.getByteFrequencyData(buf);
      const actx = curAnalyser.context;
      return {
        bins: buf,
        binCount: binCount,
        fftSize: curAnalyser.fftSize || (binCount * 2),
        sampleRate: (actx && actx.sampleRate) ? actx.sampleRate : 48000,
        playing: anyPlaying()
      };
    } catch (_) {
      return null;
    }
  };

  window.__awGetSpectrum = function (barCount) {
    const count = Math.max(8, Math.min(64, Number(barCount) || 48));
    if (!state.visualizer) return [];
    let curAnalyser = getActiveAnalyser();
    if (anyPlaying() && !curAnalyser) {
      ensureGraph();
      scanExistingMedia();
      curAnalyser = getActiveAnalyser();
    }
    if (!curAnalyser) return null;
    try {
      const sampled = sampleLogSpectrum(curAnalyser, count);
      return sampled ? Array.from(sampled) : null;
    } catch (_) {
      return null;
    }
  };

  window.__awToggleAudioFx = function (force) {
    buildUi();
    ensureGraph();
    scanExistingMedia();
    applyAudioParams(true);
    drawerOpen = typeof force === 'boolean' ? force : !drawerOpen;
    if (drawerEl) drawerEl.classList.toggle('open', drawerOpen);
    updateUiFromState();
  };

  window.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && String(e.key || '').toLowerCase() === 'e') {
      e.preventDefault();
      window.__awToggleAudioFx();
    } else if (e.key === 'Escape' && drawerOpen) {
      window.__awToggleAudioFx(false);
    }
  }, true);

  function init() {
    buildUi();
    ensureVisualizer();
    scanExistingMedia();
    startVisualizerLoop();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
  setInterval(scanExistingMedia, 2500);
})();
