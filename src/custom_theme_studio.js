(function () {
  if (window.top !== window) return;
  if (window.__awCustomStudioLoaded) return;
  window.__awCustomStudioLoaded = true;

  const CFG_KEY = 'aw_custom_studio_v2';
  const DB_NAME = 'AuraWaveCustomStudioDB';
  const STORE_NAME = 'photos';
  const PAGE_PRESETS = [
    { key: '*', label: 'All Pages (Default)' },
    { key: '/discover', label: 'Home (/discover)' },
    { key: '/you/likes', label: 'Likes (/you/likes)' },
    { key: '/you/library', label: 'Library (/you/library)' },
    { key: '/feed', label: 'Feed (/feed)' },
    { key: '/search', label: 'Search (/search)' },
  ];
  const REGIONS = [
    { key: 'global', label: 'Global', always: true },
    { key: 'main', label: 'Main Content' },
    { key: 'sidebar', label: 'Sidebar' },
    { key: 'header', label: 'Header' },
    { key: 'player', label: 'Player Bar' },
    { key: 'lyrics', label: 'Lyrics' },
  ];
  const INTERVALS = [
    { s: 10, label: '10s' },
    { s: 30, label: '30s' },
    { s: 60, label: '60s' },
    { s: 180, label: '3m' },
    { s: 300, label: '5m' },
  ];

  const LAYOUT_REGIONS = [
    { key: 'main', label: 'Main Content' },
    { key: 'sidebar', label: 'Sidebar' },
    { key: 'header', label: 'Header' },
    { key: 'player', label: 'Player Bar' },
    { key: 'lyrics', label: 'Lyrics' },
  ];
  const HIDEABLE_PANELS = [
    { key: 'header', label: 'Header' },
    { key: 'sidebar', label: 'Sidebar' },
    { key: 'player', label: 'Player Bar' },
    { key: 'main', label: 'Main Content' },
  ];
  const SIZE_SPECS = {
    sidebar: { field: 'sidebarWidth', label: 'Width', short: 'W', min: 200, max: 520, fallback: 300, unit: 'px' },
    main: { field: 'mainMaxWidth', label: 'Max Width', short: 'W', min: 800, max: 1920, fallback: 1240, unit: 'px' },
    header: { field: 'headerHeight', label: 'Height', short: 'H', min: 36, max: 80, fallback: 46, unit: 'px' },
    player: { field: 'playerHeight', label: 'Height', short: 'H', min: 40, max: 88, fallback: 48, unit: 'px' },
  };
  const SIDEBAR_H_SPEC = { field: 'sidebarHeight', label: 'Max Height', short: 'H', min: 240, max: 1200, fallback: 600, unit: 'px' };
  const IFRAME_SEL = 'iframe.webiEmbeddedModuleIframe, iframe[src*="/n/embeds/"]';

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }
  function defaultPanelLayout() {
    return { radius: null, pad: null, scale: null, offsetX: 0, offsetY: 0 };
  }
  function defaultLayout() {
    return {
      hiddenRegions: {},
      hiddenBlocks: {},
      sidebarPos: 'right',
      sidebarWidth: null,
      sidebarHeight: null,
      sidebarOrder: [],
      mainMaxWidth: null,
      headerHeight: null,
      playerHeight: null,
      panels: {
        main: defaultPanelLayout(),
        sidebar: defaultPanelLayout(),
        header: defaultPanelLayout(),
        player: defaultPanelLayout(),
        lyrics: defaultPanelLayout(),
      },
    };
  }
  function normalizeLayout(raw) {
    const base = defaultLayout();
    if (!raw || typeof raw !== 'object') return base;
    if (raw.hiddenRegions && typeof raw.hiddenRegions === 'object') {
      for (const [k, v] of Object.entries(raw.hiddenRegions)) {
        if (v) base.hiddenRegions[k] = true;
      }
    }
    if (raw.hiddenBlocks && typeof raw.hiddenBlocks === 'object') {
      for (const [k, v] of Object.entries(raw.hiddenBlocks)) {
        if (v && typeof v === 'object' && typeof v.selector === 'string' && v.selector.trim()) {
          const entry = { selector: v.selector.trim(), label: String(v.label || k) };
          if (v.panel === 'sidebar' || v.panel === 'header' || v.panel === 'main') entry.panel = v.panel;
          base.hiddenBlocks[k] = entry;
        }
      }
    }
    if (Array.isArray(raw.sidebarOrder)) {
      const seen = new Set();
      for (const item of raw.sidebarOrder) {
        const slug = String(item || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
        if (slug && !seen.has(slug)) {
          seen.add(slug);
          base.sidebarOrder.push(slug);
        }
      }
    }
    base.sidebarPos = raw.sidebarPos === 'left' ? 'left' : 'right';
    for (const spec of [...Object.values(SIZE_SPECS), SIDEBAR_H_SPEC]) {
      const n = raw[spec.field];
      if (typeof n === 'number' && isFinite(n)) {
        base[spec.field] = clamp(Math.round(n), spec.min, spec.max);
      }
    }
    if (raw.panels && typeof raw.panels === 'object') {
      for (const r of LAYOUT_REGIONS) {
        const pr = raw.panels[r.key];
        if (!pr || typeof pr !== 'object') continue;
        const p = defaultPanelLayout();
        if (typeof pr.radius === 'number' && isFinite(pr.radius)) p.radius = clamp(Math.round(pr.radius), 0, 24);
        if (typeof pr.pad === 'number' && isFinite(pr.pad)) p.pad = clamp(Math.round(pr.pad), 0, 40);
        if (typeof pr.scale === 'number' && isFinite(pr.scale)) p.scale = clamp(Math.round(pr.scale), 80, 120);
        if (typeof pr.offsetX === 'number' && isFinite(pr.offsetX)) p.offsetX = clamp(Math.round(pr.offsetX), -2000, 2000);
        if (typeof pr.offsetY === 'number' && isFinite(pr.offsetY)) p.offsetY = clamp(Math.round(pr.offsetY), -2000, 2000);
        base.panels[r.key] = p;
      }
    }
    return base;
  }

  function defaultRegion(enabled) {
    return { enabled: !!enabled, color: '#14141a', opacity: 0.72, blur: 6, dim: 15, photos: [] };
  }
  function defaultPage() {
    return {
      interval: 30,
      regions: {
        global: defaultRegion(true),
        main: defaultRegion(false),
        sidebar: defaultRegion(false),
        header: defaultRegion(false),
        player: defaultRegion(false),
        lyrics: defaultRegion(false),
      },
    };
  }
  function defaultConfig() {
    return {
      general: { accent: '#a855f7', autoPhotoAccent: true, cardOpacity: 0.72, blur: 6, dim: 15, tint: '#14141a' },
      pages: { '*': defaultPage() },
      layout: defaultLayout(),
    };
  }

  function loadConfig() {
    try {
      const raw = localStorage.getItem(CFG_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        const base = defaultConfig();
        if (d && typeof d === 'object') {
          if (d.general && typeof d.general === 'object') {
            base.general = Object.assign(base.general, d.general);
            if (typeof base.general.autoPhotoAccent !== 'boolean') base.general.autoPhotoAccent = true;
          }
          if (d.pages && typeof d.pages === 'object') {
            base.pages = {};
            for (const [pk, pv] of Object.entries(d.pages)) {
              const p = defaultPage();
              if (pv && typeof pv === 'object') {
                if (typeof pv.interval === 'number') p.interval = pv.interval;
                if (pv.regions && typeof pv.regions === 'object') {
                  for (const r of REGIONS) {
                    if (pv.regions[r.key] && typeof pv.regions[r.key] === 'object') {
                      p.regions[r.key] = Object.assign(defaultRegion(r.always), pv.regions[r.key]);
                      if (!Array.isArray(p.regions[r.key].photos)) p.regions[r.key].photos = [];
                    }
                  }
                }
              }
              base.pages[pk] = p;
            }
            if (!base.pages['*']) base.pages['*'] = defaultPage();
          }
          if (d.layout && typeof d.layout === 'object') {
            base.layout = normalizeLayout(d.layout);
          }
        }
        return base;
      }
    } catch (_) {}
    return defaultConfig();
  }

  let cfg = loadConfig();
  function saveConfig() {
    try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (_) {}
  }

  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return '20,20,26';
    const n = parseInt(m[1], 16);
    return ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255);
  }
  function lumFromHex(hex) {
    const parts = hexToRgb(hex).split(',').map(Number);
    return (parts[0] * 299 + parts[1] * 587 + parts[2] * 114) / 1000;
  }
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case r: h = (g - b) / d + (g < b ? 6 : 0); break;
        case g: h = (b - r) / d + 2; break;
        case b: h = (r - g) / d + 4; break;
      }
      h /= 6;
    }
    return [h, s, l];
  }
  function hslToHex(h, s, l) {
    const hue2rgb = (p, q, t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    let r, g, b;
    if (s === 0) {
      r = g = b = l;
    } else {
      const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      const p = 2 * l - q;
      r = hue2rgb(p, q, h + 1 / 3);
      g = hue2rgb(p, q, h);
      b = hue2rgb(p, q, h - 1 / 3);
    }
    const toHex = x => Math.round(clamp(x * 255, 0, 255)).toString(16).padStart(2, '0');
    return '#' + toHex(r) + toHex(g) + toHex(b);
  }
  const photoAccentCache = new Map();
  let accentExtractSeq = 0;
  let currentAppliedAccent = '';

  function extractPhotoAccent(photoId, dataUrl) {
    if (!photoId || !dataUrl) return Promise.resolve(null);
    if (photoAccentCache.has(photoId)) return Promise.resolve(photoAccentCache.get(photoId));
    return new Promise(resolve => {
      try {
        const img = new Image();
        if (/^https?:/i.test(dataUrl)) img.crossOrigin = 'anonymous';
        img.onload = () => {
          try {
            const c = document.createElement('canvas');
            c.width = 24;
            c.height = 24;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            if (!ctx) { resolve(null); return; }
            ctx.drawImage(img, 0, 0, 24, 24);
            const data = ctx.getImageData(0, 0, 24, 24).data;
            const bins = new Float64Array(36);
            const binR = new Float64Array(36);
            const binG = new Float64Array(36);
            const binB = new Float64Array(36);
            let wSum = 0;
            for (let i = 0; i < data.length; i += 4) {
              if (data[i + 3] < 180) continue;
              const r = data[i], g = data[i + 1], b = data[i + 2];
              const [h, s, l] = rgbToHsl(r, g, b);
              if (l < 0.06 || l > 0.94 || s < 0.10) continue;
              const lWeight = Math.max(0.25, 1 - Math.abs(l - 0.50) * 1.15);
              const score = Math.pow(s, 1.15) * lWeight;
              if (score <= 0.02) continue;
              const idx = Math.min(35, Math.floor(h * 36));
              bins[idx] += score;
              binR[idx] += r * score;
              binG[idx] += g * score;
              binB[idx] += b * score;
              wSum += score;
            }
            if (wSum < 0.10) {
              let fr = 0, fg = 0, fb = 0, fw = 0;
              for (let i = 0; i < data.length; i += 4) {
                if (data[i + 3] < 180) continue;
                const r = data[i], g = data[i + 1], b = data[i + 2];
                const [, s, l] = rgbToHsl(r, g, b);
                if (l < 0.04 || l > 0.96 || s < 0.04) continue;
                const w = s + 0.05;
                fr += r * w; fg += g * w; fb += b * w; fw += w;
              }
              if (fw <= 0) {
                photoAccentCache.set(photoId, null);
                resolve(null);
                return;
              }
              const [fh, fs, fl] = rgbToHsl(fr / fw, fg / fw, fb / fw);
              const fHex = hslToHex(fh, clamp(fs * 1.35 + 0.20, 0.45, 0.85), clamp(fl, 0.50, 0.66));
              photoAccentCache.set(photoId, fHex);
              resolve(fHex);
              return;
            }
            let winIdx = -1, winScore = 0;
            for (let i = 0; i < 36; i++) {
              const smooth = bins[i] + 0.5 * bins[(i + 35) % 36] + 0.5 * bins[(i + 1) % 36];
              if (smooth > winScore) { winScore = smooth; winIdx = i; }
            }
            if (winIdx < 0 || bins[winIdx] <= 0) {
              photoAccentCache.set(photoId, null);
              resolve(null);
              return;
            }
            let sr = 0, sg = 0, sb = 0, sw = 0;
            for (const off of [-1, 0, 1]) {
              const j = (winIdx + off + 36) % 36;
              const wt = off === 0 ? 1 : 0.5;
              sr += binR[j] * wt; sg += binG[j] * wt; sb += binB[j] * wt; sw += bins[j] * wt;
            }
            const [h, s, l] = rgbToHsl(sr / sw, sg / sw, sb / sw);
            const normS = clamp(s < 0.50 ? s * 1.35 + 0.20 : s, 0.55, 0.92);
            const normL = clamp(l, 0.50, 0.66);
            const hex = hslToHex(h, normS, normL);
            photoAccentCache.set(photoId, hex);
            resolve(hex);
          } catch (_) {
            resolve(null);
          }
        };
        img.onerror = () => resolve(null);
        img.src = dataUrl;
      } catch (_) {
        resolve(null);
      }
    });
  }
  function pickActiveAccentPhoto(page) {
    if (!page || !page.regions) return null;
    const order = ['main', 'global', 'sidebar', 'header', 'player', 'lyrics'];
    for (const key of order) {
      const reg = page.regions[key];
      if (!reg) continue;
      if (key !== 'global' && !reg.enabled) continue;
      if (Array.isArray(reg.photos) && reg.photos.length > 0) {
        const ph = reg.photos[slideIdx[key] % reg.photos.length];
        if (ph && ph.id) return ph;
      }
    }
    return null;
  }
  function syncAccentUi(hex) {
    if (!studioEl || !hex) return;
    const inEl = studioEl.querySelector('#awcs-accent');
    if (inEl && document.activeElement !== inEl && inEl.value.toLowerCase() !== hex.toLowerCase()) {
      inEl.value = hex;
    }
    const lblEl = studioEl.querySelector('#awcs-accent-v');
    if (lblEl) lblEl.textContent = hex;
  }
  function clearAccentOverrides() {
    window.__awPhotoAccentActive = false;
    const accSt = document.getElementById('aw-custom-studio-style');
    if (accSt) accSt.textContent = '';
    const root = document.documentElement;
    if (root && root.style.getPropertyPriority('--sc-accent') === 'important') {
      root.style.removeProperty('--sc-accent');
      root.style.removeProperty('--sc-accent-rgb');
      root.style.removeProperty('--sc-accent-text');
    }
  }
  function applyAccentVars(hex, photoActive) {
    const fallback = /^#[0-9a-f]{6}$/i.test(String(cfg.general.accent || '').trim()) ? String(cfg.general.accent).trim().toLowerCase() : '#a855f7';
    const clean = /^#[0-9a-f]{6}$/i.test(String(hex || '').trim()) ? String(hex).trim().toLowerCase() : fallback;
    const accRgb = hexToRgb(clean);
    const accText = lumFromHex(clean) > 175 ? '#06131a' : '#ffffff';
    window.__awPhotoAccentActive = !!photoActive;
    const accSt = ensureStyleEl('aw-custom-studio-style');
    if (accSt) {
      accSt.textContent = `html[data-sc-theme='custom']{--sc-accent:${clean}!important;--sc-accent-rgb:${accRgb}!important;--sc-accent-text:${accText}!important;}`;
    }
    const root = document.documentElement;
    if (root) {
      root.style.setProperty('--sc-accent', clean, 'important');
      root.style.setProperty('--sc-accent-rgb', accRgb, 'important');
      root.style.setProperty('--sc-accent-text', accText, 'important');
    }
    currentAppliedAccent = clean;
    if (window.__awCustomEmbedState) {
      window.__awCustomEmbedState.accent = clean;
      window.__awCustomEmbedState.key = `${window.__awCustomEmbedState.baseKey}|${clean}`;
    }
    if (window.__awFixIfr) window.__awFixIfr();
    syncAccentUi(clean);
    return clean;
  }
  function defaultToolbarPrefs() {
    return { height: 38, customBgEnabled: false, customBg: '#202024', size: 'm' };
  }
  function getToolbarPrefs() {
    const src = window.__awToolbarPrefs && typeof window.__awToolbarPrefs === 'object'
      ? window.__awToolbarPrefs
      : defaultToolbarPrefs();
    return {
      height: typeof src.height === 'number' ? clamp(Math.round(src.height), 32, 64) : 38,
      customBgEnabled: !!src.customBgEnabled,
      customBg: /^#[0-9a-f]{6}$/i.test(String(src.customBg || '')) ? String(src.customBg) : '#202024',
      size: (src.size === 's' || src.size === 'm' || src.size === 'l') ? src.size : 'm',
    };
  }
  function postHostIpc(obj) {
    try {
      if (window.ipc && typeof window.ipc.postMessage === 'function') {
        window.ipc.postMessage(JSON.stringify(obj));
      }
    } catch (_) {}
  }
  function sendToolbarPrefs(patch) {
    const cur = getToolbarPrefs();
    const next = patch.reset ? defaultToolbarPrefs() : Object.assign({}, cur, patch);
    window.__awToolbarPrefs = next;
    postHostIpc(Object.assign({ type: 'setToolbarPrefs' }, patch));
  }
  window.__awSetToolbarPrefs = function (prefs) {
    if (prefs && typeof prefs === 'object') {
      window.__awToolbarPrefs = prefs;
      if (isOpen && selRegion === 'toolbar') renderStudio();
    }
  };

  function regionLabel(key) {
    if (key === 'toolbar') return 'Top Toolbar';
    const r = REGIONS.find(x => x.key === key);
    return r ? r.label : 'Global';
  }

  // --- IndexedDB photo storage ---
  let dbPromise = null;
  const urlCache = new Map();

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      } catch (e) {
        reject(e);
      }
    });
    return dbPromise;
  }

  function compressImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        try {
          const MAX = 1920;
          let w = img.naturalWidth || img.width || 1280;
          let h = img.naturalHeight || img.height || 720;
          if (w > MAX || h > MAX) {
            const sc = MAX / Math.max(w, h);
            w = Math.max(1, Math.round(w * sc));
            h = Math.max(1, Math.round(h * sc));
          }
          const c = document.createElement('canvas');
          c.width = w;
          c.height = h;
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          c.toBlob(
            blob => {
              if (blob) resolve({ blob, width: w, height: h });
              else resolve({ blob: file, width: w, height: h });
            },
            'image/webp',
            0.86
          );
        } catch (_) {
          resolve({ blob: file, width: img.naturalWidth || 0, height: img.naturalHeight || 0 });
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Invalid image'));
      };
      img.src = url;
    });
  }

  async function dbPutPhoto(file) {
    const db = await openDb();
    const { blob, width, height } = await compressImage(file);
    const id = 'ph_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    const rec = { id, blob, width, height, name: file.name || 'Photo' };
    await new Promise((res, rej) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(rec);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    const objUrl = URL.createObjectURL(blob);
    urlCache.set(id, objUrl);
    return { id, name: rec.name, posX: 50, posY: 50, zoom: 100 };
  }

  async function dbGetUrl(id) {
    if (!id) return null;
    if (urlCache.has(id)) return urlCache.get(id);
    try {
      const db = await openDb();
      const rec = await new Promise((res, rej) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const r = tx.objectStore(STORE_NAME).get(id);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      if (rec && rec.blob) {
        const objUrl = URL.createObjectURL(rec.blob);
        urlCache.set(id, objUrl);
        return objUrl;
      }
    } catch (_) {}
    return null;
  }

  async function dbDeletePhoto(id) {
    if (!id) return;
    if (urlCache.has(id)) {
      URL.revokeObjectURL(urlCache.get(id));
      urlCache.delete(id);
    }
    photoAccentCache.delete(id);
    try {
      const db = await openDb();
      await new Promise((res, rej) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
    } catch (_) {}
  }

  // --- Route matching ---
  function normPath(p) {
    let s = String(p || '/').split('?')[0].split('#')[0];
    if (s.length > 1 && s.endsWith('/')) s = s.slice(0, -1);
    return s || '/';
  }

  function resolvePageConfig(pathname) {
    const p = normPath(pathname);
    if (cfg.pages[p]) return { key: p, page: cfg.pages[p] };
    let bestKey = '*';
    let bestLen = 0;
    for (const k of Object.keys(cfg.pages)) {
      if (k === '*') continue;
      if (p === k || p.startsWith(k + '/')) {
        if (k.length > bestLen) {
          bestLen = k.length;
          bestKey = k;
        }
      }
    }
    return { key: bestKey, page: cfg.pages[bestKey] || cfg.pages['*'] };
  }

  // --- Live rendering layers & slideshow ---
  let activeLayer = 0;
  let slideIdx = { global: 0, main: 0, sidebar: 0, header: 0, player: 0, lyrics: 0 };
  let slideTimer = 0;
  let lastRoute = normPath(location.pathname);
  let lastGlobalPhotoKey = '';

  function ensureLayers() {
    if (!document.body) return null;
    let a = document.getElementById('aw-cs-bg-a');
    let b = document.getElementById('aw-cs-bg-b');
    let dim = document.getElementById('aw-cs-dim');
    if (!a) {
      a = document.createElement('div');
      a.id = 'aw-cs-bg-a';
      a.className = 'aw-cs-bg-layer';
      document.body.prepend(a);
    }
    if (!b) {
      b = document.createElement('div');
      b.id = 'aw-cs-bg-b';
      b.className = 'aw-cs-bg-layer';
      document.body.prepend(b);
    }
    if (!dim) {
      dim = document.createElement('div');
      dim.id = 'aw-cs-dim';
      document.body.prepend(dim);
    }
    return { a, b, dim };
  }

  function ensureStyleEl(id) {
    let st = document.getElementById(id);
    if (!st) {
      const parent = document.head || document.documentElement;
      if (!parent) return null;
      st = document.createElement('style');
      st.id = id;
      parent.appendChild(st);
    }
    return st;
  }

  function isCustomActive() {
    return document.documentElement && document.documentElement.dataset.scTheme === 'custom';
  }

  function bgSizeCss(zoom) {
    const z = Math.max(25, Math.min(300, Number(zoom) || 100));
    return `${z}% auto`;
  }

  async function applyGlobalPhoto(photo, blurPx, dimPct, forceImmediate) {
    const layers = ensureLayers();
    if (!layers) return;

    if (!photo) {
      layers.dim.style.opacity = '0';
      layers.dim.style.background = 'transparent';
      layers.a.style.opacity = '0';
      layers.b.style.opacity = '0';
      lastGlobalPhotoKey = '';
      return;
    }
    const url = await dbGetUrl(photo.id);
    if (!url) {
      layers.dim.style.opacity = '0';
      layers.dim.style.background = 'transparent';
      layers.a.style.opacity = '0';
      layers.b.style.opacity = '0';
      return;
    }
    const dimAlpha = Math.max(0, Math.min(90, Number(dimPct) || 0)) / 100;
    layers.dim.style.background = `rgba(10,10,14,${dimAlpha.toFixed(2)})`;
    layers.dim.style.opacity = dimAlpha > 0 ? '1' : '0';
    const blur = Math.max(0, Math.min(24, Number(blurPx) || 0));
    const px = Math.max(0, Math.min(100, Number(photo.posX ?? 50)));
    const py = Math.max(0, Math.min(100, Number(photo.posY ?? 50)));
    const sz = bgSizeCss(photo.zoom);
    const photoKey = `${photo.id}|${px}|${py}|${sz}|${blur}`;

    const cur = activeLayer === 0 ? layers.a : layers.b;
    const nxt = activeLayer === 0 ? layers.b : layers.a;

    if (forceImmediate || lastGlobalPhotoKey.startsWith(photo.id + '|')) {
      cur.style.backgroundImage = `url("${url}")`;
      cur.style.backgroundPosition = `${px}% ${py}%`;
      cur.style.backgroundSize = sz;
      cur.style.filter = blur > 0 ? `blur(${blur}px)` : 'none';
      cur.style.transform = blur > 0 ? 'scale(1.06)' : 'none';
      cur.style.opacity = '1';
      nxt.style.opacity = '0';
      lastGlobalPhotoKey = photoKey;
      return;
    }

    nxt.style.backgroundImage = `url("${url}")`;
    nxt.style.backgroundPosition = `${px}% ${py}%`;
    nxt.style.backgroundSize = sz;
    nxt.style.filter = blur > 0 ? `blur(${blur}px)` : 'none';
    nxt.style.transform = blur > 0 ? 'scale(1.06)' : 'none';
    requestAnimationFrame(() => {
      nxt.style.opacity = '1';
      cur.style.opacity = '0';
      activeLayer = activeLayer === 0 ? 1 : 0;
    });
    lastGlobalPhotoKey = photoKey;
  }

  async function buildRegionCss(regionKey, regionCfg, selectors) {
    if (!regionCfg || !regionCfg.enabled) return '';
    const rgb = hexToRgb(regionCfg.color || cfg.general.tint);
    const op = Math.max(0, Math.min(1, Number(regionCfg.opacity ?? cfg.general.cardOpacity))).toFixed(2);
    let bgRule = `background-color:rgba(${rgb},${op})!important;`;
    if (regionCfg.photos && regionCfg.photos.length > 0) {
      const idx = slideIdx[regionKey] % regionCfg.photos.length;
      const ph = regionCfg.photos[idx];
      const url = await dbGetUrl(ph.id);
      if (url) {
        const px = Math.max(0, Math.min(100, Number(ph.posX ?? 50)));
        const py = Math.max(0, Math.min(100, Number(ph.posY ?? 50)));
        const sz = bgSizeCss(ph.zoom);
        const isFullPane = regionKey === 'main' || regionKey === 'sidebar';
        const attach = isFullPane ? 'background-attachment:fixed!important;' : '';
        const edgeExtend = regionKey === 'main'
          ? 'min-height:100vh!important;padding-bottom:64px!important;margin-bottom:0!important;'
          : (regionKey === 'sidebar' ? 'padding-bottom:64px!important;margin-bottom:0!important;' : '');
        bgRule = `background-color:transparent!important;background-image:url("${url}")!important;background-position:${px}% ${py}%!important;background-size:${sz}!important;background-repeat:no-repeat!important;${attach}${edgeExtend}`;
      }
    }
    const sel = selectors.startsWith('html') ? selectors : `html[data-sc-theme='custom'] ${selectors}`;
    return `${sel}{${bgRule}}`;
  }

  function ensureLayoutObj() {
    if (!cfg.layout || typeof cfg.layout !== 'object') cfg.layout = defaultLayout();
    if (!cfg.layout.hiddenRegions) cfg.layout.hiddenRegions = {};
    if (!cfg.layout.hiddenBlocks) cfg.layout.hiddenBlocks = {};
    if (!Array.isArray(cfg.layout.sidebarOrder)) cfg.layout.sidebarOrder = [];
    if (!cfg.layout.panels) cfg.layout.panels = defaultLayout().panels;
    return cfg.layout;
  }

  function hasLayoutEdits() {
    const l = ensureLayoutObj();
    if (Object.keys(l.hiddenRegions).some(k => l.hiddenRegions[k])) return true;
    if (Object.keys(l.hiddenBlocks).length > 0) return true;
    if (l.sidebarPos === 'left') return true;
    if (l.sidebarOrder.length > 0) return true;
    if (l.sidebarWidth !== null || l.sidebarHeight !== null || l.mainMaxWidth !== null || l.headerHeight !== null || l.playerHeight !== null) return true;
    for (const r of LAYOUT_REGIONS) {
      const p = l.panels[r.key];
      if (p && (p.radius !== null || p.pad !== null || p.scale !== null || (p.offsetX || 0) !== 0 || (p.offsetY || 0) !== 0)) return true;
    }
    return false;
  }

  function applyLayoutCss() {
    const st = ensureStyleEl('aw-custom-studio-layout');
    if (!st) return;
    if (!hasLayoutEdits()) {
      if (st.textContent) st.textContent = '';
      return;
    }
    const l = ensureLayoutObj();
    const parts = [];

    // 1. Hidden top-level regions
    if (l.hiddenRegions.header) {
      parts.push('.header,.header__spacer{display:none!important;}.l-container.l-content,.l-container{padding-top:0!important;}');
    }
    if (l.hiddenRegions.sidebar) {
      parts.push('.l-sidebar-right{display:none!important;}.l-fluid-fixed .l-main,.l-two-column .l-main{margin-right:0!important;margin-left:0!important;width:auto!important;max-width:100%!important;}');
    }
    if (l.hiddenRegions.player) {
      parts.push('.playControls{display:none!important;}');
    }
    if (l.hiddenRegions.main) {
      parts.push('.l-main{display:none!important;}');
    }
    if (l.hiddenRegions.lyrics) {
      parts.push('#scl-panel,#scl-page,#scl-overlay{display:none!important;}');
    }

    // 2. Hidden individual sidebar/home blocks
    for (const info of Object.values(l.hiddenBlocks)) {
      if (info && info.selector) {
        parts.push(`${info.selector}{display:none!important;}`);
      }
    }

    // 3. Sidebar width, max-height & position
    const sideHidden = !!l.hiddenRegions.sidebar;
    const sw = typeof l.sidebarWidth === 'number' ? clamp(Math.round(l.sidebarWidth), 200, 520) : null;
    const effSw = sw !== null ? sw : 300;
    const sh = typeof l.sidebarHeight === 'number' ? clamp(Math.round(l.sidebarHeight), SIDEBAR_H_SPEC.min, SIDEBAR_H_SPEC.max) : null;
    const effHh = typeof l.headerHeight === 'number' ? clamp(Math.round(l.headerHeight), 36, 80) : 46;
    const effPh = typeof l.playerHeight === 'number' ? clamp(Math.round(l.playerHeight), 40, 88) : 48;
    if (!sideHidden) {
      if (sh !== null) {
        parts.push(`html body .l-sidebar-right{bottom:auto!important;max-height:min(${sh}px,calc(100vh - ${Math.max(116, effHh + effPh + 22)}px))!important;overflow-y:auto!important;overflow-x:hidden!important;scrollbar-width:thin!important;padding-bottom:12px!important;box-sizing:border-box!important;}`);
      } else {
        parts.push(`html body .l-sidebar-right{bottom:${effPh + 12}px!important;max-height:calc(100vh - ${Math.max(116, effHh + effPh + 22)}px)!important;overflow-y:auto!important;overflow-x:hidden!important;scrollbar-width:thin!important;padding-bottom:12px!important;box-sizing:border-box!important;}`);
      }
      parts.push(`html body .l-sidebar-right>.streamSidebar{position:static!important;max-height:none!important;}`);
      if (sw !== null) {
        parts.push(`.l-sidebar-right{width:${sw}px!important;min-width:${sw}px!important;box-sizing:border-box!important;}`);
      }
      if (l.sidebarPos === 'left') {
        parts.push(`.l-fluid-fixed,.l-two-column{position:relative!important;}.l-fluid-fixed .l-sidebar-right,.l-two-column .l-sidebar-right{left:0!important;right:auto!important;order:-1!important;}.l-fluid-fixed .l-main,.l-two-column .l-main{margin-left:${effSw + 30}px!important;margin-right:0!important;}`);
      } else if (sw !== null) {
        parts.push(`.l-fluid-fixed .l-sidebar-right,.l-two-column .l-sidebar-right{right:0!important;left:auto!important;}.l-fluid-fixed .l-main,.l-two-column .l-main{margin-right:${effSw + 30}px!important;}`);
      }
      if (Array.isArray(l.sidebarOrder) && l.sidebarOrder.length > 0) {
        parts.push(`.l-sidebar-right,.l-sidebar-right [data-aw-mod-parent="1"]{display:flex!important;flex-direction:column!important;}.l-sidebar-right>*,.l-sidebar-right [data-aw-mod-parent="1"]>*{flex-shrink:0!important;order:999!important;}`);
        for (let i = 0; i < l.sidebarOrder.length; i++) {
          const safe = String(l.sidebarOrder[i] || '').replace(/[^a-zA-Z0-9_-]/g, '');
          if (safe) {
            parts.push(`.l-sidebar-right>[data-aw-mod="${safe}"],.l-sidebar-right [data-aw-mod-parent="1"]>[data-aw-mod="${safe}"]{order:${i}!important;}`);
          }
        }
      }
    }

    // 4. Main content max-width (strictly scoped so it never affects .playControls or .header__inner)
    if (typeof l.mainMaxWidth === 'number') {
      const mw = clamp(Math.round(l.mainMaxWidth), 800, 1920);
      parts.push(`.l-container.l-content,#content>.l-content,.l-fluid-fixed,.homeSduiEmbed{max-width:min(${mw}px,100%)!important;width:100%!important;box-sizing:border-box!important;}.l-container.l-content,#content>.l-content{margin-left:auto!important;margin-right:auto!important;}.l-main,.homeSduiEmbed{min-width:0!important;}.homeSduiEmbed iframe{max-width:100%!important;width:100%!important;box-sizing:border-box!important;}`);
    }

    // 5. Header height
    if (typeof l.headerHeight === 'number' && !l.hiddenRegions.header) {
      const hh = clamp(Math.round(l.headerHeight), 36, 80);
      parts.push(`.header,.header__inner{height:${hh}px!important;min-height:${hh}px!important;box-sizing:border-box!important;}.header__inner{max-width:1240px!important;margin:0 auto!important;padding:0 16px!important;display:flex!important;align-items:center!important;justify-content:space-between!important;background:transparent!important;border-bottom:none!important;}.header__left,.header__logo,.header__logoLink,.header__navWrapper,.header__navMenu,.header__navMenu>li,.header__middle,.header__search,.header__right,.header__userNav,.header__userNavItem{height:${hh}px!important;display:flex!important;align-items:center!important;float:none!important;}.header__navMenu>li>a,.header__link,.header__userNavButton,.header__userNavUsernameButton,.header__moreButton{height:${hh}px!important;line-height:1!important;padding-top:0!important;padding-bottom:0!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;}.headerSearch{display:flex!important;align-items:center!important;margin:0!important;}.headerSearch__submit{top:50%!important;transform:translateY(-50%)!important;margin-top:0!important;}.l-container.l-content{padding-top:${hh}px!important;}`);
    }

    // 6. Player bar protection & height (keep bottom player bar full-width and visible when not hidden)
    if (!l.hiddenRegions.player) {
      parts.push(`.playControls{position:fixed!important;left:0!important;right:0!important;bottom:0!important;width:100%!important;max-width:100%!important;z-index:1000!important;box-sizing:border-box!important;}.playControls__inner,.playControls__elements{max-width:100%!important;box-sizing:border-box!important;}`);
      if (typeof l.playerHeight === 'number') {
        const ph = clamp(Math.round(l.playerHeight), 40, 88);
        parts.push(`.playControls,.playControls__bg,.playControls__inner,.playControls__wrapper{height:${ph}px!important;min-height:${ph}px!important;box-sizing:border-box!important;}.playControls__elements{height:${ph}px!important;display:flex!important;align-items:center!important;}`);
      }
    }

    // 7. Per-panel radius, padding, scale, and free X/Y offset (translate)
    const PANEL_TARGETS = {
      main: { rad: '.l-main,.homeSduiEmbed', clip: '.homeSduiEmbed', pad: '.l-main', scale: '.l-main', padHOnly: false },
      sidebar: { rad: '.l-sidebar-right', clip: '.l-sidebar-right>.sidebarModule', pad: '.l-sidebar-right', scale: '.l-sidebar-right', padHOnly: false },
      header: { rad: '.header', clip: null, pad: '.header__inner', scale: '.header__inner', padHOnly: true },
      player: { rad: '.playControls,.playControls__inner,.playControls__bg', clip: null, pad: '.playControls__inner', scale: '.playControls__elements', padHOnly: true },
      lyrics: { rad: '#scl-panel,#scl-page #scl-page-tint', clip: '#scl-panel', pad: '#scl-panel', scale: '#scl-panel', padHOnly: false },
    };
    const MOVE_TARGETS = {
      main: '.l-main,#content>.homeSduiEmbed,.l-content>.homeSduiEmbed,.l-container>.homeSduiEmbed',
      sidebar: '.l-sidebar-right',
      header: '.header',
      player: '.playControls',
      lyrics: '#scl-panel,#scl-page,#scl-overlay',
    };
    for (const r of LAYOUT_REGIONS) {
      const p = l.panels[r.key];
      if (!p) continue;
      const t = PANEL_TARGETS[r.key];
      if (!t) continue;
      if (typeof p.radius === 'number') {
        const rad = clamp(Math.round(p.radius), 0, 24);
        parts.push(`${t.rad}{border-radius:${rad}px!important;}`);
        if (t.clip && rad > 0) parts.push(`${t.clip}{border-radius:${rad}px!important;overflow:hidden!important;}`);
      }
      if (typeof p.pad === 'number') {
        const pad = clamp(Math.round(p.pad), 0, 40);
        if (t.padHOnly) {
          parts.push(`${t.pad}{padding-left:${pad}px!important;padding-right:${pad}px!important;box-sizing:border-box!important;}`);
        } else {
          parts.push(`${t.pad}{padding:${pad}px!important;box-sizing:border-box!important;}`);
        }
      }
      if (typeof p.scale === 'number' && p.scale !== 100) {
        const sc = clamp(Math.round(p.scale), 80, 120);
        parts.push(`${t.scale}{zoom:${(sc / 100).toFixed(2)}!important;}`);
      }
      const ox = typeof p.offsetX === 'number' && isFinite(p.offsetX) ? clamp(Math.round(p.offsetX), -2000, 2000) : 0;
      const oy = typeof p.offsetY === 'number' && isFinite(p.offsetY) ? clamp(Math.round(p.offsetY), -2000, 2000) : 0;
      if (ox !== 0 || oy !== 0) {
        const mt = MOVE_TARGETS[r.key];
        if (mt) parts.push(`${mt}{translate:${ox}px ${oy}px!important;}`);
      }
    }

    st.textContent = parts.join('');
  }

  async function applyCustomTheme(forceImmediate) {
    applyLayoutCss();
    const baseSt = ensureStyleEl('aw-custom-studio-base');
    if (!baseSt) return;
    if (!baseSt.textContent) {
      baseSt.textContent = [
        '.aw-cs-bg-layer{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;z-index:-2;background-repeat:no-repeat;background-position:center;background-size:cover;pointer-events:none;opacity:0;transition:opacity .85s ease;will-change:opacity;}',
        '#aw-cs-dim{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;z-index:-1;pointer-events:none;background:transparent;opacity:0;}',
        'html:not([data-sc-theme="custom"]) .aw-cs-bg-layer,html:not([data-sc-theme="custom"]) #aw-cs-dim,html:not([data-sc-theme="custom"]) #aw-cs-fab{display:none!important;}',
        '#aw-cs-fab{position:fixed;right:14px;bottom:58px;z-index:2147483641;height:26px;padding:0 10px;border-radius:5px;border:1px solid rgba(255,255,255,.14);background:rgba(32,32,36,.92);color:#f3f3f3;font:600 11px/24px "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;cursor:pointer;backdrop-filter:blur(10px);transition:background .15s,border-color .15s;}',
        '#aw-cs-fab:hover{background:rgba(46,46,52,.98);border-color:var(--sc-accent,#a855f7);}',
        '#aw-cs-fab.hidden{display:none!important;}',
      ].join('');
    }

    const dynSt = ensureStyleEl('aw-custom-studio-dyn');
    if (!dynSt) return;
    if (!isCustomActive()) {
      accentExtractSeq++;
      currentAppliedAccent = '';
      clearAccentOverrides();
      dynSt.textContent = '';
      window.__awCustomEmbedState = null;
      return;
    }

    ensureFab();
    const { page } = resolvePageConfig(location.pathname);
    const g = cfg.general;
    const seq = ++accentExtractSeq;
    const autoPhotoOn = g.autoPhotoAccent !== false;
    const accentPhoto = autoPhotoOn ? pickActiveAccentPhoto(page) : null;
    const photoAccentActive = !!(autoPhotoOn && accentPhoto);
    let effAccent = g.accent || '#a855f7';
    if (photoAccentActive) {
      if (photoAccentCache.has(accentPhoto.id)) {
        const cachedAcc = photoAccentCache.get(accentPhoto.id);
        if (cachedAcc) effAccent = cachedAcc;
      } else {
        try {
          const accUrl = await dbGetUrl(accentPhoto.id);
          if (accUrl) {
            const extracted = await extractPhotoAccent(accentPhoto.id, accUrl);
            if (extracted) effAccent = extracted;
          }
        } catch (_) {}
        if (seq !== accentExtractSeq || !isCustomActive()) return;
      }
    }
    const tintRgb = hexToRgb(g.tint);
    const cardOp = Math.max(0.05, Math.min(1, Number(g.cardOpacity ?? 0.72))).toFixed(2);

    effAccent = applyAccentVars(effAccent, photoAccentActive);

    const glob = page.regions.global;
    const hasGlobalPhotos = !!(glob && glob.photos && glob.photos.length > 0);
    const mainReg = page.regions.main && page.regions.main.enabled ? page.regions.main : null;
    const sideReg = page.regions.sidebar && page.regions.sidebar.enabled ? page.regions.sidebar : null;
    const mainHasPhoto = !!(mainReg && Array.isArray(mainReg.photos) && mainReg.photos.length > 0);
    const sideHasPhoto = !!(sideReg && Array.isArray(sideReg.photos) && sideReg.photos.length > 0);
    const hasAnyBg = hasGlobalPhotos || mainHasPhoto || sideHasPhoto;

    if (hasGlobalPhotos) {
      const idx = slideIdx.global % glob.photos.length;
      await applyGlobalPhoto(glob.photos[idx], g.blur, g.dim, forceImmediate);
    } else {
      await applyGlobalPhoto(null, g.blur, g.dim, true);
    }

    const mainOverride = await buildRegionCss('main', page.regions.main, '#content');
    const sideOverride = await buildRegionCss('sidebar', page.regions.sidebar, '.l-sidebar-right');
    const hdrOverride = await buildRegionCss('header', page.regions.header, '.header');
    const plyOverride = await buildRegionCss('player', page.regions.player, "html[data-sc-theme='custom']:not(.sc-desktop-mini) .playControls");
    const lyrOverride = await buildRegionCss(
      'lyrics',
      page.regions.lyrics,
      '#scl-page #scl-page-tint, html[data-sc-theme="custom"] #scl-panel, html[data-sc-theme="custom"] #scl-overlay'
    );

    const lay = ensureLayoutObj();
    const effHh = typeof lay.headerHeight === 'number' ? clamp(Math.round(lay.headerHeight), 36, 80) : 46;
    const lyricsBaseCss = `html[data-sc-theme='custom']:not(.aw-lyrics-sync-bg) #scl-page{background:transparent!important;}html[data-sc-theme='custom']:not(.aw-lyrics-sync-bg) #scl-page #scl-page-bg,html[data-sc-theme='custom'] #scl-bg,html[data-sc-theme='custom'] #scl-backdrop{opacity:0!important;background:transparent!important;}`;

    const fullHeightCss = `html[data-sc-theme='custom'],html[data-sc-theme='custom'] body,html[data-sc-theme='custom'] #app,html[data-sc-theme='custom'] #content,html[data-sc-theme='custom'] .l-container.l-content,html[data-sc-theme='custom'] .l-fluid-fixed{min-height:100vh!important;box-sizing:border-box!important;}html[data-sc-theme='custom'] ::-webkit-scrollbar-track{background:transparent!important;}html[data-sc-theme='custom'] ::-webkit-scrollbar-thumb{background:rgba(255,255,255,.18)!important;border:2px solid transparent!important;background-clip:padding-box!important;}html[data-sc-theme='custom'] ::-webkit-scrollbar-thumb:hover{background:var(--sc-accent)!important;background-clip:padding-box!important;}`;

    const rootTransparent = hasAnyBg
      ? `html[data-sc-theme='custom'],html[data-sc-theme='custom'] body,html[data-sc-theme='custom'] #app{background:transparent!important;background-color:transparent!important;}`
      : '';

    const mainSeamlessCss = mainReg
      ? `html[data-sc-theme='custom'] .l-container,html[data-sc-theme='custom'] .l-content,html[data-sc-theme='custom'] .l-main,html[data-sc-theme='custom'] .l-fluid-fixed,html[data-sc-theme='custom'] .homeSduiEmbed,html[data-sc-theme='custom'] .stream__list,html[data-sc-theme='custom'] .searchList__item,html[data-sc-theme='custom'] .userMain__content{background:transparent!important;background-color:transparent!important;}`
      : `html[data-sc-theme='custom'] #content,html[data-sc-theme='custom'] .l-container,html[data-sc-theme='custom'] .l-content,html[data-sc-theme='custom'] .l-main,html[data-sc-theme='custom'] .l-fluid-fixed,html[data-sc-theme='custom'] .homeSduiEmbed,html[data-sc-theme='custom'] .stream__list,html[data-sc-theme='custom'] .searchList__item,html[data-sc-theme='custom'] .userMain__content{background:transparent!important;background-color:transparent!important;}`;

    const sideSeamlessCss = !sideReg
      ? `html[data-sc-theme='custom'] .l-sidebar-right,html[data-sc-theme='custom'] .streamSidebar{background:transparent!important;background-color:transparent!important;box-shadow:none!important;border:0!important;}`
      : `html[data-sc-theme='custom'] .streamSidebar{background:transparent!important;background-color:transparent!important;box-shadow:none!important;border:0!important;}`;

    const regionExtendCss = (mainHasPhoto || sideHasPhoto)
      ? `html[data-sc-theme='custom'] #content,html[data-sc-theme='custom'] .l-container.l-content,html[data-sc-theme='custom'] .l-fluid-fixed{padding-bottom:64px!important;margin-bottom:0!important;}${sideHasPhoto && lay.sidebarHeight === null ? `html[data-sc-theme='custom'] body .l-sidebar-right{bottom:0!important;padding-bottom:64px!important;margin-bottom:0!important;max-height:calc(100vh - ${effHh}px)!important;}` : ''}`
      : '';

    const cardsCss = `html[data-sc-theme='custom'] .soundList__item,html[data-sc-theme='custom'] .sound__body,html[data-sc-theme='custom'] .sidebarModule,html[data-sc-theme='custom'] .l-sidebar-right .homeCreditTracker,html[data-sc-theme='custom'] .l-sidebar-right .sidebarModule:has(iframe.webiEmbeddedModuleIframe):not(.homeCreditTracker .sidebarModule),html[data-sc-theme='custom'] .l-sidebar-right .sidebarModule:has(iframe[src*='/n/embeds/']):not(.homeCreditTracker .sidebarModule),html[data-sc-theme='custom'] .whoToFollowModule,html[data-sc-theme='custom'] .mixedSelectionModule,html[data-sc-theme='custom'] .recentlyPlayedModule,html[data-sc-theme='custom'] .playableTile,html[data-sc-theme='custom'] .audibleTile,html[data-sc-theme='custom'] .tileGallery__sliderPanel,html[data-sc-theme='custom'] .trackItem,html[data-sc-theme='custom'] .compactTrackListItem,html[data-sc-theme='custom'] .modal__modal,html[data-sc-theme='custom'] .dropdownContent,html[data-sc-theme='custom'] .commentForm__wrapper,html[data-sc-theme='custom'] .listenEngagement,html[data-sc-theme='custom'] .queue,html[data-sc-theme='custom'] .queue__panel,html[data-sc-theme='custom'] .queueItemView{background-color:rgba(${tintRgb},${cardOp})!important;backdrop-filter:blur(12px)!important;-webkit-backdrop-filter:blur(12px)!important;}`;

    dynSt.textContent = lyricsBaseCss + fullHeightCss + rootTransparent + mainSeamlessCss + sideSeamlessCss + cardsCss + mainOverride + sideOverride + regionExtendCss + hdrOverride + plyOverride + lyrOverride;

    if (seq !== accentExtractSeq || !isCustomActive()) return;

    const baseKey = `${tintRgb}|${cardOp}|${hasGlobalPhotos ? 1 : 0}|${mainReg ? mainReg.color + ':' + mainReg.opacity : ''}`;
    window.__awCustomEmbedState = {
      tintRgb: mainReg ? hexToRgb(mainReg.color) : tintRgb,
      cardOpacity: mainReg ? Math.max(0.05, Math.min(1, Number(mainReg.opacity ?? cardOp))) : Number(cardOp),
      bgTransparent: hasAnyBg,
      accent: effAccent,
      baseKey,
      key: `${baseKey}|${effAccent}`,
    };
    if (window.__awFixIfr) window.__awFixIfr();
    restartSlideshow(page);
    if (isOpen) scheduleOverlaySync();
  }

  function restartSlideshow(page) {
    if (slideTimer) { clearInterval(slideTimer); slideTimer = 0; }
    if (!isCustomActive()) return;
    const hasMulti = REGIONS.some(r => {
      const reg = page.regions[r.key];
      return reg && (r.always || reg.enabled) && reg.photos && reg.photos.length > 1;
    });
    if (!hasMulti) return;
    const ms = Math.max(5, Number(page.interval) || 30) * 1000;
    slideTimer = setInterval(() => {
      if (!isCustomActive()) return;
      const cur = resolvePageConfig(location.pathname).page;
      for (const r of REGIONS) {
        const reg = cur.regions[r.key];
        if (reg && reg.photos && reg.photos.length > 1) {
          slideIdx[r.key] = (slideIdx[r.key] + 1) % reg.photos.length;
        }
      }
      applyCustomTheme(false);
    }, ms);
  }

  function ensureFab() {
    if (!document.body || document.getElementById('aw-cs-fab')) return;
    const btn = document.createElement('button');
    btn.id = 'aw-cs-fab';
    btn.textContent = 'Design Mode';
    btn.title = 'Open Visual Design Mode';
    btn.onclick = () => openStudio();
    document.body.appendChild(btn);
  }

  // --- SPA navigation watcher ---
  function onRouteChange() {
    const p = normPath(location.pathname);
    if (p === lastRoute) {
      if (document.body) {
        const changed = stampPanelModules();
        if (changed && isOpen && (selRegion === 'sidebar' || selRegion === 'header' || selRegion === 'main') && !isResizing && !isMoving && !isEditableFocus(document.activeElement)) {
          renderStudio();
        }
      }
      return;
    }
    lastRoute = p;
    slideIdx = { global: 0, main: 0, sidebar: 0, header: 0, player: 0, lyrics: 0 };
    applyCustomTheme(false);
    stampPanelModules();
    if (isOpen) {
      selElement = findRegionElement(selRegion);
      renderStudio();
      syncQuickBar();
      scheduleOverlaySync();
    }
  }
  const origPush = history.pushState;
  history.pushState = function () {
    const r = origPush.apply(this, arguments);
    setTimeout(onRouteChange, 50);
    return r;
  };
  const origReplace = history.replaceState;
  history.replaceState = function () {
    const r = origReplace.apply(this, arguments);
    setTimeout(onRouteChange, 50);
    return r;
  };
  window.addEventListener('popstate', () => setTimeout(onRouteChange, 50));
  setInterval(onRouteChange, 600);

  // Watch theme attribute changes from Rust (guarded for document_start when documentElement may be null)
  let themeObsStarted = false;
  const obs = typeof MutationObserver === 'function' ? new MutationObserver(() => {
    applyCustomTheme(true);
    if (isOpen) renderStudio();
  }) : null;
  function startThemeObserver() {
    if (themeObsStarted || !obs || !document.documentElement) return;
    themeObsStarted = true;
    try {
      obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-sc-theme'] });
    } catch (_) {
      themeObsStarted = false;
    }
  }
  startThemeObserver();

  // --- OBS-Style Visual Design Mode State & Inspector UI (Windows 11 Fluent Dark) ---
  const TOPBAR_H = 40;
  const DRAWER_W = 320;
  let studioEl = null;
  let topBarEl = null;
  let canvasFrameEl = null;
  let hoverBoxEl = null;
  let hoverTagEl = null;
  let selBoxEl = null;
  let selTagEl = null;
  let moveGripEl = null;
  let shieldRootEl = null;
  let handlesRootEl = null;
  let resizeTipEl = null;
  let snapVEl = null;
  let snapHEl = null;
  const SNAP_THRESHOLD = 10;
  const HISTORY_LIMIT = 40;
  let undoStack = [];
  let redoStack = [];
  let pendingGestureSnap = null;
  let pendingDeletedPhotoIds = [];
  let isOpen = false;
  let pickMode = true;
  let zoomMode = 'fit'; // 'fit' | '100'
  let previewScale = 1;
  let previewRect = { left: 0, top: TOPBAR_H, width: 0, height: 0 };
  let savedScrollY = 0;
  let selPage = '*';
  let selRegion = 'global';
  let selBlock = null;
  let selPhotoId = null;
  let selElement = null;
  let hoveredHit = null;
  let drawerHoverItem = null;
  let stampTimer = 0;
  let lastPanelSig = '';
  let listenersActive = false;
  let rafId = 0;
  let cropDragCleanup = null;
  let handleDragCleanup = null;
  let moveDragCleanup = null;
  let isResizing = false;
  let isMoving = false;
  let suppressNextClick = false;
  let domObserver = null;
  let iframeCleanup = [];
  let boundIframes = new WeakSet();

  function isMovablePanel(key) {
    return key !== 'global' && key !== 'toolbar' && LAYOUT_REGIONS.some(r => r.key === key);
  }
  function getPanelOffsets(key) {
    if (!isMovablePanel(key)) return { x: 0, y: 0 };
    const lay = ensureLayoutObj();
    if (!lay.panels[key]) lay.panels[key] = defaultPanelLayout();
    const p = lay.panels[key];
    return {
      x: typeof p.offsetX === 'number' && isFinite(p.offsetX) ? clamp(Math.round(p.offsetX), -2000, 2000) : 0,
      y: typeof p.offsetY === 'number' && isFinite(p.offsetY) ? clamp(Math.round(p.offsetY), -2000, 2000) : 0,
    };
  }
  function setPanelOffsets(key, x, y) {
    if (!isMovablePanel(key)) return { x: 0, y: 0 };
    const lay = ensureLayoutObj();
    if (!lay.panels[key]) lay.panels[key] = defaultPanelLayout();
    const nx = clamp(Math.round(Number(x) || 0), -2000, 2000);
    const ny = clamp(Math.round(Number(y) || 0), -2000, 2000);
    lay.panels[key].offsetX = nx;
    lay.panels[key].offsetY = ny;
    return { x: nx, y: ny };
  }
  function getElementUnscaledSize(key, el) {
    const target = el || findRegionElement(key);
    if (!target || !target.isConnected) return { w: 0, h: 0 };
    const r = target.getBoundingClientRect();
    const sc = previewScale > 0.05 ? previewScale : 1;
    return {
      w: Math.max(0, Math.round(r.width / sc)),
      h: Math.max(0, Math.round(r.height / sc)),
    };
  }
  function formatMetricsBadge(key, el) {
    const off = getPanelOffsets(key);
    const sz = getElementUnscaledSize(key, el);
    return `${off.x}, ${off.y} · ${sz.w} × ${sz.h}`;
  }
  function updateObsCanvasMetrics() {
    const html = document.documentElement;
    if (!isOpen || !html) return;
    const vw = Math.max(320, window.innerWidth || 1280);
    const vh = Math.max(240, window.innerHeight || 720);
    const stageW = Math.max(120, vw - DRAWER_W);
    const stageH = Math.max(120, vh - TOPBAR_H);

    if (zoomMode === '100') {
      previewScale = 1;
      previewRect = { left: 0, top: TOPBAR_H, width: vw, height: vh };
    } else {
      const fitScale = Math.min((vw - 344) / vw, (vh - 64) / vh);
      previewScale = Math.max(0.2, Math.min(1, isFinite(fitScale) ? fitScale : 1));
      const sw = Math.round(vw * previewScale);
      const sh = Math.round(vh * previewScale);
      const left = Math.max(0, Math.round((stageW - sw) / 2));
      const top = Math.max(TOPBAR_H, Math.round(TOPBAR_H + (stageH - sh) / 2));
      previewRect = { left, top, width: sw, height: sh };
    }

    html.style.setProperty('--aw-obs-vw', vw + 'px');
    html.style.setProperty('--aw-obs-vh', vh + 'px');
    html.style.setProperty('--aw-obs-scale', previewScale.toFixed(5));
    html.style.setProperty('--aw-obs-x', previewRect.left + 'px');
    html.style.setProperty('--aw-obs-y', previewRect.top + 'px');

    if (canvasFrameEl) {
      const fw = zoomMode === '100' ? stageW : previewRect.width;
      const fh = zoomMode === '100' ? stageH : previewRect.height;
      canvasFrameEl.style.display = 'block';
      canvasFrameEl.style.left = previewRect.left + 'px';
      canvasFrameEl.style.top = previewRect.top + 'px';
      canvasFrameEl.style.width = fw + 'px';
      canvasFrameEl.style.height = fh + 'px';
    }
    syncZoomToggleUi();
  }
  function syncZoomToggleUi() {
    if (!topBarEl) return;
    const fitBtn = topBarEl.querySelector('#awcs-zoom-fit');
    const fullBtn = topBarEl.querySelector('#awcs-zoom-100');
    const pct = Math.round(previewScale * 100);
    if (fitBtn) {
      fitBtn.classList.toggle('act', zoomMode === 'fit');
      fitBtn.textContent = zoomMode === 'fit' ? `Fit (${pct}%)` : 'Fit';
    }
    if (fullBtn) {
      fullBtn.classList.toggle('act', zoomMode === '100');
      fullBtn.textContent = '100%';
    }
  }

  function injectStudioCss() {
    const st = ensureStyleEl('aw-custom-studio-ui-css');
    if (!st || st.textContent) return;
    st.textContent = `
/* OBS-style preview canvas (scales body so position:fixed children stay inside the canvas) */
html.aw-obs-mode{background:#141416!important;overflow:hidden!important;}
html.aw-obs-mode>body{position:fixed!important;left:var(--aw-obs-x,0px)!important;top:var(--aw-obs-y,40px)!important;width:var(--aw-obs-vw,100vw)!important;height:var(--aw-obs-vh,100vh)!important;margin:0!important;padding:0!important;transform-origin:top left!important;transform:scale(var(--aw-obs-scale,1))!important;overflow-y:auto!important;overflow-x:hidden!important;box-sizing:border-box!important;z-index:1!important;background-color:var(--aw-obs-canvas-bg,#111114);}
#aw-cs-canvas-frame{display:none;position:fixed;pointer-events:none;z-index:2147483639;box-sizing:border-box;border:1px solid rgba(255,255,255,.16);box-shadow:0 12px 36px rgba(0,0,0,.5);}

/* Dedicated OBS Top Studio Bar (1:1 DPI on documentElement) */
#aw-cs-topbar{display:none;position:fixed;top:0;left:0;right:0;height:40px;z-index:2147483647;align-items:center;justify-content:space-between;gap:10px;padding:0 10px;box-sizing:border-box;background:#202024;border-bottom:1px solid rgba(255,255,255,.10);font:11.5px/1 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;color:#f3f3f3;}
#aw-cs-topbar.open{display:flex;}
.awcs-tb-l,.awcs-tb-r{display:flex;align-items:center;gap:6px;flex-shrink:0;}
.awcs-tb-title{font-size:12.5px;font-weight:600;color:#f3f3f3;padding-right:8px;border-right:1px solid rgba(255,255,255,.10);white-space:nowrap;}
.awcs-tb-c{display:flex;align-items:center;justify-content:center;gap:6px;flex:1;min-width:0;overflow-x:auto;overflow-y:hidden;height:100%;padding:0 4px;}
.awcs-tb-c::-webkit-scrollbar{height:3px;}
.awcs-tb-c::-webkit-scrollbar-thumb{background:rgba(255,255,255,.18);border-radius:2px;}
.awcs-tb-sep{width:1px;height:18px;background:rgba(255,255,255,.10);flex-shrink:0;}
.awcs-qb-name{font-weight:600;color:#fff;padding-right:6px;border-right:1px solid rgba(255,255,255,.10);white-space:nowrap;flex-shrink:0;}
.awcs-qb-lbl{color:#b4b4be;font-size:10.5px;white-space:nowrap;}
.awcs-qb-range{width:56px;accent-color:var(--sc-accent,#a855f7);cursor:pointer;margin:0;flex-shrink:0;}
.awcs-qb-val{min-width:30px;text-align:right;color:#d0d0d8;font-variant-numeric:tabular-nums;font-size:10.5px;flex-shrink:0;}
.awcs-qb-num{width:48px;height:22px;padding:0 4px;border-radius:4px;border:1px solid rgba(255,255,255,.14);background:#18181c;color:#f3f3f3;font:11px/1 "Segoe UI",system-ui,sans-serif;font-variant-numeric:tabular-nums;box-sizing:border-box;text-align:right;}
.awcs-qb-num:focus{outline:none;border-color:var(--sc-accent,#a855f7);}
.awcs-qb-col{width:22px;height:22px;border:1px solid rgba(255,255,255,.18);border-radius:4px;background:#18181c;cursor:pointer;padding:1px;flex-shrink:0;}
.awcs-qb-btn{height:24px;padding:0 8px;border-radius:4px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.06);color:#f3f3f3;font:500 10.5px/1 "Segoe UI",system-ui,sans-serif;cursor:pointer;white-space:nowrap;flex-shrink:0;}
.awcs-qb-btn:hover{background:rgba(255,255,255,.13);}
.awcs-qb-btn:disabled{opacity:.35;cursor:default;pointer-events:none;}
.awcs-hist-btn{width:24px;padding:0;font-size:13px;line-height:1;}
.awcs-qb-btn.danger:hover{background:rgba(220,70,70,.24);border-color:rgba(220,70,70,.55);color:#ffd6d6;}
.awcs-qb-grp{display:inline-flex;align-items:center;gap:4px;flex-shrink:0;}
.awcs-qb-grp.hidden,.awcs-qb-btn.hidden,.awcs-tb-c.hidden{display:none!important;}
.awcs-zoom-seg{display:inline-flex;border:1px solid rgba(255,255,255,.14);border-radius:4px;overflow:hidden;flex-shrink:0;}
.awcs-zoom-seg button{height:24px;padding:0 8px;border:none;background:rgba(255,255,255,.04);color:#cfcfd6;font:500 10.5px/1 "Segoe UI",system-ui,sans-serif;cursor:pointer;white-space:nowrap;font-variant-numeric:tabular-nums;}
.awcs-zoom-seg button+button{border-left:1px solid rgba(255,255,255,.10);}
.awcs-zoom-seg button:hover{background:rgba(255,255,255,.10);color:#fff;}
.awcs-zoom-seg button.act{background:rgba(var(--sc-accent-rgb,168,85,247),.24);color:#fff;}

/* Right-side docked Design Inspector (never overlaps preview canvas) */
#aw-cs-drawer{display:none;position:fixed;top:40px;right:0;bottom:0;width:320px;max-width:92vw;z-index:2147483647;flex-direction:column;background:#202024;border-left:1px solid rgba(255,255,255,.10);font:12px/1.4 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;color:#f3f3f3;box-sizing:border-box;}
#aw-cs-drawer.open{display:flex;}
.awcs-hdr{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;background:#26262b;border-bottom:1px solid rgba(255,255,255,.08);flex-shrink:0;}
.awcs-hdr h3{margin:0;font-size:12.5px;font-weight:600;color:#f3f3f3;white-space:nowrap;}
.awcs-hdr-r{display:flex;align-items:center;gap:4px;}
.awcs-pick{height:24px;padding:0 8px;border-radius:4px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.05);color:#d8d8df;font:500 11px/1 "Segoe UI",system-ui,sans-serif;cursor:pointer;display:inline-flex;align-items:center;gap:5px;white-space:nowrap;}
.awcs-pick svg{width:12px;height:12px;flex-shrink:0;}
.awcs-pick:hover{background:rgba(255,255,255,.11);color:#fff;}
.awcs-pick.act{background:rgba(var(--sc-accent-rgb,168,85,247),.20);border-color:var(--sc-accent,#a855f7);color:#fff;}
.awcs-close{width:24px;height:24px;border:1px solid transparent;border-radius:4px;background:transparent;color:#cfcfd6;font-size:16px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;}
.awcs-close:hover{background:rgba(255,255,255,.10);color:#fff;}
.awcs-hint{padding:6px 12px;background:#1b1b1f;border-bottom:1px solid rgba(255,255,255,.06);color:#a0a0ab;font-size:11px;flex-shrink:0;}
.awcs-hint.hidden{display:none;}
.awcs-body{padding:10px 12px;overflow-y:auto;flex:1;display:flex;flex-direction:column;gap:10px;}
.awcs-body::-webkit-scrollbar{width:6px;}
.awcs-body::-webkit-scrollbar-thumb{background:rgba(255,255,255,.16);border-radius:3px;}
.awcs-sec{background:#27272c;border:1px solid rgba(255,255,255,.08);border-radius:6px;padding:10px;display:flex;flex-direction:column;gap:8px;}
.awcs-sec-t{font-size:10.5px;font-weight:600;color:#b8b8c2;text-transform:uppercase;letter-spacing:.04em;}
.awcs-grid{display:grid;grid-template-columns:1fr;gap:8px;}
.awcs-row{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;}
.awcs-row label{color:#d0d0d8;font-size:11.5px;white-space:nowrap;}
.awcs-row input[type=range]{flex:1;min-width:60px;accent-color:var(--sc-accent,#a855f7);cursor:pointer;}
.awcs-row input[type=color]{width:28px;height:22px;border:1px solid rgba(255,255,255,.16);border-radius:4px;background:#18181c;cursor:pointer;padding:1px;flex-shrink:0;}
.awcs-val{min-width:34px;text-align:right;color:#a0a0ab;font-variant-numeric:tabular-nums;font-size:11px;flex-shrink:0;}
.awcs-pos-grp{display:flex;align-items:center;gap:5px;flex:1;justify-content:flex-end;min-width:0;}
.awcs-pos-lbl{color:#9a9aa6;font-size:10.5px;font-weight:600;}
.awcs-pos-in{width:54px;height:24px;padding:0 5px;border-radius:4px;border:1px solid rgba(255,255,255,.14);background:#1b1b1f;color:#f3f3f3;font:11px/1 "Segoe UI",system-ui,sans-serif;font-variant-numeric:tabular-nums;box-sizing:border-box;text-align:right;}
.awcs-pos-in:focus{outline:none;border-color:var(--sc-accent,#a855f7);}
.awcs-tabs{display:flex;flex-wrap:wrap;gap:4px;}
.awcs-tab{height:24px;padding:0 8px;border-radius:4px;border:1px solid rgba(255,255,255,.10);background:rgba(255,255,255,.04);color:#d0d0d8;font:500 11px/1 "Segoe UI",system-ui,sans-serif;cursor:pointer;}
.awcs-tab:hover{background:rgba(255,255,255,.10);color:#fff;}
.awcs-tab.act{background:rgba(var(--sc-accent-rgb,168,85,247),.22);border-color:var(--sc-accent,#a855f7);color:#fff;}
.awcs-select{height:26px;padding:0 6px;border-radius:4px;border:1px solid rgba(255,255,255,.14);background:#1b1b1f;color:#f3f3f3;font:11.5px "Segoe UI",system-ui,sans-serif;min-width:0;}
.awcs-btn{height:26px;padding:0 10px;border-radius:4px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.06);color:#f3f3f3;font:500 11.5px/1 "Segoe UI",system-ui,sans-serif;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:4px;white-space:nowrap;}
.awcs-btn:hover{background:rgba(255,255,255,.13);}
.awcs-btn.pri{background:var(--sc-accent,#a855f7);border-color:var(--sc-accent,#a855f7);color:var(--sc-accent-text,#fff);font-weight:600;}
.awcs-btn.pri:hover{filter:brightness(1.08);}
.awcs-photos{display:flex;flex-wrap:wrap;gap:6px;}
.awcs-ph{width:84px;border-radius:5px;border:1px solid rgba(255,255,255,.12);background:#1b1b1f;overflow:hidden;display:flex;flex-direction:column;}
.awcs-ph.sel{border-color:var(--sc-accent,#a855f7);}
.awcs-ph-img{height:50px;background-color:#111;background-repeat:no-repeat;cursor:pointer;}
.awcs-ph-bar{display:flex;align-items:center;justify-content:space-between;padding:2px 3px;gap:2px;background:#222227;}
.awcs-ph-bar button{width:20px;height:18px;border:none;border-radius:3px;background:rgba(255,255,255,.06);color:#ddd;font-size:10px;cursor:pointer;padding:0;}
.awcs-ph-bar button:hover:not(:disabled){background:rgba(255,255,255,.16);color:#fff;}
.awcs-ph-bar button:disabled{opacity:.3;cursor:default;}
.awcs-crop{display:flex;flex-direction:column;gap:6px;padding:8px;border-radius:5px;background:#1a1a1f;border:1px solid rgba(255,255,255,.10);}
.awcs-crop-frame{position:relative;width:100%;aspect-ratio:16/9;max-height:150px;border-radius:4px;border:1px solid rgba(255,255,255,.16);background-color:#101014;background-repeat:no-repeat;cursor:grab;overflow:hidden;user-select:none;}
.awcs-crop-frame:active{cursor:grabbing;}
.awcs-crop-cross{position:absolute;width:12px;height:12px;border:1px solid rgba(255,255,255,.85);border-radius:50%;transform:translate(-50%,-50%);pointer-events:none;box-shadow:0 0 0 1px rgba(0,0,0,.6);}
.awcs-ftr{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;background:#26262b;border-top:1px solid rgba(255,255,255,.08);flex-shrink:0;}

/* Live highlight overlays (1:1 DPI on documentElement) */
#aw-cs-hover-box,#aw-cs-sel-box{display:none;position:fixed;pointer-events:none;box-sizing:border-box;border-radius:2px;}
#aw-cs-hover-box{z-index:2147483644;border:1px solid var(--sc-accent,#a855f7);background:rgba(var(--sc-accent-rgb,168,85,247),.07);}
#aw-cs-sel-box{z-index:2147483642;border:1px solid var(--sc-accent,#a855f7);background:transparent;}
#aw-cs-hover-tag,#aw-cs-sel-tag{display:none;position:fixed;pointer-events:none;padding:2px 7px;border-radius:3px;font:600 10.5px/16px "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;white-space:nowrap;font-variant-numeric:tabular-nums;}
#aw-cs-hover-tag{z-index:2147483645;background:var(--sc-accent,#a855f7);color:var(--sc-accent-text,#fff);}
#aw-cs-sel-tag{z-index:2147483643;background:#202024;color:#d8d8df;border:1px solid rgba(255,255,255,.16);}

/* Top-left interactive Move grip on selected panel frame */
#aw-cs-move-grip{display:none;position:fixed;z-index:2147483646;align-items:center;gap:5px;height:20px;padding:0 7px;border-radius:3px;background:#26262b;color:#f3f3f3;border:1px solid var(--sc-accent,#a855f7);font:600 10.5px/18px "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;cursor:grab;user-select:none;white-space:nowrap;box-sizing:border-box;}
#aw-cs-move-grip:hover{background:#32323a;}
#aw-cs-move-grip.drag{cursor:grabbing;background:var(--sc-accent,#a855f7);color:var(--sc-accent-text,#fff);}
#aw-cs-move-grip svg{width:11px;height:11px;flex-shrink:0;opacity:.9;}

/* Transparent capture shields over SDUI iframes during Pick on Page */
#aw-cs-iframe-shields{display:none;position:fixed;inset:0;pointer-events:none;z-index:2147483640;}
#aw-cs-iframe-shields.on{display:block;}
.aw-cs-ifr-shield{position:fixed;pointer-events:auto;background:transparent;cursor:crosshair;box-sizing:border-box;}

/* Interactive resize edge drag handles */
#aw-cs-handles{display:none;position:fixed;inset:0;pointer-events:none;z-index:2147483646;}
#aw-cs-handles.on{display:block;}
.awcs-handle{position:fixed;pointer-events:auto;display:flex;align-items:center;justify-content:center;background:transparent;transition:background .12s;}
.awcs-handle::after{content:"";border-radius:2px;background:var(--sc-accent,#a855f7);opacity:.9;border:1px solid rgba(0,0,0,.5);transition:transform .12s,opacity .12s;}
.awcs-handle.v{width:10px;cursor:ew-resize;}
.awcs-handle.v::after{width:4px;height:36px;}
.awcs-handle.h{height:10px;cursor:ns-resize;}
.awcs-handle.h::after{height:4px;width:44px;}
.awcs-handle:hover,.awcs-handle.drag{background:rgba(var(--sc-accent-rgb,168,85,247),.14);}
.awcs-handle:hover::after,.awcs-handle.drag::after{opacity:1;transform:scale(1.1);}
#aw-cs-resize-tip{display:none;position:fixed;z-index:2147483647;pointer-events:none;padding:3px 8px;border-radius:4px;background:#202024;color:#f3f3f3;border:1px solid rgba(255,255,255,.22);font:600 11px/16px "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;font-variant-numeric:tabular-nums;box-shadow:0 4px 12px rgba(0,0,0,.45);white-space:nowrap;}
/* Magnetic snap guide lines (1:1 DPI on documentElement) */
#aw-cs-snap-v,#aw-cs-snap-h{display:none;position:fixed;pointer-events:none;z-index:2147483645;background:#ff477e;box-shadow:0 0 3px rgba(255,71,126,.55);}
#aw-cs-snap-v{width:1px;}
#aw-cs-snap-h{height:1px;}

/* Layout & hidden panel checklist */
.awcs-seg{display:inline-flex;border:1px solid rgba(255,255,255,.14);border-radius:4px;overflow:hidden;flex-shrink:0;}
.awcs-seg button{height:24px;padding:0 10px;border:none;background:rgba(255,255,255,.04);color:#cfcfd6;font:500 11px/1 "Segoe UI",system-ui,sans-serif;cursor:pointer;}
.awcs-seg button+button{border-left:1px solid rgba(255,255,255,.10);}
.awcs-seg button:hover{background:rgba(255,255,255,.10);color:#fff;}
.awcs-seg button.act{background:rgba(var(--sc-accent-rgb,168,85,247),.24);color:#fff;}
.awcs-vis-grid{display:grid;grid-template-columns:1fr 1fr;gap:4px;}
.awcs-vis-item{display:flex;align-items:center;gap:6px;padding:4px 6px;border-radius:4px;border:1px solid rgba(255,255,255,.08);background:#1f1f24;color:#dcdce3;font-size:11px;cursor:pointer;user-select:none;}
.awcs-vis-item:hover{border-color:rgba(255,255,255,.18);}
.awcs-vis-item.is-hid{color:#94949f;border-style:dashed;}
.awcs-vis-item input{margin:0;accent-color:var(--sc-accent,#a855f7);cursor:pointer;}
.awcs-hid-list{display:flex;flex-direction:column;gap:4px;}
.awcs-hid-row{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 6px;border-radius:4px;background:#1b1b1f;border:1px solid rgba(255,255,255,.08);font-size:11px;color:#d0d0d8;}
.awcs-hid-row span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.awcs-muted{color:#8c8c98;font-size:11px;}
.awcs-btn.sm{height:22px;padding:0 7px;font-size:10.5px;}
/* Panel Elements list (hide/show & reorder inner blocks) */
.awcs-pe-list{display:flex;flex-direction:column;gap:4px;}
.awcs-pe-row{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 6px;border-radius:4px;background:#1b1b1f;border:1px solid rgba(255,255,255,.08);font-size:11px;color:#dcdce3;min-width:0;transition:border-color .12s,background .12s;}
.awcs-pe-row:hover{border-color:rgba(var(--sc-accent-rgb,168,85,247),.55);background:#222228;}
.awcs-pe-row.is-hid{color:#8c8c98;border-style:dashed;background:#17171b;}
.awcs-pe-row.is-hid .awcs-pe-lbl{text-decoration:line-through;}
.awcs-pe-lbl{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.awcs-pe-acts{display:inline-flex;align-items:center;gap:3px;flex-shrink:0;}
.awcs-pe-mv{width:20px;height:22px;padding:0;border-radius:4px;border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.05);color:#d8d8df;font:600 11px/1 "Segoe UI",system-ui,sans-serif;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;}
.awcs-pe-mv:hover:not(:disabled){background:rgba(255,255,255,.14);color:#fff;}
.awcs-pe-mv:disabled{opacity:.3;cursor:default;}
.awcs-pe-tog{height:22px;padding:0 7px;border-radius:4px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.06);color:#f3f3f3;font:500 10.5px/1 "Segoe UI",system-ui,sans-serif;cursor:pointer;white-space:nowrap;}
.awcs-pe-tog:hover{background:rgba(220,70,70,.22);border-color:rgba(220,70,70,.50);color:#ffd6d6;}
.awcs-pe-tog.is-show{background:rgba(var(--sc-accent-rgb,168,85,247),.18);border-color:rgba(var(--sc-accent-rgb,168,85,247),.45);color:#fff;}
.awcs-pe-tog.is-show:hover{background:rgba(var(--sc-accent-rgb,168,85,247),.32);border-color:var(--sc-accent,#a855f7);}
.awcs-pe-hdr-acts{display:inline-flex;align-items:center;gap:4px;flex-shrink:0;}
`;
  }

  const HIDDEN_FILE_STYLE = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';

  function isStudioUi(target) {
    if (!target) return false;
    const el = target.nodeType === 1 ? target : target.parentElement;
    if (!el || typeof el.closest !== 'function') return false;
    if (el.id === 'awcs-qb-file' || el.id === 'awcs-file' || (el.matches && el.matches('input[type="file"][data-awcs-file]'))) {
      return true;
    }
    return !!(
      el.closest('#aw-cs-topbar') ||
      el.closest('#aw-cs-canvas-frame') ||
      el.closest('#aw-cs-drawer') ||
      el.closest('#aw-cs-fab') ||
      el.closest('#aw-cs-hover-box') ||
      el.closest('#aw-cs-hover-tag') ||
      el.closest('#aw-cs-sel-box') ||
      el.closest('#aw-cs-sel-tag') ||
      el.closest('#aw-cs-move-grip') ||
      el.closest('#aw-cs-handles') ||
      el.closest('#aw-cs-resize-tip') ||
      el.closest('#aw-cs-snap-v') ||
      el.closest('#aw-cs-snap-h')
    );
  }

  function findRegionElement(key) {
    if (key === 'lyrics') {
      const lp = document.querySelector('#scl-page.on');
      if (lp) return lp;
      const pan = document.querySelector('#scl-panel.on');
      if (pan) return pan;
      return document.querySelector('#scl-overlay');
    }
    if (key === 'header') return document.querySelector('.header');
    if (key === 'player') return document.querySelector('.playControls');
    if (key === 'sidebar') return document.querySelector('.l-sidebar-right');
    if (key === 'main') {
      return (
        document.querySelector('.l-main') ||
        document.querySelector('.homeSduiEmbed') ||
        document.querySelector('#content')
      );
    }
    return null;
  }

  function humanizeClassName(cls) {
    const s = String(cls || '')
      .replace(/Module$/i, '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .trim();
    if (!s) return 'Block';
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function escCssIdent(s) {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(s);
    return String(s || '').replace(/[^a-zA-Z0-9_-]/g, '\\$&');
  }

  function extractEmbedSlug(ifr) {
    if (!ifr) return '';
    const src = String(ifr.getAttribute('src') || ifr.src || '');
    const m = /\/n\/embeds\/([a-zA-Z0-9_-]+)/.exec(src);
    return m ? m[1] : '';
  }

  function slugifyLabel(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36);
  }

  function getModuleHeadingText(el) {
    if (!el || el.nodeType !== 1 || typeof el.querySelector !== 'function') return '';
    const h = el.querySelector(
      '.sidebarHeader__actualTitle, .sidebarHeader__title, .mixedSelectionModule__titleText, .headerTitle, .sidebarModule__header h1, .sidebarModule__header h2, .sidebarModule__header h3, h1, h2, h3, h4'
    );
    if (!h) return '';
    return String(h.textContent || '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\s*(?:view\s*all|see\s*all|show\s*all|refresh\s*list|refresh)$/i, '')
      .trim();
  }

  function classifySidebarModule(el, idx) {
    const innerMod = el.matches('.sidebarModule') ? el : el.querySelector('.sidebarModule');
    const ifr = el.matches('iframe') ? el : el.querySelector('iframe[src*="/n/embeds/"]');
    const embedSlug = extractEmbedSlug(ifr);
    const clsStr = [el.className || '', innerMod ? (innerMod.className || '') : ''].join(' ');
    const heading = getModuleHeadingText(el);

    if (embedSlug === 'credit-tracker' || /insights|artist\s*tools|credit\s*tracker/i.test(heading) || /homeCreditTracker|artistTools|artistStats|creditTracker/i.test(clsStr)) {
      return {
        slug: 'credit-tracker',
        label: 'Insights / Artist Tools',
        altKeys: ['embed:credit-tracker'],
      };
    }
    if (/new\s*tracks/i.test(heading) || /artistShortcuts|newTracks/i.test(clsStr)) {
      return { slug: 'new-tracks', label: 'New Tracks' };
    }
    if (/artists\s*you\s*should\s*follow|who\s*to\s*follow/i.test(heading) || /whoToFollow/i.test(clsStr)) {
      return { slug: 'who-to-follow', label: 'Artists you should follow' };
    }
    if (/(?:^|\b|\d\s*)likes(?:\b|$)/i.test(heading) || /\blikesModule\b/i.test(clsStr)) {
      return { slug: 'likes', label: 'Likes' };
    }
    if (/listening\s*history|recently\s*played/i.test(heading) || /listeningHistory|recentlyPlayed/i.test(clsStr)) {
      return { slug: 'listening-history', label: 'Listening History' };
    }
    if (/related\s*tracks/i.test(heading) || /relatedTracks/i.test(clsStr)) {
      return { slug: 'related-tracks', label: 'Related Tracks' };
    }
    if (/in\s*playlists|\bplaylists\b/i.test(heading) || /playlistsModule/i.test(clsStr)) {
      return { slug: 'playlists', label: 'Playlists' };
    }
    if (/fans\s*also\s*like/i.test(heading) || /fansAlsoLike/i.test(clsStr)) {
      return { slug: 'fans-also-like', label: 'Fans also like' };
    }
    if (/go\s*mobile/i.test(heading) || /mobileApps/i.test(clsStr)) {
      return { slug: 'go-mobile', label: 'Go Mobile' };
    }
    if (el.matches('footer, .l-footer, .legal') || /\bfooter\b|\blegal\b/i.test(clsStr)) {
      return { slug: 'footer', label: 'Footer' };
    }
    if (embedSlug) {
      const safe = slugifyLabel(embedSlug) || 'embed';
      return { slug: safe, label: humanizeClassName(embedSlug), altKeys: ['embed:' + embedSlug] };
    }
    if (heading) {
      const hs = slugifyLabel(heading);
      if (hs) return { slug: hs, label: heading.slice(0, 42) };
    }
    const skipRe = /^(sc-|g-|l-|m-|u-|is-|has-|clearfix|sidebarModule$|webiEmbeddedModule|article|sound|full|compact|dark|light|visible|hidden)/i;
    const targetCls = Array.from((innerMod || el).classList || []).find(c => c.length > 3 && !skipRe.test(c) && /^[a-zA-Z][\w-]*$/.test(c));
    if (targetCls) {
      return { slug: slugifyLabel(targetCls) || ('sidebar-item-' + idx), label: humanizeClassName(targetCls) };
    }
    return { slug: 'sidebar-item-' + idx, label: `Sidebar Block #${idx}` };
  }

  function classifyMainModule(el, idx) {
    if (el.matches('.homeSduiEmbed')) {
      return {
        slug: 'home-sdui-feed',
        label: 'Home SDUI Feed',
        altKeys: ['block:homeSduiEmbed', 'embed:home-sdui'],
      };
    }
    const ifr = el.matches('iframe') ? el : el.querySelector('iframe[src*="/n/embeds/"]');
    const embedSlug = extractEmbedSlug(ifr);
    if (embedSlug === 'home-sdui') {
      return {
        slug: 'home-sdui-feed',
        label: 'Home SDUI Feed',
        altKeys: ['block:homeSduiEmbed', 'embed:home-sdui'],
      };
    }
    const heading = getModuleHeadingText(el);
    if (heading) {
      const hs = slugifyLabel(heading);
      if (hs) return { slug: hs, label: heading.slice(0, 42) };
    }
    if (embedSlug) {
      return { slug: slugifyLabel(embedSlug) || ('main-item-' + idx), label: humanizeClassName(embedSlug), altKeys: ['embed:' + embedSlug] };
    }
    if (el.matches('.mixedSelectionModule')) return { slug: 'mixed-selection-' + idx, label: `Mixed Selection #${idx}` };
    if (el.matches('.recentlyPlayedModule')) return { slug: 'recently-played', label: 'Recently Played' };
    if (el.matches('.lazyLoadingList')) return { slug: 'lazy-loading-list-' + idx, label: `Feed List #${idx}` };
    const skipRe = /^(sc-|g-|l-|m-|u-|is-|has-|clearfix|userMain|content|article|sound|full|compact|dark|light|visible|hidden)/i;
    const semanticCls = Array.from(el.classList || []).find(c => c.length > 3 && !skipRe.test(c) && /^[a-zA-Z][\w-]*$/.test(c));
    if (semanticCls) {
      return { slug: slugifyLabel(semanticCls) || ('main-item-' + idx), label: humanizeClassName(semanticCls) };
    }
    return { slug: 'main-section-' + idx, label: `Section #${idx}` };
  }

  function findHeaderItemBy(hdr, selectors, textRe) {
    if (!hdr) return null;
    const liftHeaderSlot = el => {
      if (!el || el === hdr) return null;
      if (el.closest('.header__logo, .header__search, .header__navWrapper, .header__left .header__navMenu')) return null;
      const item = el.closest('.header__userNavItem');
      if (item && hdr.contains(item)) {
        const innerCtrls = item.querySelectorAll('.header__link, .header__userNavButton, .header__userNavUsernameButton, .header__moreButton');
        if (innerCtrls.length <= 1) return item;
      }
      const li = el.closest('li');
      if (li && hdr.contains(li) && li.closest('.header__userNav, .header__right')) {
        if (li.querySelectorAll('a, button').length <= 1) return li;
      }
      return el;
    };
    if (Array.isArray(selectors)) {
      for (const sel of selectors) {
        try {
          const found = hdr.querySelector(sel);
          const lifted = liftHeaderSlot(found);
          if (lifted) return lifted;
        } catch (_) {}
      }
    }
    if (textRe) {
      const candidates = hdr.querySelectorAll('.header__right a, .header__right button, .header__userNav a, .header__userNav button, a.header__link, button.header__link');
      for (const el of candidates) {
        if (el.closest('.header__logo, .header__search, .header__navWrapper, .header__left .header__navMenu')) continue;
        const txt = String(el.textContent || '').replace(/\s+/g, ' ').trim();
        const aria = String(el.getAttribute('aria-label') || '');
        const ttl = String(el.getAttribute('title') || '');
        if (textRe.test(txt) || textRe.test(aria) || textRe.test(ttl)) {
          const lifted = liftHeaderSlot(el);
          if (lifted) return lifted;
        }
      }
    }
    return null;
  }

  const HEADER_ITEM_SPECS = [
    {
      slug: 'logo',
      label: 'Logo',
      selector: '.header__logo, .header [data-aw-hdr="logo"]',
      match: hdr => hdr.querySelector('.header__logo') || hdr.querySelector('.header__logoLink'),
    },
    {
      slug: 'nav-menu',
      label: 'Nav Menu',
      selector: '.header__navWrapper, .header__navMenu, .header [data-aw-hdr="nav-menu"]',
      match: hdr => hdr.querySelector('.header__navWrapper') || hdr.querySelector('.header__navMenu'),
    },
    {
      slug: 'search',
      label: 'Search',
      selector: '.header__search, .header [data-aw-hdr="search"]',
      match: hdr => hdr.querySelector('.header__search'),
    },
    {
      slug: 'artist-studio',
      label: 'Artist Studio',
      selector: '.header [data-aw-hdr="artist-studio"]',
      match: hdr => findHeaderItemBy(hdr, [
        '.header__proUpsell',
        'a[href*="artists.soundcloud"]',
        'a[href*="/artists"]',
        'a[href*="artist-studio"]',
        'a[href*="/pro"]',
      ], /artist\s*studio|for\s*artists|try\s*artist/i),
    },
    {
      slug: 'upload',
      label: 'Upload',
      selector: '.header__upload, .header [data-aw-hdr="upload"], .header a[href*="/upload"]',
      match: hdr => findHeaderItemBy(hdr, ['.header__upload', 'a[href*="/upload"]'], /^upload$/i),
    },
    {
      slug: 'profile',
      label: 'Profile',
      selector: '.header [data-aw-hdr="profile"], .header__userNavUsernameButton',
      match: hdr => findHeaderItemBy(hdr, ['.header__userNavUsernameButton', '.header__userNavItem--user'], null),
    },
    {
      slug: 'notifications',
      label: 'Notifications',
      selector: '.header [data-aw-hdr="notifications"], .header__notifications, .header a[href*="/notifications"]',
      match: hdr => findHeaderItemBy(hdr, [
        '.header__notifications',
        'a[href*="/notifications"]',
        'button[aria-label*="notif" i]',
        'a[aria-label*="notif" i]',
        '[title*="notif" i]',
      ], /notification/i),
    },
    {
      slug: 'messages',
      label: 'Messages',
      selector: '.header [data-aw-hdr="messages"], .header__messages, .header a[href*="/messages"]',
      match: hdr => findHeaderItemBy(hdr, [
        '.header__messages',
        'a[href*="/messages"]',
        'button[aria-label*="messag" i]',
        'a[aria-label*="messag" i]',
        '[title*="messag" i]',
      ], /message/i),
    },
    {
      slug: 'more',
      label: 'More ...',
      selector: '.header [data-aw-hdr="more"], .header__moreButton',
      match: hdr => findHeaderItemBy(hdr, ['.header__moreButton', '.header__moreMenu', 'button[aria-label*="more" i]'], null),
    },
  ];

  function isIgnoredSidebarEl(el) {
    if (!el || el.nodeType !== 1) return true;
    if (isStudioUi(el) || el.tagName === 'SCRIPT' || el.tagName === 'STYLE') return true;
    if (el.matches('footer, .l-footer, .mobileApps, .mobileAppsButtons, .footer__localeSelector, .localeSelector')) return true;
    return false;
  }

  function isSidebarModuleWrapper(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.matches('.sidebarModule, .homeCreditTracker')) return false;
    if (el.matches('.streamSidebar')) return true;
    const modCount = el.querySelectorAll('.sidebarModule').length;
    if (modCount > 1) return true;
    if (modCount === 1) {
      const hasSiblingUtility = Array.from(el.children).some(c =>
        c && c.nodeType === 1 && c.matches('footer, .l-footer, .mobileApps, .mobileAppsButtons, .localeSelector')
      );
      if (hasSiblingUtility) return true;
    }
    return false;
  }

  function getSidebarModuleContainers() {
    const side = document.querySelector('.l-sidebar-right');
    if (!side) return [];
    const out = [];
    const collectFrom = container => {
      let unwrappedAny = false;
      for (const child of Array.from(container.children)) {
        if (isIgnoredSidebarEl(child)) continue;
        if (isSidebarModuleWrapper(child)) {
          if (child.getAttribute('data-aw-mod-parent') !== '1') {
            child.setAttribute('data-aw-mod-parent', '1');
          }
          unwrappedAny = true;
          collectFrom(child);
        } else {
          out.push(child);
        }
      }
      if (!unwrappedAny && container === side && side.getAttribute('data-aw-mod-parent') !== '1') {
        side.setAttribute('data-aw-mod-parent', '1');
      }
    };
    collectFrom(side);
    return out;
  }

  function getMainSectionElements() {
    const out = [];
    const seen = new Set();
    const pushUnique = el => {
      if (!el || el.nodeType !== 1 || seen.has(el) || isStudioUi(el)) return;
      if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE') return;
      if (el.closest('.l-sidebar-right, .header, .playControls')) return;
      if (out.some(prev => prev.contains(el))) return;
      seen.add(el);
      out.push(el);
    };

    document.querySelectorAll('.homeSduiEmbed').forEach(pushUnique);

    const mainRoot = document.querySelector('.l-main');
    if (mainRoot) {
      mainRoot.querySelectorAll('.mixedSelectionModule, .recentlyPlayedModule, .lazyLoadingList').forEach(pushUnique);
      const directKids = Array.from(mainRoot.children).filter(c => c && c.nodeType === 1 && !isStudioUi(c) && c.tagName !== 'SCRIPT' && c.tagName !== 'STYLE');
      const scanKids = directKids.length === 1 && directKids[0].children.length > 1
        ? Array.from(directKids[0].children)
        : directKids;
      for (const kid of scanKids) {
        if (!kid || kid.nodeType !== 1 || out.some(prev => prev === kid || prev.contains(kid) || kid.contains(prev))) continue;
        const hasHeading = !!getModuleHeadingText(kid);
        if (hasHeading) pushUnique(kid);
      }
    }
    return out;
  }

  function stampPanelModules() {
    let changed = false;
    const sigParts = [];

    // 1. Sidebar modules
    const sideEls = getSidebarModuleContainers();
    const usedSide = new Map();
    for (let i = 0; i < sideEls.length; i++) {
      const el = sideEls[i];
      const info = classifySidebarModule(el, i + 1);
      const count = usedSide.get(info.slug) || 0;
      usedSide.set(info.slug, count + 1);
      const slug = count === 0 ? info.slug : `${info.slug}-${count + 1}`;
      if (el.getAttribute('data-aw-mod') !== slug) {
        el.setAttribute('data-aw-mod', slug);
        changed = true;
      }
      if (el.querySelector && el.querySelector('[data-aw-mod]')) {
        el.querySelectorAll('[data-aw-mod]').forEach(d => d.removeAttribute('data-aw-mod'));
        changed = true;
      }
      if (el.getAttribute('data-aw-mod-lbl') !== info.label) {
        el.setAttribute('data-aw-mod-lbl', info.label);
      }
      sigParts.push('s:' + slug);
    }

    // 2. Header items
    const hdr = document.querySelector('.header');
    if (hdr) {
      const usedHdrEls = new Set();
      for (const spec of HEADER_ITEM_SPECS) {
        const el = spec.match(hdr);
        if (!el || usedHdrEls.has(el)) continue;
        usedHdrEls.add(el);
        if (el.getAttribute('data-aw-hdr') !== spec.slug) {
          el.setAttribute('data-aw-hdr', spec.slug);
          changed = true;
        }
        sigParts.push('h:' + spec.slug);
      }
    }

    // 3. Main Content sections
    const mainEls = getMainSectionElements();
    const usedMain = new Map();
    for (let i = 0; i < mainEls.length; i++) {
      const el = mainEls[i];
      const info = classifyMainModule(el, i + 1);
      const count = usedMain.get(info.slug) || 0;
      usedMain.set(info.slug, count + 1);
      const slug = count === 0 ? info.slug : `${info.slug}-${count + 1}`;
      if (el.getAttribute('data-aw-mod') !== slug) {
        el.setAttribute('data-aw-mod', slug);
        changed = true;
      }
      if (el.querySelector && el.querySelector('[data-aw-mod]')) {
        el.querySelectorAll('[data-aw-mod]').forEach(d => d.removeAttribute('data-aw-mod'));
        changed = true;
      }
      if (el.getAttribute('data-aw-mod-lbl') !== info.label) {
        el.setAttribute('data-aw-mod-lbl', info.label);
      }
      sigParts.push('m:' + slug);
    }

    const sig = sigParts.join('|');
    if (sig !== lastPanelSig) {
      lastPanelSig = sig;
      changed = true;
    }
    return changed;
  }

  function scheduleStampModules() {
    if (stampTimer) return;
    stampTimer = setTimeout(() => {
      stampTimer = 0;
      const changed = stampPanelModules();
      if (changed && isOpen && (selRegion === 'sidebar' || selRegion === 'header' || selRegion === 'main') && !isResizing && !isMoving && !isEditableFocus(document.activeElement)) {
        renderStudio();
      }
    }, 150);
  }

  function blockBelongsToPanel(key, info, panelKey) {
    if (info && info.panel) return info.panel === panelKey;
    if (panelKey === 'sidebar') return key.startsWith('sidebar:') || key === 'embed:credit-tracker';
    if (panelKey === 'header') return key.startsWith('header:');
    if (panelKey === 'main') return key.startsWith('main:') || key === 'block:homeSduiEmbed' || key === 'embed:home-sdui';
    return false;
  }

  function isBlockItemHidden(lay, item) {
    if (lay.hiddenBlocks[item.key]) return true;
    if (Array.isArray(item.altKeys)) {
      for (const ak of item.altKeys) {
        if (lay.hiddenBlocks[ak]) return true;
      }
    }
    return false;
  }

  function collectPanelElements(panelKey) {
    stampPanelModules();
    const lay = ensureLayoutObj();
    const items = [];
    const matchedKeys = new Set();
    const trackKey = it => {
      matchedKeys.add(it.key);
      if (Array.isArray(it.altKeys)) it.altKeys.forEach(ak => matchedKeys.add(ak));
    };

    if (panelKey === 'sidebar') {
      const sideEls = getSidebarModuleContainers();
      const orderArr = Array.isArray(lay.sidebarOrder) ? lay.sidebarOrder : [];
      const orderIdx = slug => {
        const idx = orderArr.indexOf(slug);
        return idx === -1 ? 9999 : idx;
      };
      sideEls.forEach((el, domIdx) => {
        const mod = el.getAttribute('data-aw-mod') || classifySidebarModule(el, domIdx + 1).slug;
        const safeMod = mod.replace(/[^a-zA-Z0-9_-]/g, '');
        const cls = classifySidebarModule(el, domIdx + 1);
        const label = el.getAttribute('data-aw-mod-lbl') || cls.label || mod;
        const it = {
          panel: 'sidebar',
          key: 'sidebar:mod:' + safeMod,
          mod: safeMod,
          selector: `.l-sidebar-right [data-aw-mod="${safeMod}"]`,
          label,
          el,
          altKeys: cls.altKeys || [],
          domIdx,
          reorderable: true,
        };
        trackKey(it);
        items.push(it);
      });
      if (orderArr.length > 0) {
        items.sort((a, b) => {
          const oa = orderIdx(a.mod);
          const ob = orderIdx(b.mod);
          if (oa !== ob) return oa - ob;
          return a.domIdx - b.domIdx;
        });
      }
    } else if (panelKey === 'header') {
      const hdr = document.querySelector('.header');
      if (hdr) {
        for (const spec of HEADER_ITEM_SPECS) {
          const el = hdr.querySelector(`[data-aw-hdr="${spec.slug}"]`) || spec.match(hdr);
          if (!el) continue;
          const it = {
            panel: 'header',
            key: 'header:' + spec.slug,
            mod: spec.slug,
            selector: spec.selector,
            label: spec.label,
            el,
            altKeys: [],
            reorderable: false,
          };
          trackKey(it);
          items.push(it);
        }
      }
    } else if (panelKey === 'main') {
      const mainEls = getMainSectionElements();
      mainEls.forEach((el, domIdx) => {
        const mod = el.getAttribute('data-aw-mod') || classifyMainModule(el, domIdx + 1).slug;
        const safeMod = mod.replace(/[^a-zA-Z0-9_-]/g, '');
        const cls = classifyMainModule(el, domIdx + 1);
        const label = el.getAttribute('data-aw-mod-lbl') || cls.label || mod;
        const it = {
          panel: 'main',
          key: 'main:mod:' + safeMod,
          mod: safeMod,
          selector: `[data-aw-mod="${safeMod}"]`,
          label,
          el,
          altKeys: cls.altKeys || [],
          reorderable: false,
        };
        trackKey(it);
        items.push(it);
      });
    }

    // Include previously hidden elements belonging to this panel even if lazily absent on this route
    for (const [hk, info] of Object.entries(lay.hiddenBlocks)) {
      if (matchedKeys.has(hk)) continue;
      if (blockBelongsToPanel(hk, info, panelKey)) {
        items.push({
          panel: panelKey,
          key: hk,
          mod: '',
          selector: info.selector,
          label: (info && info.label) || hk,
          el: null,
          altKeys: [],
          reorderable: false,
          absent: true,
        });
      }
    }

    return items;
  }

  function describeBlockElement(el, regionKey) {
    if (!el || el.nodeType !== 1 || !el.matches) return null;
    let blk = null;
    if (regionKey === 'sidebar') {
      blk = el.closest('.l-sidebar-right [data-aw-mod]') || el.closest('.homeCreditTracker') || el.closest('.sidebarModule') || el.closest('.l-sidebar-right [data-aw-mod-parent="1"] > *') || el.closest('.l-sidebar-right > *');
      if (blk && blk.getAttribute && blk.getAttribute('data-aw-mod-parent') === '1') blk = null;
    } else if (regionKey === 'main') {
      blk = el.closest('.homeSduiEmbed') || el.closest('.l-main [data-aw-mod]');
    }
    if (!blk || blk === el.closest('.header, .playControls')) return null;

    if (regionKey === 'sidebar') {
      const mod = blk.getAttribute && blk.getAttribute('data-aw-mod');
      if (mod) {
        const safeMod = mod.replace(/[^a-zA-Z0-9_-]/g, '');
        const label = blk.getAttribute('data-aw-mod-lbl') || humanizeClassName(mod);
        return {
          key: 'sidebar:mod:' + safeMod,
          selector: `.l-sidebar-right [data-aw-mod="${safeMod}"]`,
          label,
          el: blk,
          panel: 'sidebar',
        };
      }
    }

    if (regionKey === 'main') {
      const mod = blk.getAttribute && blk.getAttribute('data-aw-mod');
      if (mod && !blk.matches('.homeSduiEmbed')) {
        const safeMod = mod.replace(/[^a-zA-Z0-9_-]/g, '');
        const label = blk.getAttribute('data-aw-mod-lbl') || humanizeClassName(mod);
        return {
          key: 'main:mod:' + safeMod,
          selector: `[data-aw-mod="${safeMod}"]`,
          label,
          el: blk,
          panel: 'main',
        };
      }
    }

    // 1. Explicit Home SDUI embed container
    if (blk.matches('.homeSduiEmbed')) {
      return { key: 'main:mod:home-sdui-feed', selector: '.homeSduiEmbed', label: 'Home SDUI Feed', el: blk, panel: 'main' };
    }

    // 2. Embedded iframe slug (e.g. credit-tracker, home-sdui)
    const ifr = blk.matches('iframe') ? blk : blk.querySelector('iframe[src*="/n/embeds/"]');
    const slug = extractEmbedSlug(ifr);
    if (slug) {
      const safeSlug = slug.replace(/[^a-zA-Z0-9_-]/g, '');
      const label = slug === 'credit-tracker'
        ? 'Insights / Artist Tools'
        : (slug === 'home-sdui' ? 'Home SDUI Feed' : humanizeClassName(slug));
      const selector = regionKey === 'sidebar'
        ? `:is(.l-sidebar-right>*, .sidebarModule):has(iframe[src*="/n/embeds/${safeSlug}"])`
        : `.homeSduiEmbed:has(iframe[src*="/n/embeds/${safeSlug}"]), iframe[src*="/n/embeds/${safeSlug}"]`;
      return { key: 'embed:' + safeSlug, selector, label, el: blk, panel: regionKey };
    }

    // 3. Stable element ID
    if (blk.id && /^[a-zA-Z][\w-]*$/.test(blk.id)) {
      return { key: 'id:' + blk.id, selector: '#' + escCssIdent(blk.id), label: humanizeClassName(blk.id), el: blk, panel: regionKey };
    }

    // 4. Semantic class name on sidebar module / child
    const skipRe = /^(sc-|g-|l-|m-|u-|is-|has-|clearfix|sidebarModule$|webiEmbeddedModule|article|sound|full|compact|dark|light|visible|hidden)/i;
    const semanticCls = Array.from(blk.classList || []).find(c => c.length > 3 && !skipRe.test(c) && /^[a-zA-Z][\w-]*$/.test(c));
    if (semanticCls) {
      const prefix = regionKey === 'sidebar' ? '.l-sidebar-right ' : '';
      return {
        key: regionKey + ':cls:' + semanticCls,
        selector: prefix + '.' + escCssIdent(semanticCls),
        label: humanizeClassName(semanticCls),
        el: blk,
        panel: regionKey,
      };
    }

    // 5. Fallback: nth-child inside .l-sidebar-right
    if (regionKey === 'sidebar' && blk.parentElement && blk.parentElement.matches('.l-sidebar-right')) {
      const siblings = Array.from(blk.parentElement.children);
      const idx = siblings.indexOf(blk) + 1;
      if (idx > 0) {
        const heading = blk.querySelector('.sidebarHeader__actualTitle, .sidebarHeader__title, h2, h3');
        const hText = heading ? String(heading.textContent || '').trim().slice(0, 24) : '';
        return {
          key: 'sidebar:nth:' + idx,
          selector: `.l-sidebar-right > :nth-child(${idx})`,
          label: hText || `Sidebar Block #${idx}`,
          el: blk,
          panel: 'sidebar',
        };
      }
    }
    return null;
  }

  function detectRegionForIframe(ifr) {
    if (!ifr) return { key: 'main', label: 'Main Content', el: null, block: null };
    const slug = extractEmbedSlug(ifr);
    const sideParent = ifr.closest('.l-sidebar-right');
    if (sideParent || slug === 'credit-tracker') {
      const sideEl = sideParent || document.querySelector('.l-sidebar-right') || ifr;
      const blk = describeBlockElement(ifr, 'sidebar');
      return { key: 'sidebar', label: 'Sidebar', el: sideEl, block: blk };
    }
    const host = ifr.closest('.homeSduiEmbed, .l-main, #content') || ifr;
    const blk = describeBlockElement(ifr, 'main');
    return { key: 'main', label: 'Main Content', el: host, block: blk };
  }

  function detectRegionAtPoint(x, y) {
    if (typeof document.elementsFromPoint === 'function') {
      const els = document.elementsFromPoint(x, y);
      for (const el of els) {
        if (!el || isStudioUi(el)) continue;
        if (el.classList && el.classList.contains('aw-cs-ifr-shield') && el.__awIframe) {
          return detectRegionForIframe(el.__awIframe);
        }
        const hit = detectRegionAt(el, null, true);
        if (hit && hit.key !== 'global') return hit;
      }
    }
    // Rect-based fallback for SDUI iframes / sidebar / main
    const iframes = document.querySelectorAll(IFRAME_SEL);
    for (const ifr of iframes) {
      const r = ifr.getBoundingClientRect();
      if (r.width >= 20 && r.height >= 20 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        return detectRegionForIframe(ifr);
      }
    }
    const side = document.querySelector('.l-sidebar-right');
    if (side) {
      const r = side.getBoundingClientRect();
      if (r.width >= 20 && r.height >= 20 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        return { key: 'sidebar', label: 'Sidebar', el: side, block: null };
      }
    }
    const main = document.querySelector('.homeSduiEmbed, .l-main, #content');
    if (main) {
      const r = main.getBoundingClientRect();
      if (r.width >= 20 && r.height >= 20 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        return { key: 'main', label: 'Main Content', el: main, block: describeBlockElement(main, 'main') };
      }
    }
    return { key: 'global', label: 'Global', el: null, block: null };
  }

  function detectRegionAt(target, fromIframe, skipPointFallback) {
    if (fromIframe) {
      return detectRegionForIframe(fromIframe);
    }
    if (!target) return null;
    if (target.nodeType === 1 && target.classList && target.classList.contains('aw-cs-ifr-shield') && target.__awIframe) {
      return detectRegionForIframe(target.__awIframe);
    }
    if (isStudioUi(target)) return null;
    const el = target.nodeType === 1 ? target : target.parentElement;
    if (!el || typeof el.closest !== 'function') {
      return { key: 'global', label: 'Global', el: null, block: null };
    }
    const lyr = el.closest('#scl-panel, #scl-page, #scl-overlay');
    if (lyr) return { key: 'lyrics', label: 'Lyrics', el: lyr, block: null };
    const hdr = el.closest('.header');
    if (hdr) return { key: 'header', label: 'Header', el: hdr, block: null };
    const ply = el.closest('.playControls');
    if (ply) return { key: 'player', label: 'Player Bar', el: ply, block: null };
    const side = el.closest('.l-sidebar-right');
    if (side) return { key: 'sidebar', label: 'Sidebar', el: side, block: describeBlockElement(el, 'sidebar') };
    const ifr = el.closest(IFRAME_SEL);
    if (ifr) return detectRegionForIframe(ifr);
    const main = el.closest('.homeSduiEmbed, .l-main, #content');
    if (main) return { key: 'main', label: 'Main Content', el: main, block: describeBlockElement(el, 'main') };
    if (!skipPointFallback) {
      return { key: 'global', label: 'Global', el: null, block: null };
    }
    return { key: 'global', label: 'Global', el: null, block: null };
  }

  function getDrawerWidth() {
    if (!studioEl || !isOpen) return 0;
    const r = studioEl.getBoundingClientRect();
    return r.width > 0 ? r.width : DRAWER_W;
  }

  function getStageBounds() {
    const maxR = Math.max(80, window.innerWidth - getDrawerWidth());
    const minT = isOpen ? TOPBAR_H : 0;
    return { left: 0, top: minT, right: maxR, bottom: window.innerHeight };
  }

  function getRegionRect(key, el) {
    const st = getStageBounds();
    if (key === 'global' || !el || !el.isConnected) {
      if (isOpen && previewRect.width > 0 && previewRect.height > 0) {
        const l = Math.max(st.left, previewRect.left);
        const t = Math.max(st.top, previewRect.top);
        const r = Math.min(st.right, previewRect.left + previewRect.width);
        const b = Math.min(st.bottom, previewRect.top + previewRect.height);
        return { left: l, top: t, width: Math.max(20, r - l), height: Math.max(20, b - t) };
      }
      return { left: st.left + 2, top: st.top + 2, width: Math.max(20, st.right - st.left - 4), height: Math.max(20, st.bottom - st.top - 4) };
    }
    let r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) {
      const fallback = findRegionElement(key);
      if (fallback) r = fallback.getBoundingClientRect();
    }
    if (r.width < 2 || r.height < 2) return null;
    const left = Math.max(st.left, r.left);
    const top = Math.max(st.top, r.top);
    const right = Math.min(st.right, r.right);
    const bottom = Math.min(st.bottom, r.bottom);
    if (right <= left + 4 || bottom <= top + 4) return null;
    return { left, top, width: right - left, height: bottom - top };
  }

  function placeOverlayBox(box, tag, rect, text, skipTag) {
    if (!box) return;
    if (!rect) {
      box.style.display = 'none';
      if (tag) tag.style.display = 'none';
      return;
    }
    box.style.display = 'block';
    box.style.left = Math.round(rect.left) + 'px';
    box.style.top = Math.round(rect.top) + 'px';
    box.style.width = Math.round(rect.width) + 'px';
    box.style.height = Math.round(rect.height) + 'px';

    if (!tag || skipTag) {
      if (tag) tag.style.display = 'none';
      return;
    }
    const st = getStageBounds();
    tag.textContent = text;
    tag.style.display = 'block';
    const tagTop = rect.top >= st.top + 24 ? rect.top - 22 : rect.top + 4;
    const tagLeft = Math.max(4, Math.min(st.right - 160, rect.left));
    tag.style.left = Math.round(tagLeft) + 'px';
    tag.style.top = Math.round(Math.max(st.top + 2, tagTop)) + 'px';
  }

  function ensureOverlays() {
    injectStudioCss();
    const host = document.documentElement;
    if (!canvasFrameEl) {
      canvasFrameEl = document.createElement('div');
      canvasFrameEl.id = 'aw-cs-canvas-frame';
      host.appendChild(canvasFrameEl);
    }
    if (!shieldRootEl) {
      shieldRootEl = document.createElement('div');
      shieldRootEl.id = 'aw-cs-iframe-shields';
      shieldRootEl.addEventListener('wheel', e => {
        if (!isOpen || !pickMode) return;
        const sc = previewScale > 0.05 ? previewScale : 1;
        if (document.body && document.documentElement.classList.contains('aw-obs-mode')) {
          document.body.scrollBy({ left: e.deltaX / sc, top: e.deltaY / sc, behavior: 'auto' });
        } else {
          window.scrollBy({ left: e.deltaX, top: e.deltaY, behavior: 'auto' });
        }
      }, { passive: true });
      host.appendChild(shieldRootEl);
    }
    if (!hoverBoxEl) {
      hoverBoxEl = document.createElement('div');
      hoverBoxEl.id = 'aw-cs-hover-box';
      host.appendChild(hoverBoxEl);
    }
    if (!hoverTagEl) {
      hoverTagEl = document.createElement('div');
      hoverTagEl.id = 'aw-cs-hover-tag';
      host.appendChild(hoverTagEl);
    }
    if (!selBoxEl) {
      selBoxEl = document.createElement('div');
      selBoxEl.id = 'aw-cs-sel-box';
      host.appendChild(selBoxEl);
    }
    if (!selTagEl) {
      selTagEl = document.createElement('div');
      selTagEl.id = 'aw-cs-sel-tag';
      host.appendChild(selTagEl);
    }
    if (!moveGripEl) {
      moveGripEl = document.createElement('div');
      moveGripEl.id = 'aw-cs-move-grip';
      moveGripEl.title = 'Drag to move panel freely (X / Y)';
      moveGripEl.innerHTML = `<svg viewBox="0 0 16 16" fill="currentColor"><circle cx="5" cy="3.5" r="1.3"/><circle cx="11" cy="3.5" r="1.3"/><circle cx="5" cy="8" r="1.3"/><circle cx="11" cy="8" r="1.3"/><circle cx="5" cy="12.5" r="1.3"/><circle cx="11" cy="12.5" r="1.3"/></svg><span id="aw-cs-move-lbl">Move</span>`;
      moveGripEl.addEventListener('mousedown', ev => {
        if (!isOpen || !isMovablePanel(selRegion) || ensureLayoutObj().hiddenRegions[selRegion]) return;
        startMoveDrag(ev, selRegion, moveGripEl);
      });
      host.appendChild(moveGripEl);
    }
    if (!handlesRootEl) {
      handlesRootEl = document.createElement('div');
      handlesRootEl.id = 'aw-cs-handles';
      host.appendChild(handlesRootEl);
    }
    if (!resizeTipEl) {
      resizeTipEl = document.createElement('div');
      resizeTipEl.id = 'aw-cs-resize-tip';
      host.appendChild(resizeTipEl);
    }
    if (!snapVEl) {
      snapVEl = document.createElement('div');
      snapVEl.id = 'aw-cs-snap-v';
      host.appendChild(snapVEl);
    }
    if (!snapHEl) {
      snapHEl = document.createElement('div');
      snapHEl.id = 'aw-cs-snap-h';
      host.appendChild(snapHEl);
    }
    if (!topBarEl) {
      topBarEl = document.createElement('header');
      topBarEl.id = 'aw-cs-topbar';
      topBarEl.setAttribute('aria-label', 'Design Studio Top Bar');
      topBarEl.innerHTML = `
        <div class="awcs-tb-l">
          <span class="awcs-tb-title">Design Studio</span>
          <button class="awcs-pick act" id="awcs-pick-toggle" title="Toggle Pick on Page mode" aria-pressed="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>
            <span>Pick on Page</span>
          </button>
          <div class="awcs-zoom-seg" role="group" aria-label="Preview zoom">
            <button type="button" id="awcs-zoom-fit" class="act" title="Fit entire screen into preview canvas">Fit</button>
            <button type="button" id="awcs-zoom-100" title="Show canvas at 100% scale">100%</button>
          </div>
        </div>
        <div class="awcs-tb-c" id="awcs-tb-controls">
          <span class="awcs-qb-name" id="awcs-qb-name">Global</span>
          <span class="awcs-qb-grp hidden" id="awcs-qb-pos-grp">
            <span class="awcs-qb-lbl">X</span>
            <input class="awcs-qb-num" type="number" id="awcs-qb-x" min="-2000" max="2000" step="1" value="0" title="Panel horizontal offset (px)">
            <span class="awcs-qb-lbl">Y</span>
            <input class="awcs-qb-num" type="number" id="awcs-qb-y" min="-2000" max="2000" step="1" value="0" title="Panel vertical offset (px)">
          </span>
          <span class="awcs-qb-grp hidden" id="awcs-qb-size-grp">
            <span class="awcs-qb-lbl" id="awcs-qb-sz-lbl">W</span>
            <input class="awcs-qb-range" type="range" id="awcs-qb-sz" min="200" max="520" value="300">
            <span class="awcs-qb-val" id="awcs-qb-sz-v">300px</span>
          </span>
          <span class="awcs-qb-grp hidden" id="awcs-qb-sh-grp">
            <span class="awcs-qb-lbl">H</span>
            <input class="awcs-qb-range" type="range" id="awcs-qb-sh" min="240" max="1200" value="600" title="Sidebar Max Height">
            <span class="awcs-qb-val" id="awcs-qb-sh-v">Auto</span>
          </span>
          <span class="awcs-tb-sep"></span>
          <span class="awcs-qb-grp">
            <span class="awcs-qb-lbl">Opacity</span>
            <input class="awcs-qb-range" type="range" id="awcs-qb-op" min="5" max="100" value="72">
            <span class="awcs-qb-val" id="awcs-qb-op-v">72%</span>
          </span>
          <input class="awcs-qb-col" type="color" id="awcs-qb-col" value="#14141a" title="Tint color">
          <input type="file" id="awcs-qb-file" data-awcs-file="1" accept="image/*" multiple tabindex="-1" style="${HIDDEN_FILE_STYLE}">
          <button class="awcs-qb-btn" id="awcs-qb-photo" title="Add background photo">+ Photo</button>
          <button class="awcs-qb-btn danger hidden" id="awcs-qb-hide-blk" title="Hide this specific block">Hide Block</button>
          <button class="awcs-qb-btn danger hidden" id="awcs-qb-hide" title="Hide this panel (restore in Inspector)">Hide</button>
          <button class="awcs-qb-btn hidden" id="awcs-qb-rst-pos" title="Reset X/Y offset for this panel">Reset Pos</button>
          <button class="awcs-qb-btn" id="awcs-qb-reset" title="Reset this region">Reset</button>
        </div>
        <div class="awcs-tb-r">
          <button class="awcs-qb-btn awcs-hist-btn" id="awcs-undo" title="Undo (Ctrl+Z)" disabled>&#8630;</button>
          <button class="awcs-qb-btn awcs-hist-btn" id="awcs-redo" title="Redo (Ctrl+Y / Ctrl+Shift+Z)" disabled>&#8631;</button>
          <span class="awcs-tb-sep"></span>
          <button class="awcs-btn pri sm" id="awcs-tb-done" title="Exit Design Mode (Esc)">Done (Esc)</button>
        </div>`;
      host.appendChild(topBarEl);

      topBarEl.querySelector('#awcs-undo').onclick = performUndo;
      topBarEl.querySelector('#awcs-redo').onclick = performRedo;

      topBarEl.querySelector('#awcs-pick-toggle').onclick = () => {
        pickMode = !pickMode;
        if (!pickMode) {
          hoveredHit = null;
          removeIframeShields();
        }
        syncPickToggleUi();
        scheduleOverlaySync();
      };
      topBarEl.querySelector('#awcs-zoom-fit').onclick = () => {
        zoomMode = 'fit';
        updateObsCanvasMetrics();
        scheduleOverlaySync();
      };
      topBarEl.querySelector('#awcs-zoom-100').onclick = () => {
        zoomMode = '100';
        updateObsCanvasMetrics();
        scheduleOverlaySync();
      };
      topBarEl.querySelector('#awcs-tb-done').onclick = closeStudio;

      const qbX = topBarEl.querySelector('#awcs-qb-x');
      const qbY = topBarEl.querySelector('#awcs-qb-y');
      const qbSz = topBarEl.querySelector('#awcs-qb-sz');
      const qbSzV = topBarEl.querySelector('#awcs-qb-sz-v');
      const qbSh = topBarEl.querySelector('#awcs-qb-sh');
      const qbShV = topBarEl.querySelector('#awcs-qb-sh-v');
      const qbOp = topBarEl.querySelector('#awcs-qb-op');
      const qbOpV = topBarEl.querySelector('#awcs-qb-op-v');
      const qbCol = topBarEl.querySelector('#awcs-qb-col');
      const qbFile = topBarEl.querySelector('#awcs-qb-file');
      const qbPhoto = topBarEl.querySelector('#awcs-qb-photo');
      const qbHideBlk = topBarEl.querySelector('#awcs-qb-hide-blk');
      const qbHide = topBarEl.querySelector('#awcs-qb-hide');
      const qbRstPos = topBarEl.querySelector('#awcs-qb-rst-pos');
      const qbReset = topBarEl.querySelector('#awcs-qb-reset');

      function applyTopBarOffset() {
        if (!isMovablePanel(selRegion)) return;
        const pos = setPanelOffsets(selRegion, qbX.value, qbY.value);
        qbX.value = String(pos.x);
        qbY.value = String(pos.y);
        syncDrawerInput('#awcs-lay-x', String(pos.x));
        syncDrawerInput('#awcs-lay-y', String(pos.y));
        saveConfig();
        applyLayoutCss();
        scheduleOverlaySync();
      }
      qbX.oninput = applyTopBarOffset;
      qbY.oninput = applyTopBarOffset;
      bindUndoableInput(qbX);
      bindUndoableInput(qbY);
      bindUndoableInput(qbSz);
      bindUndoableInput(qbSh);
      bindUndoableInput(qbOp);
      bindUndoableInput(qbCol);
      qbRstPos.onclick = () => {
        if (!isMovablePanel(selRegion)) return;
        const prevSnap = snapshotCfg();
        setPanelOffsets(selRegion, 0, 0);
        qbX.value = '0';
        qbY.value = '0';
        syncDrawerInput('#awcs-lay-x', '0');
        syncDrawerInput('#awcs-lay-y', '0');
        pushUndoSnapshot(prevSnap);
        saveConfig();
        applyLayoutCss();
        scheduleOverlaySync();
      };

      qbSz.oninput = () => {
        const spec = SIZE_SPECS[selRegion];
        if (!spec) return;
        const val = clamp(Math.round(Number(qbSz.value)), spec.min, spec.max);
        ensureLayoutObj()[spec.field] = val;
        qbSzV.textContent = val + spec.unit;
        syncDrawerInput('#awcs-lay-sz', String(val), '#awcs-lay-sz-v', val + spec.unit);
        saveConfig();
        applyLayoutCss();
        scheduleOverlaySync();
      };
      qbSh.oninput = () => {
        const val = clamp(Math.round(Number(qbSh.value)), SIDEBAR_H_SPEC.min, SIDEBAR_H_SPEC.max);
        ensureLayoutObj().sidebarHeight = val;
        qbShV.textContent = val + SIDEBAR_H_SPEC.unit;
        syncDrawerInput('#awcs-lay-sh', String(val), '#awcs-lay-sh-v', val + SIDEBAR_H_SPEC.unit);
        saveConfig();
        applyLayoutCss();
        scheduleOverlaySync();
      };

      qbOp.oninput = () => {
        const val = Number(qbOp.value);
        qbOpV.textContent = val + '%';
        const pageCfg = ensurePageEntry(selPage);
        if (selRegion === 'global') {
          cfg.general.cardOpacity = val / 100;
          syncDrawerInput('#awcs-op', String(val), '#awcs-op-v', val + '%');
        } else {
          const regCfg = pageCfg.regions[selRegion];
          if (!regCfg.enabled) {
            regCfg.enabled = true;
            regCfg.opacity = val / 100;
            saveConfig();
            applyCustomTheme(true);
            renderStudio();
            return;
          }
          regCfg.opacity = val / 100;
          syncDrawerInput('#awcs-rop', String(val), '#awcs-rop-v', val + '%');
        }
        saveConfig();
        applyCustomTheme(true);
      };

      qbCol.oninput = () => {
        const col = qbCol.value;
        const pageCfg = ensurePageEntry(selPage);
        if (selRegion === 'global') {
          cfg.general.tint = col;
          syncDrawerInput('#awcs-tint', col);
        } else {
          const regCfg = pageCfg.regions[selRegion];
          if (!regCfg.enabled) {
            regCfg.enabled = true;
            regCfg.color = col;
            saveConfig();
            applyCustomTheme(true);
            renderStudio();
            return;
          }
          regCfg.color = col;
          syncDrawerInput('#awcs-rcol', col);
        }
        saveConfig();
        applyCustomTheme(true);
      };

      qbPhoto.onclick = () => {
        try { qbFile.value = ''; } catch (_) {}
        qbFile.click();
      };
      qbFile.onchange = () => handleStudioFiles(qbFile);

      qbHideBlk.onclick = () => {
        if (!selBlock || !selBlock.key || !selBlock.selector) return;
        const prevSnap = snapshotCfg();
        const entry = {
          selector: selBlock.selector,
          label: selBlock.label || selBlock.key,
        };
        if (selBlock.panel === 'sidebar' || selBlock.panel === 'header' || selBlock.panel === 'main') {
          entry.panel = selBlock.panel;
        } else if (selRegion === 'sidebar' || selRegion === 'header' || selRegion === 'main') {
          entry.panel = selRegion;
        }
        ensureLayoutObj().hiddenBlocks[selBlock.key] = entry;
        selBlock = null;
        hoveredHit = null;
        drawerHoverItem = null;
        pushUndoSnapshot(prevSnap);
        saveConfig();
        applyLayoutCss();
        renderStudio();
        syncQuickBar();
        scheduleOverlaySync();
      };

      qbHide.onclick = () => {
        if (selRegion === 'global') return;
        const prevSnap = snapshotCfg();
        ensureLayoutObj().hiddenRegions[selRegion] = true;
        selBlock = null;
        selElement = null;
        hoveredHit = null;
        pushUndoSnapshot(prevSnap);
        saveConfig();
        applyLayoutCss();
        renderStudio();
        syncQuickBar();
        scheduleOverlaySync();
      };

      qbReset.onclick = async () => {
        const prevSnap = snapshotCfg();
        const pageCfg = ensurePageEntry(selPage);
        const lay = ensureLayoutObj();
        if (selRegion === 'global') {
          cfg.general.tint = '#14141a';
          cfg.general.cardOpacity = 0.72;
          cfg.general.blur = 6;
          cfg.general.dim = 15;
        } else {
          const prevPhotos = pageCfg.regions[selRegion].photos || [];
          pageCfg.regions[selRegion] = defaultRegion(false);
          pageCfg.regions[selRegion].photos = prevPhotos;
          delete lay.hiddenRegions[selRegion];
          if (SIZE_SPECS[selRegion]) lay[SIZE_SPECS[selRegion].field] = null;
          if (selRegion === 'sidebar') {
            lay.sidebarHeight = null;
            lay.sidebarOrder = [];
          }
          if (lay.panels[selRegion]) lay.panels[selRegion] = defaultPanelLayout();
        }
        pushUndoSnapshot(prevSnap);
        saveConfig();
        await applyCustomTheme(true);
        renderStudio();
        syncQuickBar();
        scheduleOverlaySync();
      };
    }
  }

  function syncDrawerInput(sel, value, labelSel, labelText) {
    if (!studioEl) return;
    const el = studioEl.querySelector(sel);
    if (el) el.value = value;
    if (labelSel) {
      const lb = studioEl.querySelector(labelSel);
      if (lb) lb.textContent = labelText;
    }
  }

  // --- Undo / Redo History (in-memory while Design Mode is open) ---
  function snapshotCfg() {
    try { return JSON.stringify(cfg); } catch (_) { return ''; }
  }
  function syncHistoryButtons() {
    if (!topBarEl) return;
    const uBtn = topBarEl.querySelector('#awcs-undo');
    const rBtn = topBarEl.querySelector('#awcs-redo');
    if (uBtn) uBtn.disabled = undoStack.length === 0;
    if (rBtn) rBtn.disabled = redoStack.length === 0;
  }
  function pushUndoSnapshot(snap) {
    if (!isOpen || !snap) return;
    const cur = snapshotCfg();
    if (!cur || snap === cur) return;
    if (undoStack.length && undoStack[undoStack.length - 1] === snap) {
      redoStack = [];
      syncHistoryButtons();
      return;
    }
    undoStack.push(snap);
    if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    redoStack = [];
    syncHistoryButtons();
  }
  function clearHistory() {
    undoStack = [];
    redoStack = [];
    pendingGestureSnap = null;
    syncHistoryButtons();
  }
  function collectReferencedPhotoIds() {
    const ids = new Set();
    if (!cfg || !cfg.pages) return ids;
    for (const p of Object.values(cfg.pages)) {
      if (!p || !p.regions) continue;
      for (const r of Object.values(p.regions)) {
        if (!r || !Array.isArray(r.photos)) continue;
        for (const ph of r.photos) {
          if (ph && ph.id) ids.add(ph.id);
        }
      }
    }
    return ids;
  }
  async function flushDeletedPhotos() {
    if (!pendingDeletedPhotoIds.length) return;
    const list = pendingDeletedPhotoIds.slice();
    pendingDeletedPhotoIds = [];
    const referenced = collectReferencedPhotoIds();
    for (const id of list) {
      if (!referenced.has(id)) {
        try { await dbDeletePhoto(id); } catch (_) {}
      }
    }
  }
  async function applyHistorySnapshot(snap) {
    try {
      const parsed = JSON.parse(snap);
      if (!parsed || typeof parsed !== 'object') return;
      cfg = parsed;
      ensureLayoutObj();
      if (!cfg.pages || typeof cfg.pages !== 'object') cfg.pages = { '*': defaultPage() };
      if (!cfg.pages['*']) cfg.pages['*'] = defaultPage();
      if (!cfg.general || typeof cfg.general !== 'object') cfg.general = defaultConfig().general;
      if (typeof cfg.general.autoPhotoAccent !== 'boolean') cfg.general.autoPhotoAccent = true;
      saveConfig();
      selElement = selRegion === 'toolbar' ? null : findRegionElement(selRegion);
      selBlock = null;
      hoveredHit = null;
      drawerHoverItem = null;
      applyLayoutCss();
      await applyCustomTheme(true);
      renderStudio();
      syncQuickBar();
      syncHistoryButtons();
      scheduleOverlaySync();
    } catch (_) {}
  }
  function performUndo() {
    if (!isOpen || !undoStack.length) return;
    pendingGestureSnap = null;
    const cur = snapshotCfg();
    const prev = undoStack.pop();
    if (cur) redoStack.push(cur);
    applyHistorySnapshot(prev);
  }
  function performRedo() {
    if (!isOpen || !redoStack.length) return;
    pendingGestureSnap = null;
    const cur = snapshotCfg();
    const next = redoStack.pop();
    if (cur) undoStack.push(cur);
    applyHistorySnapshot(next);
  }
  function bindUndoableInput(el) {
    if (!el || el.__awUndoBound) return;
    el.__awUndoBound = true;
    const startGesture = () => {
      if (!pendingGestureSnap) pendingGestureSnap = snapshotCfg();
    };
    const commitGesture = () => {
      if (pendingGestureSnap) {
        const s = pendingGestureSnap;
        pendingGestureSnap = null;
        pushUndoSnapshot(s);
      }
    };
    el.addEventListener('pointerdown', startGesture);
    el.addEventListener('mousedown', startGesture);
    el.addEventListener('focus', startGesture);
    el.addEventListener('keydown', startGesture);
    el.addEventListener('change', commitGesture);
    el.addEventListener('blur', commitGesture);
  }
  function isEditableFocus(target) {
    if (!target || target.nodeType !== 1) return false;
    const tag = target.tagName;
    if (tag === 'TEXTAREA' || target.isContentEditable) return true;
    if (tag === 'INPUT') {
      const tp = String(target.type || 'text').toLowerCase();
      return tp === 'text' || tp === 'search' || tp === 'url' || tp === 'email' || tp === 'password' || tp === 'number' || tp === 'tel';
    }
    return false;
  }

  // --- Magnetic Snap Guides (OBS-style, 10px canvas-space threshold) ---
  function getCanvasMetrics() {
    const sc = previewScale > 0.05 ? previewScale : 1;
    const canvasW = Math.max(320, window.innerWidth || 1280);
    const canvasH = Math.max(240, window.innerHeight || 720);
    return {
      sc,
      ox: previewRect.left || 0,
      oy: previewRect.top || TOPBAR_H,
      canvasW,
      canvasH,
    };
  }
  function getElementCanvasRect(el) {
    if (!el || !el.isConnected) return null;
    const m = getCanvasMetrics();
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return null;
    const left = (r.left - m.ox) / m.sc;
    const top = (r.top - m.oy) / m.sc;
    const width = r.width / m.sc;
    const height = r.height / m.sc;
    return { left, top, width, height, right: left + width, bottom: top + height };
  }
  function hideSnapGuides() {
    if (snapVEl) snapVEl.style.display = 'none';
    if (snapHEl) snapHEl.style.display = 'none';
  }
  function showSnapGuides(guideX, guideY) {
    const m = getCanvasMetrics();
    const st = getStageBounds();
    if (snapVEl) {
      if (typeof guideX === 'number' && isFinite(guideX)) {
        const vx = Math.round(m.ox + guideX * m.sc);
        const top = Math.max(st.top, Math.round(m.oy));
        const bottom = Math.min(st.bottom, Math.round(m.oy + m.canvasH * m.sc));
        if (vx >= st.left - 1 && vx <= st.right + 1 && bottom > top) {
          snapVEl.style.display = 'block';
          snapVEl.style.left = clamp(vx, st.left, st.right - 1) + 'px';
          snapVEl.style.top = top + 'px';
          snapVEl.style.height = (bottom - top) + 'px';
        } else {
          snapVEl.style.display = 'none';
        }
      } else {
        snapVEl.style.display = 'none';
      }
    }
    if (snapHEl) {
      if (typeof guideY === 'number' && isFinite(guideY)) {
        const hy = Math.round(m.oy + guideY * m.sc);
        const left = Math.max(st.left, Math.round(m.ox));
        const right = Math.min(st.right, Math.round(m.ox + m.canvasW * m.sc));
        if (hy >= st.top - 1 && hy <= st.bottom + 1 && right > left) {
          snapHEl.style.display = 'block';
          snapHEl.style.top = clamp(hy, st.top, st.bottom - 1) + 'px';
          snapHEl.style.left = left + 'px';
          snapHEl.style.width = (right - left) + 'px';
        } else {
          snapHEl.style.display = 'none';
        }
      } else {
        snapHEl.style.display = 'none';
      }
    }
  }
  function pickBestSnap(candidates) {
    let best = null;
    let bestAbs = SNAP_THRESHOLD + 0.001;
    for (const c of candidates) {
      const ad = Math.abs(c.delta);
      if (ad <= SNAP_THRESHOLD && ad < bestAbs) {
        bestAbs = ad;
        best = c;
      }
    }
    return best;
  }
  function computeMoveSnap(rawOx, rawOy, baseRect, bypass) {
    if (bypass || !baseRect) return { x: rawOx, y: rawOy, guideX: null, guideY: null };
    const m = getCanvasMetrics();
    const halfW = m.canvasW / 2;
    const halfH = m.canvasH / 2;
    const candL = baseRect.left + rawOx;
    const candR = candL + baseRect.width;
    const candCx = candL + baseRect.width / 2;
    const candT = baseRect.top + rawOy;
    const candB = candT + baseRect.height;
    const candCy = candT + baseRect.height / 2;

    const originGX = baseRect.left >= 0 && baseRect.left <= m.canvasW ? baseRect.left : clamp(baseRect.left + baseRect.width / 2, 0, m.canvasW);
    const originGY = baseRect.top >= 0 && baseRect.top <= m.canvasH ? baseRect.top : clamp(baseRect.top + baseRect.height / 2, 0, m.canvasH);

    const bestX = pickBestSnap([
      { delta: -rawOx, guide: originGX },
      { delta: 0 - candL, guide: 0 },
      { delta: halfW - candL, guide: halfW },
      { delta: m.canvasW - candR, guide: m.canvasW },
      { delta: halfW - candR, guide: halfW },
      { delta: halfW - candCx, guide: halfW },
    ]);
    const bestY = pickBestSnap([
      { delta: -rawOy, guide: originGY },
      { delta: 0 - candT, guide: 0 },
      { delta: halfH - candT, guide: halfH },
      { delta: m.canvasH - candB, guide: m.canvasH },
      { delta: halfH - candB, guide: halfH },
      { delta: halfH - candCy, guide: halfH },
    ]);
    return {
      x: bestX ? rawOx + bestX.delta : rawOx,
      y: bestY ? rawOy + bestY.delta : rawOy,
      guideX: bestX ? bestX.guide : null,
      guideY: bestY ? bestY.guide : null,
    };
  }
  function computeResizeSnap(key, edge, rawVal, spec, startRect, bypass) {
    if (bypass || !startRect) return { val: clamp(Math.round(rawVal), spec.min, spec.max), guideX: null, guideY: null };
    const m = getCanvasMetrics();
    const halfW = m.canvasW / 2;
    const halfH = m.canvasH / 2;
    let val = rawVal;
    let guideX = null;
    let guideY = null;
    if (key === 'sidebar') {
      if (edge === 'left') {
        const edgeX = startRect.right - rawVal;
        const best = pickBestSnap([
          { delta: 0 - edgeX, guide: 0 },
          { delta: halfW - edgeX, guide: halfW },
          { delta: m.canvasW - edgeX, guide: m.canvasW },
        ]);
        if (best) {
          const snapped = clamp(Math.round(startRect.right - best.guide), spec.min, spec.max);
          if (Math.abs((startRect.right - snapped) - best.guide) <= SNAP_THRESHOLD) {
            val = snapped;
            guideX = best.guide;
          }
        }
      } else {
        const edgeX = startRect.left + rawVal;
        const best = pickBestSnap([
          { delta: 0 - edgeX, guide: 0 },
          { delta: halfW - edgeX, guide: halfW },
          { delta: m.canvasW - edgeX, guide: m.canvasW },
        ]);
        if (best) {
          const snapped = clamp(Math.round(best.guide - startRect.left), spec.min, spec.max);
          if (Math.abs((startRect.left + snapped) - best.guide) <= SNAP_THRESHOLD) {
            val = snapped;
            guideX = best.guide;
          }
        }
      }
    } else if (key === 'main') {
      const center = startRect.left + startRect.width / 2;
      if (edge === 'right') {
        const edgeX = center + rawVal / 2;
        const best = pickBestSnap([
          { delta: m.canvasW - edgeX, guide: m.canvasW },
          { delta: halfW - edgeX, guide: halfW },
        ]);
        if (best) {
          const snapped = clamp(Math.round((best.guide - center) * 2), spec.min, spec.max);
          if (Math.abs((center + snapped / 2) - best.guide) <= SNAP_THRESHOLD) {
            val = snapped;
            guideX = best.guide;
          }
        }
      } else {
        const edgeX = center - rawVal / 2;
        const best = pickBestSnap([
          { delta: 0 - edgeX, guide: 0 },
          { delta: halfW - edgeX, guide: halfW },
        ]);
        if (best) {
          const snapped = clamp(Math.round((center - best.guide) * 2), spec.min, spec.max);
          if (Math.abs((center - snapped / 2) - best.guide) <= SNAP_THRESHOLD) {
            val = snapped;
            guideX = best.guide;
          }
        }
      }
    } else if (key === 'sidebar' && edge === 'bottom') {
      const edgeY = startRect.top + rawVal;
      const best = pickBestSnap([
        { delta: 0 - edgeY, guide: 0 },
        { delta: halfH - edgeY, guide: halfH },
        { delta: m.canvasH - edgeY, guide: m.canvasH },
      ]);
      if (best) {
        const snapped = clamp(Math.round(best.guide - startRect.top), spec.min, spec.max);
        if (Math.abs((startRect.top + snapped) - best.guide) <= SNAP_THRESHOLD) {
          val = snapped;
          guideY = best.guide;
        }
      }
    } else if (key === 'header') {
      const edgeY = startRect.top + rawVal;
      const best = pickBestSnap([
        { delta: 0 - edgeY, guide: 0 },
        { delta: halfH - edgeY, guide: halfH },
        { delta: m.canvasH - edgeY, guide: m.canvasH },
      ]);
      if (best) {
        const snapped = clamp(Math.round(best.guide - startRect.top), spec.min, spec.max);
        if (Math.abs((startRect.top + snapped) - best.guide) <= SNAP_THRESHOLD) {
          val = snapped;
          guideY = best.guide;
        }
      }
    } else if (key === 'player') {
      const edgeY = startRect.bottom - rawVal;
      const best = pickBestSnap([
        { delta: 0 - edgeY, guide: 0 },
        { delta: halfH - edgeY, guide: halfH },
        { delta: m.canvasH - edgeY, guide: m.canvasH },
      ]);
      if (best) {
        const snapped = clamp(Math.round(startRect.bottom - best.guide), spec.min, spec.max);
        if (Math.abs((startRect.bottom - snapped) - best.guide) <= SNAP_THRESHOLD) {
          val = snapped;
          guideY = best.guide;
        }
      }
    }
    return { val: clamp(Math.round(val), spec.min, spec.max), guideX, guideY };
  }

  function cleanupHandleDrag() {
    if (handleDragCleanup) {
      handleDragCleanup();
      handleDragCleanup = null;
    }
    isResizing = false;
    hideSnapGuides();
    if (!isMoving && resizeTipEl) resizeTipEl.style.display = 'none';
  }

  function cleanupMoveDrag() {
    if (moveDragCleanup) {
      moveDragCleanup();
      moveDragCleanup = null;
    }
    isMoving = false;
    hideSnapGuides();
    document.documentElement.style.cursor = '';
    if (moveGripEl) moveGripEl.classList.remove('drag');
    if (!isResizing && resizeTipEl) resizeTipEl.style.display = 'none';
  }

  function showLiveBadge(cx, cy, text) {
    if (!resizeTipEl) return;
    const st = getStageBounds();
    resizeTipEl.textContent = text;
    resizeTipEl.style.display = 'block';
    const tx = clamp(cx + 14, st.left + 8, Math.max(st.left + 8, st.right - 170));
    const ty = clamp(cy - 30, st.top + 8, Math.max(st.top + 8, st.bottom - 30));
    resizeTipEl.style.left = Math.round(tx) + 'px';
    resizeTipEl.style.top = Math.round(ty) + 'px';
  }

  function syncTopBarOffsets(key, x, y) {
    if (!topBarEl || selRegion !== key) return;
    const qx = topBarEl.querySelector('#awcs-qb-x');
    const qy = topBarEl.querySelector('#awcs-qb-y');
    if (qx) qx.value = String(x);
    if (qy) qy.value = String(y);
  }

  function startMoveDrag(e, key, gripEl, pendingThreshold) {
    if (!isMovablePanel(key) || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    cleanupMoveDrag();
    cleanupHandleDrag();

    const sc = () => (previewScale > 0.05 ? previewScale : 1);
    const sx = e.clientX;
    const sy = e.clientY;
    const startOff = getPanelOffsets(key);
    const startSnap = snapshotCfg();
    const targetEl = selElement || findRegionElement(key);
    const startRect = getElementCanvasRect(targetEl);
    const baseRect = startRect
      ? {
          left: startRect.left - startOff.x,
          top: startRect.top - startOff.y,
          width: startRect.width,
          height: startRect.height,
        }
      : null;
    let active = !pendingThreshold;

    function activate() {
      active = true;
      isMoving = true;
      suppressNextClick = true;
      document.documentElement.style.cursor = 'grabbing';
      if (gripEl) gripEl.classList.add('drag');
      if (hoverBoxEl) hoverBoxEl.style.display = 'none';
      if (hoverTagEl) hoverTagEl.style.display = 'none';
      showLiveBadge(sx, sy, formatMetricsBadge(key, selElement));
    }

    if (active) {
      e.stopImmediatePropagation();
      activate();
    }

    const onMove = ev => {
      const rawDx = ev.clientX - sx;
      const rawDy = ev.clientY - sy;
      if (!active) {
        if (Math.abs(rawDx) < 3 && Math.abs(rawDy) < 3) return;
        activate();
      }
      const scale = sc();
      const rawOx = startOff.x + rawDx / scale;
      const rawOy = startOff.y + rawDy / scale;
      const snapped = computeMoveSnap(rawOx, rawOy, baseRect, ev.altKey);
      const pos = setPanelOffsets(key, snapped.x, snapped.y);
      showSnapGuides(snapped.guideX, snapped.guideY);
      applyLayoutCss();
      syncDrawerInput('#awcs-lay-x', String(pos.x));
      syncDrawerInput('#awcs-lay-y', String(pos.y));
      syncTopBarOffsets(key, pos.x, pos.y);
      showLiveBadge(ev.clientX, ev.clientY, formatMetricsBadge(key, selElement));
      scheduleOverlaySync();
    };

    const onUp = () => {
      const didMove = active;
      cleanupMoveDrag();
      hideSnapGuides();
      if (didMove) {
        pushUndoSnapshot(startSnap);
        saveConfig();
        scheduleOverlaySync();
        setTimeout(() => { suppressNextClick = false; }, 0);
      }
    };

    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', onUp, true);
    moveDragCleanup = () => {
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('mouseup', onUp, true);
    };
  }

  function removeIframeShields() {
    if (!shieldRootEl) return;
    shieldRootEl.classList.remove('on');
    while (shieldRootEl.firstChild) {
      shieldRootEl.firstChild.__awIframe = null;
      shieldRootEl.removeChild(shieldRootEl.firstChild);
    }
  }

  function syncIframeShields() {
    if (!shieldRootEl) return;
    if (!isOpen || !pickMode) {
      removeIframeShields();
      return;
    }
    const st = getStageBounds();
    const iframes = [];
    const seen = new Set();
    document.querySelectorAll(IFRAME_SEL + ', .l-sidebar-right iframe, .homeSduiEmbed iframe, .l-main iframe').forEach(ifr => {
      if (seen.has(ifr)) return;
      seen.add(ifr);
      if (isStudioUi(ifr)) return;
      const r = ifr.getBoundingClientRect();
      if (r.width < 40 || r.height < 30) return;
      const left = Math.max(st.left, r.left);
      const top = Math.max(st.top, r.top);
      const right = Math.min(st.right, r.right);
      const bottom = Math.min(st.bottom, r.bottom);
      if (right <= left + 4 || bottom <= top + 4) return;
      iframes.push({ ifr, left, top, width: right - left, height: bottom - top });
    });

    if (!iframes.length) {
      removeIframeShields();
      return;
    }
    shieldRootEl.classList.add('on');
    while (shieldRootEl.children.length > iframes.length) {
      const last = shieldRootEl.lastChild;
      last.__awIframe = null;
      shieldRootEl.removeChild(last);
    }
    for (let i = 0; i < iframes.length; i++) {
      let sh = shieldRootEl.children[i];
      if (!sh) {
        sh = document.createElement('div');
        sh.className = 'aw-cs-ifr-shield';
        shieldRootEl.appendChild(sh);
      }
      const it = iframes[i];
      sh.__awIframe = it.ifr;
      sh.style.left = Math.round(it.left) + 'px';
      sh.style.top = Math.round(it.top) + 'px';
      sh.style.width = Math.round(it.width) + 'px';
      sh.style.height = Math.round(it.height) + 'px';
    }
  }

  function clearResizeHandles() {
    if (!handlesRootEl) return;
    handlesRootEl.classList.remove('on');
    handlesRootEl.innerHTML = '';
  }

  function getCurrentSizeValue(key) {
    const spec = SIZE_SPECS[key];
    if (!spec) return 0;
    const lay = ensureLayoutObj();
    if (typeof lay[spec.field] === 'number') return lay[spec.field];
    const el = key === 'main'
      ? (document.querySelector('.l-container.l-content, #content > .l-content, .l-fluid-fixed, .homeSduiEmbed') || findRegionElement(key))
      : findRegionElement(key);
    if (el) {
      const r = el.getBoundingClientRect();
      const sc = previewScale > 0.05 ? previewScale : 1;
      if (key === 'sidebar' || key === 'main') {
        const w = r.width / sc;
        if (w >= 80) return clamp(Math.round(w), spec.min, spec.max);
      } else {
        const h = r.height / sc;
        if (h >= 20) return clamp(Math.round(h), spec.min, spec.max);
      }
    }
    return spec.fallback;
  }

  function getSidebarHeightValue() {
    const lay = ensureLayoutObj();
    if (typeof lay.sidebarHeight === 'number') return clamp(Math.round(lay.sidebarHeight), SIDEBAR_H_SPEC.min, SIDEBAR_H_SPEC.max);
    const el = findRegionElement('sidebar');
    if (el) {
      const r = el.getBoundingClientRect();
      const sc = previewScale > 0.05 ? previewScale : 1;
      const h = r.height / sc;
      if (h >= 120) return clamp(Math.round(h), SIDEBAR_H_SPEC.min, SIDEBAR_H_SPEC.max);
    }
    return SIDEBAR_H_SPEC.fallback;
  }

  function startHandleDrag(e, key, edge, handleEl) {
    const isSidebarH = key === 'sidebar' && edge === 'bottom';
    const spec = isSidebarH ? SIDEBAR_H_SPEC : SIZE_SPECS[key];
    if (!spec || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    cleanupMoveDrag();
    cleanupHandleDrag();

    isResizing = true;
    handleEl.classList.add('drag');
    const sx = e.clientX;
    const sy = e.clientY;
    const startVal = isSidebarH ? getSidebarHeightValue() : getCurrentSizeValue(key);
    const startSnap = snapshotCfg();
    const sizeTargetEl = key === 'main'
      ? (document.querySelector('.l-container.l-content, #content > .l-content, .l-fluid-fixed, .homeSduiEmbed') || findRegionElement(key))
      : findRegionElement(key);
    const startRect = getElementCanvasRect(sizeTargetEl);
    const lay = ensureLayoutObj();

    showLiveBadge(sx, sy, formatMetricsBadge(key, selElement));

    const onMove = ev => {
      const sc = previewScale > 0.05 ? previewScale : 1;
      const dx = (ev.clientX - sx) / sc;
      const dy = (ev.clientY - sy) / sc;
      let next = startVal;
      if (isSidebarH) {
        next = startVal + dy;
      } else if (key === 'sidebar') {
        next = edge === 'left' ? startVal - dx : startVal + dx;
      } else if (key === 'main') {
        next = edge === 'right' ? startVal + dx * 2 : startVal - dx * 2;
      } else if (key === 'header') {
        next = startVal + dy;
      } else if (key === 'player') {
        next = startVal - dy;
      }
      const snapped = computeResizeSnap(key, edge, next, spec, startRect, ev.altKey);
      const val = snapped.val;
      showSnapGuides(snapped.guideX, snapped.guideY);
      lay[spec.field] = val;
      applyLayoutCss();
      if (isSidebarH) {
        syncDrawerInput('#awcs-lay-sh', String(val), '#awcs-lay-sh-v', val + spec.unit);
        if (topBarEl) {
          const qbSh = topBarEl.querySelector('#awcs-qb-sh');
          const qbShV = topBarEl.querySelector('#awcs-qb-sh-v');
          if (qbSh) qbSh.value = String(val);
          if (qbShV) qbShV.textContent = val + spec.unit;
        }
      } else {
        syncDrawerInput('#awcs-lay-sz', String(val), '#awcs-lay-sz-v', val + spec.unit);
        if (topBarEl) {
          const qbSz = topBarEl.querySelector('#awcs-qb-sz');
          const qbSzV = topBarEl.querySelector('#awcs-qb-sz-v');
          if (qbSz) qbSz.value = String(val);
          if (qbSzV) qbSzV.textContent = val + spec.unit;
        }
      }
      showLiveBadge(ev.clientX, ev.clientY, formatMetricsBadge(key, selElement));
      scheduleOverlaySync();
    };

    const onUp = () => {
      handleEl.classList.remove('drag');
      hideSnapGuides();
      pushUndoSnapshot(startSnap);
      saveConfig();
      cleanupHandleDrag();
      scheduleOverlaySync();
    };

    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', onUp, true);
    handleDragCleanup = () => {
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('mouseup', onUp, true);
      handleEl.classList.remove('drag');
    };
  }

  function syncResizeHandles(selRect) {
    if (!handlesRootEl) return;
    if (!isOpen || !selRect || !SIZE_SPECS[selRegion] || ensureLayoutObj().hiddenRegions[selRegion]) {
      clearResizeHandles();
      return;
    }
    const st = getStageBounds();
    const defs = [];
    if (selRegion === 'sidebar') {
      const edge = ensureLayoutObj().sidebarPos === 'left' ? 'right' : 'left';
      const x = edge === 'left' ? selRect.left - 5 : selRect.left + selRect.width - 5;
      defs.push({ edge, cls: 'v', left: Math.max(st.left, Math.min(st.right - 10, x)), top: selRect.top, width: 10, height: selRect.height, title: 'Drag to resize Sidebar width' });
      defs.push({ edge: 'bottom', cls: 'h', left: selRect.left, top: Math.max(st.top, Math.min(st.bottom - 10, selRect.top + selRect.height - 5)), width: selRect.width, height: 10, title: 'Drag to resize Sidebar max height' });
    } else if (selRegion === 'main') {
      if (selRect.left + selRect.width <= st.right + 2) {
        defs.push({ edge: 'right', cls: 'v', left: Math.min(st.right - 10, selRect.left + selRect.width - 5), top: selRect.top, width: 10, height: selRect.height, title: 'Drag to resize Main Content width' });
      }
      if (selRect.left >= st.left) {
        defs.push({ edge: 'left', cls: 'v', left: Math.max(st.left, selRect.left - 5), top: selRect.top, width: 10, height: selRect.height, title: 'Drag to resize Main Content width' });
      }
    } else if (selRegion === 'header') {
      defs.push({ edge: 'bottom', cls: 'h', left: selRect.left, top: Math.min(st.bottom - 10, selRect.top + selRect.height - 5), width: selRect.width, height: 10, title: 'Drag to resize Header height' });
    } else if (selRegion === 'player') {
      defs.push({ edge: 'top', cls: 'h', left: selRect.left, top: Math.max(st.top, selRect.top - 5), width: selRect.width, height: 10, title: 'Drag to resize Player Bar height' });
    }

    if (!defs.length) {
      clearResizeHandles();
      return;
    }
    handlesRootEl.classList.add('on');
    if (handlesRootEl.children.length !== defs.length || handlesRootEl.dataset.region !== selRegion) {
      handlesRootEl.innerHTML = '';
      handlesRootEl.dataset.region = selRegion;
      for (const d of defs) {
        const h = document.createElement('div');
        h.className = 'awcs-handle ' + d.cls;
        h.title = d.title;
        h.dataset.edge = d.edge;
        h.addEventListener('mousedown', ev => startHandleDrag(ev, selRegion, d.edge, h));
        handlesRootEl.appendChild(h);
      }
    }
    for (let i = 0; i < defs.length; i++) {
      const d = defs[i];
      const h = handlesRootEl.children[i];
      h.style.left = Math.round(d.left) + 'px';
      h.style.top = Math.round(d.top) + 'px';
      h.style.width = Math.round(d.width) + 'px';
      h.style.height = Math.round(d.height) + 'px';
    }
  }

  function hideOverlays() {
    if (hoverBoxEl) hoverBoxEl.style.display = 'none';
    if (hoverTagEl) hoverTagEl.style.display = 'none';
    if (selBoxEl) selBoxEl.style.display = 'none';
    if (selTagEl) selTagEl.style.display = 'none';
    if (moveGripEl) moveGripEl.style.display = 'none';
    if (canvasFrameEl) canvasFrameEl.style.display = 'none';
    if (topBarEl) topBarEl.classList.remove('open');
    clearResizeHandles();
    removeIframeShields();
    hideSnapGuides();
    cleanupHandleDrag();
    cleanupMoveDrag();
  }

  function syncQuickBar() {
    if (!isOpen || !topBarEl) return;
    const ctrls = topBarEl.querySelector('#awcs-tb-controls');
    if (selRegion === 'toolbar') {
      if (ctrls) ctrls.classList.add('hidden');
      return;
    }
    if (ctrls) ctrls.classList.remove('hidden');

    const pageCfg = ensurePageEntry(selPage);
    const regCfg = pageCfg.regions[selRegion];
    const isGlobal = selRegion === 'global';
    const opPct = Math.round((isGlobal ? (cfg.general.cardOpacity ?? 0.72) : (regCfg.opacity ?? cfg.general.cardOpacity ?? 0.72)) * 100);
    const col = isGlobal ? (cfg.general.tint || '#14141a') : (regCfg.color || cfg.general.tint || '#14141a');

    topBarEl.querySelector('#awcs-qb-name').textContent = regionLabel(selRegion);
    topBarEl.querySelector('#awcs-qb-op').value = String(opPct);
    topBarEl.querySelector('#awcs-qb-op-v').textContent = opPct + '%';
    topBarEl.querySelector('#awcs-qb-col').value = col;

    const posGrp = topBarEl.querySelector('#awcs-qb-pos-grp');
    const rstPosBtn = topBarEl.querySelector('#awcs-qb-rst-pos');
    const movable = isMovablePanel(selRegion) && !ensureLayoutObj().hiddenRegions[selRegion];
    if (movable) {
      const off = getPanelOffsets(selRegion);
      topBarEl.querySelector('#awcs-qb-x').value = String(off.x);
      topBarEl.querySelector('#awcs-qb-y').value = String(off.y);
      posGrp.classList.remove('hidden');
      rstPosBtn.classList.remove('hidden');
    } else {
      posGrp.classList.add('hidden');
      rstPosBtn.classList.add('hidden');
    }

    const szGrp = topBarEl.querySelector('#awcs-qb-size-grp');
    const spec = SIZE_SPECS[selRegion];
    if (spec && !ensureLayoutObj().hiddenRegions[selRegion]) {
      const szIn = topBarEl.querySelector('#awcs-qb-sz');
      const szLbl = topBarEl.querySelector('#awcs-qb-sz-lbl');
      const szV = topBarEl.querySelector('#awcs-qb-sz-v');
      const curSz = getCurrentSizeValue(selRegion);
      szLbl.textContent = spec.short;
      szIn.min = String(spec.min);
      szIn.max = String(spec.max);
      szIn.value = String(curSz);
      szV.textContent = curSz + spec.unit;
      szGrp.classList.remove('hidden');
    } else {
      szGrp.classList.add('hidden');
    }

    const shGrp = topBarEl.querySelector('#awcs-qb-sh-grp');
    if (shGrp) {
      if (selRegion === 'sidebar' && !ensureLayoutObj().hiddenRegions.sidebar) {
        const shIn = topBarEl.querySelector('#awcs-qb-sh');
        const shV = topBarEl.querySelector('#awcs-qb-sh-v');
        const curSh = ensureLayoutObj().sidebarHeight;
        shIn.value = String(typeof curSh === 'number' ? curSh : getSidebarHeightValue());
        shV.textContent = typeof curSh === 'number' ? (curSh + SIDEBAR_H_SPEC.unit) : 'Auto';
        shGrp.classList.remove('hidden');
      } else {
        shGrp.classList.add('hidden');
      }
    }

    const hideBtn = topBarEl.querySelector('#awcs-qb-hide');
    hideBtn.classList.toggle('hidden', isGlobal || !!ensureLayoutObj().hiddenRegions[selRegion]);

    const hideBlkBtn = topBarEl.querySelector('#awcs-qb-hide-blk');
    if (selBlock && selBlock.key && !ensureLayoutObj().hiddenBlocks[selBlock.key] && !isGlobal) {
      hideBlkBtn.textContent = 'Hide Block';
      hideBlkBtn.title = `Hide "${selBlock.label}"`;
      hideBlkBtn.classList.remove('hidden');
    } else {
      hideBlkBtn.classList.add('hidden');
    }
  }

  function positionQuickBar() {
    // Controls are docked inside the dedicated top studio bar (#aw-cs-topbar).
  }

  function syncOverlayRects() {
    rafId = 0;
    if (!isOpen) { hideOverlays(); return; }

    syncIframeShields();

    // Selected outline + top-left Move grip + live X, Y · W × H tag
    const isHiddenSel = selRegion !== 'global' && selRegion !== 'toolbar' && !!ensureLayoutObj().hiddenRegions[selRegion];
    const targetEl = selElement || findRegionElement(selRegion);
    const selRect = (selRegion === 'global' || selRegion === 'toolbar' || isHiddenSel) ? null : getRegionRect(selRegion, targetEl);
    if (selRect) {
      const st = getStageBounds();
      placeOverlayBox(selBoxEl, null, selRect, '', true);

      // Position top-left Move grip outside resize handles
      let barTop;
      if (selRegion === 'header') {
        barTop = selRect.top + selRect.height + 10;
      } else if (selRect.top >= st.top + 26) {
        barTop = selRect.top - 22;
      } else {
        barTop = selRect.top + 8;
      }
      barTop = clamp(Math.round(barTop), st.top + 2, Math.max(st.top + 2, st.bottom - 24));
      const gripLeft = Math.round(clamp(selRect.left, st.left + 4, Math.max(st.left + 4, st.right - 120)));

      if (moveGripEl) {
        const lbl = moveGripEl.querySelector('#aw-cs-move-lbl');
        if (lbl) lbl.textContent = regionLabel(selRegion);
        moveGripEl.style.display = 'inline-flex';
        moveGripEl.style.left = gripLeft + 'px';
        moveGripEl.style.top = barTop + 'px';
      }
      if (selTagEl) {
        const gripW = moveGripEl ? (moveGripEl.getBoundingClientRect().width || 96) : 0;
        const badgeText = formatMetricsBadge(selRegion, targetEl);
        selTagEl.textContent = badgeText;
        selTagEl.style.display = 'block';
        const tagW = selTagEl.getBoundingClientRect().width || 110;
        const tagLeft = gripLeft + gripW + 6 + tagW <= st.right - 4
          ? gripLeft + gripW + 6
          : Math.max(st.left + 4, st.right - tagW - 4);
        selTagEl.style.left = Math.round(tagLeft) + 'px';
        selTagEl.style.top = barTop + 'px';
      }
    } else {
      if (selBoxEl) selBoxEl.style.display = 'none';
      if (selTagEl) selTagEl.style.display = 'none';
      if (moveGripEl) moveGripEl.style.display = 'none';
    }

    syncResizeHandles(selRect);

    // Hover outline (crisp 1px accent) — drawer row hover takes priority over canvas pick hover
    if (drawerHoverItem && drawerHoverItem.el && drawerHoverItem.el.isConnected && !isResizing && !isMoving) {
      const hRect = getRegionRect(drawerHoverItem.key, drawerHoverItem.el);
      placeOverlayBox(hoverBoxEl, hoverTagEl, hRect, drawerHoverItem.label, false);
    } else if (pickMode && hoveredHit && !isResizing && !isMoving) {
      const hRect = getRegionRect(hoveredHit.key, hoveredHit.el);
      const hLbl = hoveredHit.block && hoveredHit.block.label
        ? `${hoveredHit.label} (${hoveredHit.block.label}) · Click to edit`
        : `${hoveredHit.label} · ${hoveredHit.key === selRegion ? 'Drag to move' : 'Click to select'}`;
      placeOverlayBox(hoverBoxEl, hoverTagEl, hRect, hLbl, false);
    } else if (hoverBoxEl && hoverTagEl) {
      hoverBoxEl.style.display = 'none';
      hoverTagEl.style.display = 'none';
    }
  }

  function scheduleOverlaySync() {
    if (rafId) return;
    rafId = requestAnimationFrame(syncOverlayRects);
  }

  function selectRegionHit(hit) {
    if (!hit) return;
    selRegion = hit.key;
    selElement = hit.el || findRegionElement(hit.key);
    selBlock = hit.block || null;
    selPhotoId = null;
    drawerHoverItem = null;
    renderStudio();
    syncQuickBar();
    scheduleOverlaySync();
  }

  function resolveDesignHit(target, clientX, clientY) {
    if (isStudioUi(target)) return null;
    let hit = detectRegionAt(target, null);
    if (!hit || hit.key === 'global') {
      hit = detectRegionAtPoint(clientX, clientY);
    }
    return hit;
  }

  function onDesignMouseMove(e) {
    if (!isOpen || !pickMode || isResizing || isMoving) return;
    bindEmbedIframes();
    const hit = resolveDesignHit(e.target, e.clientX, e.clientY);
    if (!hit) {
      hoveredHit = null;
      scheduleOverlaySync();
      return;
    }
    const prevBlkKey = hoveredHit && hoveredHit.block ? hoveredHit.block.key : '';
    const nextBlkKey = hit.block ? hit.block.key : '';
    if (!hoveredHit || hoveredHit.key !== hit.key || hoveredHit.el !== hit.el || prevBlkKey !== nextBlkKey) {
      hoveredHit = hit;
      scheduleOverlaySync();
    }
  }

  function onDesignMouseDown(e) {
    if (!isOpen || isResizing || isMoving) return;
    if (e.button !== 0) return;
    if (isStudioUi(e.target)) return;
    // Allow native body scrollbar dragging inside preview canvas
    if (e.target === document.body && previewRect.width > 0 && e.clientX >= previewRect.left + previewRect.width - 16 * previewScale) return;

    // Allow dragging anywhere inside the currently selected movable panel body
    if (isMovablePanel(selRegion) && !ensureLayoutObj().hiddenRegions[selRegion]) {
      const hit = resolveDesignHit(e.target, e.clientX, e.clientY);
      if (hit && hit.key === selRegion) {
        startMoveDrag(e, selRegion, moveGripEl, true);
        return;
      }
    }

    if (!pickMode) return;
    e.preventDefault();
    e.stopPropagation();
  }

  function onDesignClick(e) {
    if (!isOpen || isResizing || isMoving) return;
    if (isStudioUi(e.target)) return;
    if (suppressNextClick) {
      suppressNextClick = false;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      return;
    }
    if (!pickMode) return;
    const hit = resolveDesignHit(e.target, e.clientX, e.clientY);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    selectRegionHit(hit);
  }

  function onViewportChange() {
    if (!isOpen) return;
    updateObsCanvasMetrics();
    scheduleOverlaySync();
  }

  function bindEmbedIframes() {
    document.querySelectorAll('iframe.webiEmbeddedModuleIframe, iframe[src*="/n/embeds/"]').forEach(ifr => {
      if (boundIframes.has(ifr)) return;
      try {
        const idoc = ifr.contentDocument;
        if (!idoc || !idoc.documentElement) return;
        boundIframes.add(ifr);
        const onMove = () => {
          if (!isOpen || !pickMode) return;
          hoveredHit = detectRegionAt(null, ifr);
          scheduleOverlaySync();
        };
        const onDown = ev => {
          if (!isOpen || !pickMode || ev.button !== 0) return;
          ev.preventDefault();
          ev.stopPropagation();
        };
        const onClick = ev => {
          if (!isOpen || !pickMode) return;
          ev.preventDefault();
          ev.stopPropagation();
          ev.stopImmediatePropagation();
          selectRegionHit(detectRegionAt(null, ifr));
        };
        idoc.addEventListener('mousemove', onMove, true);
        idoc.addEventListener('mousedown', onDown, true);
        idoc.addEventListener('click', onClick, true);
        iframeCleanup.push(() => {
          try {
            idoc.removeEventListener('mousemove', onMove, true);
            idoc.removeEventListener('mousedown', onDown, true);
            idoc.removeEventListener('click', onClick, true);
          } catch (_) {}
          boundIframes.delete(ifr);
        });
      } catch (_) {}
    });
  }

  function attachDesignListeners() {
    if (listenersActive) return;
    listenersActive = true;
    document.addEventListener('mousemove', onDesignMouseMove, true);
    document.addEventListener('mousedown', onDesignMouseDown, true);
    document.addEventListener('click', onDesignClick, true);
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange, true);
    bindEmbedIframes();
    if (!domObserver && document.body) {
      domObserver = new MutationObserver(() => {
        if (!isOpen) return;
        scheduleStampModules();
        scheduleOverlaySync();
      });
      domObserver.observe(document.body, { childList: true, subtree: true });
    }
  }

  function detachDesignListeners() {
    if (listenersActive) {
      listenersActive = false;
      document.removeEventListener('mousemove', onDesignMouseMove, true);
      document.removeEventListener('mousedown', onDesignMouseDown, true);
      document.removeEventListener('click', onDesignClick, true);
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange, true);
    }
    if (domObserver) {
      domObserver.disconnect();
      domObserver = null;
    }
    while (iframeCleanup.length) {
      const fn = iframeCleanup.pop();
      fn();
    }
    boundIframes = new WeakSet();
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  }

  function cleanupCropDrag() {
    if (cropDragCleanup) {
      cropDragCleanup();
      cropDragCleanup = null;
    }
  }

  function ensurePageEntry(key) {
    if (!cfg.pages[key]) cfg.pages[key] = defaultPage();
    return cfg.pages[key];
  }

  function syncPickToggleUi() {
    if (topBarEl) {
      const btn = topBarEl.querySelector('#awcs-pick-toggle');
      if (btn) {
        btn.classList.toggle('act', pickMode);
        btn.setAttribute('aria-pressed', pickMode ? 'true' : 'false');
      }
    }
    if (studioEl) {
      const hint = studioEl.querySelector('#awcs-hint');
      if (hint) hint.classList.toggle('hidden', !pickMode);
    }
  }

  async function handleStudioFiles(fileIn) {
    if (!fileIn) return;
    const files = Array.from(fileIn.files || []);
    if (!files.length) return;
    if (selRegion === 'toolbar') {
      try { fileIn.value = ''; } catch (_) {}
      return;
    }
    const prevSnap = snapshotCfg();
    const pageCfg = ensurePageEntry(selPage);
    const regCfg = pageCfg.regions[selRegion];
    if (!regCfg) {
      try { fileIn.value = ''; } catch (_) {}
      return;
    }
    const added = [];
    for (const f of files) {
      try {
        const ph = await dbPutPhoto(f);
        added.push(ph);
      } catch (_) {}
    }
    try { fileIn.value = ''; } catch (_) {}
    if (!added.length) return;
    if (selRegion !== 'global') regCfg.enabled = true;
    for (const ph of added) regCfg.photos.push(ph);
    selPhotoId = added[added.length - 1].id;
    slideIdx[selRegion] = regCfg.photos.length - 1;
    pushUndoSnapshot(prevSnap);
    saveConfig();
    await applyCustomTheme(true);
    renderStudio();
    syncQuickBar();
  }

  function buildStudioDrawer() {
    if (studioEl) return studioEl;
    ensureOverlays();
    const wrap = document.createElement('aside');
    wrap.id = 'aw-cs-drawer';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-label', 'Design Inspector');
    wrap.innerHTML = `
      <input type="file" id="awcs-file" data-awcs-file="1" accept="image/*" multiple tabindex="-1" style="${HIDDEN_FILE_STYLE}">
      <div class="awcs-hdr">
        <h3>Design Inspector</h3>
        <div class="awcs-hdr-r">
          <button class="awcs-close" id="awcs-x" title="Close (Esc)">&times;</button>
        </div>
      </div>
      <div class="awcs-hint" id="awcs-hint">Click any panel to select. Drag selected panel or grip to move.</div>
      <div class="awcs-body" id="awcs-body"></div>
      <div class="awcs-ftr">
        <button class="awcs-btn" id="awcs-reset">Reset All</button>
        <button class="awcs-btn pri" id="awcs-done">Done</button>
      </div>`;

    const drawerFileIn = wrap.querySelector('#awcs-file');
    drawerFileIn.onchange = () => handleStudioFiles(drawerFileIn);
    wrap.querySelector('#awcs-x').onclick = closeStudio;
    wrap.querySelector('#awcs-done').onclick = closeStudio;
    wrap.querySelector('#awcs-reset').onclick = async () => {
      const prevSnap = snapshotCfg();
      cfg = defaultConfig();
      selPage = '*';
      selRegion = 'global';
      selBlock = null;
      selElement = null;
      selPhotoId = null;
      pushUndoSnapshot(prevSnap);
      saveConfig();
      await applyCustomTheme(true);
      renderStudio();
      syncQuickBar();
      scheduleOverlaySync();
    };
    document.documentElement.appendChild(wrap);
    studioEl = wrap;
    return wrap;
  }

  async function renderStudio() {
    if (!studioEl) return;
    cleanupCropDrag();
    syncPickToggleUi();

    const body = studioEl.querySelector('#awcs-body');
    const curPath = normPath(location.pathname);
    const pageCfg = ensurePageEntry(selPage);
    const isToolbarSel = selRegion === 'toolbar';
    const regCfg = isToolbarSel ? pageCfg.regions.global : pageCfg.regions[selRegion];

    body.innerHTML = '';

    // 0. Non-custom theme banner with explicit opt-in switch
    if (!isCustomActive()) {
      const secTheme = document.createElement('div');
      secTheme.className = 'awcs-sec';
      secTheme.innerHTML = `<div class="awcs-row" style="gap:6px">
        <span class="awcs-muted" style="line-height:1.3">Keeping active theme. Layout &amp; Top Toolbar edits apply across all themes.</span>
        <button class="awcs-btn sm pri" id="awcs-switch-custom">Switch to Custom Theme</button>
      </div>`;
      secTheme.querySelector('#awcs-switch-custom').onclick = () => {
        postHostIpc({ type: 'setTheme', themeId: 'custom' });
      };
      body.appendChild(secTheme);
    }

    // 1. General section
    const autoAccOn = cfg.general.autoPhotoAccent !== false;
    const rawShownAcc = (isCustomActive() && autoAccOn && currentAppliedAccent) ? currentAppliedAccent : cfg.general.accent;
    const shownAcc = /^#[0-9a-f]{6}$/i.test(String(rawShownAcc || '').trim()) ? String(rawShownAcc).trim().toLowerCase() : '#a855f7';
    const secGen = document.createElement('div');
    secGen.className = 'awcs-sec';
    secGen.innerHTML = `<div class="awcs-sec-t">General Appearance</div><div class="awcs-grid">
      <div class="awcs-row">
        <label for="awcs-accent">Accent</label>
        <div style="display:flex;align-items:center;gap:6px;min-width:0">
          <label title="Automatically match accent color to the active background photo" style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;font-size:10.5px;color:#b8b8c2;white-space:nowrap"><input type="checkbox" id="awcs-auto-accent" ${autoAccOn ? 'checked' : ''} style="margin:0;accent-color:var(--sc-accent,#a855f7);cursor:pointer">Auto from Photo</label>
          <span class="awcs-val" id="awcs-accent-v" style="min-width:46px;font-family:ui-monospace,Consolas,monospace;font-size:10px">${shownAcc}</span>
          <input type="color" id="awcs-accent" value="${shownAcc}">
        </div>
      </div>
      <div class="awcs-row"><label>Surface Tint</label><input type="color" id="awcs-tint" value="${cfg.general.tint}"></div>
      <div class="awcs-row"><label>Card Opacity</label><input type="range" id="awcs-op" min="10" max="100" value="${Math.round(cfg.general.cardOpacity * 100)}"><span class="awcs-val" id="awcs-op-v">${Math.round(cfg.general.cardOpacity * 100)}%</span></div>
      <div class="awcs-row"><label>Blur</label><input type="range" id="awcs-blur" min="0" max="24" value="${cfg.general.blur}"><span class="awcs-val" id="awcs-blur-v">${cfg.general.blur}px</span></div>
      <div class="awcs-row"><label>Dim</label><input type="range" id="awcs-dim" min="0" max="90" value="${cfg.general.dim}"><span class="awcs-val" id="awcs-dim-v">${cfg.general.dim}%</span></div>
    </div>`;
    body.appendChild(secGen);

    const accentIn = secGen.querySelector('#awcs-accent');
    const accentVal = secGen.querySelector('#awcs-accent-v');
    const autoAccChk = secGen.querySelector('#awcs-auto-accent');
    accentIn.oninput = e => {
      cfg.general.accent = e.target.value;
      cfg.general.autoPhotoAccent = false;
      if (autoAccChk) autoAccChk.checked = false;
      if (accentVal) accentVal.textContent = e.target.value;
      saveConfig();
      applyCustomTheme(true);
    };
    autoAccChk.onchange = () => {
      const prevSnap = snapshotCfg();
      cfg.general.autoPhotoAccent = !!autoAccChk.checked;
      pushUndoSnapshot(prevSnap);
      saveConfig();
      applyCustomTheme(true);
    };
    secGen.querySelector('#awcs-tint').oninput = e => {
      cfg.general.tint = e.target.value;
      saveConfig();
      applyCustomTheme(true);
      if (selRegion === 'global' && topBarEl) topBarEl.querySelector('#awcs-qb-col').value = e.target.value;
    };
    secGen.querySelector('#awcs-op').oninput = e => {
      cfg.general.cardOpacity = Number(e.target.value) / 100;
      secGen.querySelector('#awcs-op-v').textContent = e.target.value + '%';
      if (selRegion === 'global' && topBarEl) {
        topBarEl.querySelector('#awcs-qb-op').value = e.target.value;
        topBarEl.querySelector('#awcs-qb-op-v').textContent = e.target.value + '%';
      }
      saveConfig(); applyCustomTheme(true);
    };
    secGen.querySelector('#awcs-blur').oninput = e => {
      cfg.general.blur = Number(e.target.value);
      secGen.querySelector('#awcs-blur-v').textContent = e.target.value + 'px';
      saveConfig(); applyCustomTheme(true);
    };
    secGen.querySelector('#awcs-dim').oninput = e => {
      cfg.general.dim = Number(e.target.value);
      secGen.querySelector('#awcs-dim-v').textContent = e.target.value + '%';
      saveConfig(); applyCustomTheme(true);
    };
    ['#awcs-accent', '#awcs-tint', '#awcs-op', '#awcs-blur', '#awcs-dim'].forEach(s => {
      bindUndoableInput(secGen.querySelector(s));
    });

    // 2. Page target selector
    const secPage = document.createElement('div');
    secPage.className = 'awcs-sec';
    const pageOpts = [...PAGE_PRESETS];
    if (!pageOpts.some(x => x.key === curPath)) {
      pageOpts.splice(1, 0, { key: curPath, label: `Current (${curPath})` });
    }
    for (const k of Object.keys(cfg.pages)) {
      if (!pageOpts.some(x => x.key === k)) pageOpts.push({ key: k, label: k });
    }
    secPage.innerHTML = `<div class="awcs-sec-t">Target Page &amp; Region</div>
      <div class="awcs-row">
        <label>Page</label>
        <select id="awcs-page" class="awcs-select" style="flex:1"></select>
      </div>
      <div class="awcs-row">
        <label>Slideshow</label>
        <select id="awcs-int" class="awcs-select" style="width:90px"></select>
      </div>
      <div class="awcs-tabs" id="awcs-reg-tabs"></div>`;
    body.appendChild(secPage);

    const selPageEl = secPage.querySelector('#awcs-page');
    for (const o of pageOpts) {
      const opt = document.createElement('option');
      opt.value = o.key;
      opt.textContent = o.label + (o.key === curPath && o.key !== '*' ? ' [Active]' : '');
      if (o.key === selPage) opt.selected = true;
      selPageEl.appendChild(opt);
    }
    selPageEl.onchange = () => { selPage = selPageEl.value; selPhotoId = null; ensurePageEntry(selPage); renderStudio(); syncQuickBar(); };

    const selIntEl = secPage.querySelector('#awcs-int');
    for (const iv of INTERVALS) {
      const opt = document.createElement('option');
      opt.value = String(iv.s);
      opt.textContent = iv.label;
      if (pageCfg.interval === iv.s) opt.selected = true;
      selIntEl.appendChild(opt);
    }
    selIntEl.onchange = () => {
      const prevSnap = snapshotCfg();
      pageCfg.interval = Number(selIntEl.value);
      pushUndoSnapshot(prevSnap);
      saveConfig(); applyCustomTheme(true);
    };

    const regTabs = secPage.querySelector('#awcs-reg-tabs');
    for (const r of [...REGIONS, { key: 'toolbar', label: 'Top Toolbar', virtual: true }]) {
      const b = document.createElement('button');
      b.className = 'awcs-tab' + (r.key === selRegion ? ' act' : '');
      if (r.virtual) {
        b.textContent = r.label;
      } else {
        const on = r.always || pageCfg.regions[r.key].enabled;
        const isHid = !r.always && !!ensureLayoutObj().hiddenRegions[r.key];
        b.textContent = r.label + (isHid ? ' (Hidden)' : (!r.always && on ? ' *' : ''));
      }
      b.onclick = () => {
        selRegion = r.key;
        selElement = r.virtual ? null : findRegionElement(r.key);
        selBlock = null;
        selPhotoId = null;
        drawerHoverItem = null;
        if (r.key === 'toolbar') postHostIpc({ type: 'getToolbarPrefs' });
        renderStudio();
        syncQuickBar();
        scheduleOverlaySync();
      };
      regTabs.appendChild(b);
    }

    // 2.2 Top Toolbar customization panel (synced live via IPC & persisted in settings.json)
    if (isToolbarSel) {
      const tp = getToolbarPrefs();
      const secTb = document.createElement('div');
      secTb.className = 'awcs-sec';
      secTb.innerHTML = `<div class="awcs-row">
          <span class="awcs-sec-t">Top Toolbar</span>
          <button class="awcs-btn sm" id="awcs-tb-reset" title="Reset Top Toolbar height, background, and button size">Reset</button>
        </div>
        <div class="awcs-grid">
          <div class="awcs-row">
            <label>Height</label>
            <input type="range" id="awcs-tb-h" min="32" max="64" value="${tp.height}">
            <span class="awcs-val" id="awcs-tb-h-v">${tp.height}px</span>
          </div>
          <div class="awcs-row">
            <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer">
              <input type="checkbox" id="awcs-tb-bg-en" ${tp.customBgEnabled ? 'checked' : ''} style="accent-color:var(--sc-accent,#a855f7)">
              <span>Custom Background</span>
            </label>
            <input type="color" id="awcs-tb-bg-col" value="${tp.customBg}" ${tp.customBgEnabled ? '' : 'disabled'}>
          </div>
          <div class="awcs-row">
            <label>Button Size</label>
            <div class="awcs-seg" id="awcs-tb-sz">
              <button type="button" data-sz="s" class="${tp.size === 's' ? 'act' : ''}">S</button>
              <button type="button" data-sz="m" class="${tp.size === 'm' ? 'act' : ''}">M</button>
              <button type="button" data-sz="l" class="${tp.size === 'l' ? 'act' : ''}">L</button>
            </div>
          </div>
          <button class="awcs-btn" id="awcs-tb-edit-btns" style="width:100%">Edit Toolbar Buttons (Hide / Reorder)</button>
        </div>`;

      secTb.querySelector('#awcs-tb-h').oninput = e => {
        const val = clamp(Math.round(Number(e.target.value)), 32, 64);
        secTb.querySelector('#awcs-tb-h-v').textContent = val + 'px';
        sendToolbarPrefs({ height: val });
      };
      const bgChk = secTb.querySelector('#awcs-tb-bg-en');
      const bgCol = secTb.querySelector('#awcs-tb-bg-col');
      bgChk.onchange = () => {
        bgCol.disabled = !bgChk.checked;
        sendToolbarPrefs({ customBgEnabled: bgChk.checked, customBg: bgCol.value });
      };
      bgCol.oninput = () => {
        sendToolbarPrefs({ customBgEnabled: true, customBg: bgCol.value });
        bgChk.checked = true;
      };
      secTb.querySelectorAll('#awcs-tb-sz button').forEach(btn => {
        btn.onclick = () => {
          secTb.querySelectorAll('#awcs-tb-sz button').forEach(x => x.classList.toggle('act', x === btn));
          sendToolbarPrefs({ size: btn.dataset.sz });
        };
      });
      secTb.querySelector('#awcs-tb-edit-btns').onclick = () => {
        postHostIpc({ type: 'openToolbarEditor' });
      };
      secTb.querySelector('#awcs-tb-reset').onclick = () => {
        sendToolbarPrefs({ reset: true });
        renderStudio();
      };
      body.appendChild(secTb);
      return;
    }

    // 2.5 Panel Layout & Visibility (applies across all themes)
    const lay = ensureLayoutObj();
    const secLay = document.createElement('div');
    secLay.className = 'awcs-sec';
    const layHdr = document.createElement('div');
    layHdr.className = 'awcs-row';
    layHdr.innerHTML = `<span class="awcs-sec-t">Layout &amp; Visibility</span>
      <button class="awcs-btn sm" id="awcs-lay-reset" title="Reset panel sizes, position, radius, and visibility">Reset Layout</button>`;
    secLay.appendChild(layHdr);

    layHdr.querySelector('#awcs-lay-reset').onclick = () => {
      const prevSnap = snapshotCfg();
      cfg.layout = defaultLayout();
      selBlock = null;
      pushUndoSnapshot(prevSnap);
      saveConfig();
      applyLayoutCss();
      renderStudio();
      syncQuickBar();
      scheduleOverlaySync();
    };

    const layGrid = document.createElement('div');
    layGrid.className = 'awcs-grid';

    // Context-aware Size slider (Width / Height)
    const szSpec = SIZE_SPECS[selRegion];
    if (szSpec) {
      const curSz = getCurrentSizeValue(selRegion);
      const szRow = document.createElement('div');
      szRow.className = 'awcs-row';
      szRow.innerHTML = `<label>${regionLabel(selRegion)} ${szSpec.label}</label>
        <input type="range" id="awcs-lay-sz" min="${szSpec.min}" max="${szSpec.max}" value="${curSz}">
        <span class="awcs-val" id="awcs-lay-sz-v">${curSz}${szSpec.unit}</span>`;
      layGrid.appendChild(szRow);
      szRow.querySelector('#awcs-lay-sz').oninput = e => {
        const val = clamp(Math.round(Number(e.target.value)), szSpec.min, szSpec.max);
        lay[szSpec.field] = val;
        szRow.querySelector('#awcs-lay-sz-v').textContent = val + szSpec.unit;
        if (topBarEl) {
          const qbSz = topBarEl.querySelector('#awcs-qb-sz');
          const qbSzV = topBarEl.querySelector('#awcs-qb-sz-v');
          if (qbSz) qbSz.value = String(val);
          if (qbSzV) qbSzV.textContent = val + szSpec.unit;
        }
        saveConfig();
        applyLayoutCss();
        scheduleOverlaySync();
      };
      bindUndoableInput(szRow.querySelector('#awcs-lay-sz'));
    }

    // Sidebar Max Height slider (Auto / 240-1200px)
    if (selRegion === 'sidebar') {
      const curSh = lay.sidebarHeight;
      const shVal = typeof curSh === 'number' ? curSh : getSidebarHeightValue();
      const shRow = document.createElement('div');
      shRow.className = 'awcs-row';
      shRow.innerHTML = `<label>Sidebar Max Height</label>
        <input type="range" id="awcs-lay-sh" min="${SIDEBAR_H_SPEC.min}" max="${SIDEBAR_H_SPEC.max}" value="${shVal}">
        <span class="awcs-val" id="awcs-lay-sh-v">${typeof curSh === 'number' ? curSh + SIDEBAR_H_SPEC.unit : 'Auto'}</span>
        <button type="button" class="awcs-btn sm" id="awcs-lay-sh-auto" title="Reset Sidebar max height to Auto">Auto</button>`;
      layGrid.appendChild(shRow);
      shRow.querySelector('#awcs-lay-sh').oninput = e => {
        const val = clamp(Math.round(Number(e.target.value)), SIDEBAR_H_SPEC.min, SIDEBAR_H_SPEC.max);
        lay.sidebarHeight = val;
        shRow.querySelector('#awcs-lay-sh-v').textContent = val + SIDEBAR_H_SPEC.unit;
        if (topBarEl) {
          const qbSh = topBarEl.querySelector('#awcs-qb-sh');
          const qbShV = topBarEl.querySelector('#awcs-qb-sh-v');
          if (qbSh) qbSh.value = String(val);
          if (qbShV) qbShV.textContent = val + SIDEBAR_H_SPEC.unit;
        }
        saveConfig();
        applyLayoutCss();
        scheduleOverlaySync();
      };
      bindUndoableInput(shRow.querySelector('#awcs-lay-sh'));
      shRow.querySelector('#awcs-lay-sh-auto').onclick = () => {
        const prevSnap = snapshotCfg();
        lay.sidebarHeight = null;
        shRow.querySelector('#awcs-lay-sh-v').textContent = 'Auto';
        if (topBarEl) {
          const qbShV = topBarEl.querySelector('#awcs-qb-sh-v');
          if (qbShV) qbShV.textContent = 'Auto';
        }
        pushUndoSnapshot(prevSnap);
        saveConfig();
        applyLayoutCss();
        scheduleOverlaySync();
      };
    }

    // Per-panel free Position (X / Y offset) + Reset Pos
    if (isMovablePanel(selRegion) && lay.panels[selRegion]) {
      const off = getPanelOffsets(selRegion);
      const xyRow = document.createElement('div');
      xyRow.className = 'awcs-row';
      xyRow.innerHTML = `<label>Position</label>
        <div class="awcs-pos-grp">
          <span class="awcs-pos-lbl">X</span>
          <input class="awcs-pos-in" type="number" id="awcs-lay-x" min="-2000" max="2000" step="1" value="${off.x}">
          <span class="awcs-pos-lbl">Y</span>
          <input class="awcs-pos-in" type="number" id="awcs-lay-y" min="-2000" max="2000" step="1" value="${off.y}">
          <button type="button" class="awcs-btn sm" id="awcs-lay-pos-rst" title="Reset X/Y offset to 0, 0">Reset Pos</button>
        </div>`;
      const xIn = xyRow.querySelector('#awcs-lay-x');
      const yIn = xyRow.querySelector('#awcs-lay-y');
      const applyPos = () => {
        const pos = setPanelOffsets(selRegion, xIn.value, yIn.value);
        xIn.value = String(pos.x);
        yIn.value = String(pos.y);
        syncTopBarOffsets(selRegion, pos.x, pos.y);
        saveConfig();
        applyLayoutCss();
        scheduleOverlaySync();
      };
      xIn.oninput = applyPos;
      yIn.oninput = applyPos;
      bindUndoableInput(xIn);
      bindUndoableInput(yIn);
      xyRow.querySelector('#awcs-lay-pos-rst').onclick = () => {
        const prevSnap = snapshotCfg();
        setPanelOffsets(selRegion, 0, 0);
        xIn.value = '0';
        yIn.value = '0';
        syncTopBarOffsets(selRegion, 0, 0);
        pushUndoSnapshot(prevSnap);
        saveConfig();
        applyLayoutCss();
        scheduleOverlaySync();
      };
      layGrid.appendChild(xyRow);
    }

    // Sidebar Position toggle (Right / Left)
    const posRow = document.createElement('div');
    posRow.className = 'awcs-row';
    posRow.innerHTML = `<label>Sidebar Position</label>
      <div class="awcs-seg">
        <button type="button" data-pos="left" class="${lay.sidebarPos === 'left' ? 'act' : ''}">Left</button>
        <button type="button" data-pos="right" class="${lay.sidebarPos !== 'left' ? 'act' : ''}">Right</button>
      </div>`;
    posRow.querySelectorAll('button').forEach(btn => {
      btn.onclick = () => {
        const prevSnap = snapshotCfg();
        lay.sidebarPos = btn.dataset.pos === 'left' ? 'left' : 'right';
        pushUndoSnapshot(prevSnap);
        saveConfig();
        applyLayoutCss();
        renderStudio();
        scheduleOverlaySync();
      };
    });
    layGrid.appendChild(posRow);

    // Per-panel Radius, Padding, Scale sliders (when a panel region is selected)
    if (selRegion !== 'global' && lay.panels[selRegion]) {
      const pCfg = lay.panels[selRegion];
      const radVal = typeof pCfg.radius === 'number' ? pCfg.radius : 0;
      const padVal = typeof pCfg.pad === 'number' ? pCfg.pad : 0;
      const scVal = typeof pCfg.scale === 'number' ? pCfg.scale : 100;

      const radRow = document.createElement('div');
      radRow.className = 'awcs-row';
      radRow.innerHTML = `<label>Corner Radius</label>
        <input type="range" id="awcs-lay-rad" min="0" max="24" value="${radVal}">
        <span class="awcs-val" id="awcs-lay-rad-v">${pCfg.radius === null ? 'Auto' : radVal + 'px'}</span>`;
      radRow.querySelector('#awcs-lay-rad').oninput = e => {
        const v = clamp(Math.round(Number(e.target.value)), 0, 24);
        pCfg.radius = v;
        radRow.querySelector('#awcs-lay-rad-v').textContent = v + 'px';
        saveConfig(); applyLayoutCss(); scheduleOverlaySync();
      };
      bindUndoableInput(radRow.querySelector('#awcs-lay-rad'));
      layGrid.appendChild(radRow);

      const padRow = document.createElement('div');
      padRow.className = 'awcs-row';
      padRow.innerHTML = `<label>Padding</label>
        <input type="range" id="awcs-lay-pad" min="0" max="40" value="${padVal}">
        <span class="awcs-val" id="awcs-lay-pad-v">${pCfg.pad === null ? 'Auto' : padVal + 'px'}</span>`;
      padRow.querySelector('#awcs-lay-pad').oninput = e => {
        const v = clamp(Math.round(Number(e.target.value)), 0, 40);
        pCfg.pad = v;
        padRow.querySelector('#awcs-lay-pad-v').textContent = v + 'px';
        saveConfig(); applyLayoutCss(); scheduleOverlaySync();
      };
      bindUndoableInput(padRow.querySelector('#awcs-lay-pad'));
      layGrid.appendChild(padRow);

      const scRow = document.createElement('div');
      scRow.className = 'awcs-row';
      scRow.innerHTML = `<label>Scale</label>
        <input type="range" id="awcs-lay-sc" min="80" max="120" value="${scVal}">
        <span class="awcs-val" id="awcs-lay-sc-v">${scVal}%</span>`;
      scRow.querySelector('#awcs-lay-sc').oninput = e => {
        const v = clamp(Math.round(Number(e.target.value)), 80, 120);
        pCfg.scale = v === 100 ? null : v;
        scRow.querySelector('#awcs-lay-sc-v').textContent = v + '%';
        saveConfig(); applyLayoutCss(); scheduleOverlaySync();
      };
      bindUndoableInput(scRow.querySelector('#awcs-lay-sc'));
      layGrid.appendChild(scRow);
    }

    // Selected block quick hide button inside Inspector
    if (selBlock && selBlock.key && !lay.hiddenBlocks[selBlock.key]) {
      const blkRow = document.createElement('div');
      blkRow.className = 'awcs-row';
      const blkLbl = document.createElement('span');
      blkLbl.className = 'awcs-muted';
      blkLbl.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      blkLbl.textContent = 'Block: ' + selBlock.label;
      blkLbl.title = selBlock.label;
      const blkBtn = document.createElement('button');
      blkBtn.className = 'awcs-btn sm';
      blkBtn.id = 'awcs-lay-hide-blk';
      blkBtn.textContent = 'Hide Block';
      blkBtn.onclick = () => {
        const prevSnap = snapshotCfg();
        const entry = { selector: selBlock.selector, label: selBlock.label };
        if (selBlock.panel === 'sidebar' || selBlock.panel === 'header' || selBlock.panel === 'main') {
          entry.panel = selBlock.panel;
        } else if (selRegion === 'sidebar' || selRegion === 'header' || selRegion === 'main') {
          entry.panel = selRegion;
        }
        lay.hiddenBlocks[selBlock.key] = entry;
        selBlock = null;
        hoveredHit = null;
        drawerHoverItem = null;
        pushUndoSnapshot(prevSnap);
        saveConfig();
        applyLayoutCss();
        renderStudio();
        syncQuickBar();
        scheduleOverlaySync();
      };
      blkRow.append(blkLbl, blkBtn);
      layGrid.appendChild(blkRow);
    }

    secLay.appendChild(layGrid);

    // Quick visibility checkboxes for core panels
    const visLbl = document.createElement('div');
    visLbl.className = 'awcs-sec-t';
    visLbl.style.marginTop = '2px';
    visLbl.textContent = 'Panel Visibility';
    secLay.appendChild(visLbl);

    const visGrid = document.createElement('div');
    visGrid.className = 'awcs-vis-grid';
    for (const p of HIDEABLE_PANELS) {
      const isHid = !!lay.hiddenRegions[p.key];
      const lbl = document.createElement('label');
      lbl.className = 'awcs-vis-item' + (isHid ? ' is-hid' : '');
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = !isHid;
      chk.onchange = () => {
        const prevSnap = snapshotCfg();
        if (chk.checked) delete lay.hiddenRegions[p.key];
        else lay.hiddenRegions[p.key] = true;
        pushUndoSnapshot(prevSnap);
        saveConfig();
        applyLayoutCss();
        renderStudio();
        syncQuickBar();
        scheduleOverlaySync();
      };
      const sp = document.createElement('span');
      sp.textContent = p.label;
      lbl.append(chk, sp);
      visGrid.appendChild(lbl);
    }
    secLay.appendChild(visGrid);

    // Hidden Panels restore checklist (covers both regions and individual blocks)
    const hidItems = [];
    for (const r of LAYOUT_REGIONS) {
      if (lay.hiddenRegions[r.key]) {
        hidItems.push({ type: 'region', key: r.key, label: r.label });
      }
    }
    for (const [bk, info] of Object.entries(lay.hiddenBlocks)) {
      hidItems.push({ type: 'block', key: bk, label: (info && info.label) || bk });
    }
    const hidTitle = document.createElement('div');
    hidTitle.className = 'awcs-sec-t';
    hidTitle.style.marginTop = '2px';
    hidTitle.textContent = `Hidden Panels (${hidItems.length})`;
    secLay.appendChild(hidTitle);

    if (!hidItems.length) {
      const empty = document.createElement('div');
      empty.className = 'awcs-muted';
      empty.textContent = 'All panels are currently visible.';
      secLay.appendChild(empty);
    } else {
      const hidList = document.createElement('div');
      hidList.className = 'awcs-hid-list';
      for (const it of hidItems) {
        const row = document.createElement('div');
        row.className = 'awcs-hid-row';
        const nm = document.createElement('span');
        nm.textContent = it.label;
        nm.title = it.label;
        const btn = document.createElement('button');
        btn.className = 'awcs-btn sm';
        btn.textContent = 'Restore';
        btn.onclick = () => {
          const prevSnap = snapshotCfg();
          if (it.type === 'region') delete lay.hiddenRegions[it.key];
          else delete lay.hiddenBlocks[it.key];
          pushUndoSnapshot(prevSnap);
          saveConfig();
          applyLayoutCss();
          renderStudio();
          syncQuickBar();
          scheduleOverlaySync();
        };
        row.append(nm, btn);
        hidList.appendChild(row);
      }
      secLay.appendChild(hidList);
    }

    body.appendChild(secLay);

    // 2.75 Panel Elements (hide/show inner blocks, and reorder Sidebar modules)
    if (selRegion === 'sidebar' || selRegion === 'header' || selRegion === 'main') {
      const peItems = collectPanelElements(selRegion);
      const hiddenPeItems = peItems.filter(it => isBlockItemHidden(lay, it));
      const reorderableItems = selRegion === 'sidebar' ? peItems.filter(it => it.reorderable && it.mod) : [];
      const hasCustomOrder = selRegion === 'sidebar' && Array.isArray(lay.sidebarOrder) && lay.sidebarOrder.length > 0;

      const secPe = document.createElement('div');
      secPe.className = 'awcs-sec';
      secPe.id = 'awcs-panel-elements';

      const peHdr = document.createElement('div');
      peHdr.className = 'awcs-row';
      const peTitle = document.createElement('span');
      peTitle.className = 'awcs-sec-t';
      peTitle.textContent = hiddenPeItems.length > 0
        ? `Panel Elements (${hiddenPeItems.length} hidden)`
        : 'Panel Elements';
      peHdr.appendChild(peTitle);

      const peHdrActs = document.createElement('div');
      peHdrActs.className = 'awcs-pe-hdr-acts';
      if (hasCustomOrder) {
        const rstOrdBtn = document.createElement('button');
        rstOrdBtn.type = 'button';
        rstOrdBtn.className = 'awcs-btn sm';
        rstOrdBtn.id = 'awcs-pe-rst-order';
        rstOrdBtn.title = 'Restore default sidebar module order';
        rstOrdBtn.textContent = 'Reset Order';
        rstOrdBtn.onclick = () => {
          const prevSnap = snapshotCfg();
          lay.sidebarOrder = [];
          drawerHoverItem = null;
          pushUndoSnapshot(prevSnap);
          saveConfig();
          applyLayoutCss();
          renderStudio();
          scheduleOverlaySync();
        };
        peHdrActs.appendChild(rstOrdBtn);
      }
      if (hiddenPeItems.length > 0) {
        const showAllBtn = document.createElement('button');
        showAllBtn.type = 'button';
        showAllBtn.className = 'awcs-btn sm';
        showAllBtn.id = 'awcs-pe-show-all';
        showAllBtn.title = `Show all hidden elements in ${regionLabel(selRegion)}`;
        showAllBtn.textContent = 'Show All';
        showAllBtn.onclick = () => {
          const prevSnap = snapshotCfg();
          for (const it of hiddenPeItems) {
            delete lay.hiddenBlocks[it.key];
            if (Array.isArray(it.altKeys)) {
              for (const ak of it.altKeys) delete lay.hiddenBlocks[ak];
            }
          }
          drawerHoverItem = null;
          pushUndoSnapshot(prevSnap);
          saveConfig();
          applyLayoutCss();
          renderStudio();
          syncQuickBar();
          scheduleOverlaySync();
        };
        peHdrActs.appendChild(showAllBtn);
      }
      if (peHdrActs.childNodes.length > 0) peHdr.appendChild(peHdrActs);
      secPe.appendChild(peHdr);

      if (!peItems.length) {
        const emptyPe = document.createElement('div');
        emptyPe.className = 'awcs-muted';
        emptyPe.textContent = `No inner elements found in ${regionLabel(selRegion)} on this page.`;
        secPe.appendChild(emptyPe);
      } else {
        const peList = document.createElement('div');
        peList.className = 'awcs-pe-list';
        peItems.forEach(it => {
          const isHid = isBlockItemHidden(lay, it);
          const row = document.createElement('div');
          row.className = 'awcs-pe-row' + (isHid ? ' is-hid' : '');
          if (it.mod) row.dataset.awMod = it.mod;

          if (it.el) {
            row.addEventListener('mouseenter', () => {
              if (isBlockItemHidden(ensureLayoutObj(), it)) return;
              drawerHoverItem = { key: it.panel, el: it.el, label: `${regionLabel(it.panel)} · ${it.label}` };
              scheduleOverlaySync();
            });
            row.addEventListener('mouseleave', () => {
              if (drawerHoverItem && drawerHoverItem.el === it.el) {
                drawerHoverItem = null;
                scheduleOverlaySync();
              }
            });
          }

          const lbl = document.createElement('span');
          lbl.className = 'awcs-pe-lbl';
          lbl.textContent = it.absent ? `${it.label} (other page)` : it.label;
          lbl.title = it.label;
          row.appendChild(lbl);

          const acts = document.createElement('div');
          acts.className = 'awcs-pe-acts';

          if (selRegion === 'sidebar' && it.reorderable && it.mod) {
            const ordIdx = reorderableItems.indexOf(it);
            const moveBy = delta => {
              const targetIdx = ordIdx + delta;
              if (ordIdx < 0 || targetIdx < 0 || targetIdx >= reorderableItems.length) return;
              const prevSnap = snapshotCfg();
              const nextOrder = reorderableItems.map(x => x.mod);
              const tmp = nextOrder[ordIdx];
              nextOrder[ordIdx] = nextOrder[targetIdx];
              nextOrder[targetIdx] = tmp;
              lay.sidebarOrder = nextOrder;
              drawerHoverItem = null;
              pushUndoSnapshot(prevSnap);
              saveConfig();
              applyLayoutCss();
              renderStudio();
              scheduleOverlaySync();
            };
            const btnUp = document.createElement('button');
            btnUp.type = 'button';
            btnUp.className = 'awcs-pe-mv';
            btnUp.textContent = '↑';
            btnUp.title = 'Move Up';
            btnUp.disabled = ordIdx <= 0;
            btnUp.onclick = () => moveBy(-1);

            const btnDn = document.createElement('button');
            btnDn.type = 'button';
            btnDn.className = 'awcs-pe-mv';
            btnDn.textContent = '↓';
            btnDn.title = 'Move Down';
            btnDn.disabled = ordIdx < 0 || ordIdx >= reorderableItems.length - 1;
            btnDn.onclick = () => moveBy(1);

            acts.append(btnUp, btnDn);
          }

          const togBtn = document.createElement('button');
          togBtn.type = 'button';
          togBtn.className = 'awcs-pe-tog' + (isHid ? ' is-show' : '');
          togBtn.textContent = isHid ? 'Show' : 'Hide';
          togBtn.title = isHid ? `Show "${it.label}"` : `Hide "${it.label}"`;
          togBtn.onclick = () => {
            const prevSnap = snapshotCfg();
            if (isHid) {
              delete lay.hiddenBlocks[it.key];
              if (Array.isArray(it.altKeys)) {
                for (const ak of it.altKeys) delete lay.hiddenBlocks[ak];
              }
            } else {
              lay.hiddenBlocks[it.key] = {
                selector: it.selector,
                label: it.label,
                panel: it.panel,
              };
              if (selBlock && selBlock.key === it.key) selBlock = null;
              hoveredHit = null;
            }
            drawerHoverItem = null;
            pushUndoSnapshot(prevSnap);
            saveConfig();
            applyLayoutCss();
            renderStudio();
            syncQuickBar();
            scheduleOverlaySync();
          };
          acts.appendChild(togBtn);
          row.appendChild(acts);
          peList.appendChild(row);
        });
        secPe.appendChild(peList);
      }
      body.appendChild(secPe);
    }

    // 3. Region settings & photos
    const secReg = document.createElement('div');
    secReg.className = 'awcs-sec';
    const isGlobal = selRegion === 'global';
    secReg.innerHTML = `<div class="awcs-row">
        <span class="awcs-sec-t">${regionLabel(selRegion)}</span>
        ${isGlobal ? '' : `<label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;font-size:11px"><input type="checkbox" id="awcs-reg-en" ${regCfg.enabled ? 'checked' : ''}> Override Global</label>`}
      </div>`;

    if (!isGlobal) {
      const chk = secReg.querySelector('#awcs-reg-en');
      chk.onchange = () => {
        const prevSnap = snapshotCfg();
        regCfg.enabled = chk.checked;
        pushUndoSnapshot(prevSnap);
        saveConfig(); applyCustomTheme(true); renderStudio(); syncQuickBar();
      };
    }

    if (!isGlobal && regCfg.enabled) {
      const rg = document.createElement('div');
      rg.className = 'awcs-grid';
      rg.innerHTML = `
        <div class="awcs-row"><label>Region Color</label><input type="color" id="awcs-rcol" value="${regCfg.color || '#14141a'}"></div>
        <div class="awcs-row"><label>Region Opacity</label><input type="range" id="awcs-rop" min="5" max="100" value="${Math.round((regCfg.opacity ?? 0.72) * 100)}"><span class="awcs-val" id="awcs-rop-v">${Math.round((regCfg.opacity ?? 0.72) * 100)}%</span></div>`;
      secReg.appendChild(rg);
      rg.querySelector('#awcs-rcol').oninput = e => {
        regCfg.color = e.target.value;
        if (topBarEl) topBarEl.querySelector('#awcs-qb-col').value = e.target.value;
        saveConfig(); applyCustomTheme(true);
      };
      rg.querySelector('#awcs-rop').oninput = e => {
        regCfg.opacity = Number(e.target.value) / 100;
        rg.querySelector('#awcs-rop-v').textContent = e.target.value + '%';
        if (topBarEl) {
          topBarEl.querySelector('#awcs-qb-op').value = e.target.value;
          topBarEl.querySelector('#awcs-qb-op-v').textContent = e.target.value + '%';
        }
        saveConfig(); applyCustomTheme(true);
      };
      bindUndoableInput(rg.querySelector('#awcs-rcol'));
      bindUndoableInput(rg.querySelector('#awcs-rop'));
    }

    if (isGlobal || regCfg.enabled) {
      const addRow = document.createElement('div');
      addRow.className = 'awcs-row';
      addRow.innerHTML = `<label>Photos (${regCfg.photos.length})</label>
        <button class="awcs-btn" id="awcs-add-ph">+ Add Photos</button>`;
      secReg.appendChild(addRow);

      addRow.querySelector('#awcs-add-ph').onclick = () => {
        const fileIn = studioEl && studioEl.querySelector('#awcs-file');
        if (!fileIn) return;
        try { fileIn.value = ''; } catch (_) {}
        fileIn.click();
      };

      const phGrid = document.createElement('div');
      phGrid.className = 'awcs-photos';
      for (let i = 0; i < regCfg.photos.length; i++) {
        const ph = regCfg.photos[i];
        const card = document.createElement('div');
        card.className = 'awcs-ph' + (ph.id === selPhotoId ? ' sel' : '');

        const thumb = document.createElement('div');
        thumb.className = 'awcs-ph-img';
        thumb.title = 'Click to adjust crop / focal area';
        thumb.style.backgroundPosition = `${ph.posX ?? 50}% ${ph.posY ?? 50}%`;
        thumb.style.backgroundSize = bgSizeCss(ph.zoom);
        thumb.onclick = () => { selPhotoId = ph.id; slideIdx[selRegion] = i; applyCustomTheme(true); renderStudio(); };
        dbGetUrl(ph.id).then(u => { if (u) thumb.style.backgroundImage = `url("${u}")`; });

        const bar = document.createElement('div');
        bar.className = 'awcs-ph-bar';
        const bL = document.createElement('button'); bL.textContent = '<'; bL.disabled = i === 0;
        bL.onclick = () => {
          const prevSnap = snapshotCfg();
          [regCfg.photos[i - 1], regCfg.photos[i]] = [regCfg.photos[i], regCfg.photos[i - 1]];
          pushUndoSnapshot(prevSnap);
          saveConfig(); applyCustomTheme(true); renderStudio();
        };
        const bR = document.createElement('button'); bR.textContent = '>'; bR.disabled = i === regCfg.photos.length - 1;
        bR.onclick = () => {
          const prevSnap = snapshotCfg();
          [regCfg.photos[i], regCfg.photos[i + 1]] = [regCfg.photos[i + 1], regCfg.photos[i]];
          pushUndoSnapshot(prevSnap);
          saveConfig(); applyCustomTheme(true); renderStudio();
        };
        const bD = document.createElement('button'); bD.textContent = '×'; bD.title = 'Delete photo';
        bD.onclick = () => {
          const prevSnap = snapshotCfg();
          regCfg.photos.splice(i, 1);
          if (selPhotoId === ph.id) selPhotoId = null;
          pendingDeletedPhotoIds.push(ph.id);
          pushUndoSnapshot(prevSnap);
          saveConfig(); applyCustomTheme(true); renderStudio();
        };
        bar.append(bL, bR, bD);
        card.append(thumb, bar);
        phGrid.appendChild(card);
      }
      secReg.appendChild(phGrid);

      // 4. Interactive Photo Crop / Focal-Area Selector
      const activePh = regCfg.photos.find(p => p.id === selPhotoId) || regCfg.photos[0];
      if (activePh) {
        selPhotoId = activePh.id;
        const cropBox = document.createElement('div');
        cropBox.className = 'awcs-crop';
        cropBox.innerHTML = `
          <div class="awcs-row">
            <span class="awcs-sec-t">Crop &amp; Focal Area</span>
            <button class="awcs-btn" id="awcs-crop-rst" style="height:22px;font-size:10.5px;padding:0 7px">Reset</button>
          </div>
          <div class="awcs-crop-frame" id="awcs-crop-frame"><div class="awcs-crop-cross" id="awcs-cross"></div></div>
          <div class="awcs-row">
            <label>Zoom</label>
            <input type="range" id="awcs-zoom" min="25" max="300" value="${activePh.zoom ?? 100}">
            <span class="awcs-val" id="awcs-zoom-v">${activePh.zoom ?? 100}%</span>
          </div>
          <div class="awcs-row" style="justify-content:flex-end">
            <span class="awcs-val" id="awcs-pos-v" style="min-width:66px">${Math.round(activePh.posX ?? 50)}% / ${Math.round(activePh.posY ?? 50)}%</span>
          </div>`;
        secReg.appendChild(cropBox);

        const frame = cropBox.querySelector('#awcs-crop-frame');
        const cross = cropBox.querySelector('#awcs-cross');
        const zoomIn = cropBox.querySelector('#awcs-zoom');
        const zoomVal = cropBox.querySelector('#awcs-zoom-v');
        const posVal = cropBox.querySelector('#awcs-pos-v');

        function syncCropPreview() {
          const px = Math.max(0, Math.min(100, Number(activePh.posX ?? 50)));
          const py = Math.max(0, Math.min(100, Number(activePh.posY ?? 50)));
          frame.style.backgroundPosition = `${px}% ${py}%`;
          frame.style.backgroundSize = bgSizeCss(activePh.zoom);
          cross.style.left = px + '%';
          cross.style.top = py + '%';
          zoomVal.textContent = (activePh.zoom ?? 100) + '%';
          posVal.textContent = `${Math.round(px)}% / ${Math.round(py)}%`;
        }
        dbGetUrl(activePh.id).then(u => { if (u) frame.style.backgroundImage = `url("${u}")`; });
        syncCropPreview();

        let dragging = false, sx = 0, sy = 0, spx = 50, spy = 50, cropStartSnap = null;
        frame.addEventListener('mousedown', e => {
          dragging = true;
          cropStartSnap = snapshotCfg();
          sx = e.clientX; sy = e.clientY;
          spx = Number(activePh.posX ?? 50);
          spy = Number(activePh.posY ?? 50);
          e.preventDefault();
        });
        const onMove = e => {
          if (!dragging) return;
          const r = frame.getBoundingClientRect();
          const dx = ((e.clientX - sx) / Math.max(1, r.width)) * 100;
          const dy = ((e.clientY - sy) / Math.max(1, r.height)) * 100;
          activePh.posX = Math.max(0, Math.min(100, spx - dx));
          activePh.posY = Math.max(0, Math.min(100, spy - dy));
          syncCropPreview();
          applyCustomTheme(true);
        };
        const onUp = () => {
          if (!dragging) return;
          dragging = false;
          pushUndoSnapshot(cropStartSnap);
          cropStartSnap = null;
          saveConfig();
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        cropDragCleanup = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
        };

        zoomIn.oninput = () => {
          activePh.zoom = Number(zoomIn.value);
          syncCropPreview();
          saveConfig();
          applyCustomTheme(true);
        };
        bindUndoableInput(zoomIn);
        cropBox.querySelector('#awcs-crop-rst').onclick = () => {
          const prevSnap = snapshotCfg();
          activePh.posX = 50; activePh.posY = 50; activePh.zoom = 100;
          zoomIn.value = '100';
          syncCropPreview();
          pushUndoSnapshot(prevSnap);
          saveConfig();
          applyCustomTheme(true);
        };
      }
    }

    body.appendChild(secReg);
  }

  function toggleStudio() {
    if (isOpen) closeStudio();
    else openStudio();
  }

  function openStudio() {
    startThemeObserver();
    applyLayoutCss();
    postHostIpc({ type: 'getToolbarPrefs' });
    const el = buildStudioDrawer();
    const html = document.documentElement;
    if (!isOpen) {
      savedScrollY = window.scrollY || html.scrollTop || 0;
      const htmlBg = getComputedStyle(html).backgroundColor;
      if (htmlBg && htmlBg !== 'rgba(0, 0, 0, 0)' && htmlBg !== 'transparent') {
        html.style.setProperty('--aw-obs-canvas-bg', htmlBg);
      } else {
        html.style.removeProperty('--aw-obs-canvas-bg');
      }
      html.scrollTop = 0;
      html.scrollLeft = 0;
    }
    isOpen = true;
    pickMode = true;
    zoomMode = 'fit';
    hoveredHit = null;
    drawerHoverItem = null;
    clearHistory();
    stampPanelModules();
    html.classList.add('aw-obs-mode');
    if (document.body && savedScrollY > 0) document.body.scrollTop = savedScrollY;
    updateObsCanvasMetrics();
    selElement = selRegion === 'toolbar' ? null : findRegionElement(selRegion);
    if (topBarEl) topBarEl.classList.add('open');
    el.classList.add('open');
    const fab = document.getElementById('aw-cs-fab');
    if (fab) fab.classList.add('hidden');
    attachDesignListeners();
    renderStudio();
    syncQuickBar();
    scheduleOverlaySync();
  }

  function closeStudio() {
    const html = document.documentElement;
    const restoreY = document.body ? (document.body.scrollTop || savedScrollY) : savedScrollY;
    isOpen = false;
    pickMode = false;
    hoveredHit = null;
    drawerHoverItem = null;
    selBlock = null;
    suppressNextClick = false;
    if (stampTimer) { clearTimeout(stampTimer); stampTimer = 0; }
    detachDesignListeners();
    cleanupCropDrag();
    cleanupHandleDrag();
    cleanupMoveDrag();
    hideSnapGuides();
    removeIframeShields();
    hideOverlays();
    clearHistory();
    flushDeletedPhotos();
    if (studioEl) studioEl.classList.remove('open');
    if (topBarEl) topBarEl.classList.remove('open');
    html.classList.remove('aw-obs-mode');
    html.style.removeProperty('--aw-obs-vw');
    html.style.removeProperty('--aw-obs-vh');
    html.style.removeProperty('--aw-obs-scale');
    html.style.removeProperty('--aw-obs-x');
    html.style.removeProperty('--aw-obs-y');
    html.style.removeProperty('--aw-obs-canvas-bg');
    previewScale = 1;
    previewRect = { left: 0, top: TOPBAR_H, width: 0, height: 0 };
    if (document.body) document.body.scrollTop = 0;
    window.scrollTo(0, restoreY);
    const fab = document.getElementById('aw-cs-fab');
    if (fab) fab.classList.remove('hidden');
  }

  window.addEventListener('keydown', e => {
    if (!isOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeStudio();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = String(e.key || '').toLowerCase();
      if (k === 'z' || k === 'y') {
        if (isEditableFocus(e.target) || isEditableFocus(document.activeElement)) return;
        e.preventDefault();
        e.stopPropagation();
        if (k === 'z' && !e.shiftKey) performUndo();
        else performRedo();
      }
    }
  }, true);

  window.__awOpenCustomStudio = openStudio;
  window.__awCloseCustomStudio = closeStudio;
  window.__awToggleCustomStudio = toggleStudio;

  // Apply layout overrides safely once DOM root exists (init scripts run at document_start)
  try {
    if (document.documentElement) applyLayoutCss();
  } catch (_) {}
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      startThemeObserver();
      try { stampPanelModules(); } catch (_) {}
      try { applyLayoutCss(); } catch (_) {}
      try { applyCustomTheme(true); } catch (_) {}
    });
  } else {
    startThemeObserver();
    try { stampPanelModules(); } catch (_) {}
    try { applyCustomTheme(true); } catch (_) {}
  }
})();
