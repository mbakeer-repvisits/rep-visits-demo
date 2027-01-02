/* ============ العروض + الديلات جوه الزيارة + تسجيل المسار ============ */
/* بيعتمد على $ و api و state و toast و escapeHtml (app.js) و openOrderSheet (orders.js) */

const extras = {
  offers: [],
  current: null,
  deals: [],
  dealResults: [],
  lastTrackAt: 0,
  trackTimer: null,
  trackIntervalMin: 2,
  trackCount: 0,
};

/* ------------------------------- العروض ------------------------------- */
async function loadOffers() {
  try {
    const r = await api('/api/offers');
    extras.offers = r.offers || [];
    renderOffers();
  } catch (e) { /* تجاهل */ }
}

function renderOffers() {
  const list = $('#offer-list');
  if (!list) return;
  const fresh = extras.offers.filter((o) => !o.worked).length;
  $('#offer-count').textContent = String(fresh);
  if (!extras.offers.length) {
    list.innerHTML = '<li class="empty">مفيش عروض جديدة</li>';
    return;
  }
  const seen = JSON.parse(localStorage.getItem('rv_seen_offers') || '[]');
  list.innerHTML = extras.offers.map((o) => `
    <li data-offer="${o.id}">
      <span class="of-dot ${o.worked ? 'done' : ''}"></span>
      <div class="v-main">
        <div class="v-name">${escapeHtml(o.title)}</div>
        <div class="v-note">${o.source === 'notification' ? 'إشعار' : 'رسالة'} · ${o.time}${o.worked ? ' · اتعمل عليه ✓' : ''}</div>
      </div>
      ${o.worked ? '<span class="tag ok">تم</span>' : (seen.includes(o.id) ? '' : '<span class="tag wait">جديد</span>')}
    </li>`).join('');
  list.querySelectorAll('[data-offer]').forEach((li) => li.addEventListener('click', () => openOffer(li.dataset.offer)));
}

function openOffer(id) {
  const o = extras.offers.find((x) => x.id === id);
  if (!o) return;
  try {
    const seen = JSON.parse(localStorage.getItem('rv_seen_offers') || '[]');
    if (!seen.includes(id)) { seen.push(id); localStorage.setItem('rv_seen_offers', JSON.stringify(seen.slice(-200))); }
    renderOffers();
  } catch (e) {}
  extras.current = o;
  $('#of-title').textContent = o.title;
  $('#of-body').textContent = o.body || '—';
  $('#of-source').textContent = o.source === 'notification' ? 'إشعار' : 'رسالة';
  $('#of-time').textContent = `${o.date} · ${o.time}`;
  const cancelBtn = $('#of-cancel');
  if (cancelBtn) cancelBtn.classList.toggle('hidden', !o.worked);
  $('#offer-modal').classList.remove('hidden');
}

$('#of-done').addEventListener('click', async () => {
  if (!extras.current) return;
  try {
    await api('/api/offers/' + extras.current.id + '/worked', { method: 'POST', body: { kind: 'visit' } });
    toast('اتسجل إنك اشتغلت على العرض ✓');
    $('#offer-modal').classList.add('hidden');
    await loadOffers();
  } catch (e) { toast(e.message); }
});

$('#of-visit').addEventListener('click', async () => {
  if (!extras.current) return;
  const o = extras.current;
  $('#offer-modal').classList.add('hidden');
  await openVisitModal(o.pharmacy_id || undefined);
  try {
    await api('/api/offers/' + o.id + '/worked', { method: 'POST', body: { kind: 'visit' } });
    await loadOffers();
  } catch (e) { /* تجاهل */ }
});

/* ------------------- طلبية عرض: عميل بس والباقي لوحده ------------------- */
let ofPickerItems = [];

function showOfPhSug() {
  const input = $('#of-ph-name');
  const box = $('#of-ph-sug');
  if (!input || !box) return;
  const typed = input.value.trim();
  if (typed.length < 2) { box.classList.add('hidden'); ofPickerItems = []; return; }
  const { list, note, any } = suggestPharmacies(typed);
  if (!any) { box.classList.add('hidden'); ofPickerItems = []; return; }
  ofPickerItems = list.map((x) => x.p);
  box.innerHTML = '<div class="ps-note">' + (note || 'اختار العميل من اللي موجود') + '</div>' +
    list.map((x, i) => `
      <button type="button" data-ofph="${i}">
        <div class="ps-name">${escapeHtml(x.p.name)}</div>
        <div class="ps-sub"><span>${escapeHtml([x.p.area, x.p.address].filter(Boolean).join(' · ') || 'بدون عنوان')}</span>
        ${x.dist != null ? `<span class="ps-dist">${phFmtDist(x.dist)}</span>` : ''}</div>
      </button>`).join('');
  box.classList.remove('hidden');
  box.querySelectorAll('[data-ofph]').forEach((b) => b.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const ph = ofPickerItems[+b.dataset.ofph];
    if (ph) startOfferOrder(ph);
  }));
}

async function startOfferOrder(ph) {
  const o = extras.current;
  if (!o || !ph) return;
  $('#of-ph-modal').classList.add('hidden');
  $('#offer-modal').classList.add('hidden');
  let lines = [];
  try {
    const r = await api('/api/offers/' + o.id + '/order-lines');
    lines = r.lines || [];
  } catch (e) { toast(e.message); return; }
  if (!lines.length) {
    toast('مش قادر أطلع أصناف من نص العرض — افتح طلب عادي واكتبها');
    await openOrderSheet({ pharmacyId: ph.id });
    return;
  }
  await openOrderSheet({
    pharmacyId: ph.id,
    offer: { id: o.id, title: o.title, lines },
  });
  toast('أصناف العرض اتكتبت في الطلب — راجعها وابعت');
}

document.addEventListener('input', (e) => {
  if (e.target && e.target.id === 'of-ph-name') showOfPhSug();
});

$('#of-order').addEventListener('click', async () => {
  if (!extras.current) return;
  const o = extras.current;
  const inp = $('#of-ph-name');
  const box = $('#of-ph-sug');
  if (inp) inp.value = '';
  if (box) { box.classList.add('hidden'); box.innerHTML = ''; }
  $('#of-ph-modal').classList.remove('hidden');
  setTimeout(() => { if (inp) inp.focus(); }, 120);
});

