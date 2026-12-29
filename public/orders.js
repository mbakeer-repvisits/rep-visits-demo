/* ==================== الطلبات: مسودة → مراجعة → مرسل ==================== */
/* بيعتمد على $ و api و state و toast و escapeHtml اللي في app.js */

const ORDER_STATUS_LABEL = { draft: 'مسودة', review: 'مراجعة', sent: 'مرسل' };

const ord = {
  id: null,
  seq_label: '',
  pharmacy_id: null,
  pharmacy_name: '',
  visit_id: null,
  status: 'draft',
  note: '',
  items: [],
  orders: [],
  searchTimer: null,
  results: [],
};

/* ------------------------------ مساعدات ------------------------------ */
const todayKey = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

function fmtMoney(n) {
  if (n == null || n === '') return '—';
  return Number(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + ' ج.م';
}

function orderTotal(items) {
  let t = 0;
  let any = false;
  for (const l of items) {
    if (l.price != null) { t += Number(l.price) * Number(l.qty); any = true; }
  }
  return any ? Math.round(t * 100) / 100 : null;
}

function itemCount(items) {
  return items.reduce((s, l) => s + Number(l.qty || 0), 0);
}

/* ------------------------------ فتح الشيت ------------------------------ */
async function openOrderSheet({ pharmacyId, visitId } = {}) {
  ord.id = null;
  ord.seq_label = '';
  ord.status = 'draft';
  ord.items = [];
  ord.note = '';
  ord.visit_id = visitId || null;
  const ph = state.pharmacies.find((p) => p.id === pharmacyId) ||
    state.pharmacies.find((p) => p.status === 'approved');
  ord.pharmacy_id = ph ? ph.id : null;
  ord.pharmacy_name = ph ? ph.name : '—';

  $('#ord-ph').textContent = ord.pharmacy_name;
  $('#ord-ph-select').innerHTML = state.pharmacies
    .filter((p) => p.status === 'approved')
    .map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`)
    .join('');
  if (ord.pharmacy_id) $('#ord-ph-select').value = ord.pharmacy_id;
  $('#ord-speech').value = '';
  $('#ord-q').value = '';
  $('#ord-results').classList.add('hidden');
  $('#ord-note').value = '';
  paintOrderSheet();
  $('#order-modal').classList.remove('hidden');
  loadPendingForPharmacy(ord.pharmacy_id);
}

/* طلبات معلقة من زيارات قبل كده لنفس العميل */
async function loadPendingForPharmacy(phId) {
  const box = $('#ord-pending');
  if (!box) return;
  box.classList.add('hidden');
  box.innerHTML = '';
  if (!phId) return;
  try {
    const r = await api('/api/pharmacies/' + phId + '/pending');
    if (!r.lines || !r.lines.length) return;
    box.innerHTML = `
      <div class="pend-head">
        <b>طلبات معلقة من قبل (${r.count})</b>
        <button id="pend-add" class="btn primary small" type="button">ضيفهم للأوردر</button>
      </div>
      <ul class="pend-list">
        ${r.lines.map((l) => `<li>
          <div>
            <b>${escapeHtml(l.name)}</b>
            <span class="small muted">${l.kind_label}${l.kind === 'changed' ? ` · الكمية بقت ${l.fulfil_qty}` : ''} · طلب #${l.order_seq} · ${l.order_date}</span>
          </div>
          <span class="tag wait">${l.kind === 'missing' ? 'مش موجود' : 'اتعدلت'}</span>
        </li>`).join('')}
      </ul>`;
    box.classList.remove('hidden');
    $('#pend-add').addEventListener('click', () => addPendingLines(r.lines));
  } catch (e) { /* تجاهل */ }
}

function addPendingLines(lines) {
  let added = 0;
  for (const l of lines) {
    const exists = ord.items.find((x) => (l.item_id && x.item_id === l.item_id) || (!l.item_id && x.name === l.name));
    const qty = l.kind === 'changed' ? (l.fulfil_qty || l.qty) : l.qty;
    if (exists) { exists.qty = Number(exists.qty) + Number(qty); added++; continue; }
    ord.items.push({
      item_id: l.item_id || null, code: l.code || '', name: l.name, unit: l.unit || 'قطعة',
      price: l.price != null ? l.price : null, qty, custom: !l.item_id,
      needs_review: false, suggestions: [],
    });
    added++;
  }
  paintOrderSheet();
  toast(`اتضاف ${added} صنف من المعلق`);
}

function paintOrderSheet() {
  const chip = $('#ord-status');
  chip.textContent = ORDER_STATUS_LABEL[ord.status] || ord.status;
  chip.className = 'chip ' + ord.status;
  $('#ord-meta').textContent = `${ord.items.length} صنف · ${itemCount(ord.items)} وحدة`;
  $('#ord-total').textContent = fmtMoney(orderTotal(ord.items));
  $('#ord-seq').textContent = ord.seq_label ? `طلب #${ord.seq_label}` : 'طلب جديد';
  const list = $('#ord-items');
  if (!ord.items.length) {
    list.innerHTML = '<li class="ord-empty">لسه مفيش أصناف — ابحث في الكتالوج أو املي الطلب بالصوت.</li>';
    return;
  }
  list.innerHTML = ord.items
    .map((l, i) => {
      const review = l.needs_review;
      const sug = (l.suggestions || []).slice(0, 3)
        .map((s) => `<button class="sug-chip" data-sug="${i}" data-item="${s.id}">${escapeHtml(s.name)}</button>`)
        .join('');
      return `<li class="ord-item ${review ? 'flagged' : ''}">
        <div class="oi-main">
          <div class="oi-name">${escapeHtml(l.name)}${l.custom ? '<span class="tag-free">نص حر</span>' : ''}</div>
          <div class="oi-sub">${escapeHtml(l.code || 'بدون كود')} · ${escapeHtml(l.unit || '')}${
          l.price_edited && l.price_ref != null ? ` · السعر المرجعي ${fmtMoney(l.price_ref)}` : ''
        }</div>
          ${review ? `<div class="oi-flag">⚠️ راجع الصنف ده — مش متأكد إنه في الكتالوج</div>
            <div class="oi-sug">${sug || '<span class="small muted">مفيش اقتراح قريب</span>'}
              <button class="sug-chip free" data-free="${i}">سيبها كنص حر</button></div>` : ''}
        </div>
        <div class="oi-side">
          <div class="qty-box">
            <button data-minus="${i}" aria-label="أقل">−</button>
            <input data-qty="${i}" value="${l.qty}" inputmode="numeric" aria-label="الكمية">
            <button data-plus="${i}" aria-label="أكتر">+</button>
          </div>
          <div class="oi-price ${l.price_edited ? 'edited' : ''}">
            <input data-price="${i}" value="${l.price != null ? l.price : ''}" inputmode="decimal" placeholder="سعر" aria-label="سعر الوحدة">
            <span>ج.م</span>
          </div>
          <div class="oi-total">${l.price != null ? fmtMoney(Number(l.price) * Number(l.qty)) : '—'}</div>
          <button class="oi-del" data-del="${i}" aria-label="حذف">حذف</button>
        </div>
      </li>`;
    })
    .join('');

  list.querySelectorAll('[data-plus]').forEach((b) => b.addEventListener('click', () => changeQty(+b.dataset.plus, 1)));
  list.querySelectorAll('[data-minus]').forEach((b) => b.addEventListener('click', () => changeQty(+b.dataset.minus, -1)));
  list.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => { ord.items.splice(+b.dataset.del, 1); paintOrderSheet(); }));
  list.querySelectorAll('[data-qty]').forEach((inp) => inp.addEventListener('change', () => {
    const i = +inp.dataset.qty;
    const v = Math.max(0.5, Number(String(inp.value).replace(/[^\d.]/g, '')) || 1);
    ord.items[i].qty = v;
    paintOrderSheet();
  }));
  list.querySelectorAll('[data-price]').forEach((inp) => {
    inp.addEventListener('focus', () => inp.select());
    inp.addEventListener('change', () => {
    const i = +inp.dataset.price;
    const raw = String(inp.value).replace(/[^\d.]/g, '');
    const l = ord.items[i];
    if (!l) return;
    const wasRef = l.price_ref != null ? l.price_ref : l.price;
    const num = Number(raw);
    l.price = raw === '' || !isFinite(num) ? null : Math.round(num * 100) / 100;
    l.price_ref = wasRef;
    l.price_edited = l.price != null && wasRef != null && l.price !== wasRef;
    paintOrderSheet();
    });
  });
  list.querySelectorAll('[data-sug]').forEach((b) => b.addEventListener('click', () => confirmWithCatalog(+b.dataset.sug, b.dataset.item)));
  list.querySelectorAll('[data-free]').forEach((b) => b.addEventListener('click', () => confirmAsFree(+b.dataset.free)));
}

