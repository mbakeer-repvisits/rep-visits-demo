/* ================= تطبيق المندوب - نسخة تجريبية ================= */
const $ = (s) => document.querySelector(s);
const DEMO_POS = { lat: 30.79, lng: 31.001 }; // وسط طنطا - موقع احتياطي لو GPS مش متاح

const state = {
  token: localStorage.getItem('rv_token') || null,
  settings: null, // إعدادات الشركة (منها دايرة العميل geofence_m)
  user: null,
  pos: null,
  accuracy: null,
  demoLoc: false,
  pharmacies: [],
  visits: [],
  suggestion: null,
  shift: { active: false, started_at: null },
  map: null,
  meMarker: null,
  meCircle: null,
  phLayer: null,
  watchId: null,
  pingTimer: null,
  visitPhoto: null,
  addPhoto: null,
  addMap: null,
  addMarker: null,
};

/* ------------------------------- API ------------------------------- */
async function doFetch(path, opts, token) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

/** يجدّد التوكن من غير ما يطلب من المستخدم يعمل دخول تاني */
async function refreshToken() {
  if (!state.token) return false;
  try {
    const { res, data } = await doFetch('/api/refresh', { method: 'POST' }, state.token);
    if (!res.ok || !data || !data.token) return false;
    state.token = data.token;
    localStorage.setItem('rv_token', data.token);
    localStorage.setItem('rv_token_at', String(Date.now()));
    if (data.user) state.user = data.user;
    return true;
  } catch (e) { return false; }
}

async function api(path, opts = {}) {
  let { res, data } = await doFetch(path, opts, state.token);
  // 401؟ نجدد التوكن ونكمّل نفس الطلب مرة واحدة بدل ما نطرده
  if (res.status === 401 && state.token && !opts._retried) {
    if (await refreshToken()) {
      ({ res, data } = await doFetch(path, opts, state.token));
    }
  }
  if (res.status === 401) { sessionLost(); throw new Error('انتهت الجلسة — شغلك محفوظ، سجل دخول تاني'); }
  // السيرفر قفل الحساب (التجربة خلصت) — بنعرض شاشة القفل مهما كانت الشاشة اللي هو فيها
  if (res.status === 403 && data && data.trial_expired) {
    showLock(data.trial);
    const terr = new Error(data.error || 'انتهت فترة التجربة');
    terr.code = 'TRIAL_EXPIRED';
    terr.data = data;
    terr.status = 403;
    throw terr;
  }
  if (!res.ok) {
    const err = new Error(data.error || 'حصل خطأ');
    err.code = data.code || null;
    err.data = data;
    err.status = res.status;
    throw err;
  }
  return data;
}

function toast(msg, ms = 2400) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('show'), ms);
}

/* ------------------------------ الدخول ------------------------------ */
$('#login-btn').addEventListener('click', async () => {
  const btn = $('#login-btn');
  btn.disabled = true;
  try {
    const r = await api('/api/login', {
      method: 'POST',
      body: { username: $('#username').value, password: $('#password').value },
    });
    state.token = r.token;
    localStorage.setItem('rv_token', r.token);
    localStorage.setItem('rv_token_at', String(Date.now()));
    state.user = r.user;
    await enterApp();
  } catch (e) {
    if (e.code === 'TRIAL_EXPIRED') return; // شاشة القفل ظهرت خلاص
    toast(e.message);
  } finally {
    btn.disabled = false;
  }
});

$('#password').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#login-btn').click(); });

/** شاشة انتهاء التجربة — بتظهر من رد السيرفر نفسه (403 TRIAL_EXPIRED) */
function showLock(trial) {
  const t = trial || {};
  const contact = String(t.contact || '').trim();
  const digits = contact.replace(/[^0-9]/g, '');
  const fmt = (iso) => {
    if (!iso) return '—';
    try {
      return new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(iso));
    } catch (e) { return iso; }
  };
  const dates = $('#lock-dates');
  if (dates) {
    dates.innerHTML = 'التجربة بدأت <b>' + fmt(t.trial_started_at) + '</b> وخلصت <b>' + fmt(t.ends_at) + '</b>' +
      (t.tenant_name ? '<br>الحساب: <b>' + String(t.tenant_name) + '</b>' : '');
  }
  const wa = $('#lock-wa');
  if (wa && digits) wa.href = 'https://wa.me/' + digits + '?text=' + encodeURIComponent('عايز أجدّد اشتراك جولة');
  const tel = $('#lock-tel');
  if (tel) {
    if (contact) {
      tel.href = 'tel:' + contact;
      // bdi عشان الرقم مايتقلبش مع اتجاه الصفحة
      tel.innerHTML = 'اتصال بالدعم · <bdi dir="ltr">' + contact + '</bdi>';
    } else { tel.style.display = 'none'; }
  }
  try { stopTracking(); } catch (e) { /* الشيفت مش شغال */ }
  document.querySelectorAll('.modal').forEach((m) => m.classList.add('hidden'));
  $('#login-screen').classList.add('hidden');
  $('#app-screen').classList.add('hidden');
  $('#lock-screen').classList.remove('hidden');
}