/* إلغاء الاتفاق: بيتشال تسجيل «اتعمل عليه»، والطلب المرتبط بيفضل زي ما هو */
$('#of-cancel').addEventListener('click', async () => {
  if (!extras.current) return;
  const o = extras.current;
  const ok = confirm('تلغي الاتفاق على العرض ده؟\n\nهيتشال تسجيل «اتعمل عليه» والعرض يرجع «جديد».\nالطلب اللي اتعمل (لو اتعمل) هيفضل موجود في «طلبات اليوم» — تقدر تمسحه من هناك لو عايز.');
  if (!ok) return;
  try {
    const r = await api('/api/offers/' + o.id + '/worked', { method: 'DELETE' });
    toast(r.removed ? 'اتلغى الاتفاق — العرض رجع جديد' : 'مفيش اتفاق يتلغي');
    $('#offer-modal').classList.add('hidden');
    await loadOffers();
  } catch (e) { toast(e.message); }
});

/* ------------------------------- الديلات ------------------------------- */
function resetDeals() {
  extras.deals = [];
  $('#deal-item').value = '';
  $('#deal-qty').value = '1';
  $('#deal-price').value = '';
  $('#deal-result').value = 'agreed';
  renderDeals();
}

function renderDeals() {
  const list = $('#deal-list');
  if (!list) return;
  if (!extras.deals.length) {
    list.innerHTML = '';
    return;
  }
  list.innerHTML = extras.deals.map((d, i) => `
    <li>
      <div class="v-main">
        <div class="v-name">${escapeHtml(d.name)} <span class="chip ${d.result === 'agreed' ? 'sent' : 'review'}">${d.result === 'agreed' ? 'موافق' : 'رافض'}</span></div>
        <div class="v-note">${d.qty} × ${d.price == null ? 'بدون سعر' : d.price + ' ج.م'}</div>
      </div>
      <button class="oi-del" data-deal-del="${i}">حذف</button>
    </li>`).join('');
  list.querySelectorAll('[data-deal-del]').forEach((b) => b.addEventListener('click', () => {
    extras.deals.splice(+b.dataset.dealDel, 1);
    renderDeals();
  }));
}

let dealSearchTimer = null;
$('#deal-item').addEventListener('input', () => {
  clearTimeout(dealSearchTimer);
  const term = $('#deal-item').value.trim();
  const box = $('#deal-suggest');
  if (term.length < 2) { box.classList.add('hidden'); return; }
  dealSearchTimer = setTimeout(async () => {
    try {
      const r = await api('/api/items?q=' + encodeURIComponent(term) + '&limit=8');
      extras.dealResults = r.items;
      $('#deal-items').innerHTML = r.items.map((it) => `<option value="${escapeHtml(it.name)}"></option>`).join('');
      if (!r.items.length) {
        box.innerHTML = '<li class="free-add"><div><b>مفيش صنف بالاسم ده</b><span class="small muted">هيتسجل زي ما كتبته</span></div></li>';
        box.classList.remove('hidden');
        return;
      }
      box.innerHTML = r.items.map((it) => `<li data-deal-pick="${it.id}">
          <div><b>${escapeHtml(it.name)}</b><span class="small muted">${escapeHtml(it.code)} · ${escapeHtml(it.unit)}</span></div>
        </li>`).join('');
      box.classList.remove('hidden');
      box.querySelectorAll('[data-deal-pick]').forEach((li) => li.addEventListener('click', () => {
        const it = r.items.find((x) => x.id === li.dataset.dealPick);
        if (!it) return;
        $('#deal-item').value = it.name;
        extras.dealResults = [it];
        if ($('#deal-price').value === '' && it.price != null) $('#deal-price').value = it.price;
        box.classList.add('hidden');
      }));
      const exact = r.items.find((it) => it.name === term);
      if (exact && $('#deal-price').value === '' && exact.price != null) $('#deal-price').value = exact.price;
    } catch (e) { /* تجاهل */ }
  }, 250);
});
document.addEventListener('click', (e) => {
  const box = document.querySelector('#deal-suggest');
  if (!box) return;
  if (!e.target.closest('#deal-item') && !e.target.closest('#deal-suggest')) box.classList.add('hidden');
});

$('#deal-add').addEventListener('click', () => {
  const name = $('#deal-item').value.trim();
  if (!name) return toast('اكتب اسم الصنف');
  const qty = Number(String($('#deal-qty').value).replace(/[^\d.]/g, '')) || 1;
  const priceRaw = String($('#deal-price').value).replace(/[^\d.]/g, '');
  const match = (extras.dealResults || []).find((it) => it.name === name) || null;
  extras.deals.push({
    item_id: match ? match.id : null,
    name,
    unit: match ? match.unit : 'قطعة',
    qty,
    price: priceRaw === '' ? null : Math.round(Number(priceRaw) * 100) / 100,
    result: $('#deal-result').value,
  });
  $('#deal-item').value = '';
  $('#deal-qty').value = '1';
  $('#deal-price').value = '';
  renderDeals();
  toast('اتضاف الديل');
});

/** يبعت الديلات المعلقة على زيارة معينة */
async function flushDeals(visitId, pharmacyId) {
  if (!extras.deals.length) return 0;
  const phId = pharmacyId || ($('#visit-pharmacy') ? $('#visit-pharmacy').value : null);
  let done = 0;
  for (const d of extras.deals) {
    try {
      await api('/api/deals', {
        method: 'POST',
        body: {
          visit_id: visitId, pharmacy_id: phId,
          item_id: d.item_id, name: d.name, unit: d.unit,
          qty: d.qty, price: d.price, result: d.result,
        },
      });
      done++;
    } catch (e) { toast('الديل ماحصلش: ' + e.message); }
  }
  extras.deals = [];
  renderDeals();
  return done;
}

/* --------------------------- تسجيل المسار --------------------------- */
/* التتبع الحقيقي بقى في خدمة نيتف جوه الـAPK (TrackService) عشان يفضل شغال
   والتطبيق في الخلفية أو الشاشة مقفولة. الصفحة هنا بتدير الشيفت، بتوصل
   التوكن للنيتف، وبتوري للمندوب الحالة الحقيقية بدل ما تدّعي إن المسار شغال.
   لو اتفتحت من متصفح عادي (من غير APK) بيفضل التتبع بالـJS زي الأول. */

