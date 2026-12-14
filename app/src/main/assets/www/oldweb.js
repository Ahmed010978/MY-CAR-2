/*
 * توافق مع WebView القديم (شاشات السيارات الأندرويد، مثل Allwinner A133 بـWebView 74).
 * المسافات بين العناصر في flex (خاصية gap) ما تشتغل قبل 84، فكل الأزرار والنصوص تلزق ببعض.
 * إذا المتصفح ما يدعمها: نحوّل gap لهوامش على العناصر نفسها بعد كل رسم. على المتصفحات الحديثة ما يسوي شي.
 */
(function () {
  'use strict';
  function flexGapWorks() {
    var d = document.createElement('div');
    d.style.cssText = 'display:flex;flex-direction:column;row-gap:1px;position:absolute;visibility:hidden';
    d.appendChild(document.createElement('div'));
    d.appendChild(document.createElement('div'));
    document.body.appendChild(d);
    var ok = d.scrollHeight === 1;
    d.parentNode.removeChild(d);
    return ok;
  }
  if (window.GZ_FORCE_FLEXGAP_POLYFILL !== true && flexGapWorks()) return;
  document.documentElement.className += ' no-fgap';

  function fix() {
    var all = document.body.getElementsByTagName('*');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      var cs = getComputedStyle(el);
      if (cs.display !== 'flex' && cs.display !== 'inline-flex') continue;
      var col = cs.flexDirection.indexOf('column') === 0;
      var g = parseFloat(col ? cs.rowGap : cs.columnGap);
      if (!g) continue;
      var rtl = cs.direction === 'rtl';
      var side, end;
      if (col) {
        var rc = cs.flexDirection === 'column-reverse';
        side = rc ? 'marginBottom' : 'marginTop'; end = rc ? 'marginTop' : 'marginBottom';
      } else {
        var startRight = rtl !== (cs.flexDirection === 'row-reverse');
        side = startRight ? 'marginRight' : 'marginLeft'; end = startRight ? 'marginLeft' : 'marginRight';
      }
      // العناصر والنصوص المباشرة (نص بجنب أيقونة = عنصر flex بعد)
      var prev = null;
      for (var n = el.firstChild; n; n = n.nextSibling) {
        var isText = n.nodeType === 3 && /\S/.test(n.nodeValue);
        if (n.nodeType !== 1 && !isText) continue;
        if (n.nodeType === 1) {
          var ccs = getComputedStyle(n);
          if (ccs.display === 'none' || ccs.position === 'absolute' || ccs.position === 'fixed') continue;
        }
        if (prev) {
          // الهامش على العنصر اللي بعد، ولو كان نص فعلى العنصر اللي قبله
          var tgt = n.nodeType === 1 ? n : (prev.nodeType === 1 ? prev : null);
          var sd = n.nodeType === 1 ? side : end;
          if (tgt && tgt.getAttribute('data-gz-gap') !== sd) {
            var cur = getComputedStyle(tgt)[sd];
            // ما نلمس هامش موجود (مثل margin:auto)
            if (!cur || cur === '0px') { tgt.style[sd] = g + 'px'; tgt.setAttribute('data-gz-gap', sd); }
          }
        }
        prev = n;
      }
      if (window.GZ_FORCE_FLEXGAP_POLYFILL === true) el.style.gap = '0';
    }
  }
  var queued = false;
  function later() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(function () { queued = false; fix(); });
  }
  new MutationObserver(later).observe(document.body, { childList: true, subtree: true });
  later();
})();
