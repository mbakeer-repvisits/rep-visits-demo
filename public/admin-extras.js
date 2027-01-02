/* ============ لوحة مسئول الشركة: العملاء + الديلات + الساعات + المسار + العروض + الإعدادات ============ */

/* ------------------------- عملاء محتاجين زيارة ------------------------- */
let staleTimer = null;

async function loadStale(notify) {
  const daysEl = $('#stale-days');
  if (!daysEl) return;
  const days = Number(daysEl.value) || 7;
  const branchSel = $('#stale-branch');
  const branch = branchSel ? branchSel.value : '';
  try {
    const r = await api('/api/admin/stale?days=' + days + (branch ? '&branch=' + encodeURIComponent(branch) : ''));
    if (branchSel) {
      const cur = branchSel.value;
      branchSel.innerHTML = ['<option value="">كل الفروع</option>']
        .concat((r.branches || []).map((b) => `<option value="${esc(b)}">${esc(b)}</option>`))
        .join('');
      branchSel.value = cur || '';
    }
    $('#stale-sum').textContent = r.count
      ? `${r.count} عميل معتمدة محتاجة زيارة (${r.days} يوم)`
      : 'كل العملاء اتزاروا في الفترة دي ✓';
    $('#stale-list').innerHTML = r.customers.length
      ? r.customers.slice(0, 12).map((c) => `<li>
          <div class="v-main" style="flex:0 0 auto;min-width:150px">
            <div class="v-name">${esc(c.name)}</div>
            <div class="v-note">${esc(c.area)}${c.coded_by_name && c.coded_by_name !== '—' ? ' · كوّده ' + esc(c.coded_by_name) : ''}</div>
            <div class="v-note">${c.last_visit_date ? 'آخر زيارة ' + c.last_visit_date + ' (' + c.days_since + ' يوم)' : 'مفيش زيارات مسجلة'}</div>
          </div>
          <div style="flex:1;display:flex;align-items:center;justify-content:center">
            <span style="font-size:13px;font-weight:800;background:#eef6f3;color:#1f6f5c;border:1px solid #cfe6df;border-radius:10px;padding:5px 14px;white-space:nowrap">فرع ${esc(c.coded_by_branch || '—')}</span>
          </div>
          <span class="tag wait">${c.last_visit_date ? c.days_since + ' يوم' : 'جديد'}</span>
        </li>`).join('')
      : '<li class="empty">مفيش عملاء متأخرين</li>';
    if (notify && r.count && window.Notification && Notification.permission === 'granted') {
      new Notification('عملاء محتاجين زيارة', { body: `${r.count} عميل عدى عليها أكتر من ${r.days} يوم من غير زيارة` });
    }
  } catch (e) { /* تجاهل */ }
}

if ($('#stale-days')) $('#stale-days').addEventListener('change', () => loadStale(false));
if ($('#stale-branch')) $('#stale-branch').addEventListener('change', () => loadStale(false));

function staleParams() {
  const daysEl = $('#stale-days');
  if (!daysEl) return;
  const days = Number(daysEl.value) || 7;
  const branch = $('#stale-branch') ? $('#stale-branch').value : '';
  return { days, branch };
}

async function downloadStaleXlsx() {
  const { days, branch } = staleParams();
  const tk = localStorage.getItem('rv_admin_token');
  const url = '/api/admin/stale.xlsx?days=' + days + (branch ? '&branch=' + encodeURIComponent(branch) : '');
  const res = await fetch(url, { headers: { Authorization: 'Bearer ' + tk } });
  if (!res.ok) throw new Error('مش قادر أعمل الملف');
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'عملاء-محتاجين-زيارة-' + days + '-يوم' + (branch ? '-' + branch : '') + '.xlsx';
  document.body.appendChild(a);
  a.click();
  a.remove();
  return { days, branch };
}

document.addEventListener('click', async (e) => {
  const xl = e.target.closest && e.target.closest('#stale-xlsx');
  if (xl) {
    xl.disabled = true;
    try { await downloadStaleXlsx(); toast('ملف الإكسل نزل ✓'); }
    catch (err) { toast(err.message); }
    finally { xl.disabled = false; }
    return;
  }
  const al = e.target.closest && e.target.closest('#stale-alert');
  if (al) {
    const { days, branch } = staleParams();
    al.disabled = true;
    try {
      const r = await api('/api/admin/stale/notify', { method: 'POST', body: { days, branch } });
      toast(`التنبيه اتبعت لـ${r.count} عميل ✓`);
    } catch (err) { toast(err.message); }
    finally { al.disabled = false; }
    return;
  }
  const wa = e.target.closest && e.target.closest('#stale-wa');
  if (wa) {
    wa.disabled = true;
    try {
      const { days, branch } = await downloadStaleXlsx();
      const text =
        'عملاء محتاجين زيارة — عدّوا ' + days + ' يوم من غير زيارة' +
        (branch ? ' — فرع ' + branch : '') + '\n' +
        'الملف نزل على جهازك (إكسل) وفيه الفرع والمندوب اللي كوّد كل عميل — ارفقه في المحادثة.\n' +
        'الواتساب بيفتح برسالة جاهزة، ومش بيرفق الملف لوحده.';
      const url = 'https://wa.me/?text=' + encodeURIComponent(text);
      const w = window.open(url, '_blank');
      if (!w) window.location.href = url;
      toast('الملف نزل — واتساب اتفتح برسالة جاهزة، ارفق الملف');
    } catch (err) { toast(err.message); }
    finally { wa.disabled = false; }
    return;
  }
  const snd = e.target.closest && e.target.closest('#stale-send');
  if (snd) {
    snd.disabled = true;
    try {
      const { days, branch } = await downloadStaleXlsx();
      const sub = encodeURIComponent('عملاء محتاجين زيارة — ' + days + ' يوم' + (branch ? ' — فرع ' + branch : ''));
      const body = encodeURIComponent(
        'السلام عليكم،\n\nمرفق ملف إكسل بعملاء محتاجين زيارة (عدّوا ' + days + ' يوم من غير زيارة' +
        (branch ? ' — فرع ' + branch : '') + ').\n' +
        'الملف فيه الفرع والمندوب اللي كوّد كل عميل، وتقدر تفلتر بيهم في إكسل.\n\n' +
        'الملف نزل على جهازك — ارفقه بالإيميل قبل ما تبعته.'
      );
      window.location.href = 'mailto:?subject=' + sub + '&body=' + body;
      toast('الملف نزل — ارفقه بالإيميل اللي اتفتح');
    } catch (err) { toast(err.message); }
    finally { snd.disabled = false; }
  }
});
if ($('#stale-notify')) $('#stale-notify').addEventListener('click', async () => {
  if (!window.Notification) return toast('المتصفح ده مش بيدعم الإشعارات');
  const p = await Notification.requestPermission();
  if (p === 'granted') { toast('الإشعارات اتفعّلت ✓'); loadStale(true); }
  else toast('المتصفح رفض الإشعارات');
});

/* ------------------------------ الديلات ------------------------------ */
async function loadDeals() {
  const p = new URLSearchParams();
  if ($('#d-from').value) p.set('from', $('#d-from').value);
  if ($('#d-to').value) p.set('to', $('#d-to').value);
  if ($('#d-rep').value && $('#d-rep').value !== 'all') p.set('rep_id', $('#d-rep').value);
  if ($('#d-result').value && $('#d-result').value !== 'all') p.set('result', $('#d-result').value);
  try {
    const r = await api('/api/deals?' + p.toString());
    const s = r.summary;
    $('#d-sum').textContent = `${s.count} ديل · ${s.agreed} موافق · ${s.refused} رافض · قيمة الموافق ${money(s.agreed_value)}`;
    $('#deals-summary tbody').innerHTML = s.items.length
      ? s.items.map((i) => `<tr>
          <td class="mono">${esc(i.code)}</td>
          <td>${esc(i.name)}</td>
          <td class="mono">${i.agreed_qty}</td>
          <td class="mono muted">${i.refused_qty}</td>
          <td class="mono">${money(i.value)}</td>
          <td>${i.count}</td>
        </tr>`).join('')
      : '<tr><td colspan="6" class="empty">مفيش ديلات في الفلتر ده</td></tr>';
    $('#deals-table tbody').innerHTML = r.deals.length
      ? r.deals.map((d) => `<tr>
          <td>${d.date} ${d.time}</td>
          <td>${esc(d.rep_name)}</td>
          <td>${esc(d.pharmacy_name)}</td>
          <td>${esc(d.name)}</td>
          <td class="mono">${d.qty}</td>
          <td class="mono">${d.price == null ? '—' : money(d.price)}</td>
          <td><span class="chip ${d.result === 'agreed' ? 'sent' : 'review'}">${d.result_label}</span></td>
        </tr>`).join('')
      : '<tr><td colspan="7" class="empty">مفيش ديلات</td></tr>';
  } catch (e) { toast(e.message); }
}

$('#d-apply').addEventListener('click', loadDeals);
$('#d-today').addEventListener('click', () => { const t = todayKey(); $('#d-from').value = t; $('#d-to').value = t; loadDeals(); });
$('#d-clear').addEventListener('click', () => { $('#d-from').value = ''; $('#d-to').value = ''; loadDeals(); });

/* ---------------------------- ساعات العمل ---------------------------- */
async function loadHours() {
  const date = $('#h-date').value || todayKey();
  try {
    const r = await api('/api/admin/workhours?date=' + date);
    $('#h-sum').textContent = `${r.date} · إجمالي ${r.totals.hours} ساعة · ${r.totals.reps} مندوب · تسجيل كل ${r.interval_min} دقيقة`;
    $('#hours-table tbody').innerHTML = r.reps.map((rep) => `<tr>
        <td><b>${esc(rep.rep_name)}</b></td>
        <td>${rep.start_label || '—'}</td>
        <td>${rep.end_label || '—'}</td>
        <td class="mono"><b>${rep.hours}</b></td>
        <td>${rep.areas.length
          ? rep.areas.map((a) => `<span class="area-chip">${esc(a.area)} · ${a.hours} س ${a.start_label ? '(' + a.start_label + ' - ' + a.end_label + ')' : ''}</span>`).join(' ')
          : '<span class="muted">—</span>'}</td>
        <td class="muted">${rep.source === 'track' ? 'مسار مسجل' : rep.source === 'visits' ? 'من الزيارات' : 'مفيش بيانات'}</td>
      </tr>`).join('');
  } catch (e) { toast(e.message); }
}