const track = {
  native: !!(window.AndroidApp && typeof window.AndroidApp.setShift === 'function'),
  intervalMin: 2,
  count: 0,
  status: null,
  lastShiftFlag: null,
  timer: null,
  warned: false,
  overlayWanted: false,
  pollTimer: null,
};

function trackBadge(text) {
  const el = $('#track-note');
  if (!el) return;
  el.classList.toggle('hidden', !text);
  el.textContent = text || '';
}

function nativeStatus() {
  if (!track.native) return null;
  try { return JSON.parse(window.AndroidApp.locationStatus() || '{}'); } catch (e) { return null; }
}

/** «كل دقيقتين» مش «كل 2 دقيقة» */
function everyLabel(n) {
  if (n === 1) return 'كل دقيقة';
  if (n === 2) return 'كل دقيقتين';
  return `كل ${n} دقيقة`;
}

/** الشارة بتقول الحقيقة: بيشتغل؟ واقف؟ ولا الإذن مرفوض؟ */
function paintTrackNote() {
  const on = !!(state.shift && state.shift.active);
  if (!on) { trackBadge('التتبع واقف — ابدأ الشيفت'); return; }
  const st = track.native ? (track.status || nativeStatus()) : null;
  if (track.native && st) {
    if (!st.fine) { trackBadge('مفيش إذن موقع — المسار مش بيتسجل'); return; }
    if (!st.background) { trackBadge('المسار بيتسجل بس وانت فاتح التطبيق — فعّل «الموقع دايمًا»'); return; }
    const q = st.queued ? ` · ${st.queued} نقطة مستنية الإرسال` : '';
    trackBadge(`بيتسجل مسارك ${everyLabel(track.intervalMin)}${q} · ${track.count} نقطة النهاردة`);
    return;
  }
  trackBadge(`بيتسجل مسارك ${everyLabel(track.intervalMin)} · ${track.count} نقطة النهاردة`);
}

/** تنبيه واضح لو إذن «الموقع دايمًا» مرفوض — المسار هيبقى ناقص */
function showPermBanner(show) {
  let el = document.getElementById('bg-perm-banner');
  if (!show) { if (el) el.classList.add('hidden'); return; }
  if (!el) {
    el = document.createElement('div');
    el.id = 'bg-perm-banner';
    el.className = 'geo-banner';
    el.style.margin = '8px 0';
    el.innerHTML = '<span>عشان المسار يتسجل والتطبيق في الخلفية، لازم إذن الموقع يبقى «السماح دائمًا».</span>'
      + '<button type="button" id="bg-perm-btn">اسمح</button>';
    const host = document.querySelector('.rh-content') || document.body;
    host.insertBefore(el, host.firstChild);
    const btn = el.querySelector('#bg-perm-btn');
    if (btn) btn.addEventListener('click', () => {
      try { window.AndroidApp.requestBackgroundLocation(); } catch (e) { /* تجاهل */ }
    });
  }
  el.classList.remove('hidden');
}

/** مزامنة النيتف: التوكن + حالة الشيفت + الـinterval */
function syncNative() {
  const on = !!(state.shift && state.shift.active);
  if (!track.native) {
    if (on) startTrackLoop(); else stopTrackLoop();
    paintTrackNote();
    return;
  }
  try {
    if (state.token) window.AndroidApp.setAuth(state.token, location.origin);
    window.AndroidApp.setShift(on, track.intervalMin);
  } catch (e) { /* تجاهل */ }
  track.status = nativeStatus();
  if (on && track.status && track.status.background === false) showPermBanner(true);
  else showPermBanner(false);
  paintTrackNote();
}

/** زرار «بدء الشيفت» — الشيفت مش بيفتح لوحده بأول زيارة خلاص */
function ensureShiftStartBtn() {
  let btn = document.getElementById('shift-start-btn');
  if (btn) return btn;
  const end = document.getElementById('shift-end-btn');
  if (!end || !end.parentNode) return null;
  btn = document.createElement('button');
  btn.id = 'shift-start-btn';
  btn.type = 'button';
  btn.className = 'rh-endbtn';
  btn.style.background = 'rgba(255,255,255,.92)';
  btn.style.color = '#0A3F49';
  btn.textContent = 'بدء الشيفت';
  btn.addEventListener('click', onStartShiftClick);
  end.parentNode.insertBefore(btn, end);
  return btn;
}

function paintShiftButtons() {
  const on = !!(state.shift && state.shift.active);
  const start = ensureShiftStartBtn();
  if (start) start.classList.toggle('hidden', on);
  const end = document.getElementById('shift-end-btn');
  if (end) end.classList.toggle('hidden', !on);
}

async function onStartShiftClick() {
  const btn = document.getElementById('shift-start-btn');
  if (btn) btn.disabled = true;
  try {
    const r = await api('/api/shift/start', { method: 'POST' });
    state.shift = r.shift;
    track.intervalMin = r.interval_min || track.intervalMin;
    track.lastShiftFlag = true;
    paintShift();
    syncNative();
    toast('الشيفت بدأ — المسار بيتسجل');
    await refreshTrackCount();
  } catch (e) {
    toast(e.message || 'الشيفت مابدأش — جرب تاني');
  } finally {
    if (btn) btn.disabled = false;
  }
}

/** نقطة ربط للواجهة: أي كود بيغيّر حالة الشيفت ينادي window.paintTrackUI() */
window.paintTrackUI = function () {
  paintShiftButtons();
  paintTrackNote();
};

/** بنلفّ paintShift بتاع app.js عشان أزرار الشيفت والشارة يفضلوا مظبوطين */
const _paintShift = paintShift;
paintShift = function () {
  _paintShift();
  const on = !!(state.shift && state.shift.active);
  paintShiftButtons();
  if (track.lastShiftFlag !== on) { track.lastShiftFlag = on; syncNative(); }
  paintTrackNote();
};

async function refreshTrackCount() {
  try {
    const r = await api('/api/shift/state');
    if (r.shift) state.shift = r.shift;
    if (r.interval_min) track.intervalMin = r.interval_min;
    if (typeof r.points_today === 'number') track.count = r.points_today;
    track.status = nativeStatus();
    paintTrackNote();
    paintShiftButtons();
  } catch (e) { /* تجاهل */ }
}

