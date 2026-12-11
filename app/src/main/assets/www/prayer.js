/* مواقيت الصلاة بدون إنترنت — حسب تقويم أم القرى:
   الفجر 18.5°، العصر (المثل)، المغرب عند الغروب، العشاء بعد المغرب بـ 90 دقيقة (120 في رمضان).
   الحساب فلكي تقريبي، والفرق عن التقويم الرسمي عادة دقيقة أو دقيقتان. */
'use strict';

const CITIES = [
  ['riyadh', 'الرياض', 24.7136, 46.6753], ['jeddah', 'جدة', 21.4858, 39.1925], ['makkah', 'مكة المكرمة', 21.4225, 39.8262],
  ['madinah', 'المدينة المنورة', 24.4672, 39.6111], ['dammam', 'الدمام', 26.4207, 50.0888], ['khobar', 'الخبر', 26.2172, 50.1971],
  ['dhahran', 'الظهران', 26.2361, 50.0393], ['jubail', 'الجبيل', 27.0174, 49.6225], ['hofuf', 'الأحساء', 25.3833, 49.5833],
  ['taif', 'الطائف', 21.2703, 40.4158], ['buraidah', 'بريدة', 26.326, 43.975], ['unaizah', 'عنيزة', 26.0844, 43.9939],
  ['hail', 'حائل', 27.5114, 41.7208], ['tabuk', 'تبوك', 28.3835, 36.5662], ['abha', 'أبها', 18.2164, 42.5053],
  ['khamis', 'خميس مشيط', 18.3, 42.7333], ['jazan', 'جازان', 16.8892, 42.5511], ['najran', 'نجران', 17.4924, 44.1277],
  ['baha', 'الباحة', 20.0129, 41.4677], ['yanbu', 'ينبع', 24.0895, 38.0618], ['kharj', 'الخرج', 24.1556, 47.3346],
  ['hafar', 'حفر الباطن', 28.4328, 45.9708], ['arar', 'عرعر', 30.9753, 41.0381], ['sakaka', 'سكاكا', 29.9697, 40.2064],
  ['qurayyat', 'القريات', 31.3318, 37.3428], ['majmaah', 'المجمعة', 25.9039, 45.3456], ['dawadmi', 'الدوادمي', 24.5077, 44.3924],
  ['wadi', 'وادي الدواسر', 20.4607, 44.7889], ['qatif', 'القطيف', 26.5652, 50.0122], ['rabigh', 'رابغ', 22.7986, 39.0349],
];

const PRAYERS = [
  ['fajr', 'الفجر', 'sunrise'], ['dhuhr', 'الظهر', 'sun'], ['asr', 'العصر', 'sun'], ['maghrib', 'المغرب', 'sunset'], ['isha', 'العشاء', 'moon-star'],
];

function prayerTimes(date, lat, lng, ramadan = false) {
  const rad = Math.PI / 180;
  const fix = (a, b) => { a -= b * Math.floor(a / b); return a < 0 ? a + b : a; };
  const y = date.getFullYear(), m = date.getMonth() + 1, d = date.getDate();
  const Y = m <= 2 ? y - 1 : y, M = m <= 2 ? m + 12 : m;
  const A = Math.floor(Y / 100), B = 2 - A + Math.floor(A / 4);
  const jDate = Math.floor(365.25 * (Y + 4716)) + Math.floor(30.6001 * (M + 1)) + d + B - 1524.5 - lng / (15 * 24);
  const sun = (jd) => {
    const D = jd - 2451545.0;
    const g = fix(357.529 + 0.98560028 * D, 360), q = fix(280.459 + 0.98564736 * D, 360);
    const L = fix(q + 1.915 * Math.sin(g * rad) + 0.020 * Math.sin(2 * g * rad), 360);
    const e = 23.439 - 0.00000036 * D;
    const RA = fix(Math.atan2(Math.cos(e * rad) * Math.sin(L * rad), Math.cos(L * rad)) / rad / 15, 24);
    return { decl: Math.asin(Math.sin(e * rad) * Math.sin(L * rad)) / rad, eqt: q / 15 - RA };
  };
  const mid = (t) => fix(12 - sun(jDate + t).eqt, 24);
  const angleTime = (angle, t, ccw) => {
    const decl = sun(jDate + t).decl;
    const c = (-Math.sin(angle * rad) - Math.sin(decl * rad) * Math.sin(lat * rad)) / (Math.cos(decl * rad) * Math.cos(lat * rad));
    const T = Math.acos(Math.min(1, Math.max(-1, c))) / rad / 15;
    return mid(t) + (ccw ? -T : T);
  };
  const asrTime = (t) => {
    const decl = sun(jDate + t).decl;
    const angle = -Math.atan(1 / (1 + Math.tan(Math.abs(lat - decl) * rad))) / rad;
    return angleTime(angle, t, false);
  };
  // تقريب أولي ثم تكرار واحد للدقة
  let t = { fajr: 5, sunrise: 6, dhuhr: 12, asr: 13, maghrib: 18 };
  for (let i = 0; i < 2; i++) {
    t = {
      fajr: angleTime(18.5, t.fajr / 24, true), sunrise: angleTime(0.833, t.sunrise / 24, true),
      dhuhr: mid(t.dhuhr / 24), asr: asrTime(t.asr / 24), maghrib: angleTime(0.833, t.maghrib / 24, false),
    };
  }
  const tz = -date.getTimezoneOffset() / 60;
  const shift = tz - lng / 15;
  const at = (h, extraMin = 0) => {
    const ms = Math.round(((h + shift) * 60 + extraMin)) * 60000;
    const base = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    return new Date(base.getTime() + ms);
  };
  return {
    fajr: at(t.fajr), sunrise: at(t.sunrise), dhuhr: at(t.dhuhr, 1), asr: at(t.asr),
    maghrib: at(t.maghrib), isha: at(t.maghrib, ramadan ? 120 : 90),
  };
}

const isRamadan = (date) => {
  try {
    const m = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { month: 'numeric' }).format(date);
    return Number(m.replace(/\D/g, '')) === 9;
  } catch (e) { return false; }
};

/** الصلاة القادمة: {key, name, icon, time, minutes} */
function nextPrayer(cityKey, now = new Date()) {
  const c = CITIES.find((x) => x[0] === cityKey) || CITIES[0];
  for (let dayOff = 0; dayOff < 2; dayOff++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOff);
    const pt = prayerTimes(day, c[2], c[3], isRamadan(day));
    for (const [key, name, ic] of PRAYERS) {
      if (pt[key] > now) {
        const label = key === 'dhuhr' && pt[key].getDay() === 5 ? 'الجمعة' : name;
        return { key, name: label, icon: ic, time: pt[key], minutes: Math.ceil((pt[key] - now) / 60000) };
      }
    }
  }
  return null;
}
