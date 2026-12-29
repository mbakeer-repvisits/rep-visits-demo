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
  list.innerHTML = extras.offers.map((o) => `
    <li data-offer="${o.id}">
      <span class="of-dot ${o.worked ? 'done' : ''}"></span>
      <div class="v-main">
        <div class="v-name">${escapeHtml(o.title)}</div>
        <div class="v-note">${o.source === 'notification' ? 'إشعار' : 'رسالة'} · ${o.time}${o.worked ? ' · اتعمل عليه ✓' : ''}</div>
      </div>
      ${o.worked ? '<span class="tag ok">تم</span>' : '<span class="tag wait">جديد</span>'}
    </li>`).join('');
  list.querySelectorAll('[data-offer]').forEach((li) => li.addEventListener('click', () => openOffer(li.dataset.offer)));
}

function openOffer(id) {
  const o = extras.offers.find((x) => x.id === id);
  if (!o) return;
  extras.current = o;
  $('#of-title').textContent = o.title;
  $('#of-body').textContent = o.body || '—';
  $('#of-source').textContent = o.source === 'notification' ? 'إشعار' : 'رسالة';
  $('#of-time').textContent = `${o.date} · ${o.time}`;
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

$('#of-order').addEventListener('click', async () => {
  if (!extras.current) return;
  const o = extras.current;
  $('#offer-modal').classList.add('hidden');
  await openOrderSheet({ pharmacyId: o.pharmacy_id || undefined });
  try {
    await api('/api/offers/' + o.id + '/worked', { method: 'POST', body: { kind: 'order' } });
    await loadOffers();
  } catch (e) { /* تجاهل */ }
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
async function trackTick() {
  if (!state.shift || !state.shift.active) return;
  const nowMs = Date.now();
  const due = extras.trackIntervalMin * 60000;
  if (nowMs - extras.lastTrackAt < due - 5000) return;
  const pos = await ensurePosition(false).catch(() => null);
  if (!pos) return;
  try {
    const r = await api('/api/track', { method: 'POST', body: { lat: pos.lat, lng: pos.lng, accuracy: state.accuracy, ts: new Date().toISOString() } });
    extras.lastTrackAt = nowMs;
    extras.trackCount = r.points || extras.trackCount + 1;
    const badge = $('#track-note');
    if (badge) badge.textContent = `بيتسجل مسارك كل ${r.interval_min} دقيقة · ${extras.trackCount} نقطة النهاردة`;
  } catch (e) { /* تجاهل */ }
}

function startTrackLoop() {
  if (extras.trackTimer) return;
  extras.trackTimer = setInterval(trackTick, 20000);
  trackTick();
}

async function initTrackSettings() {
  try {
    const r = await api('/api/settings');
    extras.trackIntervalMin = r.settings.track_interval_min || 2;
    const badge = $('#track-note');
    if (badge) badge.textContent = `بيتسجل مسارك كل ${extras.trackIntervalMin} دقيقة وقت الشيفت`;
  } catch (e) { /* تجاهل */ }
}

/* تشغيل عند الدخول */
const _enterApp = enterApp;
enterApp = async function () {
  await _enterApp();
  await Promise.all([loadOffers(), initTrackSettings()]);
  startTrackLoop();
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
    list.innerHTML = r.notifications.slice(0, 8).map((n) => `
      <li data-notif="${n.id}">
        <span class="v-time">${n.time}</span>
        <div class="v-main">
          <div class="v-name">${escapeHtml(n.pharmacy_name)} — ${escapeHtml(n.item_name)}</div>
          <div class="v-note">${escapeHtml(n.kind_label)}${n.note ? ' · ' + escapeHtml(n.note) : ''}${n.seen ? '' : ' · جديد'}</div>
        </div>
        ${n.seen ? '' : '<span class="tag wait">جديد</span>'}
      </li>`).join('');
    list.querySelectorAll('[data-notif]').forEach((li) => li.addEventListener('click', async () => {
      try { await api('/api/notifications/seen', { method: 'POST', body: { ids: [li.dataset.notif] } }); } catch (e) {}
      loadNotifications();
    }));
  } catch (e) { /* تجاهل */ }
}

const _enterApp2 = enterApp;
enterApp = async function () {
  await _enterApp2();
  await loadNotifications();
  if (!notifTimer) notifTimer = setInterval(loadNotifications, 60000);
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
}
setInterval(syncTiles, 1200);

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
    if (speech.listening) { rec.stop(); return; }
    speech.base = box.value.trim();
    try { rec.start(); } catch (e) { toast('الميك مشتغلش — جرّب تاني'); }
  });
  setState(false);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initSpeech);
else initSpeech();

/* ------------------ اسم الصيدلية الحر + تحذير التشابه ------------------ */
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
  for (const p of state.pharmacies.filter((x) => x.status === 'approved')) {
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
  const exact = state.pharmacies.find((p) => p.status === 'approved' && normName(p.name) === normName(name));
  $('#visit-pharmacy').value = exact ? exact.id : '';
  if (!name) { warn.classList.add('hidden'); return; }
  if (exact) { warn.classList.add('hidden'); return; }
  const near = similarPharmacy(name);
  if (near) {
    warn.classList.remove('hidden');
    warn.innerHTML = `<div>الاسم قريب من <b>${escapeHtml(near.name)}</b> — هو نفسه ولا صيدلية جديدة؟</div>
      <div class="warn-actions">
        <button class="btn ghost small" id="use-near" type="button">هو نفسه — استخدم ${escapeHtml(near.name)}</button>
        <button class="btn ghost small" id="add-new" type="button">لأ، صيدلية جديدة</button>
      </div>`;
    const b = $('#use-near');
    if (b) b.addEventListener('click', () => {
      input.value = near.name;
      $('#visit-pharmacy').value = near.id;
      warn.classList.add('hidden');
    });
    const nb = $('#add-new');
    if (nb) nb.addEventListener('click', () => {
      $('#visit-pharmacy').value = '';
      warn.classList.add('hidden');
      toast('هتتضاف كصيدلية جديدة مع حفظ الزيارة');
    });
  } else {
    warn.classList.remove('hidden');
    warn.innerHTML = 'الصيدلية دي مش في القايمة — هتتضاف كصيدلية جديدة «بانتظار الاعتماد» مع حفظ الزيارة.';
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
  if (!visitName) { toast('اكتب اسم الصيدلية الأول'); return; }
  $('#deal-modal').classList.remove('hidden');
  $('#deal-speech').value = '';
  $('#deal-item').value = '';
  $('#deal-qty').value = '1';
  $('#deal-price').value = '';
  $('#deal-result').value = 'agreed';
  if (typeof initDealSpeech === 'function') initDealSpeech();
}

$('#deal-open').addEventListener('click', openDealModal);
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