(function wireLock() {
  const out = $('#lock-out');
  if (out) out.addEventListener('click', () => { logout(); $('#lock-screen').classList.add('hidden'); });
})();

function logout() {
  state.token = null;
  localStorage.removeItem('rv_token');
  stopTracking();
  // اقفل أي مودال/شاشة داخلية مفتوحة عشان شاشة الدخول تبان
  document.querySelectorAll('.modal').forEach((m) => m.classList.add('hidden'));
  document.querySelectorAll('.screen-panel').forEach((p) => p.classList.add('hidden'));
  document.body.classList.remove('has-big-back');
  $('#app-screen').classList.add('hidden');
  $('#login-screen').classList.remove('hidden');
}

/** الجلسة ضاعت فعلاً: نحفظ شغل الطلب المفتوح الأول، وبعدين نرجّعه لشاشة الدخول */
function sessionLost() {
  try { if (typeof saveLocalDraft === 'function') saveLocalDraft(); } catch (e) { /* تجاهل */ }
  logout();
  toast('انتهت الجلسة — الطلب اللي بتحضّره محفوظ، سجل دخول تاني', 5000);
}

async function boot() {
  if (!state.token) return;
  try {
    const r = await api('/api/me');
    state.user = r.user;
    // جدّد التوكن مع كل فتح للتطبيق: الجلسة تفضل شغالة من غير ما يطلب دخول
    refreshToken();
    await enterApp();
  } catch (e) { /* رجّعنا لشاشة الدخول */ }
}

/* تغيير كلمة المرور أول دخول (لما المدير يغيّرها) */
function maybeAskPassword() {
  if (!state.user || !state.user.must_change_password) return;
  const m = $('#pw-modal');
  if (m) m.classList.remove('hidden');
}

/* تغيير كلمة المرور بنفسه في أي وقت (مش أول دخول بس) */
function openMyPw() {
  const m = $('#my-pw-modal');
  if (!m) return;
  $('#my-pw-cur').value = ''; $('#my-pw-new').value = ''; $('#my-pw-new2').value = '';
  $('#my-pw-msg').textContent = '';
  m.classList.remove('hidden');
}
const myPwBtn = $('#my-pw-btn');
if (myPwBtn) myPwBtn.addEventListener('click', openMyPw);

$('#my-pw-save').addEventListener('click', async () => {
  const cur = ($('#my-pw-cur').value || '').trim();
  const a = ($('#my-pw-new').value || '').trim();
  const b = ($('#my-pw-new2').value || '').trim();
  const msg = $('#my-pw-msg');
  const say = (t) => { if (msg) msg.textContent = t; toast(t); };
  if (!cur) return say('اكتب كلمة المرور الحالية');
  if (a.length < 4) return say('كلمة المرور الجديدة ٤ حروف على الأقل');
  if (a !== b) return say('الكلمتين الجديدتين مش زي بعض');
  const btn = $('#my-pw-save');
  btn.disabled = true;
  try {
    await api('/api/me/password', { method: 'POST', body: { current: cur, password: a } });
    $('#my-pw-modal').classList.add('hidden');
    toast('الباسورد اتغيّر ✓');
  } catch (e) { say(e.message || 'مش قادر أغيّر الباسورد'); }
  finally { btn.disabled = false; }
});

$('#pw-save').addEventListener('click', async () => {
  const a = ($('#pw-new').value || '').trim();
  const b = ($('#pw-new2').value || '').trim();
  if (a.length < 4) return toast('كلمة المرور ٤ حروف على الأقل');
  if (a !== b) return toast('الكلمتين مش زي بعض');
  const btn = $('#pw-save');
  btn.disabled = true;
  try {
    await api('/api/me/password', { method: 'POST', body: { password: a } });
    state.user.must_change_password = false;
    $('#pw-modal').classList.add('hidden');
    toast('اتغيّرت ✓');
    if (state.pendingAdminRedirect || state.user.role === 'admin' || state.user.role === 'super') {
      setTimeout(() => { window.location.href = '/ops.html'; }, 600);
    }
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; }
});

async function enterApp() {
  if (state.user && (state.user.role === 'admin' || state.user.role === 'super')) {
    // حساب المشرف ليه لوحة خاصة — منعملش له شاشة مندوب
    // أول دخول بعد ريسِت: لازم يغيّر الباسورد قبل ما يروح للوحة
    if (state.user.must_change_password) {
      $('#login-screen').classList.add('hidden');
      $('#app-screen').classList.remove('hidden');
      maybeAskPassword();
      state.pendingAdminRedirect = true;
      return;
    }
    window.location.href = '/ops.html';
    return;
  }
  $('#login-screen').classList.add('hidden');
  $('#app-screen').classList.remove('hidden');
  $('#rep-name').textContent = state.user.name;
  maybeAskPassword();
  if (!state.map) initMap();
  setTimeout(() => state.map && state.map.invalidateSize(), 60);

  await ensurePosition(true);
  await Promise.all([loadPharmacies(), loadVisits(), typeof loadOrders === 'function' ? loadOrders() : Promise.resolve()]);
  await loadMonthStats();
  if (typeof loadOffers === 'function') { try { await loadOffers(); } catch (e) {} }
  try { await loadShiftState(); } catch (e) { /* الشيفت مش هيوقف الشاشة */ }
  if (state.shift && state.shift.active && state.watchId == null) startTracking();
}