$('#h-load').addEventListener('click', loadHours);

/* ----------------------------- مسار اليوم ----------------------------- */
let trackMap = null;
let trackLayer = null;

async function loadTrack() {
  const date = $('#t-date').value || todayKey();
  const repId = $('#t-rep').value || 'all';
  try {
    const r = await api('/api/track/day?date=' + date + '&rep_id=' + repId);
    const st = r.stats || {};
    const dr = st.dropped || {};
    const droppedTxt = [
      dr.accuracy ? `${dr.accuracy} دقة ضعيفة` : '',
      dr.jump ? `${dr.jump} قفزة مستحيلة` : '',
    ].filter(Boolean).join(' · ');
    $('#t-sum').textContent = st.points
      ? `${st.points} نقطة · ${st.distance_km} كم · من ${st.start_label} إلى ${st.end_label}`
        + (st.breaks ? ` · ${st.breaks} فاصل` : '')
        + (droppedTxt ? ` · اتشال ${droppedTxt}` : '')
      : 'مفيش نقاط مسجلة في اليوم ده';

    if (!trackMap) {
      trackMap = L.map('track-map', { zoomControl: true }).setView([30.79, 31.001], 13);
      L.tileLayer(TILE, { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(trackMap);
      trackLayer = L.layerGroup().addTo(trackMap);
    }
    setTimeout(() => trackMap.invalidateSize(), 100);
    trackLayer.clearLayers();
    renderTrips(r);
    if (!st.points) return;

    const bounds = [];
    // كل قطعة خط لوحدها: الفراغ بينها وبين اللي بعدها مش بيتوصل بخط
    (r.segments || []).forEach((seg) => {
      if (!seg.points || !seg.points.length) return;
      bounds.push(...seg.points);
      if (seg.points.length > 1) {
        L.polyline(seg.points, { color: '#1668e3', weight: 4, opacity: .85 })
          .bindTooltip(`${esc(seg.rep_name || '')} · ${seg.start_label} → ${seg.end_label} · ${seg.distance_km} كم`, { sticky: true })
          .addTo(trackLayer);
      }
      L.circleMarker(seg.points[0], { radius: 5, color: '#fff', weight: 2, fillColor: '#12a05e', fillOpacity: 1 })
        .bindTooltip('بداية ' + seg.start_label).addTo(trackLayer);
      L.circleMarker(seg.points[seg.points.length - 1], { radius: 5, color: '#fff', weight: 2, fillColor: '#b3261e', fillOpacity: 1 })
        .bindTooltip('آخر نقطة ' + seg.end_label).addTo(trackLayer);
    });

    // الفواصل: خط منقّط رمادي + علامة بالساعات — عشان يبان إن ده مش خط سير
    (r.breaks || []).forEach((b) => {
      if (b.after_lat == null || b.before_lat == null) return;
      const a = [b.after_lat, b.after_lng];
      const c = [b.before_lat, b.before_lng];
      L.polyline([a, c], { color: '#8d9799', weight: 3, opacity: .9, dashArray: '2 10' })
        .bindTooltip(`فاصل ${b.minutes} دقيقة — مفيش تسجيل (${b.after_label} → ${b.before_label})`).addTo(trackLayer);
      L.marker([(a[0] + c[0]) / 2, (a[1] + c[1]) / 2], {
        interactive: true,
        icon: L.divIcon({
          className: '',
          iconSize: [0, 0],
          html: `<div style="transform:translate(-50%,-50%);white-space:nowrap;background:#fff;border:1.5px dashed #8d9799;color:#4c5b5e;font:700 11px/1.4 system-ui,sans-serif;border-radius:999px;padding:2px 8px;box-shadow:0 1px 3px rgba(0,0,0,.15)">فاصل ${b.minutes} د</div>`,
        }),
      }).bindTooltip(`مفيش تسجيل هنا ${b.minutes} دقيقة (${b.after_label} → ${b.before_label})`).addTo(trackLayer);
    });

    // وقفات العملاء: دايرة بنفسجية بالوقت اللي المندوب وصل فيه وقعد لحد امتى
    (r.by_rep || []).forEach((rep) => {
      ((rep.trips && rep.trips.stops) || []).forEach((stop) => {
        if (stop.lat == null || stop.lng == null) return;
        L.circleMarker([stop.lat, stop.lng], {
          radius: 7, color: '#fff', weight: 2, fillColor: '#7b3fb5', fillOpacity: 1,
        }).bindTooltip(`${esc(stop.label)} · وصول ${stop.arrival_time} · خروج ${stop.exit_time}`).addTo(trackLayer);
        bounds.push([stop.lat, stop.lng]);
      });
    });

    if (bounds.length) trackMap.fitBounds(bounds, { padding: [24, 24] });
    const days = await api('/api/track/days');
    $('#track-days').textContent = 'أيام فيها مسار: ' + (days.days.length ? days.days.slice(0, 10).join(' · ') : 'مفيش');
  } catch (e) { toast(e.message); }
}

/** جدول وقت كل مشوار: من – إلى – المدة – المسافة + مجموع اليوم */
function renderTrips(r) {
  const wrap = $('#t-trips-wrap');
  const body = $('#t-trips tbody');
  if (!wrap || !body) return;
  const legs = r.trips || [];
  if (!legs.length) { wrap.classList.add('hidden'); return; }
  wrap.classList.remove('hidden');
  const multi = (r.by_rep || []).length > 1;
  const head = $('#t-trips thead');
  if (head) {
    head.innerHTML = '<tr>'
      + (multi ? '<th>المندوب</th>' : '')
      + '<th>من (وقت الخروج)</th><th>إلى (وقت الوصول)</th><th>المدة</th><th>المسافة</th>'
      + '</tr>';
  }
  body.innerHTML = legs.map((l) => '<tr>'
    + (multi ? `<td>${esc(l.rep_name || '')}</td>` : '')
    + `<td>${esc(l.from)}<div class="tiny muted">${esc(l.depart_time)}</div></td>`
    + `<td>${esc(l.to)}<div class="tiny muted">${esc(l.arrive_time)}</div></td>`
    + `<td class="mono"><b>${esc(l.duration_label)}</b></td>`
    + `<td class="mono">${l.distance_km} كم${l.has_gap ? ' <span class="tiny muted">· فيه فاصل</span>' : ''}</td>`
    + '</tr>').join('');
  const sum = $('#t-trips-sum');
  if (sum) {
    sum.textContent = `مجموع وقت المشاوير: ${r.trips_total_label} · ${r.trips_total_distance_km} كم · ${legs.length} مشوار`;
  }
}

$('#t-load').addEventListener('click', loadTrack);

/* ------------------------------- العروض ------------------------------- */
async function loadAdminOffers() {
  try {
    const r = await api('/api/offers');
    const reps = await api('/api/admin/summary');
    const repList = reps.reps;
    $('#offers-table tbody').innerHTML = r.offers.length
      ? r.offers.map((o) => {
          const worked = o.actions || [];
          const workedIds = new Set(worked.map((a) => a.rep_id));
          const missing = repList.filter((x) => !workedIds.has(x.id));
          return `<tr>
            <td><b>${esc(o.title)}</b><div class="tiny muted">${esc(o.body || '')}</div></td>
            <td>${o.source === 'notification' ? 'إشعار' : 'رسالة'}</td>
            <td>${o.date} ${o.time}</td>
            <td>${worked.length ? worked.map((a) => `<span class="area-chip">${esc(a.rep_name)} · ${a.kind === 'order' ? 'أوردر' : 'زيارة'} · ${a.time}</span>`).join(' ') : '<span class="muted">محدش</span>'}</td>
            <td>${missing.length ? missing.map((x) => `<span class="area-chip miss">${esc(x.name)}</span>`).join(' ') : '<span class="tag ok">الكل خلص</span>'}</td>
          </tr>`;
        }).join('')
      : '<tr><td colspan="5" class="empty">مفيش عروض</td></tr>';
  } catch (e) { toast(e.message); }
}

$('#of-add').addEventListener('click', async () => {
  const title = $('#of-title-in').value.trim();
  if (!title) return toast('اكتب عنوان العرض');
  try {
    await api('/api/offers', {
      method: 'POST',
      body: { title, body: $('#of-body-in').value, source: $('#of-source-in').value, area: $('#of-area-in').value || null },
    });
    $('#of-title-in').value = '';
    $('#of-body-in').value = '';
    $('#of-area-in').value = '';
    toast('العرض اتضاف ✓');
    loadAdminOffers();
  } catch (e) { toast(e.message); }
});

/* ------------------------------ الإعدادات ------------------------------ */
async function loadSettings() {
  try {
    const r = await api('/api/settings');
    $('#s-company').value = r.settings.company || '';
    $('#s-interval').value = r.settings.track_interval_min;
    $('#s-stale').value = r.settings.stale_days;
  } catch (e) { toast(e.message); }
}

$('#s-save').addEventListener('click', async () => {
  try {
    await api('/api/admin/settings', {
      method: 'POST',
      body: {
        company: $('#s-company').value,
        track_interval_min: Number($('#s-interval').value),
        stale_days: Number($('#s-stale').value),
      },
    });
    toast('الإعدادات اتحفظت ✓');
    loadStale(false);
  } catch (e) { toast(e.message); }
});

/* ------------------------------ الشركات ------------------------------ */
let companiesCache = [];

async function loadCompanies() {
  try {
    const r = await api('/api/companies/summary');
    companiesCache = r.companies || [];
    const free = r.free_reps || [];
    $('#co-basis').textContent = 'عدد شركاتك: ' + (r.totals ? r.totals.companies : 0) +
      ' · الإجمالي المطلوب: ' + (r.totals && r.totals.amount ? money(r.totals.amount) : '0.00 ج.م') +
      (free.length ? ' · مندوبين بدون شركة: ' + free.map((u) => u.name).join('، ') : '');
    const tb = $('#companies-table tbody');
    const list = companiesCache;
    tb.innerHTML = list.length ? list.map((c) => {
      const b = c.billing || { mode: 'per_rep', per_rep: 0, package: 0 };
      const reps = c.reps || [];
      return `<tr>
        <td><b>${esc(c.name)}</b>
          <div class="small muted" style="margin-top:4px">${reps.length ? reps.map((u) => esc(u.name)).join(' · ') : 'مفيش مندوبين'}</div>
        </td>
        <td>
          <select data-bmode="${c.id}" style="font-family:inherit;font-size:12.5px;padding:6px;border-radius:9px;border:1px solid var(--line)">
            <option value="per_rep" ${b.mode === 'per_rep' ? 'selected' : ''}>بالمندوب</option>
            <option value="package" ${b.mode === 'package' ? 'selected' : ''}>باقة شهرية</option>
          </select>
        </td>
        <td>
          <input data-bprice="${c.id}" value="${b.mode === 'package' ? b.package : b.per_rep}" inputmode="decimal"
                 style="width:90px;font-family:inherit;font-size:12.5px;padding:6px;border-radius:9px;border:1px solid var(--line);text-align:center">
          <div class="small muted" style="margin-top:3px">${b.mode === 'package' ? 'سعر الباقة' : '× ' + c.reps_count + ' مندوب'}</div>
        </td>
        <td class="mono"><b>${money(c.due_amount)}</b></td>
        <td>
          <button class="btn ghost small" data-bsave="${c.id}">حفظ</button>
          <button class="btn primary small" data-claim="${c.id}">مطالبة</button>
          <button class="btn ghost small" data-crep="${c.id}">ضيف مندوب</button>
          <button class="btn ghost small" data-cdel="${c.id}">حذف</button>
        </td>
      </tr>`;
    }).join('') : '<tr><td colspan="5" class="empty">مفيش شركات لسه — ابدأ بـ«إضافة شركة» فوق</td></tr>';
  } catch (e) { toast(e.message); }
}

// سعر المندوب / سعر الباقة حسب الطريقة
document.addEventListener('change', (e) => {
  if (e.target && e.target.id === 'co-mode') {
    const wrap = document.getElementById('co-price-wrap');
    if (wrap) wrap.firstChild.textContent = e.target.value === 'package' ? 'سعر الباقة (ج.م)' : 'سعر المندوب (ج.م)';
  }
});

document.addEventListener('click', async (e) => {
  const add = e.target.closest && e.target.closest('#co-add');
  if (add) {
    const name = ($('#co-name').value || '').trim();
    const mode = $('#co-mode').value;
    const price = ($('#co-price').value || '').trim();
    if (!name) return toast('اكتب اسم الشركة');
    const phone = ($('#co-phone') ? $('#co-phone').value : '').trim();
    const body = mode === 'package'
      ? { name, mode, phone, package: price || 0, per_rep: 0 }
      : { name, mode, phone, per_rep: price || 0, package: 0 };
    add.disabled = true;
    try {
      await api('/api/companies', { method: 'POST', body });
      $('#co-name').value = ''; $('#co-price').value = '';
      if ($('#co-phone')) $('#co-phone').value = '';
      toast('الشركة اتضافت ✓');
      await loadCompanies();
    } catch (err) { toast(err.message); }
    finally { add.disabled = false; }
    return;
  }
  const save = e.target.closest && e.target.closest('[data-bsave]');
  if (save) {
    const id = save.dataset.bsave;
    const mode = document.querySelector(`[data-bmode="${id}"]`).value;
    const price = document.querySelector(`[data-bprice="${id}"]`).value;
    const body = mode === 'package' ? { mode, package: price, per_rep: 0 } : { mode, per_rep: price, package: 0 };
    try { await api('/api/companies/' + id + '/billing', { method: 'PATCH', body }); toast('التسعير اتحفظ ✓'); await loadCompanies(); }
    catch (err) { toast(err.message); }
    return;
  }
  const claim = e.target.closest && e.target.closest('[data-claim]');
  if (claim) { window.open('/claim.html?company=' + encodeURIComponent(claim.dataset.claim), '_blank'); return; }
  const repBtn = e.target.closest && e.target.closest('[data-crep]');
  if (repBtn) {
    const id = repBtn.dataset.crep;
    const r = await api('/api/users').catch(() => ({ users: [] }));
    const linked = new Set(((companiesCache.find((c) => c.id === id) || {}).reps || []).map((u) => u.id));
    const avail = (r.users || []).filter((u) => u.role === 'rep' && !linked.has(u.id));
    if (!avail.length) return toast('كل المندوبين مربوطين بالفعل');
    const pick = prompt('اسم أو رقم المندوب من القايمة:\n' + avail.map((u, i) => (i + 1) + ') ' + u.name).join('\n'));
    if (pick == null) return;
    const idx = Number(String(pick).trim()) - 1;
    const u = avail[idx];
    if (!u) return toast('اختيار غير صحيح');
    try { await api('/api/companies/' + id + '/reps', { method: 'POST', body: { rep_id: u.id } }); toast('المندوب اتربط ✓'); await loadCompanies(); }
    catch (err) { toast(err.message); }
    return;
  }
  const del = e.target.closest && e.target.closest('[data-cdel]');
  if (del) {
    if (!confirm('تحذف الشركة؟ المندوبين هيبقوا بدون شركة.')) return;
    try { await api('/api/companies/' + del.dataset.cdel, { method: 'DELETE' }); toast('الشركة اتحذفت'); await loadCompanies(); }
    catch (err) { toast(err.message); }
  }
});

/* ------------------------------ المستخدمين ------------------------------ */
let usersMe = null;

async function loadUsers() {
  try {
    const r = await api('/api/users');
    usersMe = r.me || null;
    // المدير العام بس اللي يشوف اختيار «مدير»
    const roleAdmin = $('#u-role-admin');
    if (roleAdmin) roleAdmin.style.display = (r.me && r.me.role === 'super') ? '' : 'none';
    const roleSuper = $('#u-role-super');
    if (roleSuper) roleSuper.style.display = 'none'; // المالك مبيتعملش من الشاشة
    // تبويب الشركات للمالك بس
    const coTab = $('#tab-btn-companies');
    const isOwnerMe = !!(r.me && r.me.owner === true);
    if (coTab) coTab.style.display = isOwnerMe ? '' : 'none';
    // تبويب التجديد للمالك بس
    const subTab = $('#tab-btn-subs');
    if (subTab) subTab.style.display = isOwnerMe ? '' : 'none';
    if (isOwnerMe && typeof loadSubs === 'function') loadSubs();
    if (!isOwnerMe) {
      const pane = document.getElementById('tab-companies');
      if (pane) pane.classList.add('hidden');
      const btn = document.querySelector('[data-tab="companies"]');
      if (btn) btn.classList.remove('active');
      const homeBtn = document.querySelector('[data-tab="home"]');
      const homePane = document.getElementById('tab-home');
      if (homeBtn && !document.querySelector('.tab-bar button.active')) {
        homeBtn.classList.add('active');
        if (homePane) homePane.classList.remove('hidden');
      }
    }
    if (r.me && r.me.role !== 'super') {
      $('#u-role').value = 'rep';
      $('#u-branches').value = (r.me.branches || []).join(', ');
    }
    $('#u-hint').textContent = (r.me && r.me.role === 'super')
      ? 'انت مدير عام: تقدر تعمل مدراء وتربطهم بفروع، وتعدّل باسورداتهم وتعطّلهم.'
      : 'انت مدير: تقدر تعمل مندوبين في فرعك (' + ((r.me && r.me.branches) || []).join(', ') + ') وتغيّر باسوردهم وتعطّلهم.';
    // قايمة الشركات في خانة «الشركة»
    const sel = $('#u-company');
    if (sel) {
      const prev = sel.value;
      const cos = await api('/api/companies/summary').catch(() => ({ companies: [] }));
      const opts = ['<option value="">— بدون شركة —</option>'].concat(
        (cos.companies || []).map((c) => `<option value="${c.id}">${esc(c.name)}</option>`)
      );
      sel.innerHTML = opts.join('');
      if (prev) sel.value = prev;
    }
    const tb = $('#users-table tbody');
    const list = r.users || [];
    tb.innerHTML = list.length ? list.map((u) => `<tr>
        <td><b>${esc(u.name)}</b></td>
        <td class="mono" style="direction:ltr">${esc(u.username)}</td>
        <td>${esc(u.role_label)}</td>
        <td class="muted">${esc((u.branches || []).join(', ') || '—')}</td>
        <td class="muted">${u.role === 'rep' ? esc(u.company_name || '— بدون شركة —') : '—'}</td>
        <td>${u.active ? '<span class="chip sent">نشط</span>' : '<span class="chip review">موقوف</span>'}${u.must_change_password ? ' <span class="tag wait">يغيّر الباسورد</span>' : ''}</td>
        <td class="row-actions">
          <button class="btn ghost small" data-upw="${u.id}">باسورد</button>
          ${u.role === 'super' || u.owner ? '' : `<button class="btn ghost small" data-urs="${u.id}">ريسِت 1234</button>`}
          ${u.role === 'super' ? '' : (u.active
            ? `<button class="btn ghost small" data-udis="${u.id}">تعطيل</button>`
            : `<button class="btn ghost small" data-uen="${u.id}">تفعيل</button>`)}
        </td>
      </tr>`).join('') : '<tr><td colspan="7" class="empty">مفيش مستخدمين</td></tr>';
  } catch (e) { toast(e.message); }
}

document.addEventListener('click', async (e) => {
  const urs = e.target.closest && e.target.closest('[data-urs]');
  if (urs) {
    if (!confirm('ريسِت باسورد المستخدم ده لـ 1234؟')) return;
    urs.disabled = true;
    try {
      await api('/api/users/' + urs.dataset.urs, { method: 'PATCH', body: { password: '1234', must_change: true } });
      toast('الباسورد بقى 1234 — هيتطلب منه يغيّره أول دخول');
      await loadUsers();
    } catch (err) { toast(err.message); }
    finally { urs.disabled = false; }
    return;
  }

  const add = e.target.closest && e.target.closest('#u-add');
  if (add) {
    const body = {
      name: ($('#u-name').value || '').trim(),
      employee_code: ($('#u-empcode') ? ($('#u-empcode').value || '').trim() : ''),
      username: ($('#u-username').value || '').trim(),
      password: ($('#u-password').value || '').trim(),
      role: $('#u-role').value,
      phone: ($('#u-phone') ? $('#u-phone').value : '').trim(),
      branches: ($('#u-branches').value || '').split(',').map((x) => x.trim()).filter(Boolean),
      company_id: ($('#u-company') && $('#u-company').value) || null,
    };
    if (!body.name || !body.username || body.password.length < 4) return toast('كمّل الاسم واسم الدخول وكلمة مرور ٤ حروف');
    add.disabled = true;
    try {
      await api('/api/users', { method: 'POST', body });
      toast('المستخدم اتضاف ✓');
      $('#u-name').value = ''; $('#u-username').value = ''; $('#u-password').value = '';
      if ($('#u-empcode')) $('#u-empcode').value = '';
      if ($('#u-phone')) $('#u-phone').value = '';
      await loadUsers();
    } catch (err) { toast(err.message); }
    finally { add.disabled = false; }
    return;
  }
  const pw = e.target.closest && e.target.closest('[data-upw]');
  if (pw) {
    openUserPwCard(pw.dataset.upw);
    return;
  }
  if (e.target.closest && e.target.closest('#u-pw-cancel')) {
    closeUserPwCard();
    return;
  }
  if (e.target.closest && e.target.closest('#u-pw-save')) {
    await saveUserPw(e.target.closest('#u-pw-save'));
    return;
  }
  if (e.target.closest && e.target.closest('#me-pw-save')) {
    await saveMyPw(e.target.closest('#me-pw-save'));
    return;
  }
  const dis = e.target.closest && e.target.closest('[data-udis]');
  if (dis) {
    if (!confirm('تعطّل الحساب؟ (مش بيتشال — زياراته وطلباته بتفضل باسمه)')) return;
    try { await api('/api/users/' + dis.dataset.udis, { method: 'DELETE' }); toast('الحساب اتوقف'); await loadUsers(); }
    catch (err) { toast(err.message); }
    return;
  }
  const en = e.target.closest && e.target.closest('[data-uen]');
  if (en) {
    try { await api('/api/users/' + en.dataset.uen, { method: 'PATCH', body: { active: true } }); toast('الحساب رجع نشط'); await loadUsers(); }
    catch (err) { toast(err.message); }
  }
});

/* ------------------------- إشعارات الفرع (المشرف) ------------------------- */
async function loadAnnouncements() {
  try {
    // قوايم المندوبين والعملاء
    const reps = await api('/api/admin/summary');
    const repSel = $('#ann-rep');
    if (repSel) repSel.innerHTML = '<option value="">—</option>' + (reps.reps || []).map((r) => `<option value="${r.id}">${esc(r.name)}</option>`).join('');
    const phs = await api('/api/pharmacies?status=all');
    const phSel = $('#ann-ph');
    if (phSel) phSel.innerHTML = '<option value="">—</option>' + (phs.pharmacies || []).map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
    const r = await api('/api/announcements');
    const tb = $('#ann-table tbody');
    tb.innerHTML = (r.announcements || []).length
      ? r.announcements.map((a) => `<tr>
          <td class="mono">${a.time}</td>
          <td>${esc(a.text)}</td>
          <td class="muted">${esc(a.target_label || 'الكل')}</td>
          <td class="muted">${esc(a.by_name || '')}</td>
          <td class="mono">${a.seen_count || 0}</td>
          <td><button class="btn ghost small" data-ann-cancel="${a.id}">إلغاء</button></td>
        </tr>`).join('')
      : '<tr><td colspan="6" class="empty">مفيش إشعارات لسه</td></tr>';
  } catch (e) { toast(e.message); }
}

function syncAnnTargets() {
  const t = $('#ann-target').value;
  $('#ann-rep-wrap').style.display = t === 'rep' ? '' : 'none';
  $('#ann-area-wrap').style.display = t === 'area' ? '' : 'none';
  $('#ann-ph-wrap').style.display = t === 'pharmacy' ? '' : 'none';
}

document.addEventListener('change', (e) => {
  if (e.target && e.target.id === 'ann-target') syncAnnTargets();
});

document.addEventListener('click', async (e) => {
  const cx = e.target.closest && e.target.closest('[data-ann-cancel]');
  if (cx) {
    if (!confirm('تلغي الإشعار ده؟ مش هيظهر للمندوبين تاني.')) return;
    cx.disabled = true;
    try {
      await api('/api/announcements/' + cx.dataset.annCancel, { method: 'DELETE' });
      toast('الإشعار اتلغى ✓');
      await loadAnnouncements();
    } catch (err) { toast(err.message); }
    finally { cx.disabled = false; }
    return;
  }
  const btn = e.target.closest && e.target.closest('#ann-send');
  if (!btn) return;
  const text = ($('#ann-text').value || '').trim();
  if (!text) return toast('اكتب نص الإشعار');
  const type = $('#ann-target').value;
  const body = { text, target_type: type };
  if (type === 'rep') {
    body.target_id = $('#ann-rep').value;
    if (!body.target_id) return toast('اختار المندوب');
  } else if (type === 'area') {
    body.target_name = ($('#ann-area').value || '').trim();
    if (!body.target_name) return toast('اكتب اسم المنطقة');
  } else if (type === 'pharmacy') {
    body.target_id = $('#ann-ph').value;
    if (!body.target_id) return toast('اختار العميل');
  }
  btn.disabled = true;
  try {
    await api('/api/announcements', { method: 'POST', body });
    $('#ann-text').value = '';
    toast('الإشعار اتبعت ✓');
    await loadAnnouncements();
  } catch (err) { toast(err.message); }
  finally { btn.disabled = false; }
});

/* ---------------------- ربط التابات والتحميل الأولي ---------------------- */
document.querySelectorAll('#tabs button').forEach((b) => {
  b.addEventListener('click', () => {
    const tab = b.dataset.tab;
    if (tab === 'deals') { const t = todayKey(); if (!$('#d-from').value) { $('#d-from').value = t; $('#d-to').value = t; } loadDeals(); }
    if (tab === 'hours') { if (!$('#h-date').value) $('#h-date').value = todayKey(); loadHours(); }
    if (tab === 'track') { if (!$('#t-date').value) $('#t-date').value = todayKey(); loadTrack(); }
    if (tab === 'offers') loadAdminOffers();
    if (tab === 'settings') loadSettings();
    if (tab === 'announce') loadAnnouncements();
    if (tab === 'users') loadUsers();
    if (tab === 'companies') loadCompanies();
    if (tab === 'subs' && typeof loadSubs === 'function') loadSubs();
  });
});

/* بعد ما اللوحة تفتح: نحمّل العملاء المتأخرين + نجهّز قوايم الفلاتر */
const _initHook = window.init;
window.addEventListener('load', () => {
  const wait = setInterval(() => {
    if (document.querySelector('#dash') && !document.querySelector('#dash').classList.contains('hidden')) {
      clearInterval(wait);
      loadStale(false);
      api('/api/me').then((me) => {
        // مسمّى العميل حسب نوع الشركة (صيدليات/مستشفيات/عيادات/مخازن/هايبرات)
        const terms = (me.user && me.user.client_terms) || {};
        if (terms.plural) {
          const tabBtn = document.querySelector('[data-tab="clients"]');
          if (tabBtn) tabBtn.textContent = terms.plural;
          const titles = document.querySelectorAll('#tab-clients .section-title');
          titles.forEach((el) => { if (el.textContent.indexOf('عملاء') > -1) el.textContent = 'قاعدة ' + terms.plural + ' للشركة'; });
        }
        const owner = !!(me.user && me.user.owner);
        const btn = $('#tab-btn-subs');
        if (btn) btn.style.display = owner ? '' : 'none';
        if (owner && typeof loadSubs === 'function') loadSubs();
      }).catch(() => {});
      staleTimer = setInterval(() => loadStale(false), 120000);
      // قوايم المندوبين في التابات الجديدة
      api('/api/admin/summary').then((d) => {
        const opts = d.reps.map((r) => `<option value="${r.id}">${esc(r.name)}</option>`).join('');
        $('#d-rep').innerHTML = '<option value="all">كل المندوبين</option>' + opts;
        $('#t-rep').innerHTML = '<option value="all">كل المندوبين</option>' + opts;
      }).catch(() => {});
    }
  }, 800);
});

/* ------------------ تعليم حالة الأصناف من الفرع/المشرف ------------------ */
document.addEventListener('click', async (e) => {
  // «اتنفذ بالكامل» — كل البنود اتوفرت
  const all = e.target.closest('[data-fulfil-all]');
  if (all) {
    e.stopPropagation();
    if (!confirm('تعليم كل أصناف الطلب «اتوفر»؟')) return;
    try {
      await api('/api/orders/' + all.dataset.fulfilAll + '/lines', { method: 'PATCH', body: { all: 'ok' } });
      toast('الطلب كله اتنفذ ✓');
      loadOrders();
    } catch (err) { toast(err.message); }
    return;
  }
  const b = e.target.closest('[data-fulfil]');
  if (!b) return;
  e.stopPropagation();
  const fulfil = b.dataset.fulfil;
  let qty = null;
  if (fulfil === 'changed') {
    const ans = prompt('الكمية اللي اتوفّرت فعلاً؟ (المندوب بعت ' + (b.dataset.qty || '—') + ')', b.dataset.qty || '');
    if (ans == null) return;
    qty = Number(String(ans).replace(/[^\d.]/g, ''));
    if (!isFinite(qty) || qty < 0) return toast('كمية غير صالحة');
  }
  try {
    await api('/api/orders/' + b.dataset.order + '/lines', {
      method: 'PATCH',
      body: { lines: [{ id: b.dataset.line, fulfil, fulfil_qty: qty }] },
    });
    toast('اتسجلت حالة الصنف ✓');
    loadOrders();
  } catch (err) { toast(err.message); }
});


/* --------- تعديل كمية الصنف ومسحه من الطلب (شاشة المراجعة) --------- */
async function setLineQty(orderId, lineId, qty, remove) {
  try {
    await api('/api/orders/' + orderId + '/line', {
      method: 'PATCH',
      body: remove ? { line_id: lineId, remove: true } : { line_id: lineId, qty },
    });
    await loadOrders();
  } catch (err) { toast(err.message); }
}

document.addEventListener('click', async (e) => {
  const step = e.target.closest('[data-oqty]');
  if (step) {
    e.stopPropagation();
    const inp = document.querySelector(`[data-oqty-inp][data-line="${step.dataset.line}"]`);
    const cur = Number(String(inp ? inp.value : '').replace(/[^\d.]/g, '')) || 1;
    const next = Math.max(0.5, Math.round((cur + (step.dataset.oqty === 'plus' ? 1 : -1)) * 10) / 10);
    await setLineQty(step.dataset.order, step.dataset.line, next, false);
    return;
  }
  const del = e.target.closest('[data-oline-del]');
  if (del) {
    e.stopPropagation();
    if (!confirm('تمسح الصنف من الطلب؟')) return;
    await setLineQty(del.dataset.order, del.dataset.line, null, true);
  }
});

document.addEventListener('change', async (e) => {
  const inp = e.target.closest('[data-oqty-inp]');
  if (!inp) return;
  const v = Math.max(0.5, Number(String(inp.value).replace(/[^\d.]/g, '')) || 1);
  await setLineQty(inp.dataset.order, inp.dataset.line, v, false);
});

/* ------------------------------ المرادفات ------------------------------ */
async function loadAliases() {
  try {
    const r = await api('/api/aliases');
    const tb = $('#aliases-table tbody');
    $('#al-count').textContent = r.aliases.length;
    tb.innerHTML = r.aliases.length
      ? r.aliases.map((al) => `<tr>
          <td>${esc(al.typed)}</td>
          <td>${esc(al.name)}</td>
          <td class="mono">${esc(al.code || '—')}</td>
          <td><button class="btn ghost tiny" data-del-alias="${al.id}">حذف</button></td>
        </tr>`).join('')
      : '<tr><td colspan="4" class="empty">مفيش مرادفات محفوظة لسه</td></tr>';
    tb.querySelectorAll('[data-del-alias]').forEach((b) => b.addEventListener('click', async () => {
      try {
        await api('/api/aliases/' + b.dataset.delAlias, { method: 'DELETE' });
        await loadAliases();
        toast('المرادف اتحذف');
      } catch (e) { toast(e.message); }
    }));
  } catch (e) { /* تجاهل */ }
}

/* تبويب الشركات للمالك بس — بيتشال أول ما نعرف دور المستخدم */
let ownerRoleChecked = false;
async function ensureOwnerOnlyTab() {
  if (ownerRoleChecked) return;
  const tk = localStorage.getItem('rv_admin_token');
  if (!tk) return;
  try {
    const res = await fetch('/api/me', { headers: { Authorization: 'Bearer ' + tk } });
    if (!res.ok) return;
    const me = await res.json();
    if (!me || !me.user) return;
    ownerRoleChecked = true;
    if (me.user.owner !== true) {
      const btn = document.querySelector('[data-tab="companies"]');
      if (btn) btn.style.display = 'none';
      const pane = document.getElementById('tab-companies');
      if (pane) pane.classList.add('hidden');
    }
  } catch (e) { /* نحاول تاني */ }
}
setInterval(ensureOwnerOnlyTab, 2000);
ensureOwnerOnlyTab();

/* ---------------------- خريطة الزيارات في فترة ---------------------- */
let vmapMap = null;
let vmapLayer = null;

async function loadVisitMap() {
  const fromEl = document.querySelector('#vm-from');
  const toEl = document.querySelector('#vm-to');
  if (!fromEl || !toEl) return;
  if (!fromEl.value) {
    const d = new Date(Date.now() - 29 * 864e5);
    fromEl.value = d.toISOString().slice(0, 10);
  }
  if (!toEl.value) toEl.value = new Date().toISOString().slice(0, 10);
  const box = document.querySelector('#vmap-map');
  if (!vmapMap && box && typeof L !== 'undefined') {
    vmapMap = L.map('vmap-map').setView([30.79, 31.0], 9);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(vmapMap);
    vmapLayer = L.layerGroup().addTo(vmapMap);
  }
  try {
    const r = await api('/api/admin/visits-map?from=' + fromEl.value + '&to=' + toEl.value);
    const t = r.totals || {};
    document.querySelector('#vm-sum').textContent =
      `${t.visits} زيارة · ${t.clients} عميل اتزار · ${t.clients_without} عميل بدون زيارات في الفترة`;
    if (vmapMap) { setTimeout(() => vmapMap.invalidateSize(), 80); vmapLayer.clearLayers(); }
    const pts = (r.points || []).concat((r.extra_points || []));
    for (const p of pts) {
      if (p.lat == null || p.lng == null || !vmapLayer) continue;
      const n = Number(p.visits || 0);
      if (!n) continue; // الأماكن اللي مفيش فيها زيارات تفضل فاضية على الخريطة
      L.circleMarker([p.lat, p.lng], {
        radius: Math.min(24, 7 + Math.sqrt(n) * 6),
        color: '#fff', weight: 2,
        fillColor: '#12a05e', fillOpacity: 0.85,
      }).bindTooltip(`${p.name}${p.area ? ' · ' + p.area : ''} — ${n} زيارة`, { direction: 'top' }).addTo(vmapLayer);
    }
    if (vmapMap) {
      const coords = pts.filter((p) => p.lat != null && p.lng != null).map((p) => [p.lat, p.lng]);
      if (coords.length) {
        const bounds = L.latLngBounds(coords);
        // لازم نستنى لحد ما الكونتينر ياخد مقاسه الحقيقي، وإلا الخريطة بتفضل على زوم العالم
        setTimeout(() => {
          vmapMap.invalidateSize();
          vmapMap.fitBounds(bounds.pad(0.2), { maxZoom: 12 });
        }, 150);
      }
    }
    window.__vmap = { map: vmapMap, layer: vmapLayer, count: pts.length };
    const tb = document.querySelector('#vm-areas tbody');
    const areas = r.areas || [];
    tb.innerHTML = areas.length ? areas.map((a) => `<tr>
      <td><b>${esc(a.area)}</b></td>
      <td class="mono">${a.visits}</td>
      <td class="mono">${a.clients}</td>
      <td class="mono">${a.clients_without}</td>
    </tr>`).join('') : '<tr><td colspan="4" class="empty">مفيش بيانات في الفترة دي</td></tr>';
  } catch (e) { toast(e.message); }
}

document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('#vm-load');
  if (b) loadVisitMap();
});

