(function () {
  const $ = id => document.getElementById(id);
  const C = window.CFG || {};
  const KEY = 'midosnap_session';
  const BASE = 'https://mido-nour-tareeq.github.io/midosnap/';
  const NAT = window.SnapNative;
  const DAY = 24 * 3600 * 1000;
  const FX = [['none', 'عادي'], ['bw', 'أبيض وأسود'], ['warm', 'دافئ'], ['cool', 'بارد'], ['vivid', 'ألوان'], ['fade', 'هادي']];
  let S = null, ME = null, BL = new Set(), cur = 'cam', FR = [], poll = null, stream = null, facing = 'environment';
  const seen = new Set(JSON.parse(localStorage.getItem('ms_seen') || '[]'));
  const view = $('view');

  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => {
      if (k === 'on') Object.entries(v).forEach(([n, f]) => e.addEventListener(n, f));
      else if (k === 'text') e.textContent = v;
      else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
    });
    kids.flat().forEach(k => k != null && e.append(k));
    return e;
  }
  const save = s => { S = s; s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); };
  async function ensure() {
    if (!S) return false;
    if (S.expires_at && S.expires_at * 1000 > Date.now() + 60000) return true;
    const r = await fetch(C.url + '/auth/v1/token?grant_type=refresh_token', { method: 'POST',
      headers: { apikey: C.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: S.refresh_token }) });
    if (!r.ok) { save(null); return false; }
    save(await r.json()); return true;
  }
  async function api(path, opt = {}) {
    await ensure();
    return fetch(C.url + path, Object.assign({}, opt, { headers: Object.assign({ apikey: C.key, 'Content-Type': 'application/json' },
      S ? { Authorization: 'Bearer ' + S.access_token } : {}, opt.headers || {}) }));
  }
  const uid = () => ME.id;
  const pubAv = p => C.url + '/storage/v1/object/public/social/' + p;
  function ago(t) {
    const s = (Date.now() - new Date(t)) / 1000;
    if (s < 60) return 'دلوقتي';
    if (s < 3600) return Math.floor(s / 60) + ' د';
    if (s < 86400) return Math.floor(s / 3600) + ' س';
    return Math.floor(s / 86400) + ' يوم';
  }
  const avatar = (u, cls) => h('img', { class: 'av ' + (cls || ''), src: u || 'icon-192.png', alt: '', loading: 'lazy' });
  const toast = t => { const d = h('div', { text: t, style: 'position:fixed;bottom:90px;left:50%;transform:translateX(-50%);background:#111;color:#fff;padding:10px 16px;border-radius:20px;z-index:80;max-width:85%;text-align:center' }); document.body.append(d); setTimeout(() => d.remove(), 2600); };
  function sheet(items) {
    const s = h('div', { class: 'sheet', on: { click: e => e.target === s && s.remove() } },
      h('div', {}, items.map(([t, f, red]) => h('button', { class: red ? 'red' : '', text: t, on: { click: () => { s.remove(); f && f(); } } })),
        h('button', { text: 'إلغاء', on: { click: () => s.remove() } })));
    document.body.append(s); return s;
  }

  // ---------- media helpers ----------
  function canvasJpeg(c) {
    return new Promise((res, rej) => {
      let q = 0.82;
      const go = () => c.toBlob(b => {
        if (!b) return rej(new Error('blob'));
        if (b.size > 900 * 1024 && q > 0.4) { q -= 0.12; return go(); }
        res(b);
      }, 'image/jpeg', q);
      go();
    });
  }
  function compress(file, max) {
    return new Promise((res, rej) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url); canvasJpeg(c).then(res, rej);
      };
      img.onerror = rej; img.src = url;
    });
  }
  async function putMedia(media) {
    const ext = media.type.indexOf('mp4') >= 0 ? 'mp4' : media.type.indexOf('webm') >= 0 ? 'webm' : 'jpg';
    const path = uid() + '/' + Date.now() + '_' + Math.random().toString(36).slice(2, 8) + '.' + ext;
    const ct = ext === 'jpg' ? 'image/jpeg' : (ext === 'mp4' ? 'video/mp4' : 'video/webm');
    const r = await api('/storage/v1/object/snaps/' + path, { method: 'POST', body: media.blob, headers: { 'Content-Type': ct } });
    if (!r.ok) throw new Error('upload');
    return path;
  }
  async function blobUrl(path) {
    const r = await api('/storage/v1/object/authenticated/snaps/' + path);
    if (!r.ok) throw new Error('get');
    const b = await r.blob();
    const t = path.endsWith('.mp4') ? 'video/mp4' : path.endsWith('.webm') ? 'video/webm' : 'image/jpeg';
    return URL.createObjectURL(new Blob([b], { type: t }));
  }
  const delObj = path => path ? api('/storage/v1/object/snaps/' + path, { method: 'DELETE' }) : null;

  // ---------- auth ----------
  $('google').onclick = () => {
    const back = BASE + (NAT ? '?native=1' : '');
    const url = C.url + '/auth/v1/authorize?provider=google&redirect_to=' + encodeURIComponent(back);
    if (NAT) NAT.openGoogle(url); else location.href = url;
  };
  function hashSession() {
    const hs = location.hash.slice(1);
    if (hs.indexOf('access_token=') < 0) return null;
    const p = new URLSearchParams(hs);
    return { access_token: p.get('access_token'), refresh_token: p.get('refresh_token'),
      expires_at: +p.get('expires_at') || Math.floor(Date.now() / 1000) + (+p.get('expires_in') || 3600) };
  }
  function bridge(hash) {
    const link = 'com.mido.snap://auth' + hash;
    document.body.append(h('div', { id: 'bridge' }, h('h2', { text: 'تم تسجيل الدخول' }), h('p', { text: 'اضغط الزر للرجوع للتطبيق' }), h('a', { href: link, text: 'ارجع للتطبيق' })));
    setTimeout(() => { location.href = link; }, 400);
  }
  async function loadMe(user) {
    let r = await api('/rest/v1/profiles?id=eq.' + user.id + '&select=*');
    let rows = r.ok ? await r.json() : [];
    if (!rows.length) {
      const m = user.user_metadata || {};
      const name = (m.full_name || m.name || (user.email || '').split('@')[0] || 'مستخدم').slice(0, 40);
      r = await api('/rest/v1/profiles', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ id: user.id, name, avatar_url: m.avatar_url || m.picture || null }) });
      rows = r.ok ? await r.json() : [];
    }
    ME = rows[0];
    const b = await api('/rest/v1/blocks?select=blocked_id');
    BL = new Set(b.ok ? (await b.json()).map(x => x.blocked_id) : []);
    await loadFr();
  }
  async function loadFr() {
    const r = await api('/rest/v1/friendships?select=id,requester_id,addressee_id,status');
    FR = r.ok ? await r.json() : [];
    const n = FR.filter(x => x.status === 'pending' && x.addressee_id === uid()).length;
    const bd = document.querySelector('[data-go=friends] small'); if (bd) bd.textContent = n ? 'أصدقاء (' + n + ')' : 'أصدقاء';
  }
  function fstat(id) {
    const f = FR.find(x => x.requester_id === id || x.addressee_id === id);
    if (!f) return ['none']; if (f.status === 'accepted') return ['friends', f];
    return [f.requester_id === uid() ? 'sent' : 'received', f];
  }
  const friendIds = () => FR.filter(x => x.status === 'accepted').map(x => x.requester_id === uid() ? x.addressee_id : x.requester_id).filter(i => !BL.has(i));
  async function profiles(q) { const r = await api('/rest/v1/profiles?select=id,name,avatar_url,bio&' + q); return r.ok ? r.json() : []; }

  // ---------- navigation ----------
  function setNav(n) {
    cur = n;
    document.querySelectorAll('.bar button').forEach(b => b.classList.toggle('on', b.dataset.go === n));
    document.querySelector('.bar').classList.toggle('dark', n === 'cam');
  }
  document.querySelectorAll('.bar button').forEach(b => b.onclick = () => go(b.dataset.go));
  function go(n, arg) {
    stopCam(); setNav(n); view.innerHTML = ''; view.scrollTop = 0;
    ({ cam: camView, chats: chatsView, stories: storiesView, friends: friendsView, me: meView, admin: adminView, settings: settingsView })[n](arg);
  }
  const page = (...k) => { const p = h('div', { class: 'page' }, k); view.append(p); return p; };

  // ---------- camera ----------
  function stopCam() { if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; } }
  async function startCam(v, wrap) {
    stopCam();
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false });
      v.srcObject = stream; v.className = facing === 'user' ? 'front' : ''; await v.play();
    } catch (e) {
      wrap.append(h('div', { class: 'camerr' }, h('div', { text: '📷', style: 'font-size:3rem' }),
        h('div', { text: 'مش قادر أفتح الكاميرا. اسمح للتطبيق بالكاميرا من إعدادات الموبايل، أو اختار صورة من المعرض.' })));
    }
  }
  function camView() {
    const wrap = h('div', { id: 'camwrap' });
    const v = h('video', { playsinline: true, muted: true, autoplay: true }); v.muted = true;
    const shut = h('button', { class: 'shutter', 'aria-label': 'تصوير' });
    const gal = h('input', { type: 'file', accept: 'image/*,video/*', hidden: true });
    const hint = h('div', { class: 'camhint', text: 'اضغط للصورة. اضغط مطوّلا لفيديو (لحد 8 ثواني)' });
    wrap.append(v, h('div', { class: 'camtop' }, h('button', { class: 'rbtn', text: '🔄', on: { click: () => { facing = facing === 'user' ? 'environment' : 'user'; startCam(v, wrap); } } }), h('span')),
      hint, shut, h('button', { class: 'rbtn camside', text: '🖼️', on: { click: () => gal.click() } }), gal);
    view.append(wrap); startCam(v, wrap);
    gal.onchange = async () => {
      const f = gal.files[0]; if (!f) return;
      try {
        if (f.type.startsWith('image/')) edit({ kind: 'photo', blob: await compress(f, 1080), type: 'image/jpeg' });
        else if (f.size <= 1.9 * 1024 * 1024 && /mp4|webm/.test(f.type)) edit({ kind: 'video', blob: f, type: f.type });
        else toast('الفيديو كبير. الحد 2MB (حوالي 8 ثواني). صوّر من الكاميرا أو اختار فيديو أقصر.');
      } catch (e) { toast('الملف مش مقبول'); }
      gal.value = '';
    };
    let timer = null, rec = null, chunks = [], recording = false, aud = null, t0 = 0;
    const finishRec = () => { if (rec && rec.state !== 'inactive') rec.stop(); };
    async function startRec() {
      if (!stream || typeof MediaRecorder === 'undefined') { toast('تسجيل الفيديو مش مدعوم هنا'); return; }
      let tracks = stream.getVideoTracks();
      try { aud = await navigator.mediaDevices.getUserMedia({ audio: true }); tracks = tracks.concat(aud.getAudioTracks()); } catch (e) { aud = null; }
      const mt = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find(m => MediaRecorder.isTypeSupported(m));
      try { rec = new MediaRecorder(new MediaStream(tracks), Object.assign({ videoBitsPerSecond: 800000, audioBitsPerSecond: 48000 }, mt ? { mimeType: mt } : {})); }
      catch (e) { toast('تسجيل الفيديو مش مدعوم هنا'); return; }
      chunks = []; recording = true; t0 = Date.now();
      rec.ondataavailable = e => e.data && e.data.size && chunks.push(e.data);
      rec.onstop = () => {
        recording = false; shut.classList.remove('rec'); clearTimeout(timer);
        if (aud) aud.getTracks().forEach(t => t.stop());
        const type = (rec.mimeType || 'video/webm').split(';')[0], b = new Blob(chunks, { type });
        if (Date.now() - t0 < 700) return;
        if (b.size > 2 * 1024 * 1024 - 1024) { toast('الفيديو طلع كبير. صوّر أقصر.'); return; }
        edit({ kind: 'video', blob: b, type });
      };
      rec.start(); shut.classList.add('rec'); timer = setTimeout(finishRec, 8000);
    }
    let down = 0, longp = null;
    shut.addEventListener('pointerdown', e => { e.preventDefault(); down = Date.now(); longp = setTimeout(startRec, 350); });
    shut.addEventListener('pointerup', async e => {
      e.preventDefault(); clearTimeout(longp);
      if (recording) return finishRec();
      if (rec && rec.state === 'recording') return;
      if (Date.now() - down > 340) return;
      if (!stream || !v.videoWidth) { toast('الكاميرا مش جاهزة'); return; }
      const k = Math.min(1, 1080 / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement('canvas');
      c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
      const x = c.getContext('2d');
      if (facing === 'user') { x.translate(c.width, 0); x.scale(-1, 1); }
      x.drawImage(v, 0, 0, c.width, c.height);
      try { edit({ kind: 'photo', blob: await canvasJpeg(c), type: 'image/jpeg' }); } catch (er) { toast('التصوير فشل'); }
    });
    shut.addEventListener('contextmenu', e => e.preventDefault());
  }

  // ---------- editor ----------
  function edit(media) {
    stopCam();
    let fx = 'none';
    const url = URL.createObjectURL(media.blob);
    const el = media.kind === 'photo' ? h('img', { src: url, alt: '' }) : h('video', { src: url, autoplay: true, loop: true, muted: true, playsinline: true });
    if (media.kind === 'video') el.muted = true;
    const cap = h('input', { class: 'capin', type: 'text', maxlength: 120, placeholder: 'اكتب تعليق...' });
    const stage = h('div', { class: 'stage' }, el, cap);
    const ov = h('div', { class: 'full' });
    const close = () => { URL.revokeObjectURL(url); ov.remove(); go('cam'); };
    const chips = FX.map(([k, l]) => h('button', { class: 'chip' + (k === 'none' ? ' on' : ''), text: l, on: { click: e => {
      fx = k; el.className = 'fx-' + k; chips.forEach(c => c.classList.remove('on')); e.target.classList.add('on'); } } }));
    const act = h('div', { class: 'cbot' },
      h('button', { class: 'btn', text: '⭕ قصتي', on: { click: async e => {
        e.target.disabled = true; toast('بينشر القصة...');
        try { const path = await putMedia(media);
          const r = await api('/rest/v1/stories', { method: 'POST', body: JSON.stringify({ user_id: uid(), kind: media.kind, path, body: cap.value.trim(), fx }) });
          if (!r.ok) { await delObj(path); throw 0; }
          toast('اتنشرت في قصتك'); URL.revokeObjectURL(url); ov.remove(); go('stories');
        } catch (er) { e.target.disabled = false; toast('النشر فشل. جرّب تاني.'); } } } }),
      h('button', { class: 'btn', text: 'إرسال لأصدقاء ➤', on: { click: () => pickFriends(async ids => {
        toast('بيبعت...');
        try { await sendSnaps(media, ids, cap.value.trim(), fx); toast('اتبعت ✓'); URL.revokeObjectURL(url); ov.remove(); go('chats'); }
        catch (er) { toast('الإرسال فشل. جرّب تاني.'); } }) } }));
    ov.append(h('div', { class: 'ctop' }, h('button', { class: 'rbtn', text: '✕', on: { click: close } })), stage,
      h('div', { class: 'cbot' }, chips), act);
    document.body.append(ov);
  }
  async function sendSnaps(media, ids, caption, fx) {
    const rows = [], paths = [];
    try {
      for (const id of ids) { const path = await putMedia(media); paths.push(path); rows.push({ sender_id: uid(), recipient_id: id, kind: media.kind, path, body: caption, fx }); }
      const r = await api('/rest/v1/snaps', { method: 'POST', body: JSON.stringify(rows) });
      if (!r.ok) throw new Error('snap');
    } catch (e) { for (const p of paths) await delObj(p); throw e; }
  }
  function pickFriends(cb) {
    const ids = friendIds();
    const s = h('div', { class: 'sheet', on: { click: e => e.target === s && s.remove() } });
    const box = h('div', {}, h('h3', { text: 'ابعت لمين؟' }));
    s.append(box); document.body.append(s);
    if (!ids.length) { box.append(h('p', { class: 'hint', text: 'ضيف أصدقاء الأول من تبويب أصدقاء.' }), h('button', { text: 'تمام', on: { click: () => s.remove() } })); return; }
    const list = h('div'); box.append(list);
    profiles('id=in.(' + ids.join(',') + ')').then(us => us.forEach(u => {
      const cb2 = h('input', { type: 'checkbox', value: u.id });
      list.append(h('label', { class: 'pick' }, cb2, avatar(u.avatar_url), h('span', { text: u.name })));
    }));
    box.append(h('button', { class: 'btn', style: 'width:100%', text: 'إرسال', on: { click: () => {
      const sel = [...list.querySelectorAll('input:checked')].map(x => x.value);
      if (!sel.length) return toast('اختار صاحب واحد على الأقل');
      if (sel.length > 10) return toast('أقصى حاجة 10 أصدقاء في المرة');
      s.remove(); cb(sel); } } }));
  }

  // ---------- viewer (snaps + stories) ----------
  function playSeq(items, opt = {}) {
    return new Promise(done => {
      let i = 0, paused = false, closed = false, tick = null, vidEl = null;
      const ov = h('div', { class: 'full' });
      const prog = h('div', { class: 'prog' }, h('i'));
      const stage = h('div', { class: 'stage' });
      const who = h('div', { style: 'color:#fff;display:flex;align-items:center;gap:8px' });
      const menu = h('button', { class: 'rbtn', text: '⋯', hidden: !opt.menu, on: { click: () => { paused = true; if (vidEl) vidEl.pause(); const s = sheet(opt.menu(items[i], () => end())); new MutationObserver((_, o) => { if (!document.body.contains(s)) { paused = false; if (vidEl) vidEl.play(); o.disconnect(); } }).observe(document.body, { childList: true }); } } });
      ov.append(prog, h('div', { class: 'ctop', style: 'top:12px' }, who, h('span', {}, menu, ' ', h('button', { class: 'rbtn', text: '✕', on: { click: () => next(true) } }))), stage);
      document.body.append(ov);
      if (NAT) NAT.secure(true);
      let cleanup = null;
      async function end() {
        if (closed) return; closed = true; clearInterval(tick);
        if (cleanup) cleanup();
        ov.remove(); if (NAT) NAT.secure(false); done();
      }
      async function show() {
        if (i >= items.length) return end();
        const it = items[i]; stage.innerHTML = ''; paused = false; vidEl = null;
        prog.firstChild.style.width = '0';
        who.replaceChildren(avatar(it.avatar, ''), h('span', {}, h('b', { text: it.name || '' }), ' ', h('small', { text: it.sub || '', style: 'opacity:.7' })));
        let dur = 8000, url = null;
        try {
          if (it.kind === 'text') { stage.append(h('div', { class: 'txtsnap', text: it.body })); dur = Math.min(15000, 5000 + it.body.length * 80); }
          else {
            url = await blobUrl(it.path);
            const cls = 'fx-' + (it.fx || 'none');
            if (it.kind === 'photo') stage.append(h('img', { src: url, class: cls, alt: '' }));
            else { vidEl = h('video', { src: url, class: cls, autoplay: true, playsinline: true }); stage.append(vidEl); dur = 0; }
            if (it.body) stage.append(h('div', { class: 'cap', text: it.body }));
          }
        } catch (e) { stage.append(h('div', { class: 'txtsnap', text: 'مقدرتش أحمّل ده' })); dur = 2000; }
        if (closed) return;
        if (it.onShow) it.onShow();
        cleanup = () => { if (url) URL.revokeObjectURL(url); };
        const t0 = Date.now(); let acc = 0, last = t0;
        clearInterval(tick);
        tick = setInterval(() => {
          const now = Date.now(); if (!paused) acc += now - last; last = now;
          if (vidEl) { const d = vidEl.duration; if (d > 0) prog.firstChild.style.width = (vidEl.currentTime / d * 100) + '%'; if (vidEl.ended || acc > 20000) next(); }
          else { prog.firstChild.style.width = Math.min(100, acc / dur * 100) + '%'; if (acc >= dur) next(); }
        }, 100);
      }
      let busy = false;
      async function next(quit) {
        if (busy || closed) return; busy = true;
        clearInterval(tick);
        const it = items[i]; if (cleanup) cleanup();
        try { if (it.onDone) await it.onDone(); } catch (e) {}
        busy = false;
        if (quit) return end();
        i++; show();
      }
      stage.addEventListener('click', () => { if (!paused) next(); });
      show();
    });
  }

  // ---------- chats ----------
  const SNSEL = 'id,sender_id,recipient_id,kind,path,body,fx,created_at,viewed_at,s:profiles!snaps_sender_id_fkey(name,avatar_url),r:profiles!snaps_recipient_id_fkey(name,avatar_url)';
  async function cleanup() {
    const old = new Date(Date.now() - DAY).toISOString();
    const r = await api('/rest/v1/snaps?select=id,sender_id,recipient_id,path,viewed_at,created_at&or=(sender_id.eq.' + uid() + ',recipient_id.eq.' + uid() + ')&path=not.is.null&limit=100');
    for (const x of (r.ok ? await r.json() : [])) {
      const exp = x.created_at < old;
      if (x.recipient_id === uid() && (x.viewed_at || exp)) { await delObj(x.path); await api('/rest/v1/rpc/finish_snap', { method: 'POST', body: JSON.stringify({ sid: x.id }) }); }
      else if (x.sender_id === uid() && exp) { await delObj(x.path); await api('/rest/v1/snaps?id=eq.' + x.id, { method: 'DELETE' }); }
    }
    await api('/rest/v1/snaps?sender_id=eq.' + uid() + '&created_at=lt.' + old, { method: 'DELETE' });
    const st = await api('/rest/v1/stories?select=id,path&user_id=eq.' + uid() + '&created_at=lt.' + old);
    for (const x of (st.ok ? await st.json() : [])) { await delObj(x.path); await api('/rest/v1/stories?id=eq.' + x.id, { method: 'DELETE' }); }
  }
  async function unread() {
    const old = new Date(Date.now() - DAY).toISOString();
    const r = await api('/rest/v1/snaps?select=' + SNSEL + '&recipient_id=eq.' + uid() + '&viewed_at=is.null&created_at=gt.' + old + '&order=created_at.asc&limit=100');
    return (r.ok ? await r.json() : []).filter(x => !BL.has(x.sender_id));
  }
  function setBadge(n) {
    const b = document.querySelector('[data-go=chats]'); let e = b.querySelector('.badge');
    if (n) { if (!e) { e = h('span', { class: 'badge' }); b.append(e); } e.textContent = n; } else if (e) e.remove();
  }
  const snapItem = x => ({ kind: x.kind, path: x.path, body: x.body, fx: x.fx, name: (x.s || {}).name, avatar: (x.s || {}).avatar_url, sub: ago(x.created_at),
    onShow: () => api('/rest/v1/rpc/open_snap', { method: 'POST', body: JSON.stringify({ sid: x.id }) }),
    onDone: async () => { await delObj(x.path); await api('/rest/v1/rpc/finish_snap', { method: 'POST', body: JSON.stringify({ sid: x.id }) }); } });
  async function chatsView() {
    const p = page(h('div', { class: 'row' }, h('h2', { text: 'السنابات', style: 'flex:1' }),
      h('button', { class: 'btn', text: '✏️ رسالة', on: { click: composeText } })));
    const inbox = await unread();
    setBadge(inbox.length);
    p.append(h('h3', { text: 'جديد (' + inbox.length + ')' }));
    if (!inbox.length) p.append(h('p', { class: 'hint', text: 'مفيش سنابات جديدة. اضغط على 📷 وصوّر حاجة وابعتها.' }));
    else p.append(h('button', { class: 'btn', text: '▶ شغّل الكل', on: { click: async () => { await playSeq(inbox.map(snapItem)); go('chats'); } } }));
    inbox.forEach(x => p.append(h('div', { class: 'item', on: { click: async () => { await playSeq([snapItem(x)]); go('chats'); } } },
      avatar((x.s || {}).avatar_url), h('div', { class: 'sp' }, h('b', { text: (x.s || {}).name || 'مستخدم' }), h('small', { text: (x.kind === 'text' ? 'رسالة' : x.kind === 'video' ? 'فيديو' : 'صورة') + ' · ' + ago(x.created_at) })),
      h('span', { class: 'dot' + (x.kind === 'video' ? ' v' : '') }))));
    const sr = await api('/rest/v1/snaps?select=' + SNSEL + '&sender_id=eq.' + uid() + '&order=created_at.desc&limit=20');
    const sent = sr.ok ? await sr.json() : [];
    p.append(h('h3', { text: 'اللي بعتّه' }));
    if (!sent.length) p.append(h('p', { class: 'hint', text: 'لسه ما بعتّش حاجة.' }));
    sent.forEach(x => p.append(h('div', { class: 'item', style: 'cursor:default' }, avatar((x.r || {}).avatar_url),
      h('div', { class: 'sp' }, h('b', { text: (x.r || {}).name || 'مستخدم' }), h('small', { text: (x.viewed_at ? 'اتفتح' : 'اتبعت') + ' · ' + ago(x.created_at) })),
      h('span', { class: 'dot o', style: x.viewed_at ? 'background:#2ecc71;border-color:#2ecc71' : '' }))));
  }
  function composeText() {
    const ov = h('div', { class: 'sheet', on: { click: e => e.target === ov && ov.remove() } });
    const t = h('textarea', { maxlength: 500, placeholder: 'اكتب رسالة بتختفي بعد ما تتقرا...', style: 'min-height:110px' });
    ov.append(h('div', {}, h('h3', { text: 'رسالة جديدة' }), t, h('button', { class: 'btn', style: 'width:100%', text: 'التالي: اختار الأصحاب', on: { click: () => {
      const body = t.value.trim(); if (!body) return toast('اكتب حاجة');
      ov.remove(); pickFriends(async ids => {
        const r = await api('/rest/v1/snaps', { method: 'POST', body: JSON.stringify(ids.map(id => ({ sender_id: uid(), recipient_id: id, kind: 'text', body }))) });
        toast(r.ok ? 'اتبعتت ✓' : 'الإرسال فشل'); go('chats'); }); } } })));
    document.body.append(ov);
  }

  // ---------- stories ----------
  async function storiesView() {
    const p = page(h('h2', { text: 'القصص' }));
    const old = new Date(Date.now() - DAY).toISOString();
    const r = await api('/rest/v1/stories?select=id,user_id,kind,path,body,fx,created_at,p:profiles!stories_user_id_fkey(name,avatar_url)&created_at=gt.' + old + '&order=created_at.asc&limit=200');
    const all = (r.ok ? await r.json() : []).filter(x => !BL.has(x.user_id));
    const mine = all.filter(x => x.user_id === uid());
    const vr = mine.length ? await api('/rest/v1/story_views?select=story_id&story_id=in.(' + mine.map(x => x.id).join(',') + ')') : null;
    const vc = {}; (vr && vr.ok ? await vr.json() : []).forEach(v => vc[v.story_id] = (vc[v.story_id] || 0) + 1);
    const item = x => ({ kind: x.kind, path: x.path, body: x.body, fx: x.fx, name: (x.p || {}).name, avatar: (x.p || {}).avatar_url,
      sub: ago(x.created_at) + (x.user_id === uid() ? ' · 👁 ' + (vc[x.id] || 0) : ''),
      onShow: () => { if (x.user_id !== uid()) { seen.add(x.id); localStorage.setItem('ms_seen', JSON.stringify([...seen].slice(-500)));
        api('/rest/v1/story_views', { method: 'POST', body: JSON.stringify({ story_id: x.id, viewer_id: uid() }) }); } } });
    const menu = (it, endFn) => { const x = all.find(a => a.path === it.path); if (!x) return [];
      return x.user_id === uid() ? [['مسح القصة دي', async () => { await delObj(x.path); await api('/rest/v1/stories?id=eq.' + x.id, { method: 'DELETE' }); endFn(); go('stories'); }, true]]
        : [['إبلاغ عن القصة', () => report({ story_id: x.id })], ['حظر ' + ((x.p || {}).name || ''), () => block(x.user_id)]]; };
    p.append(h('div', { class: 'item', on: { click: () => mine.length ? playSeq(mine.map(item), { menu }).then(() => go('stories')) : go('cam') } },
      h('span', { class: mine.length ? 'ring' : '' }, avatar(ME.avatar_url)),
      h('div', { class: 'sp' }, h('b', { text: 'قصتي' }), h('small', { text: mine.length ? mine.length + ' · بتختفي بعد 24 ساعة' : 'اضغط وصوّر قصة جديدة' }))));
    const others = {}; all.filter(x => x.user_id !== uid()).forEach(x => (others[x.user_id] = others[x.user_id] || []).push(x));
    p.append(h('h3', { text: 'قصص الأصدقاء' }));
    const ids = Object.keys(others);
    if (!ids.length) p.append(h('p', { class: 'hint', text: 'مفيش قصص دلوقتي.' }));
    ids.forEach(k => { const list = others[k], u = list[0].p || {}, allSeen = list.every(x => seen.has(x.id));
      p.append(h('div', { class: 'item', on: { click: () => playSeq(list.map(item), { menu }).then(() => go('stories')) } },
        h('span', { class: 'ring' + (allSeen ? ' seen' : '') }, avatar(u.avatar_url)),
        h('div', { class: 'sp' }, h('b', { text: u.name || 'مستخدم' }), h('small', { text: list.length + ' · ' + ago(list[list.length - 1].created_at) })))); });
  }

  // ---------- friends ----------
  async function block(id) {
    if (!confirm('تحظر الشخص ده؟ مش هيقدر يبعتلك ولا تشوف قصصه.')) return;
    await api('/rest/v1/blocks', { method: 'POST', body: JSON.stringify({ blocked_id: id, blocker_id: uid() }) });
    BL.add(id); go('friends');
  }
  function report(ref) {
    const why = prompt('سبب البلاغ (اختياري)'); if (why === null) return;
    api('/rest/v1/reports', { method: 'POST', body: JSON.stringify(Object.assign({ reason: why.slice(0, 300), reporter_id: uid() }, ref)) }).then(r => toast(r.ok ? 'وصل البلاغ، شكرا' : 'حصلت مشكلة'));
  }
  function friendBtn(id, after) {
    const [st, f] = fstat(id);
    const run = async fn => { await fn(); await loadFr(); after(); };
    if (st === 'none') return h('button', { class: 'btn', text: 'إضافة', on: { click: () => run(() => api('/rest/v1/friendships', { method: 'POST', body: JSON.stringify({ requester_id: uid(), addressee_id: id }) })) } });
    if (st === 'sent') return h('button', { class: 'btn sec', text: 'إلغاء الطلب', on: { click: () => run(() => api('/rest/v1/friendships?id=eq.' + f.id, { method: 'DELETE' })) } });
    if (st === 'received') return h('span', {}, h('button', { class: 'btn', text: 'قبول', on: { click: () => run(() => api('/rest/v1/friendships?id=eq.' + f.id, { method: 'PATCH', body: JSON.stringify({ status: 'accepted' }) })) } }), ' ',
      h('button', { class: 'btn sec', text: 'رفض', on: { click: () => run(() => api('/rest/v1/friendships?id=eq.' + f.id, { method: 'DELETE' })) } }));
    return h('button', { class: 'btn sec', text: '⋯', on: { click: () => sheet([['إلغاء الصداقة', () => run(() => api('/rest/v1/friendships?id=eq.' + f.id, { method: 'DELETE' })), true],
      ['إبلاغ عن الشخص', () => report({ reported_user: id })], ['حظر', () => block(id)]]) } });
  }
  async function friendsView() {
    await loadFr();
    const p = page(h('h2', { text: 'الأصدقاء' }));
    const rr = FR.filter(x => x.status === 'pending' && x.addressee_id === uid());
    const ids = new Set([...FR.map(x => x.requester_id), ...FR.map(x => x.addressee_id)]);
    const row = u => h('div', { class: 'item', style: 'cursor:default' }, avatar(u.avatar_url), h('div', { class: 'sp' }, h('b', { text: u.name }), h('small', { text: u.bio || '' })), friendBtn(u.id, () => go('friends')));
    if (rr.length) { p.append(h('h3', { text: 'طلبات صداقة (' + rr.length + ')' })); (await profiles('id=in.(' + rr.map(x => x.requester_id).join(',') + ')')).forEach(u => p.append(row(u))); }
    const fids = friendIds();
    p.append(h('h3', { text: 'أصدقائي (' + fids.length + ')' }));
    if (fids.length) (await profiles('id=in.(' + fids.join(',') + ')')).forEach(u => p.append(row(u)));
    else p.append(h('p', { class: 'hint', text: 'لسه مفيش أصدقاء. دوّر على الناس تحت.' }));
    const q = h('input', { type: 'text', placeholder: 'ابحث بالاسم...' }), res = h('div');
    const doSearch = async () => {
      res.innerHTML = '';
      const t = q.value.trim().replace(/[,()*%]/g, '');
      const rows = await profiles((t ? 'name=ilike.*' + encodeURIComponent(t) + '*&' : '') + 'id=neq.' + uid() + '&order=created_at.desc&limit=30');
      rows.filter(u => !BL.has(u.id) && (t || !ids.has(u.id))).forEach(u => res.append(row(u)));
      if (!res.children.length) res.append(h('p', { class: 'hint', text: 'مفيش نتايج.' }));
    };
    q.addEventListener('input', () => { clearTimeout(q.t); q.t = setTimeout(doSearch, 350); });
    p.append(h('h3', { text: 'ناس ممكن تعرفهم' }), q, res); doSearch();
  }

  // ---------- me / settings / admin ----------
  function meView() {
    const p = page(h('div', { class: 'card prof' }, avatar(ME.avatar_url, 'big'), h('h2', { text: ME.name }), h('p', { class: 'hint', text: ME.bio || '' }),
      h('button', { class: 'btn', text: 'تعديل البروفايل', on: { click: editProfile } }), ' ',
      h('button', { class: 'btn sec', text: 'الإعدادات', on: { click: () => go('settings') } })));
    if (ME.is_admin) p.append(h('button', { class: 'btn sec', text: '🛡️ البلاغات (إدارة)', on: { click: () => go('admin') } }));
  }
  function editProfile() {
    view.innerHTML = '';
    const n = h('input', { type: 'text', maxlength: 40, value: ME.name }), b = h('textarea', { maxlength: 200 }); b.value = ME.bio || '';
    const f = h('input', { type: 'file', accept: 'image/*' }), m = h('p', { class: 'msg' }), s = h('button', { class: 'btn', text: 'حفظ' });
    s.onclick = async () => {
      if (!n.value.trim()) { m.textContent = 'الاسم مطلوب'; return; }
      s.disabled = true; m.className = 'msg ok'; m.textContent = 'بيحفظ...';
      try {
        const patch = { name: n.value.trim(), bio: b.value.trim() };
        if (f.files[0]) {
          const blob = await compress(f.files[0], 400), path = uid() + '/av_' + Date.now() + '.jpg';
          const u = await api('/storage/v1/object/social/' + path, { method: 'POST', body: blob, headers: { 'Content-Type': 'image/jpeg' } });
          if (!u.ok) throw 0; patch.avatar_url = pubAv(path);
        }
        const r = await api('/rest/v1/profiles?id=eq.' + uid(), { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify(patch) });
        if (!r.ok) throw 0; ME = (await r.json())[0]; go('me');
      } catch (e) { s.disabled = false; m.className = 'msg'; m.textContent = 'الحفظ فشل، جرّب تاني'; }
    };
    page(h('div', { class: 'card' }, h('h3', { text: 'تعديل البروفايل' }), h('label', { text: 'الاسم' }), n, h('label', { text: 'نبذة' }), b, h('label', { text: 'صورة جديدة' }), f, s, ' ',
      h('button', { class: 'btn sec', text: 'رجوع', on: { click: () => go('me') } }), m));
  }
  function settingsView() {
    page(h('button', { class: 'btn sec', text: '→ رجوع', on: { click: () => go('me') } }),
      h('div', { class: 'card' }, h('h3', { text: 'الإعدادات' }),
        h('p', {}, h('a', { href: 'privacy.html', target: '_blank', text: 'الخصوصية وقواعد المجتمع' })),
        h('button', { class: 'btn sec', text: 'تسجيل خروج', on: { click: () => { save(null); location.hash = ''; location.reload(); } } }), ' ',
        h('button', { class: 'btn red', text: 'حذف حسابي نهائيا', on: { click: delAccount } }),
        h('p', { class: 'hint small', text: 'تنبيه: الحساب مشترك مع ميدو فيس. حذفه هنا بيمسحه من التطبيقين.' })));
  }
  function delAccount() {
    const ov = h('div', { class: 'sheet', style: 'align-items:center;padding:16px', on: { click: e => e.target === ov && ov.remove() } });
    const go2 = h('button', { class: 'btn red', style: 'width:100%;background:#c0392b;color:#fff;border-radius:12px;padding:14px;font-weight:700', text: 'أيوه، امسح حسابي في التطبيقين نهائيا' });
    ov.append(h('div', { style: 'border-radius:16px;padding:18px' },
      h('h3', { text: '⚠️ تحذير قبل ما تمسح', style: 'color:#c0392b' }),
      h('p', { text: 'حسابك مشترك بين ميدو سناب وميدو فيس. لو مسحته هنا، هيتمسح كمان من ميدو فيس.' }),
      h('p', { text: 'هيتمسح: السنابات والقصص، البوستات والتعليقات واللايكات، الأصدقاء، والبروفايل. ومفيش رجوع.' }),
      go2, h('button', { text: 'لأ، رجوع', style: 'border-top:0' , on: { click: () => ov.remove() } })));
    document.body.append(ov);
    go2.onclick = async () => {
      go2.disabled = true; go2.textContent = 'بيمسح...';
      const a = await api('/rest/v1/snaps?select=path&sender_id=eq.' + uid() + '&path=not.is.null');
      for (const x of (a.ok ? await a.json() : [])) await delObj(x.path);
      const b = await api('/rest/v1/stories?select=path&user_id=eq.' + uid());
      for (const x of (b.ok ? await b.json() : [])) await delObj(x.path);
      const p = await api('/rest/v1/rpc/delete_my_account', { method: 'POST', body: '{}' });
      if (p.ok) { save(null); location.hash = ''; location.reload(); } else { ov.remove(); toast('حصلت مشكلة، جرّب تاني'); }
    };
  }
  async function adminView() {
    const p = page(h('button', { class: 'btn sec', text: '→ رجوع', on: { click: () => go('me') } }));
    const r = await api('/rest/v1/reports?select=id,reason,created_at,story_id,reported_user,post_id,comment_id,stories(id,user_id,kind,path,body,fx,p:profiles!stories_user_id_fkey(name)),ru:profiles!reports_reported_user_fkey(id,name,banned)&order=created_at.desc&limit=50');
    const rows = (r.ok ? await r.json() : []).filter(x => x.story_id || x.reported_user);
    p.append(h('h3', { text: 'البلاغات (' + rows.length + ')' }));
    if (!rows.length) p.append(h('p', { class: 'hint', text: 'مفيش بلاغات.' }));
    rows.forEach(x => {
      const card = h('div', { class: 'card' }), row = h('div', { class: 'row' });
      if (x.stories) {
        card.append(h('b', { text: 'قصة من ' + ((x.stories.p || {}).name || '؟') }), h('div', { text: x.stories.body || '' }));
        row.append(h('button', { class: 'btn', text: 'شوفها', on: { click: () => playSeq([{ kind: x.stories.kind, path: x.stories.path, body: x.stories.body, fx: x.stories.fx, name: (x.stories.p || {}).name }]) } }),
          h('button', { class: 'btn red', text: 'مسح', on: { click: async () => { await delObj(x.stories.path); await api('/rest/v1/stories?id=eq.' + x.stories.id, { method: 'DELETE' }); card.remove(); } } }));
      }
      const u = x.ru || (x.stories && { id: x.stories.user_id, banned: false });
      card.append(h('p', { class: 'hint', text: 'السبب: ' + (x.reason || '-') }));
      if (u && u.id) row.append(h('button', { class: 'btn red', text: 'إيقاف صاحب الحساب', on: { click: async () => { await api('/rest/v1/rpc/admin_set_ban', { method: 'POST', body: JSON.stringify({ uid: u.id, flag: true }) }); toast('اتوقف'); } } }));
      row.append(h('button', { class: 'btn sec', text: 'تجاهل', on: { click: async () => { await api('/rest/v1/reports?id=eq.' + x.id, { method: 'DELETE' }); card.remove(); } } }));
      card.append(row); p.append(card);
    });
  }

  async function start(user) {
    await loadMe(user);
    if (!ME) { $('msg').textContent = 'حصلت مشكلة في تسجيل الدخول'; $('auth').hidden = false; return; }
    $('auth').hidden = true; $('shell').hidden = false;
    go('cam');
    cleanup().then(unread).then(l => setBadge(l.length)).catch(() => {});
    clearInterval(poll); poll = setInterval(async () => { try { const l = await unread(); setBadge(l.length); } catch (e) {} }, 25000);
  }
  window.addEventListener('load', async () => {
    const hs = hashSession();
    if (hs && /[?&]native=1/.test(location.search) && !NAT) { $('splash').hidden = true; bridge(location.hash); return; }
    setTimeout(async () => {
      $('splash').classList.add('out');
      if (hs) {
        S = hs; const r = await api('/auth/v1/user');
        if (r.ok) { const u = await r.json(); S.user = u; save(S); history.replaceState(null, '', location.pathname); return start(u); }
        S = null;
      }
      const raw = localStorage.getItem(KEY);
      if (raw) { S = JSON.parse(raw); if (await ensure()) { const r = await api('/auth/v1/user'); if (r.ok) return start(await r.json()); } save(null); }
      $('auth').hidden = false;
    }, hs ? 300 : 1500);
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  });
})();