function changeQty(i, delta) {
  const l = ord.items[i];
  if (!l) return;
  l.qty = Math.max(0.5, Math.round((Number(l.qty) + delta) * 10) / 10);
  paintOrderSheet();
}

function confirmWithCatalog(idx, itemId) {
  const l = ord.items[idx];
  const item = (ord.results || []).find((x) => x.id === itemId) || null;
  const sug = (l.suggestions || []).find((s) => s.id === itemId);
  const pick = item || sug;
  if (!pick) return;
  l.item_id = pick.id;
  l.code = pick.code;
  l.name = pick.name;
  l.unit = pick.unit;
  l.price = pick.price;
  l.custom = false;
  l.needs_review = false;
  l.suggestions = [];
  paintOrderSheet();
  toast('اتأكد الصنف: ' + pick.name);
}

function confirmAsFree(idx) {
  const l = ord.items[idx];
  l.item_id = null;
  l.custom = true;
  l.needs_review = false;
  l.suggestions = [];
  paintOrderSheet();
  toast('اتسجل كنص حر');
}

/* --------------------------- بحث الكتالوج --------------------------- */
$('#ord-q').addEventListener('input', () => {
  clearTimeout(ord.searchTimer);
  const term = $('#ord-q').value.trim();
  if (!term) { $('#ord-results').classList.add('hidden'); return; }
  ord.searchTimer = setTimeout(() => searchCatalog(term), 220);
});