/* ==================== أسباب ضياع الطلبات ==================== */
async function loadLostReasons() {
  const days = Number($('#lost-days').value) || 30;
  const branch = $('#lost-branch').value || '';
  const company = $('#lost-company').value || '';
  let r;
  try {
    r = await api('/api/admin/lost-reasons?days=' + days
      + (branch ? '&branch=' + encodeURIComponent(branch) : '')
      + (company ? '&company=' + encodeURIComponent(company) : ''));
  } catch (e) { toast(e.message); return; }

  const bSel = $('#lost-branch');
  if (bSel.options.length <= 1 && (r.branches || []).length) {
    bSel.innerHTML = ['<option value="">كل الفروع</option>']
      .concat(r.branches.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`)).join('');
    bSel.value = branch;
  }
  const cSel = $('#lost-company');
  if (cSel.options.length <= 1 && (r.companies || []).length) {
    cSel.innerHTML = ['<option value="">كل الشركات</option>']
      .concat(r.companies.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`)).join('');
    cSel.value = company;
  }

  $('#lost-sum').textContent = r.total_no_order
    ? `${r.total_no_order} زيارة من غير طلب من إجمالي ${r.total_visits} زيارة — ${r.labeled} مسجل عليها سبب، ${r.unlabeled} من غير سبب`
    : `مفيش زيارات من غير طلب في الفترة دي (إجمالي ${r.total_visits} زيارة)`;

  const maxCount = Math.max(1, ...(r.reasons || []).map((x) => x.count));
  $('#lost-reasons').innerHTML = (r.reasons || []).map((x) => {
    const w = Math.round((x.count / maxCount) * 100);
    return `<li>
      <div class="v-main" style="flex:1">
        <div class="v-name">${esc(x.label)}</div>
        <div style="height:8px;border-radius:6px;background:#eef3f2;margin-top:6px;overflow:hidden">
          <div style="height:100%;width:${w}%;background:${x.code === 'competitor' ? '#e2674a' : x.code === 'price' ? '#e3a72f' : x.code === 'stock' ? '#1668e3' : '#0e7c66'}"></div>
        </div>
      </div>
      <span class="tag wait">${x.count} · ${x.pct}%</span>
    </li>`;
  }).join('') || '<li class="empty">مفيش بيانات</li>';

  const groupRows = (list) => (list || []).map((g) => `<li>
      <div class="v-main" style="flex:1"><div class="v-name">${esc(g.key)}</div>
      <div class="v-note">أكتر سبب: ${esc(g.top_reason)}</div></div>
      <span class="tag wait">${g.total} زيارة</span>
    </li>`).join('') || '<li class="empty">مفيش بيانات</li>';
  $('#lost-branches').innerHTML = groupRows(r.by_branch);
  $('#lost-companies').innerHTML = groupRows(r.by_company);

  $('#lost-recent').innerHTML = (r.recent || []).map((v) => `<li>
      <div class="v-main" style="flex:1">
        <div class="v-name">${esc(v.pharmacy_name)}</div>
        <div class="v-note">${esc(v.rep_name)} · ${esc(v.reason)}${v.note ? ' · ' + esc(v.note) : ''}</div>
      </div>
      <span class="tag wait">${esc(v.date)}</span>
    </li>`).join('') || '<li class="empty">مفيش زيارات من غير طلب</li>';
}