/* ---------- تتبع بالـJS (للمتصفح العادي بس — من غير APK) ---------- */
async function trackTick() {
  if (!state.shift || !state.shift.active) return;
  if (track.native) return; // النيتف هو اللي بيسجل — مفيش تسجيل مزدوج
  const nowMs = Date.now();
  const due = track.intervalMin * 60000;
  if (nowMs - track.lastTickAt < due - 5000) return;
  const pos = await ensurePosition(false).catch(() => null);
  if (!pos) return;
  try {
    const r = await api('/api/track', {
      method: 'POST',
      body: { lat: pos.lat, lng: pos.lng, accuracy: state.accuracy, ts: new Date().toISOString(), source: 'web' },
    });
    track.lastTickAt = nowMs;
    track.count = r.points || track.count + 1;
    paintTrackNote();
  } catch (e) { /* النقطة هتتبعت في الدورة اللي بعدها */ }
}

function startTrackLoop() {
  if (track.timer) return;
  track.timer = setInterval(trackTick, 20000);
  trackTick();
}

function stopTrackLoop() {
  if (track.timer) { clearInterval(track.timer); track.timer = null; }
}

async function initTrackSettings() {
  try {
    const r = await api('/api/settings');
    track.intervalMin = (r.track && r.track.interval_min) || r.settings.track_interval_min || 2;
    state.settings = r.settings || null; // منها دايرة العميل (geofence_m)
  } catch (e) { /* تجاهل */ }
  maybeOverlayBanner();
  paintTrackNote();
}

/* ---------- تنبيه إذن «العرض فوق التطبيقات» + بادج على جرس الإشعارات ---------- */
const OVERLAY_DISMISSED_KEY = 'rv_overlay_dismissed';

function overlayDismissed() {
  try { return localStorage.getItem(OVERLAY_DISMISSED_KEY) === '1'; } catch (e) { return false; }
}

function overlayGranted() {
  if (!track.native) return true;
  try { return !!window.AndroidApp.hasOverlay(); } catch (e) { return false; }
}

/** نقطة حمرا على جرس الإشعارات طول ما التنبيه شغال */
function overlayBadge(show) {
  const bell = document.getElementById('rh-bell');
  if (!bell) return;
  let dot = document.getElementById('rh-overlay-dot');
  if (!show) { if (dot) dot.remove(); return; }
  if (!dot) {
    bell.style.position = 'relative';
    dot = document.createElement('span');
    dot.id = 'rh-overlay-dot';
    dot.style.cssText = 'position:absolute;top:1px;left:1px;width:9px;height:9px;border-radius:50%;'
      + 'background:#d92d20;box-shadow:0 0 0 2px rgba(255,255,255,.95)';
    bell.appendChild(dot);
  }
}

function hideOverlayBanner() {
  const el = document.getElementById('overlay-banner');
  if (el) el.remove();
}

/** التنبيه بيفضل ظاهر لحد ما الإذن يتفعّل أو المندوب يلغي (وساعتها ميتكررش) */
function maybeOverlayBanner() {
  if (!track.native) { hideOverlayBanner(); overlayBadge(false); return; }
  if (overlayGranted() || overlayDismissed()) { hideOverlayBanner(); overlayBadge(false); return; }
  overlayBadge(true);
  if (document.getElementById('overlay-banner')) return;
  const el = document.createElement('div');
  el.id = 'overlay-banner';
  el.className = 'geo-banner';
  el.style.margin = '8px 0';
  el.style.alignItems = 'center';
  el.innerHTML = '<span style="flex:1">فعّل إذن «العرض فوق التطبيقات» عشان شاشة «وصلت للعميل» تظهرلك فوق أي تطبيق وانت شغال.</span>'
    + '<button type="button" id="overlay-allow">اسمح</button>'
    + '<button type="button" id="overlay-cancel" style="background:transparent;border:0;color:#5E7376;font-weight:700">إلغاء</button>';
  const host = document.querySelector('.rh-content') || document.body;
  host.insertBefore(el, host.firstChild);
  const allow = el.querySelector('#overlay-allow');
  const cancel = el.querySelector('#overlay-cancel');
  if (allow) allow.addEventListener('click', () => {
    try { window.AndroidApp.requestOverlayPermission(); } catch (e) { /* تجاهل */ }
  });
  if (cancel) cancel.addEventListener('click', () => {
    try { localStorage.setItem(OVERLAY_DISMISSED_KEY, '1'); } catch (e) { /* تجاهل */ }
    hideOverlayBanner();
    overlayBadge(false);
  });
}

// أول ما المندوب يرجع للتطبيق: نشيك لو الإذن اتفعّل، ونشيل التنبيه والبادج لوحدهما
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) maybeOverlayBanner();
});
window.addEventListener('focus', () => maybeOverlayBanner());

/** جاي من إشعار «أنت عند صيدلية X»؟ نفتح تأكيد الزيارة لنفس العميل */
async function openArrivalVisit() {
  let id = null;
  try { id = new URLSearchParams(location.search).get('arrival'); } catch (e) { id = null; }
  if (!id) return;
  try {
    if (!state.pharmacies || !state.pharmacies.length) await loadPharmacies();
    if (typeof openVisitModal === 'function') await openVisitModal(id);
    const clean = location.pathname + location.hash;
    try { history.replaceState(null, '', clean); } catch (e) { /* تجاهل */ }
  } catch (e) { /* لو فشل يفضل الشغل العادي */ }
}

/* تشغيل عند الدخول */
const _enterAppTrack = enterApp;
enterApp = async function () {
  await _enterAppTrack();
  await Promise.all([loadOffers(), initTrackSettings()]);
  track.status = nativeStatus();
  syncNative();
  refreshTrackCount();
  openArrivalVisit();
  if (track.pollTimer) clearInterval(track.pollTimer);
  track.pollTimer = setInterval(() => {
    if (state.shift && state.shift.active) refreshTrackCount();
  }, 60000);
};

resetDeals();

/* ---------------------------- إشعارات الفرع ---------------------------- */
let notifTimer = null;

