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
async function openOrderSheet({ pharmacyId, visitId, offer } = {}) {
  ord.id = null;
  ord.seq_label = '';
  ord.status = 'draft';
  ord.items = [];
  ord.note = '';
  ord.visit_id = visitId || null;
  ord.offer_id = (offer && offer.id) || null;
  ord.offer_title = (offer && offer.title) || null;
  const ph = state.pharmacies.find((p) => p.id === pharmacyId) || state.pharmacies[0];
  ord.pharmacy_id = ph ? ph.id : null;
  ord.pharmacy_name = ph ? ph.name : '—';

  $('#ord-ph').textContent = ord.pharmacy_name;
  $('#ord-ph-select').innerHTML = state.pharmacies
    .map((p) => `<option value="${p.id}">${escapeHtml(p.name)}${p.status === 'pending' ? ' — بانتظار الاعتماد' : ''}</option>`)
    .join('') + '<option value="__new__">＋ عميل جديد</option>';
  if (ord.pharmacy_id) $('#ord-ph-select').value = ord.pharmacy_id;
  syncOrdNewcust();
  $('#ord-speech').value = '';
  $('#ord-q').value = '';
  $('#ord-results').classList.add('hidden');
  if (typeof hideCompany === 'function') hideCompany();
  $('#ord-note').value = '';
  if (offer && Array.isArray(offer.lines) && offer.lines.length) {
    ord.items = offer.lines.map((l) => ({
      item_id: l.item_id, code: l.code, name: l.name, unit: l.unit, price: l.price,
      qty: Number(l.qty) > 0 ? Number(l.qty) : 1, custom: !l.item_id,
      in_catalog: !!l.in_catalog, needs_review: false, suggestions: [], raw: l.raw || '', typed: l.typed || '',
    }));
    const meta = $('#ord-meta');
    if (meta) meta.textContent = 'طلبية عرض: ' + (offer.title || '');
  }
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

const DRAFT_KEY = 'rv_order_draft';
let pendingVisit = null; // زيارة مستنية تتحفظ مع الطلب

function saveLocalDraft() {
  try {
    const payload = {
      id: ord.id || null,
      seq_label: ord.seq_label || '',
      pharmacy_id: ord.pharmacy_id || null,
      pharmacy_name: ord.pharmacy_name || '',
      visit_id: ord.visit_id || null,
      status: ord.status || 'draft',
      offer_id: ord.offer_id || null,
      offer_title: ord.offer_title || null,
      items: ord.items || [],
      note: $('#ord-note') ? $('#ord-note').value : (ord.note || ''),
      speech: $('#ord-speech') ? $('#ord-speech').value : '',
      ts: Date.now(),
    };
    localStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
  } catch (e) { /* تجاهل */ }
}

function clearLocalDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* تجاهل */ }
}

/** يرجّع الطلب المفتوح اللي كان محفوظ محليًا */
function restoreLocalDraft() {
  let d = null;
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return false;
    d = JSON.parse(raw);
  } catch (e) { return false; }
  if (!d || d.status === 'sent') { clearLocalDraft(); return false; }
  const hasContent = (d.items && d.items.length) || (d.speech && d.speech.trim()) || (d.note && d.note.trim());
  if (!hasContent) { clearLocalDraft(); return false; }
  ord.id = d.id || null;
  ord.seq_label = d.seq_label || '';
  ord.pharmacy_id = d.pharmacy_id || null;
  ord.pharmacy_name = d.pharmacy_name || '';
  ord.visit_id = d.visit_id || null;
  ord.status = d.status || 'draft';
  ord.offer_id = d.offer_id || null;
  ord.offer_title = d.offer_title || null;
  ord.items = d.items || [];
  ord.note = d.note || '';
  $('#ord-ph').textContent = ord.pharmacy_name || '—';
  // العميل المختارة ترجع كمان في القايمة (الكتالوج/العملاء ممكن تكون لسه بتحمّل)
  const applyPharmacy = () => {
    const sel = $('#ord-ph-select');
    if (!sel) return;
    if (!sel.options.length && state.pharmacies && state.pharmacies.length) {
      sel.innerHTML = state.pharmacies
        .map((p) => `<option value="${p.id}">${escapeHtml(p.name)}${p.status === 'pending' ? ' — بانتظار الاعتماد' : ''}</option>`)
        .join('');
    }
    if (ord.pharmacy_id && sel.querySelector(`option[value="${ord.pharmacy_id}"]`)) {
      sel.value = ord.pharmacy_id;
    }
  };
  applyPharmacy();
  let tries = 0;
  const t = setInterval(() => {
    applyPharmacy();
    if (++tries >= 12) clearInterval(t);
  }, 500);
  if ($('#ord-note')) $('#ord-note').value = ord.note;
  if ($('#ord-speech')) $('#ord-speech').value = d.speech || '';
  paintOrderSheet();
  $('#order-modal').classList.remove('hidden');
  loadPendingForPharmacy(ord.pharmacy_id);
  toast('رجّعنا طلبك اللي كان مفتوح');
  return true;
}

