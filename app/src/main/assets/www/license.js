/*
 * تفعيل «وضع السيارة» بالكود.
 * التطبيق ما يشتغل إلا بعد كود صالح. الأكواد تنباع في متجر GZ (سلة)، والتطبيق يحمل بس بصماتها
 * (lic-hashes.js)، فما فيه أي مفتاح سري ينسرق.
 * الكود يرتبط بأول جهاز يتفعّل عليه: وقت التفعيل بس يحتاج إنترنت (ثواني)، يرسل الكود وبصمة الجهاز
 * (SHA-256 لرقم الجهاز، مو الرقم نفسه) لخادم GZ، والخادم يرفض أي جهاز ثاني. بعدها يشتغل بدون إنترنت.
 */
(function () {
  'use strict';
  var SALT = 'gz.carmode.v1';
  var STORE = 'gz.license';      // النسخ القديمة (قبل ربط الجهاز): الكود بس
  var STORE2 = 'gz.license2';    // {code, dev, at}: مربوط بالجهاز
  // gzaii.com نفسه صار لمتجر سلة، فالاحتياطي رابط Cloudflare المجاني لنفس الـWorker
  var API = ['https://api.gzaii.com/api/activate', 'https://gzaii.gzaazi20.workers.dev/api/activate'];
  var APP = 'وضع السيارة';
  var BUY = 'اشترِ الكود من متجر GZ — الرابط في بايو تيك توك <bdi dir="ltr">@gzai.0</bdi>';
  var ALPHA = /^[0-9A-HJKMNP-TV-Z]{16}$/;

  /* SHA-256 بجافاسكربت خالص (نص ASCII) — عشان يشتغل على أي WebView بدون crypto.subtle. */
  function sha256(ascii) {
    var rr = function (v, a) { return (v >>> a) | (v << (32 - a)); };
    var maxWord = Math.pow(2, 32), result = '', words = [], bitLen = ascii.length * 8;
    var hash = [], k = [], n = 0, comp = {}, i, j;
    for (var c = 2; n < 64; c++) {
      if (!comp[c]) {
        for (i = 0; i < 313; i += c) comp[i] = c;
        hash[n] = (Math.pow(c, 0.5) * maxWord) | 0;
        k[n++] = (Math.pow(c, 1 / 3) * maxWord) | 0;
      }
    }
    ascii += '\x80';
    while (ascii.length % 64 - 56) ascii += '\x00';
    for (i = 0; i < ascii.length; i++) words[i >> 2] |= ascii.charCodeAt(i) << ((3 - i) % 4) * 8;
    words[words.length] = (bitLen / maxWord) | 0;
    words[words.length] = bitLen;
    for (j = 0; j < words.length;) {
      var w = words.slice(j, j += 16), old = hash;
      hash = hash.slice(0, 8);
      for (i = 0; i < 64; i++) {
        var w15 = w[i - 15], w2 = w[i - 2], a = hash[0], e = hash[4];
        var t1 = hash[7] + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & hash[5]) ^ (~e & hash[6])) + k[i] +
          (w[i] = i < 16 ? w[i] : (w[i - 16] + (rr(w15, 7) ^ rr(w15, 18) ^ (w15 >>> 3)) + w[i - 7] +
            (rr(w2, 17) ^ rr(w2, 19) ^ (w2 >>> 10))) | 0);
        var t2 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash = [(t1 + t2) | 0].concat(hash);
        hash[4] = (hash[4] + t1) | 0;
      }
      for (i = 0; i < 8; i++) hash[i] = (hash[i] + old[i]) | 0;
    }
    for (i = 0; i < 8; i++) for (j = 3; j + 1; j--) {
      var b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
    return result;
  }

  function norm(code) {
    var c = String(code || '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
    if (c.length === 18 && c.indexOf('GZ') === 0) c = c.slice(2);
    return c;
  }
  function pretty(n) { return 'GZ-' + n.match(/.{4}/g).join('-'); }

  var table = null;
  function valid(code) {
    var n = norm(code);
    if (!ALPHA.test(n)) return false;
    if (!table) {
      var L = window.GZ_LIC || { ok: [], revoked: [] };
      table = {};
      for (var i = 0; i < L.ok.length; i++) table[L.ok[i]] = 1;
      for (i = 0; i < L.revoked.length; i++) table[L.revoked[i]] = 2;
    }
    return table[sha256(SALT + ':' + n).slice(0, 16)] === 1;
  }

  /* بصمة الجهاز من أندرويد. في المتصفح (للتجربة) رقم عشوائي محفوظ. */
  function deviceId() {
    try { if (window.NativeBridge && NativeBridge.deviceId) { var d = NativeBridge.deviceId(); if (d) return d; } } catch (e) { /* يكمل */ }
    var r = null;
    try { r = localStorage.getItem('gz.dev'); } catch (e) { /* يكمل */ }
    if (!r) {
      r = '';
      for (var i = 0; i < 64; i++) r += '0123456789abcdef'.charAt(Math.floor(Math.random() * 16));
      try { localStorage.setItem('gz.dev', r); } catch (e) { /* يكمل */ }
    }
    return r;
  }

  /* يربط الكود بالجهاز. يرجع وعد بـ: ok | used | invalid | busy | offline */
  function bind(code, dev) {
    var body = JSON.stringify({ app: 'carmode', code: code, device: dev });
    function tryAt(i) {
      if (i >= API.length) return Promise.resolve('offline');
      var ctl = window.AbortController ? new AbortController() : null;
      var t = setTimeout(function () { if (ctl) ctl.abort(); }, 12000);
      return fetch(API[i], { method: 'POST', headers: { 'content-type': 'application/json' }, body: body, signal: ctl ? ctl.signal : undefined, cache: 'no-store' })
        .then(function (res) {
          return res.json().then(function (j) {
            clearTimeout(t);
            if (j && j.ok) return 'ok';
            if (j && j.error === 'used') return 'used';
            if (j && j.error === 'invalid') return 'invalid';
            if (j && j.error === 'unavailable') return 'busy';
            return tryAt(i + 1);
          });
        })
        .catch(function () { clearTimeout(t); return tryAt(i + 1); });
    }
    return tryAt(0);
  }

  function load(list) {
    list.forEach(function (src) {
      var s = document.createElement('script');
      s.src = src;
      s.async = false; // نفس ترتيب التحميل الأصلي
      document.body.appendChild(s);
    });
  }

  // لو وضع السيارة هو الشاشة الرئيسية، لازم يقدر يطلع من شاشة التفعيل لباقي التطبيقات
  function isHome() {
    try { var nb = window.NativeBridge; return !!(nb && nb.homeStatus && JSON.parse(nb.homeStatus()).isDefault); } catch (e) { return false; }
  }

  function gate(scripts, why, prefill) {
    var css = document.createElement('style');
    css.textContent =
      '.gzl{position:fixed;top:0;right:0;bottom:0;left:0;box-sizing:border-box;z-index:99999;display:flex;align-items:center;justify-content:center;' +
      'background:var(--bg,#06080d);color:var(--t1,#eef2ff);font-family:var(--font-text,sans-serif);padding:24px}' +
      '.gzl .box{width:100%;max-width:560px;text-align:center}' +
      '.gzl h1{font-size:34px;margin:0 0 6px}.gzl p{opacity:.75;margin:0 0 22px;font-size:18px;line-height:1.6}' +
      '.gzl input{width:100%;box-sizing:border-box;font-size:28px;letter-spacing:2px;text-align:center;direction:ltr;' +
      'padding:16px;border-radius:16px;border:2px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:inherit}' +
      '.gzl input:focus{outline:none;border-color:#5b9bff}' +
      '.gzl button{margin-top:16px;width:100%;font-size:24px;font-weight:700;padding:16px;border:0;border-radius:16px;' +
      'background:#5b9bff;color:#06080d}' +
      '.gzl button:disabled{opacity:.6}' +
      '.gzl .err{min-height:28px;margin-top:12px;color:#ff6b6b;font-size:18px;line-height:1.6}.gzl .err.info{color:inherit;opacity:.8}' +
      '.gzl .buy{margin-top:18px;opacity:.6;font-size:16px}' +
      '.gzl button.out{background:none;color:inherit;opacity:.7;font-size:16px;font-weight:500;padding:8px;text-decoration:underline}';
    document.head.appendChild(css);
    var el = document.createElement('div');
    el.className = 'gzl';
    el.innerHTML =
      '<div class="box"><h1>تفعيل ' + APP + '</h1>' +
      '<p>اكتب كود التفعيل اللي وصلك برسالة أو إيميل بعد الشراء.<br>الكود لجهاز واحد بس، ويحتاج إنترنت ثواني وقت التفعيل (نقطة اتصال الجوال تكفي). بعدها يشتغل بدون إنترنت.</p>' +
      '<input id="gzlIn" maxlength="24" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="GZ-XXXX-XXXX-XXXX-XXXX">' +
      '<button id="gzlGo">تفعيل</button><div class="err" id="gzlErr"></div><div class="buy">' + BUY + '</div>' +
      (isHome() ? '<button class="out" id="gzlOut">فتح الشاشة الرئيسية الأصلية</button>' : '') + '</div>';
    document.body.appendChild(el);
    var inp = document.getElementById('gzlIn'), err = document.getElementById('gzlErr');
    var out = document.getElementById('gzlOut');
    if (out) out.addEventListener('click', function () { window.NativeBridge.openOtherLauncher(); });
    var btn = document.getElementById('gzlGo');
    if (prefill) inp.value = prefill;
    function say(t, info) { err.textContent = t; err.className = info ? 'err info' : 'err'; }
    if (why === 'revoked') say('الكود المحفوظ ما عاد صالح. اكتب كود جديد.');
    if (why === 'upgrade') say('صار الكود يرتبط بجهازك. اضغط «تفعيل» والإنترنت شغّال، مرة وحدة بس.', true);
    var busy = false;
    function go() {
      if (busy) return;
      var n = norm(inp.value);
      if (!valid(n)) { say(n.length < 16 ? 'الكود ناقص: ١٦ حرف/رقم بعد GZ.' : 'الكود غير صحيح. تأكد منه وجرّب مرة ثانية.'); return; }
      busy = true; btn.disabled = true; btn.textContent = 'جاري التفعيل…'; say('');
      var dev = deviceId();
      bind(n, dev).then(function (r) {
        busy = false; btn.disabled = false; btn.textContent = 'تفعيل';
        if (r === 'ok') {
          try {
            localStorage.setItem(STORE2, JSON.stringify({ code: pretty(n), dev: dev, at: Date.now() }));
            localStorage.removeItem(STORE);
          } catch (e) { /* يكمل حتى لو ما انحفظ */ }
          el.parentNode.removeChild(el);
          css.parentNode.removeChild(css);
          load(scripts);
        } else if (r === 'used') say('هالكود مفعّل على جهاز ثاني، وكل كود لجهاز واحد. لو فرمتّ جهازك أو غيّرته، تواصل معنا ونرسل لك كود بديل.');
        else if (r === 'invalid') say('الكود غير صحيح أو موقوف.');
        else if (r === 'busy') say('الخادم مشغول. جرّب بعد دقيقة.');
        else say('التفعيل يحتاج إنترنت ثواني بس. شغّل نقطة اتصال الجوال وجرّب مرة ثانية.');
      });
    }
    btn.addEventListener('click', go);
    inp.addEventListener('keydown', function (e) { if (e.keyCode === 13) { e.preventDefault(); go(); } });
    inp.addEventListener('input', function () { err.textContent = ''; });
    setTimeout(function () { inp.focus(); }, 300);
  }

  window.GZLicense = {
    boot: function (scripts) {
      var v2 = null, v1 = null;
      try { v2 = JSON.parse(localStorage.getItem(STORE2) || 'null'); v1 = localStorage.getItem(STORE); } catch (e) { /* تخزين غير متاح */ }
      if (v2 && v2.code && valid(v2.code) && v2.dev === deviceId()) { load(scripts); return; }
      if (v2 && v2.code && !valid(v2.code)) { gate(scripts, 'revoked'); return; }
      if (v1 && valid(v1)) { gate(scripts, 'upgrade', v1); return; } // تفعيل قديم بدون ربط: مرة وحدة بالإنترنت
      gate(scripts, v1 ? 'revoked' : '');
    },
    _test: { sha256: sha256, norm: norm, valid: function (c) { table = null; return valid(c); } },
  };
})();