async function loadNotifications() {
  try {
    const r = await api('/api/notifications');
    const list = $('#notif-list');
    if (!list) return;
    $('#notif-count').textContent = String(r.unseen || 0);
    if (!r.notifications.length) {
      list.innerHTML = '<li class="empty">مفيش إشعارات من الفرع</li>';
      return;
    }
    list.innerHTML = r.notifications.slice(0, 8).map((n) => {
      // إشعار فرع مكتوب من المشرف
      if (n.kind === 'announcement') {
        return `<li data-notif="${n.id}" class="ann">
          <span class="v-time">${n.time}</span>
          <div class="v-main">
            <div class="v-name">إشعار من الفرع <span class="small muted">· ${escapeHtml(n.by_name || '')}</span></div>
            <div class="v-note">${escapeHtml(n.text || '')}</div>
          </div>
          ${n.seen ? '' : '<span class="tag wait">جديد</span>'}
        </li>`;
      }
      return `<li data-notif="${n.id}">
        <span class="v-time">${n.time}</span>
        <div class="v-main">
          <div class="v-name">${escapeHtml(n.pharmacy_name)} — ${escapeHtml(n.item_name)}</div>
          <div class="v-note">${escapeHtml(n.kind_label)}${n.note ? ' · ' + escapeHtml(n.note) : ''}${n.seen ? '' : ' · جديد'}</div>
        </div>
        ${n.seen ? '' : '<span class="tag wait">جديد</span>'}
      </li>`;
    }).join('');
    list.querySelectorAll('[data-notif]').forEach((li) => li.addEventListener('click', async () => {
      try { await api('/api/notifications/seen', { method: 'POST', body: { ids: [li.dataset.notif] } }); } catch (e) {}
      loadNotifications();
    }));
  } catch (e) { /* تجاهل */ }
}

const _enterApp2 = enterApp;
let announcedOnce = false;
enterApp = async function () {
  await _enterApp2();
  await loadNotifications();
  // أول ما يفتح البرنامج: يقوله عندك إشعارات فرع جديدة
  if (!announcedOnce) {
    announcedOnce = true;
    setTimeout(async () => {
      try {
        const r = await api('/api/notifications');
        const fresh = (r.notifications || []).filter((n) => !n.seen);
        if (fresh.length) {
          const first = fresh[0];
          const msg = first.kind === 'announcement'
            ? `عندك ${fresh.length} إشعار جديد من الفرع: ${String(first.text || '').slice(0, 60)}`
            : `عندك ${fresh.length} إشعار جديد من الفرع`;
          toast(msg, 6000);
        }
      } catch (e) { /* تجاهل */ }
    }, 1200);
  }
  if (!notifTimer) notifTimer = setInterval(loadNotifications, 60000);
  if (typeof restoreLocalDraft === 'function') setTimeout(restoreLocalDraft, 400);
};

/* ------------------------ شاشات الرئيسية (لوحة أزرار) ------------------------ */
function openScreen(name) {
  const el = document.getElementById('screen-' + name);
  if (!el) return;
  document.querySelectorAll('.screen-panel').forEach((p) => p.classList.add('hidden'));
  el.classList.remove('hidden');
  el.scrollTop = 0;
  if (name === 'pharmacies') { loadPharmacies(); drawPharmacies(); }
  if (name === 'notifs') loadNotifications();
  if (name === 'offers') loadOffers();
  if (name === 'orders') loadOrders();
  if (name === 'visits') loadVisits();
}

function closeScreens() {
  document.querySelectorAll('.screen-panel').forEach((p) => p.classList.add('hidden'));
}

document.querySelectorAll('[data-screen]').forEach((b) => {
  b.addEventListener('click', () => openScreen(b.dataset.screen));
});
document.querySelectorAll('[data-screen-close]').forEach((b) => b.addEventListener('click', closeScreens));

/** عدّادات الأزرار بتتحدث من نفس أرقام الشاشات */
function syncTiles() {
  const map = { visits: '#visit-count', orders: '#order-count', notifs: '#notif-count', offers: '#offer-count', pharmacies: '#ph-count' };
  for (const [tile, pill] of Object.entries(map)) {
    const t = document.getElementById('tile-' + tile);
    const p = document.querySelector(pill);
    if (t && p) t.textContent = p.textContent;
  }
  // بلاطة الإشعارات تختفي لو مفيش إشعارات
  const nb = document.querySelector('[data-screen="notifs"]');
  const nc = document.getElementById('notif-count');
  if (nb && nc) nb.style.display = Number(nc.textContent || 0) > 0 ? '' : 'none';
}
setInterval(syncTiles, 1200);

/* ------------------------ الإملاء الصوتي ------------------------
   المسار الافتراضي: Web Speech API (ar-EG) — مجاني وبيدعم العربية في كروم.
   مسار خدمة خارجية (Whisper API) جاهز تحت بس متعطّل: غيّر STT.engine لـ 'external'
   وفعّل STT.external.enabled بعد ما تحط مفتاح الخدمة على السيرفر. الواجهة واحدة للمسارين. */
const STT = {
  engine: 'web-speech', // 'web-speech' | 'external'
  external: {
    enabled: false,
    endpoint: '/api/stt', // لازم يرجّع { text: '...' }
    model: 'whisper-1',
    language: 'ar',
  },
};

/** يرفع الصوت المسجّل لخدمة تحويل خارجية (Whisper) — مستخدم بس لو المسار اتفعّل */
async function transcribeExternal(blob) {
  if (!STT.external.enabled) throw new Error('التحويل الخارجي متعطّل');
  const fd = new FormData();
  fd.append('file', blob, 'note.webm');
  fd.append('model', STT.external.model);
  fd.append('language', STT.external.language);
  const res = await fetch(STT.external.endpoint, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + (localStorage.getItem('rv_token') || '') },
    body: fd,
  });
  if (!res.ok) throw new Error('خدمة التحويل الخارجية مردّتش');
  const j = await res.json();
  return String(j.text || '');
}

/** تسجيل صوتي بسيط لما المسار الخارجي يتفعّل */
function startExternalDictation(box, done) {
  if (!navigator.mediaDevices || !window.MediaRecorder) return toast('المتصفح مش بيدعم التسجيل');
  navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
    const chunks = [];
    const rec = new MediaRecorder(stream);
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      try {
        const text = await transcribeExternal(new Blob(chunks, { type: 'audio/webm' }));
        if (text) { box.value = (box.value ? box.value + ' ' : '') + text; done(text); }
        else toast('مفيش كلام اتسمع');
      } catch (e) { toast(e.message); }
    };
    rec.start();
    toast('بيسجل… دوس تاني عشان يوقف ويحوّل');
    window.__sttStop = () => rec.stop();
  }).catch(() => toast('لازم تسمح بالمايك للموقع'));
}

/* ------------------------ الإملاء الصوتي (Web Speech API) ------------------------ */
const speech = {
  rec: null,
  listening: false,
  base: '',
  supported: !!(window.SpeechRecognition || window.webkitSpeechRecognition),
};