/** وسم الصنف في السطر: اختيار تركيز / مش في الكتالوج */
function lineTag(l) {
  if (l.size_options && l.size_options.length && !l.item_id) return '<span class="tag-size">اختار التركيز</span>';
  if (l.in_catalog === false || (!l.item_id && !l.code)) return '<span class="tag-free">مش في الكتالوج</span>';
  return '';
}

/** أزرار التركيزات — بتظهر بس لما الصنف يتحدد والتركيز مش مكتوب */
function sizePickHtml(l, idx, attr) {
  if (!l.size_options || !l.size_options.length || l.item_id) return '';
  return `<div class="size-pick"><span class="size-pick-label">اختار التركيز:</span>${
    l.size_options.map((o) => `<button type="button" data-${attr}="${idx}" data-szid="${escapeHtml(o.id)}">${
      escapeHtml(o.size || o.name)}${o.price != null ? ' — ' + fmtMoney(o.price) : ''}</button>`).join('')
  }</div>`;
}

/** اقتراح واحد بضغطة للصنف اللي شبه اللي اتكتب بالصوت */
function suggestHtml(l, idx, attr) {
  if (!l.suggest || l.item_id) return '';
  const sg = l.suggest;
  return `<div class="sug-one"><span class="sug-label">قريب من:</span><button type="button" data-${attr}="${idx}">${
    escapeHtml(sg.name)}${sg.price != null ? ' — ' + fmtMoney(sg.price) : ''}</button></div>`;
}

function applySuggest(l, sg) {
  if (!sg) return false;
  // الصنف ليه أكتر من تركيز والمندوب مكتبش تركيز => نعرض التركيزات بدل ما نختار واحد بالعافية
  if (sg.size_options && sg.size_options.length) {
    l.size_options = sg.size_options;
    l.suggest = null;
    l.item_id = null;
    l.code = '';
    l.name = l.typed || l.name;
    l.needs_review = true;
    return 'size';
  }
  l.item_id = sg.id;
  l.code = sg.code;
  l.name = sg.name;
  l.unit = sg.unit;
  l.price = sg.price;
  l.custom = false;
  l.needs_review = false;
  l.in_catalog = true;
  l.suggest = null;
  l.size_options = null;
  return true;
}

function applySizePick(l, itemId) {
  const o = (l.size_options || []).find((x) => x.id === itemId);
  if (!o) return false;
  l.item_id = o.id;
  l.code = o.code;
  l.name = o.name;
  l.unit = o.unit;
  l.price = o.price;
  l.custom = false;
  l.needs_review = false;
  l.in_catalog = true;
  l.size_options = null;
  return true;
}

