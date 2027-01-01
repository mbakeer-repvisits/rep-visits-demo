/* ==================================================================
   شاشة المندوب — التصميم الجديد: ربط الأزرار بالفلو الموجود
   القاعدة: كل زرار هنا بينادي على حاجة موجودة فعلًا في التطبيق
   (نفس الدوال ونفس المودالات). مفيش منطق جديد غير «التحصيل».
   ================================================================== */
(function () {
  const q = (s) => document.querySelector(s);
  const qa = (s) => Array.from(document.querySelectorAll(s));

  /* ------------------------------ الهيدر ------------------------------ */
  function paintHead() {
    const name = (state.user && state.user.name) || '—';
    const el = q('#rep-name');
    if (el && el.textContent !== name) el.textContent = name;
    const ini = q('#rh-initials');
    if (ini) {
      const parts = String(name).trim().split(/\s+/).filter(Boolean);
      const txt = (parts[0] ? parts[0][0] : '') + (parts[1] ? parts[1][0] : '');
      if (ini.textContent !== txt) ini.textContent = txt;
    }
    const d = q('#rh-date');
    if (d) {
      const txt = new Date().toLocaleDateString('ar-EG', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
      });
      if (d.textContent !== txt) d.textContent = txt;
    }
  }

  /* ------------------------------ الأرقام ------------------------------ */
  function salesToday() {
    if (typeof ord === 'undefined' || !ord.orders) return 0;
    const tk = typeof todayKey === 'function' ? todayKey() : '';
    return ord.orders
      .filter((o) => o.date === tk)
      .reduce((s, o) => s + Number((o.totals && o.totals.total) || 0), 0);
  }

  function remainingVisits() {
    return (state.pharmacies || [])
      .filter((p) => p.status === 'approved')
      .reduce((s, p) => s + Number(p.remaining || 0), 0);
  }

  function paintStats() {
    const v = q('#rh-visits');
    if (v) {
      const src = q('#visit-count');
      v.textContent = src ? src.textContent : '0';
    }
    const l = q('#rh-left');
    if (l) l.textContent = String(remainingVisits());
    const s = q('#rh-sales');
    if (s) s.textContent = Math.round(salesToday()).toLocaleString('en-US');

    // سطر الشيفت المكرر جنب الشارة بيتخفي وهو متوقف
    const ck = q('#clock');
    if (ck) ck.classList.toggle('hidden', ck.textContent.trim() === 'الشيفت متوقف');

    const badge = q('#rh-bell-count');
    const nc = q('#notif-count');
    if (badge) {
      const n = nc ? Number(nc.textContent || 0) : 0;
      badge.textContent = n ? String(n) : '';
      badge.classList.toggle('hidden', !n);
    }

    // أرقام شاشة التقارير
    const put = (id, val) => { const e = q(id); if (e) e.textContent = val; };
    const vc = q('#visit-count');
    const oc = q('#order-count');
    put('#r-visits', vc ? vc.textContent : '0');
    put('#r-orders', oc ? oc.textContent : '0');
    put('#r-sales', Math.round(salesToday()).toLocaleString('en-US'));
    put('#r-left', String(remainingVisits()));
    const sm = q('#st-month');
    const sp = q('#st-pos');
    put('#r-month', sm ? sm.textContent : '0');
    put('#r-pos', sp ? sp.textContent : '0');
  }
  setInterval(paintStats, 1500);
  setTimeout(paintStats, 400);

  /* --------------------------- التنقل والشاشات --------------------------- */
  function paintNav(name) {
    qa('.rh-nav button').forEach((b) => b.classList.toggle('on', b.dataset.nav === name));
  }

  const _openScreen = openScreen;
  openScreen = function (name) {
    _openScreen(name);
    if (name === 'map' && state.map) setTimeout(() => state.map.invalidateSize(), 140);
    paintNav(name === 'pharmacies' ? 'customers' : name === 'reports' ? 'reports' : name === 'settings' ? 'settings' : '');
  };
  const _closeScreens = closeScreens;
  closeScreens = function () {
    _closeScreens();
    paintNav('home');
  };

  qa('.rh-nav button').forEach((b) => {
    b.addEventListener('click', () => {
      const n = b.dataset.nav;
      if (n === 'home') { closeScreens(); return; }
      if (n === 'customers') { openScreen('pharmacies'); return; }
      if (n === 'reports') { openScreen('reports'); return; }
      if (n === 'settings') { openScreen('settings'); return; }
    });
  });

  qa('.rh-tile').forEach((b) => {
    b.addEventListener('click', () => {
      const a = b.dataset.act;
      if (a === 'customers') return openScreen('pharmacies');
      if (a === 'route') return openScreen('map');
      if (a === 'order') return typeof openOrderSheet === 'function' ? openOrderSheet({}) : null;
      if (a === 'collect') return openCollect();
      if (a === 'add') { const x = q('#add-ph-btn'); if (x) x.click(); return; }
      if (a === 'visits') return openScreen('visits');
    });
  });

  qa('.rh-stat').forEach((b) => {
    b.addEventListener('click', () => {
      const g = b.dataset.goto;
      if (g === 'visits') return openScreen('visits');
      if (g === 'pharmacies') return openScreen('pharmacies');
      if (g === 'reports') return openScreen('reports');
    });
  });

  const bell = q('#rh-bell');
  if (bell) bell.addEventListener('click', () => openScreen('notifs'));

  // أزرار التقارير والإعدادات بتضرب على نفس الأزرار الأصلية
  qa('[data-open-screen]').forEach((b) => {
    b.addEventListener('click', () => openScreen(b.dataset.openScreen));
  });
  qa('[data-click]').forEach((b) => {
    b.addEventListener('click', () => { const t = document.getElementById(b.dataset.click); if (t) t.click(); });
  });

  /* ------------------------------ خطوات الزيارة ------------------------------ */
  function showStep(step) {
    ['pick', 'newcust', 'act', 'form'].forEach((s) => {
      const el = document.getElementById('visit-step-' + s);
      if (el) el.classList.toggle('hidden', s !== step);
    });
    const sheet = document.querySelector('#visit-modal .sheet');
    if (sheet) sheet.scrollTop = 0;
  }
  window.rhShowStep = showStep;

  function nearestList() {
    const box = q('#visit-near-list');
    if (!box) return;
    const list = (state.pharmacies || [])
      .filter((p) => p.status === 'approved')
      .slice()
      .sort((a, b) => (a.distance_m == null ? Infinity : a.distance_m) - (b.distance_m == null ? Infinity : b.distance_m))
      .slice(0, 6);
    if (!list.length) {
      box.innerHTML = '<li class="empty" style="border:0">مفيش عملاء مسجلين لسه</li>';
      return;
    }
    box.innerHTML = list.map((p) => `
      <li data-pick="${p.id}">
        <span class="vn-name">${escapeHtml(p.name)}</span>
        <span class="vn-dist">${p.distance_m == null ? '' : fmtDist(p.distance_m)}</span>
      </li>`).join('');
    box.querySelectorAll('[data-pick]').forEach((li) => {
      li.addEventListener('click', () => pickCustomer(li.dataset.pick));
    });
  }

  let currentPh = null; // العميل المختار في الفلو

  function pickCustomer(id) {
    const p = (state.pharmacies || []).find((x) => x.id === id);
    if (!p) return;
    currentPh = p;
    const name = q('#visit-pharmacy-name');
    const hid = q('#visit-pharmacy');
    if (name) name.value = p.name;
    if (hid) hid.value = p.id;
    if (typeof syncVisitPharmacy === 'function') syncVisitPharmacy();
    if (typeof syncCodingGate === 'function') syncCodingGate();
    goAct();
  }

  function goAct() {
    const name = q('#visit-pharmacy-name');
    const label = q('#act-customer');
    if (label) label.textContent = name ? name.value.trim() : '—';
    const orderBtn = q('#visit-act-order');
    if (orderBtn) {
      const isNew = !(q('#visit-pharmacy') && q('#visit-pharmacy').value);
      orderBtn.disabled = isNew;
      const sub = orderBtn.querySelector('.vs-act-txt span');
      if (sub) sub.textContent = isNew ? 'العميل الجديد يتسجل الأول بعد الزيارة' : 'تفتح شاشة الطلبية';
    }
    showStep('act');
  }

  const _openVisitModal = openVisitModal;
  openVisitModal = async function (id) {
    currentPh = id ? (state.pharmacies || []).find((p) => p.id === id) || null : null;
    await _openVisitModal(id);
    if (id) { goAct(); return; }
    // الفلو بيبدأ باختيار العميل
    const name = q('#visit-pharmacy-name');
    const hid = q('#visit-pharmacy');
    if (name) name.value = '';
    if (hid) hid.value = '';
    if (typeof syncCodingGate === 'function') syncCodingGate();
    const nc = q('#nc-name'); if (nc) nc.value = '';
    nearestList();
    showStep('pick');
  };

  // اختيار عميل جديد: اسم بكتابة يدوية + صورة اليافطة (مطلوبة)
  const ncBtn = q('#visit-newcust-btn');
  if (ncBtn) ncBtn.addEventListener('click', () => {
    const e = q('#nc-err'); if (e) e.classList.add('hidden');
    showStep('newcust');
    const i = q('#nc-name'); if (i) setTimeout(() => i.focus(), 120);
  });
  const ncBack = q('#nc-back');
  if (ncBack) ncBack.addEventListener('click', () => showStep('pick'));
  const ncPhotoBtn = q('#nc-photo-btn');
  if (ncPhotoBtn) ncPhotoBtn.addEventListener('click', () => { const i = q('#nc-photo'); if (i) i.click(); });
  const ncPhoto = q('#nc-photo');
  let ncPhotoData = null;
  if (ncPhoto) {
    ncPhoto.addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      readPhoto(f, '#nc-photo-preview', (d) => {
        ncPhotoData = d;
        const b = q('#nc-photo-btn');
        if (b) { b.classList.add('done'); const s = b.querySelector('span'); if (s) s.textContent = 'تم تصوير اليافطة ✓'; }
      });
    });
  }
  const ncGo = q('#nc-continue');
  if (ncGo) ncGo.addEventListener('click', () => {
    const nameEl = q('#nc-name');
    const name = nameEl ? nameEl.value.trim() : '';
    const err = q('#nc-err');
    const fail = (m) => { if (err) { err.textContent = m; err.classList.remove('hidden'); } toast(m); };
    if (name.length < 2) return fail('اكتب اسم العميل بخط إيدك');
    if (!ncPhotoData) return fail('صوّر يافطة المحل الأول');
    if (err) err.classList.add('hidden');
    currentPh = null;
    if (q('#visit-pharmacy-name')) q('#visit-pharmacy-name').value = name;
    if (q('#visit-pharmacy')) q('#visit-pharmacy').value = '';
    state.visitPhoto = ncPhotoData;
    const prev = q('#visit-photo-preview');
    if (prev) { prev.src = ncPhotoData; prev.classList.remove('hidden'); }
    if (typeof syncCodingGate === 'function') syncCodingGate();
    goAct();
  });

  // متابعة من خطوة الاختيار (لو كتب الاسم بإيده)
  const contBtn = q('#visit-continue');
  if (contBtn) contBtn.addEventListener('click', () => {
    const nameEl = q('#visit-pharmacy-name');
    const name = nameEl ? nameEl.value.trim() : '';
    if (!name) return toast('اختار عميل أو اكتب اسمه');
    const exact = (state.pharmacies || []).find((p) => p.name.trim() === name);
    if (exact) return pickCustomer(exact.id);
    const e = q('#nc-err'); if (e) e.classList.add('hidden');
    const nc = q('#nc-name'); if (nc) nc.value = name;
    showStep('newcust');
  });

  const actChange = q('#act-change');
  if (actChange) actChange.addEventListener('click', () => { nearestList(); showStep('pick'); });

  const actVisit = q('#visit-act-visit');
  if (actVisit) actVisit.addEventListener('click', () => {
    // زيارة بسيطة: زرار تأكيد واحد بس — من غير ملاحظة/سبب/صورة
    const f = q('#visit-step-form');
    if (f) f.classList.add('visit-simple');
    const sv = q('#visit-save');
    if (sv) sv.textContent = 'تأكيد الزيارة';
    const rs = q('#visit-reason');
    if (rs) rs.value = 'visit_only';
    const fc = q('#form-cust');
    if (fc) {
      const nm = (q('#visit-pharmacy-name') ? q('#visit-pharmacy-name').value.trim() : '')
        || (q('#act-customer') ? q('#act-customer').textContent.trim() : '');
      fc.textContent = nm || 'العميل';
      fc.classList.remove('hidden');
    }
    showStep('form');
  });
  const actOrder = q('#visit-act-order');
  if (actOrder) actOrder.addEventListener('click', () => {
    const pid = q('#visit-pharmacy') ? q('#visit-pharmacy').value : '';
    if (!pid) return toast('العميل الجديد يتسجل الأول');
    closeModal('visit-modal');
    if (typeof openOrderSheet === 'function') openOrderSheet({ pharmacyId: pid });
  });
  const actCollect = q('#visit-act-collect');
  if (actCollect) actCollect.addEventListener('click', () => {
    const pid = q('#visit-pharmacy') ? q('#visit-pharmacy').value : '';
    const nm = q('#visit-pharmacy-name') ? q('#visit-pharmacy-name').value.trim() : '';
    openCollect(pid, nm);
  });

  /* ------------------------------ تحصيل مالي ------------------------------ */
  let colList = [];

  function fillColCustomers(pid, nm) {
    const sel = q('#col-cust');
    if (!sel) return;
    const list = (state.pharmacies || []).slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    sel.innerHTML = list.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('');
    if (pid) {
      sel.value = pid;
    } else if (nm) {
      // عميل جديد مش متسجل — بنضيفه كاختيار مؤقت
      const o = document.createElement('option');
      o.value = '__new__';
      o.textContent = nm;
      sel.appendChild(o);
      sel.value = '__new__';
      sel.dataset.newname = nm;
    }
  }

  function openCollect(pid, nm) {
    fillColCustomers(pid, nm);
    const cn = q('#col-cust-name');
    const cs = q('#col-cust');
    if (cn && cs) cn.textContent = (cs.options[cs.selectedIndex] || {}).text || nm || 'العميل';
    if (cs && !cs.dataset.nameBound) {
      cs.dataset.nameBound = '1';
      cs.addEventListener('change', () => {
        const el = q('#col-cust-name');
        if (el) el.textContent = (cs.options[cs.selectedIndex] || {}).text || 'العميل';
      });
    }
    const note = q('#col-note'); if (note) note.value = '';
    const err = q('#col-err'); if (err) err.classList.add('hidden');
    const t = new Date();
    const d = q('#col-date');
    if (d) d.value = new Date(t.getTime() + 86400000).toISOString().slice(0, 10);
    const tm = q('#col-time');
    if (tm) tm.value = '10:00';
    paintQuickDates();
    const m = q('#collect-modal');
    if (m) m.classList.remove('hidden');
  }
  window.rhOpenCollect = openCollect;

  function paintQuickDates() {
    const d = q('#col-date');
    if (!d) return;
    const today = new Date().toISOString().slice(0, 10);
    const tmr = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const aft = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    qa('.col-quick button').forEach((b) => {
      const v = b.dataset.d;
      b.dataset.val = v === 'today' ? today : v === 'tomorrow' ? tmr : aft;
      b.classList.toggle('on', d.value === b.dataset.val);
    });
  }
  qa('.col-quick button').forEach((b) => {
    b.addEventListener('click', () => {
      const d = q('#col-date');
      if (d) d.value = b.dataset.val || '';
      paintQuickDates();
    });
  });

  const colSave = q('#col-save');
  if (colSave) colSave.addEventListener('click', async () => {
    const sel = q('#col-cust');
    const dateEl = q('#col-date');
    const timeEl = q('#col-time');
    const err = q('#col-err');
    const fail = (m) => { if (err) { err.textContent = m; err.classList.remove('hidden'); } toast(m); };
    if (!dateEl.value) return fail('حدد يوم التحصيل');
    if (!timeEl.value) return fail('حدد الساعة');
    const due = new Date(dateEl.value + 'T' + timeEl.value + ':00');
    if (isNaN(due.getTime())) return fail('التاريخ أو الوقت مش صح');
    const pid = sel.value === '__new__' ? null : sel.value;
    const pname = sel.value === '__new__' ? (sel.dataset.newname || '') : (sel.options[sel.selectedIndex] || {}).text;
    colSave.disabled = true;
    try {
      await api('/api/collections', {
        method: 'POST',
        body: {
          pharmacy_id: pid,
          pharmacy_name: pname,
          note: q('#col-note').value,
          amount: q('#col-amount') ? q('#col-amount').value.trim() : '',
          due_at: due.toISOString(),
        },
      });
      closeModal('collect-modal');
      toast('موعد التحصيل اتسجل ✓ — هنفكّرك قبله');
      await loadCollections();
    } catch (e) { fail(e.message || 'الموعد متسجلش'); }
    finally { colSave.disabled = false; }
  });

  function fmtDue(c) {
    const d = new Date(c.due_at);
    const day = d.toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long' });
    const time = d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    return day + ' — ' + time;
  }

  async function loadCollections() {
    if (!state.token || !state.user) return;   // قبل الدخول مفيش طلبات
    try {
      const r = await api('/api/collections');
      colList = (r.collections || []).filter((c) => c.status !== 'done');
    } catch (e) { colList = []; }
    paintReminder();
    paintColList();
  }

  function paintReminder() {
    const box = q('#rh-remind');
    if (!box) return;
    const now = Date.now();
    const due = colList
      .filter((c) => {
        const at = new Date(c.remind_at || c.due_at).getTime();
        return at <= now && new Date(c.due_at).getTime() > now - 12 * 3600 * 1000;
      })
      .sort((a, b) => new Date(a.due_at) - new Date(b.due_at));
    if (!due.length) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    const c = due[0];
    box.classList.remove('hidden');
    box.innerHTML = `
      <div class="rr-ico">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <path d="M6 9a6 6 0 1 1 12 0c0 4 1.5 5.5 2 6H4c.5-.5 2-2 2-6z"/><path d="M10 19a2 2 0 0 0 4 0"/>
        </svg>
      </div>
      <div class="rh-remind-txt">
        <b>تذكير تحصيل: ${escapeHtml(c.pharmacy_name)}</b>
        <span>${escapeHtml(fmtDue(c))}${due.length > 1 ? ' · وعندك ' + (due.length - 1) + ' كمان' : ''}</span>
        <div class="rh-remind-act">
          <button class="p" data-col-done="${c.id}">تم التحصيل</button>
          <button data-col-all="1">كل التحصيلات</button>
        </div>
      </div>`;
    const d = box.querySelector('[data-col-done]');
    if (d) d.addEventListener('click', () => markCollected(d.dataset.colDone));
    const all = box.querySelector('[data-col-all]');
    if (all) all.addEventListener('click', () => openScreen('reports'));
  }

  async function markCollected(id) {
    try {
      await api('/api/collections/' + id + '/done', { method: 'POST', body: {} });
      toast('اتقفل ✓');
      await loadCollections();
    } catch (e) { toast(e.message || 'معرفتش أقفل الموعد'); }
  }

  function paintColList() {
    const box = q('#col-list');
    if (!box) return;
    const sec = q('#col-sec');
    if (!colList.length) {
      box.innerHTML = '';
      if (sec) sec.classList.add('hidden');
      return;
    }
    if (sec) sec.classList.remove('hidden');
    box.innerHTML = colList
      .slice()
      .sort((a, b) => new Date(a.due_at) - new Date(b.due_at))
      .map((c) => `<li>
        <div class="cl-main">
          <b>${escapeHtml(c.pharmacy_name)}</b>
          <span>${escapeHtml(c.note || 'تحصيل مالي')}</span>
        </div>
        <span class="cl-due">${escapeHtml(fmtDue(c))}</span>
        <button class="btn ghost small" data-col-done2="${c.id}" type="button">تم</button>
      </li>`).join('');
    box.querySelectorAll('[data-col-done2]').forEach((b) => {
      b.addEventListener('click', () => markCollected(b.dataset.colDone2));
    });
  }

  setTimeout(loadCollections, 1500);
  setInterval(loadCollections, 60000);

  /* ------------------------------ تشغيل ------------------------------ */
  document.addEventListener('rv:entered', () => { paintHead(); paintStats(); });
  // enterApp بيشتغل قبل ما الملف ده يتحمّل غالبًا — بنرسم على طول ونكرر
  paintHead();
  setTimeout(paintHead, 800);
  setInterval(paintHead, 3000);
  // أول ما اسم المندوب يوصل من السيرفر، بنعيد رسم الهيدر
  const nameEl = q('#rep-name');
  if (nameEl && window.MutationObserver) {
    new MutationObserver(paintHead).observe(nameEl, { childList: true, characterData: true, subtree: true });
  }
  paintNav('home');
})();