/** دايرة العميل بالمتر — بتيجي من إعدادات الشركة (افتراضي 50) */
function geofenceM() {
  return (state.settings && state.settings.geofence_m) || 50;
}

/* ------------------------------ الخريطة ------------------------------ */
const TILE = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

function initMap() {
  state.map = L.map('map', { zoomControl: false, attributionControl: true })
    .setView([DEMO_POS.lat, DEMO_POS.lng], 16);
  L.tileLayer(TILE, { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(state.map);
  L.control.zoom({ position: 'topright' }).addTo(state.map);
  state.phLayer = L.layerGroup().addTo(state.map);
}

function pinIcon(ph, near) {
  const cls = ph.status === 'pending' ? 'pending' : near ? 'near' : '';
  const label = near
    ? `<div class="pin-label">${escapeHtml(ph.name)}</div>`
    : '';
  return L.divIcon({
    className: '',
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    html: `<div class="pin-wrap"><div class="pin-ph ${cls}"></div>${label}</div>`,
  });
}

function meIcon() {
  return L.divIcon({ className: '', iconSize: [0, 0], iconAnchor: [0, 0], html: '<div class="pin-wrap"><div class="pin-me"></div></div>' });
}

function updateMe() {
  if (!state.map || !state.pos) return;
  const ll = [state.pos.lat, state.pos.lng];
  if (!state.meMarker) {
    state.meMarker = L.marker(ll, { icon: meIcon(), zIndexOffset: 900, interactive: false }).addTo(state.map);
    state.meCircle = L.circle(ll, {
      radius: Math.max(state.accuracy || 12, 12),
      color: '#1668e3', weight: 1, opacity: .35, fillColor: '#1668e3', fillOpacity: .08,
    }).addTo(state.map);
  } else {
    state.meMarker.setLatLng(ll);
    state.meCircle.setLatLng(ll).setRadius(Math.max(state.accuracy || 12, 12));
  }
}

function drawPharmacies() {
  if (!state.map) return;
  state.phLayer.clearLayers();
  for (const ph of state.pharmacies) {
    const near = ph.status === 'approved' && ph.distance_m != null && ph.distance_m <= 400;
    L.marker([ph.lat, ph.lng], { icon: pinIcon(ph, near), title: ph.name })
      .on('click', () => toast(`${ph.name} — ${fmtDist(ph.distance_m)}`))
      .addTo(state.phLayer);
  }
}

function fmtDist(m) {
  if (m == null) return '—';
  return m >= 1000 ? `${(m / 1000).toFixed(1)} كم` : `${m} م`;
}

/* ------------------------------ الموقع ------------------------------ */
function ensurePosition(centerMap, force) {
  const fresh = state.pos && state.posAt && Date.now() - state.posAt < 60000;
  if (fresh && !force) {
    if (centerMap && state.map) state.map.setView([state.pos.lat, state.pos.lng], 16);
    return Promise.resolve(state.pos);
  }
  return new Promise((resolve) => {
    const fallback = () => {
      // مفيش موقع حقيقي؟ منخترعش مكان. بنقول للمندوب إن الموقع مش متاح
      state.pos = null;
      state.posAt = null;
      state.accuracy = null;
      state.demoLoc = true;
      showGeoError(true);
      if (state.meMarker && state.map) { state.map.removeLayer(state.meMarker); state.meMarker = null; }
      if (state.meCircle && state.map) { state.map.removeLayer(state.meCircle); state.meCircle = null; }
      resolve(null);
    };
    if (!navigator.geolocation) return fallback();
    navigator.geolocation.getCurrentPosition(
      (p) => {
        state.pos = { lat: p.coords.latitude, lng: p.coords.longitude };
        state.posAt = Date.now();
        state.accuracy = Math.round(p.coords.accuracy || 20);
        state.demoLoc = false;
        showGeoError(false);
        updateMe();
        if (centerMap && state.map) state.map.setView([state.pos.lat, state.pos.lng], 16);
        resolve(state.pos);
      },
      fallback,
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 }
    );
  });
}

$('#locate-btn').addEventListener('click', async () => {
  const pos = await ensurePosition(true, true);
  await loadPharmacies();
  toast(pos ? 'اتحدد موقعك' : 'لسه مش قادر أجيب موقعك — اسمح بالموقع');
});

/* بانر الموقع: بيظهر بس لما مفيش موقع حقيقي */
function showGeoError(on) {
  const el = $('#geo-note');
  if (!el) return;
  el.classList.toggle('hidden', !on);
}

$('#geo-fix').addEventListener('click', async () => {
  // جوه تطبيق الأندرويد: نفتح إعدادات الإذن؛ في المتصفح: نطلب الإذن تاني
  if (window.AndroidApp && window.AndroidApp.openLocationSettings) {
    try { window.AndroidApp.openLocationSettings(); } catch (e) { /* تجاهل */ }
    toast('فعّل الموقع للتطبيق وبعدين ارجع واضغط «موقعي»');
    return;
  }
  const pos = await ensurePosition(true, true);
  if (pos) { await loadPharmacies(); toast('اتحدد موقعك ✓'); }
  else toast('المتصفح رافض الموقع — اسمح بالموقع من إعدادات الموقع');
});

/* --------------------------- العملاء --------------------------- */
async function loadPharmacies() {
  const q = state.pos ? `?lat=${state.pos.lat}&lng=${state.pos.lng}&status=all` : '?status=all';
  const r = await api('/api/pharmacies' + q);
  state.pharmacies = r.pharmacies;
  renderPharmacies();
  drawPharmacies();
}

function renderPharmacies() {
  // كل العملاء متاحة للمندوب فورًا — المعتمدة واللي بانتظار الاعتماد
  // لو فيه موقع: الأقرب الأول. لو مفيش موقع: مفيش مسافات ومفيش ترتيب بالمكان
  const usable = state.pharmacies
    .slice()
    .sort((a, b) => {
      const da = a.distance_m == null ? Infinity : a.distance_m;
      const db2 = b.distance_m == null ? Infinity : b.distance_m;
      return da - db2;
    })
    .slice(0, 12);
  const list = $('#ph-list');
  const items = usable.map((p) => {
    const near = p.status === 'approved' && p.distance_m != null && p.distance_m <= geofenceM();
    const clsBadge = `<span style="display:inline-block;font-size:10px;font-weight:800;background:#eef6f3;color:#1f6f5c;border:1px solid #cfe6df;border-radius:7px;padding:1px 6px;margin-inline-start:5px">${escapeHtml(p.class || 'C')}</span>`;
    const overdueBadge = ''; // مكرر مع «س/ص زيارة الشهر»
    return `<li data-id="${p.id}">
      <div class="ph-avatar">${phIconSvg()}</div>
      <div class="ph-main">
        <div class="ph-name">${escapeHtml(p.name)}${clsBadge}${near ? '<span class="badge-near">قريب</span>' : ''}${overdueBadge}${
          p.status === 'pending' ? '<span class="badge-wait">بانتظار الاعتماد</span>' : ''
        }</div>
        <div class="ph-sub">${escapeHtml(p.address || 'طنطا')}${p.class_target ? ' · ' + (p.visits_month || 0) + '/' + p.class_target + ' زيارة الشهر' : ''}</div>
      </div>
      <div class="ph-side">
        ${p.distance_m == null ? '' : `<div class="ph-dist ${p.distance_m > 1000 ? 'far' : ''}">${fmtDist(p.distance_m)}</div>`}
        <button class="btn mini" data-order="${p.id}">طلب</button>
      </div>
    </li>`;
  });
  list.innerHTML = items.join('') || '<li class="empty">مفيش عملاء قريبة</li>';
  $('#ph-count').textContent = String(usable.length);
  const od = state.pharmacies.filter((p) => p.overdue && p.status === 'approved').length;
  const bar = $('#ph-overdue-bar');
  if (bar) bar.textContent = od ? `${od} عميل عدّى ميعاد زيارته الشهر ده` : '';

  // الضغط على عميل يفتح تسجيل زيارة عليها
  list.querySelectorAll('li[data-id]').forEach((li) => {
    li.addEventListener('click', () => openVisitModal(li.dataset.id));
  });
  list.querySelectorAll('[data-order]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (typeof openOrderSheet === 'function') openOrderSheet({ pharmacyId: b.dataset.order });
  }));
}