async function searchCatalog(term) {
  try {
    const r = await api('/api/items?q=' + encodeURIComponent(term) + '&limit=12');
    ord.results = r.items;
    renderResults(term);
  } catch (e) { toast(e.message); }
}

function renderResults(term) {
  const box = $('#ord-results');
  const rows = ord.results.map(
    (it) => `<li data-pick="${it.id}">
      <div><b>${escapeHtml(it.name)}</b><span class="small muted">${escapeHtml(it.code)} · ${escapeHtml(it.unit)}</span></div>
      <span class="price">${fmtMoney(it.price)}</span>
    </li>`
  );
  rows.push(`<li class="free-add" data-free-add="1">
      <div><b>+ ضيف «${escapeHtml(term)}» كنص حر</b><span class="small muted">مش في الكتالوج — هيتسجل باسمه وهيتعلم عليه</span></div>
    </li>`);
  box.innerHTML = rows.join('');
  box.classList.remove('hidden');
  box.querySelectorAll('[data-pick]').forEach((li) => li.addEventListener('click', () => {
    const it = ord.results.find((x) => x.id === li.dataset.pick);
    addCatalogItem(it);
  }));
  box.querySelector('[data-free-add]').addEventListener('click', () => addFreeItem(term));
}

function addCatalogItem(it) {
  if (!it) return;
  const existing = ord.items.find((l) => l.item_id === it.id);
  if (existing) { existing.qty = Number(existing.qty) + 1; }
  else {
    ord.items.push({
      item_id: it.id, code: it.code, name: it.name, unit: it.unit,
      price: it.price, qty: 1, custom: false, needs_review: false, suggestions: [],
    });
  }
  $('#ord-q').value = '';
  $('#ord-results').classList.add('hidden');
  paintOrderSheet();
}

