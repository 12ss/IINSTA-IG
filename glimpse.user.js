// ==UserScript==
// @name         Glimpse for Instagram
// @namespace    glimpse
// @version      1.0.0
// @description  Save photos/reels/stories, ghost mode for stories & DMs, story search, copy name/bio, HD avatar, profile themes, developer tools — runs inside instagram.com
// @match        https://www.instagram.com/*
// @match        https://instagram.com/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// @noframes
// ==/UserScript==

(function () {
  'use strict';
  if (window.__glimpse) return;
  window.__glimpse = true;

  /* ====================================================================
   * 1. SETTINGS
   * ==================================================================== */
  const KEY = 'glimpse.settings';
  const DEF = {
    ghostStories: true, ghostDm: true, lang: 'ar', theme: 'auto', accent: '#7c5cff',
    profileTheme: 'gold', c1: '#d4af37', c2: '#1a1a1a', angle: 135, amoled: false,
    feedButtons: true, dev: false, customBlock: '', fabSide: 'end',
  };
  let S = { ...DEF };
  try { S = { ...DEF, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch (e) {}
  const save = () => localStorage.setItem(KEY, JSON.stringify(S));
  const setS = (k, v) => { S[k] = v; save(); applyPageCss(); renderAll(); };

  /* ====================================================================
   * 2. NETWORK GUARD (ghost mode) — must run before Instagram's own code
   * ==================================================================== */
  const log = [];
  const pushLog = (e) => { log.unshift({ t: Date.now(), ...e }); if (log.length > 150) log.length = 150; };
  const STORY_RE = /stories\/reel\/seen|\/media\/seen|reel_seen|story_seen/i;
  const DM_RE = /direct_v2\/threads\/[^/]+\/items\/[^/]+\/seen|direct_v2\/.*mark_?seen|mark_thread_read/i;

  function bodyText(b) {
    if (!b) return '';
    if (typeof b === 'string') return b;
    if (b instanceof URLSearchParams) return b.toString();
    if (typeof FormData !== 'undefined' && b instanceof FormData) { const o = []; b.forEach((v, k) => o.push(k + '=' + v)); return o.join('&'); }
    return '';
  }
  function friendly(headers, body) {
    let n = '';
    try {
      if (headers) n = (headers instanceof Headers ? headers.get('x-fb-friendly-name') : headers['x-fb-friendly-name'] || headers['X-FB-Friendly-Name']) || '';
    } catch (e) {}
    if (!n) { const m = /fb_api_req_friendly_name=([^&]+)/.exec(body); if (m) n = decodeURIComponent(m[1]); }
    return n;
  }
  function customRe() { try { return S.customBlock.trim() ? new RegExp(S.customBlock.trim(), 'i') : null; } catch (e) { return null; } }

  /** returns a reason string if the request must be blocked */
  function shouldBlock(url, headers, body) {
    const name = friendly(headers, body);
    const hay = url + ' ' + name;
    if (S.ghostStories) {
      if (STORY_RE.test(url)) return 'story-seen';
      if (name && /seen/i.test(name) && /stor|reel/i.test(name)) return 'story-seen:' + name;
    }
    if (S.ghostDm) {
      if (DM_RE.test(url)) return 'dm-seen';
      if (name && /(seen|read)/i.test(name) && /(direct|thread|message|igd)/i.test(name)) return 'dm-seen:' + name;
    }
    const c = customRe();
    if (c && c.test(hay)) return 'custom:' + (name || url);
    return null;
  }
  const fakeOk = () => new Response(JSON.stringify({ status: 'ok', data: {} }), { status: 200, headers: { 'content-type': 'application/json' } });

  const origFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const headers = (init && init.headers) || (input && input.headers);
      const body = bodyText(init && init.body);
      const why = shouldBlock(url, headers, body);
      if (S.dev) pushLog({ kind: why ? 'BLOCK' : 'fetch', url, name: friendly(headers, body), why });
      if (why) { pushLog({ kind: 'BLOCK', url, why }); return Promise.resolve(fakeOk()); }
    } catch (e) {}
    return origFetch(input, init);
  };

  const XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send, XH = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (m, url) { this.__g = { url: String(url), h: {} }; return XO.apply(this, arguments); };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) { if (this.__g) this.__g.h[k.toLowerCase()] = v; return XH.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function (body) {
    const g = this.__g;
    if (g) {
      const b = bodyText(body);
      const why = shouldBlock(g.url, g.h, b);
      if (S.dev) pushLog({ kind: why ? 'BLOCK' : 'xhr', url: g.url, name: friendly(g.h, b), why });
      if (why) {
        pushLog({ kind: 'BLOCK', url: g.url, why });
        const xhr = this;
        Object.defineProperty(xhr, 'readyState', { value: 4, configurable: true });
        Object.defineProperty(xhr, 'status', { value: 200, configurable: true });
        Object.defineProperty(xhr, 'responseText', { value: '{"status":"ok"}', configurable: true });
        Object.defineProperty(xhr, 'response', { value: '{"status":"ok"}', configurable: true });
        setTimeout(() => { xhr.onreadystatechange && xhr.onreadystatechange(); xhr.onload && xhr.onload(); xhr.dispatchEvent(new Event('readystatechange')); xhr.dispatchEvent(new Event('load')); xhr.dispatchEvent(new Event('loadend')); }, 0);
        return;
      }
    }
    return XS.apply(this, arguments);
  };

  // Direct messages on the web are synced over a WebSocket — drop read-receipt frames.
  const WS = window.WebSocket.prototype.send;
  const dec = new TextDecoder();
  window.WebSocket.prototype.send = function (data) {
    if (S.ghostDm) {
      try {
        let txt = typeof data === 'string' ? data : data instanceof ArrayBuffer ? dec.decode(data) : ArrayBuffer.isView(data) ? dec.decode(data) : '';
        if (txt && /mark_thread_read|mark_read|"label":"21"|read_receipt|\\"label\\":\\"21\\"/i.test(txt)) {
          pushLog({ kind: 'BLOCK', url: 'websocket', why: 'dm-read' });
          return;
        }
      } catch (e) {}
    }
    return WS.apply(this, arguments);
  };

  /* ====================================================================
   * 3. INSTAGRAM WEB API (same-origin, uses your normal logged-in session)
   * ==================================================================== */
  const cookie = (n) => (document.cookie.match('(^|; )' + n + '=([^;]*)') || [])[2] || '';
  async function ig(path) {
    const r = await origFetch(path, {
      credentials: 'include',
      headers: { 'X-IG-App-ID': '936619743392459', 'X-CSRFToken': cookie('csrftoken'), 'X-Requested-With': 'XMLHttpRequest', 'X-ASBD-ID': '129477' },
    });
    if (S.dev) pushLog({ kind: 'glimpse', url: path, why: 'HTTP ' + r.status });
    if (!r.ok) throw new Error('HTTP ' + r.status + (r.status === 429 ? ' — too many requests' : ''));
    return r.json();
  }
  const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const codeToPk = (code) => [...code.slice(0, 11)].reduce((a, c) => a * 64n + BigInt(ALPHA.indexOf(c)), 0n).toString();
  const best = (c) => (c && c.length ? c.reduce((a, b) => ((b.width || 0) * (b.height || 0) > (a.width || 0) * (a.height || 0) ? b : a)) : {});
  const item = (m) => ({
    pk: String(m.pk || m.id || ''), type: m.video_versions ? 'video' : 'image',
    image: best((m.image_versions2 || {}).candidates).url, video: best(m.video_versions).url, taken_at: m.taken_at,
  });
  const norm = (m) => ({
    pk: String(m.pk), code: m.code, user: m.user || {}, caption: (m.caption && m.caption.text) || '',
    items: m.carousel_media ? m.carousel_media.map(item) : [item(m)],
  });
  const userCache = {};
  async function userByName(u) {
    if (userCache[u]) return userCache[u];
    const d = await ig('/api/v1/users/web_profile_info/?username=' + encodeURIComponent(u));
    const x = d.data.user;
    const out = { id: x.id, username: x.username, full_name: x.full_name, bio: x.biography || '', pic: x.profile_pic_url_hd || x.profile_pic_url,
      private: x.is_private, verified: x.is_verified, followers: (x.edge_followed_by || {}).count, following: (x.edge_follow || {}).count,
      links: (x.bio_links || []).map((l) => l.url).concat(x.external_url ? [x.external_url] : []) };
    try { const i = await ig(`/api/v1/users/${x.id}/info/`); const hd = i.user.hd_profile_pic_url_info; if (hd && hd.url) out.pic = hd.url; } catch (e) {}
    return (userCache[u] = out);
  }
  async function reelItems(reelId) {
    // feed/reels_media only READS — it never sends a "seen" receipt
    const d = await ig('/api/v1/feed/reels_media/?reel_ids=' + encodeURIComponent(reelId));
    const r = (d.reels || {})[reelId] || (d.reels_media || [])[0];
    return r ? (r.items || []).map((x) => ({ ...item(x), user: r.user })) : [];
  }
  async function highlights(uid) {
    const d = await ig(`/api/v1/highlights/${uid}/highlights_tray/`);
    return (d.tray || []).map((h) => ({ id: h.id, title: h.title, cover: ((h.cover_media || {}).cropped_image_version || {}).url }));
  }
  const mediaInfo = async (pk) => norm((await ig(`/api/v1/media/${pk}/info/`)).items[0]);

  /* ====================================================================
   * 4. SAVE / COPY
   * ==================================================================== */
  async function saveItems(items, base = 'glimpse') {
    const urls = items.map((i) => i.video || i.image).filter(Boolean);
    if (!urls.length) return;
    toast(T('downloading'));
    try {
      const files = await Promise.all(urls.map(async (u, i) => {
        const r = await origFetch(u, { credentials: 'omit' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const b = await r.blob();
        const ext = (b.type || '').includes('video') ? '.mp4' : '.jpg';
        return new File([b], `${base}_${i + 1}${ext}`.replace(/[^\w.-]/g, '_'), { type: b.type || (ext === '.mp4' ? 'video/mp4' : 'image/jpeg') });
      }));
      if (navigator.canShare && navigator.canShare({ files }) && /iPhone|iPad|Android/i.test(navigator.userAgent)) {
        try { await navigator.share({ files }); toast(T('saved')); return; }
        catch (e) {
          if (e.name === 'AbortError') return;
          if (e.name === 'NotAllowedError') { toast(T('tapToSave'), { action: T('save'), run: () => navigator.share({ files }).catch(() => {}) }); return; }
        }
      }
      files.forEach((f) => { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); });
      toast(T('saved'));
    } catch (e) {
      // CDN refused a direct download → open the original so you can long-press → Save
      urls.forEach((u) => window.open(u, '_blank'));
      toast(T('openedOriginal'));
    }
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); } catch (e) {
      const t = document.createElement('textarea'); t.value = text; document.body.append(t); t.select(); document.execCommand('copy'); t.remove();
    }
    toast(T('copied'));
  }

  /* ====================================================================
   * 5. TEXT
   * ==================================================================== */
  const TXT = {
    ar: { tools: 'أدوات', page: 'هذه الصفحة', search: 'بحث القصص', settings: 'الإعدادات', dev: 'المطوّر', save: 'حفظ', saveAll: 'حفظ الكل',
      copyUser: 'نسخ الاسم', copyName: 'نسخ الاسم الكامل', copyBio: 'نسخ البايو', copyLink: 'نسخ الرابط', copyCaption: 'نسخ الوصف', hd: 'الصورة HD',
      stories: 'القصص', highlights: 'المميزة', noStories: 'لا توجد قصص حالياً', open: 'فتح', openOriginal: 'فتح الأصل', copied: 'تم النسخ ✓',
      downloading: 'جارٍ التحميل…', saved: 'تم الحفظ ✓', tapToSave: 'اضغط للحفظ', openedOriginal: 'فُتح الأصل — اضغط مطولاً واختر حفظ',
      ghostStories: 'مشاهدة القصص بشكل خفي', ghostDm: 'قراءة الرسائل بشكل خفي', ghostNote: 'لن يظهر لهم أنك شاهدت', on: 'مفعّل', off: 'متوقف',
      usernamePh: 'اسم المستخدم…', linkPh: 'أو الصق رابط منشور / ريلز / ستوري', go: 'عرض', nothing: 'افتح منشوراً أو ريلز أو ستوري أو بروفايل لتظهر الأدوات هنا',
      lang: 'اللغة', theme: 'سمة اللوحة', light: 'فاتح', dark: 'داكن', auto: 'تلقائي', accent: 'اللون', profileTheme: 'سمة صفحة البروفايل',
      none: 'بدون', custom: 'مخصص', amoled: 'خلفية سوداء AMOLED لإنستقرام', feedButtons: 'زر حفظ على كل منشور', devMode: 'وضع المطوّر (تسجيل الطلبات)',
      customBlock: 'حظر طلبات إضافية (Regex)', blocked: 'طلبات محظورة', reqLog: 'سجل الطلبات', clear: 'مسح', exportS: 'تصدير الإعدادات', reset: 'إعادة الضبط',
      error: 'خطأ', loading: 'جارٍ التحميل…', private: 'حساب خاص لا تتابعه', followers: 'متابِعون', following: 'يتابع', ghost: 'شبح', fabSide: 'مكان الزر' },
    en: { tools: 'Tools', page: 'This page', search: 'Story search', settings: 'Settings', dev: 'Developer', save: 'Save', saveAll: 'Save all',
      copyUser: 'Copy username', copyName: 'Copy full name', copyBio: 'Copy bio', copyLink: 'Copy link', copyCaption: 'Copy caption', hd: 'HD picture',
      stories: 'Stories', highlights: 'Highlights', noStories: 'No active stories', open: 'Open', openOriginal: 'Open original', copied: 'Copied ✓',
      downloading: 'Downloading…', saved: 'Saved ✓', tapToSave: 'Tap to save', openedOriginal: 'Original opened — long-press → Save',
      ghostStories: 'Watch stories invisibly', ghostDm: 'Read DMs invisibly', ghostNote: 'They won\'t see you viewed', on: 'On', off: 'Off',
      usernamePh: 'Username…', linkPh: 'or paste a post / reel / story link', go: 'Show', nothing: 'Open a post, reel, story or profile to see tools here',
      lang: 'Language', theme: 'Panel theme', light: 'Light', dark: 'Dark', auto: 'Auto', accent: 'Accent', profileTheme: 'Profile page theme',
      none: 'None', custom: 'Custom', amoled: 'AMOLED black Instagram', feedButtons: 'Save button on every post', devMode: 'Developer mode (log requests)',
      customBlock: 'Block extra requests (Regex)', blocked: 'Blocked requests', reqLog: 'Request log', clear: 'Clear', exportS: 'Export settings', reset: 'Reset',
      error: 'Error', loading: 'Loading…', private: 'Private account you don\'t follow', followers: 'followers', following: 'following', ghost: 'Ghost', fabSide: 'Button side' },
  };
  const T = (k) => (TXT[S.lang] || TXT.en)[k] || k;

  /* ====================================================================
   * 6. PROFILE THEMES + PAGE CSS (applied to instagram.com itself)
   * ==================================================================== */
  const THEMES = {
    none: null,
    gold: ['linear-gradient(135deg,#8a6623,#d4af37 22%,#fcf6ba 45%,#b38728 65%,#fbf5b7 82%,#aa771c)', '#2b1d05'],
    rosegold: ['linear-gradient(135deg,#b76e79,#e8b4b8 35%,#f7dcd9 55%,#c98b8f 80%,#a35d6a)', '#3a1219'],
    silver: ['linear-gradient(135deg,#8e9eab,#eef2f3 45%,#bdc3c7 70%,#7f8c8d)', '#1d2326'],
    midnight: ['linear-gradient(160deg,#0f2027,#203a43 50%,#2c5364)', '#eaf6ff'],
    sunset: ['linear-gradient(135deg,#ff7e5f,#feb47b 50%,#ffd194)', '#3b1206'],
    ocean: ['linear-gradient(135deg,#2193b0,#6dd5ed)', '#03222b'],
    emerald: ['linear-gradient(135deg,#0b8457,#2ecc71 50%,#a8e6cf)', '#02281a'],
    aurora: ['linear-gradient(135deg,#7f00ff,#e100ff 50%,#00d4ff)', '#ffffff'],
    lavender: ['linear-gradient(135deg,#c3a6ff,#e9d8fd 50%,#fbc2eb)', '#2a1745'],
    custom: 'custom',
  };
  const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16 & 255) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) / 255; };
  function themeCss(k = S.profileTheme) {
    if (k === 'custom') return [`linear-gradient(${S.angle}deg,${S.c1},${S.c2})`, lum(S.c1) + lum(S.c2) > 1 ? '#161616' : '#ffffff'];
    return THEMES[k];
  }
  let pageStyle;
  function applyPageCss() {
    if (!pageStyle) { pageStyle = document.createElement('style'); pageStyle.id = 'glimpse-page'; (document.head || document.documentElement).append(pageStyle); }
    const th = isProfile() ? themeCss() : null;
    pageStyle.textContent = `
      ${th ? `main header { background:${th[0]} !important; background-size:200% 200% !important; color:${th[1]} !important; border-radius:22px !important;
        padding:20px 16px !important; margin:12px 10px 16px !important; box-shadow:0 10px 30px rgba(0,0,0,.18) !important; animation:glsheen 12s ease infinite; position:relative; overflow:hidden }
        main header *:not(button):not(button *) { color:${th[1]} !important }
        main header::after { content:""; position:absolute; inset:0; pointer-events:none; background:linear-gradient(115deg,transparent 30%,rgba(255,255,255,.3) 48%,transparent 62%); animation:glshine 6s ease-in-out infinite }
        @keyframes glshine { 0%,60% { transform:translateX(-100%) } 100% { transform:translateX(100%) } }
        @keyframes glsheen { 50% { background-position:100% 100% } }` : ''}
      ${S.amoled ? `html, body, main, section, nav, div[role=main], [style*="--ig-primary-background"] { background-color:#000 !important }
        :root, .__ig-dark-mode { --ig-primary-background:0,0,0 !important; --ig-secondary-background:10,10,10 !important }` : ''}
      .gl-feedbtn { position:absolute; z-index:5; top:10px; inset-inline-start:10px; width:34px; height:34px; border-radius:50%; border:0;
        background:rgba(0,0,0,.55); color:#fff; display:grid; place-items:center; cursor:pointer; backdrop-filter:blur(6px) }
      .gl-feedbtn:active { transform:scale(.9) }`;
  }

  /* ====================================================================
   * 7. UI (in a Shadow DOM so Instagram's CSS can't break it)
   * ==================================================================== */
  const ICON = {
    logo: '<circle cx="12" cy="12" r="9.2"/><path d="M12 2.8c2.4 2.5 3.6 5.6 3.6 9.2M21.2 12c-2.5 2.4-5.6 3.6-9.2 3.6M12 21.2c-2.4-2.5-3.6-5.6-3.6-9.2M2.8 12c2.5-2.4 5.6-3.6 9.2-3.6"/>',
    dl: '<path d="M12 3v12m0 0-4.5-4.5M12 15l4.5-4.5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
    copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>', ghost: '<path d="M5 21V10a7 7 0 0 1 14 0v11l-2.5-2-2.3 2-2.2-2-2.2 2-2.3-2z"/><circle cx="9.5" cy="10.5" r="1" fill="currentColor"/><circle cx="14.5" cy="10.5" r="1" fill="currentColor"/>',
    link: '<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
    expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', play: '<path d="M7 4v16l13-8z" fill="currentColor"/>',
    l: '<path d="m15 18-6-6 6-6"/>', r: '<path d="m9 18 6-6-6-6"/>',
  };
  const svg = (n, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICON[n]}</svg>`;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const CSS = `
  :host { all: initial; }
  * { box-sizing:border-box; font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI","Noto Kufi Arabic",Roboto,sans-serif; -webkit-tap-highlight-color:transparent }
  .root { --bg:#fff; --s2:#f1f2f5; --tx:#111318; --mu:#6b7280; --ln:#e6e7eb; color:var(--tx) }
  .root.dark { --bg:#15171c; --s2:#22262e; --tx:#eef0f4; --mu:#8b93a3; --ln:#2a2f39 }
  button { font:inherit; color:inherit; background:none; border:0; cursor:pointer; padding:0 }
  input { font:inherit; color:var(--tx); width:100%; padding:11px 14px; border-radius:12px; border:1px solid var(--ln); background:var(--s2); outline:none }
  input:focus { border-color:var(--acc); box-shadow:0 0 0 3px color-mix(in srgb,var(--acc) 22%,transparent) }
  .fab { position:fixed; z-index:2147483000; bottom:calc(76px + env(safe-area-inset-bottom)); width:50px; height:50px; border-radius:50%;
    background:linear-gradient(135deg,var(--acc),#ff5fa2); color:#fff; display:grid; place-items:center; box-shadow:0 8px 24px rgba(0,0,0,.3); transition:transform .15s; touch-action:none }
  .fab:active { transform:scale(.9) } .fab .dot { position:absolute; top:2px; right:2px; width:14px; height:14px; border-radius:50%; background:#22c55e; border:2px solid #fff; display:grid; place-items:center }
  .wrap { position:fixed; inset:0; z-index:2147483001; background:rgba(0,0,0,.45); display:flex; align-items:flex-end; justify-content:center; animation:f .2s }
  @keyframes f { from { opacity:0 } } @keyframes u { from { transform:translateY(100%) } }
  .panel { width:100%; max-width:520px; max-height:88vh; display:flex; flex-direction:column; background:var(--bg); border-radius:24px 24px 0 0; animation:u .28s cubic-bezier(.2,.9,.3,1.1); padding-bottom:env(safe-area-inset-bottom) }
  @media (min-width:700px) { .wrap { align-items:center } .panel { border-radius:24px } }
  .grip { width:40px; height:5px; border-radius:3px; background:var(--ln); margin:8px auto 4px }
  .head { display:flex; align-items:center; gap:10px; padding:6px 16px 10px; font-weight:800; font-size:18px }
  .head .lg { color:var(--acc); display:flex } .sp { flex:1 }
  .ib { width:34px; height:34px; border-radius:50%; background:var(--s2); display:grid; place-items:center }
  .head, .grip { flex:none }
  .tabs { flex:none; display:flex; gap:4px; margin:0 14px 8px; padding:4px; background:var(--s2); border-radius:14px; overflow-x:auto }
  .tabs button { flex:1; padding:8px 10px; border-radius:10px; font-size:13px; font-weight:700; color:var(--mu); white-space:nowrap }
  .tabs button.on { background:var(--bg); color:var(--tx); box-shadow:0 1px 4px rgba(0,0,0,.12) }
  .body { overflow-y:auto; padding:6px 16px 18px; display:flex; flex-direction:column; gap:12px }
  .btn { display:inline-flex; align-items:center; justify-content:center; gap:6px; padding:11px 14px; border-radius:12px; background:var(--acc); color:#fff; font-weight:700; font-size:14px }
  .btn.g { background:var(--s2); color:var(--tx) } .btn:active { transform:scale(.97) } .btn.sm { padding:7px 10px; font-size:12.5px }
  .row { display:flex; gap:8px; align-items:center; flex-wrap:wrap } .row > .btn { flex:1 }
  .card { background:var(--s2); border-radius:16px; padding:12px }
  .muted { color:var(--mu); font-size:13px } .center { text-align:center }
  .user { display:flex; gap:12px; align-items:center } .user img { width:56px; height:56px; border-radius:50%; object-fit:cover; background:var(--ln) }
  .user b { font-size:16px } .bio { white-space:pre-wrap; font-size:14px; margin:4px 0 0; word-break:break-word }
  .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(92px,1fr)); gap:8px }
  .th { position:relative; aspect-ratio:9/16; border-radius:12px; overflow:hidden; background:var(--ln) }
  .th.sq { aspect-ratio:1 } .th img { width:100%; height:100%; object-fit:cover }
  .th .pl { position:absolute; top:6px; left:6px; color:#fff; filter:drop-shadow(0 1px 2px #000) }
  .th .sv { position:absolute; bottom:6px; right:6px; width:30px; height:30px; border-radius:50%; background:rgba(0,0,0,.55); color:#fff; display:grid; place-items:center }
  .hl { display:flex; gap:12px; overflow-x:auto; padding-bottom:4px }
  .hl button { display:flex; flex-direction:column; align-items:center; gap:4px; width:66px; flex:none; font-size:11.5px }
  .hl img { width:60px; height:60px; border-radius:50%; object-fit:cover; border:2px solid var(--ln); background:var(--ln) }
  .hl span { max-width:66px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
  h3 { margin:6px 0 0; font-size:15px }
  .set { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:12px 2px; border-bottom:1px solid var(--ln); font-size:14.5px }
  .set:last-child { border:0 } .set.col { flex-direction:column; align-items:stretch }
  .sw { appearance:none; width:48px; height:28px; border-radius:99px; background:var(--ln); position:relative; flex:none; cursor:pointer; padding:0; border:0; transition:.25s }
  .sw::after { content:""; position:absolute; top:3px; left:3px; width:22px; height:22px; border-radius:50%; background:#fff; box-shadow:0 2px 5px rgba(0,0,0,.25); transition:.25s }
  .sw:checked { background:var(--acc) } .sw:checked::after { left:23px }
  .seg { display:flex; gap:4px; padding:3px; background:var(--s2); border-radius:12px }
  .seg button { flex:1; padding:7px; border-radius:9px; font-size:13px; font-weight:700; color:var(--mu) } .seg button.on { background:var(--bg); color:var(--tx) }
  .themes { display:grid; grid-template-columns:repeat(auto-fill,minmax(70px,1fr)); gap:8px }
  .themes button { display:flex; flex-direction:column; gap:4px; align-items:center; font-size:11.5px; padding:4px; border-radius:12px; border:2px solid transparent }
  .themes button.on { border-color:var(--acc) } .themes i { width:100%; aspect-ratio:1.5; border-radius:9px; box-shadow:inset 0 0 0 1px rgba(0,0,0,.1) }
  .accs { display:flex; gap:8px; flex-wrap:wrap } .accs button { width:30px; height:30px; border-radius:50%; border:3px solid var(--bg); box-shadow:0 0 0 1px var(--ln) }
  .accs button.on { box-shadow:0 0 0 2px var(--tx) }
  input[type=color] { width:44px; height:32px; padding:0; border:0; background:none } input[type=range] { accent-color:var(--acc) }
  .log { font:11.5px ui-monospace,Menlo,monospace; direction:ltr; text-align:left; max-height:300px; overflow:auto; background:var(--s2); border-radius:12px; padding:8px }
  .log div { padding:4px 0; border-bottom:1px solid var(--ln); word-break:break-all } .log .B { color:#ef4444; font-weight:700 }
  .pill { display:inline-flex; gap:5px; align-items:center; padding:5px 10px; border-radius:99px; font-size:12px; font-weight:700; background:color-mix(in srgb,#22c55e 16%,transparent); color:#16a34a }
  .pill.off { background:var(--s2); color:var(--mu) }
  .toast { position:fixed; z-index:2147483003; top:calc(14px + env(safe-area-inset-top)); left:50%; transform:translateX(-50%); background:#111; color:#fff;
    padding:10px 16px; border-radius:99px; font-size:14px; font-weight:600; box-shadow:0 8px 30px rgba(0,0,0,.3); display:flex; gap:10px; align-items:center; animation:f .2s; max-width:92vw }
  .toast button { background:var(--acc); color:#fff; padding:5px 12px; border-radius:99px; font-weight:700 }
  .viewer { position:fixed; inset:0; z-index:2147483002; background:#000; display:flex; flex-direction:column; color:#fff }
  .vbar { display:flex; gap:3px; padding:calc(8px + env(safe-area-inset-top)) 8px 0 } .vbar i { flex:1; height:3px; border-radius:2px; background:rgba(255,255,255,.3) } .vbar i.on { background:#fff }
  .vhead { display:flex; align-items:center; gap:8px; padding:10px 12px } .vhead img { width:32px; height:32px; border-radius:50%; object-fit:cover }
  .vhead .ib { background:rgba(255,255,255,.14); color:#fff }
  .vmedia { flex:1; min-height:0; display:grid; place-items:center; position:relative }
  .vmedia img, .vmedia video { max-width:100%; max-height:100%; object-fit:contain }
  .vnav { position:absolute; top:0; bottom:0; width:35% } .vnav.a { left:0 } .vnav.b { right:0 }
  .vfoot { display:flex; gap:8px; padding:12px 12px calc(12px + env(safe-area-inset-bottom)) } .vfoot .btn.g { background:rgba(255,255,255,.14); color:#fff }
  `;

  let host, root, panelOpen = false, tab = 'page';
  function mount() {
    if (host || !document.body) return;
    host = document.createElement('div'); host.id = 'glimpse-host';
    document.body.append(host);
    const sh = host.attachShadow({ mode: 'open' });
    sh.innerHTML = `<style>${CSS}</style><div class="root"></div>`;
    root = sh.querySelector('.root');
    renderAll();
  }
  function isDark() { return S.theme === 'dark' || (S.theme === 'auto' && (matchMedia('(prefers-color-scheme: dark)').matches || document.documentElement.classList.contains('_aa4d') || getComputedStyle(document.body).backgroundColor.match(/\d+/g)?.slice(0, 3).every((n) => +n < 60))); }
  function renderAll() {
    if (!root) return;
    root.className = 'root' + (isDark() ? ' dark' : '');
    root.style.setProperty('--acc', S.accent);
    root.dir = S.lang === 'ar' ? 'rtl' : 'ltr';
    let fab = root.querySelector('.fab');
    if (!fab) {
      fab = document.createElement('button'); fab.className = 'fab';
      fab.addEventListener('click', () => (panelOpen ? closePanel() : openPanel()));
      root.append(fab);
    }
    fab.style.left = S.fabSide === 'start' ? '14px' : ''; fab.style.right = S.fabSide === 'start' ? '' : '14px';
    fab.innerHTML = svg('logo', 26) + (S.ghostStories || S.ghostDm ? `<span class="dot">${svg('ghost', 9)}</span>` : '');
    fab.title = 'Glimpse';
    if (panelOpen) drawPanel();
  }

  function toast(msg, act) {
    if (!root) return alert(msg);
    root.querySelectorAll('.toast').forEach((t) => t.remove());
    const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
    if (act) { const b = document.createElement('button'); b.textContent = act.action; b.onclick = () => { act.run(); t.remove(); }; t.append(b); }
    root.append(t); setTimeout(() => t.remove(), act ? 7000 : 2400);
  }

  function openPanel(which) { panelOpen = true; if (which) tab = which; drawPanel(); }
  function closePanel() { panelOpen = false; root.querySelector('.wrap')?.remove(); }

  function drawPanel() {
    let w = root.querySelector('.wrap');
    if (!w) {
      w = document.createElement('div'); w.className = 'wrap';
      w.addEventListener('click', (e) => e.target === w && closePanel());
      root.append(w);
    }
    w.innerHTML = `<div class="panel"><div class="grip"></div>
      <div class="head"><span class="lg">${svg('logo', 24)}</span>Glimpse<span class="sp"></span>
        <span class="pill ${S.ghostStories ? '' : 'off'}">${svg('ghost', 13)} ${T('ghost')}</span>
        <button class="ib" data-a="close">${svg('x', 18)}</button></div>
      <div class="tabs">${['page', 'search', 'settings', 'dev'].map((k) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${T(k)}</button>`).join('')}</div>
      <div class="body"></div></div>`;
    w.querySelector('[data-a=close]').onclick = closePanel;
    w.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; drawPanel(); }));
    const body = w.querySelector('.body');
    ({ page: tabPage, search: tabSearch, settings: tabSettings, dev: tabDev })[tab](body);
  }

  /* -------------------- context: what page are we on? -------------------- */
  const RESERVED = new Set(['explore', 'direct', 'reels', 'accounts', 'stories', 'p', 'reel', 'tv', 'about', 'legal', 'developer', 'web', 'emails', 'challenge', 'api', 'graphql', 'session', 'oauth', 'privacy', 'press']);
  function ctx() {
    const p = location.pathname.split('/').filter(Boolean);
    if ((p[0] === 'p' || p[0] === 'reel' || p[0] === 'reels' || p[0] === 'tv') && p[1]) return { type: 'media', code: p[1] };
    if (p[1] === 'p' || p[1] === 'reel') return { type: 'media', code: p[2] };
    if (p[0] === 'stories' && p[1] === 'highlights') return { type: 'highlight', id: p[2], pk: p[3] };
    if (p[0] === 'stories' && p[1]) return { type: 'story', user: p[1], pk: p[2] };
    if (p.length >= 1 && !RESERVED.has(p[0]) && /^[\w.]+$/.test(p[0]) && (p.length === 1 || ['tagged', 'reels', 'saved'].includes(p[1]))) return { type: 'profile', user: p[0] };
    return { type: 'none' };
  }
  const isProfile = () => ctx().type === 'profile';

  const loading = (el) => (el.innerHTML = `<p class="muted center">${T('loading')}</p>`);
  const fail = (el, e) => (el.innerHTML = `<p class="muted center">${T('error')}: ${esc(e.message)}</p>`);

  async function tabPage(body) {
    const c = ctx();
    if (c.type === 'none') { body.innerHTML = `<p class="muted center">${T('nothing')}</p>`; return; }
    loading(body);
    try {
      if (c.type === 'media') return renderMedia(body, await mediaInfo(codeToPk(c.code)));
      if (c.type === 'profile') return renderProfile(body, c.user);
      if (c.type === 'story') {
        const u = await userByName(c.user);
        const items = await reelItems(u.id);
        return renderStories(body, items, u, c.pk);
      }
      if (c.type === 'highlight') {
        const items = await reelItems('highlight:' + c.id);
        return renderStories(body, items, (items[0] || {}).user || {}, c.pk);
      }
    } catch (e) { fail(body, e); }
  }

  function renderMedia(body, m) {
    const url = `https://www.instagram.com/p/${m.code}/`;
    body.innerHTML = `
      <div class="user"><b>@${esc(m.user.username)}</b></div>
      <div class="grid">${m.items.map((it, i) => `<div class="th sq"><img src="${esc(it.image)}" referrerpolicy="no-referrer">${it.type === 'video' ? `<span class="pl">${svg('play', 16)}</span>` : ''}
        <button class="sv" data-i="${i}">${svg('dl', 16)}</button></div>`).join('')}</div>
      <div class="row"><button class="btn" data-a="all">${svg('dl', 18)} ${m.items.length > 1 ? T('saveAll') + ' (' + m.items.length + ')' : T('save')}</button></div>
      <div class="row"><button class="btn g" data-a="view">${svg('expand', 18)} ${T('open')}</button><button class="btn g" data-a="link">${svg('link', 18)} ${T('copyLink')}</button></div>
      ${m.caption ? `<div class="card"><p class="bio">${esc(m.caption)}</p><div class="row" style="margin-top:8px"><button class="btn g sm" data-a="cap">${svg('copy', 15)} ${T('copyCaption')}</button></div></div>` : ''}`;
    const base = `${m.user.username}_${m.code}`;
    body.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => saveItems([m.items[+b.dataset.i]], base + '_' + b.dataset.i)));
    body.querySelector('[data-a=all]').onclick = () => saveItems(m.items, base);
    body.querySelector('[data-a=view]').onclick = () => viewer(m.items, m.user, 0);
    body.querySelector('[data-a=link]').onclick = () => copy(url);
    const cap = body.querySelector('[data-a=cap]'); if (cap) cap.onclick = () => copy(m.caption);
  }

  async function renderProfile(body, username) {
    const u = await userByName(username);
    body.innerHTML = `
      <div class="user"><img src="${esc(u.pic)}" referrerpolicy="no-referrer"><div><b>${esc(u.full_name || u.username)}</b><div class="muted">@${esc(u.username)} · ${u.followers ?? ''} ${T('followers')}</div></div></div>
      ${u.bio ? `<p class="bio">${esc(u.bio)}</p>` : ''}
      <div class="row"><button class="btn g sm" data-c="user">${svg('copy', 15)} ${T('copyUser')}</button>
        ${u.full_name ? `<button class="btn g sm" data-c="name">${svg('copy', 15)} ${T('copyName')}</button>` : ''}
        ${u.bio ? `<button class="btn g sm" data-c="bio">${svg('copy', 15)} ${T('copyBio')}</button>` : ''}</div>
      <div class="row"><button class="btn" data-a="hd">${svg('expand', 18)} ${T('hd')}</button><button class="btn g" data-a="hdsave">${svg('dl', 18)} ${T('save')}</button></div>
      <h3>${T('stories')}</h3><div data-s></div><h3>${T('highlights')}</h3><div class="hl" data-h></div>`;
    const cp = { user: u.username, name: u.full_name, bio: u.bio };
    body.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => copy(cp[b.dataset.c])));
    body.querySelector('[data-a=hd]').onclick = () => viewer([{ type: 'image', image: u.pic }], u, 0);
    body.querySelector('[data-a=hdsave]').onclick = () => saveItems([{ image: u.pic }], u.username + '_avatar');
    loadStoriesInto(body.querySelector('[data-s]'), body.querySelector('[data-h]'), u);
  }

  async function loadStoriesInto(sEl, hEl, u) {
    loading(sEl);
    try { renderStories(sEl, await reelItems(u.id), u); } catch (e) { sEl.innerHTML = `<p class="muted">${u.private ? T('private') : esc(e.message)}</p>`; }
    try {
      const hs = await highlights(u.id);
      hEl.innerHTML = hs.map((h, i) => `<button data-h="${i}"><img src="${esc(h.cover)}" referrerpolicy="no-referrer"><span>${esc(h.title)}</span></button>`).join('') || `<p class="muted">—</p>`;
      hEl.querySelectorAll('[data-h]').forEach((b) => (b.onclick = async () => {
        const h = hs[+b.dataset.h]; toast(T('loading'));
        try { const items = await reelItems(h.id.startsWith('highlight:') ? h.id : 'highlight:' + h.id); viewer(items, u, 0, u.username + '_' + h.title); } catch (e) { toast(e.message); }
      }));
    } catch (e) { hEl.innerHTML = ''; }
  }

  function renderStories(el, items, u, focusPk) {
    if (!items.length) { el.innerHTML = `<p class="muted">${T('noStories')}</p>`; return; }
    const fi = Math.max(0, items.findIndex((x) => x.pk === focusPk || (x.pk || '').startsWith(focusPk || '#')));
    el.innerHTML = `
      ${focusPk ? `<div class="row"><button class="btn" data-a="cur">${svg('dl', 18)} ${T('save')} (${fi + 1}/${items.length})</button></div>` : ''}
      <div class="grid">${items.map((s, i) => `<div class="th"><img src="${esc(s.image)}" referrerpolicy="no-referrer" data-v="${i}">${s.type === 'video' ? `<span class="pl">${svg('play', 16)}</span>` : ''}
        <button class="sv" data-i="${i}">${svg('dl', 16)}</button></div>`).join('')}</div>
      <div class="row"><button class="btn g" data-a="all">${svg('dl', 18)} ${T('saveAll')} (${items.length})</button></div>`;
    const base = (u.username || 'story') + '_story';
    el.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => saveItems([items[+b.dataset.i]], base + '_' + items[+b.dataset.i].pk)));
    el.querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => viewer(items, u, +b.dataset.v, base)));
    el.querySelector('[data-a=all]').onclick = () => saveItems(items, base);
    const cur = el.querySelector('[data-a=cur]'); if (cur) cur.onclick = () => saveItems([items[fi]], base + '_' + items[fi].pk);
  }

  function tabSearch(body) {
    body.innerHTML = `
      <p class="muted">${svg('ghost', 14)} ${S.ghostStories ? T('ghostNote') : ''}</p>
      <form class="row" data-f><input name="q" placeholder="${T('usernamePh')}" autocapitalize="none" autocomplete="off"><button class="btn" style="flex:none">${T('go')}</button></form>
      <form class="row" data-l><input name="u" placeholder="${T('linkPh')}" autocapitalize="none"><button class="btn g" style="flex:none">${T('go')}</button></form>
      <div data-out></div>`;
    const out = body.querySelector('[data-out]');
    body.querySelector('[data-f]').onsubmit = async (e) => {
      e.preventDefault();
      const q = e.target.q.value.trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//, '').split(/[/?]/)[0];
      if (!q) return;
      loading(out);
      try { await renderProfile(out, q); } catch (er) { fail(out, er); }
    };
    body.querySelector('[data-l]').onsubmit = async (e) => {
      e.preventDefault();
      const link = e.target.u.value.trim();
      const m = link.match(/instagram\.com\/(?:[\w.]+\/)?(p|reel|reels|tv|stories)\/([^/?#]+)(?:\/(\d+))?/);
      if (!m) return toast('Link?');
      loading(out);
      try {
        if (m[1] === 'stories') { const u = await userByName(m[2]); renderStories(out, await reelItems(u.id), u, m[3]); }
        else renderMedia(out, await mediaInfo(codeToPk(m[2])));
      } catch (er) { fail(out, er); }
    };
  }

  function tabSettings(body) {
    const sw = (k, label, note) => `<label class="set"><span>${label}${note ? `<div class="muted">${note}</div>` : ''}</span><input type="checkbox" class="sw" data-k="${k}" ${S[k] ? 'checked' : ''}></label>`;
    const seg = (k, opts) => `<div class="seg">${opts.map(([v, l]) => `<button data-seg="${k}" data-v="${v}" class="${S[k] === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    const ACC = ['#7c5cff', '#ff3d7f', '#ff8a00', '#00b894', '#0984e3', '#d4af37', '#111111'];
    body.innerHTML = `
      <div class="card">
        ${sw('ghostStories', '👻 ' + T('ghostStories'), T('ghostNote'))}
        ${sw('ghostDm', '👻 ' + T('ghostDm'), T('ghostNote'))}
        ${sw('feedButtons', T('feedButtons'))}
        ${sw('amoled', T('amoled'))}
      </div>
      <div class="card">
        <div class="set col"><span>${T('profileTheme')}</span>
          <div class="themes">${Object.keys(THEMES).map((k) => { const c = themeCss(k); return `<button data-th="${k}" class="${S.profileTheme === k ? 'on' : ''}"><i style="background:${c ? c[0] : 'var(--ln)'}"></i>${k === 'none' ? T('none') : k === 'custom' ? T('custom') : k}</button>`; }).join('')}</div>
          ${S.profileTheme === 'custom' ? `<div class="row"><input type="color" data-col="c1" value="${S.c1}"><input type="color" data-col="c2" value="${S.c2}"><input type="range" min="0" max="360" step="5" value="${S.angle}" data-ang style="flex:1"></div>` : ''}
        </div>
        <div class="set col"><span>${T('accent')}</span><div class="accs">${ACC.map((c) => `<button data-acc="${c}" class="${S.accent === c ? 'on' : ''}" style="background:${c}"></button>`).join('')}<input type="color" data-acc-custom value="${S.accent}"></div></div>
        <div class="set col"><span>${T('theme')}</span>${seg('theme', [['auto', T('auto')], ['light', T('light')], ['dark', T('dark')]])}</div>
        <div class="set col"><span>${T('lang')}</span>${seg('lang', [['ar', 'العربية'], ['en', 'English']])}</div>
        <div class="set col"><span>${T('fabSide')}</span>${seg('fabSide', [['end', '→'], ['start', '←']])}</div>
      </div>
      <p class="muted center">Glimpse v1.0.0 — unofficial, not affiliated with Instagram/Meta</p>`;
    body.querySelectorAll('[data-k]').forEach((i) => (i.onchange = () => setS(i.dataset.k, i.checked)));
    body.querySelectorAll('[data-seg]').forEach((b) => (b.onclick = () => setS(b.dataset.seg, b.dataset.v)));
    body.querySelectorAll('[data-th]').forEach((b) => (b.onclick = () => setS('profileTheme', b.dataset.th)));
    body.querySelectorAll('[data-acc]').forEach((b) => (b.onclick = () => setS('accent', b.dataset.acc)));
    body.querySelector('[data-acc-custom]').onchange = (e) => setS('accent', e.target.value);
    body.querySelectorAll('[data-col]').forEach((i) => (i.onchange = () => setS(i.dataset.col, i.value)));
    const ang = body.querySelector('[data-ang]'); if (ang) ang.onchange = () => setS('angle', +ang.value);
  }

  function tabDev(body) {
    const blocked = log.filter((l) => l.kind === 'BLOCK').length;
    body.innerHTML = `
      <div class="card">
        <label class="set"><span>${T('devMode')}</span><input type="checkbox" class="sw" data-k="dev" ${S.dev ? 'checked' : ''}></label>
        <div class="set col"><span>${T('customBlock')}</span><input data-cb value="${esc(S.customBlock)}" placeholder="e.g. Typing|MarkSeen" dir="ltr"></div>
        <div class="set"><span>${T('blocked')}</span><b>${blocked}</b></div>
      </div>
      <div class="row"><button class="btn g sm" data-a="clr">${T('clear')}</button><button class="btn g sm" data-a="exp">${T('exportS')}</button><button class="btn g sm" data-a="rst">${T('reset')}</button></div>
      <h3>${T('reqLog')}</h3>
      <div class="log">${log.slice(0, 120).map((l) => `<div class="${l.kind === 'BLOCK' ? 'B' : ''}">${new Date(l.t).toLocaleTimeString()} [${esc(l.kind)}] ${esc(l.name || '')} ${esc((l.url || '').slice(0, 140))} ${l.why ? '→ ' + esc(l.why) : ''}</div>`).join('') || '—'}</div>
      <p class="muted">${navigator.userAgent}</p>`;
    body.querySelector('[data-k]').onchange = (e) => setS('dev', e.target.checked);
    body.querySelector('[data-cb]').onchange = (e) => setS('customBlock', e.target.value);
    body.querySelector('[data-a=clr]').onclick = () => { log.length = 0; drawPanel(); };
    body.querySelector('[data-a=exp]').onclick = () => copy(JSON.stringify(S, null, 2));
    body.querySelector('[data-a=rst]').onclick = () => { S = { ...DEF }; save(); applyPageCss(); renderAll(); };
  }

  /* -------------------- full-screen viewer (does NOT mark seen) -------------------- */
  function viewer(items, u, start = 0, base = 'glimpse') {
    let i = start;
    const v = document.createElement('div'); v.className = 'viewer';
    const draw = () => {
      const it = items[i];
      v.innerHTML = `<div class="vbar">${items.length > 1 ? items.map((_, k) => `<i class="${k <= i ? 'on' : ''}"></i>`).join('') : ''}</div>
        <div class="vhead">${u.pic ? `<img src="${esc(u.pic)}" referrerpolicy="no-referrer">` : ''}<b>${esc(u.username || '')}</b><span class="sp"></span>
          <button class="ib" data-a="x">${svg('x', 18)}</button></div>
        <div class="vmedia">${it.type === 'video' && it.video ? `<video src="${esc(it.video)}" poster="${esc(it.image)}" controls autoplay playsinline></video>` : `<img src="${esc(it.image)}" referrerpolicy="no-referrer">`}
          ${items.length > 1 ? '<div class="vnav a"></div><div class="vnav b"></div>' : ''}</div>
        <div class="vfoot"><button class="btn" data-a="s" style="flex:1">${svg('dl', 18)} ${T('save')}</button>
          <button class="btn g" data-a="o">${svg('expand', 18)}</button>${items.length > 1 ? `<button class="btn g" data-a="all">${T('saveAll')}</button>` : ''}</div>`;
      v.querySelector('[data-a=x]').onclick = () => v.remove();
      v.querySelector('[data-a=s]').onclick = () => saveItems([it], base + '_' + (i + 1));
      v.querySelector('[data-a=o]').onclick = () => window.open(it.video || it.image, '_blank');
      const all = v.querySelector('[data-a=all]'); if (all) all.onclick = () => saveItems(items, base);
      const a = v.querySelector('.vnav.a'), b = v.querySelector('.vnav.b');
      if (a) { a.onclick = () => { i = Math.max(0, i - 1); draw(); }; b.onclick = () => { if (i < items.length - 1) { i++; draw(); } }; }
    };
    draw();
    root.append(v);
  }

  /* -------------------- save button on every feed post -------------------- */
  function decorateFeed() {
    if (!S.feedButtons) { document.querySelectorAll('.gl-feedbtn').forEach((b) => b.remove()); return; }
    document.querySelectorAll('article').forEach((art) => {
      if (art.querySelector('.gl-feedbtn')) return;
      const a = art.querySelector('a[href*="/p/"], a[href*="/reel/"]');
      const m = a && a.getAttribute('href').match(/\/(?:p|reel)\/([^/?#]+)/);
      const mediaBox = art.querySelector('video, img[srcset], div[role="button"] img');
      if (!m || !mediaBox) return;
      const box = mediaBox.closest('div[role="presentation"], div[role="button"]') || mediaBox.parentElement;
      if (!box) return;
      if (getComputedStyle(box).position === 'static') box.style.position = 'relative';
      const b = document.createElement('button');
      b.className = 'gl-feedbtn'; b.title = 'Glimpse'; b.innerHTML = svg('dl', 18);
      b.addEventListener('click', async (e) => {
        e.preventDefault(); e.stopPropagation();
        try { const md = await mediaInfo(codeToPk(m[1])); saveItems(md.items, `${md.user.username}_${md.code}`); } catch (er) { toast(er.message); }
      }, true);
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); openPanel('page'); });
      box.append(b);
    });
  }

  /* ====================================================================
   * 8. BOOT + SPA navigation tracking
   * ==================================================================== */
  let lastPath = '';
  function onNav() {
    if (location.pathname === lastPath) return;
    lastPath = location.pathname;
    applyPageCss();
    if (panelOpen && tab === 'page') drawPanel();
  }
  ['pushState', 'replaceState'].forEach((fn) => { const o = history[fn]; history[fn] = function () { const r = o.apply(this, arguments); setTimeout(onNav, 50); return r; }; });
  window.addEventListener('popstate', () => setTimeout(onNav, 50));

  function boot() {
    mount(); applyPageCss(); onNav();
    let t; new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => { if (!document.getElementById('glimpse-host')) { host = null; mount(); } decorateFeed(); }, 300); })
      .observe(document.body, { childList: true, subtree: true });
    decorateFeed();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  window.Glimpse = { open: openPanel, settings: () => S, log };
})();
