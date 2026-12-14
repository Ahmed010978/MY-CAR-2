/* وضع السيارة — تطبيق مستقل. بياناته منفصلة تمامًا ومحفوظة على الجهاز فقط. */
'use strict';

const STORE_KEY = 'carmode.v1';
const APP_ID = 'carmode';
const LOC = 'ar-u-nu-latn';
const native = window.NativeBridge || null;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => r.querySelectorAll(s);
const main = $('#main');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const pad = (n) => String(n).padStart(2, '0');
const DEG = '\u200E°م'; // علامة اتجاه تمنع انعكاس «°م» بجانب الأرقام
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/* ---------- البيانات ---------- */
const MUSIC_APPS = [
  ['system', 'تطبيق الموسيقى الافتراضي في الجهاز'],
  ['com.spotify.music', 'Spotify'],
  ['com.google.android.apps.youtube.music', 'YouTube Music'],
  ['com.anghami', 'أنغامي'],
  ['com.apple.android.music', 'Apple Music'],
];
const CALL_APPS = [
  ['dialer', 'تطبيق الهاتف في الجهاز (إن وُجد)'],
  ['com.whatsapp', 'WhatsApp'],
  ['contacts', 'جهات الاتصال'],
];
const ASSIST_APPS = [
  ['system', 'المساعد الافتراضي في الجهاز'],
  ['com.google.android.apps.bard', 'Gemini'],
  ['com.google.android.googlequicksearchbox', 'تطبيق Google'],
];
const ICONS = ['house', 'building-2', 'star', 'moon-star', 'shopping-cart', 'fuel', 'hospital', 'graduation-cap', 'coffee', 'dumbbell', 'users', 'plane'];
const LEGACY = { '🏠': 'house', '🏢': 'building-2', '⭐': 'star', '🕌': 'moon-star', '🛒': 'shopping-cart', '⛽': 'fuel', '🏥': 'hospital', '🎓': 'graduation-cap', '☕': 'coffee', '🏋️': 'dumbbell', '👪': 'users', '✈️': 'plane' };

function defaultReminders() {
  return [
    { id: uid(), title: 'انتهاء الاستمارة', date: '', targetKm: 0, intervalKm: 0, icon: 'calendar-clock' },
    { id: uid(), title: 'انتهاء التأمين', date: '', targetKm: 0, intervalKm: 0, icon: 'shield-check' },
    { id: uid(), title: 'الفحص الدوري', date: '', targetKm: 0, intervalKm: 0, icon: 'wrench' },
    { id: uid(), title: 'تغيير الزيت', date: '', targetKm: 0, intervalKm: 5000, icon: 'droplet' },
  ];
}
function defaults() {
  return {
    version: 4,
    destinations: [
      { id: uid(), name: 'البيت', address: '', icon: 'house', pinned: true },
      { id: uid(), name: 'العمل', address: '', icon: 'building-2', pinned: true },
    ],
    cameras: [],
    parking: null,
    reminders: defaultReminders(),
    obd: null, // { address, name, type, auto }
    knownDtc: [],
    carLog: [],
    today: { date: todayKey(), km: 0 },
    settings: {
      navApp: 'google', musicApp: 'system', musicCustom: '', callApp: 'dialer', callCustom: '',
      assistApp: 'system', clock24: false, keepScreenOn: true, night: true, theme: '', unlockMinutes: 5,
      gps: true, speedLimit: 120, overspeedAlert: true, overspeedMargin: 5,
      cameraAlert: true, alertDistance: 500, voice: true, city: 'cairo', carAlerts: true,
      engineCc: 1600, fuelCal: 100, // 1.9.0: سعة المحرك (سم³) ومعامل معايرة استهلاك الوقود (٪)
      car: null, // { make, model, year, body } — من صفحة «سيارتي»
      dockApps: [], // 1.8.4: تطبيقات مثبّتة في الشريط [{ pkg, cls, label, icon }]
      dock: null, // 1.8.9: ترتيب الشريط (من اليمين): مفاتيح DOCK_ITEMS أو 'app:pkg/cls'
      layout: 'smart', // 1.8.11: شكل الرئيسية (HOME_LAYOUTS)
    },
  };
}
/* الثيمات: [المفتاح، الاسم، لون الخلفية، لون التمييز]. التصميم واحد والألوان بس تتغير (styles.css). */
const THEMES = [
  ['blue', 'الأزرق', '#06080d', '#4c8dff'], ['gold', 'الذهبي', '#000000', '#e3b15c'], ['navy', 'الكحلي', '#061322', '#2ec4b6'],
  ['red', 'الأحمر', '#0b0708', '#ff3b4e'], ['lilac', 'الليلكي', '#0a0812', '#a48bff'],
  ['day', 'النهاري', '#eef1f6', '#2f6bff'], ['sand', 'الرملي', '#f2ede4', '#c47a17'],
];
const DAY_THEMES = ['day', 'sand'];
const DOCK_TOTAL = 12; // أزرار الشريط (غير «متوقفة؟»)
const DOCK_DEFAULT = ['gmaps', 'waze', 'music', 'calls', 'assist', 'cameras', 'carstatus', 'zlink', 'apps', 'tools'];
const dockAppKey = (a) => `app:${a.pkg}/${a.cls || ''}`;
/* أزرار الشريط المتاحة: [اللون، الأيقونة، الاسم، شرط الظهور] — المفتاح نفسه اسم الأمر في actions */
const DOCK_ITEMS = {
  gmaps: ['g-maps', 'map', 'الخرائط'],
  waze: ['g-waze', 'navigation', 'Waze', () => hasWaze()],
  music: ['g-music', 'music', 'الموسيقى'],
  calls: ['g-phone', 'phone', 'الاتصال'],
  assist: ['g-assist', 'sparkles', 'المساعد'],
  cameras: ['g-saher', 'cctv', 'ساهر', () => hasLocation()],
  carstatus: ['g-car', 'activity', 'حالة السيارة'],
  apps: ['g-apps', 'grid-3x3', 'التطبيقات'],
  tools: ['g-more', 'layout-grid', 'المزيد'],
  settings: ['g-set', 'settings', 'الإعدادات'],
  drive: ['g-drive', 'gauge', 'العدّاد'],
  dests: ['g-dest', 'map-pin', 'الوجهات'],
  reminders: ['g-rem', 'bell-ring', 'التذكيرات'],
  nearby: ['g-near', 'map-pinned', 'القريب مني'],
  parking: ['g-parkd', 'square-parking', 'وين سيارتي', () => hasLocation()],
  share: ['g-share', 'share-2', 'أرسل موقعي', () => hasLocation()],
  carplay: ['g-send', 'send', 'للجوال'],
  zlink: ['g-car', 'smartphone', 'CarPlay', () => hasZlink()], // يفتح ZLink (يظهر فقط لو مثبّت على الشاشة)
};
function normalize(d) {
  const base = defaults();
  const out = { ...base, ...d, version: 4, settings: { ...base.settings, ...(d.settings || {}) } };
  out.destinations = (out.destinations || []).map((x) => ({ ...x, icon: LEGACY[x.icon] || (ICONS.includes(x.icon) ? x.icon : 'star') }));
  out.cameras = Array.isArray(out.cameras) ? out.cameras : [];
  out.reminders = (Array.isArray(d.reminders) ? d.reminders : base.reminders)
    .map((r) => ({ ...r, targetKm: Number(r.targetKm) || 0, intervalKm: Number(r.intervalKm) || 0 }));
  out.lastOdometer = out.lastOdometer && Number.isFinite(out.lastOdometer.km) ? out.lastOdometer : null; // { km, at, acc }
  out.odoAcc = Number(out.odoAcc) > 0 ? Number(out.odoAcc) : 0; // مجموع المسافة المقطوعة (متر) منذ بدء التتبع
  out.knownDtc = Array.isArray(out.knownDtc) ? out.knownDtc : [];
  out.carLog = Array.isArray(out.carLog) ? out.carLog.slice(0, 40) : [];
  // 1.9.0: السائقون (كل سائق باسمه وإعداداته) وإجمالي استهلاك الوقود
  out.profiles = Array.isArray(out.profiles) ? out.profiles.filter((x) => x && x.id && x.name) : [];
  if (!out.profiles.some((x) => x.id === out.activeProfile)) out.activeProfile = null;
  out.fuelTotal = out.fuelTotal && Number.isFinite(out.fuelTotal.liters) ? out.fuelTotal : { liters: 0, km: 0 };
  // 1.9.0: مواقيت مصر. أول مرة: لو المدينة كانت الافتراضية القديمة (الرياض) نحوّلها للإسكندرية (غيّرها من الإعدادات)
  if (!out.settings.egyptCity) { out.settings.egyptCity = true; if (out.settings.city === 'riyadh') out.settings.city = 'alex'; }
  out.settings.engineCc = Number(out.settings.engineCc) > 0 ? Number(out.settings.engineCc) : 1600;
  out.settings.fuelCal = Number(out.settings.fuelCal) > 0 ? Number(out.settings.fuelCal) : 100;
  if (!out.today || out.today.date !== todayKey()) out.today = { date: todayKey(), km: 0 };
  // 1.8.3: الثيمات. من كان على النهاري قبل يبقى عليه.
  if (!THEMES.some(([k]) => k === out.settings.theme)) out.settings.theme = out.settings.night === false ? 'day' : 'blue';
  out.settings.night = !DAY_THEMES.includes(out.settings.theme);
  out.settings.dockApps = Array.isArray(out.settings.dockApps) ? out.settings.dockApps.filter((a) => a && a.pkg) : [];
  // 1.8.9: الشريط قابل للترتيب. أول مرة: الترتيب الأصلي، والتطبيقات المثبّتة قبل «التطبيقات»
  let dock = Array.isArray(out.settings.dock) ? out.settings.dock.slice() : null;
  if (!dock) {
    dock = DOCK_DEFAULT.slice();
    dock.splice(dock.indexOf('apps'), 0, ...out.settings.dockApps.map(dockAppKey));
  }
  // 1.8.16: زر CarPlay (ZLink) يُضاف مرة واحدة للشريط الموجود؛ ويظهر فعليًا فقط لو ZLink مثبّت
  if (!out.settings.zlinkAdded) {
    out.settings.zlinkAdded = true;
    if (!dock.includes('zlink')) { const at = dock.indexOf('apps'); dock.splice(at >= 0 ? at : dock.length, 0, 'zlink'); }
  }
  const appKeys = out.settings.dockApps.map(dockAppKey);
  dock = dock.filter((k, i) => dock.indexOf(k) === i && (DOCK_ITEMS[k] || appKeys.includes(k)));
  if (!dock.includes('tools')) dock.push('tools'); // «المزيد» دايم موجود عشان ما يضيع شي
  out.settings.dock = dock;
  out.settings.dockApps = out.settings.dockApps.filter((a) => out.settings.dock.includes(dockAppKey(a)));
  return out;
}
function load() {
  // 1.8.10: التثبيت الجديد لازم يمر على normalize بعد (فيه يتجهّز ترتيب الشريط)، وإلا الرئيسية تطيح
  try { const raw = localStorage.getItem(STORE_KEY); return normalize(raw ? JSON.parse(raw) : defaults()); } catch (e) { return normalize(defaults()); }
}
let S = load();
/* ---------- السائقون (1.9.0) ----------
   كل سائق: اسم + نسخة من الإعدادات اللي تخص شكل البرنامج وتفضيلاته (مش بيانات السيارة نفسها).
   أي تغيير يحصل والسائق مختار بيتحفظ له تلقائيًا في save(). */
const PROFILE_KEYS = ['theme', 'layout', 'dock', 'dockApps', 'clock24', 'voice', 'city', 'speedLimit', 'overspeedAlert', 'overspeedMargin',
  'cameraAlert', 'alertDistance', 'carAlerts', 'navApp', 'musicApp', 'musicCustom', 'callApp', 'callCustom', 'assistApp'];
const PROFILE_COLORS = ['#4c8dff', '#3ccf7f', '#e9b45a', '#ff7a7a', '#b58cff', '#40d0d0', '#ff9f5a', '#8aa1ff'];
const clone = (o) => JSON.parse(JSON.stringify(o));
function activeProfile() { return (S.profiles || []).find((x) => x.id === S.activeProfile) || null; }
function snapshotProfile() {
  const pr = activeProfile(); if (!pr) return;
  const data = {};
  PROFILE_KEYS.forEach((k) => { if (S.settings[k] !== undefined) data[k] = clone(S.settings[k]); });
  data.destinations = clone(S.destinations || []);
  pr.data = data;
}
const save = () => { try { snapshotProfile(); } catch (e) { /* لا نكسر الحفظ */ } localStorage.setItem(STORE_KEY, JSON.stringify(S)); };

/* ---------- واجهة عامة ---------- */
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, 3200);
}
let modalResolve = null;
function ask(text, yes = 'موافق', ic = 'square-parking') {
  $('#modalIcon').innerHTML = icon(ic, 34);
  $('#modalText').textContent = text; $('#modalYes').textContent = yes; $('#modal').hidden = false;
  return new Promise((res) => { modalResolve = res; });
}
function closeModal(v) { $('#modal').hidden = true; if (modalResolve) { modalResolve(v); modalResolve = null; } }
$('#modalYes').onclick = () => closeModal(true);
$('#modalNo').onclick = () => closeModal(false);

function applyTheme() {
  const th = S.settings.theme || 'blue';
  S.settings.night = !DAY_THEMES.includes(th); // الخريطة وغيرها تقرأ night
  document.body.dataset.theme = th;
  document.body.classList.toggle('day', !S.settings.night);
  if (native) native.setKeepScreenOn(!!S.settings.keepScreenOn);
}

/* ---------- الصوت ---------- */
function beep(urgent = false) {
  // نغمة النظام الأصلية أولًا (تعمل دائمًا ولا تتأثر بسياسة Autoplay في WebView)
  try { if (native && native.playTone) { native.playTone(!!urgent); return; } } catch (e) { /* نكمل بـ WebAudio */ }
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    (urgent ? [0, 0.22, 0.44] : [0, 0.25]).forEach((t, i) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = i % 2 ? 1180 : 880; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.35, ctx.currentTime + t);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.18);
    });
  } catch (e) { /* لا صوت */ }
}
function say(text, urgent = false) {
  beep(urgent);
  if (!S.settings.voice) return;
  setTimeout(() => {
    if (native && native.speak && native.speak(text)) return;
    if (!native && window.speechSynthesis) {
      const u = new SpeechSynthesisUtterance(text); u.lang = 'ar-SA';
      speechSynthesis.cancel(); speechSynthesis.speak(u);
    }
  }, 500);
}
const ttsStatus = () => (native && native.ttsStatus ? native.ttsStatus() : (window.speechSynthesis ? 'browser' : 'none'));

/* ---------- قفل التعديل (وضع التوقف) ----------
   التعديل والكتابة مقفلان افتراضيًا، ولا يُفتحان إلا بعد تأكيدك أن السيارة متوقفة،
   ثم يُقفلان تلقائيًا بعد دقائق. إن كانت قطعة OBD متصلة، يرفض الفتح والسيارة تتحرك. */
let unlockedUntil = 0;
const isUnlocked = () => unlockedUntil > Date.now();
async function unlock() {
  const v = curSpeed();
  if (v != null && v > 5) {
    toast('السيارة تتحرك الآن. أوقفها أولًا ثم افتح التعديل.');
    return false;
  }
  const ok = await ask('هل السيارة متوقفة الآن في مكان آمن؟ لا تكتب أو تغيّر الإعدادات أثناء القيادة.', 'نعم، السيارة متوقفة');
  if (!ok) return false;
  unlockedUntil = Date.now() + Number(S.settings.unlockMinutes || 5) * 60000;
  render();
  return true;
}
function lock(auto = false) {
  unlockedUntil = 0;
  if (auto) toast('أُقفل التعديل تلقائيًا');
  if (['edit', 'settings'].includes(view)) go('home'); else render();
}
async function requireUnlock() { return isUnlocked() || unlock(); }
async function toggleLock() { if (isUnlocked()) lock(); else await unlock(); }

