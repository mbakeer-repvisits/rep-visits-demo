/* مطالبات الشركات (تحصيلات) — شاشة كاملة جوه لوحة المالك */
(function () {
  const CLM_STATUS_AR = { draft: 'مسودة', due: 'مستحقة', partial: 'مدفوعة جزئيًا', paid: 'مدفوعة', overdue: 'متأخرة', cancelled: 'ملغاة' };
  const METHOD_AR = { cash: 'كاش', instapay: 'إنستاباي', bank: 'تحويل بنكي', cheque: 'شيك', other: 'أخرى' };
  let CLM = { company_id: '', company_name: '', from: '', to: '', status: 'all', claims: [], totals: {}, aging: {}, aging_labels: [] };
  let OPEN_DETAIL = null;

  const css = document.createElement('style');
  css.textContent = `
  #clm-screen{position:fixed;inset:0;background:#f4f7f5;z-index:60;overflow:auto;padding:18px 16px 40px;display:none;direction:rtl}
  #clm-screen.on{display:block}
  #clm-screen .clm-wrap{max-width:1100px;margin:0 auto}
  #clm-screen .clm-top{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px}
  #clm-screen .clm-top h2{margin:0;font-size:19px}
  #clm-screen .clm-top .sp{flex:1}
  #clm-screen .clm-filters{display:flex;gap:8px;flex-wrap:wrap;align-items:end;background:#fff;border:1px solid #e3ece8;border-radius:14px;padding:12px;margin-bottom:12px}
  #clm-screen .clm-filters label{display:block;font-size:11px;font-weight:800;color:#5b6b64;margin-bottom:4px}
  #clm-screen input,#clm-screen select,#clm-screen textarea{border:1px solid #dbe6e1;border-radius:10px;padding:8px 10px;font:inherit;background:#fff}
  #clm-screen .clm-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:12px}
  #clm-screen .clm-kpi{background:#fff;border:1px solid #e3ece8;border-radius:14px;padding:12px}
  #clm-screen .clm-kpi .l{font-size:11px;color:#5b6b64;font-weight:800}
  #clm-screen .clm-kpi .v{font-size:20px;font-weight:900;margin-top:4px}
  #clm-screen .clm-kpi.bad .v{color:#c0392b}
  #clm-screen .clm-kpi.ok .v{color:#0e7c66}
  #clm-screen .clm-aging{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}
  #clm-screen .clm-aging span{background:#fff;border:1px solid #e3ece8;border-radius:999px;padding:6px 12px;font-size:12px;font-weight:700}
  #clm-screen .clm-aging span b{color:#0e7c66}
  #clm-screen .clm-card{background:#fff;border:1px solid #e3ece8;border-radius:16px;padding:12px;margin-bottom:12px}
  #clm-screen table{width:100%;border-collapse:collapse;font-size:13px}
  #clm-screen th,#clm-screen td{padding:9px 8px;border-bottom:1px solid #eef3f1;text-align:right;white-space:nowrap}
  #clm-screen th{background:#f7faf9;font-size:12px;color:#4a5a53}
  #clm-screen tr.row:hover{background:#f9fcfb}
  #clm-screen .st{display:inline-block;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:800}
  #clm-screen .st.due{background:#eef4ff;color:#2d5bd1}
  #clm-screen .st.overdue{background:#fdeceb;color:#c0392b}
  #clm-screen .st.partial{background:#fff6e5;color:#a86900}
  #clm-screen .st.paid{background:#e8f6f1;color:#0e7c66}
  #clm-screen .st.draft{background:#f1f2f4;color:#5b6b64}
  #clm-screen .st.cancelled{background:#f4f4f4;color:#9aa5a0;text-decoration:line-through}
  #clm-screen .detail{background:#f8fbfa;padding:10px 12px;border-radius:12px;margin:6px 0 12px;font-size:12px}
  #clm-screen .detail ul{margin:6px 0 0;padding-inline-start:16px}
  #clm-screen .clm-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
  #clm-screen .clm-form .full{grid-column:1/-1}
  #clm-screen .acts{display:flex;gap:6px;flex-wrap:nowrap;white-space:nowrap}
  #clm-screen .table-wrap{overflow-x:auto}
  #clm-screen table{min-width:940px}
  #clm-screen .empty{padding:22px;text-align:center;color:#7b8a83}
  #clm-modal{position:fixed;inset:0;background:rgba(10,30,24,.45);z-index:70;display:none;align-items:center;justify-content:center;padding:16px}
  #clm-modal.on{display:flex}
  #clm-modal .box{background:#fff;border-radius:18px;padding:16px;max-width:420px;width:100%}
  #clm-modal h3{margin:0 0 10px;font-size:16px}
  `;
  document.head.appendChild(css);

  const screen = document.createElement('div');
  screen.id = 'clm-screen';
  screen.innerHTML = '<div class="clm-wrap"><div id="clm-body"></div></div>';
  document.body.appendChild(screen);

  const modal = document.createElement('div');
  modal.id = 'clm-modal';
  modal.innerHTML = '<div class="box"><h3 id="clm-modal-title">تسجيل دفعة</h3><div id="clm-modal-body"></div></div>';
  document.body.appendChild(modal);

  const ar = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const dt = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—');
  const todayKey = () => {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  };

  function monthStartKey(offset) {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() + (offset || 0));
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-01';
  }
  function monthEndKey(offset) {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() + (offset || 0) + 1);
    d.setDate(0);
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function chip(st) {
    return '<span class="st ' + st + '">' + (CLM_STATUS_AR[st] || st) + '</span>';
  }

  function agingChips() {
    const labels = CLM.aging_labels || [];
    return '<div class="clm-aging">' + labels.map((a) =>
      '<span>' + a.label + ': <b>' + ar(CLM.aging[a.key] || 0) + '</b></span>').join('') + '</div>';
  }

  function render() {
    const t = CLM.totals || {};
    const rows = CLM.claims || [];
    const body = document.getElementById('clm-body');
    body.innerHTML = `
      <div class="clm-top">
        <button class="btn ghost small" type="button" onclick="closeClaims()">→ رجوع</button>
        <h2>مطالبات ${esc(CLM.company_name || '')}</h2>
        <div class="sp"></div>
        <button class="btn primary small" type="button" onclick="openClaimForm()">＋ مطالبة جديدة</button>
        <button class="btn ghost small" type="button" onclick="downloadClaimsSheet()">⤓ نزّل شيت</button>
      </div>
      <div class="clm-filters">
        <div><label>من تاريخ</label><input type="date" id="clm-from" value="${esc(CLM.from)}"></div>
        <div><label>إلى تاريخ</label><input type="date" id="clm-to" value="${esc(CLM.to)}"></div>
        <div><label>الحالة</label><select id="clm-status">
          <option value="all"${CLM.status === 'all' ? ' selected' : ''}>كل الحالات</option>
          <option value="open"${CLM.status === 'open' ? ' selected' : ''}>المفتوحة</option>
          <option value="overdue"${CLM.status === 'overdue' ? ' selected' : ''}>متأخرة</option>
          <option value="partial"${CLM.status === 'partial' ? ' selected' : ''}>مدفوعة جزئيًا</option>
          <option value="paid"${CLM.status === 'paid' ? ' selected' : ''}>مدفوعة</option>
          <option value="draft"${CLM.status === 'draft' ? ' selected' : ''}>مسودة</option>
          <option value="cancelled"${CLM.status === 'cancelled' ? ' selected' : ''}>ملغاة</option>
        </select></div>
        <button class="btn primary small" type="button" onclick="applyClaimFilters()">تطبيق</button>
        <button class="btn ghost small" type="button" onclick="setClaimPeriod('month')">الشهر ده</button>
        <button class="btn ghost small" type="button" onclick="setClaimPeriod('year')">السنة دي</button>
        <button class="btn ghost small" type="button" onclick="setClaimPeriod('all')">الكل</button>
      </div>
      <div class="clm-kpis">
        <div class="clm-kpi"><div class="l">إجمالي المطالبات</div><div class="v">${ar(t.amount)}</div></div>
        <div class="clm-kpi ok"><div class="l">المحصّل</div><div class="v">${ar(t.paid)}</div></div>
        <div class="clm-kpi"><div class="l">المستحق</div><div class="v">${ar(t.remaining)}</div></div>
        <div class="clm-kpi bad"><div class="l">منه متأخر (${ar(t.overdue_count)} مطالبة)</div><div class="v">${ar(t.overdue_remaining)}</div></div>
        <div class="clm-kpi"><div class="l">مطالبات مفتوحة</div><div class="v">${ar(t.open_count)}</div></div>
      </div>
      ${agingChips()}
      <div class="clm-card" id="clm-form-box" style="display:none"></div>
      <div class="clm-card">
        <div class="table-wrap"><table>
          <thead><tr><th>رقم المطالبة</th><th>الفترة</th><th>المبلغ</th><th>المدفوع</th><th>المتبقي</th><th>الاستحقاق</th><th>الحالة</th><th>أيام التأخير</th><th>إجراءات</th></tr></thead>
          <tbody>${rows.length ? rows.map(rowHtml).join('') : '<tr><td colspan="9"><div class="empty">مفيش مطالبات في الفترة دي</div></td></tr>'}</tbody>
        </table></div>
      </div>`;
  }

  function rowHtml(r) {
    const open = OPEN_DETAIL === r.id;
    let html = `<tr class="row">
      <td><b dir="ltr">${esc(r.no)}</b></td>
      <td>${dt(r.period_from)} — ${dt(r.period_to)}</td>
      <td>${ar(r.amount)}</td>
      <td>${ar(r.paid)}</td>
      <td><b>${ar(r.remaining)}</b></td>
      <td>${dt(r.due_date)}</td>
      <td>${chip(r.status)}</td>
      <td>${r.days_late ? r.days_late + ' يوم' : '—'}</td>
      <td><div class="acts">
        ${r.status !== 'paid' && r.status !== 'cancelled' ? `<button class="btn primary small" type="button" onclick="openClaimPayment('${r.id}')">دفعة</button>` : ''}
        <button class="btn ghost small" type="button" onclick="toggleClaimDetail('${r.id}')">${open ? 'إخفاء' : 'تفاصيل'}</button>
        ${r.status !== 'cancelled' ? `<button class="btn ghost small" type="button" onclick="cancelClaim('${r.id}')">إلغاء</button>` : ''}
      </div></td>
    </tr>`;
    if (open) {
      const pays = r.payments || [];
      html += `<tr><td colspan="9"><div class="detail">
        <div><b>ملاحظات:</b> ${esc(r.notes || '—')}</div>
        ${r.attachment && r.attachment.name ? `<div><b>مرفق:</b> ${esc(r.attachment.name)}</div>` : ''}
        <div style="margin-top:6px"><b>الدفعات (${pays.length}):</b></div>
        ${pays.length ? '<ul>' + pays.map((p) => `<li>${dt(p.paid_at)} — ${ar(p.amount)} ج.م · ${METHOD_AR[p.method] || 'كاش'}${p.note ? ' · ' + esc(p.note) : ''}</li>`).join('') + '</ul>' : '<div class="small muted">مفيش دفعات لسه</div>'}
      </div></td></tr>`;
    }
    return html;
  }

  async function load() {
    const qs = new URLSearchParams({ company_id: CLM.company_id, from: CLM.from, to: CLM.to, status: CLM.status });
    const d = await api('/api/owner/claims?' + qs.toString());
    CLM.claims = d.claims || [];
    CLM.totals = d.totals || {};
    CLM.aging = d.aging || {};
    CLM.aging_labels = d.aging_labels || [];
    if (d.company_id) CLM.company_id = d.company_id;
    render();
  }

  window.claimsCellHtml = function (c) {
    const k = c.claims || {};
    const due = Number(k.due) || 0;
    const over = Number(k.overdue) || 0;
    const open = Number(k.open) || 0;
    return '<div><b>' + ar(due) + '</b> <span class="small muted">مستحق</span>' +
      (over ? '<div class="small" style="color:#c0392b;font-weight:800">متأخر ' + ar(over) + '</div>' : '') +
      '<div class="small muted">' + open + ' مطالبة مفتوحة</div>' +
      '<button class="btn ghost small" type="button" style="margin-top:4px" onclick="openClaims(\'' + c.id + '\')">مطالبات الشركة</button></div>';
  };

  window.renderClaimsKpi = function (o) {
    const c = (o && o.claims) || {};
    const v = document.getElementById('ov-claims');
    const sub = document.getElementById('ov-claims-sub');
    if (!v) return;
    v.textContent = ar(c.outstanding) + ' ج.م';
    if (sub) sub.textContent = c.overdue ? ('منه متأخر ' + ar(c.overdue) + ' · ' + (c.open_count || 0) + ' مطالبة مفتوحة') : ((c.open_count || 0) + ' مطالبة مفتوحة');
  };

  window.openClaims = async function (companyId, companyName) {
    CLM.company_id = companyId || '';
    CLM.company_name = companyName || ((window.COMPANIES || []).find((c) => c.id === companyId) || {}).name || '';
    CLM.from = monthStartKey(-5);
    CLM.to = monthEndKey(0);
    CLM.status = 'all';
    OPEN_DETAIL = null;
    screen.classList.add('on');
    try { await load(); } catch (e) { document.getElementById('clm-body').innerHTML = '<div class="clm-card">' + esc(e.message) + '</div>'; }
  };
  window.closeClaims = function () { screen.classList.remove('on'); if (window.loadCompanies) loadCompanies(); if (window.loadOverview) loadOverview(); };
  window.applyClaimFilters = async function () {
    CLM.from = document.getElementById('clm-from').value || '';
    CLM.to = document.getElementById('clm-to').value || '';
    CLM.status = document.getElementById('clm-status').value || 'all';
    try { await load(); } catch (e) { toast(e.message); }
  };
  window.setClaimPeriod = async function (kind) {
    if (kind === 'month') { CLM.from = monthStartKey(0); CLM.to = monthEndKey(0); }
    else if (kind === 'year') { CLM.from = todayKey().slice(0, 4) + '-01-01'; CLM.to = todayKey(); }
    else { CLM.from = ''; CLM.to = ''; }
    try { await load(); } catch (e) { toast(e.message); }
  };
  window.toggleClaimDetail = function (id) { OPEN_DETAIL = OPEN_DETAIL === id ? null : id; render(); };

  window.openClaimForm = function () {
    const box = document.getElementById('clm-form-box');
    box.style.display = 'block';
    box.innerHTML = `<div style="font-weight:900;margin-bottom:8px">مطالبة جديدة</div>
      <div class="clm-form">
        <div><label class="small">من</label><input type="date" id="clm-n-from" value="${monthStartKey(0)}"></div>
        <div><label class="small">إلى</label><input type="date" id="clm-n-to" value="${monthEndKey(0)}"></div>
        <div><label class="small">المبلغ (ج.م)</label><input type="number" min="0" step="0.01" id="clm-n-amount" placeholder="0"></div>
        <div><label class="small">تاريخ الاستحقاق</label><input type="date" id="clm-n-due" value="${monthEndKey(0)}"></div>
        <div><label class="small">الحالة</label><select id="clm-n-status"><option value="due">مستحقة</option><option value="draft">مسودة</option></select></div>
        <div class="full"><label class="small">ملاحظات</label><input id="clm-n-notes" placeholder="مثال: فرق أسعار فبراير"></div>
        <div class="full acts"><button class="btn primary small" type="button" onclick="saveClaim()">حفظ المطالبة</button><button class="btn ghost small" type="button" onclick="document.getElementById('clm-form-box').style.display='none'">إلغاء</button></div>
      </div>`;
  };

  window.saveClaim = async function () {
    const body = {
      company_id: CLM.company_id,
      period_from: document.getElementById('clm-n-from').value,
      period_to: document.getElementById('clm-n-to').value,
      amount: document.getElementById('clm-n-amount').value,
      due_date: document.getElementById('clm-n-due').value,
      status: document.getElementById('clm-n-status').value,
      notes: document.getElementById('clm-n-notes').value,
    };
    if (!(Number(body.amount) > 0)) { toast('اكتب مبلغ المطالبة'); return; }
    try {
      await api('/api/owner/claims', { method: 'POST', body: JSON.stringify(body) });
      toast('المطالبة اتسجلت ✓');
      await load();
    } catch (e) { toast(e.message); }
  };

  window.cancelClaim = async function (id) {
    if (!confirm('تلغي المطالبة دي؟')) return;
    try { await api('/api/owner/claims/' + id, { method: 'PATCH', body: JSON.stringify({ status: 'cancelled' }) }); toast('اتلغت'); await load(); }
    catch (e) { toast(e.message); }
  };

  window.openClaimPayment = function (id) {
    const c = (CLM.claims || []).find((x) => x.id === id);
    if (!c) return;
    document.getElementById('clm-modal-title').textContent = 'تسجيل دفعة — ' + c.no;
    document.getElementById('clm-modal-body').innerHTML = `
      <div class="small muted" style="margin-bottom:8px">المتبقي: <b>${ar(c.remaining)}</b> ج.م</div>
      <div class="clm-form">
        <div><label class="small">المبلغ</label><input type="number" min="0" step="0.01" id="clm-p-amount" value="${c.remaining}"></div>
        <div><label class="small">التاريخ</label><input type="date" id="clm-p-date" value="${todayKey()}"></div>
        <div><label class="small">طريقة الدفع</label><select id="clm-p-method">
          <option value="cash">كاش</option><option value="instapay">إنستاباي</option><option value="bank">تحويل بنكي</option><option value="cheque">شيك</option><option value="other">أخرى</option>
        </select></div>
        <div class="full"><label class="small">ملاحظة</label><input id="clm-p-note" placeholder="اختياري"></div>
        <div class="full acts"><button class="btn primary small" type="button" onclick="saveClaimPayment('${id}')">حفظ الدفعة</button><button class="btn ghost small" type="button" onclick="closeClaimModal()">إلغاء</button></div>
      </div>`;
    modal.classList.add('on');
  };
  window.closeClaimModal = function () { modal.classList.remove('on'); };

  window.saveClaimPayment = async function (id) {
    const body = {
      amount: document.getElementById('clm-p-amount').value,
      paid_at: document.getElementById('clm-p-date').value,
      method: document.getElementById('clm-p-method').value,
      note: document.getElementById('clm-p-note').value,
    };
    if (!(Number(body.amount) > 0)) { toast('اكتب مبلغ الدفعة'); return; }
    try {
      await api('/api/owner/claims/' + id + '/payments', { method: 'POST', body: JSON.stringify(body) });
      closeClaimModal();
      toast('الدفعة اتسجلت ✓');
      await load();
    } catch (e) { toast(e.message); }
  };

  window.downloadClaimsSheet = async function () {
    const qs = new URLSearchParams({ company_id: CLM.company_id, from: CLM.from, to: CLM.to });
    try {
      const res = await fetch('/api/owner/claims.xlsx?' + qs.toString(), { headers: token ? { Authorization: 'Bearer ' + token } : {} });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || 'التصدير فشل');
      }
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'مطالبات-' + (CLM.company_name || 'شركة') + '-' + (CLM.from || 'البداية') + '-' + (CLM.to || todayKey()) + '.xlsx';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      toast('الشيت اتنزّل ✓');
    } catch (e) { toast(e.message); }
  };
})();