function addFreeItem(name) {
  const clean = String(name || '').trim();
  if (!clean) return;
  ord.items.push({
    item_id: null, code: '', name: clean, unit: 'علبة',
    price: null, qty: 1, custom: true, needs_review: true, suggestions: [],
    raw: clean,
  });
  $('#ord-q').value = '';
  $('#ord-results').classList.add('hidden');
  paintOrderSheet();
  toast('اتضاف كنص حر — راجعه قبل الإرسال');
}

/* ----------------------------- تحويل النص ----------------------------- */
$('#ord-parse').addEventListener('click', async () => {
  const text = $('#ord-speech').value.trim();
  if (!text) return toast('اكتب أو املي الطلب الأول');
  const btn = $('#ord-parse');
  btn.disabled = true;
  try {
    const r = await api('/api/orders/parse', { method: 'POST', body: { text } });
    if (!r.lines.length) return toast('مش قادر أطلع أصناف من الكلام ده');
    for (const l of r.lines) {
      const dup = l.item_id ? ord.items.find((x) => x.item_id === l.item_id && !x.needs_review) : null;
      if (dup) { dup.qty = Number(dup.qty) + Number(l.qty); continue; }
      ord.items.push({
        item_id: l.item_id, code: l.code, name: l.name, unit: l.unit, price: l.price,
        qty: l.qty, custom: !l.item_id, needs_review: l.needs_review,
        suggestions: l.suggestions || [], raw: l.raw,
      });
    }
    $('#ord-speech').value = '';
    paintOrderSheet();
    toast(`اتضاف ${r.lines.length} صنف — ${r.review ? r.review + ' محتاج مراجعة' : 'كله متطابق ✓'}`);
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; }
});

/* ------------------------------ الحفظ ------------------------------ */
function orderPayload(status) {
  return {
    pharmacy_id: ord.pharmacy_id,
    visit_id: ord.visit_id,
    note: ord.note,
    status,
    items: ord.items.map((l) => ({
      id: l.id, item_id: l.item_id, code: l.code, name: l.name, unit: l.unit,
      price: l.price, qty: l.qty, custom: l.custom, needs_review: l.needs_review,
      raw: l.raw, suggestions: l.suggestions,
    })),
  };
}

async function persistOrder(status) {
  if (!ord.pharmacy_id) throw new Error('اختار الصيدلية');
  if (!ord.items.length) throw new Error('ضيف صنف واحد على الأقل');
  if (!ord.id) {
    const r = await api('/api/orders', { method: 'POST', body: orderPayload('draft') });
    ord.id = r.order.id;
    ord.seq_label = r.order.seq_label;
    ord.status = r.order.status;
  }
  if (status && status !== ord.status) {
    const r = await api('/api/orders/' + ord.id, { method: 'PATCH', body: { status, items: orderPayload(status).items, note: ord.note } });
    ord.status = r.order.status;
    ord.seq_label = r.order.seq_label;
  }
  return ord.id;
}

$('#ord-save').addEventListener('click', async () => {
  const btn = $('#ord-save');
  btn.disabled = true;
  try {
    ord.note = $('#ord-note').value;
    await persistOrder('draft');
    toast('الطلب اتحفظ كمسودة ✓');
    $('#order-modal').classList.add('hidden');
    await loadOrders();
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; }
});