/* ---------- الموقع والسرعة (GPS إن وُجد) ---------- */
const geo = { state: { hasGps: null, permission: null, enabled: null, active: false }, fix: null, fixAt: 0, lastGpsAt: 0, speedKmh: null, prev: null, watch: null };
const trip = { distance: 0, moving: 0, max: 0 };
const fresh = () => geo.fix && Date.now() - geo.fixAt < 10000;
const hasLocation = () => geo.state.hasGps !== false || !!fresh();
function haversine(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function startGeo() {
  if (!S.settings.gps) return;
  if (native && native.hasGpsHardware && !native.hasGpsHardware()) {
    // التابلت بلا GPS: لا نطلب إذن الموقع بلا فائدة. السرعة تأتي من قطعة OBD.
    geo.state = { hasGps: false, permission: null, enabled: null, active: false };
    return;
  }
  if (native && native.startLocation) { native.startLocation(); return; }
  if (!navigator.geolocation) { geo.state = { hasGps: false, permission: false, enabled: false, active: false }; return; }
  geo.state = { hasGps: true, permission: true, enabled: true, active: true };
  geo.watch = navigator.geolocation.watchPosition(
    (p) => handleFix({ lat: p.coords.latitude, lng: p.coords.longitude, speed: p.coords.speed, accuracy: p.coords.accuracy, bearing: p.coords.heading, provider: 'gps', time: p.timestamp }),
    (err) => { geo.state = { ...geo.state, permission: err.code !== 1, active: false }; updateLive(); },
    { enableHighAccuracy: true, maximumAge: 0 });
}
function stopGeo() {
  if (native && native.stopLocation) native.stopLocation();
  else if (geo.watch != null) { navigator.geolocation.clearWatch(geo.watch); geo.watch = null; }
  geo.state = { ...geo.state, active: false }; geo.speedKmh = null; geo.fix = null;
  updateLive();
}
window.onNativeGpsState = (st) => { geo.state = st; updateLive(); };
window.onNativeLocation = (loc) => handleFix(loc);
function handleFix(loc) {
  const now = loc.time || Date.now();
  if (loc.provider === 'network' && Date.now() - geo.lastGpsAt < 6000) return; // نفضّل GPS
  const isGps = loc.provider !== 'network';
  if (isGps) geo.lastGpsAt = Date.now();
  let kmh = null;
  if (isGps) {
    if (loc.speed != null && loc.speed >= 0) kmh = loc.speed * 3.6;
    else if (geo.prev) { const dt = (now - geo.prev.time) / 1000; if (dt > 0.5 && dt < 10) kmh = (haversine(geo.prev, loc) / dt) * 3.6; }
    if (kmh != null && kmh < 3) kmh = 0;
  }
  if (geo.prev && isGps && loc.accuracy <= 50 && !obdFresh('speed')) {
    const dt = (now - geo.prev.time) / 1000;
    const d = haversine(geo.prev, loc);
    if (kmh > 3 && dt > 0 && dt < 10 && d < 70 * dt) { trip.distance += d; trip.moving += dt; addToday(d); }
  }
  if (kmh != null && !obdFresh('speed')) trip.max = Math.max(trip.max, kmh);
  geo.prev = { lat: loc.lat, lng: loc.lng, time: now };
  geo.fix = loc; geo.fixAt = Date.now(); geo.speedKmh = kmh;
  geo.state = { ...geo.state, active: true };
  checkCameras(loc);
  if (!obdFresh('speed')) checkOverspeed(kmh);
  updateLive();
}

/* ---------- قطعة OBD-II (ELM327 عبر Bluetooth) ---------- */
const OBD_KEYS = {
  speed: ['السرعة', 'كم/س', 'gauge'], rpm: ['دورات المحرك', 'rpm', 'activity'], coolant: ['حرارة المحرك', DEG, 'thermometer'],
  volt: ['بطارية 12 فولت', 'V', 'zap'], fuel: ['الوقود', '٪', 'fuel'], fuelL: ['الوقود', 'لتر', 'fuel'], hvBattery: ['بطارية الهايبرد', '٪', 'leaf'],
  oilTemp: ['حرارة الزيت', DEG, 'droplet'], intake: ['حرارة الهواء الداخل', DEG, 'wind'], ambient: ['حرارة الجو', DEG, 'thermometer-sun'],
  ecuVolt: ['جهد كمبيوتر السيارة', 'V', 'cpu'], load: ['حمل المحرك', '٪', 'engine'], throttle: ['فتحة الخانق', '٪', 'gauge'],
  fuelRate: ['استهلاك الوقود', 'لتر/س', 'fuel'], map: ['ضغط المنفذ', 'kPa', 'gauge'], maf: ['تدفق الهواء', 'غ/ث', 'wind'],
  runtime: ['منذ تشغيل المحرك', 'دقيقة', 'timer'], odometer: ['عداد المسافة', 'كم', 'milestone'],
  clrDist: ['منذ آخر مسح للأعطال', 'كم', 'route'], milDist: ['مسافة ولمبة العطل مضاءة', 'كم', 'triangle-alert'],
};
const obd = { state: 'off', msg: '', device: null, info: {}, v: {}, at: {}, supported: [], dtc: null, log: [], found: [], scan: 'idle', milWas: false, raw: {} };
const TANK_CAPACITY_L = 60;
// آخر قراءة وقود صحيحة: نسترجعها عند بدء التشغيل أو انقطاع الاتصال
function restoreLastFuel() {
  const lf = S.lastFuel;
  if (lf && typeof lf.pct === 'number' && lf.pct >= 0 && lf.pct <= 100) {
    obd.v.fuel = lf.pct;
    obd.v.fuelL = +((lf.pct / 100) * TANK_CAPACITY_L).toFixed(1);
    obd.at.fuel = lf.at || Date.now();
    obd.at.fuelL = obd.at.fuel;
  }
}
restoreLastFuel();
// متوسط الاستهلاك الموثوق (لتر/100كم): من الرحلة الحالية أو الإجمالي المحفوظ
function reliableAvgConsumption() {
  if (typeof fuel !== 'undefined' && fuel.km >= 1.0 && fuel.liters > 0.05) {
    const a = (fuel.liters / fuel.km) * 100;
    if (a >= 2 && a <= 45) return a;
  }
  if (S.fuelTotal && S.fuelTotal.km >= 2.0 && S.fuelTotal.liters > 0.1) {
    const a = (S.fuelTotal.liters / S.fuelTotal.km) * 100;
    if (a >= 2 && a <= 45) return a;
  }
  return null;
}
// المدى المتبقي (كم) = اللترات المتبقية × 100 ÷ متوسط الاستهلاك
function calcRemainingRange() {
  const liters = obd.v.fuelL, avg = reliableAvgConsumption();
  if (liters == null || liters <= 0 || avg == null || avg <= 0) return null;
  return Math.round((liters * 100) / avg);
}
const APP_VERSION = '1.9.1';
const obdFresh = (k, ms = 6000) => obd.v[k] != null && Date.now() - (obd.at[k] || 0) < ms;
const obdLive = () => obd.state === 'connected';
const obdLink = () => obd.state === 'connected' || obd.state === 'nocar'; // القطعة متصلة (حتى لو المحرك مطفأ) — يكفي لفحص الأعطال
const curSpeed = () => (obdFresh('speed', 5000) ? obd.v.speed : (geo.speedKmh != null && fresh() ? geo.speedKmh : null));
const speedSource = () => (obdFresh('speed', 5000) ? 'obd' : (geo.speedKmh != null && fresh() ? 'gps' : null));
const hhmm = (t) => new Date(t).toLocaleTimeString(LOC, { hour: 'numeric', minute: '2-digit', hour12: !S.settings.clock24 });

function fmtObd(k) {
  const v = obd.v[k];
  if (v == null || !obdFresh(k, k === 'odometer' || k === 'clrDist' || k === 'milDist' ? 600000 : 20000)) return '—';
  if (k === 'runtime') return String(Math.floor(v / 60));
  if (k === 'odometer' || k === 'clrDist' || k === 'milDist') return Math.round(v).toLocaleString('en-US');
  if (k === 'volt' || k === 'ecuVolt') return v.toFixed(1);
  if (k === 'fuelRate' || k === 'maf') return v.toFixed(1);
  return String(Math.round(v));
}

function obdAutoStart() {
  if (native && native.obdConnect && S.obd && S.obd.address && S.obd.auto !== false) native.obdConnect(S.obd.address, S.obd.type || 'auto');
}
function obdChoose(dev) {
  S.obd = { address: dev.address, name: dev.name || 'قطعة OBD', type: dev.type === 'le' ? 'le' : dev.type === 'classic' ? 'classic' : 'auto', auto: true };
  save();
  obd.state = 'connecting'; obd.info = {}; obd.dtc = null;
  if (native) native.obdConnect(S.obd.address, S.obd.type);
  go('carstatus');
}
function obdToggle() {
  if (!native || !S.obd) return;
  if (['off', 'perm'].includes(obd.state)) { S.obd.auto = true; save(); native.obdConnect(S.obd.address, S.obd.type || 'auto'); }
  else { S.obd.auto = false; save(); native.obdDisconnect(); }
}
function btStatus() {
  if (!native || !native.obdStatus) return null;
  try { return JSON.parse(native.obdStatus()); } catch (e) { return null; }
}

window.onObd = (e) => {
  switch (e.t) {
    case 'state': {
      const prev = obd.state;
      obd.state = e.state; obd.msg = e.msg || '';
      if (e.device && e.device.address) obd.device = e.device;
      if (e.state === 'connected' && prev !== 'connected') toast('تم الاتصال بالسيارة');
      if (e.state === 'lost' && prev === 'connected') logCar('warn', 'انقطع الاتصال بقطعة OBD', 'يعيد التطبيق المحاولة تلقائيًا');
      if (e.state !== 'connected') { obd.v.speed = null; obd.v.rpm = null; } // الوقود يبقى من آخر قراءة محفوظة
      if (e.device && e.device.name && S.obd && S.obd.address === e.device.address && S.obd.name !== e.device.name) { S.obd.name = e.device.name; save(); }
      if (['home', 'carstatus', 'obdpick'].includes(view)) render(); else updateLive();
      break;
    }
    case 'info': {
      const { t, ...rest } = e; Object.assign(obd.info, rest);
      if (rest.supported) obd.supported = rest.supported;
      if (view === 'carstatus') render();
      break;
    }
    case 'data': handleObdData(e.v || {}); break;
    case 'raw': { const o = obd.raw[e.cmd] || { n: 0, ok: 0 }; o.n++; if (e.val != null) o.ok++; o.raw = e.raw; o.val = e.val; o.at = Date.now(); obd.raw[e.cmd] = o; break; }
    case 'dtc': handleDtc(e); break;
    case 'cleared':
      if (e.ok === '1') { toast('تم مسح الأعطال، وجارٍ التأكد من انطفاء اللمبة'); logCar('ok', 'مُسحت رموز الأعطال', 'بطلب منك'); S.knownDtc = []; save(); }
      else { toast('لم تقبل السيارة مسح الرموز. أوقف المحرك وخلّي الكونتاكت ON (بدون تشغيل) ثم جرّب.'); native && native.obdRefreshDtc(); }
      break;
    case 'log':
      obd.log.push(`${new Date().toLocaleTimeString('en-GB')}  ${e.line}`);
      if (obd.log.length > 120) obd.log.shift();
      { const el = $('#obdLog'); if (el) el.textContent = obd.log.join('\n'); }
      break;
    case 'found':
      if (!obd.found.some((f) => f.address === e.address)) { obd.found.push(e); if (view === 'obdpick') render(); }
      break;
    case 'scan':
      obd.scan = e.state;
      if (e.state === 'noloc') toast('شغّل «الموقع» من الإعدادات السريعة ثم اضغط بحث (شرط أندرويد للبحث عن Bluetooth)');
      else if (e.state === 'btoff') toast('Bluetooth مغلق في الشاشة');
      else if (e.state === 'noperm') toast('اسمح بإذن «الأجهزة القريبة» ثم اضغط بحث');
      else if (e.state === 'nobt') toast('هذا الجهاز لا يدعم Bluetooth');
      if (view === 'obdpick') render();
      break;
    default:
  }
};
window.onObdPermission = (ok, how) => {
  if (!ok && how === 'settings') toast('فعّل «الأجهزة القريبة» (أو «الموقع» في أندرويد 11 وما قبل) من صفحة أذونات التطبيق ثم ارجع');
  else if (!ok && how !== 'sync') toast('بدون إذن «الأجهزة القريبة» لا يستطيع التطبيق الاتصال بالقطعة');
  if (['obdpick', 'carstatus', 'home'].includes(view)) render();
};

let lastObdSpeedAt = 0;
let lastTodaySave = 0;
/** عداد المسافات الحالي: من OBD (01A6) إن توفر، وإلا آخر قراءة + المسافة المقطوعة بعدها. null لو لا توجد قراءة. */
function currentOdometer() {
  if (obdFresh('odometer', 600000)) return obd.v.odometer;
  const o = S.lastOdometer;
  if (!o) return null;
  return o.km + Math.max(0, (S.odoAcc || 0) - (o.acc || 0)) / 1000;
}
function setOdometer(km) { S.lastOdometer = { km: Number(km), at: Date.now(), acc: S.odoAcc || 0 }; save(); }
function addToday(meters) {
  S.odoAcc = (S.odoAcc || 0) + meters;
  if (!S.today || S.today.date !== todayKey()) S.today = { date: todayKey(), km: 0 };
  S.today.km += meters / 1000;
  if (Date.now() - lastTodaySave > 30000) { lastTodaySave = Date.now(); save(); }
}
function handleObdData(v) {
  const now = Date.now();
  for (const [k, val] of Object.entries(v)) {
    if (val == null || Number.isNaN(val)) continue;
    if (k === 'fuel') {
      const pct = Math.max(0, Math.min(100, Number(val)));
      const liters = +((pct / 100) * TANK_CAPACITY_L).toFixed(1);
      obd.v.fuel = pct; obd.v.fuelL = liters; obd.at.fuel = now; obd.at.fuelL = now;
      S.lastFuel = { pct, liters, at: now };
      save();
      continue;
    }
    if (k === 'odometer') {
      obd.v.odometer = Number(val); obd.at.odometer = now;
      S.lastOdometer = { km: Number(val), at: now, acc: S.odoAcc || 0 };
      save();
      checkReminders();
      continue;
    }
    obd.v[k] = val; obd.at[k] = now;
  }
  if (v.speed != null) {
    if (lastObdSpeedAt) {
      const dt = (now - lastObdSpeedAt) / 1000;
      if (dt > 0 && dt < 5) { const d = (v.speed / 3.6) * dt; trip.distance += d; if (v.speed > 3) trip.moving += dt; addToday(d); }
    }
    lastObdSpeedAt = now;
    trip.max = Math.max(trip.max, v.speed);
    checkOverspeed(v.speed);
  }
  accumFuel(now);
  checkCarAlerts();
  scheduleLive();
}
/* ---------- استهلاك الوقود (1.9.0) ----------
   من أدق مصدر تدعمه السيارة: معدل الوقود المباشر (PID 5E) ← حساس الهواء MAF ← تقدير من ضغط المنفذ MAP + دورات المحرك + حرارة الهواء.
   التقدير للبنزين فقط. يتحسن بتحديد سعة المحرك وبمعامل المعايرة (من «سيارتي»). */
const fuel = { t: 0, liters: 0, km: 0, dirty: false };
function fuelSource() {
  if (obdFresh('fuelRate', 4000)) return 'direct';
  if (obdFresh('maf', 4000)) return 'maf';
  if (obdFresh('map', 4000) && obdFresh('rpm', 4000)) return 'map';
  return null;
}
function airflowGs() { // جرام هواء/ثانية
  if (obdFresh('maf', 4000)) return obd.v.maf;
  if (obdFresh('map', 4000) && obdFresh('rpm', 4000)) {
    const iat = obdFresh('intake', 60000) ? obd.v.intake : 30;
    const ed = (Number(S.settings.engineCc) || 1600) / 1000;
    const imap = (obd.v.rpm * obd.v.map) / (iat + 273.15);
    return (imap / 120) * 0.8 * ed * 28.97 / 8.314; // كفاءة تعبئة 80٪ تقريبًا؛ المعايرة تصلح الباقي
  }
  return null;
}
function fuelRateLph() { // لتر/ساعة بعد المعايرة، أو null
  const cal = (Number(S.settings.fuelCal) || 100) / 100;
  if (obdFresh('fuelRate', 4000)) return obd.v.fuelRate * cal;
  const a = airflowGs(); if (a == null) return null;
  return ((a / 14.7) / 745) * 3600 * cal; // نسبة هواء/وقود 14.7، كثافة البنزين 745 غ/لتر
}
function accumFuel(now) {
  const r = fuelRateLph();
  if (r == null) { fuel.t = 0; return; }
  if (fuel.t) {
    const dt = (now - fuel.t) / 1000;
    if (dt > 0 && dt < 5) {
      const l = (r / 3600) * dt, km = ((obdFresh('speed', 3000) ? obd.v.speed : 0) / 3600) * dt;
      fuel.liters += l; fuel.km += km; fuel.dirty = true;
      S.fuelTotal.liters += l; S.fuelTotal.km += km;
    }
  }
  fuel.t = now;
}
function fuelInst() { // {val, unit} أو null
  const r = fuelRateLph(); if (r == null) return null;
  const sp = curSpeed();
  if (sp != null && sp >= 5) return { val: Math.min(99.9, (r / sp) * 100), unit: 'ل/100كم' };
  return { val: r, unit: 'ل/س' };
}
const FUEL_SRC = { direct: 'قراءة مباشرة من السيارة', maf: 'من حساس الهواء (MAF)', map: 'تقدير من ضغط المنفذ (MAP) — عدّل المعايرة من «سيارتي»' };
const fuelMeter = () => `<div class="card fuelcard">
  <div class="fm-head">${icon('fuel', 20)}<span>استهلاك الوقود</span></div>
  <div class="fm-main"><b class="fm-val" data-live="fuelinst">—</b><span class="fm-unit" data-live="fuelunit">ل/100كم</span></div>
  <div class="bar"><i class="blue" data-bar="fuelinst"></i></div>
  <div class="fm-row"><span>متوسط الرحلة <b data-live="fuelavg">—</b> <small>ل/100كم</small></span><span>مستهلك <b data-live="fuelused">0.00</b> <small>لتر</small></span></div>
  <div class="fm-row"><span>الوقود المتبقي <b data-live="fuelLiters">—</b> <small>لتر (<span data-live="fuelPct">—</span>٪)</small></span><span>المدى المتبقي <b data-live="fuelRange">—</b> <small>كم</small></span></div>
  <div class="fm-note" data-live="fuelnote"></div>
</div>`;

/* نجمّع تحديثات الشاشة: مرة كل إطار رسم بدل كل قراءة (يخفف الحمل على الشاشات الضعيفة) */
let liveRaf = 0;
function scheduleLive() {
  if (liveRaf) return;
  liveRaf = requestAnimationFrame(() => { liveRaf = 0; updateLive(); });
}

/* ---------- تنبيهات السيارة ---------- */
const carAlert = { last: {}, since: {} };
function logCar(level, title, detail = '') {
  S.carLog.unshift({ t: Date.now(), level, title, detail });
  S.carLog = S.carLog.slice(0, 40); save();
}
function carEvent(level, key, title, detail, cooldownMin = 10) {
  const now = Date.now();
  if (now - (carAlert.last[key] || 0) < cooldownMin * 60000) return;
  carAlert.last[key] = now;
  logCar(level, title, detail);
  showCarAlert(level, title, detail);
  if (S.settings.carAlerts) say(`تنبيه. ${title}. ${detail}`, level === 'crit');
}
/** شرط يجب أن يستمر عدة ثوانٍ قبل التنبيه (لتجاهل القراءات العابرة). */
function sustained(key, cond, ms) {
  if (!cond) { delete carAlert.since[key]; return false; }
  if (!carAlert.since[key]) carAlert.since[key] = Date.now();
  return Date.now() - carAlert.since[key] >= ms;
}
function checkCarAlerts() {
  if (!S.settings.carAlerts) return;
  const v = obd.v;
  if (obdFresh('coolant', 15000)) {
    if (sustained('cool2', v.coolant >= 112, 5000)) carEvent('crit', 'coolant-crit', 'حرارة المحرك مرتفعة جدًا', `${Math.round(v.coolant)} درجة. توقّف في مكان آمن وأطفئ المحرك`, 3);
    else if (sustained('cool1', v.coolant >= 105, 10000)) carEvent('warn', 'coolant-high', 'حرارة المحرك مرتفعة', `${Math.round(v.coolant)} درجة. خفّف الضغط على المحرك وراقبها`, 10);
  }
  if (obdFresh('volt', 15000)) {
    if (sustained('vlow', v.volt < 11.8, 15000)) carEvent('warn', 'volt-low', 'بطارية 12 فولت ضعيفة', `${v.volt.toFixed(1)} فولت. افحص البطارية قريبًا`, 30);
    if (sustained('vhigh', v.volt > 15.3, 15000)) carEvent('warn', 'volt-high', 'جهد الشحن مرتفع', `${v.volt.toFixed(1)} فولت. افحص نظام الشحن`, 30);
  }
  if (obdFresh('oilTemp', 15000) && sustained('oil', v.oilTemp >= 130, 10000)) carEvent('warn', 'oil-high', 'حرارة الزيت مرتفعة', `${Math.round(v.oilTemp)} درجة`, 10);
  if (obdFresh('fuel', 30000) && sustained('fuel', v.fuel <= 10, 20000)) carEvent('info', 'fuel-low', 'الوقود منخفض', `باقي تقريبًا ${Math.round(v.fuel)} بالمئة`, 60);
}
function handleDtc(e) {
  if (e.failed) { // السيارة ما ردّت: لا نقول «لا توجد أعطال» وهي ما اتفحصت أصلًا
    obd.dtc = null; obd.dtcFail = e.msg || 'تعذّرت قراءة الأعطال';
    if (['home', 'carstatus'].includes(view)) render();
    return;
  }
  obd.dtcFail = null;
  const prevKnown = new Set(S.knownDtc || []);
  obd.dtc = {
    stored: e.stored || [], pending: e.pending || [],
    permanent: e.permanent || (obd.dtc ? obd.dtc.permanent : []) || [],
    mil: !!e.mil, count: e.count != null ? e.count : (e.stored || []).length, at: Date.now(),
  };
  const all = [...new Set([...obd.dtc.stored, ...obd.dtc.pending])];
  const added = all.filter((c) => !prevKnown.has(c));
  if (added.length && S.settings.carAlerts) {
    const info = dtcInfo(added[0]);
    const title = added.length === 1 ? `عطل جديد في السيارة: ${added[0]}` : added.length === 2 ? 'عطلان جديدان في السيارة' : `${added.length} أعطال جديدة في السيارة`;
    carEvent(info.sev === 'high' ? 'crit' : 'warn', `dtc-${added.join(',')}`, title, `${info.text}${e.mil ? '، ولمبة فحص المحرك مضاءة' : ''}`, 1);
  } else if (obd.dtc.mil && !obd.milWas) carEvent('warn', 'mil', 'لمبة فحص المحرك مضاءة', 'افتح «حالة السيارة» لمعرفة السبب', 60);
  obd.milWas = obd.dtc.mil;
  S.knownDtc = all; save();
  if (['home', 'carstatus'].includes(view)) render();
}
function showCarAlert(level, title, detail) {
  const el = $('#carAlert');
  el.className = `car-alert ${level}`;
  el.innerHTML = `<span class="ca-ic">${icon(level === 'crit' ? 'octagon-alert' : level === 'info' ? 'fuel' : 'triangle-alert', 30)}</span>
    <span class="grow"><b>${esc(title)}</b><small>${esc(detail)}</small></span>
    <button class="ca-x" aria-label="إغلاق">${icon('x', 22)}</button>`;
  el.hidden = false;
  el.onclick = (ev) => { el.hidden = true; if (!ev.target.closest('.ca-x')) go('carstatus'); };
  clearTimeout(showCarAlert._t);
  showCarAlert._t = setTimeout(() => { el.hidden = true; }, level === 'crit' ? 60000 : 15000);
}
async function clearCodes() {
  if (!obdLink()) { toast('السيارة غير متصلة'); return; }
  const v = curSpeed();
  if (v != null && v > 0) { toast('أوقف السيارة أولًا'); return; }
  const ok = await ask('سيُمسح كل رموز الأعطال وتنطفئ لمبة فحص المحرك. المسح لا يصلح العطل نفسه؛ لو كان حقيقيًا ستعود اللمبة. يُفضّل أن تسجّل الرموز أو يقرأها الفني قبل مسحها. تأكد أن المحرك متوقف والكونتاكت ON. هل تريد المسح؟', 'امسح الأعطال', 'eraser');
  if (ok && native) { obd.dtc = null; obd.dtcFail = null; native.obdClearCodes(); toast('جارٍ مسح الأعطال وإطفاء اللمبة…'); if (view === 'carstatus') render(); }
}

/* ---------- تنبيهات تجاوز السرعة وكاميرات ساهر ---------- */
const alertState = { overSince: 0, lastOverVoice: 0, cams: {}, banner: false };
function nearestCamera(loc = geo.fix) {
  if (!loc || !S.cameras.length) return null;
  let best = null;
  for (const c of S.cameras) { const d = haversine(loc, c); if (!best || d < best.d) best = { c, d }; }
  return best;
}
function activeLimit() {
  const n = fresh() ? nearestCamera() : null;
  if (n && n.c.limit && n.d <= S.settings.alertDistance) return Number(n.c.limit);
  return Number(S.settings.speedLimit);
}
const isOver = () => { const v = curSpeed(); return v != null && v > activeLimit() + Number(S.settings.overspeedMargin); };
const roundDist = (d) => (d >= 1000 ? `${(d / 1000).toFixed(1)} كيلو` : `${Math.max(50, Math.round(d / 50) * 50)} متر`);
function checkCameras(loc) {
  const st = S.settings;
  if (!st.cameraAlert) return;
  for (const c of S.cameras) {
    const d = haversine(loc, c);
    const a = alertState.cams[c.id] || (alertState.cams[c.id] = { armed: true, lastD: null });
    const approaching = a.lastD == null || d <= a.lastD + 15;
    if (a.armed && d <= st.alertDistance && approaching) {
      say(`تنبيه، كاميرا ساهر بعد ${roundDist(d)}${c.limit ? `، السرعة المحددة ${c.limit}` : ''}`);
      a.armed = false;
    }
    if (!a.armed && d > st.alertDistance * 1.6) a.armed = true;
    if (a.lastD != null && Math.abs(d - a.lastD) > 3) a.approaching = d < a.lastD;
    a.lastD = d;
  }
}
function checkOverspeed(kmh) {
  const st = S.settings;
  if (st.overspeedAlert && kmh != null && kmh > activeLimit() + Number(st.overspeedMargin)) {
    if (!alertState.overSince) alertState.overSince = Date.now();
    if (Date.now() - alertState.overSince > 1200 && Date.now() - alertState.lastOverVoice > 30000) {
      const msg = `سرعتك ${Math.round(kmh)} والحد ${activeLimit()}`;
      showCarAlert('crit', 'تجاوز السرعة المحددة', msg);
      alertState.banner = true;
      say(`انتبه، ${msg}`, true);
      alertState.lastOverVoice = Date.now();
    }
  } else {
    alertState.overSince = 0;
    if (alertState.banner) { alertState.banner = false; const el = $('#carAlert'); if (el) el.hidden = true; }
  }
}
function speedMessage() {
  if (obdFresh('speed', 5000)) return ['ok', 'السرعة من عدّاد السيارة (OBD)'];
  const st = geo.state;
  if (geo.speedKmh != null && fresh()) return ['ok', `GPS متصل · دقة ±${Math.round(geo.fix.accuracy)} م`];
  if (S.obd && obd.state !== 'connected') return ['wait', 'السرعة تظهر بعد الاتصال بقطعة OBD'];
  if (!S.obd && st.hasGps === false) return ['warn', 'اربط قطعة OBD لعرض السرعة الحقيقية'];
  if (!S.settings.gps) return ['off', 'قياس السرعة متوقف من الإعدادات'];
  if (st.permission === false) return ['warn', 'اسمح للتطبيق بالوصول إلى الموقع لعرض السرعة'];
  if (st.enabled === false) return ['warn', 'شغّل «الموقع» من الإعدادات السريعة'];
  return ['wait', 'جارٍ البحث عن إشارة GPS…'];
}

/* ---------- حالة السيارة كنص ---------- */
function carState() {
  if (!native) return ['off', 'متاح في التطبيق على التابلت'];
  if (!S.obd) return ['off', 'اربط قطعة OBD لقراءة بيانات السيارة'];
  switch (obd.state) {
    case 'connecting': case 'init': return ['wait', 'جارٍ الاتصال بالقطعة…'];
    case 'nocar': return ['wait', 'القطعة جاهزة · شغّل السيارة'];
    case 'lost': return ['bad', 'انقطع الاتصال · يعيد المحاولة…'];
    case 'perm': return ['bad', 'يلزم إذن «الأجهزة القريبة»'];
    case 'connected': {
      const v = curSpeed();
      if (v != null && v > 3) return ['ok', `تسير · ${Math.round(v)} كم/س`];
      if (obdFresh('rpm') && obd.v.rpm > 300) return ['ok', 'متوقفة · المحرك يعمل'];
      return ['ok', 'متوقفة · جاهزة للانطلاق'];
    }
    default: return ['off', 'غير متصل · اضغط للاتصال'];
  }
}
function connChip() {
  if (!S.obd) return ['off', 'اربط السيارة', 'قطعة OBD'];
  switch (obd.state) {
    case 'connected': return ['ok', 'متصل بالسيارة', 'Bluetooth · OBD'];
    case 'nocar': return ['wait', 'القطعة متصلة', 'السيارة مطفأة'];
    case 'connecting': case 'init': return ['wait', 'جارٍ الاتصال', S.obd.name || 'OBD'];
    case 'lost': return ['bad', 'انقطع الاتصال', 'إعادة المحاولة…'];
    case 'perm': return ['bad', 'يلزم إذن', 'الأجهزة القريبة'];
    default: return ['off', 'غير متصل', S.obd.name || 'OBD'];
  }
}
function faultBadge() {
  const d = obd.dtc;
  if (!S.obd) return ['link', 'bluetooth', 'اربط القطعة'];
  if (!d) return ['idle', 'scan-search', obd.dtcFail ? 'تعذّرت قراءة الأعطال' : obdLink() ? 'جارٍ فحص الأعطال…' : 'فحص الأعطال عند الاتصال'];
  const n = new Set([...d.stored, ...d.pending]).size;
  if (n === 0 && !d.mil) return ['good', 'check', 'لا توجد أعطال مسجّلة'];
  return ['bad', 'triangle-alert', n ? `${n === 1 ? 'عطل واحد' : n === 2 ? 'عطلان' : `${n} أعطال`} · التفاصيل` : 'لمبة فحص المحرك مضاءة'];
}

/* ---------- تحديث العناصر الحية دون إعادة رسم الصفحة ---------- */
const fmtSpeed = () => { const v = curSpeed(); return v != null ? String(Math.round(v)) : '—'; };
function fmtDuration(sec) {
  const s = Math.round(sec); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)} س` : `${m}:${pad(s % 60)} د`;
}
const GAUGE_MAX = 200;
const G_R = 150, G_C = 2 * Math.PI * G_R, G_ARC = G_C * 0.75;
const setText = (sel, v) => $$(sel).forEach((el) => { if (el.textContent !== v) el.textContent = v; });
function bar(k, pct, color) {
  const p = pct > 0 ? Math.max(2, Math.min(100, pct)) : 0;
  $$(`[data-bar=${k}]`).forEach((el) => { el.style.width = `${p}%`; el.style.background = color || ''; });
  // المقاييس المقسّمة (نمط «قمرة القيادة»)
  $$(`[data-seg=${k}]`).forEach((el) => { const n = Math.round((p / 100) * el.children.length); for (let i = 0; i < el.children.length; i++) el.children[i].className = i < n ? 'on' : ''; el.style.color = color || ''; });
  // أقواس العدّادات
  $$(`[data-arc=${k}]`).forEach((el) => { el.setAttribute('stroke-dasharray', `${((Number(el.dataset.len) * p) / 100).toFixed(1)} ${el.dataset.c}`); el.style.stroke = color || ''; });
}
function updateLive() {
  const over = isOver();
  document.body.classList.toggle('over', over);
  setText('[data-live=speed]', fmtSpeed());
  setText('[data-live=limit]', String(activeLimit()));
  const [kind, msg] = speedMessage();
  $$('[data-live=gps]').forEach((el) => { el.textContent = msg; el.dataset.kind = kind; });
  // بيانات OBD
  for (const k of Object.keys(OBD_KEYS)) if (k !== 'speed') setText(`[data-obd=${k}]`, fmtObd(k));
  const sp = curSpeed();
  bar('speed', sp != null ? (sp / 200) * 100 : 0);
  if (obdFresh('coolant', 20000)) { const c = obd.v.coolant; bar('coolant', ((c - 40) / 80) * 100, c >= 105 ? '#ff6b6b' : c >= 100 ? '#ffb020' : null); } else bar('coolant', 0);
  if (obdFresh('volt', 20000)) { const b = obd.v.volt; bar('volt', ((b - 11) / 4) * 100, b < 11.8 || b > 15.3 ? '#ff6b6b' : b < 12.2 ? '#ffb020' : null); } else bar('volt', 0);
  if (obdFresh('rpm', 20000)) { const r = obd.v.rpm; bar('rpm', (r / 8000) * 100, r >= 6000 ? '#ff6b6b' : null); } else bar('rpm', 0);
  if (obd.v.fuel != null) { // آخر قراءة تبقى ظاهرة حتى مع انقطاع الاتصال
    const f = obd.v.fuel;
    const liters = obd.v.fuelL != null ? obd.v.fuelL : +((f / 100) * TANK_CAPACITY_L).toFixed(1);
    bar('fuel', f, f <= 10 ? '#ff6b6b' : f <= 20 ? '#ffb020' : null);
    setText('[data-live=fuelPct]', String(Math.round(f)));
    setText('[data-live=fuelLiters]', liters.toFixed(1));
    const rng = calcRemainingRange();
    setText('[data-live=fuelRange]', rng != null ? String(rng) : '—');
  } else {
    bar('fuel', 0);
    setText('[data-live=fuelPct]', '—'); setText('[data-live=fuelLiters]', '—'); setText('[data-live=fuelRange]', '—');
  }
  // إبر العدّادات (تتحرك بمنحنى فيه ارتداد خفيف مثل الإبرة الحقيقية)
  $$('[data-needle]').forEach((el) => {
    const k = el.dataset.needle, v = k === 'speed' ? sp : k === 'fuel' ? (obd.v.fuel != null ? obd.v.fuel : null) : (obdFresh(k, 20000) ? obd.v[k] : null);
    const mn = Number(el.dataset.min), mx = Number(el.dataset.max);
    const f = v == null ? 0 : Math.max(0, Math.min(1, (v - mn) / (mx - mn)));
    el.style.transform = `rotate(${(Number(el.dataset.a0) + Number(el.dataset.sweep) * f).toFixed(1)}deg)`;
  });
  $$('[data-redzone]').forEach((el) => {
    const L = Number(el.dataset.len), mx = Number(el.dataset.max), s = (L * Math.min(mx, activeLimit())) / mx;
    el.setAttribute('stroke-dasharray', `0 ${s.toFixed(1)} ${(L - s).toFixed(1)} ${el.dataset.c}`);
  });
  // لمبات التحذير
  $$('[data-tt]').forEach((el) => {
    const k = el.dataset.tt, d = obd.dtc; let on = '';
    if (k === 'link') on = obdLive() ? 'blue' : '';
    if (k === 'mil') on = d && (d.mil || d.stored.length) ? 'amber' : '';
    if (k === 'temp') on = obdFresh('coolant', 20000) && obd.v.coolant >= 105 ? 'red' : '';
    if (k === 'batt') on = obdFresh('volt', 20000) && (obd.v.volt < 11.8 || obd.v.volt > 15.3) ? 'red' : '';
    if (k === 'fuel') on = obd.v.fuel != null && obd.v.fuel <= 10 ? 'amber' : '';
    if (k === 'over') on = over ? 'red' : '';
    if (el.dataset.on !== on) el.dataset.on = on;
  });
  // عدّاد الوقود الصغير
  const fi = fuelInst();
  setText('[data-live=fuelinst]', fi ? fi.val.toFixed(1) : '—');
  setText('[data-live=fuelunit]', fi ? fi.unit : 'ل/100كم');
  setText('[data-live=fuelavg]', fuel.km > 0.3 ? ((fuel.liters / fuel.km) * 100).toFixed(1) : '—');
  setText('[data-live=fuelused]', fuel.liters.toFixed(2));
  setText('[data-live=fuelnote]', fuelSource() ? FUEL_SRC[fuelSource()] : 'يظهر بعد الاتصال بالقطعة وتشغيل السيارة (لو سيارتك تدعم قراءة الاستهلاك)');
  bar('fuelinst', fi ? (fi.unit === 'ل/100كم' ? (fi.val / 20) * 100 : (fi.val / 10) * 100) : 0, fi && fi.unit === 'ل/100كم' && fi.val > 14 ? '#ffb020' : null);
  $$('[data-live=fuelchip]').forEach((el) => { el.hidden = !fi; });
  const km = S.today && S.today.date === todayKey() ? S.today.km : 0;
  setText('[data-live=today]', km.toFixed(1));
  bar('today', km);
  const [sk, st] = carState();
  $$('[data-live=carstate]').forEach((el) => { el.textContent = st; });
  $$('[data-live=carstatedot]').forEach((el) => { el.dataset.kind = sk; });
  document.body.classList.toggle('car-on', obdLive());
  // العدّاد
  const arc = $('#gaugeArc');
  if (arc) arc.style.strokeDasharray = `${(G_ARC * Math.min(GAUGE_MAX, sp || 0)) / GAUGE_MAX} ${G_C}`;
  const mark = $('#limitMark');
  if (mark) mark.setAttribute('transform', `rotate(${135 + (270 * Math.min(GAUGE_MAX, activeLimit())) / GAUGE_MAX} 180 180)`);
  setText('#tripMax', `${Math.round(trip.max)}`);
  setText('#tripDist', (trip.distance / 1000).toFixed(1));
  setText('#tripTime', fmtDuration(trip.moving));
  setText('#tripAvg', trip.moving > 5 ? `${Math.round((trip.distance / trip.moving) * 3.6)}` : '0');
  // القفل
  const un = isUnlocked();
  $$('[data-live=lock]').forEach((el) => {
    el.textContent = un ? `مفتوح · ${Math.max(1, Math.ceil((unlockedUntil - Date.now()) / 60000))} د` : 'متوقفة؟';
    { const lb = el.closest('[data-act=lock]'); if (lb) lb.classList.toggle('unlocked', un); }
  });
  // شريط الكاميرا القادمة
  const banner = $('#camBanner');
  const n = fresh() && S.settings.cameraAlert ? nearestCamera() : null;
  const approaching = n && (alertState.cams[n.c.id] || {}).approaching !== false;
  if (n && approaching && n.d <= S.settings.alertDistance) {
    banner.hidden = false;
    banner.innerHTML = `${icon('cctv', 30)}<span class="grow"><b>كاميرا ساهر بعد ${roundDist(n.d)}</b><small>${esc(n.c.name || 'كاميرا')}${n.c.limit ? ` · الحد ${n.c.limit} كم/س` : ''}</small></span>${n.c.limit ? `<span class="limit-sign">${n.c.limit}</span>` : ''}`;
  } else banner.hidden = true;
}

/* ---------- الساعة والتاريخ والصلاة ---------- */
function clockParts() {
  const parts = new Intl.DateTimeFormat(LOC, { hour: 'numeric', minute: '2-digit', hour12: !S.settings.clock24 }).formatToParts(new Date());
  const time = parts.filter((p) => ['hour', 'minute', 'literal'].includes(p.type)).map((p) => p.value).join('').trim();
  const period = (parts.find((p) => String(p.type).toLowerCase() === 'dayperiod') || {}).value || '';
  return { time, period };
}
function hijriDate(d = new Date()) {
  try { return new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' }).format(d); } catch (e) { return ''; }
}
function prayerChip() {
  const p = nextPrayer(S.settings.city);
  if (!p) return null;
  const m = p.minutes;
  const left = m < 60 ? `بعد ${m} د` : `بعد ${Math.floor(m / 60)}:${pad(m % 60)} س`;
  return { ...p, timeText: hhmm(p.time).replace(/\s?[صم]$/, ''), left };
}
function updateClock() {
  const { time, period } = clockParts();
  setText('[data-live=clock]', time);
  setText('[data-live=period]', period);
  setText('[data-live=date]', new Date().toLocaleDateString(LOC, { weekday: 'long', day: 'numeric', month: 'long' }));
  setText('[data-live=hijri]', hijriDate());
  updateSun();
  const p = prayerChip();
  if (p) {
    setText('[data-live=prayer]', `${p.name} ${p.timeText}`);
    setText('[data-live=prayerleft]', p.left);
    $$('[data-live=prayericon]').forEach((el) => { if (el.dataset.ic !== p.icon) { el.dataset.ic = p.icon; el.innerHTML = icon(p.icon, 18); } });
  }
}

/* ---------- الموسيقى ---------- */
let audio = { playing: false, bt: false };
/* حالة المشغّل الحالي: تصل من الأندرويد (MediaNotificationListener ← NativeBridge ← window.onNativeMedia) */
let media = { has: false, title: '', artist: '', album: '', isPlaying: false, albumArt: '', pkg: '', app: '' };
let mediaAccess = null; // null = غير معروف (متصفح)، false = لم يُمنح «الوصول إلى الإشعارات»
let vol = { cur: 0, max: 15 };
const ART_OK = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
window.onNativeMedia = (m) => {
  if (!m) return;
  media = {
    has: !!m.has, title: m.title || '', artist: m.artist || '', album: m.album || '',
    isPlaying: !!m.isPlaying, albumArt: ART_OK.test(m.albumArt || '') ? m.albumArt : '', pkg: m.pkg || '', app: m.app || '',
  };
  applyMedia();
};
function pullMedia() {
  if (!native || !native.mediaInfo) return;
  try { window.onNativeMedia(JSON.parse(native.mediaInfo())); } catch (e) { /* نسخة قديمة */ }
}
const isPlayingNow = () => (media.has ? media.isPlaying : audio.playing);
const npTitle = () => (media.has ? (media.title || media.app || 'مقطع بلا عنوان') : 'لا يوجد تشغيل الآن');
const npSub = () => {
  if (media.has) return media.artist || media.album || media.app || '';
  if (mediaAccess === false) return 'فعّل الوصول للإشعارات لعرض الأغنية';
  return 'شغّل أغنية من أي تطبيق';
};
/* يحدّث كل عناصر «يعمل الآن» الظاهرة (بطاقات الأنماط الخمسة وواجهة الموسيقى) بدون إعادة رسم الشاشة */
function applyMedia() {
  document.body.classList.toggle('has-np', media.has);
  setText('[data-live=mtitle]', npTitle());
  setText('[data-live=martist]', npSub());
  setText('[data-live=mlabel]', media.has ? npTitle() : 'الموسيقى');
  setText('[data-live=mapp]', media.has ? media.app : '');
  $$('[data-live=mart]').forEach((el) => {
    const art = media.albumArt;
    if ((el.dataset.art || '') === art) return;
    el.dataset.art = art;
    el.style.backgroundImage = art ? `url("${art}")` : '';
    el.classList.toggle('has-art', !!art);
  });
  const playing = isPlayingNow();
  document.body.classList.toggle('playing', playing);
  $$('[data-live=playicon]').forEach((el) => { const want = playing ? 'pause' : 'play'; if (el.dataset.ic !== want) { el.dataset.ic = want; el.innerHTML = icon(want, Number(el.dataset.sz) || 22); } });
}
function refreshAudio() {
  if (!native || !native.audioInfo) return;
  try { audio = JSON.parse(native.audioInfo()); } catch (e) { return; }
  if (native.mediaAccess) {
    let acc = mediaAccess;
    try { acc = !!native.mediaAccess(); } catch (e) { /* نُبقي القيمة */ }
    if (acc !== mediaAccess) {
      mediaAccess = acc;
      if (acc) pullMedia();
      if (view === 'music') { render(); return; }
    }
  }
  setText('[data-live=audioroute]', audio.bt ? 'عبر سماعات السيارة' : 'من سماعة التابلت');
  applyMedia();
}
function mediaKey(k) {
  if (!native || !native.mediaKey) { toast('(في المتصفح) أزرار الموسيقى تعمل على التابلت'); return; }
  if (k === 'toggle') {
    /* نقلب الأيقونة فورًا: بلوتوث الموبايل يتأخر في إبلاغنا بالحالة الجديدة، ثم نصحّحها من الحالة الفعلية */
    if (media.has) media.isPlaying = !media.isPlaying; else audio.playing = !audio.playing;
    applyMedia();
  }
  native.mediaKey(k);
  setTimeout(refreshAudio, 450);
  setTimeout(pullMedia, 1600);
}
/* مستوى الصوت (واجهة الموسيقى) */
function refreshVolume() {
  if (!native || !native.volumeInfo || view !== 'music') return;
  try { vol = JSON.parse(native.volumeInfo()); } catch (e) { return; }
  const r = $('#volRange');
  if (r && !r.dataset.drag) { r.max = String(vol.max); r.value = String(vol.cur); }
  setText('[data-live=volval]', String(vol.max ? Math.round((vol.cur / vol.max) * 100) : 0));
  const mi = $('[data-live=volicon]');
  const want = vol.cur === 0 ? 'volume-x' : 'volume-2';
  if (mi && mi.dataset.ic !== want) { mi.dataset.ic = want; mi.innerHTML = icon(want, 24); }
}
function volStep(dir) {
  if (!native || !native.adjustVolume) { toast('(في المتصفح) التحكم بالصوت يعمل على التابلت'); return; }
  native.adjustVolume(dir);
  setTimeout(refreshVolume, 80);
}
/* يفتح المشغّل الخارجي: التطبيق الذي يشغّل الآن، وإلا الاختيار من الإعدادات */
function openPlayer() { if (media.pkg) openPkg(media.pkg); else openMusic(); }

/* ---------- فتح التطبيقات ---------- */
function openUrl(url) { if (native) native.openUrl(url); else window.open(url, '_blank', 'noopener'); }
function openPkg(pkg, fallbackUrl) {
  if (native) {
    if (native.openApp(pkg) === true) return;
    if (fallbackUrl) { openUrl(fallbackUrl); return; }
    toast('التطبيق غير مثبّت على هذا الجهاز');
  } else if (fallbackUrl) openUrl(fallbackUrl);
  else toast(`(في المتصفح) سيُفتح التطبيق ${pkg} على التابلت`);
}
function openSystem(kind, label) {
  if (!native) { toast(`(في المتصفح) سيفتح ${label} على التابلت`); return; }
  if (native.openSystem(kind) === false) toast(`ما لقينا ${label} في هذا الجهاز`);
}
const playUrl = (pkg) => `https://play.google.com/store/apps/details?id=${pkg}`;
const isCoords = (s) => /^\s*-?\d{1,3}(\.\d+)?\s*,\s*-?\d{1,3}(\.\d+)?\s*$/.test(s);
const parseCoords = (s) => { if (!isCoords(s)) return null; const [lat, lng] = s.split(',').map((x) => parseFloat(x)); return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null; };

