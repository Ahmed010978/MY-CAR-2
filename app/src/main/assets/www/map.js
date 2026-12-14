/* ---------- الخريطة ----------
   خريطة وحدة تعيش في الواجهة (مصغّرة وثابتة)، وإذا ضغطتها تكبر لملء الشاشة من نفس مكانها وبنفس النقطة.
   المكتبة MapLibre (محلية في vendor/maplibre)، والبلاطات من OpenFreeMap (مجانية، بلا مفتاح)، والبيانات © OpenStreetMap.
   هذا الملف يُحمَّل قبل app.js ويستخدم دواله وقت التشغيل فقط. */
'use strict';
const CarMap = (() => {
  const V = 'vendor/maplibre/';
  const abs = (p) => new URL(p, location.href).href;
  const DUR = 460; // مدة التكبير والتصغير
  let libP = null, readyP = null, map = null, host = null, full = null, slot = null;
  let open = false, busy = false, styleKey = '', offline = false, sel = null, follow = true, lastMe = null;
  const marks = new Map(); // key -> maplibregl.Marker

  /* 1.8.12: الوضع الخفيف (لو أندرويد قفل المتصفح الداخلي أكثر من مرة) يوقف الخريطة.
     وسياق الفحص يتفك بعده، عشان ما يحجز ذاكرة كرت الشاشة على الفاضي. */
  const mapOff = (() => { try { return !!(window.NativeBridge && NativeBridge.mapOff && NativeBridge.mapOff()); } catch (e) { return false; } })();
  const webgl = !mapOff && (() => {
    try {
      const c = document.createElement('canvas'); const g = c.getContext('webgl2') || c.getContext('webgl');
      const x = g && g.getExtension('WEBGL_lose_context'); if (x) x.loseContext();
      return !!g;
    } catch (e) { return false; }
  })();

  function addScript(src) {
    return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
  }
  function load() {
    if (libP) return libP;
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = V + 'maplibre-gl.css'; document.head.appendChild(css);
    libP = addScript(V + 'maplibre-gl.js').then(async () => {
      // إضافة تشكيل الحروف العربية: تُمرَّر كرابط blob لأن الـworker يحمّلها بنفسه
      try {
        const code = await (await fetch(V + 'mapbox-gl-rtl-text.js')).text();
        maplibregl.setRTLTextPlugin(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })), false);
      } catch (e) { /* بدون الإضافة تظهر الحروف العربية مفككة، والخريطة تشتغل */ }
    });
    libP.catch(() => { libP = null; });
    return libP;
  }
  const themeKey = () => (S.settings.night ? 'night' : 'day');
  const styleOf = async (k) => (await fetch(V + k + '.json')).json();

  /* وين نبدأ: موقعي الحالي ← مكان الوقوف ← البيت ← أول وجهة لها إحداثيات ← مدينة الصلاة ← الرياض */
  function coordsOf(d) { return d && d.address ? parseCoords(d.address) : null; }
  function startPoint() {
    if (fresh()) return [[geo.fix.lng, geo.fix.lat], 15];
    if (S.parking) return [[S.parking.lng, S.parking.lat], 14.5];
    const ds = S.destinations.map((d) => [d, coordsOf(d)]).filter(([, c]) => c);
    const h = ds.find(([d]) => d.icon === 'house') || ds[0];
    if (h) return [[h[1].lng, h[1].lat], 13.5];
    const c = (typeof CITIES !== 'undefined' && CITIES.find((x) => x[0] === S.settings.city)) || null;
    if (c) return [[c[3], c[2]], 11.5];
    return [[46.6753, 24.7136], 11.5];
  }

  /* ---------- الواجهة الكاملة ---------- */
  function buildFull() {
    full = document.createElement('div');
    full.className = 'map-full'; full.hidden = true;
    full.innerHTML = `
      <div class="mf-stage"></div>
      <div class="mf-top">
        <button class="mf-b mf-close" aria-label="رجوع">${icon('chevron-left', 28)}</button>
        <div class="mf-net" hidden>${icon('wifi-off', 18)}<span>الخريطة تحتاج إنترنت: شغّل نقطة اتصال الجوال</span></div>
      </div>
      <div class="mf-tools">
        <button class="mf-b" data-z="1" aria-label="تكبير">${icon('plus', 26)}</button>
        <button class="mf-b" data-z="-1" aria-label="تصغير">${icon('minus', 26)}</button>
        <button class="mf-b mf-me" aria-label="موقعي">${icon('locate-fixed', 24)}</button>
      </div>
      <div class="mf-sheet" hidden></div>
      <div class="mf-hint">اضغط مطوّلًا على أي مكان لتختاره</div>
      <div class="mf-attr">© OpenStreetMap · OpenFreeMap</div>`;
    document.body.appendChild(full);
    full.querySelector('.mf-close').onclick = () => collapse();
    full.querySelectorAll('[data-z]').forEach((b) => { b.onclick = () => map && map.easeTo({ zoom: map.getZoom() + Number(b.dataset.z), duration: 260 }); });
    full.querySelector('.mf-me').onclick = recenter;
  }

  function setOffline(v) {
    offline = v;
    if (full) full.querySelector('.mf-net').hidden = !v;
    if (slot) slot.classList.toggle('off', v);
  }

  function create() {
    host = document.createElement('div');
    host.className = 'map-host';
    const [center, zoom] = startPoint();
    styleKey = themeKey();
    return styleOf(styleKey).then((style) => {
      map = new maplibregl.Map({
        container: host, style, center, zoom, minZoom: 3, maxZoom: 18.5,
        attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
        interactive: true, fadeDuration: 150, trackResize: false,
      });
      map.touchZoomRotate.disableRotation();
      interactive(false);
      map.on('error', (e) => { const m = String((e && e.error && (e.error.message || e.error.status)) || ''); if (/fetch|network|Failed|0$/i.test(m) || !navigator.onLine) setOffline(true); });
      map.on('data', (e) => { if (offline && e.dataType === 'source' && e.isSourceLoaded) setOffline(false); });
      map.on('dragstart', () => { follow = false; });
      bindPress();
      window.addEventListener('online', () => setOffline(false));
      window.addEventListener('offline', () => setOffline(true));
      if (!navigator.onLine) setOffline(true);
      setInterval(refreshMe, 2000);
    });
  }

  function interactive(on) {
    const hs = ['dragPan', 'scrollZoom', 'boxZoom', 'doubleClickZoom', 'touchZoomRotate', 'keyboard'];
    hs.forEach((h) => (on ? map[h].enable() : map[h].disable()));
    if (on) map.touchZoomRotate.disableRotation();
  }

  /* ضغط مطوّل = اختيار نقطة (اللمس)، والزر الأيمن في المتصفح */
  function bindPress() {
    let t = null, p0 = null;
    const cancel = () => { clearTimeout(t); t = null; };
    map.on('touchstart', (e) => {
      if (!open || e.originalEvent.touches.length !== 1) { cancel(); return; }
      p0 = e.point; const ll = e.lngLat;
      cancel(); t = setTimeout(() => { t = null; if (navigator.vibrate) navigator.vibrate(18); pick({ kind: 'pin', lat: ll.lat, lng: ll.lng }); }, 560);
    });
    map.on('touchmove', (e) => { if (t && p0 && (Math.abs(e.point.x - p0.x) > 10 || Math.abs(e.point.y - p0.y) > 10)) cancel(); });
    map.on('touchend', cancel); map.on('touchcancel', cancel); map.on('movestart', (e) => { if (e.originalEvent && e.originalEvent.touches && e.originalEvent.touches.length > 1) cancel(); });
    map.on('contextmenu', (e) => { if (open) pick({ kind: 'pin', lat: e.lngLat.lat, lng: e.lngLat.lng }); });
    map.on('click', () => { if (open && sel) pick(null); });
  }

  /* ---------- العلامات ---------- */
  function el(cls, html, onTap) {
    const d = document.createElement('div');
    d.className = 'mk ' + cls; d.innerHTML = html;
    if (onTap) d.addEventListener('click', (e) => { if (!open) return; e.stopPropagation(); onTap(); });
    return d;
  }
  function put(key, lng, lat, make) {
    const old = marks.get(key);
    if (old) { old.setLngLat([lng, lat]); return old; }
    const m = new maplibregl.Marker({ element: make(), anchor: key === 'me' ? 'center' : 'bottom' }).setLngLat([lng, lat]).addTo(map);
    marks.set(key, m); return m;
  }
  function syncMarks() {
    if (!map) return;
    const keep = new Set();
    S.destinations.forEach((d) => {
      const c = coordsOf(d); if (!c) return;
      const k = 'd:' + d.id + ':' + d.icon + ':' + d.name; keep.add(k);
      put(k, c.lng, c.lat, () => el('mk-dest', `<i>${icon(d.icon, 20)}</i><b>${esc(d.name)}</b>`, () => pick({ kind: 'dest', id: d.id })));
    });
    S.cameras.forEach((c) => {
      const k = 'c:' + c.id; keep.add(k);
      put(k, c.lng, c.lat, () => el('mk-cam', `<i>${icon('cctv', 16)}</i>`, () => pick({ kind: 'cam', id: c.id })));
    });
    if (S.parking) {
      const k = 'p:' + S.parking.time; keep.add(k);
      put(k, S.parking.lng, S.parking.lat, () => el('mk-park', '<i>P</i>', () => pick({ kind: 'park' })));
    }
    if (sel && sel.kind === 'pin') { keep.add('pin'); put('pin', sel.lng, sel.lat, () => el('mk-pin', `<i>${icon('map-pin', 22)}</i>`)); }
    if (lastMe) keep.add('me');
    for (const [k, m] of marks) if (!keep.has(k)) { m.remove(); marks.delete(k); }
  }
  function refreshMe() {
    if (!map) return;
    const f = fresh() ? geo.fix : null;
    if (!f) { if (lastMe) { const m = marks.get('me'); if (m) m.remove(); marks.delete('me'); lastMe = null; } return; }
    const first = !lastMe;
    lastMe = { lat: f.lat, lng: f.lng };
    put('me', f.lng, f.lat, () => el('mk-me', '<i></i>'));
    if ((first || follow) && !sel && !map.isMoving()) map.easeTo({ center: [f.lng, f.lat], duration: first ? 0 : 900, ...(first ? { zoom: Math.max(map.getZoom(), 15) } : {}) });
  }
  function recenter() {
    follow = true;
    if (fresh()) { map.easeTo({ center: [geo.fix.lng, geo.fix.lat], zoom: Math.max(map.getZoom(), 15), duration: 700 }); return; }
    const [c, z] = startPoint();
    map.easeTo({ center: c, zoom: z, duration: 700 });
    toast(geo.state.hasGps === false ? 'هذا التابلت بلا GPS: نعرض البيت أو مدينتك' : 'لا توجد إشارة موقع الآن');
  }

  /* ---------- بطاقة المكان المختار ---------- */
  const fmtDist = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} م` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} كم`);
  const away = (lat, lng) => (fresh() ? ` · يبعد ${fmtDist(haversine(geo.fix, { lat, lng }))}` : '');
  const ll = (lat, lng) => `${lat.toFixed(6)},${lng.toFixed(6)}`;
  function pick(s) {
    sel = s; syncMarks();
    const sh = full.querySelector('.mf-sheet');
    full.classList.toggle('has-sheet', !!s);
    if (!s) { sh.hidden = true; return; }
    let ic = 'map-pin', title = '', sub = '', btns = '';
    const go = (label = 'انطلق') => `<button class="btn" data-mf="nav">${icon('navigation', 20)}${label}</button>`;
    if (s.kind === 'dest') {
      const d = S.destinations.find((x) => x.id === s.id); if (!d) { pick(null); return; }
      const c = coordsOf(d); ic = d.icon; title = esc(d.name); sub = 'من وجهاتك' + away(c.lat, c.lng);
      btns = go() + `<button class="btn ghost" data-mf="phone">${icon('send', 18)}أرسل للجوال</button>`;
      s.dest = d; map.easeTo({ center: [c.lng, c.lat], duration: 500 });
    } else if (s.kind === 'cam') {
      const c = S.cameras.find((x) => x.id === s.id); if (!c) { pick(null); return; }
      ic = 'cctv'; title = esc(c.name); sub = (c.limit ? `السرعة المحددة ${c.limit} كم/س` : 'كاميرا محفوظة') + away(c.lat, c.lng);
    } else if (s.kind === 'park') {
      const p = S.parking; ic = 'square-parking'; title = 'سيارتك هنا';
      sub = `وقفت ${new Date(p.time).toLocaleTimeString('ar-SA', { hour: 'numeric', minute: '2-digit' })}` + away(p.lat, p.lng);
      btns = `<button class="btn" data-mf="walk">${icon('footprints', 20)}امشِ لها</button>`;
    } else {
      title = 'المكان اللي اخترته'; sub = `<span class="num" dir="ltr">${ll(s.lat, s.lng)}</span>` + away(s.lat, s.lng);
      s.dest = { name: 'المكان المختار', address: ll(s.lat, s.lng) };
      btns = go() + `<button class="btn ghost" data-mf="save">${icon('bookmark-plus', 18)}احفظه في وجهاتي</button>`
        + `<button class="btn ghost" data-mf="phone">${icon('send', 18)}أرسل للجوال</button>`;
    }
    sh.innerHTML = `<div class="mf-si">${icon(ic, 24)}</div><div class="grow"><b>${title}</b><span>${sub}</span></div>
      <div class="mf-acts">${btns}</div><button class="mf-x" aria-label="إغلاق">${icon('x', 22)}</button>`;
    sh.hidden = false;
    sh.querySelector('.mf-x').onclick = () => pick(null);
    const a = (k, f) => { const b = sh.querySelector(`[data-mf="${k}"]`); if (b) b.onclick = f; };
    a('nav', () => navigate(s.dest));
    a('phone', async () => { if (await requireUnlock()) sendToPhone(s.dest); });
    a('walk', () => openUrl(`https://www.google.com/maps/dir/?api=1&destination=${S.parking.lat},${S.parking.lng}&travelmode=walking`));
    a('save', async () => {
      if (!(await requireUnlock())) return;
      const n = S.destinations.filter((d) => /^مكان محفوظ/.test(d.name)).length + 1;
      const d = { id: uid(), name: `مكان محفوظ ${n}`, address: ll(s.lat, s.lng), icon: 'map-pin', pinned: false };
      S.destinations.push(d); save();
      toast('انحفظ في وجهاتك. تقدر تغيّر اسمه من «كل الوجهات»');
      pick({ kind: 'dest', id: d.id });
    });
  }

  /* ---------- التكبير والتصغير ---------- */
  const rectOf = (r) => `inset(${r.top}px ${innerWidth - r.right}px ${innerHeight - r.bottom}px ${r.left}px round 20px)`;
  const padOf = (r) => ({ top: r.top, left: r.left, right: innerWidth - r.right, bottom: innerHeight - r.bottom });
  let miniZoom = null;
  /* مستطيل البداية: الخريطة المصغّرة إن كانت ظاهرة الآن، وإلا مستطيل في وسط الشاشة (فتح الخريطة من أي واجهة) */
  function startRect() {
    if (slot && slot.isConnected) {
      const r = slot.getBoundingClientRect();
      if (r.width > 40 && r.height > 40) return r;
    }
    return { top: innerHeight * 0.3, bottom: innerHeight * 0.7, left: innerWidth * 0.3, right: innerWidth * 0.7 };
  }
  function expand() {
    if (!map || open || busy) return;
    busy = true; open = true;
    const r = startRect();
    miniZoom = map.getZoom();
    full.hidden = false;
    full.style.transition = 'none';
    full.style.clipPath = rectOf(r);
    full.querySelector('.mf-stage').appendChild(host);
    map.resize();
    map.jumpTo({ padding: padOf(r) }); // نفس النقطة تبقى تحت إصبعك
    full.getBoundingClientRect();
    requestAnimationFrame(() => {
      full.classList.add('on');
      full.style.transition = `clip-path ${DUR}ms cubic-bezier(.2,.8,.15,1)`;
      full.style.clipPath = 'inset(0 0 0 0 round 0)';
      map.easeTo({ padding: { top: 0, left: 0, right: 0, bottom: 0 }, zoom: miniZoom + 0.7, duration: DUR, easing: (t) => 1 - Math.pow(1 - t, 3) });
      setTimeout(() => { busy = false; interactive(true); syncMarks(); }, DUR + 20);
    });
  }
  function collapse() {
    if (!open || busy) return;
    busy = true; pick(null); interactive(false);
    const done = () => {
      open = false; busy = false;
      full.classList.remove('on'); full.hidden = true; full.style.clipPath = '';
      if (slot && slot.isConnected) slot.appendChild(host);
      map.jumpTo({ padding: { top: 0, left: 0, right: 0, bottom: 0 } });
      map.resize();
    };
    const r = startRect();
    full.classList.remove('on');
    full.style.transition = `clip-path ${DUR - 80}ms cubic-bezier(.5,0,.75,.2)`;
    full.style.clipPath = rectOf(r);
    map.easeTo({ padding: padOf(r), zoom: miniZoom != null ? miniZoom : map.getZoom() - 0.7, duration: DUR - 80 });
    setTimeout(done, DUR - 60);
  }

  /* ---------- الربط مع الواجهة ---------- */
  /* تحميل المكتبة وبناء الخريطة مرة وحدة (من أي واجهة) */
  function ensure() {
    if (!readyP) {
      readyP = load().then(() => { buildFull(); return create(); }).catch((e) => {
        readyP = null; host = null; map = null;
        if (full) { full.remove(); full = null; }
        throw e;
      });
    }
    return readyP;
  }
  /* يفتح الخريطة بملء الشاشة من أي واجهة. يرجع false لو الجهاز لا يدعم الخريطة (فيُستعمل بديل). */
  function openFull(onFail) {
    if (!webgl) return false;
    if (open || busy) return true;
    if (!map) toast('نحمّل الخريطة…');
    ensure().then(() => { syncMarks(); refreshMe(); expand(); })
      .catch(() => { toast('ما قدرنا نحمّل الخريطة'); if (onFail) onFail(); });
    return true;
  }
  function canOpen() { return webgl; }

  function placeholder(s, msg) { s.classList.add('none'); s.innerHTML = `<div class="mm-none">${icon('map', 30)}<span>${msg}</span></div>`; }
  function mount(s) {
    slot = s;
    if (!s) return;
    if (!webgl) { placeholder(s, mapOff ? 'الخريطة موقّفة في الوضع الخفيف. اضغط لفتح خرائط Google' : 'الخريطة ما تشتغل على هذا الجهاز. اضغط لفتح خرائط Google'); s.onclick = openGoogleMaps; return; }
    s.onclick = expand;
    s.insertAdjacentHTML('beforeend', `<div class="mm-off">${icon('wifi-off', 18)}<span>شغّل نقطة اتصال الجوال لتظهر الخريطة</span></div><div class="mm-attr">© OpenStreetMap</div>`);
    s.classList.toggle('off', offline);
    if (map) {
      if (!open) { s.appendChild(host); map.resize(); }
      if (themeKey() !== styleKey) { styleKey = themeKey(); styleOf(styleKey).then((st) => map.setStyle(st)); }
      syncMarks(); refreshMe();
      return;
    }
    ensure().then(() => {
      if (slot && slot.isConnected && !open) { slot.appendChild(host); map.resize(); }
      syncMarks(); refreshMe();
    }).catch(() => { readyP = null; host = null; if (full) { full.remove(); full = null; } if (slot && slot.isConnected) placeholder(slot, 'ما قدرنا نحمّل الخريطة'); });
  }
  /* ---------- خرائط Google بدل OpenStreetMap ----------
     الخريطة المصغّرة = Google Maps مضمّنة (تحتاج إنترنت). الضغط عليها يفتح تطبيق Google Maps الأصلي بملء الشاشة. */
  let gmTimer = null;
  const gmUrl = () => {
    let lat = 30.0444, lng = 31.2357; // القاهرة افتراضيًا لحين وصول أول موقع
    try { if (typeof geo !== 'undefined' && geo.fix) { lat = geo.fix.lat; lng = geo.fix.lng; } } catch (e) { /* افتراضي */ }
    return `https://maps.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}&z=15&hl=ar&output=embed`;
  };
  function gmMount(s) {
    slot = s;
    if (gmTimer) { clearInterval(gmTimer); gmTimer = null; }
    if (!s) return;
    s.onclick = null;
    s.classList.remove('none', 'off');
    if (navigator.onLine === false) {
      placeholder(s, 'لا يوجد إنترنت. اضغط لفتح خرائط Google');
      s.onclick = () => openGoogleMaps();
      return;
    }
    s.innerHTML = `<iframe class="gm-frame" src="${gmUrl()}" loading="lazy" referrerpolicy="no-referrer" allow="geolocation"></iframe>
      <button class="gm-cover" aria-label="افتح خرائط Google"></button>
      <div class="gm-tag">${icon('navigation', 14)}<span>خرائط Google</span></div>`;
    const cover = s.querySelector('.gm-cover');
    if (cover) cover.onclick = (e) => { e.stopPropagation(); openGoogleMaps(); };
    let shown = gmUrl();
    gmTimer = setInterval(() => { // نحدّث الموقع كل 30 ثانية لو اتحرّكنا
      if (!s.isConnected) { clearInterval(gmTimer); gmTimer = null; return; }
      const u = gmUrl(), f = s.querySelector('.gm-frame');
      if (f && u !== shown) { shown = u; f.src = u; }
    }, 30000);
  }
  return { mount: gmMount, expand: () => openGoogleMaps(), collapse: () => {}, openFull: (onFail) => { openGoogleMaps(); return true; }, canOpen: () => true, isOpen: () => false };
})();