function phIconSvg() {
  return `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`;
}

/* ----------------------------- الزيارات ----------------------------- */
async function loadVisits() {
  const r = await api('/api/visits');
  state.visits = r.visits;
  renderVisits();
}

function renderVisits() {
  const list = $('#visit-list');
  $('#visit-count').textContent = String(state.visits.length);
  if (!state.visits.length) {
    list.innerHTML = '<li class="empty">مفيش زيارات مسجلة النهاردة</li>';
    return;
  }
  list.innerHTML = state.visits.map((v) => `
    <li>
      <span class="v-time">${v.time}</span>
      <div class="v-main">
        <div class="v-name">${escapeHtml(v.pharmacy_name)}</div>
        <div class="v-note">${
          v.order_count
            ? `<span class="tag-order">معاها طلب ${v.order_status === 'sent' ? 'مرسل' : 'مسودة'}</span>`
            : escapeHtml('من غير طلب' + (v.no_order_reason ? ' — ' + ({ competitor: 'منافس', price: 'سعر', stock: 'مخزون', no_need: 'العميل مش محتاج', visit_only: 'زيارة فقط', other: 'سبب تاني' }[v.no_order_reason] || '') : ''))
        }${v.note ? ' · ' + escapeHtml(v.note) : ''}</div>
      </div>
      ${v.photo ? `<img class="v-thumb" src="${v.photo}" alt="">` : ''}
    </li>`).join('');
}