/* Waze مصمم للهواتف، وكثيرًا ما يرفض Google Play تثبيته على التابلت. إن لم يكن مثبّتًا نُخفيه ونستخدم خرائط Google. */
const ZLINK_PKGS = ['com.zjinnova.zlink', 'com.carletter.car'];
const zlinkPkg = () => (native && native.isInstalled ? ZLINK_PKGS.find((p) => native.isInstalled(p)) || null : null);
const hasZlink = () => !!zlinkPkg();
function openCarPlay() {
  const p = zlinkPkg();
  if (p) openPkg(p); else toast('ZLink غير مثبّت على هذه الشاشة');
}
const hasWaze = () => (native && native.isInstalled ? native.isInstalled('com.waze') : true);
const navAppNow = () => (S.settings.navApp === 'waze' && hasWaze() ? 'waze' : 'google');
function navigate(dest, app = navAppNow()) {
  if (app === 'waze' && !hasWaze()) app = 'google';
  if (!dest.address.trim()) { toast(`لم يُحفظ عنوان «${dest.name}» بعد. أضِفه والسيارة متوقفة.`); return; }
  let q = dest.address.trim().replace(/\s+/g, ' ');
  if (isCoords(q)) q = q.replace(/\s/g, '');
  if (app === 'waze') {
    const part = isCoords(q) ? `ll=${encodeURIComponent(q)}` : `q=${encodeURIComponent(q)}`;
    openUrl(`https://waze.com/ul?${part}&navigate=yes`);
  } else {
    openUrl(`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(q)}&travelmode=driving&dir_action=navigate`);
  }
}
const openGoogleMaps = () => openPkg('com.google.android.apps.maps', 'https://www.google.com/maps');
/* زر «الخرائط»: الخريطة الداخلية بملء الشاشة من أي واجهة. خرائط Google الخارجية فقط لو الجهاز ما يدعم الخريطة. */
function openMap() {
  if (CarMap.isOpen()) return;
  if (!CarMap.openFull(openGoogleMaps)) openGoogleMaps();
}
const openWaze = () => openPkg('com.waze', playUrl('com.waze'));
function openMusic() {
  const m = S.settings.musicApp;
  if (m === 'system') openSystem('music', 'تطبيق الموسيقى');
  else if (m === 'custom') { if (S.settings.musicCustom) openPkg(S.settings.musicCustom); else toast('أدخل اسم حزمة التطبيق في الإعدادات'); }
  else openPkg(m, playUrl(m));
}
function openCalls() {
  const c = S.settings.callApp;
  if (c === 'dialer' || c === 'contacts') openSystem(c, c === 'dialer' ? 'تطبيق الهاتف' : 'جهات الاتصال');
  else if (c === 'custom') { if (S.settings.callCustom) openPkg(S.settings.callCustom); else toast('أدخل اسم حزمة التطبيق في الإعدادات'); }
  else openPkg(c, playUrl(c));
}
function openAssistant() { const a = S.settings.assistApp; if (a === 'system') openSystem('assistant', 'المساعد الصوتي'); else openPkg(a, playUrl(a)); }
const labelOf = (list, v) => (list.find(([k]) => k === v) || [, 'تطبيق مخصص'])[1];
function shareLocation() {
  if (!geo.fix) { toast('لا يوجد موقع حالي.'); return; }
  const text = `موقعي الآن: https://maps.google.com/?q=${geo.fix.lat.toFixed(6)},${geo.fix.lng.toFixed(6)}`;
  if (native && native.shareText) native.shareText(text);
  else if (navigator.share) navigator.share({ text }).catch(() => {});
  else { if (navigator.clipboard) navigator.clipboard.writeText(text); toast('نُسخ رابط موقعك'); }
}

/* ---------- التذكيرات ---------- */
function daysLeft(date) {
  if (!date) return null;
  const [y, m, d] = date.split('-').map(Number);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.round((new Date(y, m - 1, d) - today) / 86400000);
}
const REM_KM_WARN = 500, REM_DAYS_WARN = 30;
const fmtKm = (n) => Math.round(n).toLocaleString('en-US');
/** حالة التذكير (تاريخ و/أو كيلومتر): الأقرب استحقاقًا يحدد اللون. rank للترتيب (الأصغر أعجل). */
function remInfo(r) {
  const days = daysLeft(r.date), odo = currentOdometer();
  const kmLeft = Number(r.targetKm) > 0 && odo != null ? Number(r.targetKm) - odo : null;
  const parts = []; let kind = '', rank = Infinity, due = false;
  if (days != null) { const [k, l] = dueLabel(days); parts.push(l); if (days <= REM_DAYS_WARN) { due = true; kind = k; } rank = Math.min(rank, days); }
  if (kmLeft != null) {
    parts.push(kmLeft <= 0 ? `تجاوز بـ ${fmtKm(-kmLeft)} كم` : `باقي ${fmtKm(kmLeft)} كم`);
    if (kmLeft <= REM_KM_WARN) { due = true; if (kmLeft <= 0 || kind !== 'bad') kind = kmLeft <= 0 ? 'bad' : 'warn'; }
    rank = Math.min(rank, kmLeft / 50); // 50 كم ≈ يوم تقريبًا للترتيب فقط
  }
  if (!parts.length) return { kind: '', label: Number(r.targetKm) > 0 ? 'أدخل قراءة العداد في «سيارتي»' : 'لم يُحدَّد الموعد', due: false, rank, days, kmLeft };
  if (!kind) kind = 'ok';
  return { kind, label: parts.join(' · '), due, rank, days, kmLeft };
}
const dueReminders = () => S.reminders.filter((r) => remInfo(r).due).sort((a, b) => remInfo(a).rank - remInfo(b).rank);
function checkReminders() {
  if (!S.settings.carAlerts) return;
  for (const r of dueReminders()) {
    const i = remInfo(r);
    carEvent(i.kind === 'bad' ? 'crit' : 'warn', `rem-${r.id}`, `موعد صيانة: ${r.title}`, i.label, 720);
    break; // تنبيه واحد في المرة، والباقي في الدورة التالية
  }
}
function dueLabel(n) {
  if (n == null) return ['', 'لم يُحدَّد التاريخ'];
  if (n < 0) return ['bad', `انتهى قبل ${-n} يوم`];
  if (n === 0) return ['bad', 'اليوم'];
  if (n <= 30) return ['warn', `بعد ${n} يوم`];
  return ['ok', `بعد ${n} يوم`];
}

