/* تاب الخرائط: زيارات / مسارات / الآن — بنفس عزل المستخدم على السيرفر */
(function () {
  const COLORS = ['#0e7c66', '#c0392b', '#2d5bd1', '#a86900', '#7b3fa0', '#0f8b8d', '#b3541e', '#4a5a53'];
  let built = false;
  let maps = { visits: null, routes: null, live: null };
  let layers = { visits: null, routes: null, live: null };
  let current = 'visits';

  const todayKey = () => {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  };
  const daysAgo = (n) => {
    const d = new Date(Date.now() - n * 864e5);
    const p = (x) => String(x).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  };
  const ar = (n) => (Number(n) || 0).toLocaleString('en-US');

  function build() {
    const pane = document.getElementById('tab-maps');
    if (!pane || built) return;
    built = true;
    pane.innerHTML = `
      <div class="card pad" style="padding:12px;margin-bottom:12px">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <button class="btn small" data-maps-tab="visits" type="button">زيارات الفترة</button>
          <button class="btn ghost small" data-maps-tab="routes" type="button">مسارات المندوبين</button>
          <button class="btn ghost small" data-maps-tab="live" type="button">الآن (آخر ظهور)</button>
          <div style="flex:1"></div>
          <span class="small muted" id="maps-sum"></span>
        </div>
      </div>

      <div id="maps-sec-visits">
        <div class="card pad" style="padding:10px 12px;margin-bottom:10px;display:flex;gap:8px;flex-wrap:wrap;align-items:end">
          <label class="small">من <input type="date" id="mv-from"></label>
          <label class="small">إلى <input type="date" id="mv-to"></label>
          <button class="btn primary small" type="button" id="mv-run">تحديث</button>
        </div>
        <div id="map-visits" style="height:440px;border-radius:14px;overflow:hidden;border:1px solid #e3ece8"></div>
      </div>

      <div id="maps-sec-routes" class="hidden">
        <div class="card pad" style="padding:10px 12px;margin-bottom:10px;display:flex;gap:8px;flex-wrap:wrap;align-items:end">
          <label class="small">من <input type="date" id="mr-from"></label>
          <label class="small">إلى <input type="date" id="mr-to"></label>
          <label class="small">المندوب <select id="mr-rep"><option value="all">كل المندوبين</option></select></label>
          <button class="btn primary small" type="button" id="mr-run">تحديث</button>
        </div>
        <div id="map-routes" style="height:440px;border-radius:14px;overflow:hidden;border:1px solid #e3ece8"></div>
        <div id="mr-legend" class="small" style="display:flex;gap:10px;flex-wrap:wrap;margin-top:8px"></div>
      </div>

      <div id="maps-sec-live" class="hidden">
        <div class="card pad" style="padding:10px 12px;margin-bottom:10px;display:flex;gap:8px;align-items:center">
          <button class="btn primary small" type="button" id="ml-run">تحديث</button>
          <span class="small muted">آخر ظهور لكل مندوب — الدبوس الأحمر = متأخر، الرمادي = مش متصل</span>
        </div>
        <div id="map-live" style="height:440px;border-radius:14px;overflow:hidden;border:1px solid #e3ece8"></div>
        <div id="ml-list" class="small" style="margin-top:8px;display:grid;gap:6px"></div>
      </div>`;

    document.getElementById('mv-from').value = daysAgo(6);
    document.getElementById('mv-to').value = todayKey();
    document.getElementById('mr-from').value = todayKey();
    document.getElementById('mr-to').value = todayKey();

    pane.querySelectorAll('[data-maps-tab]').forEach((b) => {
      b.addEventListener('click', () => showSection(b.dataset.mapsTab));
    });
    document.getElementById('mv-run').addEventListener('click', loadVisits);
    document.getElementById('mr-run').addEventListener('click', loadRoutes);
    document.getElementById('ml-run').addEventListener('click', loadLive);
  }

  function showSection(which) {
    current = which;
    ['visits', 'routes', 'live'].forEach((k) => {
      const sec = document.getElementById('maps-sec-' + k);
      if (sec) sec.classList.toggle('hidden', k !== which);
    });
    document.querySelectorAll('[data-maps-tab]').forEach((b) => {
      b.className = b.dataset.mapsTab === which ? 'btn small' : 'btn ghost small';
    });
    setTimeout(() => { if (maps[which]) maps[which].invalidateSize(); }, 80);
    if (which === 'visits') loadVisits();
    if (which === 'routes') loadRoutes();
    if (which === 'live') loadLive();
  }

  function ensureMap(key) {
    if (maps[key]) return maps[key];
    const el = document.getElementById('map-' + key);
    if (!el || typeof L === 'undefined') return null;
    maps[key] = L.map(el).setView([30.7899, 31.0019], 11);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '© OpenStreetMap',
    }).addTo(maps[key]);
    layers[key] = L.layerGroup().addTo(maps[key]);
    return maps[key];
  }

  function pin(color) {
    return L.divIcon({
      className: '',
      html: '<div style="width:16px;height:16px;border-radius:50%;background:' + color + ';border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.35)"></div>',
      iconSize: [16, 16], iconAnchor: [8, 8],
    });
  }

  async function loadVisits() {
    build();
    const from = document.getElementById('mv-from').value || '';
    const to = document.getElementById('mv-to').value || '';
    const sum = document.getElementById('maps-sum');
    try {
      const d = await api('/api/ops/maps/visits?from=' + from + '&to=' + to);
      ensureMap('visits');
      layers.visits.clearLayers();
      const pts = [];
      (d.visits || []).forEach((v) => {
        const m = L.marker([v.lat, v.lng], { icon: pin('#0e7c66') });
        m.bindPopup('<b>' + esc(v.client) + '</b><br>' + esc(v.rep_name) + '<br>' + esc(v.date) + ' — ' + esc(v.time));
        m.addTo(layers.visits);
        pts.push([v.lat, v.lng]);
      });
      if (pts.length) maps.visits.fitBounds(pts, { padding: [24, 24], maxZoom: 14 });
      if (sum) sum.textContent = 'زيارات: ' + ar(d.count) + ' (' + from + ' → ' + to + ')';
    } catch (e) { if (sum) sum.textContent = e.message; }
  }

  async function loadRoutes() {
    build();
    const from = document.getElementById('mr-from').value || '';
    const to = document.getElementById('mr-to').value || '';
    const rep = document.getElementById('mr-rep').value || 'all';
    const sum = document.getElementById('maps-sum');
    try {
      const d = await api('/api/ops/maps/routes?from=' + from + '&to=' + to + '&rep_id=' + rep);
      const sel = document.getElementById('mr-rep');
      if (sel && sel.options.length <= 1) {
        sel.innerHTML = '<option value="all">كل المندوبين</option>' +
          (d.reps || []).map((r) => '<option value="' + r.id + '">' + esc(r.name) + '</option>').join('');
        sel.value = rep;
      }
      ensureMap('routes');
      layers.routes.clearLayers();
      const legend = document.getElementById('mr-legend');
      const bounds = [];
      let legendHtml = '';
      (d.routes || []).forEach((r, i) => {
        const color = COLORS[i % COLORS.length];
        if (r.points && r.points.length > 1) {
          const line = L.polyline(r.points.map((p) => [p.lat, p.lng]), { color, weight: 4, opacity: 0.85 });
          line.addTo(layers.routes);
          r.points.forEach((p) => bounds.push([p.lat, p.lng]));
        }
        legendHtml += '<span><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:' + color + ';margin-inline-end:5px"></span>' + esc(r.rep_name) + ' (' + ar(r.count) + ' نقطة)</span>';
      });
      if (legend) legend.innerHTML = legendHtml || '<span class="muted">مفيش مسارات في الفترة دي</span>';
      if (bounds.length) maps.routes.fitBounds(bounds, { padding: [24, 24], maxZoom: 14 });
      if (sum) sum.textContent = 'مسارات: ' + (d.routes || []).length + ' مندوب (' + from + ' → ' + to + ')';
    } catch (e) { if (sum) sum.textContent = e.message; }
  }

  async function loadLive() {
    build();
    const sum = document.getElementById('maps-sum');
    try {
      const d = await api('/api/ops/maps/live');
      ensureMap('live');
      layers.live.clearLayers();
      const bounds = [];
      const list = [];
      (d.reps || []).forEach((r) => {
        const color = r.state === 'online' ? '#0e7c66' : r.state === 'late' ? '#c0392b' : '#8a9490';
        if (r.lat != null && r.lng != null) {
          const m = L.marker([r.lat, r.lng], { icon: pin(color) });
          m.bindPopup('<b>' + esc(r.name) + '</b><br>' + esc(r.area || '') + '<br>' +
            (r.last_seen ? 'آخر ظهور: ' + new Date(r.last_seen).toLocaleString('ar-EG') : 'مفيش ظهور'));
          m.addTo(layers.live);
          bounds.push([r.lat, r.lng]);
        }
        list.push('<div><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:' + color + ';margin-inline-end:6px"></span><b>' + esc(r.name) + '</b> — ' +
          (r.last_seen ? 'آخر ظهور ' + (r.minutes_ago != null ? r.minutes_ago + ' دقيقة' : '') : 'مفيش ظهور') +
          (r.shift_active ? ' · <span style="color:#0e7c66">الشيفت مفتوح</span>' : ' · <span class="muted">الشيفت مقفول</span>') + '</div>');
      });
      const box = document.getElementById('ml-list');
      if (box) box.innerHTML = list.join('') || '<div class="muted">مفيش مندوبين</div>';
      if (bounds.length) maps.live.fitBounds(bounds, { padding: [24, 24], maxZoom: 14 });
      if (sum) sum.textContent = 'مندوبين: ' + (d.reps || []).length;
    } catch (e) { if (sum) sum.textContent = e.message; }
  }

  window.loadMapsTab = function () {
    build();
    showSection(current || 'visits');
  };
})();