$('#ord-review').addEventListener('click', async () => {
  const btn = $('#ord-review');
  btn.disabled = true;
  try {
    ord.note = $('#ord-note').value;
    await persistOrder('review');
    $('#order-modal').classList.add('hidden');
    openReview(ord);
    await loadOrders();
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; }
});

/* ------------------------------ المراجعة ------------------------------ */
let reviewState = null;

function openReview(o) {
  reviewState = JSON.parse(JSON.stringify(o));
  paintReview();
  $('#review-modal').classList.remove('hidden');
}

function paintReview() {
  const o = reviewState;
  const ro = o.status === 'sent';
  $('#rev-title').textContent = ro ? `طلب #${o.seq_label || ''} — مرسل` : 'مراجعة الطلب';
  $('#rev-sub').textContent = `${o.pharmacy_name} · ${o.items.length} صنف · ${itemCount(o.items)} وحدة`;
  const flagged = o.items.filter((l) => l.needs_review).length;
  $('#rev-total').textContent = fmtMoney(orderTotal(o.items));

  $('#rev-items').innerHTML = o.items.map((l, i) => `
    <li class="ord-item ${l.needs_review ? 'flagged' : ''}">
      <div class="oi-main">
        <div class="oi-name">${escapeHtml(l.name)}${l.custom ? '<span class="tag-free">نص حر</span>' : ''}</div>
        <div class="oi-sub">${escapeHtml(l.code || 'بدون كود')} · ${escapeHtml(l.unit || '')}${
          l.price_edited && l.price_ref != null ? ` · السعر المرجعي ${fmtMoney(l.price_ref)}` : ''
        }</div>
        ${l.needs_review ? `<div class="oi-flag">⚠️ راجع الصنف ده — مش متأكد إنه في الكتالوج</div>
          <div class="oi-sug">${(l.suggestions || []).slice(0, 3).map((s) => `<button class="sug-chip" data-rsug="${i}" data-item="${s.id}">${escapeHtml(s.name)}</button>`).join('')}
          <button class="sug-chip free" data-rfree="${i}">سيبها كنص حر</button></div>` : ''}
      </div>
      <div class="oi-side">
        ${ro ? `<div class="qty-ro">${l.qty}</div>` : `<div class="qty-box">
          <button data-rminus="${i}">−</button>
          <input data-rqty="${i}" value="${l.qty}" inputmode="numeric">
          <button data-rplus="${i}">+</button>
        </div>`}
        ${ro ? '' : `<div class="oi-price ${l.price_edited ? 'edited' : ''}">
          <input data-rprice="${i}" value="${l.price != null ? l.price : ''}" inputmode="decimal" placeholder="سعر">
          <span>ج.م</span>
        </div>`}
        <div class="oi-total">${l.price != null ? fmtMoney(Number(l.price) * Number(l.qty)) : '—'}</div>
        ${ro ? '' : `<button class="oi-del" data-rdel="${i}">حذف</button>`}
      </div>
    </li>`).join('');

  const warn = $('#rev-warn');
  if (flagged) {
    warn.classList.remove('hidden');
    warn.textContent = `فيه ${flagged} صنف محتاج تأكيد قبل الإرسال. أكدهم أو احذفهم.`;
  } else warn.classList.add('hidden');

  $('#rev-send').classList.toggle('hidden', ro);
  $('#rev-back').classList.toggle('hidden', ro);
  $('#rev-send').disabled = !!flagged;

  $('#rev-items').querySelectorAll('[data-rplus]').forEach((b) => b.addEventListener('click', () => { reviewState.items[+b.dataset.rplus].qty = Number(reviewState.items[+b.dataset.rplus].qty) + 1; paintReview(); }));
  $('#rev-items').querySelectorAll('[data-rminus]').forEach((b) => b.addEventListener('click', () => {
    const l = reviewState.items[+b.dataset.rminus];
    l.qty = Math.max(0.5, Math.round((Number(l.qty) - 1) * 10) / 10);
    paintReview();
  }));
  $('#rev-items').querySelectorAll('[data-rqty]').forEach((inp) => inp.addEventListener('change', () => {
    const i = +inp.dataset.rqty;
    reviewState.items[i].qty = Math.max(0.5, Number(String(inp.value).replace(/[^\d.]/g, '')) || 1);
    paintReview();
  }));
  $('#rev-items').querySelectorAll('[data-rdel]').forEach((b) => b.addEventListener('click', () => { reviewState.items.splice(+b.dataset.rdel, 1); paintReview(); }));
  $('#rev-items').querySelectorAll('[data-rprice]').forEach((inp) => {
    inp.addEventListener('focus', () => inp.select());
    inp.addEventListener('change', () => {
      const i = +inp.dataset.rprice;
      const raw = String(inp.value).replace(/[^\d.]/g, '');
      const l = reviewState.items[i];
      if (!l) return;
      const wasRef = l.price_ref != null ? l.price_ref : l.price;
      const num = Number(raw);
      l.price = raw === '' || !isFinite(num) ? null : Math.round(num * 100) / 100;
      l.price_ref = wasRef;
      l.price_edited = l.price != null && wasRef != null && l.price !== wasRef;
      paintReview();
    });
  });
  $('#rev-items').querySelectorAll('[data-rsug]').forEach((b) => b.addEventListener('click', () => {
    const l = reviewState.items[+b.dataset.rsug];
    const pick = (l.suggestions || []).find((s) => s.id === b.dataset.item);
    if (!pick) return;
    Object.assign(l, { item_id: pick.id, code: pick.code, name: pick.name, unit: pick.unit, price: pick.price, custom: false, needs_review: false, suggestions: [] });
    paintReview();
  }));
  $('#rev-items').querySelectorAll('[data-rfree]').forEach((b) => b.addEventListener('click', () => {
    const l = reviewState.items[+b.dataset.rfree];
    Object.assign(l, { item_id: null, custom: true, needs_review: false, suggestions: [] });
    paintReview();
  }));
}