function paintOrderSheet() {
  const chip = $('#ord-status');
  chip.textContent = ORDER_STATUS_LABEL[ord.status] || ord.status;
  chip.className = 'chip ' + ord.status;

  const items = ord.items;
  $('#ord-meta').textContent = `${items.length} صنف · ${itemCount(items)} وحدة`;
  $('#ord-total').textContent = fmtMoney(orderTotal(items));
  $('#ord-seq').textContent = ord.seq_label ? `طلب #${ord.seq_label}` : 'طلب جديد';

  const pBox = $('#ord-pending-lines');
  if (pBox) { pBox.classList.add('hidden'); pBox.innerHTML = ''; }

  const list = $('#ord-items');
  const EMPTY_HTML = '<li class="ord-empty">لسه مفيش أصناف — ابحث في الكتالوج أو املي الطلب بالصوت.</li>';
  if (!items.length) {
    list.innerHTML = EMPTY_HTML;
    saveLocalDraft();
    return;
  }
  list.innerHTML = items.map((l, i) => `
      <li class="ord-item">
        <div class="oi-main">
          <div class="oi-name">${escapeHtml(l.name)}${lineTag(l)}</div>
          <div class="oi-sub">${l.item_id ? `${escapeHtml(l.code || 'بدون كود')} · ${escapeHtml(l.unit || '')}` : 'اتسجل بالاسم اللي كتبته — من غير كود ولا سعر'}${
            l.price_edited && l.price_ref != null ? ` · السعر المرجعي ${fmtMoney(l.price_ref)}` : ''
          }</div>
        </div>
        ${sizePickHtml(l, i, 'szpick')}
        ${suggestHtml(l, i, 'sugpick')}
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
      </li>`).join('');

  list.querySelectorAll('[data-sugpick]').forEach((b) => b.addEventListener('click', () => {
    const l = ord.items[+b.dataset.sugpick];
    if (!l) return;
    const sg = l.suggest;
    const res = applySuggest(l, sg);
    if (res === 'size') {
      paintOrderSheet();
      toast('اختار التركيز');
    } else if (res) {
      if (l.typed && l.typed.trim()) saveAlias(l.typed, sg.id);
      paintOrderSheet();
      toast('اتحدد: ' + l.name);
    }
  }));
  list.querySelectorAll('[data-szpick]').forEach((b) => b.addEventListener('click', () => {
    const l = ord.items[+b.dataset.szpick];
    if (l && applySizePick(l, b.dataset.szid)) { paintOrderSheet(); toast('اتحدد: ' + l.name); }
  }));
  list.querySelectorAll('[data-plus]').forEach((b) => b.addEventListener('click', () => changeQty(+b.dataset.plus, 1)));
  list.querySelectorAll('[data-minus]').forEach((b) => b.addEventListener('click', () => changeQty(+b.dataset.minus, -1)));
  list.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => { ord.items.splice(+b.dataset.del, 1); paintOrderSheet(); }));
  list.querySelectorAll('[data-qty]').forEach((inp) => inp.addEventListener('change', () => {
    const i = +inp.dataset.qty;
    const v = Math.max(0.5, Number(String(inp.value).replace(/[^0-9.]/g, '')) || 1);
    ord.items[i].qty = v;
    paintOrderSheet();
  }));
  list.querySelectorAll('[data-price]').forEach((inp) => {
    inp.addEventListener('focus', () => inp.select());
    inp.addEventListener('change', () => {
      const i = +inp.dataset.price;
      const raw = String(inp.value).replace(/[^0-9.]/g, '');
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
  saveLocalDraft();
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
  if (l.typed && l.typed.trim()) saveAlias(l.typed, pick.id);
  paintOrderSheet();
  toast('اتأكد الصنف: ' + pick.name);
}

/** يتعلم من اختيار المندوب: الاسم اللي كتبه يبقى مرادف للصنف ده */
async function saveAlias(typed, itemId) {
  try {
    await api('/api/aliases', { method: 'POST', body: { typed, item_id: itemId } });
  } catch (e) { /* مش مشكلة لو فشل */ }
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
  if (!term) { $('#ord-results').classList.add('hidden'); hideCompany(); return; }
  ord.searchTimer = setTimeout(() => { searchCatalog(term); searchCompany(term); }, 220);
});

/* ------------------- أصناف شركة (زيادة على البحث بالصنف) ------------------- */
function hideCompany() {
  const box = $('#ord-company');
  if (!box) return;
  box.classList.add('hidden');
  box.innerHTML = '';
}

function companyItemRow(it) {
  return `<li><button type="button" data-co-item="${it.id}">
    <span class="co-name">${escapeHtml(it.name)}</span>
    <span class="co-meta">${escapeHtml(it.code || '')} · ${fmtMoney(it.price)}</span>
  </button></li>`;
}

function renderCompany(res) {
  const box = $('#ord-company');
  if (!box) return;
  if (!res || (!res.supplier && !(res.suggestions || []).length)) { hideCompany(); return; }
  if (res.supplier) {
    const items = res.items || [];
    box.innerHTML = `<div class="co-head"><span>أصناف ${escapeHtml(res.supplier.name)}</span><span class="co-count">${items.length}</span></div>` +
      (items.length
        ? `<ul class="co-list">${items.map(companyItemRow).join('')}</ul>`
        : '<div class="co-sug"><span class="small muted">لسه مفيش أصناف مربوطة بالشركة دي</span></div>');
    box.querySelectorAll('[data-co-item]').forEach((b) => b.addEventListener('click', () => {
      const it = items.find((x) => x.id === b.dataset.coItem);
      if (it) { addCatalogItem(it); toast('اتضاف: ' + it.name); }
    }));
  } else {
    box.innerHTML = '<div class="co-head"><span>مفيش شركة بالاسم ده — قريب من:</span></div><div class="co-sug">' +
      res.suggestions.map((sg) => `<button type="button" data-co-sug="${escapeHtml(sg.name)}">${escapeHtml(sg.name)} <span class="co-count">${sg.count}</span></button>`).join('') +
      '</div>';
    box.querySelectorAll('[data-co-sug]').forEach((b) => b.addEventListener('click', () => {
      const name = b.dataset.coSug;
      const inp = $('#ord-q');
      if (inp) inp.value = name;
      searchCompany(name);
    }));
  }
  box.classList.remove('hidden');
}

async function searchCompany(term) {
  const t = (term || '').trim();
  if (t.length < 3) { hideCompany(); return; }
  try {
    const r = await api('/api/company-items?q=' + encodeURIComponent(t));
    // لو المندوب غيّر النص في الوقت ده، اتجاهل النتيجة القديمة
    if (($('#ord-q').value || '').trim() !== t) return;
    renderCompany(r);
  } catch (e) { hideCompany(); }
}

$('#ord-q').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const list = ord.results || [];
  if (list.length === 1) {
    addCatalogItem(list[0]);
    toast('اتضاف: ' + list[0].name);
  } else if (list.length > 1) {
    toast('فيه ' + list.length + ' نتايج — اختار واحد من القايمة');
  }
});