/* ==================== طلبات تعديل موقع العميل ==================== */
async function loadLocRequests() {
  let r;
  try { r = await api('/api/location-requests?status=pending'); }
  catch (e) { toast(e.message); return; }
  $('#locreq-sum').textContent = r.count
    ? `${r.count} طلب مستني موافقتك`
    : 'مفيش طلبات تعديل موقع معلقة';
  $('#locreq-list').innerHTML = (r.requests || []).map((x) => `<li data-lr="${x.id}">
      <div class="v-main" style="flex:1">
        <div class="v-name">${esc(x.pharmacy_name)}</div>
        <div class="v-note">${esc(x.rep_name)} · الطلب بيحرّك العميل ${x.moved_m == null ? '' : x.moved_m + ' متر'} · ${esc(x.date)} ${esc(x.time)}</div>
        ${x.note ? `<div class="v-note">ملاحظة: ${esc(x.note)}</div>` : ''}
      </div>
      <div style="display:flex;gap:6px">
        <button class="btn primary small" data-lr-approve="${x.id}">موافقة</button>
        <button class="btn ghost small" data-lr-reject="${x.id}">رفض</button>
      </div>
    </li>`).join('') || '<li class="empty">مفيش طلبات معلقة</li>';
}

document.addEventListener('click', async (e) => {
  const ok = e.target.closest && e.target.closest('[data-lr-approve]');
  const no = e.target.closest && e.target.closest('[data-lr-reject]');
  if (!ok && !no) return;
  const idv = (ok || no).dataset.lrApprove || (ok || no).dataset.lrReject;
  const act = ok ? 'approve' : 'reject';
  (ok || no).disabled = true;
  try {
    await api('/api/location-requests/' + idv + '/' + act, { method: 'POST', body: {} });
    toast(act === 'approve' ? 'الموقع اتحدّث ✓ — المندوب يقدر يسجل الزيارة' : 'الطلب اترفض');
    loadLocRequests();
  } catch (err) { toast(err.message); }
  finally { (ok || no).disabled = false; }
});

