// ==UserScript==
// @name         Glimpse for Instagram
// @namespace    glimpse
// @version      1.2.1
// @description  Save photos/reels/stories, ghost mode for stories & DMs, copy name/bio, HD avatar, profile themes, developer tools — runs inside instagram.com
// @match        https://www.instagram.com/*
// @match        https://instagram.com/*
// @run-at       document-start
// @inject-into  auto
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
    ghostStories: true, ghostDm: true, ghostTyping: false, lang: 'ar', theme: 'auto', accent: '#7c5cff',
    profileTheme: 'gold', c1: '#d4af37', c2: '#1a1a1a', angle: 135, amoled: false,
    feedButtons: true, ctxBar: true, hideAds: true, speed: 1, dev: false, customBlock: '',
    fabX: null, fabY: null, myId: '', myUser: '',
  };
  let S = { ...DEF };
  try { S = { ...DEF, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch (e) {}
  const save = () => localStorage.setItem(KEY, JSON.stringify(S));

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

  /* ---- media capture: remember every photo/video Instagram itself loads (stories, reels opened from DMs, …) ---- */
  const CAP_RE = /graphql|\/api\/v1\/|\/ajax\//;
  const CAP = { byPk: new Map(), byFile: new Map(), list: [] };
  const fileKey = (u) => { try { return u ? new URL(u, location.href).pathname.split('/').pop() : ''; } catch (e) { return ''; } };
  function capture(txt) {
    if (!txt || txt.length < 60 || (txt.indexOf('image_versions2') < 0 && txt.indexOf('video_versions') < 0)) return;
    txt = txt.replace(/^for \(;;\);/, '');
    const parts = txt.indexOf('\n{') > 0 ? txt.split(/\n(?=\{)/) : [txt];
    for (const p of parts) { let o; try { o = JSON.parse(p); } catch (e) { continue; } walkCap(o, null, null, 0); }
  }
  function walkCap(o, pUser, pReel, d) {
    if (!o || typeof o !== 'object' || d > 45) return;
    if (Array.isArray(o)) { for (const x of o) walkCap(x, pUser, pReel, d + 1); return; }
    const u = o.user && o.user.username ? o.user : o.owner && o.owner.username ? o.owner : pUser;
    const reel = Array.isArray(o.items) && o.id && (o.user || String(o.id).startsWith('highlight')) ? String(o.id) : pReel;
    if ((o.image_versions2 || o.video_versions) && (o.pk || o.id)) { try { record(o, u, pReel); } catch (e) {} }
    for (const k in o) { const v = o[k]; if (v && typeof v === 'object') walkCap(v, u, reel, d + 1); }
  }
  function record(o, u, reel) {
    const pk = String(o.pk || String(o.id).split('_')[0]);
    const rec = { t: Date.now(), pk, code: o.code || '', user: u || {}, reel: reel || '', item: { ...item(o), pk },
      story: !!(o.expiring_at || o.product_type === 'story' || reel), taken_at: o.taken_at || 0,
      items: o.carousel_media ? o.carousel_media.map(item) : null, caption: (o.caption && o.caption.text) || '' };
    const old = CAP.byPk.get(pk);
    if (old && old.items && !rec.items) rec.items = old.items;
    if (old && old.reel && !rec.reel) rec.reel = old.reel;
    CAP.byPk.set(pk, rec);
    if (rec.code) CAP.byPk.set('c:' + rec.code, rec);
    [rec.item.video, ...((o.image_versions2 || {}).candidates || []).map((c) => c.url)].forEach((x) => { const f = fileKey(x); if (f) CAP.byFile.set(f, rec); });
    CAP.list.push(rec); if (CAP.list.length > 4000) CAP.list.splice(0, 1500);
  }
  const recMedia = (r) => ({ pk: r.pk, code: r.code, user: r.user || {}, caption: r.caption, items: r.items || [r.item] });
  function capturedReel(reelId, username) {
    const seen = new Set(), out = [];
    CAP.list.filter((r) => r.story && (r.reel === String(reelId) || (username && r.user.username === username && !String(r.reel).startsWith('highlight'))))
      .sort((a, b) => a.taken_at - b.taken_at).forEach((r) => { if (!seen.has(r.pk)) { seen.add(r.pk); out.push({ ...r.item, user: r.user }); } });
    return out;
  }

  const origFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const headers = (init && init.headers) || (input && input.headers);
      const body = bodyText(init && init.body);
      const why = shouldBlock(url, headers, body);
      if (S.dev) pushLog({ kind: why ? 'BLOCK' : 'fetch', url, name: friendly(headers, body), why });
      if (why) { pushLog({ kind: 'BLOCK', url, why }); return Promise.resolve(fakeOk()); }
      const pr = origFetch(input, init);
      if (CAP_RE.test(url)) pr.then((r) => { if (r.ok) r.clone().text().then(capture).catch(() => {}); }).catch(() => {});
      return pr;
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
    if (g && CAP_RE.test(g.url)) this.addEventListener('load', function () { try { if (!this.responseType || this.responseType === 'text') capture(this.responseText); else if (this.responseType === 'json') walkCap(this.response, null, null, 0); } catch (e) {} });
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
    if (S.ghostTyping) {
      try {
        const txt = typeof data === 'string' ? data : dec.decode(data instanceof ArrayBuffer ? data : ArrayBuffer.isView(data) ? data : new Uint8Array());
        if (/activity_indicator|is_typing|typing_status|"label":"9"/i.test(txt)) { pushLog({ kind: 'BLOCK', url: 'websocket', why: 'typing' }); return; }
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
    if (!r.ok) { const e = new Error('HTTP ' + r.status + (r.status === 429 ? ' — too many requests' : '') + ' ' + path.split('?')[0]); pushLog({ kind: 'ERR', url: path, why: e.message }); throw e; }
    const j = await r.json();
    try { walkCap(j, null, null, 0); } catch (e) {}
    return j;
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
  // Every endpoint below only READS — none of them sends a "seen" receipt.
  async function reelItems(reelId, username) {
    const errs = [];
    const map = (arr, user) => (arr || []).map((x) => ({ ...item(x), pk: String(x.pk || String(x.id).split('_')[0]), user: x.user || user || {} }));
    const tries = [['/api/v1/feed/reels_media/?reel_ids=' + encodeURIComponent(reelId), (d) => (d.reels || {})[reelId] || (d.reels_media || [])[0]]];
    if (!String(reelId).startsWith('highlight')) {
      tries.push([`/api/v1/feed/user/${reelId}/story/`, (d) => d.reel]);
      tries.push([`/api/v1/feed/user/${reelId}/reel_media/`, (d) => d]);
    }
    for (const [path, pick] of tries) {
      try { const r = pick(await ig(path)); if (r && r.items && r.items.length) return map(r.items, r.user); } catch (e) { errs.push(e.message); }
    }
    const cap = capturedReel(reelId, username);
    if (cap.length) return cap;
    if (errs.length === tries.length) throw new Error(errs[0]);
    return [];
  }
  async function highlights(uid) {
    const d = await ig(`/api/v1/highlights/${uid}/highlights_tray/`);
    return (d.tray || []).map((h) => ({ id: h.id, title: h.title, cover: ((h.cover_media || {}).cropped_image_version || {}).url }));
  }
  const mediaInfo = async (pk) => norm((await ig(`/api/v1/media/${pk}/info/`)).items[0]);

  /* direct thread media (reels / photos / videos shared in a chat). GET only — does not mark the chat as read. */
  async function threadMedia(urlId) {
    let th = null;
    try { th = (await ig(`/api/v1/direct_v2/threads/${urlId}/?limit=60`)).thread; } catch (e) {}
    if (!th) {
      try {
        const inbox = await ig('/api/v1/direct_v2/inbox/?limit=60&thread_message_limit=1&persistentBadging=true');
        const t = ((inbox.inbox || {}).threads || []).find((x) => [x.thread_v2_id, x.thread_id, x.thread_igid].map(String).includes(String(urlId)));
        if (t) th = (await ig(`/api/v1/direct_v2/threads/${t.thread_id}/?limit=60`)).thread;
      } catch (e) {}
    }
    const out = [], seen = new Set();
    const add = (m, u) => { const pk = String(m.pk || String(m.id).split('_')[0]); if (seen.has(pk)) return; seen.add(pk); out.push({ ...item(m), pk, user: m.user || u || {}, code: m.code || '' }); };
    const walk = (o, d) => {
      if (!o || typeof o !== 'object' || d > 25) return;
      if (Array.isArray(o)) return o.forEach((x) => walk(x, d + 1));
      if (o.carousel_media) { o.carousel_media.forEach((c) => add(c, o.user)); return; }
      if ((o.image_versions2 || o.video_versions) && (o.pk || o.id)) { add(o); return; }
      for (const k in o) walk(o[k], d + 1);
    };
    if (th) walk(th.items, 0);
    return out;
  }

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
    ar: {
      page: 'الصفحة', features: 'المزايا', mine: 'حسابي', dev: 'المطوّر',
      save: 'تحميل', saveCur: 'الحالية', saveAll: 'الكل', saveStory: 'تحميل القصة', saveReel: 'تحميل الريل', savePost: 'تحميل',
      copyUser: 'نسخ الاسم', copyName: 'الاسم الكامل', copyBio: 'نسخ البايو', copyLink: 'نسخ الرابط', copyCaption: 'نسخ الوصف', copyId: 'نسخ ID', hd: 'الصورة HD',
      stories: 'القصص', highlights: 'المميزة', noStories: 'لا توجد قصص حالياً', open: 'عرض', copied: 'تم النسخ ✓',
      downloading: 'جارٍ التحميل…', saved: 'تم الحفظ ✓', tapToSave: 'جاهز للحفظ', openedOriginal: 'فُتح الأصل — اضغط مطولاً واختر حفظ',
      ghostStories: 'مشاهدة القصص بشكل خفي', ghostDm: 'قراءة الرسائل بشكل خفي', ghostTyping: 'إخفاء "يكتب الآن…"', ghostNote: 'لن يظهر لهم أنك شاهدت',
      linkPh: 'الصق رابط منشور / ريلز / ستوري', go: 'جلب', nothing: 'افتح منشوراً أو ريلز أو ستوري أو بروفايل لتظهر أدواته هنا',
      lang: 'اللغة', theme: 'سمة اللوحة', light: 'فاتح', dark: 'داكن', auto: 'تلقائي', accent: 'لون الأدوات',
      profileTheme: 'لون صفحة بروفايلي', profileThemeNote: 'يظهر على صفحتك أنت فقط — صفحات الآخرين تبقى كما هي', none: 'بدون', custom: 'مخصص',
      amoled: 'خلفية سوداء AMOLED', feedButtons: 'زر تحميل على كل منشور', ctxBar: 'شريط أزرار سريع (قصص / ريلز / بروفايل)',
      hideAds: 'إخفاء المنشورات الممولة', speed: 'سرعة الفيديو', devMode: 'وضع المطوّر (تسجيل الطلبات)',
      customBlock: 'حظر طلبات إضافية (Regex)', blocked: 'طلبات محظورة', reqLog: 'سجل الطلبات', clear: 'مسح', exportS: 'نسخ الإعدادات', reset: 'إعادة الضبط',
      error: 'خطأ', loading: 'جارٍ التحميل…', private: 'حساب خاص لا تتابعه', followers: 'متابِع', following: 'يتابع', posts: 'منشور',
      privacy: 'الخصوصية', downloads: 'التحميل', feed: 'الصفحة الرئيسية', look: 'المظهر', resetFab: 'إرجاع الزر العائم لمكانه', fabHint: 'اسحب الزر العائم لأي مكان',
      tools: 'أدوات الحساب', unf: 'من لا يتابعك', fans: 'تتابعهم ولا تتابعهم', scan: 'فحص', scanning: 'جارٍ الفحص…', scanNote: 'يجلب قوائم المتابعين ببطء لتجنّب الحظر المؤقت',
      notMine: 'افتح صفحة بروفايلك مرة ليتعرّف عليك Glimpse', me: 'حسابي', items: 'عنصر', choose: 'اختر ما تريد تحميله',
      chatMedia: 'وسائط المحادثة', hidden: 'خفي', visible: 'ظاهر', storiesG: 'مشاهدة القصص', dmG: 'قراءة الرسائل',
      gOnNote: 'لن يعرفوا أنك شاهدت', gOffNote: 'سيظهر لهم أنك شاهدت', noMedia: 'لم أجد الفيديو — شغّله ثانية ثم اضغط مرة أخرى', typing: 'الكتابة', noAds: 'بدون إعلانات',
    },
    en: {
      page: 'Page', features: 'Features', mine: 'My account', dev: 'Developer',
      save: 'Download', saveCur: 'Current', saveAll: 'All', saveStory: 'Save story', saveReel: 'Save reel', savePost: 'Download',
      copyUser: 'Copy username', copyName: 'Full name', copyBio: 'Copy bio', copyLink: 'Copy link', copyCaption: 'Copy caption', copyId: 'Copy ID', hd: 'HD picture',
      stories: 'Stories', highlights: 'Highlights', noStories: 'No active stories', open: 'View', copied: 'Copied ✓',
      downloading: 'Downloading…', saved: 'Saved ✓', tapToSave: 'Ready to save', openedOriginal: 'Original opened — long-press → Save',
      ghostStories: 'Watch stories invisibly', ghostDm: 'Read DMs invisibly', ghostTyping: 'Hide "typing…"', ghostNote: 'They won\'t see you viewed',
      linkPh: 'Paste a post / reel / story link', go: 'Fetch', nothing: 'Open a post, reel, story or profile to see its tools here',
      lang: 'Language', theme: 'Panel theme', light: 'Light', dark: 'Dark', auto: 'Auto', accent: 'Tools color',
      profileTheme: 'My profile color', profileThemeNote: 'Only on your own profile — other profiles stay untouched', none: 'None', custom: 'Custom',
      amoled: 'AMOLED black background', feedButtons: 'Download button on every post', ctxBar: 'Quick button bar (stories / reels / profile)',
      hideAds: 'Hide sponsored posts', speed: 'Video speed', devMode: 'Developer mode (log requests)',
      customBlock: 'Block extra requests (Regex)', blocked: 'Blocked requests', reqLog: 'Request log', clear: 'Clear', exportS: 'Copy settings', reset: 'Reset',
      error: 'Error', loading: 'Loading…', private: 'Private account you don\'t follow', followers: 'followers', following: 'following', posts: 'posts',
      privacy: 'Privacy', downloads: 'Downloads', feed: 'Feed', look: 'Appearance', resetFab: 'Reset floating button position', fabHint: 'Drag the floating button anywhere',
      tools: 'Account tools', unf: 'Not following you back', fans: 'Fans you don\'t follow', scan: 'Scan', scanning: 'Scanning…', scanNote: 'Fetches lists slowly to avoid temporary blocks',
      notMine: 'Open your own profile once so Glimpse recognises you', me: 'Me', items: 'items', choose: 'Choose what to download',
      chatMedia: 'Chat media', hidden: 'Hidden', visible: 'Visible', storiesG: 'Story views', dmG: 'DM read receipts',
      gOnNote: 'They won\'t know you viewed', gOffNote: 'They will see you viewed', noMedia: 'Video not found — play it again and retry', typing: 'Typing', noAds: 'No ads',
    },
  };
  const T = (k) => (TXT[S.lang] || TXT.en)[k] || k;

  /* ====================================================================
   * 6. MY PROFILE THEME + PAGE CSS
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
  const themeCss = (k = S.profileTheme) => (k === 'custom' ? [`linear-gradient(${S.angle}deg,${S.c1},${S.c2})`, lum(S.c1) + lum(S.c2) > 1 ? '#161616' : '#ffffff'] : THEMES[k]);

  // who am I? — ds_user_id cookie is my numeric id; username learned when I open my own profile
  const myId = () => cookie('ds_user_id') || S.myId;
  function isMyProfile() {
    const c = ctx();
    if (c.type !== 'profile') return false;
    if (S.myUser && c.user.toLowerCase() === S.myUser.toLowerCase()) return true;
    const u = userCache[c.user];
    return !!(u && myId() && String(u.id) === String(myId()));
  }

  let pageStyle;
  function applyPageCss() {
    if (!pageStyle || !pageStyle.isConnected) { pageStyle = document.createElement('style'); pageStyle.id = 'glimpse-page'; (document.head || document.documentElement).append(pageStyle); }
    const th = isMyProfile() ? themeCss() : null;
    pageStyle.textContent = `
      ${th ? `main { background:${th[0]} fixed !important; background-size:200% 200% !important; animation:glsheen 14s ease infinite }
        main, main span, main h1, main h2, main div:not([role=button]):not(button *) { color:${th[1]} }
        main header { background:rgba(255,255,255,.14) !important; backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px);
          border-radius:22px !important; padding:18px 14px !important; margin:12px 10px 14px !important; box-shadow:0 10px 30px rgba(0,0,0,.18) !important; position:relative; overflow:hidden }
        main header::after { content:""; position:absolute; inset:0; pointer-events:none; background:linear-gradient(115deg,transparent 30%,rgba(255,255,255,.35) 48%,transparent 62%); animation:glshine 6s ease-in-out infinite }
        @keyframes glshine { 0%,60% { transform:translateX(-100%) } 100% { transform:translateX(100%) } }
        @keyframes glsheen { 50% { background-position:100% 100% } }` : ''}
      ${S.amoled ? `html, body, main, nav, section, div[role=main], div[role=dialog] > div { background-color:#000 !important }
        :root, .__ig-dark-mode { --ig-primary-background:0,0,0 !important; --ig-secondary-background:10,10,10 !important; --ig-elevated-background:12,12,12 !important }` : ''}
      .gl-feedbtn { position:absolute; z-index:5; top:10px; inset-inline-start:10px; height:34px; min-width:34px; padding:0 9px; border-radius:99px; border:0;
        background:rgba(0,0,0,.58); color:#fff; display:flex; align-items:center; gap:4px; font:600 12px -apple-system,sans-serif; cursor:pointer; backdrop-filter:blur(6px) }
      .gl-feedbtn:active { transform:scale(.92) }
      .gl-vbtn { z-index:2147480000; top:12px; inset-inline-start:12px; pointer-events:auto }
      .gl-hidden-ad { display:none !important }`;
  }

  /* ====================================================================
   * 7. UI (Shadow DOM)
   * ==================================================================== */
  const ICON = {
    logo: '<circle cx="12" cy="12" r="9.2"/><path d="M12 2.8c2.4 2.5 3.6 5.6 3.6 9.2M21.2 12c-2.5 2.4-5.6 3.6-9.2 3.6M12 21.2c-2.4-2.5-3.6-5.6-3.6-9.2M2.8 12c2.5-2.4 5.6-3.6 9.2-3.6"/>',
    dl: '<path d="M12 3v12m0 0-4.5-4.5M12 15l4.5-4.5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
    copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>', ghost: '<path d="M5 21V10a7 7 0 0 1 14 0v11l-2.5-2-2.3 2-2.2-2-2.2 2-2.3-2z"/><circle cx="9.5" cy="10.5" r="1" fill="currentColor"/><circle cx="14.5" cy="10.5" r="1" fill="currentColor"/>',
    link: '<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
    expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', play: '<path d="M7 4v16l13-8z" fill="currentColor"/>',
    layers: '<rect x="7" y="7" width="14" height="14" rx="2"/><path d="M17 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h2"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>', more: '<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>',
    text: '<path d="M4 6h16M4 12h16M4 18h10"/>', eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>', id: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9h4M7 13h6"/>',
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
  input:focus { border-color:var(--acc) }

  /* floating button (draggable) */
  .fab { position:fixed; z-index:2147483000; width:52px; height:52px; border-radius:50%; background:linear-gradient(135deg,var(--acc),#ff5fa2); color:#fff;
    display:grid; place-items:center; box-shadow:0 8px 24px rgba(0,0,0,.32); touch-action:none; user-select:none; -webkit-user-select:none; transition:transform .15s, left .25s, top .25s }
  .fab.drag { transition:none; transform:scale(1.12); box-shadow:0 14px 34px rgba(0,0,0,.4) }
  .fab .dot { position:absolute; top:1px; right:1px; width:16px; height:16px; border-radius:50%; background:#22c55e; border:2px solid #fff; display:grid; place-items:center }

  /* quick context bar */
  .bar { position:fixed; z-index:2147482999; left:50%; transform:translateX(-50%); display:flex; gap:6px; padding:5px; border-radius:99px;
    background:rgba(20,20,24,.72); backdrop-filter:blur(14px) saturate(160%); -webkit-backdrop-filter:blur(14px) saturate(160%); box-shadow:0 8px 28px rgba(0,0,0,.3);
    max-width:calc(100vw - 20px); overflow-x:auto; scrollbar-width:none; animation:bi .25s cubic-bezier(.2,.9,.3,1.2) }
  .bar::-webkit-scrollbar { display:none }
  @keyframes bi { from { opacity:0; transform:translate(-50%,8px) } }
  .bar button { display:flex; align-items:center; gap:5px; padding:8px 12px; border-radius:99px; color:#fff; font-size:13px; font-weight:700; white-space:nowrap }
  .bar button.p { background:var(--acc) } .bar button:active { transform:scale(.94) }
  .bar button.g { background:rgba(255,255,255,.14) }
  .bar button.gh { background:rgba(255,255,255,.14); color:#fca5a5 } .bar button.gh.on { background:rgba(34,197,94,.25); color:#86efac }
  .ghosts { flex:none; display:grid; grid-template-columns:1fr 1fr; gap:8px; padding:0 16px 8px }
  .gt { display:flex; flex-direction:column; align-items:flex-start; gap:3px; padding:12px 13px; border-radius:18px; background:var(--s2); text-align:start; border:2px solid transparent; transition:.2s }
  .gt .top { display:flex; width:100%; align-items:center; gap:6px; font-weight:800; font-size:14px }
  .gt .st { margin-inline-start:auto; font-size:11.5px; padding:3px 8px; border-radius:99px; background:rgba(239,68,68,.15); color:#ef4444 }
  .gt.on { border-color:#22c55e; background:color-mix(in srgb,#22c55e 12%,var(--s2)) } .gt.on .st { background:#22c55e; color:#fff }
  .gt small { color:var(--mu); font-size:11.5px }

  .wrap { position:fixed; inset:0; z-index:2147483001; background:rgba(0,0,0,.45); display:flex; align-items:flex-end; justify-content:center; animation:f .2s }
  @keyframes f { from { opacity:0 } } @keyframes u { from { transform:translateY(100%) } }
  .panel { width:100%; max-width:520px; max-height:88vh; display:flex; flex-direction:column; background:var(--bg); border-radius:26px 26px 0 0; animation:u .28s cubic-bezier(.2,.9,.3,1.1); padding-bottom:env(safe-area-inset-bottom) }
  @media (min-width:700px) { .wrap { align-items:center } .panel { border-radius:26px } }
  .grip { flex:none; width:40px; height:5px; border-radius:3px; background:var(--ln); margin:8px auto 2px }
  .head { flex:none; display:flex; align-items:center; gap:10px; padding:8px 16px 10px }
  .brand { display:flex; align-items:center; gap:8px; font-weight:800; font-size:19px } .brand span { color:var(--acc); display:flex }
  .sp { flex:1 } .ib { width:34px; height:34px; border-radius:50%; background:var(--s2); display:grid; place-items:center }
  .chips { flex:none; display:flex; gap:6px; padding:0 16px 10px; overflow-x:auto; scrollbar-width:none }
  .chip { display:flex; align-items:center; gap:5px; padding:7px 11px; border-radius:99px; background:var(--s2); color:var(--mu); font-size:12.5px; font-weight:700; white-space:nowrap }
  .chip.on { background:color-mix(in srgb,#22c55e 18%,transparent); color:#16a34a }
  .root.dark .chip.on { color:#4ade80 }
  .tabs { flex:none; display:flex; gap:4px; margin:0 14px 8px; padding:4px; background:var(--s2); border-radius:14px }
  .tabs button { flex:1; padding:9px 6px; border-radius:10px; font-size:13px; font-weight:700; color:var(--mu); white-space:nowrap; display:flex; flex-direction:column; align-items:center; gap:2px }
  .tabs button.on { background:var(--bg); color:var(--tx); box-shadow:0 1px 4px rgba(0,0,0,.12) }
  .body { overflow-y:auto; padding:6px 16px 20px; display:flex; flex-direction:column; gap:12px }
  .btn { display:inline-flex; align-items:center; justify-content:center; gap:6px; padding:11px 14px; border-radius:13px; background:var(--acc); color:#fff; font-weight:700; font-size:14px }
  .btn.g { background:var(--s2); color:var(--tx) } .btn:active { transform:scale(.97) } .btn.sm { padding:8px 11px; font-size:12.5px }
  .row { display:flex; gap:8px; align-items:center; flex-wrap:wrap } .row > .btn { flex:1 }
  .sec { background:var(--s2); border-radius:18px; padding:4px 14px }
  .sec-t { font-size:12px; font-weight:800; letter-spacing:.04em; color:var(--mu); margin:6px 4px -4px; text-transform:uppercase }
  .muted { color:var(--mu); font-size:13px } .center { text-align:center }
  .user { display:flex; gap:12px; align-items:center } .user img { width:60px; height:60px; border-radius:50%; object-fit:cover; background:var(--ln) }
  .user b { font-size:16px } .bio { white-space:pre-wrap; font-size:14px; margin:0; word-break:break-word }
  .stats { display:flex; gap:14px; font-size:13px } .stats b { font-size:15px }
  .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(92px,1fr)); gap:8px }
  .th { position:relative; aspect-ratio:9/16; border-radius:12px; overflow:hidden; background:var(--ln); border:3px solid transparent }
  .th.sq { aspect-ratio:1 } .th.cur { border-color:var(--acc) } .th img { width:100%; height:100%; object-fit:cover }
  .th .pl { position:absolute; top:6px; left:6px; color:#fff; filter:drop-shadow(0 1px 2px #000) }
  .th .n { position:absolute; top:6px; right:6px; color:#fff; font-size:11px; font-weight:800; background:rgba(0,0,0,.5); border-radius:99px; padding:1px 7px }
  .th .sv { position:absolute; bottom:6px; right:6px; width:32px; height:32px; border-radius:50%; background:rgba(0,0,0,.58); color:#fff; display:grid; place-items:center }
  .hl { display:flex; gap:12px; overflow-x:auto; padding-bottom:4px }
  .hl button { display:flex; flex-direction:column; align-items:center; gap:4px; width:66px; flex:none; font-size:11.5px }
  .hl img { width:60px; height:60px; border-radius:50%; object-fit:cover; border:2px solid var(--ln); background:var(--ln) }
  .hl span { max-width:66px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
  h3 { margin:4px 0 0; font-size:15px }
  .set { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:13px 0; border-bottom:1px solid var(--ln); font-size:14.5px }
  .set:last-child { border:0 } .set.col { flex-direction:column; align-items:stretch }
  .sw { appearance:none; -webkit-appearance:none; width:48px; height:28px; border-radius:99px; background:var(--ln); position:relative; flex:none; cursor:pointer; padding:0; border:0; transition:.25s }
  .sw::after { content:""; position:absolute; top:3px; left:3px; width:22px; height:22px; border-radius:50%; background:#fff; box-shadow:0 2px 5px rgba(0,0,0,.25); transition:.25s }
  .sw:checked { background:var(--acc) } .sw:checked::after { left:23px }
  .seg { display:flex; gap:4px; padding:3px; background:var(--bg); border-radius:12px }
  .seg button { flex:1; padding:7px; border-radius:9px; font-size:13px; font-weight:700; color:var(--mu) } .seg button.on { background:var(--acc); color:#fff }
  .themes { display:grid; grid-template-columns:repeat(auto-fill,minmax(70px,1fr)); gap:8px }
  .themes button { display:flex; flex-direction:column; gap:4px; align-items:center; font-size:11.5px; padding:4px; border-radius:12px; border:2px solid transparent }
  .themes button.on { border-color:var(--acc) } .themes i { width:100%; aspect-ratio:1.5; border-radius:9px; box-shadow:inset 0 0 0 1px rgba(0,0,0,.1) }
  .accs { display:flex; gap:8px; flex-wrap:wrap; align-items:center } .accs button { width:30px; height:30px; border-radius:50%; border:3px solid var(--bg); box-shadow:0 0 0 1px var(--ln) }
  .accs button.on { box-shadow:0 0 0 2px var(--tx) }
  input[type=color] { width:44px; height:32px; padding:0; border:0; background:none } input[type=range] { accent-color:var(--acc) }
  .preview { border-radius:16px; padding:14px; display:flex; gap:10px; align-items:center; font-weight:800 }
  .preview i { width:40px; height:40px; border-radius:50%; background:rgba(255,255,255,.35) }
  .log { font:11.5px ui-monospace,Menlo,monospace; direction:ltr; text-align:left; max-height:300px; overflow:auto; background:var(--s2); border-radius:12px; padding:8px }
  .log div { padding:4px 0; border-bottom:1px solid var(--ln); word-break:break-all } .log .B { color:#ef4444; font-weight:700 }
  .ulist { display:flex; flex-direction:column; max-height:360px; overflow-y:auto }
  .ulist a { display:flex; align-items:center; gap:10px; padding:8px 2px; color:inherit; text-decoration:none; border-bottom:1px solid var(--ln) }
  .ulist img { width:38px; height:38px; border-radius:50%; object-fit:cover; background:var(--ln) }
  .prog { height:6px; border-radius:3px; background:var(--ln); overflow:hidden } .prog i { display:block; height:100%; background:var(--acc); width:0; transition:width .3s }
  .toast { position:fixed; z-index:2147483003; top:calc(14px + env(safe-area-inset-top)); left:50%; transform:translateX(-50%); background:#111; color:#fff;
    padding:10px 16px; border-radius:99px; font-size:14px; font-weight:600; box-shadow:0 8px 30px rgba(0,0,0,.3); display:flex; gap:10px; align-items:center; animation:f .2s; max-width:92vw }
  .toast button { background:var(--acc); color:#fff; padding:6px 14px; border-radius:99px; font-weight:800 }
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
  function isDark() {
    if (S.theme !== 'auto') return S.theme === 'dark';
    try { const c = getComputedStyle(document.body).backgroundColor.match(/\d+/g); if (c && c.length >= 3 && !(c[3] === '0')) return c.slice(0, 3).every((n) => +n < 80); } catch (e) {}
    return matchMedia('(prefers-color-scheme: dark)').matches;
  }
  function renderAll() {
    if (!root) return;
    root.className = 'root' + (isDark() ? ' dark' : '');
    root.style.setProperty('--acc', S.accent);
    root.dir = S.lang === 'ar' ? 'rtl' : 'ltr';
    renderFab();
    renderBar();
    if (panelOpen) drawPanel();
  }

  /* ---------- draggable floating button ---------- */
  function fabPos() {
    const W = innerWidth, H = innerHeight, sz = 52;
    const x = S.fabX == null ? W - sz - 14 : Math.min(Math.max(8, S.fabX * W), W - sz - 8);
    const y = S.fabY == null ? H - sz - 150 : Math.min(Math.max(8, S.fabY * H), H - sz - 8);
    return [x, y];
  }
  function renderFab() {
    let fab = root.querySelector('.fab');
    if (!fab) {
      fab = document.createElement('button'); fab.className = 'fab'; fab.title = 'Glimpse';
      root.append(fab);
      let sx, sy, ox, oy, moved = false, down = false;
      fab.addEventListener('pointerdown', (e) => { down = true; moved = false; sx = e.clientX; sy = e.clientY; [ox, oy] = fabPos(); fab.setPointerCapture(e.pointerId); });
      fab.addEventListener('pointermove', (e) => {
        if (!down) return;
        const dx = e.clientX - sx, dy = e.clientY - sy;
        if (!moved && Math.hypot(dx, dy) < 8) return;
        moved = true; fab.classList.add('drag');
        fab.style.left = ox + dx + 'px'; fab.style.top = oy + dy + 'px';
      });
      const end = (e) => {
        if (!down) return; down = false; fab.classList.remove('drag');
        if (!moved) { panelOpen ? closePanel() : openPanel(); return; }
        const r = fab.getBoundingClientRect();
        // snap to the nearest side edge
        const snapX = r.left + r.width / 2 < innerWidth / 2 ? 10 : innerWidth - r.width - 10;
        S.fabX = snapX / innerWidth; S.fabY = r.top / innerHeight; save(); renderFab();
      };
      fab.addEventListener('pointerup', end); fab.addEventListener('pointercancel', end);
      addEventListener('resize', () => renderFab());
    }
    const [x, y] = fabPos();
    fab.style.left = x + 'px'; fab.style.top = y + 'px';
    fab.innerHTML = svg('logo', 27) + (S.ghostStories || S.ghostDm ? `<span class="dot">${svg('ghost', 9)}</span>` : '');
  }

  function toast(msg, act) {
    if (!root) return;
    root.querySelectorAll('.toast').forEach((t) => t.remove());
    const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
    if (act) { const b = document.createElement('button'); b.textContent = act.action; b.onclick = () => { act.run(); t.remove(); }; t.append(b); }
    root.append(t); setTimeout(() => t.remove(), act ? 8000 : 2400);
  }

  /* -------------------- page context -------------------- */
  const RESERVED = new Set(['explore', 'direct', 'reels', 'accounts', 'stories', 'p', 'reel', 'tv', 'about', 'legal', 'developer', 'web', 'emails', 'challenge', 'api', 'graphql', 'session', 'oauth', 'privacy', 'press', 'notifications', 'create', 'your_activity']);
  function ctx() {
    const p = location.pathname.split('/').filter(Boolean);
    const idx = +(new URLSearchParams(location.search).get('img_index') || 1) - 1;
    if (p[0] === 'direct' && p[1] === 't' && p[2]) return { type: 'direct', id: p[2] };
    if ((p[0] === 'p' || p[0] === 'reel' || p[0] === 'reels' || p[0] === 'tv') && p[1] && p[1] !== 'audio') return { type: 'media', code: p[1], reel: p[0] !== 'p', idx };
    if ((p[1] === 'p' || p[1] === 'reel') && p[2]) return { type: 'media', code: p[2], reel: p[1] === 'reel', idx };
    if (p[0] === 'stories' && p[1] === 'highlights') return { type: 'highlight', id: p[2], pk: p[3] };
    if (p[0] === 'stories' && p[1]) return { type: 'story', user: p[1], pk: p[2] };
    if (p.length >= 1 && !RESERVED.has(p[0]) && /^[\w.]+$/.test(p[0]) && (p.length === 1 || ['tagged', 'reels', 'saved', 'followers', 'following'].includes(p[1]))) return { type: 'profile', user: p[0] };
    return { type: 'none' };
  }

  // data loaders for the current page (prefetched on navigation so taps feel instant)
  const memo = {};
  const cached = (key, fn, ttl = 60000) => {
    const m = memo[key];
    if (m && Date.now() - m.t < ttl) return m.p;
    const p = fn(); memo[key] = { t: Date.now(), p }; p.catch(() => delete memo[key]); return p;
  };
  const loadMedia = (code) => cached('m:' + code, () => mediaInfo(codeToPk(code)));
  const loadUser = (u) => cached('u:' + u, () => userByName(u), 300000).then((x) => { learnMe(x); return x; });
  const loadReel = (id) => cached('r:' + id, () => reelItems(id), 30000);
  async function loadStoryCtx(c) {
    if (c.type === 'highlight') {
      const id = 'highlight:' + c.id;
      let items = capturedReel(id);
      if (!items.length || (c.pk && !items.some((x) => x.pk === c.pk))) items = await loadReel(id);
      return { items, user: (items[0] || {}).user || {} };
    }
    let u;
    try { u = await loadUser(c.user); } catch (e) { const cap = capturedReel('', c.user); if (cap.length) return { items: cap, user: cap[0].user }; throw e; }
    const cap = capturedReel(u.id, c.user);
    if (cap.length && (!c.pk || cap.some((x) => x.pk === c.pk))) { loadReel(u.id).catch(() => {}); return { items: cap, user: u }; }
    return { items: await cached('r:' + u.id, () => reelItems(u.id, c.user), 30000), user: u };
  }
  // the story on screen right now, straight from what Instagram already loaded (no network → instant)
  function currentStory(c) {
    const r = c.pk && CAP.byPk.get(c.pk);
    return r ? { ...r.item, user: r.user } : null;
  }
  function learnMe(u) {
    if (u && myId() && String(u.id) === String(myId()) && S.myUser !== u.username) { S.myUser = u.username; S.myId = String(u.id); save(); applyPageCss(); }
  }

  /* ---------- quick bar ---------- */
  let barKey = '';
  function renderBar() {
    if (!root) return;
    const c = ctx();
    const key = location.pathname + location.search + S.lang + S.ctxBar + S.accent;
    if (key === barKey && root.querySelector('.bar')) return;
    barKey = key;
    root.querySelector('.bar')?.remove();
    if (!S.ctxBar || c.type === 'none') return;
    const bar = document.createElement('div'); bar.className = 'bar';
    const isStory = c.type === 'story' || c.type === 'highlight';
    bar.style.top = isStory ? '' : `calc(env(safe-area-inset-top) + 62px)`;
    bar.style.bottom = isStory ? `calc(env(safe-area-inset-bottom) + 84px)` : '';
    const ghostBtn = (k) => B(S[k] ? 'gh on' : 'gh', S[k] ? 'ghost' : 'eye', S[k] ? T('hidden') : T('visible'), () => { setS(k, !S[k]); toast((S[k] ? '👻 ' + T('gOnNote') : '👁 ' + T('gOffNote'))); });
    const B = (cls, ic, label, fn) => { const b = document.createElement('button'); b.className = cls; b.innerHTML = svg(ic, 16) + (label ? `<span>${esc(label)}</span>` : ''); b.onclick = (e) => { e.stopPropagation(); fn(); }; bar.append(b); };
    if (isStory) {
      loadStoryCtx(c).catch(() => {});
      B('p', 'dl', T('saveStory'), async () => {
        const now = currentStory(c);
        if (now) return saveItems([now], `${now.user.username || c.user || 'story'}_story_${now.pk}`);
        try {
          const { items, user } = await loadStoryCtx(c);
          const i = items.findIndex((x) => x.pk === c.pk || (c.pk && x.pk.startsWith(c.pk)));
          if (i < 0) return picker(items, user, -1, (user.username || 'story') + '_story', true);
          saveItems([items[i]], `${user.username}_story_${items[i].pk}`);
        } catch (e) { toast(e.message); }
      });
      B('g', 'layers', T('saveAll'), async () => { try { const { items, user } = await loadStoryCtx(c); picker(items, user, items.findIndex((x) => x.pk === c.pk), (user.username || 'story') + '_story', true); } catch (e) { toast(e.message); } });
      ghostBtn('ghostStories');
    } else if (c.type === 'direct') {
      B('p', 'dl', T('chatMedia'), () => chatMedia(c.id));
      ghostBtn('ghostDm');
    } else if (c.type === 'media') {
      loadMedia(c.code).catch(() => {});
      B('p', 'dl', c.reel ? T('saveReel') : (T('savePost') + ' · ' + T('saveCur')), async () => {
        try { const m = await loadMedia(c.code); const i = Math.min(c.idx, m.items.length - 1); saveItems([m.items[i]], `${m.user.username}_${m.code}_${i + 1}`); } catch (e) { toast(e.message); }
      });
      if (!c.reel) B('g', 'layers', T('saveAll'), async () => { try { const m = await loadMedia(c.code); m.items.length > 1 ? picker(m.items, m.user, c.idx, `${m.user.username}_${m.code}`) : saveItems(m.items, `${m.user.username}_${m.code}`); } catch (e) { toast(e.message); } });
      B('g', 'text', T('copyCaption'), async () => { try { const m = await loadMedia(c.code); copy(m.caption || ''); } catch (e) { toast(e.message); } });
      B('g', 'link', '', () => copy(location.origin + location.pathname));
    } else if (c.type === 'profile') {
      loadUser(c.user).then(applyPageCss).catch(() => {});
      const withU = (fn) => async () => { try { fn(await loadUser(c.user)); } catch (e) { toast(e.message); } };
      B('p', 'copy', T('copyUser'), () => copy(c.user));
      B('g', 'copy', T('copyName'), withU((u) => copy(u.full_name || u.username)));
      B('g', 'text', T('copyBio'), withU((u) => (u.bio ? copy(u.bio) : toast('—'))));
      B('g', 'expand', T('hd'), withU((u) => viewer([{ type: 'image', image: u.pic }], u, 0, u.username + '_avatar')));
      B('g', 'more', '', () => openPanel('page'));
    }
    root.append(bar);
  }

  /* ---------- chat media ---------- */
  let chatEnteredAt = Date.now();
  async function chatItems(id) {
    let items = [];
    try { items = await cached('t:' + id, () => threadMedia(id), 20000); } catch (e) {}
    // plus anything Instagram loaded while this chat was open (e.g. a reel you tapped)
    const seen = new Set(items.map((x) => x.pk));
    CAP.list.filter((r) => r.t >= chatEnteredAt && !r.story).reverse().forEach((r) => (r.items || [r.item]).forEach((x) => { if (!seen.has(x.pk)) { seen.add(x.pk); items.push({ ...x, user: r.user, code: r.code }); } }));
    return items;
  }
  async function chatMedia(id) {
    toast(T('loading'));
    const items = await chatItems(id);
    if (!items.length) return toast(T('noMedia'));
    picker(items, {}, -1, 'chat', false);
  }

  /* ---------- download any video on screen (reels opened from chats, explore, etc.) ---------- */
  async function resolveVideo(v) {
    const src = v.currentSrc || v.src || '';
    const byFile = (u) => { const f = fileKey(u); return f && CAP.byFile.get(f); };
    let r = (/^https:/.test(src) && byFile(src)) || byFile(v.poster);
    if (r) return { media: recMedia(r), idx: 0 };
    let el = v.parentElement;
    for (let i = 0; i < 7 && el; i++, el = el.parentElement) {
      const a = el.querySelector('a[href*="/reel/"], a[href*="/p/"]');
      if (a) { const m = a.getAttribute('href').match(/\/(?:p|reel)\/([^/?#]+)/); if (m) return { media: await loadMedia(m[1]) }; }
    }
    const c = ctx();
    if (c.type === 'media') return { media: await loadMedia(c.code) };
    if (/^https:/.test(src)) return { media: { code: 'video', user: {}, items: [{ type: 'video', video: src, image: v.poster }] } };
    r = [...CAP.list].reverse().find((x) => x.item.video && !x.story && Date.now() - x.t < 180000);
    if (r) return { media: recMedia(r) };
    return null;
  }
  function decorateVideos() {
    const c = ctx();
    document.querySelectorAll('video').forEach((v) => {
      const box = v.parentElement;
      if (!box || v.closest('article') || c.type === 'story' || c.type === 'highlight') { box && box.querySelector(':scope > .gl-vbtn')?.remove(); return; }
      const rc = v.getBoundingClientRect();
      if (rc.width < 140 || rc.height < 140 || !S.feedButtons) { box.querySelector(':scope > .gl-vbtn')?.remove(); return; }
      if (box.querySelector(':scope > .gl-vbtn')) return;
      if (getComputedStyle(box).position === 'static') box.style.position = 'relative';
      const b = document.createElement('button');
      b.className = 'gl-feedbtn gl-vbtn'; b.innerHTML = svg('dl', 17);
      ['pointerdown', 'mousedown', 'touchstart'].forEach((ev) => b.addEventListener(ev, (e) => e.stopPropagation(), true));
      b.addEventListener('click', async (e) => {
        e.preventDefault(); e.stopPropagation();
        try {
          const res = await resolveVideo(v);
          if (!res) return toast(T('noMedia'));
          const m = res.media;
          if (m.items.length > 1) picker(m.items, m.user, -1, `${m.user.username || 'ig'}_${m.code}`);
          else saveItems(m.items, `${m.user.username || 'ig'}_${m.code || 'video'}`);
        } catch (er) { toast(er.message); }
      }, true);
      box.append(b);
    });
  }

  /* ---------- picker: choose current / all ---------- */
  function picker(items, user, cur, base, isStory) {
    const v = document.createElement('div'); v.className = 'wrap';
    v.addEventListener('click', (e) => e.target === v && v.remove());
    v.innerHTML = `<div class="panel"><div class="grip"></div><div class="head"><b>${T('choose')}</b><span class="sp"></span><span class="muted">${items.length} ${T('items')}</span>
      <button class="ib" data-x>${svg('x', 18)}</button></div><div class="body">
      <div class="grid">${items.map((it, i) => `<div class="th ${isStory ? '' : 'sq'} ${i === cur ? 'cur' : ''}"><img src="${esc(it.image)}" referrerpolicy="no-referrer" data-v="${i}">
        ${it.type === 'video' ? `<span class="pl">${svg('play', 15)}</span>` : ''}<span class="n">${i + 1}</span><button class="sv" data-i="${i}">${svg('dl', 16)}</button></div>`).join('')}</div>
      <div class="row">${cur >= 0 ? `<button class="btn" data-cur>${svg('dl', 18)} ${T('saveCur')} (${cur + 1})</button>` : ''}<button class="btn ${cur >= 0 ? 'g' : ''}" data-all>${svg('layers', 18)} ${T('saveAll')} (${items.length})</button></div>
      </div></div>`;
    v.querySelector('[data-x]').onclick = () => v.remove();
    v.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => saveItems([items[+b.dataset.i]], base + '_' + (+b.dataset.i + 1))));
    v.querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => viewer(items, user, +b.dataset.v, base)));
    v.querySelector('[data-all]').onclick = () => saveItems(items, base);
    const c = v.querySelector('[data-cur]'); if (c) c.onclick = () => saveItems([items[cur]], base + '_' + (cur + 1));
    root.append(v);
  }

  /* ---------- panel ---------- */
  function openPanel(which) { panelOpen = true; if (which) tab = which; drawPanel(); }
  function closePanel() { panelOpen = false; root.querySelector('.wrap.main')?.remove(); }
  function drawPanel() {
    let w = root.querySelector('.wrap.main');
    if (!w) { w = document.createElement('div'); w.className = 'wrap main'; w.addEventListener('click', (e) => e.target === w && closePanel()); root.append(w); }
    const chip = (k, ic, label) => `<button class="chip ${S[k] ? 'on' : ''}" data-chip="${k}">${svg(ic, 14)} ${label}</button>`;
    const tabs = [['page', 'expand'], ['features', 'ghost'], ['mine', 'user'], ['dev', 'text']];
    const gtile = (k, ic, label) => `<button class="gt ${S[k] ? 'on' : ''}" data-chip="${k}"><span class="top">${svg(ic, 18)} ${label}<span class="st">${S[k] ? T('hidden') : T('visible')}</span></span><small>${S[k] ? T('gOnNote') : T('gOffNote')}</small></button>`;
    w.innerHTML = `<div class="panel"><div class="grip"></div>
      <div class="head"><div class="brand"><span>${svg('logo', 24)}</span>Glimpse</div><span class="sp"></span><button class="ib" data-x>${svg('x', 18)}</button></div>
      <div class="ghosts">${gtile('ghostStories', 'ghost', T('storiesG'))}${gtile('ghostDm', 'chat', T('dmG'))}</div>
      <div class="chips">${chip('ghostTyping', 'text', T('typing'))}${chip('hideAds', 'x', T('noAds'))}${chip('feedButtons', 'dl', S.lang === 'ar' ? 'أزرار التحميل' : 'Buttons')}</div>
      <div class="tabs">${tabs.map(([k, ic]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${svg(ic, 18)}${T(k)}</button>`).join('')}</div>
      <div class="body"></div></div>`;
    w.querySelector('[data-x]').onclick = closePanel;
    w.querySelectorAll('[data-chip]').forEach((b) => (b.onclick = () => { setS(b.dataset.chip, !S[b.dataset.chip]); navigator.vibrate && navigator.vibrate(10); }));
    w.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; drawPanel(); }));
    ({ page: tabPage, features: tabFeatures, mine: tabMine, dev: tabDev })[tab](w.querySelector('.body'));
  }

  const loading = (el) => (el.innerHTML = `<p class="muted center">${T('loading')}</p>`);
  const fail = (el, e) => (el.innerHTML = `<p class="muted center">${T('error')}: ${esc(e.message)}</p>`);

  async function tabPage(body) {
    const c = ctx();
    const linkBox = `<form class="row" data-l><input name="u" placeholder="${T('linkPh')}" autocapitalize="none" dir="ltr"><button class="btn" style="flex:none">${T('go')}</button></form><div data-out></div>`;
    body.innerHTML = `<div data-ctx></div>${linkBox}`;
    const el = body.querySelector('[data-ctx]'), out = body.querySelector('[data-out]');
    body.querySelector('[data-l]').onsubmit = async (e) => {
      e.preventDefault();
      const m = e.target.u.value.trim().match(/instagram\.com\/(?:[\w.]+\/)?(p|reel|reels|tv|stories)\/([^/?#]+)(?:\/(\d+))?/);
      if (!m) return toast('Link?');
      loading(out);
      try {
        if (m[1] === 'stories') { const u = await loadUser(m[2]); renderStories(out, await loadReel(u.id), u, m[3]); }
        else renderMedia(out, await loadMedia(m[2]), 0);
      } catch (er) { fail(out, er); }
    };
    if (c.type === 'none') { el.innerHTML = `<p class="muted center">${T('nothing')}</p>`; return; }
    loading(el);
    try {
      if (c.type === 'media') return renderMedia(el, await loadMedia(c.code), c.idx);
      if (c.type === 'profile') return renderProfile(el, c.user);
      if (c.type === 'direct') { const items = await chatItems(c.id); return items.length ? renderStories(el, items, { username: 'chat' }) : (el.innerHTML = `<p class="muted center">${T('noMedia')}</p>`); }
      const { items, user } = await loadStoryCtx(c);
      renderStories(el, items, user, c.pk);
    } catch (e) { fail(el, e); }
  }

  function renderMedia(el, m, cur = 0) {
    cur = Math.min(Math.max(0, cur), m.items.length - 1);
    const base = `${m.user.username}_${m.code}`;
    el.innerHTML = `<div class="user"><b>@${esc(m.user.username)}</b></div>
      <div class="grid">${m.items.map((it, i) => `<div class="th sq ${m.items.length > 1 && i === cur ? 'cur' : ''}"><img src="${esc(it.image)}" referrerpolicy="no-referrer" data-v="${i}">${it.type === 'video' ? `<span class="pl">${svg('play', 15)}</span>` : ''}
        ${m.items.length > 1 ? `<span class="n">${i + 1}</span>` : ''}<button class="sv" data-i="${i}">${svg('dl', 16)}</button></div>`).join('')}</div>
      <div class="row">${m.items.length > 1 ? `<button class="btn" data-cur>${svg('dl', 18)} ${T('saveCur')} (${cur + 1})</button><button class="btn g" data-all>${svg('layers', 18)} ${T('saveAll')} (${m.items.length})</button>` : `<button class="btn" data-all>${svg('dl', 18)} ${T('save')}</button>`}</div>
      <div class="row"><button class="btn g sm" data-link>${svg('link', 15)} ${T('copyLink')}</button>${m.caption ? `<button class="btn g sm" data-cap>${svg('text', 15)} ${T('copyCaption')}</button>` : ''}</div>
      ${m.caption ? `<div class="sec"><p class="bio" style="padding:10px 0">${esc(m.caption)}</p></div>` : ''}`;
    el.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => saveItems([m.items[+b.dataset.i]], base + '_' + (+b.dataset.i + 1))));
    el.querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => viewer(m.items, m.user, +b.dataset.v, base)));
    el.querySelector('[data-all]').onclick = () => saveItems(m.items, base);
    const c = el.querySelector('[data-cur]'); if (c) c.onclick = () => saveItems([m.items[cur]], base + '_' + (cur + 1));
    el.querySelector('[data-link]').onclick = () => copy(`https://www.instagram.com/p/${m.code}/`);
    const cp = el.querySelector('[data-cap]'); if (cp) cp.onclick = () => copy(m.caption);
  }

  async function renderProfile(el, username) {
    const u = await loadUser(username);
    el.innerHTML = `
      <div class="user"><img src="${esc(u.pic)}" referrerpolicy="no-referrer" data-hd><div><b>${esc(u.full_name || u.username)}</b><div class="muted">@${esc(u.username)}</div>
        <div class="stats"><span><b>${u.followers ?? '–'}</b> ${T('followers')}</span><span><b>${u.following ?? '–'}</b> ${T('following')}</span></div></div></div>
      ${u.bio ? `<div class="sec"><p class="bio" style="padding:10px 0">${esc(u.bio)}</p></div>` : ''}
      <div class="row"><button class="btn sm" data-c="user">${svg('copy', 15)} ${T('copyUser')}</button>
        ${u.full_name ? `<button class="btn g sm" data-c="name">${svg('copy', 15)} ${T('copyName')}</button>` : ''}
        ${u.bio ? `<button class="btn g sm" data-c="bio">${svg('text', 15)} ${T('copyBio')}</button>` : ''}
        <button class="btn g sm" data-c="id">${svg('id', 15)} ${T('copyId')}</button></div>
      <div class="row"><button class="btn g" data-a="hd">${svg('expand', 18)} ${T('hd')}</button><button class="btn g" data-a="hdsave">${svg('dl', 18)} ${T('save')}</button></div>
      <h3>${T('stories')}</h3><div data-s></div><h3>${T('highlights')}</h3><div class="hl" data-h></div>`;
    const cp = { user: u.username, name: u.full_name, bio: u.bio, id: String(u.id) };
    el.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => copy(cp[b.dataset.c])));
    el.querySelector('[data-a=hd]').onclick = el.querySelector('[data-hd]').onclick = () => viewer([{ type: 'image', image: u.pic }], u, 0, u.username + '_avatar');
    el.querySelector('[data-a=hdsave]').onclick = () => saveItems([{ image: u.pic }], u.username + '_avatar');
    const sEl = el.querySelector('[data-s]'), hEl = el.querySelector('[data-h]');
    loading(sEl);
    try { renderStories(sEl, await loadReel(u.id), u); } catch (e) { sEl.innerHTML = `<p class="muted">${u.private ? T('private') : esc(e.message)}</p>`; }
    try {
      const hs = await highlights(u.id);
      hEl.innerHTML = hs.map((h, i) => `<button data-h="${i}"><img src="${esc(h.cover)}" referrerpolicy="no-referrer"><span>${esc(h.title)}</span></button>`).join('') || `<p class="muted">—</p>`;
      hEl.querySelectorAll('[data-h]').forEach((b) => (b.onclick = async () => {
        const h = hs[+b.dataset.h]; toast(T('loading'));
        try { const items = await loadReel(h.id.startsWith('highlight:') ? h.id : 'highlight:' + h.id); picker(items, u, -1, u.username + '_' + h.title, true); } catch (e) { toast(e.message); }
      }));
    } catch (e) { hEl.innerHTML = ''; }
  }

  function renderStories(el, items, u, focusPk) {
    if (!items.length) { el.innerHTML = `<p class="muted">${T('noStories')}</p>`; return; }
    const fi = focusPk ? items.findIndex((x) => x.pk === focusPk || x.pk.startsWith(focusPk)) : -1;
    const base = (u.username || 'story') + '_story';
    el.innerHTML = `<div class="grid">${items.map((s, i) => `<div class="th ${i === fi ? 'cur' : ''}"><img src="${esc(s.image)}" referrerpolicy="no-referrer" data-v="${i}">${s.type === 'video' ? `<span class="pl">${svg('play', 15)}</span>` : ''}
        <span class="n">${i + 1}</span><button class="sv" data-i="${i}">${svg('dl', 16)}</button></div>`).join('')}</div>
      <div class="row">${fi >= 0 ? `<button class="btn" data-cur>${svg('dl', 18)} ${T('saveCur')} (${fi + 1})</button>` : ''}<button class="btn ${fi >= 0 ? 'g' : ''}" data-all>${svg('layers', 18)} ${T('saveAll')} (${items.length})</button></div>`;
    el.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => saveItems([items[+b.dataset.i]], base + '_' + items[+b.dataset.i].pk)));
    el.querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => viewer(items, u, +b.dataset.v, base)));
    el.querySelector('[data-all]').onclick = () => saveItems(items, base);
    const c = el.querySelector('[data-cur]'); if (c) c.onclick = () => saveItems([items[fi]], base + '_' + items[fi].pk);
  }

  const swRow = (k, label, note) => `<label class="set"><span>${label}${note ? `<div class="muted">${note}</div>` : ''}</span><input type="checkbox" class="sw" data-k="${k}" ${S[k] ? 'checked' : ''}></label>`;
  const segRow = (k, opts, num) => `<div class="seg">${opts.map(([v, l]) => `<button data-seg="${k}" data-v="${v}" data-num="${num ? 1 : ''}" class="${String(S[k]) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  function wire(body) {
    body.querySelectorAll('[data-k]').forEach((i) => (i.onchange = () => setS(i.dataset.k, i.checked)));
    body.querySelectorAll('[data-seg]').forEach((b) => (b.onclick = () => setS(b.dataset.seg, b.dataset.num ? +b.dataset.v : b.dataset.v)));
  }

  function tabFeatures(body) {
    const ACC = ['#7c5cff', '#ff3d7f', '#ff8a00', '#00b894', '#0984e3', '#d4af37', '#111111'];
    body.innerHTML = `
      <div class="sec-t">${T('privacy')}</div>
      <div class="sec">${swRow('ghostStories', '👻 ' + T('ghostStories'), T('ghostNote'))}${swRow('ghostDm', '💬 ' + T('ghostDm'), T('ghostNote'))}${swRow('ghostTyping', '⌨️ ' + T('ghostTyping'))}</div>
      <div class="sec-t">${T('downloads')}</div>
      <div class="sec">${swRow('ctxBar', '⚡ ' + T('ctxBar'))}${swRow('feedButtons', '⬇️ ' + T('feedButtons'))}</div>
      <div class="sec-t">${T('feed')}</div>
      <div class="sec">${swRow('hideAds', '🚫 ' + T('hideAds'))}
        <div class="set col"><span>⏩ ${T('speed')}</span>${segRow('speed', [[1, '1×'], [1.25, '1.25×'], [1.5, '1.5×'], [2, '2×']], true)}</div></div>
      <div class="sec-t">${T('look')}</div>
      <div class="sec">${swRow('amoled', '🌑 ' + T('amoled'))}
        <div class="set col"><span>${T('accent')}</span><div class="accs">${ACC.map((c) => `<button data-acc="${c}" class="${S.accent === c ? 'on' : ''}" style="background:${c}"></button>`).join('')}<input type="color" data-acc-custom value="${S.accent}"></div></div>
        <div class="set col"><span>${T('theme')}</span>${segRow('theme', [['auto', T('auto')], ['light', T('light')], ['dark', T('dark')]])}</div>
        <div class="set col"><span>${T('lang')}</span>${segRow('lang', [['ar', 'العربية'], ['en', 'English']])}</div>
        <div class="set"><span>${T('fabHint')}</span><button class="btn g sm" data-fab>${T('resetFab')}</button></div></div>
      <p class="muted center">Glimpse v1.2.1 — unofficial, not affiliated with Instagram/Meta</p>`;
    wire(body);
    body.querySelectorAll('[data-acc]').forEach((b) => (b.onclick = () => setS('accent', b.dataset.acc)));
    body.querySelector('[data-acc-custom]').onchange = (e) => setS('accent', e.target.value);
    body.querySelector('[data-fab]').onclick = () => { S.fabX = S.fabY = null; save(); renderFab(); };
  }

  function tabMine(body) {
    const prev = themeCss();
    body.innerHTML = `
      <div class="sec-t">${T('profileTheme')}</div>
      <div class="sec" style="padding:12px 14px">
        <p class="muted" style="margin:0 0 10px">${T('profileThemeNote')}</p>
        <div class="preview" style="background:${prev ? prev[0] : 'var(--bg)'};color:${prev ? prev[1] : 'inherit'}"><i></i>@${esc(S.myUser || T('me'))}</div>
        <div class="themes" style="margin-top:10px">${Object.keys(THEMES).map((k) => { const c = themeCss(k); return `<button data-th="${k}" class="${S.profileTheme === k ? 'on' : ''}"><i style="background:${c ? c[0] : 'var(--bg)'}"></i>${k === 'none' ? T('none') : k === 'custom' ? T('custom') : k}</button>`; }).join('')}</div>
        ${S.profileTheme === 'custom' ? `<div class="row" style="margin-top:10px"><input type="color" data-col="c1" value="${S.c1}"><input type="color" data-col="c2" value="${S.c2}"><input type="range" min="0" max="360" step="5" value="${S.angle}" data-ang style="flex:1"></div>` : ''}
        ${!S.myUser ? `<p class="muted">${T('notMine')}</p>` : `<div class="row" style="margin-top:10px"><button class="btn g sm" data-go>${svg('user', 15)} @${esc(S.myUser)}</button></div>`}
      </div>
      <div class="sec-t">${T('tools')}</div>
      <div class="sec" style="padding:12px 14px">
        <p class="muted" style="margin:0 0 10px">${T('scanNote')}</p>
        <div class="row"><button class="btn" data-scan="unf">${T('unf')}</button><button class="btn g" data-scan="fans">${T('fans')}</button></div>
        <div data-res style="margin-top:10px"></div>
      </div>`;
    body.querySelectorAll('[data-th]').forEach((b) => (b.onclick = () => setS('profileTheme', b.dataset.th)));
    body.querySelectorAll('[data-col]').forEach((i) => (i.onchange = () => setS(i.dataset.col, i.value)));
    const ang = body.querySelector('[data-ang]'); if (ang) ang.onchange = () => setS('angle', +ang.value);
    const go = body.querySelector('[data-go]'); if (go) go.onclick = () => { location.href = '/' + S.myUser + '/'; };
    body.querySelectorAll('[data-scan]').forEach((b) => (b.onclick = () => scanFollows(b.dataset.scan, body.querySelector('[data-res]'))));
  }

  /* ---------- who doesn't follow me back ---------- */
  let scanCache = null;
  async function fetchList(kind, uid, onProg) {
    const out = []; let max = '';
    for (let page = 0; page < 60; page++) {
      const d = await ig(`/api/v1/friendships/${uid}/${kind}/?count=200${max ? '&max_id=' + encodeURIComponent(max) : ''}`);
      out.push(...(d.users || []));
      onProg(out.length);
      max = d.next_max_id;
      if (!max) break;
      await new Promise((r) => setTimeout(r, 900 + Math.random() * 700));
    }
    return out;
  }
  async function scanFollows(mode, el) {
    const uid = myId();
    if (!uid) { el.innerHTML = `<p class="muted">${T('notMine')}</p>`; return; }
    el.innerHTML = `<p class="muted">${T('scanning')} <span data-n>0</span></p><div class="prog"><i></i></div>`;
    const n = el.querySelector('[data-n]'), bar = el.querySelector('.prog i');
    try {
      if (!scanCache || Date.now() - scanCache.t > 600000) {
        const following = await fetchList('following', uid, (c) => { n.textContent = c; bar.style.width = '35%'; });
        const followers = await fetchList('followers', uid, (c) => { n.textContent = following.length + ' / ' + c; bar.style.width = '75%'; });
        scanCache = { t: Date.now(), following, followers };
      }
      bar.style.width = '100%';
      const { following, followers } = scanCache;
      const A = new Set(followers.map((u) => String(u.pk || u.pk_id)));
      const B = new Set(following.map((u) => String(u.pk || u.pk_id)));
      const list = mode === 'unf' ? following.filter((u) => !A.has(String(u.pk || u.pk_id))) : followers.filter((u) => !B.has(String(u.pk || u.pk_id)));
      el.innerHTML = `<div class="row"><b>${list.length}</b><span class="muted">${mode === 'unf' ? T('unf') : T('fans')}</span><span class="sp"></span>
        <button class="btn g sm" data-cp>${svg('copy', 14)} ${T('copyUser')}</button></div>
        <div class="ulist">${list.map((u) => `<a href="/${esc(u.username)}/"><img src="${esc(u.profile_pic_url)}" referrerpolicy="no-referrer"><div><b>${esc(u.username)}</b><div class="muted">${esc(u.full_name || '')}</div></div></a>`).join('')}</div>`;
      el.querySelector('[data-cp]').onclick = () => copy(list.map((u) => u.username).join('\n'));
    } catch (e) { fail(el, e); }
  }

  function tabDev(body) {
    const blocked = log.filter((l) => l.kind === 'BLOCK').length;
    body.innerHTML = `
      <div class="sec">${swRow('dev', T('devMode'))}
        <div class="set col"><span>${T('customBlock')}</span><input data-cb value="${esc(S.customBlock)}" placeholder="e.g. Typing|MarkSeen" dir="ltr"></div>
        <div class="set"><span>${T('blocked')}</span><b>${blocked}</b></div>
        <div class="set"><span>ID</span><span class="muted" dir="ltr">${esc(myId() || '—')} ${S.myUser ? '@' + esc(S.myUser) : ''}</span></div></div>
      <div class="row"><button class="btn g sm" data-a="clr">${T('clear')}</button><button class="btn g sm" data-a="exp">${T('exportS')}</button><button class="btn g sm" data-a="rst">${T('reset')}</button></div>
      <h3>${T('reqLog')}</h3>
      <div class="log">${log.slice(0, 120).map((l) => `<div class="${l.kind === 'BLOCK' ? 'B' : ''}">${new Date(l.t).toLocaleTimeString()} [${esc(l.kind)}] ${esc(l.name || '')} ${esc((l.url || '').slice(0, 140))} ${l.why ? '→ ' + esc(l.why) : ''}</div>`).join('') || '—'}</div>
      <p class="muted" dir="ltr">${esc(navigator.userAgent)}</p>`;
    wire(body);
    body.querySelector('[data-cb]').onchange = (e) => setS('customBlock', e.target.value);
    body.querySelector('[data-a=clr]').onclick = () => { log.length = 0; drawPanel(); };
    body.querySelector('[data-a=exp]').onclick = () => copy(JSON.stringify(S, null, 2));
    body.querySelector('[data-a=rst]').onclick = () => { const keep = { myUser: S.myUser, myId: S.myId }; S = { ...DEF, ...keep }; save(); applyPageCss(); renderAll(); };
  }

  /* ---------- full-screen viewer (never marks seen) ---------- */
  function viewer(items, u, start = 0, base = 'glimpse') {
    let i = Math.max(0, start);
    const v = document.createElement('div'); v.className = 'viewer';
    const draw = () => {
      const it = items[i];
      v.innerHTML = `<div class="vbar">${items.length > 1 ? items.map((_, k) => `<i class="${k <= i ? 'on' : ''}"></i>`).join('') : ''}</div>
        <div class="vhead">${u.pic ? `<img src="${esc(u.pic)}" referrerpolicy="no-referrer">` : ''}<b>${esc(u.username || '')}</b><span class="sp"></span>
          <button class="ib" data-a="x">${svg('x', 18)}</button></div>
        <div class="vmedia">${it.type === 'video' && it.video ? `<video src="${esc(it.video)}" poster="${esc(it.image)}" controls autoplay playsinline></video>` : `<img src="${esc(it.image)}" referrerpolicy="no-referrer">`}
          ${items.length > 1 ? '<div class="vnav a"></div><div class="vnav b"></div>' : ''}</div>
        <div class="vfoot"><button class="btn" data-a="s" style="flex:1">${svg('dl', 18)} ${T('save')}</button>
          <button class="btn g" data-a="o">${svg('expand', 18)}</button>${items.length > 1 ? `<button class="btn g" data-a="all">${svg('layers', 18)} ${T('saveAll')}</button>` : ''}</div>`;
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

  /* ---------- in-page decorations: feed buttons, ads, video speed ---------- */
  const AD_RE = /^(Sponsored|ممول|مُموَّل|Gesponsert|Sponsorisé|Patrocinado|Sponsorlu|Реклама)$/i;
  function decorate() {
    document.querySelectorAll('article').forEach((art) => {
      // hide sponsored posts
      if (S.hideAds) {
        if (!art.dataset.glAd) {
          art.dataset.glAd = [...art.querySelectorAll('span, a')].slice(0, 40).some((s) => AD_RE.test((s.textContent || '').trim())) ? '1' : '0';
        }
        art.classList.toggle('gl-hidden-ad', art.dataset.glAd === '1');
      } else art.classList.remove('gl-hidden-ad');
      // download button
      const has = art.querySelector('.gl-feedbtn');
      if (!S.feedButtons) { has && has.remove(); return; }
      if (has) return;
      const a = art.querySelector('a[href*="/p/"], a[href*="/reel/"]');
      const m = a && a.getAttribute('href').match(/\/(?:p|reel)\/([^/?#]+)/);
      const mediaEl = art.querySelector('video, img[srcset], div[role="button"] img, ul li img');
      if (!m || !mediaEl) return;
      const box = mediaEl.closest('div[role="presentation"], div[role="button"], ul')?.parentElement || mediaEl.parentElement;
      if (!box) return;
      if (getComputedStyle(box).position === 'static') box.style.position = 'relative';
      const b = document.createElement('button');
      b.className = 'gl-feedbtn'; b.innerHTML = svg('dl', 17);
      b.addEventListener('click', async (e) => {
        e.preventDefault(); e.stopPropagation();
        try {
          const md = await loadMedia(m[1]);
          if (md.items.length > 1) picker(md.items, md.user, -1, `${md.user.username}_${md.code}`);
          else saveItems(md.items, `${md.user.username}_${md.code}`);
        } catch (er) { toast(er.message); }
      }, true);
      box.append(b);
      loadMedia(m[1]).then((md) => { if (md.items.length > 1) b.innerHTML = svg('dl', 17) + md.items.length; }).catch(() => {});
    });
    decorateVideos();
    if (S.speed !== 1) document.querySelectorAll('video').forEach((v) => { if (v.playbackRate !== S.speed) v.playbackRate = S.speed; });
  }

  function setS(k, v) { S[k] = v; save(); barKey = ''; applyPageCss(); renderAll(); decorate(); }

  /* ====================================================================
   * 8. BOOT + SPA navigation tracking
   * ==================================================================== */
  let lastPath = '';
  function onNav() {
    const p = location.pathname + location.search;
    if (p === lastPath) return;
    if (!p.startsWith('/direct/t/') || !lastPath.startsWith(p.split('?')[0])) chatEnteredAt = Date.now() - 1000;
    lastPath = p;
    applyPageCss(); renderBar();
    if (panelOpen && tab === 'page') drawPanel();
  }
  ['pushState', 'replaceState'].forEach((fn) => { const o = history[fn]; history[fn] = function () { const r = o.apply(this, arguments); setTimeout(onNav, 60); return r; }; });
  window.addEventListener('popstate', () => setTimeout(onNav, 60));
  setInterval(onNav, 800); // safety net: some IG transitions don't use pushState

  // page world = full features (ghost mode works); content world = Safari/CSP fallback (downloads & UI still work)
  const pageWorld = () => typeof window.__d === 'function' || typeof window.requireLazy === 'function' || !!document.querySelector('script[src*="static.cdninstagram.com"]') && typeof window.require === 'function';
  function boot() {
    mount(); applyPageCss(); onNav();
    setTimeout(() => {
      const full = pageWorld();
      pushLog({ kind: 'INFO', url: 'world', why: full ? 'page (full)' : 'content (limited: ghost mode may not work)' });
      if (!sessionStorage.getItem('gl.hello')) { sessionStorage.setItem('gl.hello', '1'); toast(full ? 'Glimpse ✓' : 'Glimpse ✓ — ' + (S.lang === 'ar' ? 'وضع محدود' : 'limited mode')); }
    }, 2500);
    let t; new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => { if (!document.getElementById('glimpse-host')) { host = null; mount(); } decorate(); }, 300); })
      .observe(document.body, { childList: true, subtree: true });
    document.addEventListener('play', (e) => { if (S.speed !== 1 && e.target.tagName === 'VIDEO') e.target.playbackRate = S.speed; }, true);
    decorate();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  window.Glimpse = { open: openPanel, settings: () => S, log };
})();