function initSpeech() {
  const btn = $('#ord-mic');
  const note = $('#ord-mic-note');
  if (!btn || !note) return;
  if (btn.dataset.speechReady === '1') return;
  btn.dataset.speechReady = '1';

  if (!speech.supported) {
    btn.disabled = true;
    note.textContent = 'استخدم مايك الكيبورد';
    note.classList.add('soon-hint');
    return;
  }

  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const rec = new Rec();
  rec.lang = 'ar-EG';
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  speech.rec = rec;

  const hint = document.querySelector('.voice-text .small');
  if (hint) hint.textContent = 'دوس على المايك واتكلم، أو استخدم مايك الكيبورد جوه المربع';

  const setState = (on) => {
    speech.listening = on;
    btn.classList.toggle('listening', on);
    note.textContent = on ? 'بيسمع… اتكلم' : 'اضغط واتكلم';
    note.classList.remove('soon-hint');
    note.classList.toggle('listening-chip', on);
  };

  rec.onstart = () => setState(true);
  rec.onresult = (e) => {
    let finalText = '';
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const chunk = e.results[i][0].transcript;
      if (e.results[i].isFinal) finalText += chunk + ' ';
      else interim += chunk;
    }
    if (finalText) speech.base = (speech.base ? speech.base + ' ' : '') + finalText.trim();
    const box = $('#ord-speech');
    box.value = (speech.base + (interim ? ' ' + interim : '')).trim();
  };
  rec.onerror = (e) => {
    const msgs = {
      'not-allowed': 'لازم تسمح بالمايك للموقع',
      'no-speech': 'مسعتش حاجة — جرّب تاني',
      'audio-capture': 'مفيش مايك متاح',
      network: 'التحويل محتاج إنترنت — استخدم مايك الكيبورد',
    };
    toast(msgs[e.error] || 'الميك مش شغال — استخدم مايك الكيبورد');
    setState(false);
  };
  rec.onend = () => setState(false);

  btn.disabled = false;
  btn.addEventListener('click', () => {
    const box = $('#ord-speech');
    if (STT.engine === 'external' && STT.external.enabled) {
      if (window.__sttStop) { window.__sttStop(); window.__sttStop = null; return; }
      return startExternalDictation(box, () => toast('اتحوّل النص ✓'));
    }
    if (speech.listening) { rec.stop(); return; }
    speech.base = box.value.trim();
    try { rec.start(); } catch (e) { toast('الميك مشتغلش — جرّب تاني'); }
  });
  setState(false);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initSpeech);
else initSpeech();

/* ------------------ اسم العميل الحر + تحذير التشابه ------------------ */
function normName(s) {
  return String(s || '')
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ').trim();
}

function similarPharmacy(name) {
  const n = normName(name);
  if (n.length < 3) return null;
  let best = null;
  for (const p of state.pharmacies) {
    const pn = normName(p.name);
    if (pn === n) continue;
    if (pn.includes(n) || n.includes(pn)) return p;
    const d = Math.abs(pn.length - n.length);
    let same = 0;
    for (let i = 0; i < Math.min(pn.length, n.length); i++) if (pn[i] === n[i]) same++;
    if (same / Math.max(pn.length, n.length) > 0.75 && d <= 4) best = p;
  }
  return best;
}

function syncVisitPharmacy() {
  const input = $('#visit-pharmacy-name');
  const warn = $('#visit-ph-warn');
  if (!input || !warn) return;
  const name = input.value.trim();
  const exact = state.pharmacies.find((p) => normName(p.name) === normName(name));
  $('#visit-pharmacy').value = exact ? exact.id : '';
  if (typeof syncCodingGate === 'function') syncCodingGate();
  if (!name) { warn.classList.add('hidden'); return; }
  if (exact) { warn.classList.add('hidden'); return; }
  const near = similarPharmacy(name);
  if (near) {
    warn.classList.remove('hidden');
    warn.innerHTML = `<div>الاسم قريب من <b>${escapeHtml(near.name)}</b> — هو نفسه ولا عميل جديدة؟</div>
      <div class="warn-actions">
        <button class="btn ghost small" id="use-near" type="button">هو نفسه — استخدم ${escapeHtml(near.name)}</button>
        <button class="btn ghost small" id="add-new" type="button">لأ، عميل جديدة</button>
      </div>`;
    const b = $('#use-near');
    if (b) b.addEventListener('click', () => {
      input.value = near.name;
      $('#visit-pharmacy').value = near.id;
      warn.classList.add('hidden');
      if (typeof syncCodingGate === 'function') syncCodingGate();
    });
    const nb = $('#add-new');
    if (nb) nb.addEventListener('click', () => {
      $('#visit-pharmacy').value = '';
      warn.classList.add('hidden');
      toast('هتتضاف كعميل جديدة مع حفظ الزيارة');
    });
  } else {
    warn.classList.remove('hidden');
    warn.innerHTML = 'العميل دي مش في القايمة — هتتضاف كعميل جديدة «بانتظار الاعتماد» مع حفظ الزيارة.';
  }
}

const _openVisit = openVisitModal;
openVisitModal = async function (id) {
  await _openVisit(id);
  syncVisitPharmacy();
};

document.addEventListener('input', (e) => {
  if (e.target && e.target.id === 'visit-pharmacy-name') syncVisitPharmacy();
});
document.addEventListener('focusin', (e) => {
  if (e.target && e.target.id === 'visit-pharmacy-name') e.target.select();
});

/* ------------------------------ مودال الديل ------------------------------ */
function openDealModal() {
  const visitName = $('#visit-pharmacy-name') ? $('#visit-pharmacy-name').value.trim() : '';
  if (!visitName) { toast('اكتب اسم العميل الأول'); return; }
  $('#deal-modal').classList.remove('hidden');
  $('#deal-speech').value = '';
  $('#deal-item').value = '';
  $('#deal-qty').value = '1';
  $('#deal-price').value = '';
  $('#deal-result').value = 'agreed';
  if (typeof initDealSpeech === 'function') initDealSpeech();
}

if ($('#deal-open')) $('#deal-open').addEventListener('click', openDealModal);
$('#deal-done').addEventListener('click', () => $('#deal-modal').classList.add('hidden'));

function updateDealCount() {
  const c = $('#deal-count');
  if (c) c.textContent = String(extras.deals.length);
}
const _renderDeals = renderDeals;
renderDeals = function () { _renderDeals(); updateDealCount(); };