async function searchCatalog(term) {
  try {
    const r = await api('/api/items?q=' + encodeURIComponent(term) + '&limit=12');
    ord.results = r.items;
    ord.offlineResults = false;
    renderResults(term);
  } catch (e) {
    // النت قطع؟ بندور في الكتالوج المحفوظ على الموبايل
    const local = (typeof offlineSearch === 'function') ? offlineSearch(term, 12) : [];
    if (local.length) {
      ord.results = local;
      ord.offlineResults = true;
      renderResults(term);
    } else toast(e.message);
  }
}

function renderResults(term) {
  const box = $('#ord-results');
  const rows = ord.results.map(
    (it) => `<li data-pick="${it.id}">
      <div><b>${escapeHtml(it.name)}</b><span class="small muted">${escapeHtml(it.code)} · ${escapeHtml(it.unit)}${it.supplier_name ? ' · ' + escapeHtml(it.supplier_name) : ''}</span></div>
      <span class="price">${fmtMoney(it.price)}</span>
    </li>`
  );
  if (ord.offlineResults) rows.unshift('<li class="off-note">النت واقف — بتدور في الكتالوج المحفوظ على الموبايل</li>');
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
  if (typeof hideCompany === 'function') hideCompany();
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
  if (typeof hideCompany === 'function') hideCompany();
  paintOrderSheet();
  toast('اتضاف كنص حر — راجعه قبل الإرسال');
}