/* ---------- التنقل ---------- */
let view = 'home';
let editId = null;
const views = {};
const after = {};
function go(v) {
  if (!views[v]) { toast('الشاشة غير متوفرة'); return; }
  view = v; render(); if (main) main.scrollTop = 0;
}
function applyAppBg() {
  let ph = ''; try { ph = carPhoto(); } catch (e) { ph = ''; }
  const ok = ph && !/['"\s)(]/.test(ph);
  document.body.classList.toggle('has-app-bg', !!ok);
  if (ok) document.body.style.setProperty('--app-bg', `url('${ph}')`); else document.body.style.removeProperty('--app-bg');
}
function render() {
  document.body.dataset.view = view;
  applyAppBg();
  try {
    if (!views[view]) throw new Error('Missing view: ' + view);
    main.innerHTML = views[view]();
  } catch (e) {
    console.error('Render error in ' + view, e);
    if (view !== 'home') { toast('تعذّر فتح هذه الشاشة'); view = 'home'; render(); return; }
    throw e;
  }
  try { if (after[view]) after[view](); } catch (e) { console.error('After-render error in ' + view, e); } // خطأ بعد الرسم لا يطرد المستخدم من الشاشة
  main.querySelectorAll('[data-back]').forEach((b) => { b.onclick = () => go(b.dataset.back); });
  main.querySelectorAll('[data-act]').forEach((b) => { if (!b.onclick) b.onclick = () => runAct(b.dataset.act); });
  updateClock();
  refreshAudio();
  applyMedia();
  refreshVolume();
  updateLive();
}
const BACK = { edit: 'dests', dests: 'tools', cameras: 'tools', parking: 'tools', nearby: 'tools', reminders: 'tools', obdpick: 'carstatus', about: 'tools', apps: 'home', carplay: 'tools', dockedit: 'settings', drivers: 'tools' };
/* الشاشة الرئيسية (1.8.3): null لو النسخة الأصلية ما تدعمها (متصفح أو نسخة قديمة) */
/* وضع التوافق (1.8.6): null لو النسخة الأصلية ما تدعمه */
function compatStatus() {
  try { return native && native.compatStatus ? JSON.parse(native.compatStatus()) : null; } catch (e) { return null; }
}
/* اتجاه الشاشة (1.8.11): null لو النسخة الأصلية ما تدعمه */
const SCREEN_MODES = [
  ['auto', 'تلقائي', 'يمشي مع اتجاه الشاشة'],
  ['box', 'عرضي داخل الشاشة', 'للشاشة الطولية: التصميم العرضي كامل في وسطها'],
  ['rotate', 'تدوير للعرض', 'يقلب التطبيق عرضي، للشاشة اللي النظام يحسبها طولية'],
];
function screenInfo() {
  try { return native && native.screenInfo ? JSON.parse(native.screenInfo()) : null; } catch (e) { return null; }
}
/* 1.8.14: بعض شاشات السيارة الطولية تعطي التطبيق نافذة عرضية أصلًا (جزء من الشاشة، والباقي فاضي أو لتطبيق ثاني).
   هنا «عرضي داخل الشاشة» ما يقدر يغيّر شي، فنقول السبب بدل ما يبان إن الزر خربان. */
function scrWide(scr) { return scr && scr.w && !scr.portrait && scr.dh > scr.dw; }
function scrNote(scr) {
  if (!scr || !scr.w) return '';
  const size = `عرضه ${scr.w} وطوله ${scr.h}، والشاشة كاملة عرضها ${scr.dw} وطولها ${scr.dh}`;
  if (scrWide(scr)) return `<p class="muted small-note">شاشتك طولية، بس الجهاز معطي التطبيق جزء عرضي منها (التطبيق ${size}${scr.split ? '، والشاشة مقسومة' : ''}). عشان كذا «عرضي داخل الشاشة» ما يغيّر شي: التطبيق عرضي أصلًا. لو تبيه ياخذ الشاشة كاملة، طفّ تقسيم الشاشة أو كبّر نافذة التطبيق من الجهاز نفسه.</p>`;
  return `<p class="muted small-note">التطبيق ${size}${scr.split ? ' (شاشة مقسومة)' : ''}.</p>`;
}
function homeStatus() {
  try { return native && native.homeStatus ? JSON.parse(native.homeStatus()) : null; } catch (e) { return null; }
}
// زر الرئيسية والتطبيق مفتوح: يرجع للرئيسية (إلا لو فيه سؤال مفتوح)
window.onHomeKey = () => {
  if (!$('#modal').hidden) closeModal(false);
  if (CarMap.isOpen()) CarMap.collapse();
  if (view !== 'home') go('home');
};
window.handleBack = () => {
  if (!$('#modal').hidden) { closeModal(false); return true; }
  if (CarMap.isOpen()) { CarMap.collapse(); return true; }
  if (view !== 'home') { go(BACK[view] || 'home'); return true; }
  return false;
};
const actions = {
  gmaps: openMap, gsearch: openGoogleMaps, waze: openWaze, music: () => go('music'), calls: openCalls, assist: openAssistant,
  drive: () => go('drive'), tools: () => go('tools'), dests: () => go('dests'), about: () => go('about'),
  cameras: () => go('cameras'), parking: () => go('parking'), nearby: () => go('nearby'), reminders: () => go('reminders'),
  carstatus: () => go('carstatus'), obdpick: () => go('obdpick'), home: () => go('home'),
  share: shareLocation, lock: toggleLock, zlink: openCarPlay, drivers: () => go('drivers'),
  settings: async () => { if (await requireUnlock()) go('settings'); },
  mycar: async () => { if (await requireUnlock()) go('mycar'); },
  carplay: () => go('carplay'), apps: () => { appsEdit = false; go('apps'); },
  dockedit: async () => { if (await requireUnlock()) go('dockedit'); },
  appsPin: async () => { if (await requireUnlock()) { appsEdit = true; go('apps'); } },
  launcher: () => { if (native && native.openOtherLauncher) native.openOtherLauncher(); },
};
/* ينفّذ أمر زر بأمان: أي خطأ يظهر كرسالة بدل ما تتجمّد الشاشة */
function runAct(name) {
  const f = actions[name];
  if (!f) { toast('هذا الزر غير متاح'); return; }
  const fail = (e) => { console.error(e); toast('تعذّر تنفيذ الأمر'); };
  try { const r = f(); if (r && typeof r.catch === 'function') r.catch(fail); } catch (e) { fail(e); }
}
const EDITABLE = ['dests', 'cameras', 'reminders', 'carstatus'];
const lockChip = () => `<button class="btn ghost sm lock-chip" data-act="lock">${icon(isUnlocked() ? 'lock-open' : 'square-parking', 20)}<span data-live="lock">متوقفة؟</span></button>`;
const subHead = (title, back = 'home', side = '') => `<div class="sub-head"><button class="back" data-back="${back}" aria-label="رجوع">${icon('chevron-left', 28)}</button><h1 class="grow">${title}</h1>${side}${EDITABLE.includes(view) ? lockChip() : ''}</div>`;
const gpsLine = () => `<div class="gps-line" data-live="gps"></div>`;

/* ---------- الرئيسية: ٥ أنماط يختار منها العميل (1.8.11) ----------
   كل نمط له فكرة: «قمرة القيادة» طبلون بإبر ولمبات تحذير، «ملاحة» الخريطة هي الشاشة،
   «لوحة» كل بطاقة أداة حية، «أفق» الساعة تحت مسار الشمس. البيانات نفسها (data-live / data-obd / data-bar / data-arc / data-needle). */
const HOME_LAYOUTS = [
  ['smart', 'سيارتي', 'صورة سيارتك في الوسط، والوجهات والموسيقى جنبها'],
  ['cluster', 'قمرة القيادة', 'عدّادات بإبر حقيقية ولمبات تحذير تولّع مثل طبلون السيارة'],
  ['map', 'ملاحة', 'الخريطة تملا الشاشة كلها، والباقي يطفو فوقها'],
  ['tiles', 'لوحة', 'كل بطاقة أداة: خط سرعتك، ومسار الشمس بين الصلوات'],
  ['calm', 'أفق', 'الساعة تحت مسار الشمس، والسماء تتلوّن مع وقت اليوم'],
];
const homeLayout = () => (HOME_LAYOUTS.some(([k]) => k === S.settings.layout) ? S.settings.layout : 'smart');
const appB = (act, cls, ic, label, live = '') => `<button class="app-b" data-act="${act}"><span class="ai ${cls}">${icon(ic, 26)}</span><span ${live}>${label}</span></button>`;
const SPEED_LIMITS = [60, 80, 100, 120, 140];
const limPick = () => `<div class="lim-pick" aria-label="حد السرعة">${SPEED_LIMITS.map((n) => `<button data-setlimit="${n}" class="${Number(S.settings.speedLimit) === n ? 'on' : ''}">${n}</button>`).join('')}</div>`;
function homeTop() {
  const [ck, ct, cs] = connChip();
  const due = dueReminders()[0];
  const showAmbient = obdFresh('ambient', 120000);
  return `<div class="top">
    <div class="time"><span data-live="clock"></span><small data-live="period"></small></div>
    <div class="dd"><b data-live="date"></b><span data-live="hijri"></span></div>
    <div class="grow"></div>
    ${activeProfile() ? `<button class="chip" data-act="drivers">${drvAvatarHtml(activeProfile(), 'sm')}<b>${esc(activeProfile().name)}</b></button>` : ''}
    <button class="chip" data-act="${S.obd ? 'carstatus' : 'obdpick'}"><span class="dot" data-kind="${ck}"></span><b>${ct}</b><span class="chip-sub">${esc(cs)}</span></button>
    <div class="chip"><span class="chip-ic gold" data-live="prayericon"></span><b data-live="prayer"></b><span class="chip-sub" data-live="prayerleft"></span></div>
    <div class="chip fuelchip" data-live="fuelchip" hidden><span class="chip-ic warm">${icon('fuel', 18)}</span><b class="num" data-live="fuelinst">—</b><span class="chip-sub" data-live="fuelunit">ل/100كم</span></div>
    ${showAmbient ? `<div class="chip"><span class="chip-ic warm">${icon('thermometer', 18)}</span><b class="num"><span data-obd="ambient"></span>°</b><span class="chip-sub">خارج السيارة</span></div>`
      : due ? `<button class="chip ${remInfo(due).kind}" data-act="reminders"><span class="chip-ic gold">${icon('bell-ring', 18)}</span><b>${esc(due.title)}</b><span class="chip-sub">${remInfo(due).label}</span></button>` : ''}
    ${limPick()}
    <button class="rb" data-act="settings" aria-label="الإعدادات">${icon('settings', 20)}</button>
  </div>`;
}
const homeDock = (cls = '') => `<nav class="surf dock ${cls}">
    <button class="app-b lockb ${isUnlocked() ? 'unlocked' : ''}" data-act="lock"><span class="ai g-park">${icon(isUnlocked() ? 'lock-open' : 'square-parking', 26)}</span><span data-live="lock">متوقفة؟</span></button>
    <div class="vsep"></div>
    ${dockButtons()}
  </nav>`;
const pinnedDests = () => S.destinations.filter((d) => d.pinned);
const destRow = (d) => `<button class="dr ${d.address ? '' : 'missing'}" data-nav="${d.id}"><span class="di">${icon(d.icon, 20)}</span><span class="grow"><b>${esc(d.name)}</b><span>${d.address ? esc(d.address) : 'أضف العنوان والسيارة متوقفة'}</span></span><span class="go">${icon('navigation', 18)}</span></button>`;
const destPill = (d, cls = '') => `<button class="pill ${cls} ${d.address ? '' : 'missing'}" data-nav="${d.id}">${icon(d.icon, 18)}<b>${esc(d.name)}</b></button>`;
const mediaCtl = (sz = 22) => `<div class="ctl">
        <button data-media="prev" aria-label="السابق">${icon('skip-back', 20)}</button>
        <button class="pp" data-media="toggle" aria-label="تشغيل أو إيقاف"><span data-live="playicon" data-sz="${sz}">${icon(isPlayingNow() ? 'pause' : 'play', sz)}</span></button>
        <button data-media="next" aria-label="التالي">${icon('skip-forward', 20)}</button>
      </div>`;
/* «يعمل الآن»: غلاف الأغنية (أو أيقونة لو ما فيه صورة) + الاسم + الفنان. data-live تحدّثها applyMedia() مباشرة */
const npCover = (cls = '', sz = 26) => `<button class="ai g-music np-cover ${cls}" data-act="music" data-live="mart" aria-label="فتح واجهة الموسيقى">${icon('audio-lines', sz)}</button>`;
const npText = () => `<b data-live="mtitle">${esc(npTitle())}</b><span data-live="martist">${esc(npSub())}</span>`;
const mediaCard = (cls = '') => `<section class="surf media ${cls}">
      ${npCover('big')}
      <button class="grow np-t" data-act="music" aria-label="فتح واجهة الموسيقى">${npText()}</button>
      ${mediaCtl()}
    </section>`;
const faultBtn = (cls = '') => { const [bk, bi, bt] = faultBadge(); return `<button class="badge ${bk} ${cls}" data-act="${S.obd ? 'carstatus' : 'obdpick'}">${icon(bi, 16)}${bt}</button>`; };
const eqBars = () => `<span class="eq" aria-hidden="true">${'<i></i>'.repeat(9)}</span>`;

/* ---------- أدوات الرسم ---------- */
const fx = (n) => n.toFixed(1);
/* وجه عدّاد بإبرة: أرقام وتقسيمات، وقوس مضاء خلف الإبرة (data-arc)، ومنطقة حمراء، وقرص في النص يغطي أصل الإبرة */
function gaugeFace({ key, r, min, max, major, minor, a0 = 150, sweep = 240, fmt = (v) => v, red = null, redLive = false, hub = 0.4 }) {
  const pad = 14, S = 2 * (r + pad), c = S / 2, rad = (a) => (a * Math.PI) / 180;
  const P = (a, rr) => [c + rr * Math.cos(rad(a)), c + rr * Math.sin(rad(a))];
  const ang = (v) => a0 + (sweep * (v - min)) / (max - min);
  let ticks = '', labels = '';
  const steps = Math.round((max - min) / minor);
  for (let i = 0; i <= steps; i++) {
    const v = min + i * minor, a = ang(v), M = Math.round(i * minor) % major === 0;
    const [x1, y1] = P(a, r - (M ? 15 : 7)), [x2, y2] = P(a, r);
    ticks += `M${fx(x1)} ${fx(y1)}L${fx(x2)} ${fx(y2)}`;
    if (M) { const [x, y] = P(a, r - 33); labels += `<text x="${fx(x)}" y="${fx(y)}" class="gl">${fmt(v)}</text>`; }
  }
  const ring = (rr, attrs) => `<circle cx="${c}" cy="${c}" r="${rr}" fill="none" transform="rotate(${a0} ${c} ${c})" ${attrs}/>`;
  const C = 2 * Math.PI * (r + 6), L = (C * sweep) / 360, Cr = 2 * Math.PI * (r - 3), Lr = (Cr * sweep) / 360;
  let redz = '';
  if (red) { const s = (Lr * (red[0] - min)) / (max - min), e = (Lr * (red[1] - red[0])) / (max - min); redz = ring(r - 3, `class="rz" stroke-dasharray="0 ${fx(s)} ${fx(e)} ${fx(Cr)}"`); }
  if (redLive) redz = ring(r - 3, `class="rz" data-redzone data-len="${fx(Lr)}" data-c="${fx(Cr)}" data-max="${max}" stroke-dasharray="0 ${fx(Cr)}"`);
  const h = r * hub;
  return `<svg viewBox="0 0 ${S} ${S}" class="face" preserveAspectRatio="xMidYMid meet">
    ${ring(r + 6, `class="lt-trk" stroke-dasharray="${fx(L)} ${fx(C)}"`)}
    ${ring(r + 6, `class="lt" data-arc="${key}" data-len="${fx(L)}" data-c="${fx(C)}" stroke-dasharray="0 ${fx(C)}"`)}
    ${redz}<path d="${ticks}" class="gt"/>${labels}
    <g class="needle" data-needle="${key}" data-min="${min}" data-max="${max}" data-a0="${a0}" data-sweep="${sweep}" style="transform-origin:${c}px ${c}px;transform:rotate(${a0}deg)">
      <path d="M${fx(c + h - 6)} ${fx(c - 3.2)}L${fx(c + r - 4)} ${fx(c - 0.9)}L${fx(c + r - 4)} ${fx(c + 0.9)}L${fx(c + h - 6)} ${fx(c + 3.2)}Z" class="nd"/></g>
    <circle cx="${c}" cy="${c}" r="${fx(h)}" class="hub"/><circle cx="${c}" cy="${c}" r="${fx(h)}" class="hub-ring"/>
  </svg>`;
}
/* قوس عدّاد: sweep درجة الفتحة، والقيمة تتحدّث من bar() عن طريق data-arc */
function dialSvg(k, { r = 80, w = 12, sweep = 240, ticks = 0, grad = '' } = {}) {
  const pad = w / 2 + 14, size = 2 * (r + pad), c = size / 2;
  const C = 2 * Math.PI * r, L = (C * sweep) / 360, rot = 90 + (360 - sweep) / 2;
  let tk = '';
  for (let i = 0; i <= ticks && ticks; i++) {
    const a = ((rot + (sweep * i) / ticks) * Math.PI) / 180, major = i % 2 === 0;
    const r1 = r + w / 2 + 4, r2 = r1 + (major ? 9 : 5);
    tk += `<line x1="${(c + r1 * Math.cos(a)).toFixed(1)}" y1="${(c + r1 * Math.sin(a)).toFixed(1)}" x2="${(c + r2 * Math.cos(a)).toFixed(1)}" y2="${(c + r2 * Math.sin(a)).toFixed(1)}" class="${major ? 'tk' : 'tk mi'}"/>`;
  }
  const ring = (extra) => `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke-width="${w}" stroke-linecap="round" transform="rotate(${rot} ${c} ${c})" ${extra}/>`;
  return `<svg viewBox="0 0 ${size} ${size}" class="dial" preserveAspectRatio="xMidYMid meet">${tk}
    ${ring(`class="trk" stroke-dasharray="${L.toFixed(1)} ${C.toFixed(1)}"`)}
    ${ring(`class="val" ${grad ? `style="stroke:url(#${grad})"` : ''} data-arc="${k}" data-len="${L.toFixed(1)}" data-c="${C.toFixed(1)}" stroke-dasharray="0 ${C.toFixed(1)}"`)}
  </svg>`;
}
/* شريط مقسّم عمودي (حرارة/بطارية/وقود): data-seg يتحدّث من bar() */
const segBar = (k, n = 14) => `<span class="seg" data-seg="${k}">${'<i></i>'.repeat(n)}</span>`;

/* مواقيت اليوم ومسار الشمس (من الفجر يمين إلى العشاء يسار) */
function dayTimes(d = new Date()) {
  const c = CITIES.find((x) => x[0] === S.settings.city) || CITIES[0];
  return prayerTimes(new Date(d.getFullYear(), d.getMonth(), d.getDate()), c[2], c[3], isRamadan(d), c[4]);
}
function skyPhase(now = new Date()) {
  const t = dayTimes(now);
  if (now < t.fajr || now >= t.isha) return 'night';
  if (now < new Date(t.sunrise.getTime() + 30 * 60000)) return 'dawn';
  if (now < new Date(t.maghrib.getTime() - 50 * 60000)) return 'day';
  return 'dusk';
}
const SUN_MARKS = [['fajr', 'الفجر'], ['sunrise', 'الشروق'], ['dhuhr', 'الظهر'], ['asr', 'العصر'], ['maghrib', 'المغرب'], ['isha', 'العشاء']];
/* قوس بيضاوي: cx,cy المركز، rx,ry. f من 0 (يمين) إلى 1 (يسار) */
const arcPt = (f, cx, cy, rx, ry) => [cx + rx * Math.cos(f * Math.PI), cy - ry * Math.sin(f * Math.PI)];
function sunPath({ w, h, rx, ry, cy, labels = false }) {
  const cx = w / 2, t = dayTimes(), t0 = t.fajr.getTime(), t1 = t.isha.getTime();
  const fOf = (d) => Math.max(0, Math.min(1, (d.getTime() - t0) / (t1 - t0)));
  const marks = SUN_MARKS.map(([k, n]) => {
    const f = fOf(t[k]), [x, y] = arcPt(f, cx, cy, rx, ry);
    const [lx, ly] = arcPt(f, cx, cy, rx + 46, ry + 40);
    return `<g class="sm" data-mark="${k}"><circle cx="${fx(x)}" cy="${fx(y)}" r="${k === 'sunrise' ? 3 : 4.5}"/>${labels ? `<text x="${fx(lx)}" y="${fx(ly - 10)}">${n}</text><text x="${fx(lx)}" y="${fx(ly + 11)}" class="tm">${hhmm(t[k]).replace(/\s?[صم]$/, '')}</text>` : ''}</g>`;
  }).join('');
  return `<svg viewBox="0 0 ${w} ${h}" class="sunpath" preserveAspectRatio="xMidYMax meet" data-sunpath data-w="${w}" data-cy="${cy}" data-rx="${rx}" data-ry="${ry}">
    <path d="M${cx + rx} ${cy} A${rx} ${ry} 0 0 0 ${cx - rx} ${cy}" class="sp-trk"/>
    <path d="M${cx + rx} ${cy} A${rx} ${ry} 0 0 0 ${cx - rx} ${cy}" class="sp-done" data-sundone pathLength="1000" stroke-dasharray="0 1000"/>
    <line x1="0" y1="${cy}" x2="${w}" y2="${cy}" class="sp-hz"/>
    ${marks}
    <g data-sun><circle r="16" class="sun-glow"/><circle r="8" class="sun"/></g>
  </svg>`;
}
/* يتحدّث كل دقيقة من updateClock */
function updateSun() {
  const els = $$('[data-sunpath]');
  const phase = skyPhase();
  $$('[data-sky]').forEach((el) => { if (el.dataset.sky !== phase) el.dataset.sky = phase; });
  if (!els.length) return;
  const now = new Date(), t = dayTimes(now), nx = nextPrayer(S.settings.city);
  const f = Math.max(0, Math.min(1, (now - t.fajr) / (t.isha - t.fajr)));
  els.forEach((svg) => {
    const w = Number(svg.dataset.w), cy = Number(svg.dataset.cy), rx = Number(svg.dataset.rx), ry = Number(svg.dataset.ry);
    const [x, y] = arcPt(f, w / 2, cy, rx, ry);
    const sun = svg.querySelector('[data-sun]');
    sun.setAttribute('transform', `translate(${fx(x)} ${fx(y)})`);
    sun.setAttribute('class', phase === 'night' ? 'night' : '');
    svg.querySelector('[data-sundone]').setAttribute('stroke-dasharray', `${Math.round(f * 1000)} 1000`);
    svg.querySelectorAll('[data-mark]').forEach((m) => m.classList.toggle('next', !!nx && nx.key === m.dataset.mark));
  });
}

/* خط السرعة لآخر دقيقتين (عيّنة كل ثانية من tick) */
const speedTrace = [];
function pushTrace() {
  const v = curSpeed();
  speedTrace.push(v == null ? 0 : v);
  if (speedTrace.length > 120) speedTrace.shift();
  const el = $('[data-trace]');
  if (!el) return;
  const top = Math.max(60, ...speedTrace) * 1.1, n = 119;
  const pts = speedTrace.map((s, i) => `${fx(200 - ((speedTrace.length - 1 - i) * 200) / n)},${fx(60 - (s / top) * 56)}`);
  if (pts.length < 2) return;
  el.setAttribute('points', pts.join(' '));
  const area = $('[data-trace-area]');
  if (area) area.setAttribute('points', `${pts[0].split(',')[0]},60 ${pts.join(' ')} 200,60`);
  setText('[data-live=tracemax]', String(Math.round(Math.max(...speedTrace))));
}

const HOME = {};
/* ١) سيارتي: التصميم الأصلي «سيارة ذكية» */
HOME.smart = () => {
  const st = S.settings;
  const pinned = pinnedDests();
  const ownPhoto = carPhoto();
  return `${homeTop()}
  <section class="surf hero">
    <div class="hh">
      <div><h1>${esc(carTitle(st.car))}${st.car ? '' : ` <button class="link pick-car" data-act="mycar">${icon('pencil', 15)}اختر سيارتك</button>`}</h1><p><span class="dot" data-live="carstatedot"></span><span data-live="carstate"></span></p></div>
      ${faultBtn()}
    </div>
    ${ownPhoto
      ? `<button class="photo own${carPhotoCut(ownPhoto) ? ' cut' : ''}" data-act="carstatus" aria-label="حالة السيارة"><img src="${ownPhoto}" alt="صورة سيارتك"></button>`
      : `<button class="photo empty" data-act="mycar">${icon('car-front', 54)}<b>ارفع صورة سيارتك</b><span>من الاستوديو، وتبقى في جهازك بس</span></button>`}
    <div class="metrics">
      <button class="m" data-act="drive"><div class="mh">${icon('gauge', 15)}السرعة</div><b><span data-live="speed">—</span><small>كم/س</small></b><div class="bar"><i data-bar="speed"></i></div></button>
      <button class="m" data-act="carstatus"><div class="mh">${icon('thermometer', 15)}حرارة المحرك</div><b><span data-obd="coolant">—</span><small>${DEG}</small></b><div class="bar"><i data-bar="coolant"></i></div></button>
      <button class="m" data-act="carstatus"><div class="mh">${icon('zap', 15)}بطارية 12 فولت</div><b><span data-obd="volt">—</span><small>V</small></b><div class="bar"><i data-bar="volt"></i></div></button>
      <button class="m" data-act="drive"><div class="mh">${icon('route', 15)}رحلة اليوم</div><b><span data-live="today">0.0</span><small>كم</small></b><div class="bar"><i data-bar="today" class="blue"></i></div></button>
    </div>
  </section>
  <div class="side">
    <section class="surf nav">
      <h2>إلى أين؟ <button class="link" data-act="dests">كل الوجهات</button></h2>
      <button class="search" data-act="gsearch"><span class="ai g-maps">${icon('search', 18)}</span>ابحث في خرائط Google</button>
      <div class="dlist">${pinned.map(destRow).join('') || '<div class="empty">ثبّت وجهاتك المفضلة لتظهر هنا.</div>'}</div>
      <div class="mini-map" id="mapSlot" role="button" aria-label="افتح الخريطة"></div>
    </section>
    ${mediaCard()}
  </div>
  ${homeDock()}`;
};

/* ٢) قمرة القيادة: عدّاد سرعة وعدّاد دورات بإبر، ومقاييس مقسّمة، ولمبات تحذير تولّع مع الأعطال */
HOME.cluster = () => {
  const ownPhoto = carPhoto();
  const bgStyle = '';
  const tt = (k, ic, label) => `<span class="tt" data-tt="${k}" title="${label}">${icon(ic, 20)}</span>`;
  return `${homeTop()}
  <section class="ck${bgStyle ? ' has-car-bg' : ''}"${bgStyle}>
    <div class="ck-gauges-row" dir="ltr">
      <button class="ck-tach" data-act="carstatus">
        ${gaugeFace({ key: 'rpm', r: 120, min: 0, max: 8000, major: 1000, minor: 250, fmt: (v) => v / 1000, red: [6000, 8000], hub: 0.42 })}
        <span class="ck-c sm"><b data-obd="rpm">—</b><small>دورة/د</small></span>
      </button>
      <button class="ck-seg" data-act="carstatus">
        <span class="sl">H</span>${segBar('coolant')}<span class="sl">C</span>
        <b><span data-obd="coolant">—</span><small>${DEG}</small></b><span class="sn">${icon('thermometer', 14)}الحرارة</span>
      </button>
      <button class="ck-speedo" data-act="drive">
        ${gaugeFace({ key: 'speed', r: 190, min: 0, max: 200, major: 20, minor: 5, redLive: true, hub: 0.44 })}
        <span class="ck-c"><b data-live="speed">—</b><small>كم/س</small><span class="ck-lim">الحد <span data-live="limit">${activeLimit()}</span></span></span>
      </button>
      <button class="ck-seg" data-act="carstatus">
        <span class="sl">15</span>${segBar('volt')}<span class="sl">11</span>
        <b><span data-obd="volt">—</span><small>V</small></b><span class="sn">${icon('battery-charging', 14)}البطارية</span>
      </button>
      <button class="ck-fuel-gauge" data-act="carstatus">
        <span class="fg-face">
          ${gaugeFace({ key: 'fuel', r: 100, min: 0, max: 100, major: 25, minor: 5, fmt: (v) => ({ 0: 'E', 50: '½', 100: 'F' }[v] || ''), red: [0, 10], hub: 0.3 })}
          <span class="ck-c sm"><b class="fg-pct"><span data-live="fuelPct">—</span>٪</b><small>${icon('fuel', 14)}</small></span>
        </span>
        <span class="fg-liters"><b data-live="fuelLiters">—</b> <small>لتر من ${TANK_CAPACITY_L}</small></span>
        <span class="fg-range"><span>المدى المتبقي</span><b><span data-live="fuelRange">—</span> <small>كم</small></b></span>
      </button>
    </div>
    <div class="ck-foot">
      <div class="tts">${tt('link', 'bluetooth-connected', 'متصل بالسيارة')}${tt('mil', 'engine', 'لمبة فحص المحرك')}${tt('temp', 'thermometer', 'حرارة المحرك')}${tt('batt', 'battery-charging', 'البطارية')}${tt('fuel', 'fuel', 'الوقود')}${tt('over', 'gauge', 'تجاوز السرعة')}</div>
      <div class="odo"><span>رحلة اليوم</span><b dir="ltr"><span data-live="today">0.0</span></b><small>كم</small><i></i><span>أعلى سرعة</span><b dir="ltr" id="tripMax">0</b></div>
      <div class="ck-state"><span class="dot" data-live="carstatedot"></span><span data-live="carstate"></span></div>
    </div>
  </section>
  <section class="surf strip">
    <button class="search" data-act="gsearch"><span class="ai g-maps">${icon('search', 18)}</span><span>إلى أين؟</span></button>
    <div class="pills">${pinnedDests().slice(0, 3).map((d) => destPill(d)).join('')}</div>
    <div class="vsep"></div>
    ${npCover('', 22)}
    <button class="np-mini np-t" data-act="music" aria-label="فتح واجهة الموسيقى">${npText()}</button>
    ${mediaCtl()}
  </section>
  ${homeDock()}`;
};

/* ٣) ملاحة: الخريطة من الحافة للحافة، والوجهة الجاية كبطاقة توجيه، والسرعة قرص مثل تطبيقات الملاحة */
HOME.map = () => {
  const ds = pinnedDests();
  const first = ds[0];
  return `<div class="nv-map"><div class="mini-map" id="mapSlot" role="button" aria-label="افتح الخريطة"></div></div>
  <div class="nv-scrim t"></div><div class="nv-scrim b"></div>
  ${homeTop()}
  <section class="nv">
    <aside class="nv-panel glass">
      ${first ? `<button class="nv-next" data-nav="${first.id}">
        <span class="nv-ic">${icon(first.icon, 30)}</span>
        <span class="grow"><small>الوجهة الأولى</small><b>${esc(first.name)}</b><span>${first.address ? esc(first.address) : 'أضف العنوان والسيارة متوقفة'}</span></span>
        <span class="nv-go">${icon('navigation', 20)}انطلق</span>
      </button>` : ''}
      <div class="nv-list">${ds.slice(1, 4).map(destRow).join('')}</div>
      <button class="search" data-act="gsearch"><span class="ai g-maps">${icon('search', 18)}</span>ابحث عن مكان</button>
      <div class="nv-media">${npCover('', 20)}<button class="np-mini np-t grow" data-act="music" aria-label="فتح واجهة الموسيقى">${npText()}</button>${mediaCtl()}</div>
    </aside>
    <button class="nv-speed" data-act="drive"><b data-live="speed">—</b><small>كم/س</small><span class="limit-sign sm" data-live="limit">${activeLimit()}</span></button>
    <div class="nv-car">${faultBtn('glass')}<button class="glass nv-mini" data-act="carstatus">${icon('thermometer', 15)}<b data-obd="coolant">—</b>°<i></i>${icon('zap', 15)}<b data-obd="volt">—</b>V</button></div>
  </section>
  ${homeDock('glass')}`;
};

/* ٤) لوحة: كل بطاقة أداة حية */
HOME.tiles = () => {
  const ds = pinnedDests().slice(0, 3);
  return `${homeTop()}
  <div class="tl">
    <button class="tile-w t-speed" data-act="drive">
      <span class="th">${icon('gauge', 18)}السرعة<span class="limit-sign sm" data-live="limit">${activeLimit()}</span></span>
      <span class="sp-num"><b data-live="speed">—</b><small>كم/س</small></span>
      <svg viewBox="0 0 200 60" preserveAspectRatio="none" class="trace"><polygon data-trace-area points="0,60 200,60" class="ta"/><polyline data-trace points="0,60 200,60" class="tl-line"/></svg>
      <span class="tf"><span>آخر دقيقتين</span><span>أعلى <b data-live="tracemax">0</b></span></span>
    </button>
    <section class="tile-w t-nav">
      <div class="mini-map" id="mapSlot" role="button" aria-label="افتح الخريطة"></div>
      <button class="search glass" data-act="gsearch"><span class="ai g-maps">${icon('search', 18)}</span>إلى أين؟</button>
      <div class="t-pills">${ds.map((d) => destPill(d, 'glass')).join('')}</div>
    </section>
    <div class="tile-w t-pray">
      <span class="th"><span class="gold" data-live="prayericon"></span><span data-live="prayer"></span><span class="sub" data-live="prayerleft"></span></span>
      ${sunPath({ w: 260, h: 120, rx: 112, ry: 92, cy: 112 })}
    </div>
    <section class="tile-w t-music">
      <span class="th">${icon('music', 18)}الموسيقى<span class="sub" data-live="audioroute">عبر سماعات السيارة</span></span>
      <button class="eqb np-tile" data-act="music" aria-label="فتح واجهة الموسيقى">
        <span class="np-cover-lg" data-live="mart">${eqBars()}</span>
        <span class="np-t">${npText()}</span>
      </button>
      ${mediaCtl()}
    </section>
    <button class="tile-w t-car" data-act="carstatus">
      <span class="th">${icon('car-front', 18)}السيارة<span class="tdot"><span class="dot" data-live="carstatedot"></span></span></span>
      <span class="rings">
        <span class="rg">${dialSvg('coolant', { r: 40, w: 7, sweep: 270 })}<span class="rv"><b data-obd="coolant">—</b><small>حرارة</small></span></span>
        <span class="rg">${dialSvg('volt', { r: 40, w: 7, sweep: 270 })}<span class="rv"><b data-obd="volt">—</b><small>فولت</small></span></span>
      </span>
    </button>
    <button class="tile-w t-trip" data-act="drive">
      <span class="th">${icon('route', 18)}رحلة اليوم</span>
      <b class="km"><span data-live="today">0.0</span><small>كم</small></b>
      <span class="trow"><span>زمن الحركة</span><b id="tripTime">0:00 د</b></span>
      <span class="trow"><span>المتوسط</span><b><span id="tripAvg">0</span> كم/س</b></span>
    </button>
  </div>
  ${homeDock()}`;
};

/* ٥) أفق: الساعة تحت مسار الشمس، والسماء تتلوّن مع وقت اليوم */
HOME.calm = () => {
  const home = pinnedDests()[0];
  const [ck, ct] = connChip();
  const big = (attrs, ic, label) => `<button class="cb" ${attrs}><span class="ring">${icon(ic, 26)}</span><span>${label}</span></button>`;
  return `<div class="sky" data-sky="${skyPhase()}"><i class="glow"></i></div>
  <div class="calm-top">
    <button class="chip ghost" data-act="carstatus"><span class="dot" data-kind="${ck}"></span><b>${ct}</b></button>
    <span class="grow"></span>
    <button class="calm-speed" data-act="drive"><b data-live="speed">—</b><small>كم/س</small></button>
    ${limPick()}
    <button class="rb" data-act="settings" aria-label="الإعدادات">${icon('settings', 20)}</button>
  </div>
  <section class="calm">
    <div class="hz">${sunPath({ w: 1000, h: 330, rx: 410, ry: 236, cy: 300, labels: true })}
      <div class="hz-in">
        <div class="calm-time"><span data-live="clock"></span><small data-live="period"></small></div>
        <div class="calm-date"><b data-live="date"></b><span class="sep"></span><span data-live="hijri"></span></div>
      </div>
    </div>
    <div class="calm-pray"><span class="gold" data-live="prayericon"></span><b data-live="prayer"></b><span data-live="prayerleft"></span></div>
    <div class="calm-btns">
      ${home ? big(`data-nav="${home.id}"`, home.icon, esc(home.name)) : big('data-act="dests"', 'map-pin', 'الوجهات')}
      ${big('data-act="gmaps"', 'map', 'الخرائط')}
      <button class="cb" data-act="music"><span class="ring" data-live="mart">${icon('audio-lines', 26)}</span><span class="cb-l" data-live="mlabel">الموسيقى</span></button>
      ${big('data-act="carstatus"', 'activity', 'السيارة')}
    </div>
  </section>
  ${homeDock('bare')}`;
};

/* ---------- واجهة الموسيقى الداخلية ---------- */
views.music = () => {
  const noAccess = !!native && !!native.mediaAccess && mediaAccess === false;
  return `${subHead('الموسيقى', 'home', `<button class="btn ghost sm" id="mpOpen">${icon('external-link', 20)}فتح المشغّل</button>`)}
  ${noAccess ? `<div class="banner warn">${icon('shield-alert', 22)}<span class="grow">لعرض اسم الأغنية وصورتها يحتاج التطبيق «الوصول إلى الإشعارات». فعّله للتطبيق من الإعدادات ثم ارجع. (أندرويد 13 وما فوق: لو الخيار رمادي، من معلومات التطبيق اختر ⋮ ثم «السماح بالإعدادات المقيّدة».)</span><button class="btn sm" id="mpAccess">فتح الإعدادات</button></div>` : ''}
  <div class="mp">
    <div class="mp-cover" data-live="mart">${icon('music', 84)}</div>
    <div class="mp-side">
      <div class="mp-meta">
        <b class="mp-title" data-live="mtitle">${esc(npTitle())}</b>
        <span class="mp-artist" data-live="martist">${esc(npSub())}</span>
        <small class="mp-app" data-live="mapp">${esc(media.has ? media.app : '')}</small>
      </div>
      <div class="mp-ctl">${mediaCtl(34)}</div>
      <div class="mp-vol">
        <button class="mp-vb" data-vol="down" aria-label="خفض الصوت">${icon('minus', 26)}</button>
        <button class="mp-vi" data-vol="mute" aria-label="كتم الصوت"><span data-live="volicon" data-ic="volume-2">${icon('volume-2', 24)}</span></button>
        <input type="range" id="volRange" min="0" max="${vol.max}" value="${vol.cur}" aria-label="مستوى الصوت">
        <span class="mp-vv"><span data-live="volval">0</span>%</span>
        <button class="mp-vb" data-vol="up" aria-label="رفع الصوت">${icon('plus', 26)}</button>
      </div>
    </div>
  </div>`;
};
after.music = () => {
  const o = $('#mpOpen'); if (o) o.onclick = openPlayer;
  const a = $('#mpAccess'); if (a) a.onclick = () => { if (native && native.openNotificationAccess) native.openNotificationAccess(); };
  main.querySelectorAll('[data-media]').forEach((b) => { b.onclick = () => mediaKey(b.dataset.media); });
  main.querySelectorAll('[data-vol]').forEach((b) => { b.onclick = () => volStep(b.dataset.vol); });
  const r = $('#volRange');
  if (r) {
    const done = () => { delete r.dataset.drag; refreshVolume(); };
    r.oninput = () => {
      r.dataset.drag = '1';
      if (native && native.setVolume) native.setVolume(Number(r.value));
      setText('[data-live=volval]', String(Number(r.max) ? Math.round((Number(r.value) / Number(r.max)) * 100) : 0));
    };
    r.onchange = done;
    r.addEventListener('pointerup', done);
    r.addEventListener('touchend', done);
  }
};

views.home = () => { const k = homeLayout(); return `<div class="home-app lay-${k}">${HOME[k]()}</div>`; };
after.home = () => {
  bindOpenApps();
  main.querySelectorAll('[data-setlimit]').forEach((b) => { b.onclick = () => { S.settings.speedLimit = Number(b.dataset.setlimit); save(); updateLive(); render(); }; });
  main.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => navigate(S.destinations.find((d) => d.id === b.dataset.nav)); });
  main.querySelectorAll('[data-media]').forEach((b) => { b.onclick = () => mediaKey(b.dataset.media); });
  const slot = $('#mapSlot');
  if (slot) CarMap.mount(slot);
  updateSun();
  pushTrace();
};