/* ==================== تصنيف العملاء A/B/C ==================== */
async function loadClasses() {
  const branch = $('#cls-branch').value || '';
  let r;
  try { r = await api('/api/admin/classes' + (branch ? '?branch=' + encodeURIComponent(branch) : '')); }
  catch (e) { toast(e.message); return; }
  if ($('#cls-tA')) $('#cls-tA').value = r.targets.A;
  if ($('#cls-tB')) $('#cls-tB').value = r.targets.B;
  if ($('#cls-tC')) $('#cls-tC').value = r.targets.C;
  const bSel = $('#cls-branch');
  if (!bSel || !$('#cls-list')) return; // الشاشة اتدمجت في «العملاء»
  if (bSel.options.length <= 1 && (r.branches || []).length) {
    bSel.innerHTML = ['<option value="">كل الفروع</option>']
      .concat(r.branches.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`)).join('');
    bSel.value = branch;
  }
  const s = r.summary || {};
  $('#cls-sum').textContent = `A: ${s.A || 0} · B: ${s.B || 0} · C: ${s.C || 0} · عدّوا ميعادهم: ${s.overdue || 0}`;
  $('#cls-list').innerHTML = (r.customers || []).map((c) => `<li>
      <div class="v-main" style="flex:0 0 auto;min-width:150px">
        <div class="v-name">${esc(c.name)}</div>
        <div class="v-note">${esc(c.area)} · ${c.visits_month}/${c.class_target} زيارة الشهر${c.overdue ? ' · عدّى ميعاده' : ''}</div>
        <div class="v-note">${c.days_since == null ? 'مفيش زيارات مسجلة' : 'آخر زيارة من ' + c.days_since + ' يوم'} · ${esc(c.coded_by_branch || '—')}</div>
      </div>
      <div style="flex:1;display:flex;align-items:center;justify-content:center">
        <select class="mini-select" data-cls="${c.id}">
          <option value="A"${c.class === 'A' ? ' selected' : ''}>A</option>
          <option value="B"${c.class === 'B' ? ' selected' : ''}>B</option>
          <option value="C"${c.class === 'C' ? ' selected' : ''}>C</option>
        </select>
      </div>
      <span class="tag ${c.overdue ? 'wait' : ''}">${c.remaining ? 'باقي ' + c.remaining : 'خلص الشهر'}</span>
    </li>`).join('') || '<li class="empty">مفيش عملاء</li>';
}

document.addEventListener('change', async (e) => {
  const sel = e.target.closest && e.target.closest('[data-cls]');
  if (!sel) return;
  sel.disabled = true;
  try {
    await api('/api/admin/classes', { method: 'POST', body: { pharmacy_id: sel.dataset.cls, class: sel.value } });
    toast('التصنيف اتحدّث ✓');
    if (typeof loadClients === 'function') loadClients();
  } catch (err) { toast(err.message); }
  finally { sel.disabled = false; }
});

document.addEventListener('DOMContentLoaded', () => {
  const d = $('#lost-days'); if (d) d.addEventListener('change', loadLostReasons);
  const b = $('#lost-branch'); if (b) b.addEventListener('change', loadLostReasons);
  const c = $('#lost-company'); if (c) c.addEventListener('change', loadLostReasons);
  const cb = $('#cls-branch'); if (cb) cb.addEventListener('change', loadClasses);
  const st = $('#cls-save-targets');
  if (st) st.addEventListener('click', async () => {
    st.disabled = true;
    try {
      await api('/api/admin/classes', {
        method: 'POST',
        body: { targets: { A: Number($('#cls-tA').value), B: Number($('#cls-tB').value), C: Number($('#cls-tC').value) } },
      });
      toast('الأهداف اتحفظت ✓');
      loadClasses();
    } catch (err) { toast(err.message); }
    finally { st.disabled = false; }
  });
});

/* ==================== قاعدة عملاء الشركة (نوع/تصنيف/مسئول/تليفون) ==================== */
const WA_TYPE_LABEL = { pharmacy: 'صيدلية', hospital: 'مستشفى', clinic: 'عيادة', distributor: 'موزع' };

function waNumber(phone) {
  let d = String(phone || '').replace(/[^0-9]/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('0')) d = '20' + d.slice(1);   // رقم مصري محلي
  return d;
}

async function loadClients() {
  const type = $('#cl-type').value || '';
  const cls = $('#cl-class').value || '';
  const branch = $('#cl-branch').value || '';
  const q = $('#cl-q').value.trim();
  const qs = [];
  if (type) qs.push('type=' + encodeURIComponent(type));
  if (cls) qs.push('class=' + encodeURIComponent(cls));
  if (branch) qs.push('branch=' + encodeURIComponent(branch));
  if (q) qs.push('q=' + encodeURIComponent(q));
  let r;
  try { r = await api('/api/admin/customers' + (qs.length ? '?' + qs.join('&') : '')); }
  catch (e) { toast(e.message); return; }
  const bSel = $('#cl-branch');
  if (bSel.options.length <= 1 && (r.branches || []).length) {
    bSel.innerHTML = ['<option value="">كل الفروع</option>']
      .concat(r.branches.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`)).join('');
    bSel.value = branch;
  }
  const s = r.summary || {};
  $('#cl-sum').textContent = `${r.count} عميل · ${s.with_phone || 0} عندهم تليفون مسجل`
    + (s.by_type ? ' · ' + s.by_type.map((t) => t.label + ': ' + t.count).join(' · ') : '');

  $('#cl-list').innerHTML = (r.customers || []).map((c) => `<li data-cl-open="${c.id}" style="cursor:pointer">
      <div class="v-main" style="flex:1">
        <div class="v-name">${esc(c.name)} <span class="tiny muted">(${esc(c.type_label)} · ${esc(c.class)})</span> <span class="tiny muted">›</span></div>
        <div class="v-note">${c.contact_name ? 'مسئول الشركة: ' + esc(c.contact_name) : 'مفيش مسئول مسجل'}${c.phone ? ' · ' + esc(c.phone) : ' · مفيش تليفون'}</div>
        <div class="v-note">${esc(c.area)} · ${esc(c.coded_by_branch || '—')} · ${c.visits_month}/${c.class_target} زيارة الشهر</div>
        <div class="v-note">${c.address ? esc(c.address) : 'مفيش عنوان — هيتجاب من الخريطة لما تفتح العميل'}</div>
      </div>
      <div style="display:flex;gap:6px;align-items:center">
        <select class="mini-select" data-cls="${c.id}" title="التصنيف">
          <option value="A"${c.class === 'A' ? ' selected' : ''}>A</option>
          <option value="B"${c.class === 'B' ? ' selected' : ''}>B</option>
          <option value="C"${c.class === 'C' ? ' selected' : ''}>C</option>
        </select>
        <button class="btn ghost small" data-cl-edit="${c.id}">تعديل</button>
        <button class="btn primary small" data-cl-wa="${c.id}"${c.phone ? '' : ' disabled title="مفيش رقم مسجل"'}>واتساب</button>
      </div>
    </li>`).join('') || '<li class="empty">مفيش عملاء في الفلتر ده</li>';
  window.__clients = r.customers || [];
}