/* ----------------------------- مسح النص ----------------------------- */
document.addEventListener('click', (e) => {
  const btn = e.target.closest && e.target.closest('#ord-clear-text');
  if (!btn) return;
  const el = document.getElementById('ord-speech');
  if (!el) return;
  const hasText = (el.value || '').trim().length > 0;
  if (!hasText) return toast('المربع فاضي أصلاً');
  if ((ord.items || []).length && !confirm('تمسح النص المكتوب؟ الأصناف اللي اتحددت هتفضل في الطلب زي ما هي.')) return;
  el.value = '';
  el.dispatchEvent(new Event('input', { bubbles: true }));
  lastParsedText = '';
  lastSeenText = '';
  saveLocalDraft();
  toast('اتمسح النص');
});

/* ----------------------------- تحويل النص ----------------------------- */
/* تحويل تلقائي: بعد ما المندوب يخلص كلام/كتابة، الأصناف بتتحول لوحدها (كتابة أو مايك) */
let lastParsedText = '';
let lastSeenText = '';
let lastChangeAt = 0;
setInterval(() => {
  const el = document.getElementById('ord-speech');
  if (!el) return;
  const modal = document.getElementById('order-modal');
  if (!modal || modal.classList.contains('hidden')) return;
  const text = (el.value || '').trim();
  if (text !== lastSeenText) {
    lastSeenText = text;
    lastChangeAt = Date.now();
    return;
  }
  if (text.length < 3 || text === lastParsedText) return;
  if (Date.now() - lastChangeAt < 1500) return;
  const btn = document.getElementById('ord-parse');
  if (btn && !btn.disabled) btn.click();
}, 600);

/* هل النص ده طلب «أصناف شركة»؟ (زي «اصناف شركه فوج» أو «فوج» لوحدها) */
async function companyIntent(text) {
  const t = String(text || '').trim();
  if (t.length < 3) return null;
  const words = t.split(/\s+/).filter(Boolean);
  const saysCompany = /شرك|اصناف|أصناف|منتجات|ماركه|ماركة|براند/.test(t);
  // لو النص جملة طويلة فيها أصناف، مش بنخطفها إلا لو فيها كلمة «شركة/أصناف»
  if (!saysCompany && words.length > 3) return null;
  try {
    const r = await api('/api/company-items?q=' + encodeURIComponent(t));
    if (r && r.supplier && (r.items || []).length) return r;
  } catch (e) { /* تجاهل ونكمل تحليل عادي */ }
  return null;
}