$('#rev-send').addEventListener('click', async () => {
  const btn = $('#rev-send');
  btn.disabled = true;
  try {
    await api('/api/orders/' + reviewState.id, {
      method: 'PATCH',
      body: { items: reviewState.items.map((l) => ({ ...l })), note: reviewState.note || '' },
    });
    const r = await api('/api/orders/' + reviewState.id + '/send', { method: 'POST' });
    reviewState = r.order;
    paintReview();
    toast('الطلب اترسل للشركة ✓');
    await Promise.all([loadOrders(), loadVisits()]);
    setTimeout(() => $('#review-modal').classList.add('hidden'), 900);
  } catch (e) { toast(e.message); paintReview(); }
  finally { btn.disabled = false; }
});

$('#rev-back').addEventListener('click', async () => {
  try {
    await api('/api/orders/' + reviewState.id, {
      method: 'PATCH',
      body: { items: reviewState.items.map((l) => ({ ...l })), note: reviewState.note || '', status: 'draft' },
    });
  } catch (e) { /* لو اترسل مش هيتعدل */ }
  $('#review-modal').classList.add('hidden');
  const full = { ...reviewState, status: 'draft' };
  ord.id = full.id;
  ord.seq_label = full.seq_label;
  ord.pharmacy_id = full.pharmacy_id;
  ord.pharmacy_name = full.pharmacy_name;
  ord.visit_id = full.visit_id;
  ord.status = 'draft';
  ord.items = full.items;
  ord.note = full.note || '';
  $('#ord-ph').textContent = ord.pharmacy_name;
  if ($('#ord-ph-select').querySelector(`option[value="${ord.pharmacy_id}"]`)) $('#ord-ph-select').value = ord.pharmacy_id;
  $('#ord-note').value = ord.note;
  paintOrderSheet();
  $('#order-modal').classList.remove('hidden');
  loadPendingForPharmacy(ord.pharmacy_id);
});