document.addEventListener('input', (e) => {
  if (e.target && e.target.id === 'cl-q') {
    clearTimeout(window.__clT);
    window.__clT = setTimeout(loadClients, 350);
  }
});
document.addEventListener('change', (e) => {
  if (e.target && ['cl-type', 'cl-class', 'cl-branch'].includes(e.target.id)) loadClients();
});

document.addEventListener('click', (e) => {
  const wa = e.target.closest && e.target.closest('[data-cl-wa]');
  if (wa) {
    const c = (window.__clients || []).find((x) => x.id === wa.dataset.clWa);
    if (!c) return;
    const num = waNumber(c.phone);
    if (!num) return toast('مفيش رقم مسجل للعميل ده');
    const msg = $('#cl-msg').value.trim() || 'السلام عليكم';
    const text = c.contact_name ? msg.replace(/^/, c.contact_name + '، ') : msg;
    const url = 'https://wa.me/' + num + '?text=' + encodeURIComponent(text);
    const w = window.open(url, '_blank');
    if (!w) window.location.href = url;
    toast('واتساب اتفتح برسالة جاهزة — ابعت من عندك');
    return;
  }
  const ed = e.target.closest && e.target.closest('[data-cl-edit]');
  if (ed) {
    const c = (window.__clients || []).find((x) => x.id === ed.dataset.clEdit);
    if (!c) return;
    window.__clEditId = c.id;
    $('#cl-modal-title').textContent = c.name;
    $('#clm-type').value = c.type || 'pharmacy';
    $('#clm-class').value = c.class || 'C';
    $('#clm-contact').value = c.contact_name || '';
    $('#clm-phone').value = c.phone || '';
    $('#cl-modal').classList.remove('hidden');
  }
});

