/* إيفرست — تثبيت كتطبيق على الموبايل */
(function () {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(function () {});
  var standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone) { document.documentElement.classList.add('is-app'); return; }
  var ios = /iphone|ipad|ipod/i.test(navigator.userAgent), deferred = null, closed = false;
  try { closed = sessionStorage.getItem('ev_inst_x') === '1'; } catch (e) {}
  var css = document.createElement('style');
  css.textContent = '#evInst{position:fixed;z-index:9999;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));display:none;align-items:center;gap:12px;background:#1B3360;color:#F3F6FB;border:1px solid rgba(242,106,30,.35);border-radius:16px;padding:12px 14px;box-shadow:0 18px 40px rgba(0,0,0,.45);font:500 14px/1.5 "IBM Plex Sans Arabic",Tahoma,sans-serif;direction:rtl;max-width:520px;margin:auto}' +
    '#evInst img{width:42px;height:42px;border-radius:11px;flex:none}#evInst div{flex:1;min-width:0}#evInst b{display:block;font-size:15px}#evInst small{opacity:.75}' +
    '#evInst .go{background:#F26A1E;color:#FFFFFF;border:0;border-radius:11px;padding:9px 16px;font-weight:700;font-size:14px;font-family:inherit;cursor:pointer;white-space:nowrap}#evInst .x{background:none;border:0;color:#A6B6D2;font-size:20px;cursor:pointer;padding:0 4px}';
  document.head.appendChild(css);
  var bar = document.createElement('div'); bar.id = 'evInst';
  bar.innerHTML = '<img src="assets/icon-192.png" alt=""><div><b>ثبّت تطبيق إيفرست</b><small id="evInstT">يشتغل من على الشاشة الرئيسية زي أي تطبيق</small></div><button class="go" id="evInstGo">تثبيت</button><button class="x" id="evInstX" aria-label="إغلاق">×</button>';
  function show() { if (!closed && document.body) { if (!bar.parentNode) document.body.appendChild(bar); bar.style.display = 'flex'; } }
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferred = e; show(); });
  window.addEventListener('appinstalled', function () { bar.style.display = 'none'; });
  document.addEventListener('click', function (e) {
    if (e.target.id === 'evInstX') { bar.style.display = 'none'; closed = true; try { sessionStorage.setItem('ev_inst_x', '1'); } catch (er) {} }
    if (e.target.id === 'evInstGo') {
      if (deferred) { deferred.prompt(); deferred.userChoice.then(function () { deferred = null; bar.style.display = 'none'; }); }
      else if (ios) { document.getElementById('evInstT').textContent = 'من Safari: اضغط زر المشاركة ⬆️ ثم «إضافة إلى الشاشة الرئيسية»'; e.target.style.display = 'none'; }
    }
  });
  if (ios) window.addEventListener('load', function () { setTimeout(show, 1500); });
})();
