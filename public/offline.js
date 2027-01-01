/* ==================== الكتالوج أوفلاين + طابور الطلبات ==================== */
/* الكتالوج بينزل على الموبايل ويتحدث لما يبقى فيه نت، والبحث بيشتغل من النسخة
   المحفوظة لو النت قطع. الطلبات اللي بتتعمل أوفلاين بتتحفظ وتتزامن لوحدها. */

const CATALOG_KEY = 'rv_catalog_v1';
const QUEUE_KEY = 'rv_order_queue_v1';

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) { return fallback; }
}
function writeJson(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
}

function catalogCache() { return readJson(CATALOG_KEY, null); }

async function refreshCatalogCache() {
  // قبل الدخول مفيش توكن — الطلب هيرجع 401 ويعمل تسجيل خروج مش مطلوب
  if (!state || !state.token) return false;
  try {
    const r = await api('/api/items/offline');
    if (!r || !r.items) return false;
    writeJson(CATALOG_KEY, { ts: Date.now(), items: r.items });
    return true;
  } catch (e) { return false; }
}

/** بحث في الكتالوج المحفوظ — بيشتغل من غير نت */
function offlineSearch(term, limit = 12) {
  const cache = catalogCache();
  if (!cache || !cache.items) return [];
  const norm = (s) => String(s == null ? '' : s)
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/[إأآا]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ').trim().toLowerCase();
  const n = norm(term);
  if (!n) return [];
  const scored = [];
  for (const it of cache.items) {
    const name = norm(it.name);
    const code = norm(it.code);
    let score = 0;
    if (code === n) score = 1;
    else if (name.includes(n)) score = 0.9;
    else if (code.includes(n)) score = 0.7;
    else {
      const words = n.split(' ').filter(Boolean);
      const hit = words.filter((w) => name.includes(w)).length;
      if (hit && hit === words.length) score = 0.6;
    }
    if (score) scored.push({ it, score });
  }
  scored.sort((a, b) => b.score - a.score || String(a.it.name).localeCompare(String(b.it.name), 'ar'));
  return scored.slice(0, limit).map((x) => x.it);
}

/* --------------------------- طابور الطلبات --------------------------- */
function queuedOrders() { return readJson(QUEUE_KEY, []); }

function queueOrder(payload) {
  const q = queuedOrders();
  q.push({ payload, at: Date.now() });
  writeJson(QUEUE_KEY, q);
  return q.length;
}

async function flushOrderQueue() {
  const q = queuedOrders();
  if (!q.length) return 0;
  let done = 0;
  const left = [];
  for (const item of q) {
    try {
      await api('/api/orders', { method: 'POST', body: item.payload });
      done++;
    } catch (e) {
      left.push(item);
      break;
    }
  }
  writeJson(QUEUE_KEY, left);
  if (done && typeof loadOrders === 'function') { try { await loadOrders(); } catch (e) {} }
  if (done && typeof toast === 'function') toast(`اتزامن ${done} طلب كان محفوظ على الموبايل ✓`);
  return done;
}

window.addEventListener('online', () => {
  flushOrderQueue();
  refreshCatalogCache();
  if (typeof toast === 'function') toast('النت رجع — بحدّث الكتالوج');
});
window.addEventListener('offline', () => {
  if (typeof toast === 'function') toast('النت قطع — الكتالوج والبحث شغالين من الموبايل');
});

/* نزّل الكتالوج أول ما التطبيق يفتح، وكل ما يبقى فيه نت */
(function initOffline() {
  const orig = window.enterApp;
  if (typeof orig === 'function') {
    window.enterApp = async function () {
      const r = await orig.apply(this, arguments);
      refreshCatalogCache();
      flushOrderQueue();
      return r;
    };
  }
  setTimeout(() => { if (navigator.onLine) refreshCatalogCache(); }, 2500);
})();