/* ------------------------------ الشيفت ------------------------------ */
async function loadMonthStats() {
  const mEl = document.querySelector('#st-month');
  const pEl = document.querySelector('#st-pos');
  if (!mEl || !pEl) return;
  try {
    const r = await api('/api/visits?all=1');
    const list = r.visits || [];
    const d = new Date();
    const sameMonth = (x) => {
      const t = new Date(x.created_at);
      return t.getFullYear() === d.getFullYear() && t.getMonth() === d.getMonth();
    };
    const sameDay = (x) => new Date(x.created_at).toDateString() === d.toDateString();
    const positive = (x) => Number(x.order_count || 0) > 0;
    const today = list.filter(sameDay);
    const month = list.filter(sameMonth);
    mEl.textContent = month.length;
    pEl.textContent = month.filter(positive).length;
  } catch (e) {
    mEl.textContent = '—'; pEl.textContent = '—';
  }
}

async function loadShiftState() {
  if (!state.pos || state.pos.lat == null) { paintShift(); return; }
  const r = await api('/api/ping', { method: 'POST', body: { lat: state.pos.lat, lng: state.pos.lng, accuracy: state.accuracy } });
  state.shift = r.shift;
  paintShift();
  if (r.suggestion) showSuggestion(r.suggestion);
}

function paintShift() {
  const chip = $('#shift-status');
  const on = !!state.shift.active;
  if (chip) { chip.classList.toggle('on', on); chip.classList.toggle('off', !on); }
  const label = $('#shift-label');
  if (label) label.textContent = on ? 'الشيفت شغال' : 'الشيفت متوقف';
  const endBtn = $('#shift-end-btn');
  if (endBtn) endBtn.classList.toggle('hidden', !on);
  paintShiftClock();
}

function paintShiftClock() {
  const el = $('#clock');
  if (!el) return;
  const on = !!state.shift && !!state.shift.active;
  if (!on || !state.shift.started_at) { el.textContent = 'الشيفت متوقف'; return; }
  const started = new Date(state.shift.started_at);
  const mins = Math.max(0, Math.floor((Date.now() - started.getTime()) / 60000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const dur = h ? `${h}س ${m}د` : `${m}د`;
  el.textContent = `بدأ ${started.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })} · ${dur}`;
}
setInterval(paintShiftClock, 30000);

const shiftEndBtn = $('#shift-end-btn');
if (shiftEndBtn) shiftEndBtn.addEventListener('click', async () => {
  if (!state.shift || !state.shift.active) return;
  shiftEndBtn.disabled = true;
  try {
    const r = await api('/api/shift/stop', { method: 'POST' });
    state.shift = r.shift;
    stopTracking();
    hideSuggestion();
    toast('الشيفت اتوقف');
    paintShift();
  } catch (e) { toast(e.message); }
  finally { shiftEndBtn.disabled = false; }
});

function startTracking() {
  if (!navigator.geolocation) return;
  if (state.watchId != null) navigator.geolocation.clearWatch(state.watchId);
  state.watchId = navigator.geolocation.watchPosition(
    (p) => {
      state.pos = { lat: p.coords.latitude, lng: p.coords.longitude };
      state.posAt = Date.now();
      state.accuracy = Math.round(p.coords.accuracy || 20);
      state.demoLoc = false;
      showGeoError(false);
      updateMe();
      ping();
    },
    () => { state.demoLoc = true; showGeoError(true); },
    { enableHighAccuracy: true, maximumAge: 4000, timeout: 20000 }
  );
  clearInterval(state.pingTimer);
  state.pingTimer = setInterval(ping, 15000);
  ping();
}

function stopTracking() {
  if (state.watchId != null) { navigator.geolocation.clearWatch(state.watchId); state.watchId = null; }
  clearInterval(state.pingTimer);
  state.pingTimer = null;
}

async function ping() {
  if (!state.pos) return;
  try {
    const r = await api('/api/ping', {
      method: 'POST',
      body: { lat: state.pos.lat, lng: state.pos.lng, accuracy: state.accuracy },
    });
    state.shift = r.shift;
    paintShift();
    if (r.suggestion) showSuggestion(r.suggestion);
    else if (state.suggestion) hideSuggestion();
  } catch (e) { /* تجاهل */ }
}

/* ---------------------------- مرشح الزيارة ---------------------------- */
function showSuggestion(s) {
  if (state.suggestion && state.suggestion.id === s.id) return;
  state.suggestion = s;
  $('#sug-title').textContent = 'أنت قريب من ' + s.pharmacy_name;
  $('#sug-sub').textContent = `على بعد ${s.distance_m} متر · تسجل زيارة؟`;
  $('#suggestion').classList.remove('hidden');
}
function hideSuggestion() {
  state.suggestion = null;
  $('#suggestion').classList.add('hidden');
}

$('#sug-confirm').addEventListener('click', async () => {
  if (!state.suggestion) return;
  try {
    await api(`/api/suggestions/${state.suggestion.id}/confirm`, { method: 'POST', body: {} });
    hideSuggestion();
    toast('الزيارة اتسجلت ✓');
    await Promise.all([loadVisits(), loadPharmacies(), loadMonthStats()]);
  } catch (e) { toast(e.message); }
});

$('#sug-dismiss').addEventListener('click', async () => {
  if (!state.suggestion) return;
  try { await api(`/api/suggestions/${state.suggestion.id}/dismiss`, { method: 'POST', body: {} }); } catch (e) {}
  hideSuggestion();
});

/* --------------------------- مودال الزيارة --------------------------- */
function closeModal(id) { $('#' + id).classList.add('hidden'); }
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => closeModal(b.dataset.close)));