document.addEventListener('DOMContentLoaded', () => {
  const x = $('#cl-xlsx');
  if (x) x.addEventListener('click', async () => {
    const type = $('#cl-type').value || '';
    const cls = $('#cl-class').value || '';
    const branch = $('#cl-branch').value || '';
    const q = $('#cl-q').value.trim();
    const qs = [];
    if (type) qs.push('type=' + encodeURIComponent(type));
    if (cls) qs.push('class=' + encodeURIComponent(cls));
    if (branch) qs.push('branch=' + encodeURIComponent(branch));
    if (q) qs.push('q=' + encodeURIComponent(q));
    const tk = localStorage.getItem('rv_admin_token');
    try {
      const res = await fetch('/api/admin/customers.xlsx' + (qs.length ? '?' + qs.join('&') : ''), { headers: { Authorization: 'Bearer ' + tk } });
      if (!res.ok) throw new Error('مش قادر أعمل الملف');
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'العملاء.xlsx';
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast('ملف العملاء نزل ✓');
    } catch (err) { toast(err.message); }
  });
  const geo = $('#cl-geocode');
  if (geo) geo.addEventListener('click', async () => {
    geo.disabled = true;
    const old = geo.textContent;
    geo.textContent = 'بيجيب العناوين… (ممكن ياخد دقيقة)';
    try {
      const r = await api('/api/admin/geocode/backfill', { method: 'POST', body: {} });
      toast(`اتجاب ${r.updated} عنوان${r.failed ? ' · فشل ' + r.failed : ''}${r.remaining ? ' · فاضل ' + r.remaining : ''}`);
      loadClients();
    } catch (e) { toast(e.message); }
    finally { geo.disabled = false; geo.textContent = old; }
  });

  const save = $('#clm-save');
  if (save) save.addEventListener('click', async () => {
    if (!window.__clEditId) return;
    save.disabled = true;
    try {
      await api('/api/admin/customers/info', {
        method: 'POST',
        body: {
          pharmacy_id: window.__clEditId,
          type: $('#clm-type').value,
          class: $('#clm-class').value,
          contact_name: $('#clm-contact').value.trim(),
          phone: $('#clm-phone').value.trim(),
        },
      });
      $('#cl-modal').classList.add('hidden');
      toast('بيانات العميل اتحدّثت ✓');
      loadClients();
    } catch (err) { toast(err.message); }
    finally { save.disabled = false; }
  });
});


/* ==================== ملف العميل: بياناته + مكانه + جوجل ماب ==================== */
let cliMap = null, cliMarker = null, cliCurrent = null;
let cliPhotos = [], cliPhotoIdx = 0;

function paintPhoto() {
  const ph = cliPhotos[cliPhotoIdx];
  if (!ph) return;
  $('#photo-img').src = ph.url;
  $('#photo-title').textContent = 'صورة اليافطة — ' + (cliCurrent ? cliCurrent.name : '');
  $('#photo-caption').textContent = ph.label + (ph.date ? ' · ' + ph.date : '');
  $('#photo-count').textContent = (cliPhotoIdx + 1) + ' من ' + cliPhotos.length;
  $('#photo-prev').disabled = cliPhotoIdx <= 0;
  $('#photo-next').disabled = cliPhotoIdx >= cliPhotos.length - 1;
}

