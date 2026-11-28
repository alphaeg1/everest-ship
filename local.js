/* EVEREST — منطق السيستم في المتصفح + تزامن لحظي مع Firebase (لو EVEREST_FIREBASE متظبط في config.js).
   من غيره: نسخة تجربة محلية على نفس الجهاز. */
(function () {
  var DBK = 'everest_db', TKK = 'everest_tokens';
  var RETURN_FEE_PCT = 50;
  var STATUS = { new: 'تم تسجيل الشحنة', picked: 'تم الاستلام من التاجر', inbound: 'وصلت المخزن', outbound: 'خرجت للتوصيل', delivered: 'تم التسليم', failed: 'محاولة توصيل فاشلة', returning: 'مرتجع في الطريق للتاجر', returned: 'تم الإرجاع للتاجر', cancelled: 'ملغية' };
  var GOVS = ['القاهرة', 'الجيزة'];
  var ROLES = { admin: ['*'], accountant: ['dashboard', 'shipments.view', 'merchants', 'accounting', 'reports'], ops: ['dashboard', 'shipments.view', 'shipments.edit', 'warehouse', 'dispatch', 'merchants', 'reports'], courier: ['courier'] };

  // ---------- utils ----------
  function now() { return new Date().toISOString(); }
  function day(v) { if (!v) return ''; var d = new Date(v); return isNaN(d) ? '' : d.toISOString().slice(0, 10); }
  function num(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }
  function norm(c) { return String(c || '').trim().toUpperCase(); }
  function truthy(v) { return v === true || v === 'true' || v === 1; }
  function uid() { return (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : (Date.now().toString(16) + Math.random().toString(16).slice(2))).slice(0, 16); }
  function hash(pw, salt) { var s = salt + '|' + pw, h = 0x811c9dc5; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h * 0x01000193) >>> 0; } return ('0000000' + h.toString(16)).slice(-8) + s.length; }
  function phoneKey(p) { var d = String(p || '').replace(/[٠-٩]/g, function (c) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(c); }).replace(/\D/g, ''); if (d.indexOf('0020') === 0) d = d.slice(4); else if (d.indexOf('20') === 0 && d.length >= 12) d = d.slice(2); if (d.charAt(0) === '0') d = d.slice(1); return d; }
  function mask(name) { name = String(name || ''); var p = name.split(' '); return p[0] + (p[1] ? ' ' + p[1].charAt(0) + '.' : ''); }

  // ---------- storage ----------
  var CLOUD = !!(window.EVEREST_FIREBASE && window.EVEREST_FIREBASE.apiKey);
  function load() { try { return JSON.parse(localStorage.getItem(DBK)) || null; } catch (e) { return null; } }
  function save(db) { if (CLOUD) return; try { localStorage.setItem(DBK, JSON.stringify(db)); } catch (e) {} }
  var DB = CLOUD ? { Users: [], Merchants: [], Shipments: [], History: [], Ledger: [], Rates: [] } : (load() || seed());
  function rows(n) { return (DB[n] || []).map(function (o) { var c = {}; for (var k in o) c[k] = o[k]; return c; }); }
  function append(n, o) { if (n === 'History' && !o._k) o._k = Date.now().toString(36) + Math.random().toString(36).slice(2, 7); (DB[n] = DB[n] || []).push(o); save(DB); }
  function update(n, key, val, patch) { var a = DB[n] || [], ok = false; for (var i = 0; i < a.length; i++) if (String(a[i][key]) === String(val)) { for (var k in patch) a[i][k] = patch[k]; ok = true; break; } if (ok) save(DB); return ok; }
  function find(list, key, val) { for (var i = 0; i < list.length; i++) if (String(list[i][key]) === String(val)) return list[i]; return null; }

  // ---------- tokens ----------
  function tokens() { try { return JSON.parse(localStorage.getItem(TKK)) || {}; } catch (e) { return {}; } }
  function setToken(t, id) { var o = tokens(); o[t] = id; localStorage.setItem(TKK, JSON.stringify(o)); }
  function delToken(t) { var o = tokens(); delete o[t]; localStorage.setItem(TKK, JSON.stringify(o)); }

  // ---------- helpers (perm, user) ----------
  function can(u, p) { var r = ROLES[u.role] || []; return r.indexOf('*') >= 0 || r.indexOf(p) >= 0; }
  function need(u, p) { if (!can(u, p)) throw new Error('مش مسموحلك بالجزء ده'); }
  function pub(u) { return { id: u.id, username: u.username, name: u.name, role: u.role, phone: u.phone, active: truthy(u.active) }; }
  function log(code, status, note, by) { append('History', { ts: now(), code: code, status: status, note: note || '', by: by || '' }); }
  function newCode() { var d = new Date(), y = String(d.getFullYear()).slice(2), m = ('0' + (d.getMonth() + 1)).slice(-2), dd = ('0' + d.getDate()).slice(-2); var used = {}; rows('Shipments').forEach(function (s) { used[s.code] = 1; }); var c; do { c = 'EV' + y + m + dd + Math.floor(1000 + Math.random() * 9000); } while (used[c]); return c; }

  function courierBalances() { var bal = {}; rows('Users').forEach(function (u) { if (u.role === 'courier') bal[u.id] = { id: u.id, name: u.name, collected: 0, handed: 0, balance: 0, active: 0 }; }); rows('Ledger').forEach(function (l) { if (!bal[l.party]) return; if (l.type === 'cod') bal[l.party].collected += num(l.amount); if (l.type === 'handover') bal[l.party].handed += num(l.amount); }); rows('Shipments').forEach(function (s) { if (bal[s.courierId] && ['outbound', 'failed'].indexOf(s.status) >= 0) bal[s.courierId].active++; }); return Object.keys(bal).map(function (k) { var b = bal[k]; b.balance = b.collected - b.handed; return b; }); }
  function merchantDues() { var m = {}; rows('Merchants').forEach(function (x) { m[x.id] = { id: x.id, name: x.name, phone: x.phone, cod: 0, fees: 0, due: 0, codes: [] }; }); rows('Shipments').forEach(function (s) { if (!m[s.merchantId] || truthy(s.settled)) return; if (s.status === 'delivered') { m[s.merchantId].cod += num(s.cod); m[s.merchantId].fees += num(s.fee); m[s.merchantId].codes.push(s.code); } if (s.status === 'returned') { m[s.merchantId].fees += num(s.fee) * RETURN_FEE_PCT / 100; m[s.merchantId].codes.push(s.code); } }); return Object.keys(m).map(function (k) { var x = m[k]; x.due = x.cod - x.fees; return x; }); }
  function assign(code, courierId) { var c = find(rows('Users'), 'id', courierId); if (!c || c.role !== 'courier') throw new Error('اختار مندوب صحيح'); if (!update('Shipments', 'code', code, { courierId: c.id, courierName: c.name, updated: now() })) throw new Error('الشحنة مش موجودة: ' + code); log(code, 'assign', 'اتسلّمت للمندوب ' + c.name, ''); }
  function setStatus(code, status, note, u) { var s = find(rows('Shipments'), 'code', code); if (!s) throw new Error('الشحنة مش موجودة: ' + code); if (s.status === 'delivered' && status !== 'returning') throw new Error('الشحنة متسلّمة: ' + code); if (status === 'delivered') return API.deliver(u, { code: code, note: note }); var patch = { status: status, updated: now() }; if (status === 'failed') patch.attempts = num(s.attempts) + 1; update('Shipments', 'code', code, patch); log(code, status, note, u.name); return true; }
  function track(code) { code = norm(code); var s = find(rows('Shipments'), 'code', code); if (!s) throw new Error('مفيش شحنة بالكود ده'); var hist = rows('History').filter(function (h) { return h.code === code && STATUS[h.status]; }).map(function (h) { return { ts: h.ts, status: h.status, label: STATUS[h.status], note: h.status === 'failed' ? h.note : '' }; }); return { code: s.code, status: s.status, label: STATUS[s.status], governorate: s.governorate, city: s.city, receiver: mask(s.receiverName), merchant: s.merchantName, cod: num(s.cod), created: s.created, deliveredAt: s.deliveredAt, updated: s.updated, courier: s.status === 'outbound' ? (String(s.courierName).split(' ')[0] || '') : '', history: hist }; }
  function trackAny(q) { q = String(q || '').trim(); if (!q) throw new Error('اكتب رقم موبايلك أو كود الشحنة'); if (/^ev/i.test(q)) return { items: [track(q)] }; var key = phoneKey(q); if (key.length < 9) throw new Error('اكتب رقم الموبايل كامل'); var list = rows('Shipments').filter(function (s) { return phoneKey(s.receiverPhone) === key; }).reverse().slice(0, 20); if (!list.length) throw new Error('مفيش شحنات على الرقم ده'); return { items: list.map(function (s) { return track(s.code); }) }; }

  function login(username, password) { var u = find(rows('Users'), 'username', String(username || '').toLowerCase().trim()); if (!u || !truthy(u.active) || hash(password || '', u.salt) !== u.hash) throw new Error('اسم المستخدم أو الباسورد غلط'); var t = uid() + uid(); setToken(t, u.id); var p = pub(u); p.rates = rows('Rates'); return { token: t, user: p }; }
  function auth(token) { if (!token) throw new Error('سجّل دخول الأول'); var id = tokens()[token]; if (!id) throw new Error('انتهت الجلسة، سجّل دخول تاني'); var u = find(rows('Users'), 'id', id); if (!u || !truthy(u.active)) throw new Error('الحساب موقوف'); return u; }

  // ---------- API ----------
  var API = {
    me: function (u) { var p = pub(u); p.rates = rows('Rates'); return p; },
    logout: function (u, b) { delToken(b.token); return true; },
    changePassword: function (u, b) { var me = find(rows('Users'), 'id', u.id); if (hash(b.old || '', me.salt) !== me.hash) throw new Error('الباسورد القديم غلط'); if (!b.password || String(b.password).length < 6) throw new Error('الباسورد لازم 6 حروف على الأقل'); var salt = uid(); update('Users', 'id', u.id, { salt: salt, hash: hash(b.password, salt) }); return true; },
    dashboard: function (u) { need(u, 'dashboard'); var sh = rows('Shipments'), td = day(new Date()), by = {}, codToday = 0, feeToday = 0, newToday = 0; sh.forEach(function (s) { by[s.status] = (by[s.status] || 0) + 1; if (day(s.created) === td) newToday++; if (s.status === 'delivered' && day(s.deliveredAt) === td) { codToday += num(s.cod); feeToday += num(s.fee); } }); var hist = rows('History').slice(-12).reverse(); var daily = {}; for (var i = 13; i >= 0; i--) { var d = new Date(); d.setDate(d.getDate() - i); daily[day(d)] = { day: day(d), created: 0, delivered: 0 }; } sh.forEach(function (s) { var c = day(s.created), dd = day(s.deliveredAt); if (daily[c]) daily[c].created++; if (s.status === 'delivered' && daily[dd]) daily[dd].delivered++; }); return { total: sh.length, byStatus: by, newToday: newToday, codToday: codToday, feeToday: feeToday, custody: courierBalances().reduce(function (t, c) { return t + c.balance; }, 0), merchantDue: merchantDues().reduce(function (t, m) { return t + m.due; }, 0), recent: hist, daily: Object.keys(daily).map(function (k) { return daily[k]; }) }; },
    listShipments: function (u, b) { need(u, 'shipments.view'); var f = b.filter || {}, q = String(f.q || '').trim().toLowerCase(); var list = rows('Shipments').filter(function (s) { if (f.status && s.status !== f.status) return false; if (f.merchantId && s.merchantId !== f.merchantId) return false; if (f.courierId && s.courierId !== f.courierId) return false; if (f.governorate && s.governorate !== f.governorate) return false; if (f.from && day(s.created) < f.from) return false; if (f.to && day(s.created) > f.to) return false; if (q) { var qd = phoneKey(q), hay = [s.code, s.receiverName, s.receiverPhone, s.merchantName, s.city, s.senderPhone].join(' ').toLowerCase(); var ph = qd.length >= 6 && (phoneKey(s.receiverPhone).indexOf(qd) >= 0 || phoneKey(s.senderPhone).indexOf(qd) >= 0); if (hay.indexOf(q) < 0 && !ph) return false; } return true; }); list.reverse(); return { total: list.length, items: list.slice(0, num(f.limit) || 300) }; },
    getShipment: function (u, b) { if (!can(u, 'shipments.view') && !can(u, 'courier')) throw new Error('مش مسموح'); var s = find(rows('Shipments'), 'code', norm(b.code)); if (!s) throw new Error('الشحنة مش موجودة'); if (u.role === 'courier' && s.courierId !== u.id) throw new Error('الشحنة دي مش معاك'); s.history = rows('History').filter(function (h) { return h.code === s.code; }); return s; },
    createShipment: function (u, b) { need(u, 'shipments.edit'); var d = b.data || {}; if (!d.receiverName || !d.receiverPhone || !d.governorate) throw new Error('اسم المستلم وتليفونه والمحافظة مطلوبين'); var m = d.merchantId ? find(rows('Merchants'), 'id', d.merchantId) : null; var rate = find(rows('Rates'), 'governorate', d.governorate); var s = { code: newCode(), created: now(), createdBy: u.name, merchantId: m ? m.id : '', merchantName: m ? m.name : (d.merchantName || ''), senderPhone: m ? m.phone : (d.senderPhone || ''), receiverName: d.receiverName, receiverPhone: String(d.receiverPhone), governorate: d.governorate, city: d.city || '', address: d.address || '', pieces: num(d.pieces) || 1, weight: num(d.weight) || 0, content: d.content || '', cod: num(d.cod), fee: d.fee !== '' && d.fee != null ? num(d.fee) : (rate ? num(rate.fee) : 0), status: 'new', courierId: '', courierName: '', attempts: 0, notes: d.notes || '', updated: now(), deliveredAt: '', collected: false, settled: false }; append('Shipments', s); log(s.code, 'new', d.notes || '', u.name); return s; },
    updateShipment: function (u, b) { need(u, 'shipments.edit'); var code = norm(b.code), d = b.data || {}, keep = {}; ['receiverName', 'receiverPhone', 'governorate', 'city', 'address', 'pieces', 'weight', 'content', 'cod', 'fee', 'notes'].forEach(function (k) { if (d[k] !== undefined) keep[k] = ['pieces', 'weight', 'cod', 'fee'].indexOf(k) >= 0 ? num(d[k]) : d[k]; }); keep.updated = now(); if (!update('Shipments', 'code', code, keep)) throw new Error('الشحنة مش موجودة'); log(code, 'edit', 'تعديل بيانات', u.name); return find(rows('Shipments'), 'code', code); },
    setStatus: function (u, b) { need(u, 'shipments.edit'); if (!STATUS[b.status]) throw new Error('حالة غير معروفة'); return setStatus(norm(b.code), b.status, b.note || '', u); },
    scan: function (u, b) { need(u, 'warehouse'); var map = { pickup: 'picked', in: 'inbound', out: 'outbound', ret: 'returning', retdone: 'returned' }; var st = map[b.kind]; if (!st) throw new Error('نوع مسح غلط'); var codes = [].concat(b.codes || b.code).map(norm).filter(String), res = []; codes.forEach(function (c) { try { if (st === 'outbound' && b.courierId) assign(c, b.courierId); setStatus(c, st, b.note || '', u); res.push({ code: c, ok: true }); } catch (e) { res.push({ code: c, ok: false, error: e.message }); } }); return res; },
    assign: function (u, b) { need(u, 'dispatch'); var res = []; [].concat(b.codes).map(norm).forEach(function (c) { try { assign(c, b.courierId); res.push({ code: c, ok: true }); } catch (e) { res.push({ code: c, ok: false, error: e.message }); } }); return res; },
    myShipments: function (u) { need(u, 'courier'); return rows('Shipments').filter(function (s) { return s.courierId === u.id && ['outbound', 'failed', 'inbound', 'picked'].indexOf(s.status) >= 0; }); },
    deliver: function (u, b) { if (!can(u, 'courier') && !can(u, 'shipments.edit')) throw new Error('مش مسموح'); var code = norm(b.code), s = find(rows('Shipments'), 'code', code); if (!s) throw new Error('الشحنة مش موجودة'); if (u.role === 'courier' && s.courierId !== u.id) throw new Error('الشحنة دي مش معاك'); if (s.status === 'delivered') throw new Error('الشحنة متسلّمة قبل كده'); var amount = b.amount !== undefined && b.amount !== '' ? num(b.amount) : num(s.cod); update('Shipments', 'code', code, { status: 'delivered', deliveredAt: now(), updated: now(), cod: amount }); log(code, 'delivered', b.note || '', u.name); if (amount > 0) { append('Ledger', { id: uid(), ts: now(), type: 'cod', amount: amount, party: s.courierId || u.id, partyName: s.courierName || u.name, ref: code, note: 'تحصيل عند التسليم', by: u.name }); } return true; },
    fail: function (u, b) { if (!can(u, 'courier') && !can(u, 'shipments.edit')) throw new Error('مش مسموح'); var code = norm(b.code), s = find(rows('Shipments'), 'code', code); if (!s) throw new Error('الشحنة مش موجودة'); if (u.role === 'courier' && s.courierId !== u.id) throw new Error('الشحنة دي مش معاك'); update('Shipments', 'code', code, { status: 'failed', attempts: num(s.attempts) + 1, updated: now() }); log(code, 'failed', b.reason || '', u.name); return true; },
    listMerchants: function (u) { if (!can(u, 'merchants') && !can(u, 'shipments.edit')) throw new Error('مش مسموح'); var sh = rows('Shipments'); return rows('Merchants').map(function (m) { m.count = sh.filter(function (s) { return s.merchantId === m.id; }).length; return m; }); },
    saveMerchant: function (u, b) { if (!can(u, 'merchants')) throw new Error('مش مسموح'); var d = b.data || {}; if (!d.name) throw new Error('اسم التاجر مطلوب'); if (d.id && update('Merchants', 'id', d.id, { name: d.name, phone: d.phone || '', address: d.address || '', governorate: d.governorate || '', notes: d.notes || '' })) return d; var m = { id: uid(), name: d.name, phone: d.phone || '', address: d.address || '', governorate: d.governorate || '', notes: d.notes || '', created: now() }; append('Merchants', m); return m; },
    listUsers: function (u) { return rows('Users').map(pub).filter(function (x) { return can(u, 'users') || x.role === 'courier'; }); },
    saveUser: function (u, b) { need(u, 'users'); var d = b.data || {}; if (!ROLES[d.role]) throw new Error('دور غلط'); var users = rows('Users'); if (d.id) { var patch = { name: d.name, role: d.role, phone: d.phone || '', active: d.active !== false && d.active !== 'false' }; if (d.password) { if (String(d.password).length < 6) throw new Error('الباسورد 6 حروف على الأقل'); patch.salt = uid(); patch.hash = hash(d.password, patch.salt); } update('Users', 'id', d.id, patch); return true; } if (!d.username || !d.password) throw new Error('اسم المستخدم والباسورد مطلوبين'); if (String(d.password).length < 6) throw new Error('الباسورد 6 حروف على الأقل'); if (find(users, 'username', String(d.username).toLowerCase())) throw new Error('اسم المستخدم موجود قبل كده'); var salt = uid(); append('Users', { id: uid(), username: String(d.username).toLowerCase(), name: d.name || d.username, role: d.role, phone: d.phone || '', salt: salt, hash: hash(d.password, salt), active: true, created: now() }); return true; },
    saveRates: function (u, b) { need(u, 'users'); DB.Rates = (b.rates || []).map(function (r) { return { governorate: r.governorate, fee: num(r.fee), days: num(r.days) }; }); save(DB); return true; },
    accounting: function (u) { need(u, 'accounting'); var led = rows('Ledger'), cash = 0, income = 0, expense = 0, payouts = 0, handover = 0; led.forEach(function (l) { var a = num(l.amount); if (l.type === 'handover') { cash += a; handover += a; } if (l.type === 'payout') { cash -= a; payouts += a; } if (l.type === 'expense') { cash -= a; expense += a; } if (l.type === 'income') { cash += a; income += a; } }); var fees = 0; rows('Shipments').forEach(function (s) { if (s.status === 'delivered') fees += num(s.fee); if (s.status === 'returned') fees += num(s.fee) * RETURN_FEE_PCT / 100; }); return { cash: cash, income: income, expense: expense, payouts: payouts, handover: handover, feesEarned: fees, profit: fees + income - expense, couriers: courierBalances(), merchants: merchantDues(), ledger: led.slice(-200).reverse() }; },
    handover: function (u, b) { need(u, 'accounting'); var c = find(rows('Users'), 'id', b.courierId); if (!c) throw new Error('المندوب مش موجود'); var amt = num(b.amount); if (amt <= 0) throw new Error('المبلغ لازم أكبر من صفر'); append('Ledger', { id: uid(), ts: now(), type: 'handover', amount: amt, party: c.id, partyName: c.name, ref: '', note: b.note || 'تسليم عهدة', by: u.name }); return true; },
    settleMerchant: function (u, b) { need(u, 'accounting'); var d = merchantDues().filter(function (m) { return m.id === b.merchantId; })[0]; if (!d || !d.codes.length) throw new Error('مفيش مستحقات للتاجر ده'); d.codes.forEach(function (c) { update('Shipments', 'code', c, { settled: true }); }); append('Ledger', { id: uid(), ts: now(), type: 'payout', amount: d.due, party: d.id, partyName: d.name, ref: d.codes.join(','), note: b.note || 'تسوية تاجر', by: u.name }); return d; },
    addLedger: function (u, b) { need(u, 'accounting'); if (['expense', 'income'].indexOf(b.type) < 0) throw new Error('نوع غلط'); var amt = num(b.amount); if (amt <= 0) throw new Error('المبلغ لازم أكبر من صفر'); append('Ledger', { id: uid(), ts: now(), type: b.type, amount: amt, party: '', partyName: b.party || '', ref: '', note: b.note || '', by: u.name }); return true; },
    report: function (u, b) { need(u, 'reports'); var from = b.from || '0000', to = b.to || '9999'; var sh = rows('Shipments').filter(function (s) { var d = day(s.created); return d >= from && d <= to; }); var by = {}, gov = {}, cour = {}, cod = 0, fee = 0; sh.forEach(function (s) { by[s.status] = (by[s.status] || 0) + 1; gov[s.governorate] = (gov[s.governorate] || 0) + 1; if (s.courierName) { cour[s.courierName] = cour[s.courierName] || { name: s.courierName, total: 0, delivered: 0 }; cour[s.courierName].total++; if (s.status === 'delivered') cour[s.courierName].delivered++; } if (s.status === 'delivered') { cod += num(s.cod); fee += num(s.fee); } }); var led = rows('Ledger').filter(function (l) { var d = day(l.ts); return d >= from && d <= to; }); var exp = led.filter(function (l) { return l.type === 'expense'; }).reduce(function (t, l) { return t + num(l.amount); }, 0); var inc = led.filter(function (l) { return l.type === 'income'; }).reduce(function (t, l) { return t + num(l.amount); }, 0); return { count: sh.length, byStatus: by, byGov: gov, couriers: Object.keys(cour).map(function (k) { return cour[k]; }), cod: cod, fees: fee, expense: exp, income: inc, net: fee + inc - exp, rows: sh }; }
  };

  // ---------- dispatcher (same shape as the server) ----------
  function handle(b) {
    try {
      var a = b.action;
      if (a === 'track') return { ok: true, data: trackAny(b.code || b.q) };
      if (a === 'login') return { ok: true, data: login(b.username, b.password) };
      if (a === 'rates') return { ok: true, data: rows('Rates') };
      var u = auth(b.token);
      var fn = API[a];
      if (!fn) throw new Error('أمر غير معروف: ' + a);
      return { ok: true, data: fn(u, b) };
    } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  }
  if (!CLOUD) window.LocalBackend = { call: function (body) { return Promise.resolve(handle(body)); }, reset: function () { localStorage.removeItem(DBK); localStorage.removeItem(TKK); DB = seed(); } };
  // =====================================================================
  // ---------- CLOUD (Firebase) — كل الأجهزة على نفس البيانات لحظيًا ----------
  // =====================================================================
  if (CLOUD) (function () {
    var FB = window.EVEREST_FIREBASE, KEY = FB.apiKey, URL = String(FB.databaseURL).replace(/\/$/, '');
    var DOMAIN = FB.emailDomain || 'everest-ship.app', SK = 'everest_fb';
    var COLLS = ['Users', 'Merchants', 'Shipments', 'History', 'Ledger'];
    var SORT = { Users: 'created', Merchants: 'created', Shipments: 'created', History: 'ts', Ledger: 'ts' };
    var RAW = null, SNAP = {}, loaded = false, es = null, queue = Promise.resolve();

    function canon(v) { if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']'; if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(function (k) { return v[k] !== null && v[k] !== undefined; }).map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}'; return JSON.stringify(v); }
    function keyOf(n, o) { return n === 'Shipments' ? o.code : n === 'History' ? o._k : o.id; }
    function clean(n, o) { var c = {}; for (var k in o) if (!(n === 'Users' && (k === 'salt' || k === 'hash'))) c[k] = o[k]; return c; }
    function sess() { try { return JSON.parse(localStorage.getItem(SK)) || null; } catch (e) { return null; } }
    function setSess(s) { if (s) localStorage.setItem(SK, JSON.stringify(s)); else localStorage.removeItem(SK); }
    async function sha(t) { var b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(t))); return Array.prototype.map.call(new Uint8Array(b), function (x) { return ('0' + x.toString(16)).slice(-2); }).join('').slice(0, 32); }
    function uname(u) { return String(u || '').toLowerCase().trim(); }
    function email(h, v) { return 'u' + h + 'v' + v + '@' + DOMAIN; }
    function fbErr(m) { m = String(m || ''); if (/INVALID|NOT_FOUND|PASSWORD|CREDENTIAL/.test(m)) return 'اسم المستخدم أو الباسورد غلط'; if (/TOO_MANY/.test(m)) return 'محاولات كتير، استنى شوية وجرّب تاني'; if (/WEAK/.test(m)) return 'الباسورد لازم 6 حروف على الأقل'; if (/DISABLED/.test(m)) return 'الحساب موقوف'; return m || 'حصلت مشكلة، جرّب تاني'; }

    // ----- Firebase Auth (REST) -----
    async function idt(path, body) { var r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:' + path + '?key=' + KEY, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); var j = await r.json(); if (!r.ok) throw new Error(fbErr(j.error && j.error.message)); return j; }
    function toSess(j, extra) { var s = { idToken: j.idToken || j.id_token, refreshToken: j.refreshToken || j.refresh_token, uid: j.localId || j.user_id, exp: Date.now() + (Number(j.expiresIn || j.expires_in || 3600) - 120) * 1000 }; for (var k in extra || {}) s[k] = extra[k]; return s; }
    async function token() {
      var s = sess(); if (!s) throw new Error('انتهت الجلسة، سجّل دخول تاني');
      if (Date.now() < s.exp) return s.idToken;
      var r = await fetch('https://securetoken.googleapis.com/v1/token?key=' + KEY, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(s.refreshToken) });
      var j = await r.json(); if (!r.ok) { setSess(null); throw new Error('انتهت الجلسة، سجّل دخول تاني'); }
      var n = toSess(j, { h: s.h, v: s.v }); setSess(n); return n.idToken;
    }

    // ----- Realtime Database (REST) -----
    async function rget(path, auth) { var u = URL + '/' + path + '.json' + (auth ? '?auth=' + await token() : ''); var r = await fetch(u); if (!r.ok) throw new Error(r.status === 401 ? 'الحساب ده مش مسموحله يدخل السيستم' : 'مش قادرين نوصل للسيرفر'); return r.json(); }
    async function rpatch(obj) { if (!Object.keys(obj).length) return; var r = await fetch(URL + '/.json?auth=' + await token(), { method: 'PATCH', body: JSON.stringify(obj) }); if (!r.ok) throw new Error('البيانات ماتحفظتش على السيرفر، جرّب تاني'); }

    function rebuild() {
      var t = RAW || {}; SNAP = {};
      COLLS.forEach(function (n) {
        var o = t[n] || {}, arr = []; SNAP[n] = {};
        for (var k in o) { if (!o[k]) continue; var r = o[k]; delete r._k; SNAP[n][k] = canon(r); if (n === 'History') r._k = k; arr.push(r); }
        var f = SORT[n]; arr.sort(function (a, b) { return String(a[f] || '') < String(b[f] || '') ? -1 : String(a[f] || '') > String(b[f] || '') ? 1 : 0; });
        DB[n] = arr;
      });
      DB.Rates = Array.isArray(t.Rates) ? t.Rates.filter(Boolean) : (t.Rates ? Object.keys(t.Rates).map(function (k) { return t.Rates[k]; }) : []);
      SNAP.Rates = canon(DB.Rates);
    }
    function setAt(path, data) { // apply a stream event to RAW
      var parts = path.split('/').filter(Boolean); if (!parts.length) { RAW = data || {}; return; }
      var o = RAW = RAW || {}; for (var i = 0; i < parts.length - 1; i++) { if (!o[parts[i]] || typeof o[parts[i]] !== 'object') o[parts[i]] = {}; o = o[parts[i]]; }
      if (data === null) delete o[parts[parts.length - 1]]; else o[parts[parts.length - 1]] = data;
    }
    var listening = false, dirty = false, flushT = null, loadP = null;
    function flush() { if (flushT) { clearTimeout(flushT); flushT = null; } if (!dirty) return; dirty = false; rebuild(); loaded = true; try { window.dispatchEvent(new Event('everest-sync')); } catch (x) {} }
    function stopListen() { listening = false; if (es) { es.close(); es = null; } }
    function listen() {
      if (listening || typeof EventSource === 'undefined') return;
      listening = true;                                   // one live connection only
      token().then(function (t) {
        if (!listening) return;
        es = new EventSource(URL + '/db.json?auth=' + t);
        function on(kind) { return function (e) { try { var m = JSON.parse(e.data); if (!m) return; if (kind === 'put') setAt(m.path, m.data); else for (var k in m.data) setAt(m.path.replace(/\/$/, '') + '/' + k, m.data[k]); dirty = true; if (!flushT) flushT = setTimeout(flush, 250); } catch (x) {} }; }
        es.addEventListener('put', on('put')); es.addEventListener('patch', on('patch'));
        function restart() { stopListen(); setTimeout(function () { if (sess()) listen(); }, 3000); }
        es.addEventListener('auth_revoked', restart); es.addEventListener('cancel', restart); es.onerror = function () { if (es && es.readyState === 2) restart(); };
      }).catch(function () { listening = false; });
    }
    async function ready() {
      if (!loaded) { if (!loadP) loadP = rget('db', true).then(function (d) { RAW = d || {}; rebuild(); loaded = true; }).finally(function () { loadP = null; }); await loadP; }
      flush(); listen();
    }

    // ----- public tracking tree (masked info only) -----
    function pubPatch(codes, oldPhones, patch) {
      return Promise.all(Object.keys(codes).map(async function (c) {
        var s = find(DB.Shipments, 'code', c);
        if (!s) { patch['public/s/' + c] = null; return; }
        var tr = track(c); patch['public/s/' + c] = JSON.parse(JSON.stringify(tr));
        var nk = phoneKey(s.receiverPhone), ok = oldPhones[c];
        if (ok && ok !== nk) patch['public/p/' + await sha(ok) + '/' + c] = null;
        if (nk) patch['public/p/' + await sha(nk) + '/' + c] = true;
      }));
    }
    // diff DB against last synced snapshot → one atomic PATCH
    async function push(extra) {
      var patch = extra || {}, codes = {}, oldPhones = {};
      COLLS.forEach(function (n) {
        var seen = {};
        (DB[n] || []).forEach(function (o) {
          var k = keyOf(n, o); if (!k) return; seen[k] = 1; var c = clean(n, o); delete c._k; var j = canon(c);
          var prev = SNAP[n] && SNAP[n][k];
          if (prev !== j) { var val = JSON.parse(j); patch['db/' + n + '/' + k] = val; if (n === 'Shipments') { codes[k] = 1; if (prev) oldPhones[k] = phoneKey(JSON.parse(prev).receiverPhone); } if (n === 'History') codes[o.code] = 1; }
        });
        for (var k in (SNAP[n] || {})) if (!seen[k]) { patch['db/' + n + '/' + k] = null; if (n === 'Shipments') codes[k] = 1; }
      });
      if (canon(DB.Rates) !== SNAP.Rates) { patch['db/Rates'] = DB.Rates; patch['public/rates'] = DB.Rates; }
      await pubPatch(codes, oldPhones, patch);
      await rpatch(patch);
      // mirror into RAW so the snapshot matches what's on the server
      for (var p in patch) if (p.indexOf('db/') === 0) setAt(p.slice(3), patch[p]);
      rebuild();
    }

    // ----- special actions -----
    async function cloudLogin(b) {
      var un = uname(b.username), h = await sha(un), v = await rget('logins/' + h);
      if (!v) throw new Error('اسم المستخدم أو الباسورد غلط');
      var j = await idt('signInWithPassword', { email: email(h, v), password: String(b.password || ''), returnSecureToken: true });
      setSess(toSess(j, { h: h, v: v })); loaded = false; stopListen();
      var link = await rget('uids/' + j.localId, true).catch(function () { return null; });
      if (!link) { setSess(null); throw new Error('الحساب موقوف'); }
      await ready();
      var u = find(DB.Users, 'id', link.id); if (!u || !truthy(u.active)) { setSess(null); throw new Error('الحساب موقوف'); }
      var t = uid() + uid(); setToken(t, u.id); var p = pub(u); p.rates = rows('Rates'); return { token: t, user: p };
    }
    async function newAccount(un, password) { var h = await sha(un), cur = Number(await rget('logins/' + h)) || 0, v = cur + 1; var j = await idt('signUp', { email: email(h, v), password: String(password), returnSecureToken: true }); return { h: h, v: v, uid: j.localId }; }
    async function changePassword(u, b) {
      if (!b.password || String(b.password).length < 6) throw new Error('الباسورد لازم 6 حروف على الأقل');
      var s = sess(); var j = await idt('signInWithPassword', { email: email(s.h, s.v), password: String(b.old || ''), returnSecureToken: true }).catch(function () { throw new Error('الباسورد القديم غلط'); });
      var n = await idt('update', { idToken: j.idToken, password: String(b.password), returnSecureToken: true });
      setSess(toSess(n, { h: s.h, v: s.v })); return true;
    }
    async function saveUser(u, b) {
      var d = b.data || {}, before = d.id ? JSON.parse(JSON.stringify(find(DB.Users, 'id', d.id))) : null;
      var res = handle(b); if (!res.ok) return res;           // same validation as before
      var me = sess(), extra = {}, acc = null;
      var x = d.id ? find(DB.Users, 'id', d.id) : find(DB.Users, 'username', uname(d.username));
      try {
        if (!d.id || d.password) {                            // new user, or admin reset his password
          acc = await newAccount(x.username, d.password);
          if (x.fbUid) extra['uids/' + x.fbUid] = null;
          x.fbUid = acc.uid; extra['logins/' + acc.h] = acc.v;
        }
        if (x.fbUid) extra['uids/' + x.fbUid] = truthy(x.active) ? { id: x.id, role: x.role } : null;
        await push(extra);
        if (acc && d.id === u.id) { var j = await idt('signInWithPassword', { email: email(acc.h, acc.v), password: String(d.password), returnSecureToken: true }); setSess(toSess(j, { h: acc.h, v: acc.v })); }
      } catch (e) {
        if (!d.id) DB.Users = DB.Users.filter(function (o) { return o.id !== x.id; }); else if (before) { for (var i = 0; i < DB.Users.length; i++) if (DB.Users[i].id === before.id) DB.Users[i] = before; }
        if (me) setSess(me); throw e;
      }
      return res;
    }

    var READONLY = { me: 1, dashboard: 1, listShipments: 1, getShipment: 1, myShipments: 1, listMerchants: 1, listUsers: 1, accounting: 1, report: 1 };
    async function call(b) {
      var a = b.action;
      try {
        if (a === 'track') {
          var q = String(b.code || b.q || '').trim(); if (!q) throw new Error('اكتب رقم موبايلك أو كود الشحنة');
          var codes;
          if (/^ev/i.test(q)) codes = [norm(q)];
          else { var k = phoneKey(q); if (k.length < 9) throw new Error('اكتب رقم الموبايل كامل'); codes = Object.keys((await rget('public/p/' + await sha(k))) || {}); if (!codes.length) throw new Error('مفيش شحنات على الرقم ده'); }
          var items = (await Promise.all(codes.slice(-20).map(function (c) { return rget('public/s/' + c); }))).filter(Boolean);
          if (!items.length) throw new Error(codes.length > 1 ? 'مفيش شحنات على الرقم ده' : 'مفيش شحنة بالكود ده');
          items.sort(function (x, y) { return String(y.created) < String(x.created) ? -1 : 1; });
          return { ok: true, data: { items: items } };
        }
        if (a === 'rates') return { ok: true, data: (await rget('public/rates')) || [] };
        if (a === 'login') return { ok: true, data: await cloudLogin(b) };
        await ready();
        var u = auth(b.token);
        if (a === 'logout') { delToken(b.token); setSess(null); stopListen(); loaded = false; return { ok: true, data: true }; }
        if (a === 'changePassword') return { ok: true, data: await changePassword(u, b) };
        if (a === 'saveUser') return await saveUser(u, b);
        var res = handle(b);
        if (!READONLY[a]) { try { await push(); } catch (e) { RAW && rebuild(); return { ok: false, error: e.message }; } }
        return res;
      } catch (err) { return { ok: false, error: String(err && err.message || err) === 'Failed to fetch' ? 'مفيش إنترنت أو السيرفر مش متاح، جرّب تاني' : String(err && err.message || err) }; }
    }
    window.LocalBackend = {
      call: function (body) { var p = queue.then(function () { return call(body); }); queue = p.catch(function () {}); return p; },
      cloud: true
    };
    if (sess()) ready().catch(function () {});
  })();

  // ---------- seed (demo data) ----------
  function seed() {
    function U(username, pw, name, role, phone) { var salt = uid(); return { id: uid(), username: username, name: name, role: role, phone: phone || '', salt: salt, hash: hash(pw, salt), active: true, created: now() }; }
    var admin = U('admin', '12345', 'المدير', 'admin', '01028687570');
    var acc = U('محاسب', '123456', 'سارة المحاسبة', 'accountant', '01000000001');
    var c1 = U('كريم', '123456', 'كريم المندوب', 'courier', '01011111111');
    var c2 = U('محمود', '123456', 'محمود المندوب', 'courier', '01022222222');
    var users = [admin, acc, c1, c2];
    var m1 = { id: uid(), name: 'ستايل شوب', phone: '01033333333', address: 'مدينة نصر', governorate: 'القاهرة', notes: '', created: now() };
    var m2 = { id: uid(), name: 'إلكترو مصر', phone: '01044444444', address: 'الدقي', governorate: 'الجيزة', notes: '', created: now() };
    var merchants = [m1, m2];
    var rates = [{ governorate: 'القاهرة', fee: 50, days: 1 }, { governorate: 'الجيزة', fee: 55, days: 1 }];
    function ago(d, h) { var t = new Date(); t.setDate(t.getDate() - d); t.setHours(t.getHours() - (h || 0)); return t.toISOString(); }
    var ship = [], hist = [], led = [];
    function mk(i, mer, rec, phone, gov, city, cod, status, cour, dday) {
      var fee = find(rates, 'governorate', gov).fee;
      var s = { code: 'EV' + (260000 + i), created: ago(dday, i), createdBy: 'المدير', merchantId: mer.id, merchantName: mer.name, senderPhone: mer.phone, receiverName: rec, receiverPhone: phone, governorate: gov, city: city, address: city + ' - شارع ' + (i + 1), pieces: 1, weight: 1, content: 'طرد', cod: cod, fee: fee, status: status, courierId: cour ? cour.id : '', courierName: cour ? cour.name : '', attempts: status === 'failed' ? 1 : 0, notes: '', updated: ago(dday, 0), deliveredAt: status === 'delivered' ? ago(dday - 1, 0) : '', collected: false, settled: false };
      ship.push(s); hist.push({ ts: s.created, code: s.code, status: 'new', note: '', by: 'المدير' });
      if (status === 'delivered') { hist.push({ ts: s.deliveredAt, code: s.code, status: 'delivered', note: '', by: cour ? cour.name : '' }); if (cod > 0) led.push({ id: uid(), ts: s.deliveredAt, type: 'cod', amount: cod, party: cour ? cour.id : '', partyName: cour ? cour.name : '', ref: s.code, note: 'تحصيل عند التسليم', by: cour ? cour.name : '' }); }
    }
    var names = ['أحمد علي', 'منى سيد', 'خالد حسن', 'سارة محمد', 'عمر فاروق', 'ريم أشرف', 'يوسف جمال', 'نورا سامي', 'كريم وليد', 'هبة رضا', 'طارق نبيل', 'دينا فؤاد'];
    var cities = ['مدينة نصر', '6 أكتوبر', 'المعادي', 'الهرم', 'مصر الجديدة', 'الدقي', 'المقطم', 'فيصل'];
    var sts = ['delivered', 'delivered', 'delivered', 'outbound', 'outbound', 'inbound', 'new', 'failed', 'delivered', 'returned', 'outbound', 'delivered'];
    for (var i = 0; i < 12; i++) {
      var gov = i % 2 ? 'الجيزة' : 'القاهرة'; var mer = i % 2 ? m2 : m1; var cour = i % 2 ? c2 : c1;
      var cod = [250, 400, 180, 600, 320, 150, 500, 275, 740, 90, 360, 210][i];
      mk(i, mer, names[i], '0101234' + (1000 + i), gov, cities[i % cities.length], cod, sts[i], ['new', 'inbound'].indexOf(sts[i]) < 0 ? cour : null, 12 - i);
    }
    led.push({ id: uid(), ts: ago(2, 0), type: 'handover', amount: 800, party: c1.id, partyName: c1.name, ref: '', note: 'تسليم عهدة', by: 'سارة المحاسبة' });
    led.push({ id: uid(), ts: ago(3, 0), type: 'expense', amount: 300, party: '', partyName: 'بنزين', ref: '', note: 'بنزين المناديب', by: 'سارة المحاسبة' });
    led.push({ id: uid(), ts: ago(4, 0), type: 'income', amount: 200, party: '', partyName: 'خدمة إضافية', ref: '', note: '', by: 'سارة المحاسبة' });
    var db = { Users: users, Merchants: merchants, Shipments: ship, History: hist, Ledger: led, Rates: rates };
    try { localStorage.setItem(DBK, JSON.stringify(db)); } catch (e) {}
    return db;
  }
})();