async function openVisitModal(preselectId) {
  const approved = state.pharmacies.slice();
  const fillList = () => {
    // القايمة بقت أوتوكومبليت مخصص (اسم + منطقة + مسافة) في extras.js
    const fresh = state.pharmacies.slice();
    const box = $('#visit-ph-sug');
    if (box) { box.classList.add('hidden'); box.innerHTML = ''; }
    return fresh;
  };
  const fresh = fillList();
  const chosen = preselectId ? fresh.find((p) => p.id === preselectId) : null;
  const nearest = chosen || fresh.find((p) => p.distance_m != null && p.distance_m <= geofenceM()) || fresh[0];
  $('#visit-pharmacy-name').value = nearest ? nearest.name : '';
  $('#visit-pharmacy').value = nearest ? nearest.id : '';
  $('#visit-ph-warn').classList.add('hidden');
  state.visitPhoto = null;
  $('#visit-photo-preview').classList.add('hidden');
  $('#visit-note').value = '';
  if ($('#visit-reason')) $('#visit-reason').value = '';
  if (typeof clearVisitErr === 'function') clearVisitErr();
  if (typeof resetDeals === 'function') resetDeals();
  $('#visit-loc-text').textContent = 'جاري تحديد الموقع…';
  $('#visit-modal').classList.remove('hidden');
  await ensurePosition(false);
  $('#visit-loc-text').textContent = state.demoLoc || !state.pos
    ? 'موقعك مش متاح — اسمح بالموقع عشان نحسب المسافة'
    : `الموقع اتحدد — دقة ±${state.accuracy} متر`;
  await loadPharmacies();
  fillList();
  if (typeof syncVisitPharmacy === 'function') syncVisitPharmacy();
  if (typeof syncCodingGate === 'function') syncCodingGate();
}

/* ------------------- تعديل بيانات العميل من شاشة الزيارة ------------------- */
let editClientId = null;
function openClientEdit() {
  const ph = selectedPharmacy();
  if (!ph) { toast('اختار العميل الأول'); return; }
  editClientId = ph.id;
  $('#cle-name').value = ph.name || '';
  $('#cle-contact').value = ph.contact_name || '';
  $('#cle-phone').value = ph.phone || '';
  $('#cle-address').value = ph.address || '';
  $('#cle-type').value = ph.type || 'pharmacy';
  $('#cl-edit-modal').classList.remove('hidden');
}
async function saveClientEdit() {
  if (!editClientId) return;
  const body = {
    name: $('#cle-name').value.trim(),
    contact_name: $('#cle-contact').value.trim(),
    phone: $('#cle-phone').value.trim(),
    address: $('#cle-address').value.trim(),
    type: $('#cle-type').value,
  };
  if (!body.name) { toast('اسم العميل مطلوب'); return; }
  if (!body.contact_name) { toast('اسم المسئول مطلوب'); return; }
  if (!body.phone) { toast('رقم التليفون مطلوب'); return; }
  try {
    const r = await api('/api/clients/' + editClientId, { method: 'PATCH', body: JSON.stringify(body) });
    const ph = state.pharmacies.find((p) => p.id === editClientId);
    if (ph) Object.assign(ph, r.client);
    $('#cl-edit-modal').classList.add('hidden');
    toast('بيانات العميل اتحدثت ✓');
    await loadPharmacies();
    renderPharmacies();
  } catch (e) { toast(e.message); }
}

$('#visit-btn').addEventListener('click', () => openVisitModal());
$('#visit-photo-btn').addEventListener('click', () => $('#visit-photo').click());
$('#visit-photo').addEventListener('change', (e) => readPhoto(e.target.files[0], '#visit-photo-preview', (d) => (state.visitPhoto = d)));

/* --------------------------- شرط التكويد قبل الزيارة --------------------------- */
let codingPharmacy = null;
let codingPhoto = null;