/* ------------------------------ قائمة الطلبات ------------------------------ */
async function loadOrders() {
  try {
    const r = await api('/api/orders');
    ord.orders = r.orders || [];
    renderOrders();
  } catch (e) { /* تجاهل */ }
}

function renderOrders() {
  const list = $('#order-list');
  if (!list) return;
  const mine = ord.orders;
  $('#order-count').textContent = String(mine.filter((o) => o.date === todayKey()).length);
  if (!mine.length) {
    list.innerHTML = '<li class="empty">مفيش طلبات لسه</li>';
    return;
  }
  list.innerHTML = mine.slice(0, 12).map((o) => `
    <li data-order-open="${o.id}">
      <span class="v-time">${o.time}</span>
      <div class="v-main">
        <div class="v-name">${escapeHtml(o.pharmacy_name)} <span class="chip ${o.status}">${o.status_label}</span></div>
        <div class="v-note">${o.totals.lines} صنف · ${o.totals.qty} وحدة · ${fmtMoney(o.totals.total)}</div>
      </div>
      <div class="o-seq">#${o.seq_label || '—'}</div>
    </li>`).join('');
  list.querySelectorAll('[data-order-open]').forEach((li) => li.addEventListener('click', () => {
    const o = ord.orders.find((x) => x.id === li.dataset.orderOpen);
    if (!o) return;
    if (o.status === 'sent') return openReview(o);
    if (o.status === 'review') return openReview(o);
    // مسودة → شيت التعديل
    ord.id = o.id;
    ord.seq_label = o.seq_label;
    ord.pharmacy_id = o.pharmacy_id;
    ord.pharmacy_name = o.pharmacy_name;
    ord.visit_id = o.visit_id;
    ord.status = o.status;
    ord.items = o.items.map((l) => ({ ...l }));
    ord.note = o.note || '';
    $('#ord-ph').textContent = ord.pharmacy_name;
    if ($('#ord-ph-select').querySelector(`option[value="${ord.pharmacy_id}"]`)) $('#ord-ph-select').value = ord.pharmacy_id;
    $('#ord-note').value = ord.note;
    $('#ord-speech').value = '';
    paintOrderSheet();
    $('#order-modal').classList.remove('hidden');
  }));
}

/* ------------------------ حفظ زيارة + طلب مع بعض ------------------------ */
async function saveVisitThenOrder() {
  const btn = $('#visit-save-order');
  btn.disabled = true;
  try {
    const p = await ensurePosition(false);
    const r = await api('/api/visits', {
      method: 'POST',
      body: {
        pharmacy_id: $('#visit-pharmacy').value || null,
        pharmacy_name: $('#visit-pharmacy-name').value.trim(),
        lat: p.lat, lng: p.lng,
        photo: state.visitPhoto,
        note: $('#visit-note').value,
        source: 'manual',
      },
    });
    if (typeof flushDeals === 'function') await flushDeals(r.visit.id, r.visit.pharmacy_id);
    closeModal('visit-modal');
    toast('الزيارة اتسجلت ✓ — سجّل الطلب');
    await Promise.all([loadVisits(), loadPharmacies(), loadOrders()]);
    await openOrderSheet({ pharmacyId: r.visit.pharmacy_id || $('#visit-pharmacy').value, visitId: r.visit.id });
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; }
}

$('#visit-save-order').addEventListener('click', saveVisitThenOrder);
$('#ord-ph-select').addEventListener('change', () => {
  ord.pharmacy_id = $('#ord-ph-select').value;
  const ph = state.pharmacies.find((p) => p.id === ord.pharmacy_id);
  ord.pharmacy_name = ph ? ph.name : '';
  $('#ord-ph').textContent = ord.pharmacy_name;
});