/* ------------------------ إملاء الديل (نفس Web Speech) ------------------------ */
function initDealSpeech() {
  const btn = $('#deal-mic');
  const note = $('#deal-mic-note');
  if (!btn || !note || btn.dataset.ready === '1') return;
  btn.dataset.ready = '1';
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Rec) {
    note.textContent = 'استخدم مايك الكيبورد';
    note.classList.add('soon-hint');
    return;
  }
  const rec = new Rec();
  rec.lang = 'ar-EG';
  rec.continuous = true;
  rec.interimResults = true;
  let base = '';
  const setState = (on) => {
    btn.classList.toggle('listening', on);
    note.textContent = on ? 'بيسمع… اتكلم' : 'اضغط واتكلم';
    note.classList.remove('soon-hint');
    note.classList.toggle('listening-chip', on);
  };
  rec.onstart = () => setState(true);
  rec.onresult = (e) => {
    let fin = '';
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const chunk = e.results[i][0].transcript;
      if (e.results[i].isFinal) fin += chunk + ' ';
      else interim += chunk;
    }
    if (fin) base = (base ? base + ' ' : '') + fin.trim();
    $('#deal-speech').value = (base + (interim ? ' ' + interim : '')).trim();
  };
  rec.onerror = () => setState(false);
  rec.onend = () => setState(false);
  btn.disabled = false;
  btn.addEventListener('click', () => {
    if (btn.classList.contains('listening')) { rec.stop(); return; }
    base = $('#deal-speech').value.trim();
    try { rec.start(); } catch (e) { toast('الميك مشتغلش — جرّب تاني'); }
  });
  setState(false);
}

$('#deal-parse').addEventListener('click', async () => {
  const text = $('#deal-speech').value.trim();
  if (!text) return toast('اتكلم أو اكتب الديل الأول');
  const btn = $('#deal-parse');
  btn.disabled = true;
  try {
    const r = await api('/api/deals/parse', { method: 'POST', body: { text } });
    $('#deal-item').value = r.name || '';
    $('#deal-qty').value = String(r.qty || 1);
    $('#deal-price').value = r.price != null ? String(r.price) : '';
    extras.dealResults = r.item_id
      ? [{ id: r.item_id, name: r.name, unit: r.unit }]
      : (r.suggestions || []).map((s) => ({ id: s.id, name: s.name, unit: s.unit }));
    toast(r.needs_review ? 'الصنف مش متأكد منه — راجعه' : 'اتقرأ الصنف والكمية والسعر ✓');
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; }
});

/* ------------------ أوتوكومبليت اسم العميل في شاشة الزيارة ------------------ */
function phDistM(a, b) {
  if (!a || !b || a.lat == null || b.lat == null) return null;
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(s)));
}

function phFmtDist(m) {
  if (m == null) return '';
  return m >= 1000 ? (m / 1000).toFixed(1) + ' كم' : m + ' م';
}

function phSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i].concat(new Array(b.length).fill(0)));
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }
  return 1 - dp[a.length][b.length] / Math.max(a.length, b.length);
}

let phSugItems = [];
let phSugIdx = -1;

function hidePhSug() {
  const box = $('#visit-ph-sug');
  if (box) box.classList.add('hidden');
  phSugItems = [];
  phSugIdx = -1;
}

/** يقترح عملاء: أقرب ٥ جغرافيًا + الأسماء المطابقة جزئيًا، مرتبة بالتشابه */
function showPhSug() {
  const input = $('#visit-pharmacy-name');
  const box = $('#visit-ph-sug');
  if (!input || !box) return;
  const typed = input.value.trim();
  if (typed.length < 2) { hidePhSug(); return; }
  const n = normName(typed);
  const pos = state.pos;
  const all = (state.pharmacies || []);
  const scored = all.map((p) => {
    const pn = normName(p.name);
    const contains = pn.includes(n) || n.includes(pn);
    const sim = phSimilarity(n, pn);
    return { p, contains, sim, dist: phDistM(pos, p) };
  }).filter((x) => x.contains || x.sim >= 0.55);

  if (!scored.length) {
    box.innerHTML = '<div class="ps-empty">مفيش عميل بالاسم ده — تقدر تكتبها كعميل جديدة</div>';
    box.classList.remove('hidden');
    phSugItems = [];
    return;
  }

  // الاقتراحات من المنطقة اللي المندوب واقف فيها بس (٣ كم)، وأقربهم الأول
  const NEAR_M = 3000;
  const withDist = scored.filter((x) => x.dist != null);
  const near = withDist.filter((x) => x.dist <= NEAR_M).sort((a, b) => a.dist - b.dist);
  let list;
  let note = '';
  if (pos && near.length) {
    list = near.slice(0, 8);
  } else {
    list = scored
      .slice()
      .sort((a, b) => (b.sim - a.sim) || ((a.dist ?? 1e9) - (b.dist ?? 1e9)))
      .slice(0, 8);
    note = pos
      ? 'مفيش عملاء قريبين منك (٣ كم) — بدور في كل العملاء'
      : 'الموقع مش متاح دلوقتي — بدور في كل العملاء';
  }

  phSugItems = list.map((x) => x.p);
  phSugIdx = 0;
  box.innerHTML = (note ? `<div class="ps-note">${note}</div>` : '') + list.map((x, i) => `
    <button type="button" class="${i === 0 ? 'on' : ''}" data-psug="${i}">
      <div class="ps-name">${escapeHtml(x.p.name)}${x.p.status === 'pending' ? '<span class="ps-wait">بانتظار الاعتماد</span>' : ''}</div>
      <div class="ps-sub">
        <span>${escapeHtml([x.p.area, x.p.address].filter(Boolean).join(' · ') || 'بدون عنوان')}</span>
        ${x.dist != null ? `<span class="ps-dist">${phFmtDist(x.dist)}</span>` : ''}
      </div>
    </button>`).join('');
  box.classList.remove('hidden');
  box.querySelectorAll('[data-psug]').forEach((b) => b.addEventListener('mousedown', (e) => {
    e.preventDefault();
    pickPhSug(+b.dataset.psug);
  }));
}

/* اقتراحات العملاء الموجودة وأنت بتكتب اسمها في «إضافة عميل»
   (نفس منطق ٣ كم: الأقرب الأول، ولو مفيش قريب بيدور في الكل ويقول كده) */