function selectedPharmacy() {
  const id = $('#visit-pharmacy').value;
  if (id) return state.pharmacies.find((p) => p.id === id) || null;
  const name = $('#visit-pharmacy-name').value.trim();
  if (!name) return null;
  return state.pharmacies.find((p) => p.name.trim() === name) || null;
}

function syncCodingGate() {
  const box = $('#visit-code-box');
  const text = $('#visit-code-text');
  const btn = $('#visit-code-btn');
  const save = $('#visit-save');
  if (!box || !text || !btn) return;
  const ph = selectedPharmacy();
  codingPharmacy = ph;
  if (!ph) { box.classList.add('hidden'); if (save) save.disabled = false; return; }
  if (ph.coded) {
    box.classList.remove('hidden', 'ok');
    box.classList.add('ok');
    text.textContent = ph.coded_by_me
      ? 'العميل متكوّدة — انت اللي كوّدتها ✓'
      : 'العميل متكوّدة من الشركة ✓';
    btn.classList.add('hidden');
    if (save) save.disabled = false;
  } else {
    box.classList.remove('hidden', 'ok');
    text.textContent = 'العميل مش مسجل من قبل';
    btn.classList.remove('hidden');
    if (save) save.disabled = true;
  }
}

$('#visit-code-btn').addEventListener('click', () => {
  if (!codingPharmacy) return toast('اختار العميل الأول');
  codingPhoto = null;
  $('#coding-ph-name').textContent = codingPharmacy.name;
  $('#coding-note').value = '';
  $('#coding-photo-preview').classList.add('hidden');
  $('#coding-modal').classList.remove('hidden');
});

$('#coding-photo-btn').addEventListener('click', () => $('#coding-photo').click());
$('#coding-photo').addEventListener('change', (e) => readPhoto(e.target.files[0], '#coding-photo-preview', (d) => (codingPhoto = d)));

$('#coding-save').addEventListener('click', async () => {
  if (!codingPharmacy) return toast('اختار العميل الأول');
  if (!codingPhoto) return toast('صوّر يافطة العميل الأول');
  const btn = $('#coding-save');
  btn.disabled = true;
  try {
    await api('/api/codings', {
      method: 'POST',
      body: { pharmacy_id: codingPharmacy.id, photo: codingPhoto, note: $('#coding-note').value },
    });
    $('#coding-modal').classList.add('hidden');
    toast('العميل اتكوّدت ✓ — تقدر تسجّل الزيارة دلوقتي');
    await loadPharmacies();
    syncCodingGate();
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; }
});