/* مخطط صغير لكل نمط في الإعدادات */
function layoutThumb(k) {
  const R = (x, y, w, h, c = 'b', rx = 3) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" class="${c}"/>`;
  const dock = R(4, 64, 112, 8, 'b', 4);
  const top = R(84, 4, 32, 6, 'f', 2) + R(4, 4, 44, 6, 'b', 3);
  const arc = (cx, cy, r, a0, a1, cls) => { const p = (a) => [cx + r * Math.cos((a * Math.PI) / 180), cy + r * Math.sin((a * Math.PI) / 180)]; const [x0, y0] = p(a0), [x1, y1] = p(a1);
    return `<path d="M${fx(x0)} ${fx(y0)} A${r} ${r} 0 1 1 ${fx(x1)} ${fx(y1)}" class="${cls}"/>`; };
  const body = {
    smart: R(48, 14, 68, 46) + `<rect x="62" y="24" width="40" height="18" rx="8" class="a"/>` + R(4, 14, 40, 32) + R(4, 50, 40, 10),
    cluster: arc(62, 34, 17, 150, 30, 'ring') + `<line x1="62" y1="34" x2="74" y2="24" class="ndl"/>` + arc(30, 36, 11, 150, 30, 'ring2') + R(96, 20, 4, 24, 'a', 2) + R(104, 20, 4, 24, 'b', 2) + R(4, 54, 112, 6),
    map: `<rect x="0" y="0" width="120" height="76" class="m"/><path d="M6 60 L38 36 L70 46 L118 14" class="road"/>` + R(82, 12, 32, 34, 'f') + `<circle cx="16" cy="50" r="8" class="f"/>` + R(8, 64, 104, 8, 'b', 4),
    tiles: `<rect x="92" y="14" width="24" height="46" rx="3" class="a"/>` + R(56, 14, 32, 46) + R(4, 14, 24, 22) + R(30, 14, 22, 22) + R(4, 38, 24, 22) + R(30, 38, 22, 22) + `<path d="M8 32 Q16 18 24 32" class="road"/>`,
    calm: `<rect x="0" y="0" width="120" height="76" class="sky"/><path d="M14 46 A46 34 0 0 1 106 46" class="road dash"/><circle cx="84" cy="21" r="4" class="sunp"/>` + R(42, 32, 36, 12, 'f') + [0, 1, 2, 3].map((i) => `<circle cx="${42 + i * 12}" cy="56" r="3.5" class="ring2"/>`).join(''),
  }[k];
  return `<svg viewBox="0 0 120 76" class="lay-thumb">${k === 'calm' || k === 'map' ? '' : top}${body}${dock}</svg>`;
}