async function openClientFile(id) {
  let r;
  try { r = await api('/api/admin/customers/' + id); }
  catch (e) { toast(e.message); return; }
  const c = r.customer;
  cliCurrent = c;
  $('#cli-title').textContent = c.name;
  $('#cli-tags').innerHTML = `
    <span class="area-chip">${esc(c.type_label)}</span>
    <span class="area-chip">تصنيف ${esc(c.class)}</span>
    <span class="area-chip ${c.overdue ? 'miss' : ''}">${c.visits_month}/${c.class_target} زيارة الشهر</span>
    <span class="area-chip">${c.status === 'approved' ? 'معتمد' : 'بانتظار الاعتماد'}</span>`;
  $('#cli-info').innerHTML = `
    <div>مسئول الشركة: <b>${c.contact_name ? esc(c.contact_name) : '—'}</b>${c.phone ? ' · <b dir="ltr">' + esc(c.phone) + '</b>' : ''}</div>
    <div>المنطقة: ${esc(c.area)} · الفرع: ${esc(c.coded_by_branch || '—')}</div>
    <div>العنوان: ${c.address ? esc(c.address) : 'مفيش عنوان مسجل'}</div>
    <div>كوّده: ${esc(c.coded_by_name || '—')}${c.registered_at ? ' · اتسجل في ' + esc(String(c.registered_at).slice(0, 10)) : ''}</div>
    <div>آخر زيارة: ${c.days_since == null ? 'مفيش زيارات مسجلة' : 'من ' + c.days_since + ' يوم'} · إجمالي ${r.visits_total} زيارة</div>
    <div class="tiny muted" dir="ltr">${Number(c.lat).toFixed(5)}, ${Number(c.lng).toFixed(5)}</div>`;
  $('#cli-maps').href = c.maps_url;
  cliPhotos = r.photos || [];
  cliPhotoIdx = 0;
  const pb = $('#cli-photo');
  if (pb) {
    pb.disabled = !cliPhotos.length;
    pb.textContent = cliPhotos.length ? `صورة اليافطة (${cliPhotos.length})` : 'مفيش صورة يافطة';
  }
  $('#cli-visits').innerHTML = (r.visits || []).map((v) => `<li>
      <div class="v-main" style="flex:1">
        <div class="v-name">${esc(v.date)} · ${esc(v.rep_name)}</div>
        <div class="v-note">${v.has_order ? 'معاها طلب' : (v.reason ? 'من غير طلب — ' + esc(v.reason) : 'من غير طلب')}${v.note ? ' · ' + esc(v.note) : ''}</div>
      </div>
      <span class="tag wait">${v.distance_m == null ? '—' : v.distance_m + ' م'}</span>
    </li>`).join('') || '<li class="empty">مفيش زيارات مسجلة</li>';

  $('#cli-modal').classList.remove('hidden');
  setTimeout(() => {
    if (!cliMap) {
      cliMap = L.map('cli-map', { zoomControl: true }).setView([c.lat, c.lng], 16);
      L.tileLayer(TILE, { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(cliMap);
      cliMarker = L.marker([c.lat, c.lng]).addTo(cliMap);
    }
    cliMarker.setLatLng([c.lat, c.lng]);
    cliMap.setView([c.lat, c.lng], 16);
    cliMap.invalidateSize();
  }, 120);
}

document.addEventListener('click', (e) => {
  const row = e.target.closest && e.target.closest('[data-cl-open]');
  if (row && !e.target.closest('[data-cl-wa]') && !e.target.closest('[data-cl-edit]') && !e.target.closest('[data-cls]')) {
    openClientFile(row.dataset.clOpen);
    return;
  }
  if (e.target.closest && e.target.closest('#cli-wa')) {
    if (!cliCurrent) return;
    const num = waNumber(cliCurrent.phone);
    if (!num) return toast('مفيش رقم مسجل للعميل ده');
    const msg = $('#cl-msg') ? $('#cl-msg').value.trim() : 'السلام عليكم';
    const text = cliCurrent.contact_name ? msg.replace(/^/, cliCurrent.contact_name + '، ') : msg;
    const url = 'https://wa.me/' + num + '?text=' + encodeURIComponent(text);
    const w = window.open(url, '_blank');
    if (!w) window.location.href = url;
    return;
  }
  if (e.target.closest && e.target.closest('#cli-photo')) {
    if (!cliPhotos.length) return toast('مفيش صورة يافطة متسجلة للعميل ده');
    cliPhotoIdx = 0;
    paintPhoto();
    $('#photo-modal').classList.remove('hidden');
    return;
  }
  if (e.target.closest && e.target.closest('#photo-prev')) {
    if (cliPhotoIdx > 0) { cliPhotoIdx--; paintPhoto(); }
    return;
  }
  if (e.target.closest && e.target.closest('#photo-next')) {
    if (cliPhotoIdx < cliPhotos.length - 1) { cliPhotoIdx++; paintPhoto(); }
    return;
  }
  if (e.target.closest && e.target.closest('#cli-edit')) {
    if (!cliCurrent) return;
    window.__clEditId = cliCurrent.id;
    $('#cl-modal-title').textContent = cliCurrent.name;
    $('#clm-type').value = cliCurrent.type || 'pharmacy';
    $('#clm-class').value = cliCurrent.class || 'C';
    $('#clm-contact').value = cliCurrent.contact_name || '';
    $('#clm-phone').value = cliCurrent.phone || '';
    $('#cl-modal').classList.remove('hidden');
  }
});


/* ------------------- كلمة المرور: فورم بدل الـdialog ------------------- */
let uPwTarget = null;

function openUserPwCard(id) {
  const btn = document.querySelector('[data-upw="' + id + '"]');
  const row = btn && btn.closest('tr');
  const name = row ? (row.querySelector('td b') || {}).textContent : '';
  const login = row ? (row.querySelectorAll('td')[1] || {}).textContent : '';
  uPwTarget = id;
  $('#u-pw-who').textContent = (name || '') + (login ? ' (' + login.trim() + ')' : '');
  $('#u-pw-new').value = '';
  $('#u-pw-new2').value = '';
  $('#u-pw-force').value = '0';
  $('#u-pw-msg').textContent = 'الباسورد بيتحفظ في القاعدة فورًا وبيشتغل من أول دخول جاي للمستخدم.';
  const card = $('#u-pw-card');
  card.classList.remove('hidden');
  card.scrollIntoView({ block: 'center' });
  $('#u-pw-new').focus();
}

function closeUserPwCard() {
  uPwTarget = null;
  const card = $('#u-pw-card');
  if (card) card.classList.add('hidden');
}

async function saveUserPw(btn) {
  if (!uPwTarget) return toast('اختار مستخدم الأول');
  const a = ($('#u-pw-new').value || '').trim();
  const b = ($('#u-pw-new2').value || '').trim();
  const msg = $('#u-pw-msg');
  const say = (t) => { msg.textContent = t; toast(t); };
  if (a.length < 4) return say('الباسورد الجديد ٤ حروف على الأقل');
  if (a !== b) return say('الكلمتين مش زي بعض');
  btn.disabled = true;
  try {
    await api('/api/users/' + uPwTarget, { method: 'PATCH', body: { password: a, must_change: $('#u-pw-force').value === '1' } });
    toast('الباسورد اتغيّر ✓');
    closeUserPwCard();
    await loadUsers();
  } catch (err) { say(err.message || 'مش قادر أغيّر الباسورد'); }
  finally { btn.disabled = false; }
}

async function saveMyPw(btn) {
  const cur = ($('#me-pw-cur').value || '').trim();
  const a = ($('#me-pw-new').value || '').trim();
  const b = ($('#me-pw-new2').value || '').trim();
  const msg = $('#me-pw-msg');
  const say = (t) => { msg.textContent = t; toast(t); };
  if (!cur) return say('اكتب كلمة المرور الحالية');
  if (a.length < 4) return say('الباسورد الجديد ٤ حروف على الأقل');
  if (a !== b) return say('الكلمتين مش زي بعض');
  btn.disabled = true;
  try {
    await api('/api/me/password', { method: 'POST', body: { current: cur, password: a } });
    $('#me-pw-cur').value = ''; $('#me-pw-new').value = ''; $('#me-pw-new2').value = '';
    msg.textContent = 'اتغيّر ✓ — استخدم الباسورد الجديد من أول دخول جاي.';
    toast('الباسورد اتغيّر ✓');
  } catch (err) { say(err.message || 'مش قادر أغيّر الباسورد'); }
  finally { btn.disabled = false; }
}


/* ==================== التجربة والاشتراكات (لوحة المالك) ==================== */
let subsCache = [];

const subDate = (iso) => (iso
  ? new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
  : '—');

function subStatusChip(a) {
  if (a.owner) return '<span class="chip sent">معفى (مالك)</span>';
  if (a.status === 'active') return '<span class="chip sent">مفعّل</span>';
  if (a.status === 'trial') return '<span class="chip review">تجربة</span>';
  return '<span class="chip expired">منتهي</span>';
}

async function loadSubs() {
  const tb = document.querySelector('#subs-table tbody');
  if (!tb) return;
  try {
    const r = await api('/api/owner/accounts');
    subsCache = r.accounts || [];
    const s = r.summary || {};
    const sum = $('#subs-sum');
    if (sum) {
      sum.textContent = `${s.total || 0} حساب/شركة · ${s.trial || 0} في التجربة · ${s.active || 0} مفعّل · ${s.expired || 0} منتهي · مدة التجربة ${s.trial_days || 14} يوم`;
    }
    const flagged = subsCache.filter((a) => (a.flags || []).length);
    const al = $('#subs-alerts');
    if (al) {
      al.innerHTML = flagged.length
        ? '<div class="subs-alert"><b>⚠ تنبيه تحايل محتمل</b><br>' + flagged.map((a) => {
          const why = a.flags.map((f) => (f.kind === 'phone' ? 'نفس رقم التليفون زي ' : 'نفس اسم الشركة زي ') + esc(f.with.join('، '))).join(' · ');
          return esc(a.name) + ' — ' + why;
        }).join('<br>') + '</div>'
        : '';
    }
    tb.innerHTML = subsCache.length ? subsCache.map((a) => {
      const reps = (a.reps && a.reps.length)
        ? `<div class="tiny muted">${a.reps.length} مندوب: ${a.reps.slice(0, 4).map((x) => esc(x.name)).join('، ')}${a.reps.length > 4 ? ' …' : ''}</div>`
        : '';
      const flag = (a.flags || []).length ? ' <span class="tag wait">⚠ تكرار</span>' : '';
      const renew = a.owner ? '<span class="tiny muted">مستثنى دايمًا</span>' : `
          <button class="btn ghost small" data-sub-renew="30" data-sub-type="${a.type}" data-sub-id="${a.id}">شهر</button>
          <button class="btn ghost small" data-sub-renew="90" data-sub-type="${a.type}" data-sub-id="${a.id}">٣ شهور</button>
          <button class="btn ghost small" data-sub-renew="365" data-sub-type="${a.type}" data-sub-id="${a.id}">سنة</button>
          <input class="sub-days" type="number" min="1" max="3650" placeholder="أيام" data-sub-type="${a.type}" data-sub-id="${a.id}">
          <button class="btn ghost small" data-sub-custom data-sub-type="${a.type}" data-sub-id="${a.id}">مخصص</button>
          <button class="btn ghost small" data-sub-end data-sub-type="${a.type}" data-sub-id="${a.id}" title="تقفل التجربة حالًا">إنهاء</button>${a.type === 'user' ? `
          <button class="btn ghost small" data-sub-del data-sub-id="${a.id}" title="حذف نهائي (لو مفيش زيارات أو طلبات)">حذف</button>` : ''}`;
      const phone = a.type === 'user'
        ? `<input class="sub-phone" data-sub-phone="${a.id}" value="${esc(a.phone || '')}" placeholder="01…" inputmode="tel">`
        : `<span class="tiny mono" style="direction:ltr">${esc(a.phone || '—')}</span>`;
      return `<tr>
        <td><b>${esc(a.name)}</b>${flag}${reps}</td>
        <td class="muted">${subDate(a.trial_started_at)}</td>
        <td class="muted">${subDate(a.ends_at)}</td>
        <td>${a.owner ? '—' : (a.days_left || 0) + ' يوم'}</td>
        <td>${subStatusChip(a)}</td>
        <td class="row-actions">${renew}</td>
        <td>${phone}</td>
      </tr>`;
    }).join('') : '<tr><td colspan="7" class="empty">مفيش حسابات</td></tr>';
  } catch (e) { toast(e.message); }
}

async function renewSub(type, id, days, btn) {
  if (btn) btn.disabled = true;
  try {
    const r = await api('/api/owner/renew', { method: 'POST', body: { type, id, days } });
    toast('اتجدّد ' + days + ' يوم — آخر يوم ' + subDate(r.account.ends_at));
    await loadSubs();
  } catch (e) { toast(e.message); }
  finally { if (btn) btn.disabled = false; }
}

document.addEventListener('click', async (e) => {
  const renewBtn = e.target.closest && e.target.closest('[data-sub-renew]');
  if (renewBtn) {
    const days = Number(renewBtn.dataset.subRenew);
    return renewSub(renewBtn.dataset.subType, renewBtn.dataset.subId, days, renewBtn);
  }
  const custom = e.target.closest && e.target.closest('[data-sub-custom]');
  if (custom) {
    const wrap = custom.closest('td');
    const input = wrap ? wrap.querySelector('.sub-days') : null;
    const days = Number(input && input.value);
    if (!days || days < 1) return toast('اكتب عدد أيام صحيح');
    return renewSub(custom.dataset.subType, custom.dataset.subId, Math.round(days), custom);
  }
  const delBtn = e.target.closest && e.target.closest('[data-sub-del]');
  if (delBtn) {
    if (delBtn.dataset.armed !== '1') {
      delBtn.dataset.armed = '1';
      delBtn.textContent = 'متأكد؟';
      setTimeout(() => { if (delBtn.dataset.armed === '1') { delBtn.dataset.armed = ''; delBtn.textContent = 'حذف'; } }, 5000);
      return;
    }
    delBtn.dataset.armed = '';
    delBtn.disabled = true;
    try {
      await api('/api/users/' + delBtn.dataset.subId + '?purge=1', { method: 'DELETE' });
      toast('الحساب اتحذف نهائي');
      await loadSubs();
    } catch (err) { toast(err.message); }
    finally { delBtn.disabled = false; }
    return;
  }
  const endBtn = e.target.closest && e.target.closest('[data-sub-end]');
  if (endBtn) {
    // تأكيد على مرحلتين بدل نافذة confirm (بتقف الطلب)
    if (endBtn.dataset.armed !== '1') {
      endBtn.dataset.armed = '1';
      endBtn.textContent = 'متأكد؟';
      setTimeout(() => { if (endBtn.dataset.armed === '1') { endBtn.dataset.armed = ''; endBtn.textContent = 'إنهاء'; } }, 5000);
      return;
    }
    endBtn.dataset.armed = '';
    endBtn.disabled = true;
    try {
      await api('/api/owner/trial-end', { method: 'POST', body: { type: endBtn.dataset.subType, id: endBtn.dataset.subId } });
      toast('اتقفل — الحساب مش هيدخل غير بعد التجديد');
      await loadSubs();
    } catch (err) { toast(err.message); }
    finally { endBtn.disabled = false; }
  }
});

document.addEventListener('change', async (e) => {
  const ph = e.target.closest && e.target.closest('[data-sub-phone]');
  if (!ph) return;
  try {
    await api('/api/users/' + ph.dataset.subPhone, { method: 'PATCH', body: { phone: ph.value } });
    toast('التليفون اتحفظ ✓');
    await loadSubs();
  } catch (err) { toast(err.message); }
});