$('#ord-parse').addEventListener('click', async () => {
  const text = $('#ord-speech').value.trim();
  if (!text) return toast('اكتب أو املي الطلب الأول');
  const btn = $('#ord-parse');
  btn.disabled = true;
  try {
    lastParsedText = text;
    // الشركة الأول: «اصناف شركه فوج» تطلع أصناف الشركة، مش سطر حر
    const comp = await companyIntent(text);
    if (comp) {
      renderCompany(comp);
      const box = $('#ord-company');
      if (box) box.scrollIntoView({ block: 'center' });
      toast('أصناف ' + comp.supplier.name + ' — دوس على اللي تحبه');
      return;
    }
    const r = await api('/api/orders/parse', { method: 'POST', body: { text } });
    if (!r.lines.length) return toast('مش قادر أطلع أصناف من الكلام ده');
    let inCat = 0;
    let outCat = 0;
    for (const l of r.lines) {
      const dup = l.item_id ? ord.items.find((x) => x.item_id === l.item_id) : null;
      if (dup) { dup.qty = Number(dup.qty) + Number(l.qty); continue; }
      if (l.in_catalog) inCat++; else outCat++;
      ord.items.push({
        item_id: l.item_id, code: l.code, name: l.name, unit: l.unit, price: l.price,
        qty: l.qty, custom: !l.item_id, in_catalog: !!l.in_catalog,
        raw: l.raw, typed: l.typed || l.name,
        size_options: l.needs_size_choice ? (l.size_options || null) : null,
        suggest: l.suggest || null,
      });
    }
    // النص الخام بيفضل ظاهر عشان يصلّح أي كلمة غلط من المايك
    paintOrderSheet();
    toast(outCat
      ? `اتضاف ${inCat} من الكتالوج و${outCat} بالاسم (مش في الكتالوج)`
      : `اتضاف ${inCat} صنف من الكتالوج ✓`);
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
    offer_id: ord.offer_id || null,
    offer_title: ord.offer_title || null,
    items: ord.items.map((l) => ({
      id: l.id, item_id: l.item_id, code: l.code, name: l.name, unit: l.unit,
      price: l.price, qty: l.qty, custom: l.custom, needs_review: false,
      raw: l.raw,
    })),
  };
}

async function persistOrder(status) {
  if (pendingVisit && !ord.pharmacy_id && pendingVisit.pharmacy_id) {
    ord.pharmacy_id = pendingVisit.pharmacy_id;
    ord.pharmacy_name = pendingVisit.pharmacy_name;
  }
  await ensureOrderCustomer();
  if (!ord.pharmacy_id) throw new Error('اختار العميل');
  if (!ord.items.length) throw new Error('ضيف صنف واحد على الأقل');
  await ensurePendingVisit();
  if (!ord.id) {
    const payload = orderPayload('draft');
    let r = null;
    try {
      r = await api('/api/orders', { method: 'POST', body: payload });
    } catch (e) {
      // النت قطع في نص الشغل: الطلب يتحفظ على الموبايل ويتزامن لوحده لما يرجع
      if (typeof queueOrder === 'function' && (navigator.onLine === false || /fetch|network|Failed/i.test(String(e.message)))) {
        queueOrder(payload);
        saveLocalDraft();
        throw new Error('النت قطع — الطلب محفوظ على الموبايل وهيتزامن لوحده لما النت يرجع');
      }
      throw e;
    }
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

document.addEventListener('input', (e) => {
  if (!e.target) return;
  if (e.target.id === 'ord-note' || e.target.id === 'ord-speech') saveLocalDraft();
});

$('#ord-clear').addEventListener('click', () => {
  if (!confirm('تمسح الطلب اللي بتحضّره؟')) return;
  ord.id = null;
  ord.seq_label = '';
  ord.items = [];
  ord.note = '';
  ord.status = 'draft';
  $('#ord-note').value = '';
  $('#ord-speech').value = '';
  clearLocalDraft();
  paintOrderSheet();
  toast('الطلب اتمسح');
});

$('#ord-save').addEventListener('click', async () => {
  const btn = $('#ord-save');
  btn.disabled = true;
  try {
    ord.note = $('#ord-note').value;
    await persistOrder('draft');
    clearLocalDraft();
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
  const flagged = o.items.filter((l) => l.size_options && l.size_options.length && !l.item_id).length;
  $('#rev-total').textContent = fmtMoney(orderTotal(o.items));

  $('#rev-items').innerHTML = o.items.map((l, i) => `
    <li class="ord-item ${l.needs_review ? 'flagged' : ''}">
      <div class="oi-main">
        <div class="oi-name">${escapeHtml(l.name)}${l.size_options && l.size_options.length && !l.item_id ? '<span class="tag-size">اختار التركيز</span>' : (!l.item_id ? '<span class="tag-free">مش في الكتالوج</span>' : '')}</div>
        <div class="oi-sub">${escapeHtml(l.code || 'بدون كود')} · ${escapeHtml(l.unit || '')}${
          l.price_edited && l.price_ref != null ? ` · السعر المرجعي ${fmtMoney(l.price_ref)}` : ''
        }</div>
        ${l.item_id ? '' : (l.size_options && l.size_options.length
          ? `<div class="oi-flag">الصنف ليه أكتر من تركيز — اختار التركيز قبل الإرسال</div>${sizePickHtml(l, i, 'rsz')}`
          : `<div class="oi-flag">مش في الكتالوج — اتسجل بالاسم اللي كتبته</div>${suggestHtml(l, i, 'rsugpick')}`)}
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
        ${ro ? '' : `<button class="oi-del" data-rdel="${i}">مسح الصنف</button>`}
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
  $('#rev-items').querySelectorAll('[data-rsugpick]').forEach((b) => b.addEventListener('click', () => {
    const l = reviewState.items[+b.dataset.rsugpick];
    if (!l) return;
    const sg = l.suggest;
    const res = applySuggest(l, sg);
    if (res === 'size') paintReview();
    else if (res) {
      if (l.typed && l.typed.trim()) saveAlias(l.typed, sg.id);
      paintReview();
    }
  }));
  $('#rev-items').querySelectorAll('[data-rsz]').forEach((b) => b.addEventListener('click', () => {
    const l = reviewState.items[+b.dataset.rsz];
    if (l && applySizePick(l, b.dataset.szid)) paintReview();
  }));
  $('#rev-items').querySelectorAll('[data-rsug]').forEach((b) => b.addEventListener('click', () => {
    const l = reviewState.items[+b.dataset.rsug];
    const pick = (l.suggestions || []).find((s) => s.id === b.dataset.item);
    if (!pick) return;
    Object.assign(l, { item_id: pick.id, code: pick.code, name: pick.name, unit: pick.unit, price: pick.price, custom: false, needs_review: false, suggestions: [] });
    paintReview();
  }));
  $('#rev-items').querySelectorAll('[data-rsug]').forEach((b) => b.addEventListener('click', () => {
    const l = reviewState.items[+b.dataset.rsug];
    if (l && l.typed) saveAlias(l.typed, b.dataset.item);
  }, { once: false }));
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
    if (reviewState.offer_id) {
      try {
        await api('/api/offers/' + reviewState.offer_id + '/worked', {
          method: 'POST', body: { kind: 'order', ref_id: reviewState.id, note: reviewState.offer_title || '' },
        });
        if (typeof loadOffers === 'function') loadOffers();
      } catch (e) { /* مش مشكلة لو ماسجّلش */ }
    }
    clearLocalDraft();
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
  if (offer && Array.isArray(offer.lines) && offer.lines.length) {
    ord.items = offer.lines.map((l) => ({
      item_id: l.item_id, code: l.code, name: l.name, unit: l.unit, price: l.price,
      qty: Number(l.qty) > 0 ? Number(l.qty) : 1, custom: !l.item_id,
      in_catalog: !!l.in_catalog, needs_review: false, suggestions: [], raw: l.raw || '', typed: l.typed || '',
    }));
    const meta = $('#ord-meta');
    if (meta) meta.textContent = 'طلبية عرض: ' + (offer.title || '');
  }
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
/* الزيارة مش بتتسجل هنا — بنفتح شيت الطلب وبنسجل الزيارة وقت الحفظ أو الإرسال */
async function saveVisitThenOrder() {
  const btn = $('#visit-save-order');
  btn.disabled = true;
  try {
    const pos = await ensurePosition(false);
    if (!pos) { toast('الموقع مش متاح — اسمح للمتصفح بالموقع الأول'); return; }
    pendingVisit = {
      pharmacy_id: $('#visit-pharmacy').value || null,
      pharmacy_name: $('#visit-pharmacy-name').value.trim(),
      lat: pos.lat, lng: pos.lng,
      photo: state.visitPhoto,
      note: $('#visit-note').value,
      source: 'manual',
    };
    closeModal('visit-modal');
    await openOrderSheet({ pharmacyId: pendingVisit.pharmacy_id });
    toast('سجّل الطلب — الزيارة هتتحفظ معاه');
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; }
}

/** يسجل الزيارة المؤجلة مرة واحدة (وقت حفظ أو إرسال الطلب) */
async function ensurePendingVisit() {
  if (!pendingVisit) return null;
  const payload = pendingVisit;
  pendingVisit = null;
  try {
    const r = await api('/api/visits', { method: 'POST', body: payload });
    if (typeof flushDeals === 'function') await flushDeals(r.visit.id, r.visit.pharmacy_id);
    ord.visit_id = r.visit.id;
    if (!ord.pharmacy_id && r.visit.pharmacy_id) {
      ord.pharmacy_id = r.visit.pharmacy_id;
      ord.pharmacy_name = r.visit.pharmacy_name;
      $('#ord-ph').textContent = ord.pharmacy_name;
    }
    await Promise.all([loadVisits(), loadPharmacies()]);
    return r.visit;
  } catch (e) { toast('الزيارة متسجلتش: ' + e.message); return null; }
}

$('#visit-save-order').addEventListener('click', saveVisitThenOrder);
$('#ord-ph-select').addEventListener('change', () => {
  ord.pharmacy_id = $('#ord-ph-select').value;
  const ph = state.pharmacies.find((p) => p.id === ord.pharmacy_id);
  ord.pharmacy_name = ph ? ph.name : '';
  $('#ord-ph').textContent = ord.pharmacy_name;
});


/* -------------------- عميل جديد في شاشة الطلب -------------------- */
let ordNewPhoto = null;

function syncOrdNewcust() {
  const sel = $('#ord-ph-select');
  const box = $('#ord-newcust');
  if (!sel || !box) return;
  box.classList.toggle('hidden', sel.value !== '__new__');
}
$('#ord-ph-select').addEventListener('change', syncOrdNewcust);

const ordNcBtn = $('#ord-nc-photo-btn');
if (ordNcBtn) ordNcBtn.addEventListener('click', () => { const i = $('#ord-nc-photo'); if (i) i.click(); });
const ordNcFile = $('#ord-nc-photo');
if (ordNcFile) ordNcFile.addEventListener('change', () => {
  const f = ordNcFile.files && ordNcFile.files[0];
  if (!f) return;
  readPhoto(f, '#ord-nc-preview', (data) => {
    ordNewPhoto = data;
    const b = $('#ord-nc-photo-btn');
    if (b) { const sp = b.querySelector('span'); if (sp) sp.textContent = 'الصورة اتاخدت ✓'; b.classList.add('done'); }
  });
});
const ordNcName = $('#ord-nc-name');
if (ordNcName) ordNcName.addEventListener('input', () => {
  if ($('#ord-ph-select').value === '__new__') ord.pharmacy_name = ordNcName.value.trim() || 'عميل جديد';
});

async function ensureOrderCustomer() {
  const sel = $('#ord-ph-select');
  if (!sel || sel.value !== '__new__') return;
  const errBox = $('#ord-nc-err');
  const fail = (m) => { if (errBox) { errBox.textContent = m; errBox.classList.remove('hidden'); } throw new Error(m); };
  if (errBox) errBox.classList.add('hidden');
  const nm = ($('#ord-nc-name').value || '').trim();
  if (!nm) fail('اكتب اسم العميل');
  const contact = (($('#ord-nc-contact') || {}).value || '').trim();
  const phone = ((($('#ord-nc-phone') || {}).value || '').replace(/[^0-9+]/g, ''));
  if (!contact) fail('اكتب اسم المسئول');
  if (!phone) fail('اكتب رقم التليفون');
  if (phone.length < 8 || phone.length > 15) fail('رقم التليفون مش صح');
  if (!ordNewPhoto) fail('صوّر يافطة المحل — الصورة مطلوبة');
  const pos = await new Promise((res) => {
    if (!navigator.geolocation) return res(null);
    navigator.geolocation.getCurrentPosition((p) => res(p.coords), () => res(null), { timeout: 9000, maximumAge: 60000 });
  });
  if (!pos) fail('فعّل الـGPS عشان نسجل مكان العميل الجديد');
  const ncType = (($('#ord-nc-type') || {}).value || 'pharmacy');
  const r = await api('/api/pharmacies', { method: 'POST', body: { name: nm, photo: ordNewPhoto, lat: pos.latitude, lng: pos.longitude, contact_name: contact, phone, type: ncType } });
  const ph = r && r.pharmacy;
  if (!ph) throw new Error('معرفتش أسجل العميل');
  if (typeof state !== 'undefined' && Array.isArray(state.pharmacies)) state.pharmacies.push(ph);
  ord.pharmacy_id = ph.id;
  ord.pharmacy_name = ph.name;
  const hdr = $('#ord-ph'); if (hdr) hdr.textContent = ph.name;
  sel.innerHTML = sel.innerHTML.replace('<option value="__new__">＋ عميل جديد</option>', '');
  const o = document.createElement('option');
  o.value = ph.id; o.textContent = ph.name + ' — بانتظار الاعتماد';
  sel.insertBefore(o, sel.firstChild);
  sel.value = ph.id;
  syncOrdNewcust();
}