/* ---------- حالة السيارة ---------- */
views.carstatus = () => {
  const [sk, stext] = carState();
  const d = obd.dtc;
  const running = obd.state !== 'off' && obd.state !== 'perm';
  const codes = d ? [
    ...d.stored.map((c) => [c, 'مخزّن']),
    ...d.pending.filter((c) => !d.stored.includes(c)).map((c) => [c, 'معلّق']),
    ...d.permanent.filter((c) => !d.stored.includes(c) && !d.pending.includes(c)).map((c) => [c, 'دائم']),
  ] : [];
  // 1.8.11: بطارية الهايبرد ما تطلع إلا لو جات قيمة فعلية (بعض السيارات العادية تقول إنها تدعمها)
  const keys = Object.keys(OBD_KEYS).filter((k) => (k === 'hvBattery' ? obd.v.hvBattery > 0 : obd.v[k] != null || obd.supported.includes(k)));
  const SEV = { high: ['bad', 'افحصه في أقرب وقت'], med: ['warn', 'افحصه قريبًا'], low: ['ok', 'غير عاجل'] };
  return `
  ${subHead('حالة السيارة', 'home')}
  ${!native ? `<div class="banner warn">${icon('info', 22)}<span>قراءة بيانات السيارة تعمل في التطبيق على التابلت مع قطعة OBD عبر Bluetooth.</span></div>` : ''}
  <div class="cs-grid">
    <div class="card conn">
      <div class="conn-head">
        <span class="big-ic ${sk}">${icon(obdLive() ? 'bluetooth-connected' : S.obd ? 'bluetooth-searching' : 'bluetooth-off', 30)}</span>
        <div class="grow"><h2>${S.obd ? esc(S.obd.name || 'قطعة OBD') : 'لم تُربط قطعة بعد'}</h2><p class="muted"><span class="dot" data-live="carstatedot"></span> <span data-live="carstate">${esc(stext)}</span></p></div>
      </div>
      ${obd.msg && ['lost', 'nocar', 'perm'].includes(obd.state) ? `<p class="muted small-note">${esc(obd.msg)}</p>` : ''}
      <dl class="kv">
        ${obd.info.elm ? `<dt>القطعة</dt><dd dir="ltr">${esc(obd.info.elm)}</dd>` : ''}
        ${obd.info.protocol ? `<dt>البروتوكول</dt><dd dir="ltr">${esc(obd.info.protocol)}</dd>` : ''}
        ${obd.info.vin ? `<dt>رقم الهيكل</dt><dd dir="ltr">${esc(obd.info.vin)}</dd>` : ''}
        ${obd.info.ecus ? `<dt>وحدات التحكم</dt><dd dir="ltr">${esc(obd.info.ecus.join(' · '))}</dd>` : ''}
      </dl>
      <div class="row">
        ${S.obd ? `<button class="btn ${running ? 'ghost' : ''}" id="obdToggle">${icon(running ? 'unplug' : 'bluetooth', 20)}${running ? 'قطع الاتصال' : 'اتصال'}</button>
                   <button class="btn ghost" data-act="obdpick">${icon('refresh-cw', 20)}تغيير القطعة</button>
                   <button class="btn ghost" id="obdReport">${icon('send', 20)}إرسال تقرير القطعة</button>`
                : `<button class="btn" data-act="obdpick">${icon('bluetooth', 20)}ربط قطعة OBD</button>`}
      </div>
    </div>

    <div class="card faults">
      <div class="row" style="justify-content:space-between">
        <h2>${icon('engine', 22)} الأعطال</h2>
        ${d ? `<span class="due ${d.mil ? 'bad' : 'ok'}">لمبة فحص المحرك: ${d.mil ? 'مضاءة' : 'مطفأة'}</span>` : ''}
      </div>
      ${!d ? `<div class="empty">${obd.dtcFail ? esc(obd.dtcFail) : obdLink() ? 'جارٍ قراءة الأعطال…' : 'تُقرأ الأعطال تلقائيًا بعد الاتصال بالسيارة، وتُفحص كل دقيقة والسيارة واقفة.'}</div>`
        : codes.length ? codes.map(([c, type]) => { const i = dtcInfo(c); const [sc, sl] = SEV[i.sev]; return `<div class="dtc">
            <span class="code ${sc}" dir="ltr">${c}</span>
            <span class="grow"><b>${esc(i.text)}</b><small>${type} · ${sl}${i.known ? '' : ' · المعنى الدقيق يختلف حسب الشركة'}</small></span>
            <button class="btn ghost sm" data-search="${c}">${icon('search', 18)}بحث</button></div>`; }).join('')
        : `<div class="all-good">${icon('circle-check', 30)}<div><b>لا توجد أعطال مسجّلة</b><small>آخر فحص ${hhmm(d.at)}</small></div></div>`}
      <div class="row" style="margin-top:12px">
        <button class="btn ghost sm" id="dtcNow" ${obdLink() ? '' : 'disabled'}>${icon('scan-search', 18)}افحص الآن</button>
        <span class="grow"></span>
        ${codes.length || d.mil ? `<button class="btn danger sm" id="clearDtc" ${obdLink() ? '' : 'disabled'}>${icon('eraser', 18)}${d.mil ? 'مسح الأعطال وإطفاء اللمبة' : 'مسح الأعطال'}</button>` : ''}
      </div>
    </div>
  </div>

  <div class="card">
    <h2 style="margin-bottom:12px">${icon('activity', 22)} القراءات المباشرة</h2>
    ${keys.length ? `<div class="live-grid">${keys.map((k) => { const [l, u, ic] = OBD_KEYS[k]; return `<div class="lv">${icon(ic, 18)}<span>${l}</span><b><span ${k === 'speed' ? 'data-live="speed"' : `data-obd="${k}"`}>—</span><small>${u}</small></b></div>`; }).join('')}</div>`
      : '<div class="empty">تظهر القراءات هنا بعد الاتصال. كل سيارة تدعم مجموعة مختلفة من القراءات.</div>'}
  </div>

  <div class="grid2">
    <div class="card">
      <h2 style="margin-bottom:6px">${icon('bell-ring', 22)} التنبيهات</h2>
      ${sw('carAlerts', 'volume-2', 'تنبيه صوتي عند ظهور عطل أو ارتفاع الحرارة أو ضعف البطارية')}
      <p class="muted small-note">ينبّه عند: عطل جديد، إضاءة لمبة فحص المحرك، حرارة المحرك 105° فأكثر، حرارة الزيت 130°، بطارية 12 فولت أقل من 11.8، جهد شحن فوق 15.3، والوقود 10٪ فأقل.</p>
    </div>
    <div class="card">
      <h2 style="margin-bottom:6px">${icon('history', 22)} آخر الأحداث</h2>
      ${S.carLog.slice(0, 6).map((l) => `<div class="ev ${l.level}"><span class="t">${new Date(l.t).toLocaleString(LOC, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span><b>${esc(l.title)}</b>${l.detail ? `<small>${esc(l.detail)}</small>` : ''}</div>`).join('') || '<div class="empty">لا توجد أحداث بعد.</div>'}
    </div>
  </div>

  <details class="card log"><summary>سجل الاتصال (للتشخيص)</summary><pre id="obdLog" dir="ltr">${esc(obd.log.join('\n'))}</pre></details>`;
};
after.carstatus = () => {
  const t = $('#obdToggle'); if (t) t.onclick = obdToggle;
  const rp = $('#obdReport'); if (rp) rp.onclick = sendObdReport;
  const n = $('#dtcNow'); if (n) n.onclick = () => { if (native) { obd.dtcFail = null; native.obdRefreshDtc(); toast('جارٍ فحص الأعطال…'); } };
  const c = $('#clearDtc'); if (c) c.onclick = clearCodes;
  main.querySelectorAll('[data-search]').forEach((b) => { b.onclick = () => openUrl(`https://www.google.com/search?q=${encodeURIComponent(`${b.dataset.search} ${carQuery(S.settings.car)}`)}`); });
  main.querySelectorAll('[data-sw]').forEach((b) => { b.onclick = () => { const k = b.dataset.sw; S.settings[k] = !S.settings[k]; save(); render(); }; });
};

/* 1.8.11: تقرير القطعة: الرد الخام لكل قراءة، يرسله العميل للدعم لو القراءات غلط. بلا عنوان القطعة ولا موقع، ورقم الهيكل مخفي آخره. */
function obdReportText() {
  const i = obd.info, L = [];
  L.push(`تقرير قطعة OBD · وضع السيارة ${APP_VERSION}`);
  L.push(`السيارة: ${carTitle(S.settings.car)}`);
  L.push(`القطعة: ${(S.obd && S.obd.name) || '-'} · ${i.elm || '-'}`);
  L.push(`الحالة: ${obd.state}${obd.msg ? ` (${obd.msg})` : ''}`);
  L.push(`البروتوكول: ${i.protocol || '-'}`);
  L.push(`وحدات التحكم: ${(i.ecus || []).join(' ') || '-'}`);
  L.push(`المدعوم (PID): ${i.pids || '-'}`);
  if (i.vin) L.push(`رقم الهيكل: ${String(i.vin).slice(0, 11)}******`);
  L.push('', '— آخر رد لكل قراءة —');
  Object.keys(obd.raw).sort().forEach((c) => { const o = obd.raw[c]; L.push(`${c} → ${o.raw}${o.val != null ? ` = ${o.val}` : ''}  [${o.ok}/${o.n}]`); });
  if (!Object.keys(obd.raw).length) L.push('(ما وصلت قراءات بعد: شغّل السيارة واستنى دقيقة)');
  L.push('', '— القيم المعروضة —');
  L.push(Object.keys(obd.v).filter((k) => obd.v[k] != null).map((k) => `${k}=${obd.v[k]}`).join(' · ') || '-');
  L.push('', '— سجل الاتصال —', ...obd.log.slice(-60));
  return L.join('\n');
}
function sendObdReport() {
  const text = obdReportText();
  if (native && native.shareText) native.shareText(text);
  else if (navigator.clipboard) { navigator.clipboard.writeText(text); toast('نُسخ التقرير'); }
}

/* ---------- ربط قطعة OBD ---------- */
const LIKELY_OBD = /obd|elm|v-?link|vgate|veepeak|konnwei|icar|scan|carista|viecar|kiwi|vlinker|android-?vlink|ios-?vlink/i;
views.obdpick = () => {
  const bt = btStatus();
  let paired = [];
  if (native && native.obdPaired) { try { paired = JSON.parse(native.obdPaired()); } catch (e) { paired = []; } }
  if (!Array.isArray(paired)) paired = [];
  const sortDev = (list) => [...list].sort((a, b) => (LIKELY_OBD.test(b.name) ? 1 : 0) - (LIKELY_OBD.test(a.name) ? 1 : 0));
  const row = (dv) => `<button class="list-item dev" data-dev="${esc(dv.address)}" data-type="${dv.type || 'auto'}" data-name="${esc(dv.name)}">
      <span class="di">${icon(LIKELY_OBD.test(dv.name) ? 'car-front' : 'bluetooth', 24)}</span>
      <span class="grow"><div class="n">${esc(dv.name || 'جهاز بلا اسم')} ${LIKELY_OBD.test(dv.name) ? '<span class="tag-ok">غالبًا قطعة OBD</span>' : ''}</div><div class="a" dir="ltr">${esc(dv.address)}${dv.type === 'le' ? ' · BLE' : ''}</div></span>
      <span class="btn sm">${S.obd && S.obd.address === dv.address ? 'المختارة' : 'اختيار'}</span></button>`;
  return `
  ${subHead('ربط قطعة OBD', 'carstatus')}
  <div class="steps">
    <div class="step"><span>1</span>ركّب القطعة في منفذ OBD تحت الطبلون، يسار الدركسون.</div>
    <div class="step"><span>2</span>شغّل السيارة (زر التشغيل حتى تظهر READY).</div>
    <div class="step"><span>3</span>اختر القطعة من القائمة. يتصل التطبيق بها تلقائيًا بعد ذلك.</div>
  </div>
  ${!native ? `<div class="banner warn">${icon('info', 22)}<span>هذه الشاشة تعمل في التطبيق على التابلت.</span></div>` : ''}
  ${bt && !bt.permission ? `<div class="banner warn">${icon('shield-alert', 22)}<span class="grow">يحتاج التطبيق إذن «الأجهزة القريبة» ليتصل بالقطعة عبر Bluetooth.</span><button class="btn sm" id="btPerm">السماح</button></div>` : ''}
  ${bt && bt.permission && !bt.enabled ? `<div class="banner warn">${icon('bluetooth-off', 22)}<span class="grow">Bluetooth مغلق في التابلت.</span><button class="btn sm" id="btOn">تشغيل Bluetooth</button></div>` : ''}
  <div class="grid2" style="margin-top:16px">
    <div class="card">
      <h2>القطع المقترنة</h2>
      <p class="muted small-note">القطع من النوع العادي تُقرن أولًا من إعدادات Bluetooth. إن طلبت رمزًا فهو غالبًا <b>1234</b> أو <b>0000</b>.</p>
      ${paired.length ? sortDev(paired).map(row).join('') : '<div class="empty">لا توجد أجهزة مقترنة.</div>'}
      <button class="btn ghost sm" id="btSettings" style="margin-top:10px">${icon('external-link', 18)}فتح إعدادات Bluetooth</button>
    </div>
    <div class="card">
      <h2>قطع Bluetooth 4.0 القريبة</h2>
      <p class="muted small-note">القطع الحديثة (التي تعمل مع الآيفون أيضًا) لا تظهر في الإعدادات ولا تحتاج اقترانًا. اضغط «بحث» والسيارة تعمل.</p>
      ${obd.found.length ? sortDev(obd.found).map(row).join('') : `<div class="empty">${obd.scan === 'scanning' ? 'جارٍ البحث…' : obd.scan === 'done' ? 'لم يُعثر على قطع. افصل القطعة من موبايلك (CarScanner) وتأكد أن السيارة READY ثم اضغط بحث.' : 'لم يُعثر على قطع بعد.'}</div>`}
      <button class="btn sm" id="bleScan" style="margin-top:10px" ${obd.scan === 'scanning' ? 'disabled' : ''}>${icon('bluetooth-searching', 18)}${obd.scan === 'scanning' ? 'جارٍ البحث…' : 'بحث'}</button>
    </div>
  </div>
  ${S.obd ? `<div class="row" style="margin-top:16px"><span class="grow"></span><button class="btn danger sm" id="obdForget">${icon('trash-2', 18)}إلغاء ربط القطعة</button></div>` : ''}`;
};
after.obdpick = () => {
  main.querySelectorAll('[data-dev]').forEach((b) => { b.onclick = () => obdChoose({ address: b.dataset.dev, name: b.dataset.name, type: b.dataset.type }); });
  const p = $('#btPerm'); if (p) p.onclick = () => native.obdRequestPermission();
  const on = $('#btOn'); if (on) on.onclick = () => native.enableBluetooth();
  const s = $('#btSettings'); if (s) s.onclick = () => { if (native) native.openBluetoothSettings(); else toast('(في المتصفح) تُفتح إعدادات Bluetooth على التابلت'); };
  const sc = $('#bleScan'); if (sc) sc.onclick = () => { if (!native) { toast('(في المتصفح) البحث يعمل على التابلت'); return; } obd.found = []; obd.scan = 'scanning'; native.obdScan(); render(); };
  const f = $('#obdForget'); if (f) f.onclick = async () => {
    if (!(await ask('إلغاء ربط القطعة؟ سيتوقف الاتصال التلقائي بالسيارة.', 'إلغاء الربط', 'unplug'))) return;
    if (native) native.obdDisconnect();
    S.obd = null; obd.state = 'off'; obd.dtc = null; obd.info = {}; save(); go('carstatus');
  };
};

/* ---------- شاشة القيادة (العدّاد) ---------- */
views.drive = () => {
  const st = S.settings;
  return `
  ${subHead('عدّاد السرعة', 'home', `<button class="btn ghost sm" id="voiceBtn">${icon(st.voice ? 'volume-2' : 'volume-x', 20)}${st.voice ? 'الصوت يعمل' : 'الصوت مكتوم'}</button>`)}
  <div class="drive">
    <div class="card gauge-card">
      <svg viewBox="0 0 360 360" class="gauge">
        <defs><linearGradient id="gg" x1="0" y1="1" x2="1" y2="0"><stop offset="0" style="stop-color:var(--acc)"/><stop offset="1" style="stop-color:var(--acc-2)"/></linearGradient></defs>
        <circle cx="180" cy="180" r="${G_R}" fill="none" stroke="var(--icon-bg)" stroke-width="22" stroke-linecap="round"
          stroke-dasharray="${G_ARC} ${G_C}" transform="rotate(135 180 180)"/>
        <circle id="gaugeArc" class="gauge-arc" cx="180" cy="180" r="${G_R}" fill="none" stroke="url(#gg)" stroke-width="22" stroke-linecap="round"
          stroke-dasharray="0 ${G_C}" transform="rotate(135 180 180)"/>
        <g id="limitMark"><line x1="${180 + G_R - 20}" y1="180" x2="${180 + G_R + 20}" y2="180" stroke="#ff6b6b" stroke-width="6" stroke-linecap="round"/></g>
      </svg>
      <div class="gauge-center">
        <div class="speed-huge" data-live="speed">—</div>
        <div class="unit">كم/س</div>
        <div class="row" style="justify-content:center;margin-top:10px"><span class="muted">الحد</span><span class="limit-sign sm" data-live="limit">${activeLimit()}</span></div>
        <div class="row" style="justify-content:center;margin-top:10px;gap:8px">${SPEED_LIMITS.map((n) => `<button class="btn ${Number(st.speedLimit) === n ? '' : 'ghost'} sm" data-setlimit="${n}">${n}</button>`).join('')}</div>
      </div>
    </div>
    <div class="drive-side">
      ${fuelMeter()}
      <div class="stats">
        <div class="stat">${icon('gauge', 20)}<span>أعلى سرعة</span><b><span id="tripMax">0</span> <small>كم/س</small></b></div>
        <div class="stat">${icon('milestone', 20)}<span>المسافة</span><b><span id="tripDist">0.0</span> <small>كم</small></b></div>
        <div class="stat">${icon('timer', 20)}<span>زمن الحركة</span><b id="tripTime">0:00 د</b></div>
        <div class="stat">${icon('activity', 20)}<span>دورات المحرك</span><b><span data-obd="rpm">—</span> <small>rpm</small></b></div>
      </div>
      <div class="card" style="padding:16px">
        <div class="field-label">حد السرعة للتنبيه</div>
        <div class="chips">${SPEED_LIMITS.map((v) => `<button class="chip-btn ${Number(st.speedLimit) === v ? 'on' : ''}" data-limit="${v}">${v}</button>`).join('')}</div>
      </div>
      <div class="row">
        ${hasLocation() ? `<button class="btn grow cam-here" id="camHere">${icon('cctv', 22)}كاميرا هنا</button>` : ''}
        <button class="btn ghost ${hasLocation() ? '' : 'grow'}" id="resetTrip">${icon('rotate-ccw', 20)}تصفير الرحلة</button>
      </div>
      ${gpsLine()}
    </div>
  </div>`;
};
after.drive = () => {
  main.querySelectorAll('[data-setlimit]').forEach((b) => { b.onclick = () => { S.settings.speedLimit = Number(b.dataset.setlimit); save(); updateLive(); render(); }; });
  $('#voiceBtn').onclick = () => { S.settings.voice = !S.settings.voice; save(); render(); };
  main.querySelectorAll('[data-limit]').forEach((b) => { b.onclick = () => { S.settings.speedLimit = Number(b.dataset.limit); save(); render(); }; });
  $('#resetTrip').onclick = () => { trip.distance = 0; trip.moving = 0; trip.max = 0; fuel.liters = 0; fuel.km = 0; updateLive(); toast('تم تصفير الرحلة'); };
  const ch = $('#camHere'); if (ch) ch.onclick = addCameraHere;
};
function addCameraHere() {
  if (!geo.fix || !fresh()) { toast('لا توجد إشارة GPS حالية لحفظ موقع الكاميرا'); return; }
  const n = S.cameras.length + 1;
  const id = uid();
  S.cameras.push({ id, name: `كاميرا ${n}`, lat: geo.fix.lat, lng: geo.fix.lng, limit: Number(S.settings.speedLimit) || '' });
  alertState.cams[id] = { armed: false, lastD: 0, approaching: false };
  save(); toast('حُفظت الكاميرا في موقعك الحالي. عدّل اسمها وحدّها لاحقًا والسيارة متوقفة.');
  if (view === 'cameras') render();
}

/* ---------- التطبيقات (1.8.4) ---------- */
/* كل تطبيقات التابلت داخل وضع السيارة: بحث، وفتح بلمسة، وتثبيت لين ٣ في الشريط. */
let APPS = null;
let appsEdit = false;
const appKey = (a) => `${a.pkg}/${a.cls || ''}`;
const appIcon = (a, cls = '') => (a.icon
  ? `<span class="${cls} app-ic"><img src="${a.icon}" alt=""></span>`
  : `<span class="${cls} app-ic letter">${esc((a.label || '?').trim().charAt(0))}</span>`);
function loadApps(force) {
  if (APPS && !force) return APPS;
  try { APPS = native && native.listApps ? JSON.parse(native.listApps()) : []; } catch (e) { APPS = []; }
  return APPS;
}
/* المثبّت في الشريط، بشرط إنه لسا مثبّت في التابلت. */
/* أزرار الشريط بالترتيب اللي اختاره (أول واحد يمين). اللي شرطه ما تحقق (Waze مو مثبّت مثلًا) ما يطلع. */
const dockApp = (k) => S.settings.dockApps.find((a) => dockAppKey(a) === k);
const dockShown = (k) => {
  if (k.startsWith('app:')) { const a = dockApp(k); return !!a && (!native || !native.isInstalled || native.isInstalled(a.pkg)); }
  const d = DOCK_ITEMS[k]; return !!d && (!d[3] || d[3]());
};
const dockLabel = (k) => (k.startsWith('app:') ? (dockApp(k) || {}).label || '' : DOCK_ITEMS[k][2]);
const dockIcon = (k, size = 26) => {
  if (k.startsWith('app:')) return appIcon(dockApp(k) || {}, 'ai');
  const d = DOCK_ITEMS[k]; return `<span class="ai ${d[0]}">${icon(d[1], size)}</span>`;
};
const dockList = () => { if (!Array.isArray(S.settings.dock)) S.settings.dock = DOCK_DEFAULT.slice(); return S.settings.dock; };
const dockCount = () => dockList().filter(dockShown).length;
function dockButtons() {
  return dockList().filter(dockShown).map((k) => {
    if (k.startsWith('app:')) { const a = dockApp(k); return `<button class="app-b dpin" data-open-pkg="${esc(a.pkg)}" data-open-cls="${esc(a.cls || '')}">${dockIcon(k)}<span>${esc(a.label)}</span></button>`; }
    return `<button class="app-b" data-act="${k}">${dockIcon(k)}<span>${DOCK_ITEMS[k][2]}</span></button>`;
  }).join('');
}
const isPinned = (a) => S.settings.dockApps.some((p) => appKey(p) === appKey(a));
function launchApp(pkg, cls) {
  if (native && native.openActivity && cls && native.openActivity(pkg, cls) === true) return;
  openPkg(pkg);
}
function bindOpenApps() {
  main.querySelectorAll('[data-open-pkg]').forEach((b) => { b.onclick = () => launchApp(b.dataset.openPkg, b.dataset.openCls); });
}
function togglePin(a) {
  const st = S.settings, list = st.dockApps, k = dockAppKey(a);
  const i = list.findIndex((p) => appKey(p) === appKey(a));
  if (i >= 0) { list.splice(i, 1); st.dock = st.dock.filter((x) => x !== k); toast(`شلت «${a.label}» من الشريط`); }
  else if (dockCount() >= DOCK_TOTAL) { toast(`الشريط يتسع ${DOCK_TOTAL} أزرار بس. شل واحد من «ترتيب الشريط» أول.`); return; }
  else {
    list.push({ pkg: a.pkg, cls: a.cls, label: a.label, icon: a.icon });
    const at = st.dock.indexOf('apps') >= 0 ? st.dock.indexOf('apps') : st.dock.indexOf('tools');
    st.dock.splice(at >= 0 ? at : st.dock.length, 0, k);
    toast(`ثبّتنا «${a.label}» في الشريط`);
  }
  save();
}
const appTile = (a, i) => `<button class="app-t ${appsEdit && isPinned(a) ? 'pinned' : ''}" data-app="${i}" data-name="${esc(a.label.toLowerCase())}">${appIcon(a, 'app-ic-w')}<span class="app-n">${esc(a.label)}</span>${appsEdit ? `<span class="pin-b">${icon(isPinned(a) ? 'check' : 'plus', 16)}</span>` : ''}</button>`;
views.apps = () => {
  const hs = homeStatus();
  const side = `${hs && hs.isDefault ? `<button class="btn ghost sm" data-act="launcher">${icon('house', 20)}الرئيسية الأصلية</button>` : ''}
    <button class="btn ${appsEdit ? '' : 'ghost'} sm" id="appsEdit">${icon(appsEdit ? 'check' : 'pin', 20)}${appsEdit ? 'تم' : 'ثبّت في الشريط'}</button>`;
  return `${subHead('التطبيقات', 'home', side)}
  <div class="apps-bar">
    <label class="apps-search">${icon('search', 20)}<input type="search" id="appsQ" placeholder="ابحث عن تطبيق" autocomplete="off"></label>
  </div>
  ${appsEdit ? `<div class="banner apps-note">${icon('pin', 22)}<span class="grow">اختر التطبيقات اللي تبيها في شريط الرئيسية، واضغط مرة ثانية عشان تشيلها. ترتيبها من «رتّب الشريط».</span><button class="btn sm" data-act="dockedit">${icon('layout-grid', 18)}رتّب الشريط</button></div>` : ''}
  <div class="apps-grid" id="appsGrid"><div class="apps-wait">${icon('loader', 26)}<span>نجمع تطبيقاتك…</span></div></div>`;
};
after.apps = () => {
  const grid = $('#appsGrid');
  const q = $('#appsQ');
  const fill = () => {
    const list = loadApps();
    if (!native || !native.listApps) { grid.innerHTML = `<div class="apps-empty">${icon('tablet', 30)}<span>قائمة التطبيقات تطلع على التابلت. حدّث «وضع السيارة» لآخر نسخة لو ما ظهرت.</span></div>`; return; }
    if (!list.length) { grid.innerHTML = `<div class="apps-empty">${icon('package', 30)}<span>ما لقينا تطبيقات.</span></div>`; return; }
    grid.innerHTML = list.map(appTile).join('') + '<div class="apps-empty none" hidden>ما فيه تطبيق بهذا الاسم.</div>';
    grid.querySelectorAll('[data-app]').forEach((b) => {
      const a = list[Number(b.dataset.app)];
      b.onclick = () => {
        if (appsEdit) { togglePin(a); b.classList.toggle('pinned', isPinned(a)); b.querySelector('.pin-b').innerHTML = icon(isPinned(a) ? 'check' : 'plus', 16); return; }
        launchApp(a.pkg, a.cls);
      };
    });
    filter();
  };
  const filter = () => {
    const v = q.value.trim().toLowerCase();
    let n = 0;
    grid.querySelectorAll('[data-app]').forEach((b) => { const ok = !v || b.dataset.name.includes(v); b.hidden = !ok; if (ok) n++; });
    const none = grid.querySelector('.none'); if (none) none.hidden = n > 0;
  };
  q.oninput = filter;
  $('#appsEdit').onclick = async () => {
    if (!appsEdit && !(await requireUnlock())) return;
    appsEdit = !appsEdit; render();
  };
  // أول مرة تاخذ ثانية لأن الأيقونات تنجمع، فنعرض «نجمع تطبيقاتك» قبلها.
  // بعدها نعرض المحفوظ فورًا ونحدّث بالخلفية (لو نزّلت تطبيق جديد).
  const keys = () => (APPS || []).map(appKey).join('|');
  const had = APPS ? keys() : null;
  if (APPS) fill();
  setTimeout(() => { loadApps(true); if (view === 'apps' && keys() !== had) fill(); }, 30);
};

/* ---------- ترتيب الشريط (1.8.9) ---------- */
views.dockedit = () => {
  if (!isUnlocked()) return lockedScreen('ترتيب الشريط');
  const dock = dockList();
  const free = Object.keys(DOCK_ITEMS).filter((k) => !dock.includes(k) && dockShown(k));
  const row = (k, i) => `<div class="de-row ${dockShown(k) ? '' : 'off'}">
    <span class="de-n">${i + 1}</span>${dockIcon(k, 22)}
    <span class="grow"><b>${esc(dockLabel(k))}</b>${dockShown(k) ? '' : '<small>ما يطلع في هذا الجهاز</small>'}</span>
    <button class="btn ghost sm" data-mv="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="يمين">${icon('chevron-right', 20)}يمين</button>
    <button class="btn ghost sm" data-mv="${i}" data-dir="1" ${i === dock.length - 1 ? 'disabled' : ''} aria-label="يسار">يسار${icon('chevron-left', 20)}</button>
    ${k === 'tools' ? '<span class="de-fixed">ثابت</span>' : `<button class="btn ghost sm de-rm" data-rm="${i}" aria-label="شيل">${icon('x', 18)}</button>`}
  </div>`;
  return `${subHead('ترتيب الشريط', 'settings')}
  <nav class="surf dock dock-prev" aria-hidden="true">
    <button class="app-b lockb"><span class="ai g-park">${icon('square-parking', 26)}</span><span>متوقفة؟</span></button>
    <div class="vsep"></div>
    ${dockButtons()}
  </nav>
  <div class="card">
    <h2 class="de-h">بالترتيب من اليمين <span class="muted">${dockCount()} من ${DOCK_TOTAL}</span></h2>
    ${dock.map(row).join('')}
  </div>
  <div class="card">
    <h2 class="de-h">أضف للشريط</h2>
    <div class="de-add">${free.map((k) => `<button class="de-chip" data-add="${k}">${dockIcon(k, 18)}<span>${DOCK_ITEMS[k][2]}</span></button>`).join('') || '<span class="muted">كل الأزرار موجودة في الشريط.</span>'}</div>
    <div class="row" style="margin-top:14px">
      <button class="btn" data-act="appsPin">${icon('grid-3x3', 20)}أضف تطبيق من التابلت</button>
      <button class="btn ghost" id="deReset">${icon('rotate-ccw', 20)}رجّع الترتيب الأصلي</button>
    </div>
  </div>`;
};
after.dockedit = () => {
  const dock = dockList();
  const done = () => { save(); render(); };
  main.querySelectorAll('[data-mv]').forEach((b) => { b.onclick = () => {
    const i = Number(b.dataset.mv), j = i + Number(b.dataset.dir);
    if (j < 0 || j >= dock.length) return;
    const t = dock[i]; dock[i] = dock[j]; dock[j] = t; done();
  }; });
  main.querySelectorAll('[data-rm]').forEach((b) => { b.onclick = () => {
    const k = dock[Number(b.dataset.rm)];
    if (k === 'tools') return;
    dock.splice(Number(b.dataset.rm), 1);
    if (k.startsWith('app:')) S.settings.dockApps = S.settings.dockApps.filter((a) => dockAppKey(a) !== k);
    done();
  }; });
  main.querySelectorAll('[data-add]').forEach((b) => { b.onclick = () => {
    if (dockCount() >= DOCK_TOTAL) { toast(`الشريط يتسع ${DOCK_TOTAL} أزرار بس. شل واحد أول.`); return; }
    const at = dock.indexOf('tools');
    dock.splice(at >= 0 ? at : dock.length, 0, b.dataset.add); done();
  }; });
  $('#deReset').onclick = async () => {
    if (!(await ask('نرجّع الشريط مثل ما كان أول؟ تطبيقات التابلت اللي ثبّتها تنشال منه.', 'رجّعه', 'rotate-ccw'))) return;
    S.settings.dock = DOCK_DEFAULT.slice(); S.settings.dockApps = []; done();
  };
};

/* ---------- المزيد ---------- */
views.tools = () => {
  const t = (act, ic, label, sub, cls = '') => `<button class="tile ${cls}" data-act="${act}"><span class="ti">${icon(ic, 30)}</span><span><div class="tl">${label}</div><div class="ts">${sub}</div></span></button>`;
  const due = dueReminders().length;
  const loc = hasLocation();
  return `${subHead('المزيد')}
  <div class="tiles tools">
    ${t('carstatus', 'activity', 'حالة السيارة', 'القراءات · الأعطال · القطعة', 'primary')}
    ${t('drivers', 'users', 'السائقون', activeProfile() ? esc(activeProfile().name) : 'اسمك · شكل البرنامج · إعداداتك')}
    ${t('mycar', 'car', 'سيارتي', S.settings.car ? esc(carTitle(S.settings.car)) : 'الشركة · الموديل · صورة سيارتك')}
    ${t('apps', 'grid-3x3', 'التطبيقات', 'كل تطبيقات التابلت')}
    ${t('drive', 'gauge', 'عدّاد السرعة', 'السرعة · الرحلة')}
    ${t('reminders', 'bell-ring', 'تذكيرات السيارة', due ? `${due} تذكير قريب` : 'الاستمارة · التأمين · الفحص')}
    ${t('dests', 'map-pin', 'كل الوجهات', `${S.destinations.length} وجهات محفوظة`)}
    ${t('nearby', 'map-pinned', 'القريب مني', 'وقود · مسجد · صيدلية')}
    ${loc ? t('cameras', 'cctv', 'كاميرات ساهر', `${S.cameras.length} كاميرا محفوظة`) : ''}
    ${loc ? t('parking', 'square-parking', 'أين أوقفت سيارتي؟', S.parking ? 'موقع محفوظ' : 'احفظ مكان الوقوف') : ''}
    ${loc ? t('share', 'share-2', 'أرسل موقعي', 'واتساب أو أي تطبيق') : ''}
    ${t('settings', 'settings', 'الإعدادات', 'المظهر · التطبيقات · الصوت')}
    ${t('carplay', 'send', 'أرسل وجهتك للجوال', 'للآيفون وكار بلاي')}
    ${t('about', 'info', 'عن التطبيق', 'الخصوصية والحدود')}
  </div>`;
};

/* ---------- كاميرات ساهر ---------- */
views.cameras = () => {
  const st = S.settings;
  const un = isUnlocked();
  const here = fresh() ? geo.fix : null;
  return `
  ${subHead('كاميرات ساهر', 'tools', `<button class="btn sm" id="camHere">${icon('crosshair', 20)}كاميرا في موقعي</button>`)}
  <div class="banner" style="margin-bottom:16px">${icon('info', 22)}<span>لا توجد قاعدة بيانات رسمية عامة لمواقع كاميرات ساهر، لذلك <b>أنت من يضيفها</b>. التنبيه يحتاج مصدر موقع (GPS)، <b>وهو تذكير لا يغني عن الالتزام بالسرعة النظامية</b>.</span></div>
  <div class="grid2">
    <div class="card">
      <div class="toggle"><span class="t">${icon('bell-ring', 22)}تنبيه الاقتراب من الكاميرات</span><button class="switch ${st.cameraAlert ? 'on' : ''}" data-sw="cameraAlert"></button></div>
      <div class="field-label" style="margin-top:12px">المسافة قبل التنبيه</div>
      <div class="chips">${[300, 500, 800, 1000].map((v) => `<button class="chip-btn ${Number(st.alertDistance) === v ? 'on' : ''}" data-dist="${v}">${v === 1000 ? '1 كم' : `${v} م`}</button>`).join('')}</div>
    </div>
    <div class="card">
      <div class="toggle"><span class="t">${icon('gauge', 22)}تنبيه تجاوز السرعة</span><button class="switch ${st.overspeedAlert ? 'on' : ''}" data-sw="overspeedAlert"></button></div>
      <div class="field-label" style="margin-top:12px">الحد العام (يُستبدل بحد الكاميرا عند الاقتراب منها)</div>
      <div class="chips">${SPEED_LIMITS.map((v) => `<button class="chip-btn ${Number(st.speedLimit) === v ? 'on' : ''}" data-limit="${v}">${v}</button>`).join('')}</div>
    </div>
  </div>
  <div class="card" style="margin-top:16px">
    <h2 style="margin-bottom:8px">الكاميرات المحفوظة</h2>
    ${S.cameras.map((c) => `<div class="list-item">
      <span class="di">${icon('cctv', 24)}</span>
      <span class="grow"><div class="n">${esc(c.name)}</div><div class="a">${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}${here ? ` · تبعد ${roundDist(haversine(here, c))}` : ''}</div></span>
      ${un ? `<input type="number" class="mini" data-camlimit="${c.id}" value="${c.limit || ''}" placeholder="الحد" min="20" max="160">
              <button class="btn ghost sm" data-camname="${c.id}">${icon('pencil', 18)}</button>
              <button class="btn danger sm" data-camdel="${c.id}">${icon('trash-2', 18)}</button>` : (c.limit ? `<span class="limit-sign sm">${c.limit}</span>` : '')}
    </div>`).join('') || '<div class="empty">لا توجد كاميرات بعد.</div>'}
    ${un ? `<form class="row" id="camForm" style="margin-top:14px">
      <input type="text" name="name" placeholder="الاسم (مثلًا: طريق الملك فهد)" style="flex:2" required>
      <input type="text" name="coords" placeholder="الإحداثيات: 24.7136,46.6753" dir="ltr" style="flex:2" required>
      <input type="number" name="limit" placeholder="الحد" min="20" max="160" style="flex:1">
      <button class="btn">${icon('plus', 20)}إضافة</button></form>` : '<p class="muted small-note">للتعديل أو الحذف أو الإدخال اليدوي: أوقف السيارة واضغط «متوقفة؟».</p>'}
  </div>`;
};
after.cameras = () => {
  $('#camHere').onclick = addCameraHere;
  main.querySelectorAll('[data-sw]').forEach((b) => { b.onclick = () => { const k = b.dataset.sw; S.settings[k] = !S.settings[k]; save(); render(); }; });
  main.querySelectorAll('[data-dist]').forEach((b) => { b.onclick = () => { S.settings.alertDistance = Number(b.dataset.dist); alertState.cams = {}; save(); render(); }; });
  main.querySelectorAll('[data-limit]').forEach((b) => { b.onclick = () => { S.settings.speedLimit = Number(b.dataset.limit); save(); render(); }; });
  main.querySelectorAll('[data-camlimit]').forEach((el) => {
    el.onchange = () => { const c = S.cameras.find((x) => x.id === el.dataset.camlimit); c.limit = el.value ? Number(el.value) : ''; save(); toast('تم الحفظ'); };
  });
  main.querySelectorAll('[data-camname]').forEach((b) => {
    b.onclick = () => {
      const c = S.cameras.find((x) => x.id === b.dataset.camname);
      const name = prompt('اسم الكاميرا', c.name);
      if (name && name.trim()) { c.name = name.trim(); save(); render(); }
    };
  });
  main.querySelectorAll('[data-camdel]').forEach((b) => {
    b.onclick = async () => { if (await ask('حذف هذه الكاميرا؟', 'حذف', 'trash-2')) { S.cameras = S.cameras.filter((x) => x.id !== b.dataset.camdel); save(); render(); } };
  });
  const f = $('#camForm');
  if (f) f.onsubmit = (e) => {
    e.preventDefault();
    const p = parseCoords(f.coords.value);
    if (!p) { toast('اكتب الإحداثيات بهذا الشكل: 24.7136,46.6753'); return; }
    S.cameras.push({ id: uid(), name: f.name.value.trim(), ...p, limit: f.limit.value ? Number(f.limit.value) : '' });
    save(); toast('أُضيفت الكاميرا'); render();
  };
};

/* ---------- أين أوقفت سيارتي ---------- */
views.parking = () => {
  const p = S.parking;
  const here = fresh() ? geo.fix : null;
  return `
  ${subHead('أين أوقفت سيارتي؟', 'tools')}
  <div class="grid2">
    <div class="card center-card">
      <div class="big-icon">${icon('square-parking', 52)}</div>
      ${p ? `<h2>موقع سيارتك محفوظ</h2>
        <p class="muted">${new Date(p.time).toLocaleString(LOC, { weekday: 'long', hour: 'numeric', minute: '2-digit' })}${here ? ` · تبعد عنك ${roundDist(haversine(here, p))}` : ''}</p>
        <div class="row" style="justify-content:center">
          <button class="btn" id="walkTo">${icon('footprints', 22)}الذهاب إليها مشيًا</button>
          <button class="btn danger" id="clearPark">${icon('trash-2', 20)}مسح</button>
        </div>`
      : `<h2>لم تحفظ مكان الوقوف بعد</h2><p class="muted">عند إيقاف السيارة اضغط الزر، وسيرشدك التطبيق إليها لاحقًا عبر خرائط Google.</p>`}
    </div>
    <div class="card center-card">
      <button class="btn huge" id="savePark">${icon('locate-fixed', 28)}احفظ مكان سيارتي الآن</button>
      ${gpsLine()}
    </div>
  </div>`;
};
after.parking = () => {
  $('#savePark').onclick = () => {
    if (!geo.fix || !fresh()) { toast('لا توجد إشارة موقع حالية'); return; }
    S.parking = { lat: geo.fix.lat, lng: geo.fix.lng, time: Date.now() }; save(); toast('حُفظ مكان سيارتك'); render();
  };
  const w = $('#walkTo');
  if (w) w.onclick = () => openUrl(`https://www.google.com/maps/dir/?api=1&destination=${S.parking.lat},${S.parking.lng}&travelmode=walking`);
  const c = $('#clearPark');
  if (c) c.onclick = () => { S.parking = null; save(); render(); };
};

/* ---------- القريب مني ---------- */
const NEARBY = [['fuel', 'محطة وقود', 'محطة وقود'], ['moon-star', 'مسجد', 'مسجد'], ['pill', 'صيدلية', 'صيدلية'], ['coffee', 'مقهى', 'مقهى'],
  ['utensils', 'مطعم', 'مطعم'], ['banknote', 'صراف آلي', 'صراف آلي'], ['spray-can', 'مغسلة سيارات', 'مغسلة سيارات'], ['wrench', 'ورشة صيانة', 'ورشة صيانة سيارات'],
  ['hospital', 'مستشفى', 'مستشفى'], ['shopping-cart', 'سوبرماركت', 'سوبرماركت']];
views.nearby = () => `
  ${subHead('القريب مني', 'tools')}
  <p class="muted" style="margin-top:-6px">يفتح خرائط Google ويبحث حول موقعك.</p>
  <div class="near-grid">${NEARBY.map(([ic, l, q]) => `<button class="near" data-q="${q}"><span class="ti">${icon(ic, 30)}</span>${l}</button>`).join('')}</div>`;
after.nearby = () => {
  main.querySelectorAll('[data-q]').forEach((b) => { b.onclick = () => openUrl(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(b.dataset.q)}`); });
};

/* ---------- تذكيرات السيارة ---------- */
views.reminders = () => {
  const un = isUnlocked();
  return `
  ${subHead('تذكيرات السيارة', 'tools')}
  <p class="muted" style="margin-top:-6px">يظهر تنبيه في الشاشة الرئيسية قبل الموعد بـ 30 يومًا أو قبل ${REM_KM_WARN} كم. ${(() => { const o = currentOdometer(); return o != null ? `عداد السيارة الحالي: <b>${fmtKm(o)}</b> كم` : 'لم تُسجَّل قراءة العداد بعد (أدخلها من «سيارتي» أو تُقرأ تلقائيًا من OBD).'; })()}</p>
  <div class="card">
    ${S.reminders.map((r) => { const i = remInfo(r); return `<div class="list-item">
      <span class="di">${icon(r.icon || 'bell-ring', 24)}</span>
      <span class="grow"><div class="n">${esc(r.title)}</div><div class="a">${[r.date ? new Date(r.date + 'T00:00').toLocaleDateString(LOC, { day: 'numeric', month: 'long', year: 'numeric' }) : '', Number(r.targetKm) > 0 ? `عند ${fmtKm(r.targetKm)} كم` : '', Number(r.intervalKm) > 0 ? `كل ${fmtKm(r.intervalKm)} كم` : ''].filter(Boolean).join(' · ')}</div></span>
      <span class="due ${i.kind}">${i.label}</span>
      ${un ? `${Number(r.intervalKm) > 0 ? `<button class="btn sm" data-rdone="${r.id}" ${currentOdometer() == null ? 'disabled' : ''}>${icon('check', 18)}تمت الصيانة</button>` : ''}<input type="date" class="mini date" data-rdate="${r.id}" value="${r.date}"><input type="number" inputmode="numeric" class="mini" data-rtarget="${r.id}" value="${r.targetKm || ''}" placeholder="كم القادم" dir="ltr" style="width:96px"><input type="number" inputmode="numeric" class="mini" data-rint="${r.id}" value="${r.intervalKm || ''}" placeholder="كل كم" dir="ltr" style="width:80px"><button class="btn danger sm" data-rdel="${r.id}">${icon('trash-2', 18)}</button>` : ''}
    </div>`; }).join('') || '<div class="empty">لا توجد تذكيرات.</div>'}
    ${un ? `<form class="row" id="remForm" style="margin-top:14px;flex-wrap:wrap"><input type="text" name="title" placeholder="تذكير جديد (مثلًا: تغيير الزيت)" style="flex:2" required><input type="date" name="date" style="flex:1"><input type="number" inputmode="numeric" name="intervalKm" placeholder="كل كم (مثلًا 5000)" dir="ltr" style="flex:1"><button class="btn">${icon('plus', 20)}إضافة</button></form>
      <p class="muted small-note">اختر تاريخًا و/أو «كل كم». عند وجود «كل كم» يُحسب الموعد القادم من قراءة العداد الحالية.</p>`
      : '<p class="muted small-note">لتحديد المواعيد: أوقف السيارة واضغط «متوقفة؟».</p>'}
  </div>`;
};
after.reminders = () => {
  main.querySelectorAll('[data-rdate]').forEach((el) => { el.onchange = () => { S.reminders.find((r) => r.id === el.dataset.rdate).date = el.value; save(); render(); }; });
  main.querySelectorAll('[data-rtarget]').forEach((el) => { el.onchange = () => { S.reminders.find((r) => r.id === el.dataset.rtarget).targetKm = Math.max(0, Number(el.value) || 0); save(); render(); }; });
  main.querySelectorAll('[data-rint]').forEach((el) => { el.onchange = () => { const r = S.reminders.find((x) => x.id === el.dataset.rint); r.intervalKm = Math.max(0, Number(el.value) || 0); const o = currentOdometer(); if (r.intervalKm && !r.targetKm && o != null) r.targetKm = Math.round(o + r.intervalKm); save(); render(); }; });
  main.querySelectorAll('[data-rdone]').forEach((b) => { b.onclick = () => {
    const r = S.reminders.find((x) => x.id === b.dataset.rdone), o = currentOdometer();
    if (!r || o == null || !(Number(r.intervalKm) > 0)) { toast('أدخل قراءة العداد أولًا'); return; }
    r.targetKm = Math.round(o + Number(r.intervalKm)); delete carAlert.last[`rem-${r.id}`]; save(); toast(`تم. الموعد القادم عند ${fmtKm(r.targetKm)} كم`); render();
  }; });
  main.querySelectorAll('[data-rdel]').forEach((b) => { b.onclick = () => { S.reminders = S.reminders.filter((r) => r.id !== b.dataset.rdel); save(); render(); }; });
  const f = $('#remForm');
  if (f) f.onsubmit = (e) => { e.preventDefault(); 
    const intervalKm = Math.max(0, Number(f.intervalKm.value) || 0);
    if (!f.date.value && !intervalKm) { toast('اختر تاريخًا أو اكتب «كل كم»'); return; }
    const o = currentOdometer();
    S.reminders.push({ id: uid(), title: f.title.value.trim(), date: f.date.value, intervalKm, targetKm: intervalKm && o != null ? Math.round(o + intervalKm) : 0, icon: intervalKm ? 'droplet' : 'bell-ring' }); save(); render(); };
};

/* ---------- الوجهات ---------- */
views.dests = () => `
  ${subHead('الوجهات', 'tools', `<button class="btn sm" id="addDest" ${isUnlocked() ? '' : 'disabled'}>${icon('plus', 20)}وجهة جديدة</button>`)}
  ${isUnlocked() ? '' : `<div class="banner warn" style="margin-bottom:16px">${icon('triangle-alert', 22)}<span>الإضافة والتعديل والحذف متاحة فقط والسيارة متوقفة. اضغط «متوقفة؟».</span></div>`}
  <div class="card">
    ${S.destinations.map((d) => `
      <div class="list-item">
        <span class="di">${icon(d.icon, 26)}</span>
        <span class="grow"><div class="n">${esc(d.name)} ${d.pinned ? `<span class="pin">${icon('star', 16)}</span>` : ''}</div><div class="a">${d.address ? esc(d.address) : 'بدون عنوان'}</div></span>
        <button class="btn sm" data-g="${d.id}">${icon('map', 18)}Google</button>
        ${hasWaze() ? `<button class="btn ghost sm" data-w="${d.id}">${icon('navigation', 18)}Waze</button>` : ''}
        ${isUnlocked() ? `<button class="btn ghost sm" data-edit="${d.id}" aria-label="تعديل">${icon('pencil', 18)}</button>` : ''}
      </div>`).join('') || '<div class="empty">لا توجد وجهات.</div>'}
  </div>`;
after.dests = () => {
  const find = (id) => S.destinations.find((d) => d.id === id);
  main.querySelectorAll('[data-g]').forEach((b) => { b.onclick = () => navigate(find(b.dataset.g), 'google'); });
  main.querySelectorAll('[data-w]').forEach((b) => { b.onclick = () => navigate(find(b.dataset.w), 'waze'); });
  main.querySelectorAll('[data-edit]').forEach((b) => { b.onclick = () => { editId = b.dataset.edit; go('edit'); }; });
  $('#addDest').onclick = () => { if (!isUnlocked()) return; editId = null; go('edit'); };
};

const lockedScreen = (title) => `${subHead(title)}<div class="card locked-msg"><div class="big">${icon('lock', 44)}</div><h1>مقفل أثناء القيادة</h1><p class="muted">أوقف السيارة في مكان آمن، ثم اضغط «متوقفة؟» في الشاشة الرئيسية.</p></div>`;
views.edit = () => {
  if (!isUnlocked()) return lockedScreen('تعديل وجهة');
  const d = S.destinations.find((x) => x.id === editId) || { name: '', address: '', icon: 'star', pinned: false };
  return `
  ${subHead(editId ? 'تعديل وجهة' : 'وجهة جديدة', 'dests')}
  <form class="card" id="destForm">
    <div class="grid2">
      <label class="field"><span>الاسم</span><input type="text" name="name" value="${esc(d.name)}" required maxlength="40" placeholder="مثلًا: بيت الأهل"></label>
      <label class="field"><span>العنوان أو اسم المكان أو الإحداثيات</span><input type="text" name="address" value="${esc(d.address)}" placeholder="كما تبحث عنه في خرائط Google"></label>
    </div>
    ${geo.fix && fresh() ? `<button type="button" class="btn ghost sm" id="useHere" style="margin:-6px 0 16px">${icon('crosshair', 18)}استخدم موقعي الحالي</button>` : ''}
    <div class="field-label">الأيقونة</div>
    <div class="icons" style="margin-bottom:16px">${ICONS.map((i) => `<button type="button" data-icon="${i}" class="${i === d.icon ? 'on' : ''}">${icon(i, 26)}</button>`).join('')}</div>
    <input type="hidden" name="icon" value="${d.icon}">
    <div class="toggle"><span class="t">${icon('star', 22)}تثبيت في الشاشة الرئيسية</span><button type="button" class="switch ${d.pinned ? 'on' : ''}" id="pinSw" aria-label="تثبيت"></button></div>
    <div class="row" style="margin-top:18px">
      <button class="btn">${icon('check', 22)}حفظ</button>
      <button type="button" class="btn ghost" id="cancel">إلغاء</button>
      ${d.address ? `<button type="button" class="btn ghost" id="testDest">${icon('route', 20)}تجربة في الخرائط</button>` : ''}
      <span class="grow"></span>
      ${editId ? `<button type="button" class="btn danger" id="delDest">${icon('trash-2', 20)}حذف</button>` : ''}
    </div>
  </form>`;
};
after.edit = () => {
  const f = $('#destForm');
  if (!f) return;
  let pinned = $('#pinSw').classList.contains('on');
  $('#pinSw').onclick = (e) => { pinned = !pinned; e.currentTarget.classList.toggle('on', pinned); };
  main.querySelectorAll('[data-icon]').forEach((b) => {
    b.onclick = () => { f.icon.value = b.dataset.icon; main.querySelectorAll('[data-icon]').forEach((x) => x.classList.toggle('on', x === b)); };
  });
  const uh = $('#useHere');
  if (uh) uh.onclick = () => { f.address.value = `${geo.fix.lat.toFixed(6)},${geo.fix.lng.toFixed(6)}`; };
  $('#cancel').onclick = () => go('dests');
  const del = $('#delDest');
  if (del) del.onclick = async () => {
    if (!(await ask('حذف هذه الوجهة؟', 'حذف', 'trash-2'))) return;
    S.destinations = S.destinations.filter((x) => x.id !== editId); save(); go('dests');
  };
  const test = $('#testDest');
  if (test) test.onclick = () => navigate({ name: f.name.value, address: f.address.value });
  f.onsubmit = (e) => {
    e.preventDefault();
    if (!isUnlocked()) { go('home'); return; }
    const rec = { name: f.name.value.trim(), address: f.address.value.trim(), icon: f.icon.value, pinned };
    if (!rec.name) return;
    if (editId) Object.assign(S.destinations.find((x) => x.id === editId), rec);
    else S.destinations.push({ id: uid(), ...rec });
    save(); toast('تم الحفظ'); go('dests');
  };
};

/* ---------- الإعدادات ---------- */
const sel = (key, options) => `<select data-set="${key}">${options.map(([v, l]) => `<option value="${v}" ${String(S.settings[key]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
const sw = (key, ic, label) => `<div class="toggle"><span class="t">${icon(ic, 22)}${label}</span><button class="switch ${S.settings[key] ? 'on' : ''}" data-sw="${key}" aria-label="${label}"></button></div>`;
/* ---------- سيارتي ---------- */
const YEARS = Array.from({ length: new Date().getFullYear() + 2 - 2000 }, (_, i) => new Date().getFullYear() + 1 - i);
views.mycar = () => {
  if (!isUnlocked()) return lockedScreen('سيارتي');
  const car = S.settings.car || { make: '', model: '', year: '' };
  const models = carModels(car.make);
  const otherModel = car.make === 'أخرى' || (car.model && !models.includes(car.model)) || car.modelOther;
  const ph = carPhoto();
  const opt = (v, l, cur) => `<option value="${esc(v)}" ${String(cur) === String(v) ? 'selected' : ''}>${esc(l)}</option>`;
  return `
  ${subHead('سيارتي', 'tools')}
  <div class="card mycar-prev">
    ${ph ? `<div class="photo own${carPhotoCut(ph) ? ' cut' : ''}"><img src="${ph}" alt="صورة سيارتك"></div>`
      : `<label class="photo empty">${icon('car-front', 54)}<b>ارفع صورة سيارتك</b><span>اضغط هنا واختر صورة من الاستوديو</span><input type="file" class="carPhotoIn" accept="image/*" hidden></label>`}
    <h2>${esc(carTitle(S.settings.car))}</h2>
    <div class="row" style="justify-content:center;margin-top:10px">
      ${ph ? `<label class="btn">${icon('upload', 20)}تغيير الصورة<input type="file" class="carPhotoIn" accept="image/*" hidden></label>
      <button class="btn danger" id="carPhotoDel">${icon('trash-2', 20)}احذف الصورة</button>` : ''}
    </div>
    <p class="muted small-note">الصورة تبقى في جهازك بس، وما تنرسل لأي مكان.</p>
  </div>
  <div class="card">
    <div class="grid2">
      <label class="field"><span>الشركة</span><select data-car="make">${opt('', 'اختر الشركة', car.make)}${CAR_MAKES.map(([m]) => opt(m, m, car.make)).join('')}${opt('أخرى', 'شركة أخرى', car.make)}</select></label>
      <label class="field"><span>الموديل</span>${car.make && car.make !== 'أخرى'
        ? `<select data-car="model">${opt('', 'اختر الموديل', otherModel ? '__other' : car.model)}${models.map((m) => opt(m, m, otherModel ? '' : car.model)).join('')}${opt('__other', 'موديل آخر', otherModel ? '__other' : '')}</select>`
        : `<input type="text" data-car="modelText" value="${esc(car.model || '')}" placeholder="اكتب اسم السيارة">`}</label>
      ${car.make && car.make !== 'أخرى' && otherModel ? `<label class="field"><span>اسم الموديل</span><input type="text" data-car="modelText" value="${esc(car.model || '')}" placeholder="اكتب الموديل"></label>` : ''}
      <label class="field"><span>سنة الصنع</span><select data-car="year">${opt('', 'السنة', car.year)}${YEARS.map((y) => opt(y, y, car.year)).join('')}</select></label>
    </div>
  </div>
  <div class="card">
    <h2 style="margin-bottom:10px">${icon('milestone', 22)} عدّاد المسافات (الأودوميتر)</h2>
    <div class="grid2">
      <label class="field"><span>قراءة العداد الحالية (كم)</span><input type="number" inputmode="numeric" id="odoIn" value="${currentOdometer() != null ? Math.round(currentOdometer()) : ''}" min="0" max="9999999" dir="ltr" placeholder="مثال: 154300"></label>
    </div>
    <p class="muted small-note">${obdFresh('odometer', 600000) ? 'يُقرأ الآن تلقائيًا من السيارة (OBD).' : 'لو سيارتك لا تدعم قراءة العداد عبر OBD: اكتب القراءة الحالية مرة واحدة، وبعدها يزيد العداد تلقائيًا بالمسافة المقطوعة، ويُستخدم في تذكيرات الصيانة بالكيلومتر.'}${S.lastOdometer ? ` آخر قراءة مسجلة: ${fmtKm(S.lastOdometer.km)} كم.` : ''}</p>
  </div>
  <div class="card">
    <h2 style="margin-bottom:10px">${icon('fuel', 22)} عدّاد الوقود</h2>
    <div class="grid2">
      <label class="field"><span>سعة المحرك (سم³) — مثال: أوبترا 1600</span><input type="number" inputmode="numeric" data-fuel="engineCc" value="${Number(S.settings.engineCc) || 1600}" min="600" max="8000" dir="ltr"></label>
      <label class="field"><span>معامل المعايرة (٪)</span><input type="number" inputmode="numeric" data-fuel="fuelCal" value="${Number(S.settings.fuelCal) || 100}" min="50" max="200" dir="ltr"></label>
    </div>
    <p class="muted small-note">العدّاد يحسب الاستهلاك من قطعة OBD (للبنزين). لو القراءة أعلى أو أقل من الواقع: املأ التانك واحسب استهلاكك الفعلي، وبدّل المعامل بالنسبة (مثلًا الفعلي أقل 10٪ → اكتب 90). إجمالي ما حُسب: ${S.fuelTotal.km > 1 ? `${(S.fuelTotal.liters).toFixed(1)} لتر على ${S.fuelTotal.km.toFixed(0)} كم (${((S.fuelTotal.liters / S.fuelTotal.km) * 100).toFixed(1)} ل/100كم)` : 'لا شيء بعد'}.</p>
  </div>`;
};
after.mycar = () => {
  const cur = () => (S.settings.car = S.settings.car || { make: '', model: '', year: '' });
  main.querySelectorAll('[data-car]').forEach((el) => {
    el.onchange = () => {
      const c = cur(); const k = el.dataset.car; const v = el.value.trim();
      if (k === 'make') { c.make = v; c.model = ''; c.modelOther = false; }
      else if (k === 'model') {
        if (v === '__other') { c.model = ''; c.modelOther = true; }
        else { c.model = v; c.modelOther = false; }
      } else if (k === 'modelText') c.model = v;
      else if (k === 'year') c.year = v ? Number(v) : '';
      save(); render();
    };
  });
  const odoIn = $('#odoIn');
  if (odoIn) odoIn.onchange = () => { const n = Number(odoIn.value); if (n >= 0 && odoIn.value !== '') { setOdometer(n); toast('تم حفظ قراءة العداد'); checkReminders(); } };
  main.querySelectorAll('[data-fuel]').forEach((el) => {
    el.onchange = () => {
      const k = el.dataset.fuel, lim = k === 'engineCc' ? [600, 8000] : [50, 200];
      const n = Math.max(lim[0], Math.min(lim[1], Number(el.value) || 0));
      S.settings[k] = n || (k === 'engineCc' ? 1600 : 100); el.value = S.settings[k]; save(); toast('تم الحفظ');
    };
  });
  main.querySelectorAll('.carPhotoIn').forEach((inp) => { inp.onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try { await setCarPhoto(f); toast('حُفظت صورة سيارتك'); } catch (err) { toast('ما قدرت أفتح الصورة، جرّب صورة ثانية'); }
    render();
  }; });
  const del = $('#carPhotoDel');
  if (del) del.onclick = () => { clearCarPhoto(); render(); };
};

views.settings = () => {
  if (!isUnlocked()) return lockedScreen('الإعدادات');
  const st = S.settings;
  const tts = ttsStatus();
  const hs = homeStatus();
  const cm = compatStatus();
  const scr = screenInfo();
  return `
  ${subHead('الإعدادات')}
  <div class="card">
    <h2>المظهر</h2>
    <div class="themes">${THEMES.map(([k, n, bg, acc]) => `<button class="theme-opt ${st.theme === k ? 'on' : ''}" data-theme-pick="${k}"><i style="background:radial-gradient(circle, ${acc} 0 34%, ${bg} 37%)"></i>${n}</button>`).join('')}</div>
    <h2 style="margin:18px 0 4px">شكل الرئيسية</h2>
    <p class="muted small-note" style="margin-top:0">اختر الترتيب اللي يريحك. الألوان من اللي فوق.</p>
    <div class="layouts">${HOME_LAYOUTS.map(([k, n, d]) => `<button class="lay-opt ${homeLayout() === k ? 'on' : ''}" data-layout-pick="${k}">${layoutThumb(k)}<b>${n}</b><span>${d}</span></button>`).join('')}</div>
  </div>
  ${hs ? `<div class="card">
    <div class="toggle"><span class="t">${icon('house', 22)}الشاشة الرئيسية للتابلت</span><button class="switch ${hs.enabled && hs.isDefault ? 'on' : ''}" id="homeSw" aria-label="الشاشة الرئيسية للتابلت"></button></div>
    <p class="muted small-note">${hs.isDefault
      ? 'وضع السيارة هو الشاشة الرئيسية الحين: يفتح أول ما يشتغل التابلت، وزر الرئيسية يرجّعك له. باقي التطبيقات من زر «التطبيقات».'
      : 'شغّله ويصير وضع السيارة أول شي يطلع لما يشتغل التابلت أو تضغط زر الرئيسية. بعدها اختر «وضع السيارة» من القائمة اللي تطلع لك.'}</p>
    ${hs.samsung ? `<p class="muted small-note">سامسونج: لو هذا الخيار شغّال، Samsung DeX ما يفتح «وضع السيارة» (يقول إنه مصمم للشاشات الرئيسية). استخدم التابلت بدون DeX، أو طفّ هذا الخيار.</p>` : ''}
    ${hs.enabled && !hs.isDefault ? `<div class="home-row"><button class="btn sm" id="homePick">${icon('house', 18)}اختره من إعدادات الجهاز</button><span class="muted small-note">ما اكتمل الاختيار بعد</span></div>` : ''}
  </div>` : ''}
  <div class="card">
    <div class="toggle"><span class="t">${icon('layout-grid', 22)}شريط الرئيسية</span><button class="btn sm" data-act="dockedit">رتّب الشريط</button></div>
    <p class="muted small-note">اختر وش يطلع في الشريط اللي تحت، ورتّبه: يوتيوب أول واحد يمين مثلًا.</p>
  </div>
  ${scr ? `<div class="card">
    <div class="toggle"><span class="t">${icon('tablet', 22)}اتجاه الشاشة</span></div>
    <div class="layouts scr">${SCREEN_MODES.map(([k, n, d]) => `<button class="lay-opt ${scr.mode === k ? 'on' : ''}" data-screen-pick="${k}"><b>${n}</b><span>${d}</span></button>`).join('')}</div>
    ${scr.portrait && scr.mode === 'auto' ? `<p class="muted small-note">شاشتك طولية الحين. لو تبي الشكل العرضي: جرّب «عرضي داخل الشاشة»، ولو الشاشة نفسها عرضية والنظام غلطان جرّب «تدوير للعرض».</p>` : ''}
    ${scrNote(scr)}
  </div>` : ''}
  ${cm && cm.on ? `<div class="card">
    <div class="toggle"><span class="t">${icon('tablet', 22)}وضع التوافق للشاشة</span><button class="switch on" id="compatSw" aria-label="وضع التوافق"></button></div>
    <p class="muted small-note">${cm.nomap ? 'شغّلناه لحاله لأن جهازك قفل المتصفح الداخلي أكثر من مرة. خففنا التطبيق: يترسم بدون كرت الشاشة، والخريطة موقّفة. لو طفيته وتكرر القفل، يرجع يشتغل لحاله.' : `${cm.auto ? 'شغّلناه لحاله لأن شاشة جهازك ما رسمت التطبيق بالطريقة العادية.' : 'شغّال.'} التطبيق يترسم بدون كرت الشاشة، فممكن يكون أبطأ شوي والخريطة الصغيرة ما تطلع. لو طفيته ورجعت الشاشة فاضية، يرجع يشتغل لحاله.`}</p>
  </div>` : ''}
  <div class="card">
    <div class="grid2">
      <label class="field"><span>المدينة (لمواقيت الصلاة)</span>${sel('city', CITIES.map(([k, n]) => [k, n]))}</label>
      <label class="field"><span>تطبيق الملاحة للوجهات</span>${hasWaze() ? sel('navApp', [['google', 'خرائط Google'], ['waze', 'Waze']]) : sel('navApp', [['google', 'خرائط Google (Waze غير مثبّت على هذا الجهاز)']])}</label>
      <label class="field"><span>زر «فتح المشغّل» في واجهة الموسيقى يفتح (إن لم يكن هناك مشغّل يعمل)</span>${sel('musicApp', [...MUSIC_APPS, ['custom', 'تطبيق آخر (اسم الحزمة)']])}</label>
      <label class="field"><span>زر الاتصال يفتح</span>${sel('callApp', [...CALL_APPS, ['custom', 'تطبيق آخر (اسم الحزمة)']])}</label>
      ${st.musicApp === 'custom' ? `<label class="field"><span>اسم حزمة تطبيق الموسيقى</span><input type="text" data-set="musicCustom" value="${esc(st.musicCustom)}" dir="ltr" placeholder="com.example.app"></label>` : ''}
      ${st.callApp === 'custom' ? `<label class="field"><span>اسم حزمة تطبيق الاتصال</span><input type="text" data-set="callCustom" value="${esc(st.callCustom)}" dir="ltr" placeholder="com.example.app"></label>` : ''}
      <label class="field"><span>زر المساعد الصوتي يفتح</span>${sel('assistApp', ASSIST_APPS)}</label>
      <label class="field"><span>هامش قبل تنبيه تجاوز السرعة</span>${sel('overspeedMargin', [[0, 'بدون هامش'], [5, '+5 كم/س'], [10, '+10 كم/س']])}</label>
      <label class="field"><span>إقفال التعديل تلقائيًا بعد</span>${sel('unlockMinutes', [[2, 'دقيقتين'], [5, '5 دقائق'], [10, '10 دقائق']])}</label>
    </div>
  </div>
  <div class="card">
    ${sw('carAlerts', 'engine', 'تنبيهات السيارة (الأعطال والحرارة والبطارية)')}
    ${sw('voice', 'volume-2', 'التنبيهات الصوتية')}
    ${sw('overspeedAlert', 'gauge', 'تنبيه تجاوز السرعة')}
    ${sw('gps', 'satellite', 'استخدام GPS (إن وُجد في الجهاز)')}
    ${sw('clock24', 'clock', 'ساعة 24 ساعة')}
    ${sw('keepScreenOn', 'smartphone', 'إبقاء الشاشة مضاءة أثناء فتح التطبيق')}
    <div class="row" style="margin-top:12px">
      <button class="btn ghost sm" id="testVoice">${icon('volume-2', 18)}تجربة الصوت</button>
      <span class="muted small-note">${tts === 'ready' || tts === 'ar' ? 'الصوت العربي متاح' : tts === 'other' ? 'لا يوجد صوت عربي: ثبّته من الإعدادات ← تسهيل الاستخدام ← تحويل النص إلى كلام' : tts === 'browser' ? 'صوت المتصفح (للتجربة)' : 'محرك الصوت غير جاهز، وستُستخدم نغمة تنبيه فقط'}</span>
    </div>
  </div>
  <div class="card">
    <h2 style="margin-bottom:6px">النسخ الاحتياطي لهذا التطبيق</h2>
    <p class="muted small-note">يصدّر الوجهات والكاميرات والتذكيرات والإعدادات في ملف خاص بوضع السيارة، منفصل عن تطبيق «نظامي».</p>
    <div class="row" style="margin-top:12px">
      <button class="btn" id="exportBtn">${icon('download', 20)}تصدير</button>
      <label class="btn ghost">${icon('upload', 20)}استعادة<input type="file" id="importIn" accept=".json,application/json" hidden></label>
      <span class="grow"></span>
      <button class="btn danger" id="wipeBtn">${icon('trash-2', 20)}مسح كل البيانات</button>
    </div>
  </div>`;
};
after.settings = () => {
  main.querySelectorAll('[data-set]').forEach((el) => {
    el.onchange = () => {
      const k = el.dataset.set;
      S.settings[k] = ['unlockMinutes', 'overspeedMargin'].includes(k) ? Number(el.value) : el.value.trim();
      save(); toast('تم الحفظ');
      if (el.tagName === 'SELECT') render();
    };
  });
  main.querySelectorAll('[data-sw]').forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.sw; S.settings[k] = !S.settings[k]; save();
      if (k === 'gps') { if (S.settings.gps) startGeo(); else stopGeo(); }
      applyTheme(); render();
    };
  });
  main.querySelectorAll('[data-screen-pick]').forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.screenPick, before = screenInfo();
      native.setScreenMode(k);
      if (k === 'box' && before && before.w && !before.portrait) toast('نافذة التطبيق عرضية أصلًا، فما فيه شي يتغيّر. شوف الشرح تحت الخيارات');
      else toast('تم تغيير اتجاه الشاشة');
      setTimeout(render, 600);
    };
  });
  main.querySelectorAll('[data-layout-pick]').forEach((b) => {
    b.onclick = () => { S.settings.layout = b.dataset.layoutPick; save(); toast(`صارت الرئيسية بشكل «${HOME_LAYOUTS.find(([k]) => k === S.settings.layout)[1]}»`); go('home'); };
  });
  main.querySelectorAll('[data-theme-pick]').forEach((b) => {
    b.onclick = () => { S.settings.theme = b.dataset.themePick; applyTheme(); save(); render(); };
  });
  const hsw = $('#homeSw');
  if (hsw) hsw.onclick = async () => {
    const hs = homeStatus();
    if (hs.enabled && hs.isDefault) {
      if (!(await ask('ترجع الشاشة الرئيسية الأصلية للتابلت؟ وضع السيارة يبقى مثبّت وتفتحه من أيقونته.', 'رجّعها', 'house'))) return;
      native.setHomeEnabled(false);
    } else native.setHomeEnabled(true);
    setTimeout(render, 400);
  };
  const hp = $('#homePick');
  if (hp) hp.onclick = () => native.openHomeSettings();
  const csw = $('#compatSw');
  if (csw) csw.onclick = async () => {
    if (await ask('نرجّع الرسم العادي (أسرع، والخريطة تطلع)؟ لو صارت الشاشة فاضية، يرجع وضع التوافق لحاله.', 'رجّعه', 'tablet')) native.setCompatMode(false);
  };
  $('#testVoice').onclick = () => { S.settings.voice = true; say('تنبيه. حرارة المحرك مرتفعة', true); };
  $('#exportBtn').onclick = () => {
    const payload = JSON.stringify({ app: APP_ID, format: 4, exportedAt: new Date().toISOString(), data: S });
    const name = `carmode-backup-${new Date().toISOString().slice(0, 10)}.json`;
    if (native) native.saveFile(name, 'application/json', payload, false);
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([payload], { type: 'application/json' })); a.download = name; a.click(); }
  };
  $('#importIn').onchange = async (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try {
      const obj = JSON.parse(await file.text());
      if (obj.app !== APP_ID || !obj.data) { toast('هذا الملف ليس نسخة من «وضع السيارة»'); return; }
      if (!(await ask('استعادة النسخة؟ ستُستبدل الوجهات والكاميرات والإعدادات الحالية.', 'استعادة', 'upload'))) return;
      S = normalize(obj.data); save(); applyTheme(); toast('تمت الاستعادة'); go('home');
    } catch (err) { toast('الملف غير صالح'); }
  };
  $('#wipeBtn').onclick = async () => {
    if (!(await ask('مسح كل الوجهات والكاميرات والتذكيرات والإعدادات وربط القطعة في «وضع السيارة»؟', 'مسح', 'trash-2'))) return;
    if (native && native.obdDisconnect) native.obdDisconnect();
    S = normalize(defaults()); save(); applyTheme(); go('home');
  };
};
window.onNativeSaved = (ok) => toast(ok ? 'تم حفظ النسخة الاحتياطية' : 'لم يُحفظ الملف');

/* ---------- كار بلاي ----------
   كار بلاي يشتغل من الآيفون على شاشة السيارة، والتابلت (أندرويد) ما يقدر يشغّله ولا يعرضه.
   هنا شرح التشغيل، وزر يرسل الوجهة المحفوظة للجوال كرابط Waze: يفتحه الآيفون ويطلع على شاشة كار بلاي. */
const wazeLink = (addr) => {
  let q = addr.trim().replace(/\s+/g, ' ');
  if (isCoords(q)) return `https://waze.com/ul?ll=${encodeURIComponent(q.replace(/\s/g, ''))}&navigate=yes`;
  return `https://waze.com/ul?q=${encodeURIComponent(q)}&navigate=yes`;
};
function sendToPhone(d) {
  if (!d || !d.address.trim()) { toast(`أضف عنوان «${d ? d.name : 'الوجهة'}» أول.`); return; }
  const text = `${d.name}: ${wazeLink(d.address)}`;
  if (native && native.shareText) native.shareText(text);
  else if (navigator.share) navigator.share({ text }).catch(() => {});
  else { if (navigator.clipboard) navigator.clipboard.writeText(text); toast('نُسخ الرابط'); }
}
views.carplay = () => {
  const withAddr = S.destinations.filter((d) => d.address.trim());
  const step = (n, title, text) => `<div class="cp-step"><span class="n">${n}</span><div><b>${title}</b><span>${text}</span></div></div>`;
  return `
  ${subHead('أرسل وجهتك للجوال', 'tools')}
  <div class="banner warn cp-no" style="margin-bottom:16px">${icon('info', 22)}<span><b>كار بلاي ما يشتغل على التابلت.</b> كار بلاي من أبل ويشتغل من الآيفون على شاشة السيارة الأصلية بس، وأي تابلت أندرويد ما يقدر يشغّله. اللي تقدر تسويه من هنا: ترسل وجهتك للجوال وتفتحها في كار بلاي.</span></div>
  <div class="card">
    <h2 style="margin-bottom:6px">${icon('send', 22)} أرسل وجهتك للجوال</h2>
    <p class="muted" style="margin:0 0 10px">يرسل رابط الوجهة (واتساب لنفسك مثلًا). تفتحه في الآيفون وتطلع الوجهة على شاشة كار بلاي. الإرسال والسيارة متوقفة.</p>
    ${withAddr.length ? withAddr.map((d) => `<div class="list-item"><span class="di">${icon(d.icon, 22)}</span><span class="grow"><div class="n">${esc(d.name)}</div><div class="a">${esc(d.address)}</div></span><button class="btn sm" data-send="${d.id}">${icon('send', 18)}أرسل للجوال</button></div>`).join('')
      : `<div class="list-item"><span class="grow"><div class="a">ما فيه وجهات لها عنوان. أضف عناوينك من «كل الوجهات».</div></span><button class="btn ghost sm" data-act="dests">${icon('map-pin', 18)}كل الوجهات</button></div>`}
  </div>
  <div class="grid2" style="margin-top:16px">
    <div class="card">
      <h2 style="margin-bottom:12px">${icon('smartphone', 22)} تشغيل كار بلاي من الآيفون</h2>
      ${step(1, 'بالسلك', 'وصّل الآيفون بمنفذ USB اللي عليه شعار كار بلاي أو رسمة جوال.')}
      ${step(2, 'بدون سلك (لو سيارتك تدعمه)', 'اضغط مطوّل زر الأوامر الصوتية في الدركسون، وفي الآيفون: الإعدادات ← عام ← CarPlay ← اختر سيارتك.')}
      ${step(3, 'أول مرة', 'وافق على تشغيل CarPlay والجوال مقفل، عشان يشتغل كل ما ركبت.')}
    </div>
    <div class="card">
      <h2 style="margin-bottom:12px">${icon('tablet', 22)} وكل جهاز في شغله</h2>
      <div class="cp-opts">${opt('smartphone', 'الجوال على شاشة السيارة', 'الخرائط والمكالمات والرسايل من كار بلاي.')}
      ${opt('tablet', 'التابلت جنبه', 'قراءات السيارة والأعطال والصلاة وساهر ووجهاتك.')}
      ${opt('volume-2', 'الصوت', 'بعض السيارات تشغّل صوت جهاز واحد بس. لو ما سمعت تنبيهات التابلت، بتطلع من سماعته نفسها، فخلّ صوته مرتفع.')}</div>
    </div>
  </div>`;
};
after.carplay = () => {
  main.querySelectorAll('[data-send]').forEach((b) => {
    b.onclick = async () => { if (await requireUnlock()) sendToPhone(S.destinations.find((d) => d.id === b.dataset.send)); };
  });
};

/* ---------- عن التطبيق وحدوده ---------- */
const opt = (ic, title, text) => `<div class="opt"><span class="di">${icon(ic, 22)}</span><div><b>${title}</b><span>${text}</span></div></div>`;
views.about = () => `
  ${subHead('عن «وضع السيارة» وحدوده', 'tools')}
  <div class="card info">
    <h2>${icon('car-front', 24)}القراءة من السيارة (OBD)</h2>
    <ul>
      <li>يقرأ التطبيق من قطعة <b>ELM327 Bluetooth</b> في منفذ OBD: السرعة، دورات المحرك، حرارة المحرك والزيت، بطارية 12 فولت، الوقود ورموز الأعطال، حسب ما تدعمه السيارة.</li>
      <li><b>القراءة فقط</b>: لا يغيّر التطبيق أي إعداد في السيارة. الأمر الوحيد الذي يكتب هو «مسح رموز الأعطال»، ولا يُنفَّذ إلا بطلبك وتأكيدك والسيارة متوقفة.</li>
      <li>رموز الأعطال العامة مشروحة بالعربي. الرموز الخاصة بتويوتا يظهر لها وصف عام وزر بحث. التنبيه مساعد ولا يغني عن فحص الوكالة أو الفني.</li>
      <li>إن ظلّت القطعة موصولة والسيارة واقفة أيامًا، افصلها حتى لا تستهلك البطارية.</li>
    </ul>
  </div>
  <div class="card info">
    <h2>${icon('cctv', 24)}السرعة وساهر</h2>
    <ul>
      <li>السرعة تُقرأ من عدّاد السيارة عبر القطعة. هذا التابلت بلا GPS، لذلك تنبيهات كاميرات ساهر تحتاج مصدر موقع: الأسهل Waze على جوالك عبر CarPlay.</li>
      <li>التنبيهات تعمل والتطبيق مفتوح، وتستمر أثناء الاتصال بالقطعة إذا فتحت تطبيقًا آخر (يظهر إشعار «متصل بالسيارة»).</li>
    </ul>
  </div>
  <div class="card info">
    <h2>${icon('smartphone', 24)}نصائح الاستخدام</h2>
    <div class="opt-grid">
      ${opt('smartphone', 'حامل تابلت ثابت', 'لا يحجب الرؤية ولا مسار الوسائد الهوائية.')}
      ${opt('bluetooth', 'الصوت عبر Bluetooth', 'اقرن التابلت بنظام صوت السيارة ليخرج صوت التنبيهات والموسيقى من السماعات.')}
      ${opt('battery-charging', 'الشحن', 'شاحن سيارة USB‑C بقدرة كافية؛ الشاشة المضاءة تستهلك البطارية.')}
      ${opt('wifi', 'الإنترنت', 'الخريطة في الواجهة تحتاج نقطة اتصال الجوال. قطعة OBD وباقي التطبيق يشتغلون بدون إنترنت.')}
    </div>
  </div>
  <div class="card info">
    <h2>${icon('shield-check', 24)}الخصوصية</h2>
    <p style="margin:0">كل البيانات على هذا التابلت فقط، ولا ترتبط بتطبيق «نظامي» ولا تُرسل لأي خادم. التطبيق لا يحتاج حسابًا ولا كلمات مرور.</p>
    <p style="margin:10px 0 0">الاتصال الوحيد بالإنترنت هو تحميل صور الخريطة من OpenFreeMap (بيانات © مساهمي OpenStreetMap). الطلب يحمل بس رقم المربع المعروض (يعني المنطقة اللي تشوفها)، بدون حساب ولا وجهاتك.</p>
  </div>
`;

/* ---------- السائقون: الإدارة واختيار السائق ---------- */
function addProfile(name) {
  name = String(name || '').trim().slice(0, 24);
  if (!name) { toast('اكتب الاسم أول'); return null; }
  if (S.profiles.some((x) => x.name === name)) { toast('الاسم موجود، اختر اسمًا مختلفًا'); return null; }
  snapshotProfile(); // نحفظ الحالي قبل ما نبدّل
  const pr = { id: uid(), name, color: PROFILE_COLORS[S.profiles.length % PROFILE_COLORS.length], data: null };
  S.profiles.push(pr); S.activeProfile = pr.id;
  snapshotProfile(); save(); // يبدأ بنسخة من الإعدادات الحالية
  return pr;
}
function switchProfile(id) {
  const pr = S.profiles.find((x) => x.id === id); if (!pr) return;
  snapshotProfile(); // نحفظ السائق السابق
  S.activeProfile = id;
  if (pr.data) {
    Object.keys(pr.data).forEach((k) => {
      if (k === 'destinations') S.destinations = clone(pr.data.destinations || []);
      else S.settings[k] = clone(pr.data[k]);
    });
  }
  S = normalize(S); save(); applyTheme();
}
const drvInitial = (pr) => esc(pr.name.trim().charAt(0) || '؟');
function drvAvatarHtml(pr, cls = '') {
  const ph = driverPhoto(pr.id);
  const inner = ph ? `<img src="${ph}" alt="${esc(pr.name)}">` : drvInitial(pr);
  return `<span class="drv-av ${cls}" style="background:${pr.color}">${inner}</span>`;
}
views.drivers = () => `
  ${subHead('السائقون', 'tools')}
  <div class="card">
    <p class="muted small-note" style="margin-top:0">كل سائق له اسمه، ويُحفظ له شكل البرنامج وإعداداته: الثيم وشكل الرئيسية وترتيب الشريط والصوت والملاحة والمدينة والوجهات. أول ما يشتغل البرنامج يختار كل واحد اسمه فيرجع له كل شيء زي ما سابه.</p>
    ${S.profiles.length ? S.profiles.map((pr) => {
        const ph = driverPhoto(pr.id);
        return `<div class="drv-row ${pr.id === S.activeProfile ? 'on' : ''}">
        <label class="drv-av drv-av-pick" style="background:${pr.color}" title="تغيير صورة السائق">${ph ? `<img src="${ph}" alt="${esc(pr.name)}">` : drvInitial(pr)}<input type="file" class="drvPhotoIn" data-drv-photo="${pr.id}" accept="image/*" hidden></label>
        <input type="text" class="grow" data-drv-name="${pr.id}" value="${esc(pr.name)}" maxlength="24" aria-label="اسم السائق">
        ${ph ? `<button class="btn ghost sm" data-drv-photo-del="${pr.id}" title="حذف الصورة">${icon('image-off', 16)}</button>` : ''}
        ${pr.id === S.activeProfile ? '<span class="due ok">الحالي</span>' : `<button class="btn sm" data-drv-use="${pr.id}">استخدم</button>`}
        <button class="btn danger sm" data-drv-del="${pr.id}" aria-label="حذف">${icon('trash-2', 18)}</button>
      </div>`;
      }).join('') : `<div class="empty" style="cursor:default">${icon('users', 30)}<span>لا يوجد سائقون بعد. أضف أول سائق وسيحفظ له الإعدادات الحالية.</span></div>`}
    <div class="row" style="margin-top:14px">
      <input type="text" id="drvNew" class="grow" placeholder="اكتب اسم السائق" maxlength="24">
      <button class="btn" id="drvAdd">${icon('plus', 20)}إضافة سائق</button>
    </div>
    <p class="muted small-note">السائق الجديد يبدأ بنسخة من الإعدادات الحالية، وبعدها غيّر الشكل والإعدادات براحتك وتتحفظ له تلقائيًا.</p>
  </div>`;
after.drivers = () => {
  main.querySelectorAll('[data-drv-name]').forEach((el) => {
    el.onchange = () => {
      const pr = S.profiles.find((x) => x.id === el.dataset.drvName); if (!pr) return;
      const v = el.value.trim().slice(0, 24);
      if (!v || S.profiles.some((x) => x.id !== pr.id && x.name === v)) { el.value = pr.name; toast('اسم غير صالح'); return; }
      pr.name = v; save(); toast('تم الحفظ');
    };
  });
  main.querySelectorAll('[data-drv-use]').forEach((b) => { b.onclick = () => { switchProfile(b.dataset.drvUse); toast(`أهلاً ${activeProfile().name}`); go('home'); }; });
  main.querySelectorAll('[data-drv-del]').forEach((b) => {
    b.onclick = async () => {
      const pr = S.profiles.find((x) => x.id === b.dataset.drvDel); if (!pr) return;
      if (!(await ask(`حذف السائق «${pr.name}» وإعداداته المحفوظة؟`, 'حذف', 'trash-2'))) return;
      clearDriverPhoto(pr.id);
      S.profiles = S.profiles.filter((x) => x.id !== pr.id);
      if (S.activeProfile === pr.id) S.activeProfile = null;
      save(); render();
    };
  });
  main.querySelectorAll('.drvPhotoIn').forEach((inp) => {
    inp.onchange = async (e) => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      try { await setDriverPhoto(inp.dataset.drvPhoto, f); toast('تم حفظ صورة السائق'); render(); }
      catch (err) { toast('تعذر قراءة الصورة'); }
    };
  });
  main.querySelectorAll('[data-drv-photo-del]').forEach((b) => {
    b.onclick = () => { clearDriverPhoto(b.dataset.drvPhotoDel); toast('تم حذف الصورة'); render(); };
  });
  const add = () => { const pr = addProfile($('#drvNew').value); if (pr) { toast(`تمت إضافة ${pr.name}`); render(); } };
  $('#drvAdd').onclick = add;
  $('#drvNew').onkeydown = (e) => { if (e.key === 'Enter') add(); };
};
/* شاشة «مين اللي بيسوق؟» عند تشغيل البرنامج */
function showDriverPicker() {
  if (!S.profiles.length || $('#drvPicker')) return;
  const el = document.createElement('div');
  el.className = 'drv-back'; el.id = 'drvPicker';
  el.innerHTML = `<div class="drv-box" role="dialog" aria-modal="true">
    <h1>مين اللي بيسوق؟</h1>
    <p class="muted">اختر اسمك ليرجع شكل البرنامج وإعداداتك</p>
    <div class="drv-grid">${S.profiles.map((pr) => `<button class="drv-card ${pr.id === S.activeProfile ? 'last' : ''}" data-drv="${pr.id}">${drvAvatarHtml(pr)}<b>${esc(pr.name)}</b></button>`).join('')}</div>
    <div class="row" style="justify-content:center;margin-top:18px">
      <button class="btn ghost" id="drvSkip">متابعة بدون تغيير</button>
      <button class="btn ghost" id="drvMore">${icon('plus', 18)}سائق جديد</button>
    </div>
  </div>`;
  document.body.appendChild(el);
  el.querySelectorAll('[data-drv]').forEach((b) => { b.onclick = () => { switchProfile(b.dataset.drv); el.remove(); toast(`أهلاً ${activeProfile().name}`); go('home'); }; });
  $('#drvSkip').onclick = () => el.remove();
  $('#drvMore').onclick = () => { el.remove(); go('drivers'); };
}

/* ---------- البدء ---------- */
let lastMinute = -1;
let tickN = 0;
function tick() {
  if (unlockedUntil && Date.now() > unlockedUntil) { lock(true); return; }
  const m = new Date().getMinutes();
  if (m !== lastMinute) { lastMinute = m; updateClock(); }
  if (++tickN % 5 === 0) refreshAudio();
  if (fuel.dirty && tickN % 30 === 0) { fuel.dirty = false; save(); }
  if (view === 'music' && tickN % 2 === 0) refreshVolume();
  pushTrace();
  updateLive();
}
applyTheme();
startGeo();
setInterval(tick, 1000);
setTimeout(checkReminders, 8000);
setInterval(checkReminders, 10 * 60000);
pullMedia();
go('home');
showDriverPicker();
obdAutoStart();