/* رسالة خطأ ظاهرة جوه شاشة الزيارة — التوست لوحده مش كفاية وهو شايف الشيت */
function visitErr(msg) {
  const box = $('#visit-err');
  if (box) {
    box.textContent = msg;
    box.classList.remove('hidden');
    box.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  toast(msg);
  return false;
}
function clearVisitErr() {
  const box = $('#visit-err');
  if (box) { box.textContent = ''; box.classList.add('hidden'); }
}

$('#visit-save').addEventListener('click', async () => {
  const reason = $('#visit-reason') ? $('#visit-reason').value : '';
  if (!reason) return visitErr('اختار سبب عدم الطلب الأول');
  const btn = $('#visit-save');
  btn.disabled = true;
  try {
    const p = await ensurePosition(false);
    if (!p) return visitErr('الموقع مش متاح — اسمح للمتصفح بالموقع الأول، وبعدين دوس «زيارة فقط» تاني');
    const saved = await api('/api/visits', {
      method: 'POST',
      body: {
        pharmacy_id: $('#visit-pharmacy').value || null,
        pharmacy_name: $('#visit-pharmacy-name').value.trim(),
        lat: p.lat, lng: p.lng,
        photo: state.visitPhoto,
        note: $('#visit-note').value,
        source: 'manual',
        no_order_reason: reason,
        no_order_note: reason === 'other' ? $('#visit-note').value.trim() : '',
      },
    });
    if (typeof flushDeals === 'function') await flushDeals(saved.visit.id, saved.visit.pharmacy_id);
    clearVisitErr();
    closeModal('visit-modal');
    toast('الزيارة اتحفظت ✓');
    await loadShiftState();
    if (state.shift && state.shift.active && state.watchId == null) startTracking();
    await Promise.all([loadVisits(), loadPharmacies()]);
  } catch (e) {
    if (e.code === 'out_of_range') openLocModal(e.data);
    else visitErr(e.message || 'الزيارة متسجلتش — حاول تاني');
  } finally { btn.disabled = false; }
});

/* --------------------- بره نطاق العميل: طلب تعديل موقع --------------------- */
let locCtx = null;
function openLocModal(data) {
  if (!data) return;
  locCtx = data;
  const d = data.distance_m == null ? '' : data.distance_m + ' متر';
  $('#loc-warn').textContent = (data.pharmacy ? data.pharmacy.name + ' — ' : '') +
    'المسافة بينك وبين العميل ' + d + '، والنطاق المسموح ' + (data.geofence_m || geofenceM()) + ' متر.';
  $('#loc-note').value = '';
  $('#loc-modal').classList.remove('hidden');
}

$('#loc-request').addEventListener('click', async () => {
  if (!locCtx || !locCtx.pharmacy) return toast('مفيش عميل محدد');
  const btn = $('#loc-request');
  btn.disabled = true;
  try {
    const p = await ensurePosition(false);
    if (!p) return toast('الموقع مش متاح — اسمح للمتصفح بالموقع الأول عشان نبعت مكان العميل الصح');
    await api('/api/location-requests', {
      method: 'POST',
      body: { pharmacy_id: locCtx.pharmacy.id, lat: p.lat, lng: p.lng, note: $('#loc-note').value.trim() },
    });
    closeModal('loc-modal');
    toast('الطلب اتبعت للمدير — مستني موافقته على تعديل الموقع');
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; }
});

/* -------------------------- مودال إضافة عميل -------------------------- */
$('#add-ph-btn').addEventListener('click', async () => {
  $('#add-name').value = '';
  if ($('#add-contact')) $('#add-contact').value = '';
  if ($('#add-phone')) $('#add-phone').value = '';
  if ($('#add-type')) $('#add-type').value = 'pharmacy';
  if ($('#add-class')) $('#add-class').value = 'C';
  state.addPhoto = null;
  $('#add-photo-preview').classList.add('hidden');
  $('#add-modal').classList.remove('hidden');
  await ensurePosition(false);
  initAddMap();
});

function initAddMap() {
  const pos = state.pos || DEMO_POS;
  if (!state.addMap) {
    state.addMap = L.map('add-map', { zoomControl: true, attributionControl: false }).setView([pos.lat, pos.lng], 17);
    L.tileLayer(TILE, { maxZoom: 19 }).addTo(state.addMap);
    state.addMarker = L.marker([pos.lat, pos.lng], { draggable: true, icon: L.divIcon({ className: '', iconSize: [0, 0], iconAnchor: [0, 0], html: '<div class="pin-wrap"><div class="pin-ph"></div></div>' }) }).addTo(state.addMap);
    state.addMarker.on('dragend', updateAddCoords);
    state.addMap.on('click', (e) => { state.addMarker.setLatLng(e.latlng); updateAddCoords(); });
  } else {
    state.addMap.setView([pos.lat, pos.lng], 17);
    state.addMarker.setLatLng([pos.lat, pos.lng]);
  }
  setTimeout(() => state.addMap.invalidateSize(), 80);
  updateAddCoords();
}

function updateAddCoords() {
  const ll = state.addMarker.getLatLng();
  $('#add-coords').innerHTML = `<span class="coords">${ll.lat.toFixed(5)}, ${ll.lng.toFixed(5)}</span>`;
}

$('#add-locate').addEventListener('click', async () => {
  await ensurePosition(false);
  if (state.addMap) { state.addMap.setView([state.pos.lat, state.pos.lng], 17); state.addMarker.setLatLng([state.pos.lat, state.pos.lng]); updateAddCoords(); }
});

$('#add-photo-btn').addEventListener('click', () => $('#add-photo').click());
$('#add-photo').addEventListener('change', (e) => readPhoto(e.target.files[0], '#add-photo-preview', (d) => (state.addPhoto = d)));

$('#add-save').addEventListener('click', async () => {
  const name = $('#add-name').value.trim();
  if (!name) return toast('اكتب اسم العميل');
  const phone = ($('#add-phone').value || '').replace(/[^0-9+]/g, '');
  if (!($('#add-contact').value || '').trim()) return toast('اكتب اسم المسئول');
  if (!phone) return toast('اكتب رقم التليفون');
  if (phone.length < 8 || phone.length > 15) return toast('رقم التليفون مش صح');
  const ll = state.addMarker.getLatLng();
  const btn = $('#add-save');
  btn.disabled = true;
  try {
    await api('/api/pharmacies', {
      method: 'POST',
      body: {
        name, lat: ll.lat, lng: ll.lng, photo: state.addPhoto,
        type: $('#add-type').value, class: $('#add-class').value,
        contact_name: $('#add-contact').value.trim(), phone,
      },
    });
    closeModal('add-modal');
    toast('العميل اتحفظت — بانتظار اعتماد المشرف');
    await loadPharmacies();
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; }
});

/* ------------------------------ مساعدات ------------------------------ */
function readPhoto(file, previewSel, cb) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      // تصغير الصورة قبل الرفع (أقصى 1000 بكسل)
      const max = 1000;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const data = c.toDataURL('image/jpeg', 0.82);
      cb(data);
      const prev = $(previewSel);
      prev.src = data;
      prev.classList.remove('hidden');
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

boot();

const _ecBtn = document.getElementById('visit-edit-client');
if (_ecBtn) _ecBtn.addEventListener('click', openClientEdit);
const _ecSave = document.getElementById('cle-save');
if (_ecSave) _ecSave.addEventListener('click', saveClientEdit);