function suggestPharmacies(typed) {
  const n = normName(typed);
  const pos = state.pos;
  const all = (state.pharmacies || []);
  const scored = all.map((p) => {
    const pn = normName(p.name);
    const contains = pn.includes(n) || n.includes(pn);
    const sim = phSimilarity(n, pn);
    return { p, contains, sim, dist: phDistM(pos, p) };
  }).filter((x) => x.contains || x.sim >= 0.55);
  const NEAR_M = 3000;
  const withDist = scored.filter((x) => x.dist != null);
  const near = withDist.filter((x) => x.dist <= NEAR_M).sort((a, b) => a.dist - b.dist);
  let list;
  let note = '';
  if (pos && near.length) {
    list = near.slice(0, 8);
  } else {
    list = scored.slice().sort((a, b) => (b.sim - a.sim) || ((a.dist ?? 1e9) - (b.dist ?? 1e9))).slice(0, 8);
    note = pos ? 'مفيش عملاء قريبة منك (٣ كم) — بدور في كل العملاء' : 'الموقع مش متاح دلوقتي — بدور في كل العملاء';
  }
  return { list, note, any: scored.length > 0 };
}

let addPhSugItems = [];

function hideAddPhSug() {
  const box = $('#add-ph-sug');
  if (box) box.classList.add('hidden');
  addPhSugItems = [];
}

function showAddPhSug() {
  const input = $('#add-name');
  const box = $('#add-ph-sug');
  if (!input || !box) return;
  const typed = input.value.trim();
  if (typed.length < 2) { hideAddPhSug(); return; }
  const { list, note, any } = suggestPharmacies(typed);
  if (!any) { hideAddPhSug(); return; }
  addPhSugItems = list.map((x) => x.p);
  box.innerHTML = '<div class="ps-note">' + (note || 'عملاء موجودة بنفس الاسم — دوس عليها بدل ما تضيفها جديدة') + '</div>' +
    list.map((x, i) => `
      <button type="button" data-addsug="${i}">
        <div class="ps-name">${escapeHtml(x.p.name)}${x.p.status === 'pending' ? '<span class="ps-wait">بانتظار الاعتماد</span>' : ''}</div>
        <div class="ps-sub">
          <span>${escapeHtml([x.p.area, x.p.address].filter(Boolean).join(' · ') || 'بدون عنوان')}</span>
          ${x.dist != null ? `<span class="ps-dist">${phFmtDist(x.dist)}</span>` : ''}
        </div>
      </button>`).join('');
  box.classList.remove('hidden');
  box.querySelectorAll('[data-addsug]').forEach((b) => b.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const p = addPhSugItems[+b.dataset.addsug];
    if (!p) return;
    hideAddPhSug();
    const modal = $('#add-modal');
    if (modal) modal.classList.add('hidden');
    toast('العميل دي موجودة بالفعل: ' + p.name);
    openVisitModal(p.id);
  }));
}

document.addEventListener('input', (e) => {
  if (e.target && e.target.id === 'add-name') showAddPhSug();
});
document.addEventListener('click', (e) => {
  if (e.target && e.target.id !== 'add-name') hideAddPhSug();
});

function pickPhSug(i) {
  const p = phSugItems[i];
  const input = $('#visit-pharmacy-name');
  if (!p || !input) return;
  input.value = p.name;
  $('#visit-pharmacy').value = p.id;
  hidePhSug();
  if (typeof syncCodingGate === 'function') syncCodingGate();
  const warn = $('#visit-ph-warn');
  if (warn) warn.classList.add('hidden');
  toast('اتختارت: ' + p.name);
}

document.addEventListener('input', (e) => {
  if (e.target && e.target.id === 'visit-pharmacy-name') showPhSug();
});

document.addEventListener('keydown', (e) => {
  if (!e.target || e.target.id !== 'visit-pharmacy-name') return;
  const box = $('#visit-ph-sug');
  if (!box || box.classList.contains('hidden') || !phSugItems.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    phSugIdx = (phSugIdx + (e.key === 'ArrowDown' ? 1 : -1) + phSugItems.length) % phSugItems.length;
    box.querySelectorAll('[data-psug]').forEach((b, i) => b.classList.toggle('on', i === phSugIdx));
    box.querySelectorAll('[data-psug]')[phSugIdx].scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    e.preventDefault();
    pickPhSug(phSugIdx < 0 ? 0 : phSugIdx);
  } else if (e.key === 'Escape') {
    hidePhSug();
  }
});

document.addEventListener('focusout', (e) => {
  if (e.target && e.target.id === 'visit-pharmacy-name') setTimeout(hidePhSug, 150);
});


/* ============ تسجيل الخروج + زر الرجوع الكبير تحت ============ */
(function setupChrome() {
  const logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', () => {
      if (confirm('تسجيل الخروج من الحساب؟')) {
        try { logout(); } catch (e) { localStorage.removeItem('rv_token'); location.reload(); }
      }
    });
  }

  const adminLink = document.getElementById('admin-link-btn');
  function syncAdminLink() {
    if (!adminLink) return;
    const role = (window.state && window.state.user && window.state.user.role) || '';
    adminLink.classList.toggle('hidden', !['admin', 'super'].includes(role));
  }

  const bigBack = document.getElementById('big-back');
  function visibleCloseTarget() {
    // آخر شاشة/مودال مفتوح
    const openModals = [...document.querySelectorAll('.modal:not(.hidden)')];
    if (openModals.length) {
      const m = openModals[openModals.length - 1];
      const btn = m.querySelector('[data-close]') || m.querySelector('.close');
      if (btn) return btn;
    }
    const openPanels = [...document.querySelectorAll('.screen-panel:not(.hidden)')];
    if (openPanels.length) {
      const pnl = openPanels[openPanels.length - 1];
      const btn = pnl.querySelector('[data-screen-close]') || pnl.querySelector('.close');
      if (btn) return btn;
    }
    return null;
  }
  function syncBack() {
    if (!bigBack) return;
    const target = visibleCloseTarget();
    bigBack.classList.toggle('hidden', !target);
    document.body.classList.toggle('has-big-back', !!target);
  }
  if (bigBack) {
    bigBack.addEventListener('click', () => {
      const t = visibleCloseTarget();
      if (t) t.click();
    });
  }
  setInterval(() => { syncBack(); syncAdminLink(); }, 400);
  syncBack();
})();
