/**
 * تطبيق زيارات المندوبين - نسخة تجريبية (Demo)
 * سيرفر واحد بدون أي مكتبات خارجية: Node.js فقط.
 * التخزين في ملف JSON + صور على القرص.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const { buildXlsx, zip } = require('./lib/xlsx');
const { parseCatalogFile } = require('./lib/catalog');
const { parseToLines, parseDealText, matchLine, buildVocab, aliasKey, normalize, simRatio } = require('./lib/parser');
const STORE = require('./lib/store');
const AUTH = require('./lib/auth');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const PUB = path.join(ROOT, 'public');

/* ---------------- اسم التطبيق من مكان واحد: brand.json ---------------- */
function readBrand() {
  const fallback = {
    ar: 'جولة', en: 'Gawla', store: 'جولة — زيارات المندوبين', tagline: 'زيارات · خط سير · أوردرات',
    logo: '/brand/logo.png', splash: '/brand/splash-poster.png',
    theme: { primary: '#0A3F49', dark: '#062B33', soft: '#E8F0F1', accent: '#8FD3D8', bg: '#F1F4F5', ink: '#0D2124', line: '#E0E7E8', muted: '#5E7376', c1: '#0A3F49', c2: '#12616C' },
  };
  try {
    return Object.assign(fallback, JSON.parse(fs.readFileSync(path.join(ROOT, 'brand.json'), 'utf8')));
  } catch (e) { return fallback; }
}
function brandManifest(b) {
  return {
    name: b.store || (b.ar + ' — ' + b.en),
    short_name: b.ar,
    description: b.tagline,
    lang: 'ar',
    dir: 'rtl',
    start_url: '/?source=pwa',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: (b.theme && b.theme.primary) || '#0A3F49',
    theme_color: (b.theme && b.theme.primary) || '#0A3F49',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [{ name: 'تسجيل زيارة', url: '/?action=visit', icons: [{ src: '/icon-192.png', sizes: '192x192' }] }],
    id: '/',
  };
}
const DATA_DIR = path.join(ROOT, 'data');
const PHOTO_DIR = path.join(DATA_DIR, 'photos');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const GEOFENCE_M = 50; // دايرة العميل الافتراضية بالمتر (بتتغير من إعدادات الشركة)
const RESET_PASSWORD = '1234'; // الباسورد المؤقت بعد أي إعادة تعيين — بيتغيّر إجباري أول دخول

// التجربة المجانية: كل حساب جديد بياخد TRIAL_DAYS يوم من تاريخ إنشاء الحساب، وبعدها السيرفر بيقفل
const TRIAL_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

const DEFAULT_SETTINGS = {
  company: 'شركة النيل للأدوية', track_interval_min: 2, stale_days: 7, shift_auto_close_hour: 23,
  geofence_m: 50, // دايرة العميل بالمتر (افتراضي 50)
  arrival_repeat_hours: 4, // أقل مدة بين إشعار وصول وإشعار تاني لنفس العميل
  arrival_overlay: false, // عرض شاشة الوصول فوق التطبيقات (محتاج إذن ومقفول افتراضيًا)
  class_targets: { A: 4, B: 2, C: 1 }, // زيارات العميل في الشهر لكل تصنيف
  trial_days: TRIAL_DAYS, trial_contact: '+201206664280', // رقم التجديد اللي بيظهر في شاشة القفل
};

// أسباب عدم الطلب في الزيارة
const NO_ORDER_REASONS = [
  { code: 'competitor', label: 'منافس' },
  { code: 'price', label: 'سعر' },
  { code: 'stock', label: 'مخزون' },
  { code: 'no_need', label: 'العميل مش محتاج' },
  { code: 'visit_only', label: 'زيارة فقط' },
  { code: 'other', label: 'سبب تاني' },
];
const reasonLabel = (code) => (NO_ORDER_REASONS.find((r) => r.code === code) || {}).label || '';
// الأسباب المتاحة للمندوب دلوقتي (منافس اتشال من الاختيارات، ولسه بيتقرأ للزيارات القديمة)
const VISIT_REASON_CODES = NO_ORDER_REASONS.filter((r) => r.code !== 'competitor').map((r) => r.code);

// نوع العميل — بيتسجل أول مرة وقت التسجيل وبيتستخدم بعد كده
const CLIENT_TYPES = [
  { code: 'pharmacy', label: 'صيدلية', plural: 'الصيدليات' },
  { code: 'hospital', label: 'مستشفى', plural: 'المستشفيات' },
  { code: 'clinic', label: 'عيادة', plural: 'العيادات' },
  { code: 'store', label: 'مخزن', plural: 'المخازن' },
  { code: 'hyper', label: 'هايبر', plural: 'الهايبرات' },
  { code: 'distributor', label: 'موزع', plural: 'الموزعين' },
];
/** مسمّى العميل حسب نوع شركة العميل (صيدلية/مستشفى/عيادة/مخزن/هايبر) */
function clientTermsOf(company) {
  const t = CLIENT_TYPES.find((x) => x.code === (company && company.client_type)) || CLIENT_TYPES[0];
  return { code: t.code, singular: t.label, plural: t.plural };
}
const clientTypeLabel = (code) => (CLIENT_TYPES.find((t) => t.code === code) || CLIENT_TYPES[0]).label;
const normPhone = (v) => String(v || '').replace(/[^0-9+]/g, '').replace(/^\+/, '');

fs.mkdirSync(PHOTO_DIR, { recursive: true });

/* ------------------------------ أدوات مساعدة ------------------------------ */
const id = (p) => p + '_' + crypto.randomBytes(6).toString('hex');
const now = () => new Date().toISOString();
const TZ = 'Africa/Cairo';

function dateKey(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}

function timeLabel(iso) {
  return new Intl.DateTimeFormat('ar-EG', {
    timeZone: TZ, hour: '2-digit', minute: '2-digit',
  }).format(new Date(iso));
}

// وقت بأرقام إنجليزية — للتصدير لـ Excel
function timeLabelEn(iso) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(iso));
}

// المسافة بالمتر بين نقطتين (Haversine)
function distanceM(a, b) {
  const R = 6371000;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(s)));
}

/* --------------- العنوان من الخريطة (OpenStreetMap Nominatim) --------------- */
const GEO_UA = 'rep-visits-demo/1.0 (bakeercairo2020@gmail.com)';

function geocodeReverse(lat, lng) {
  return new Promise((resolve) => {
    const la = Number(lat);
    const ln = Number(lng);
    if (!isFinite(la) || !isFinite(ln)) return resolve('');
    const key = la.toFixed(5) + ',' + ln.toFixed(5);
    db.geocache = db.geocache || {};
    if (db.geocache[key]) return resolve(db.geocache[key]);
    const url = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=ar'
      + '&lat=' + la.toFixed(6) + '&lon=' + ln.toFixed(6);
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    let req;
    try {
      req = https.get(url, { headers: { 'User-Agent': GEO_UA, 'Accept-Language': 'ar', 'Accept': 'application/json' }, timeout: 7000 }, (res) => {
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { buf += c; });
        res.on('end', () => {
          try {
            const j = JSON.parse(buf);
            const a = j.address || {};
            const composed = [
              [a.road, a.house_number].filter(Boolean).join(' '),
              a.neighbourhood || a.suburb || a.village,
              a.city || a.town || a.county,
              a.state,
            ].filter(Boolean).join('، ');
            const addr = composed || j.display_name || '';
            if (addr) { db.geocache[key] = addr; saveDb(); }
            finish(addr);
          } catch (e) { finish(''); }
        });
      });
    } catch (e) { return finish(''); }
    req.on('error', () => finish(''));
    req.on('timeout', () => { try { req.destroy(); } catch (e) {} finish(''); });
  });
}

// لو العميل ملوش عنوان: نجيبه من مكانه على الخريطة
async function ensureAddress(ph) {
  if (!ph) return '';
  if (ph.address && String(ph.address).trim()) return ph.address;
  if (ph.lat == null || ph.lng == null) return '';
  const addr = await geocodeReverse(ph.lat, ph.lng);
  if (addr) {
    ph.address = addr;
    ph.geocoded_at = now();
    saveDb();
  }
  return ph.address || '';
}

function readBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

// حفظ صورة مرفوعة كـ dataURL وإرجاع مسارها
/** رفع الصور المؤقتة للقاعدة (بتتنادى مع كل حفظ) */
const pendingPhotos = [];
const photoMap = new Map(); // اسم الملف المحلي -> id في القاعدة

async function flushPhotos() {
  if (STORE.MODE === 'file' || !pendingPhotos.length) return;
  const batch = pendingPhotos.splice(0, pendingPhotos.length);
  for (const ph of batch) {
    try {
      const pid = await STORE.putPhoto(ph.buf, ph.mime, ph.id);
      photoMap.set(ph.name, pid);
    } catch (e) {
      pendingPhotos.push(ph);
      console.error('[db] صورة مش اترفعت:', e.message);
    }
  }
}

function savePhoto(dataUrl, prefix = 'p') {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 5 * 1024 * 1024) return null;
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  // في وضع القاعدة: الاسم نفسه هو الـid جوه جدول photos عشان يشتغل بعد أي restart
  const dbId = 'db_' + crypto.randomBytes(10).toString('hex');
  const name = STORE.MODE === 'file'
    ? `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`
    : dbId;
  fs.writeFileSync(path.join(PHOTO_DIR, name), buf);
  if (STORE.MODE !== 'file') {
    pendingPhotos.push({ name, id: dbId, buf, mime: 'image/' + (ext === 'jpg' ? 'jpeg' : ext) });
  }
  return '/data/photos/' + name;
}

/* -------------------------------- البيانات -------------------------------- */
const CENTER = { lat: 30.7900, lng: 31.0010 }; // وسط طنطا

const SEED_PHARMACIES = [
  ['صيدلية العزبي', 30.7912, 31.0006, 'شارع الجيش'],
  ['صيدلية سيف', 30.7893, 31.0028, 'شارع البحر'],
  ['صيدلية مصر', 30.7878, 30.9995, 'ميدان الساعة'],
  ['صيدلية الشفاء', 30.7925, 30.9982, 'شارع البطل أحمد عبد العزيز'],
  ['صيدلية النور', 30.7862, 31.0031, 'شارع سعيد'],
  ['صيدلية الرحمة', 30.7940, 31.0042, 'شارع عمر بن الخطاب'],
  ['صيدلية ابن سينا', 30.7855, 30.9971, 'شارع القاضي'],
  ['صيدلية السلام', 30.7888, 31.0062, 'شارع المديرية'],
  ['صيدلية المدينة', 30.7951, 30.9965, 'شارع الحلو'],
  ['صيدلية الأمل', 30.7839, 31.0050, 'شارع ترعة الشرق'],
  ['صيدلية الفارابي', 30.7905, 31.0085, 'شارع النحاس'],
  ['صيدلية الهدى', 30.7869, 30.9940, 'شارع الجندي'],
  ['صيدلية الشرق', 30.7931, 31.0098, 'شارع الاستاد'],
  ['صيدلية الحياة', 30.7818, 30.9998, 'شارع فجر الإسلام'],
  ['صيدلية العروبة', 30.7972, 31.0021, 'شارع العروبة'],
];

const SEED_ITEMS = require('./lib/seed-items');

function loadSeedItems() {
  const candidates = ['catalog.xlsx', 'catalog.csv'];
  const name = candidates.find((f) => fs.existsSync(path.join(ROOT, 'seed', f)));
  const file = name ? path.join(ROOT, 'seed', name) : null;
  try {
    if (file) {
      const parsed = parseCatalogFile(fs.readFileSync(file), name);
      if (parsed.items.length) {
        return parsed.items.map((it, i) => ({
          id: 'it_' + String(i + 1).padStart(3, '0'),
          code: it.code,
          name: it.name,
          unit: it.unit,
          price: it.price,
          price_retail: it.price_retail != null ? it.price_retail : null,
          price_multi: !!it.price_multi,
          active: true,
          created_at: now(),
          source: 'catalog',
        }));
      }
    }
  } catch (e) {
    console.error('مش قادر أقرا كتالوج البداية:', e.message);
  }
  return SEED_ITEMS.map(([code, name, unit, price], i) => ({
    id: 'it_' + String(i + 1).padStart(3, '0'),
    code, name, unit, price, price_retail: null, price_multi: false,
    active: true, created_at: now(), source: 'seed',
  }));
}

/* ------------------------- الدفع: كود مرجعي ولينك عام ------------------------- */
const PAY_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
function genRefCode() {
  let s = '';
  for (let i = 0; i < 4; i++) s += PAY_ALPHABET[crypto.randomBytes(1)[0] % PAY_ALPHABET.length];
  return 'GAWLA-' + s;
}
/** كل شركة ليها كود مرجعي ثابت ولينك دفع عام — بيتولدوا مرة واحدة وبعدين مبيتغيروش */
function ensurePayIds(c) {
  if (!c) return c;
  let changed = false;
  if (!c.ref_code) { c.ref_code = genRefCode(); changed = true; }
  if (!c.pay_token) { c.pay_token = crypto.randomBytes(12).toString('hex'); changed = true; }
  return changed;
}
function payDueOf(c) {
  const list = (db.payments || []).filter((x) => x.company_id === c.id && x.status !== 'paid');
  const total = list.reduce((s2, x) => s2 + (Number(x.amount) || 0), 0);
  if (list.length) return { amount: total, period: String(list[0].period || '') };
  const st = companyPayStateLite(c);
  if (st === 'trial' || st === 'paid') return { amount: 0, period: '' };
  return { amount: companyPriceLite(c), period: dateKey(new Date()).slice(0, 7) };
}
function companyPayStateLite(c) {
  if (c.active === false) return 'stopped';
  const nowMs = Date.now();
  const planMs = c.plan_until ? new Date(c.plan_until).getTime() : 0;
  const trialMs = c.trial_ends_at ? new Date(c.trial_ends_at).getTime() : 0;
  const due = (db.payments || []).some((x) => x.company_id === c.id && x.status !== 'paid');
  if (planMs) return planMs > nowMs ? 'paid' : 'late';
  if (due) return 'late';
  if (trialMs) return trialMs > nowMs ? 'trial' : 'late';
  return 'late';
}
function companyPriceLite(c) {
  const b = c.billing || {};
  const fixed = Number(c.price_monthly) || 0;
  if (fixed > 0) return fixed;
  if (b.mode === 'package') return Number(b.package) || 0;
  return Number(b.per_rep) || 0;
}

function seed() {
  const db = {
    users: [
      { id: 'u_rep1', username: 'ahmed', password: '1234', name: 'أحمد سامي', role: 'rep', area: 'طنطا' },
      { id: 'u_rep2', username: 'mona', password: '1234', name: 'منى خليل', role: 'rep', area: 'المحلة' },
      { id: 'u_admin', username: 'admin', password: 'admin', name: 'مشرف المبيعات', role: 'super', branches: ['طنطا', 'المحلة', 'كفر الزيات'] },
    ],
    items: loadSeedItems(),
    orders: [],
    pharmacies: SEED_PHARMACIES.map(([name, lat, lng, address], i) => ({
      id: 'ph_' + String(i + 1).padStart(2, '0'),
      name, lat, lng, address,
      area: i < 8 ? 'طنطا' : i < 12 ? 'المحلة' : 'كفر الزيات',
      status: i >= 12 ? 'pending' : 'approved',
      photo: null,
      created_by: i >= 12 ? 'u_rep1' : 'seed',
      created_at: now(),
    })),
    visits: [],
    suggestions: [],
    shifts: {},
  };

  // زيارتين تجريبيتين النهاردة عشان القوايم تبان مليانة
  const t = new Date();
  const v1 = new Date(t.getTime() - 3 * 3600 * 1000).toISOString();
  const v2 = new Date(t.getTime() - 95 * 60 * 1000).toISOString();
  db.visits.push({
    id: id('v'), rep_id: 'u_rep1', pharmacy_id: 'ph_01', pharmacy_name: 'صيدلية العزبي',
    lat: 30.7912, lng: 31.0006, distance_m: 8, photo: null,
    note: 'استلام طلبية الشهر + توزيع عينات', source: 'geofence', created_at: v1,
  });
  db.visits.push({
    id: id('v'), rep_id: 'u_rep1', pharmacy_id: 'ph_03', pharmacy_name: 'صيدلية مصر',
    lat: 30.7878, lng: 30.9995, distance_m: 14, photo: null,
    note: 'متابعة أرصدة الأصناف', source: 'manual', created_at: v2,
  });

  // طلبات تجريبية: مرسل، مراجعة، ومسودة
  const it = (keyword, qty) => {
    const item = db.items.find((x) => x.name.includes(keyword)) || db.items[0];
    return {
      id: id('oi'), item_id: item.id, code: item.code, name: item.name, unit: item.unit,
      price: item.price, qty, custom: false,
    };
  };
  const o1 = {
    id: id('o'), seq: 1, rep_id: 'u_rep1', rep_name: 'أحمد سامي',
    pharmacy_id: 'ph_01', pharmacy_name: 'صيدلية العزبي', visit_id: db.visits[0].id,
    status: 'sent', note: 'طلبية الشهر — التوصيل يوم الخميس',
    items: [it('سنسوداين', 12), it('فوكس سيلفر', 24), it('هيمالايا غسول', 10), it('لوريانو شامبو', 8)],
    created_at: v1, updated_at: v1, sent_at: v1,
  };
  const o2 = {
    id: id('o'), seq: 2, rep_id: 'u_rep1', rep_name: 'أحمد سامي',
    pharmacy_id: 'ph_03', pharmacy_name: 'صيدلية مصر', visit_id: db.visits[1].id,
    status: 'sent', note: '',
    items: [it('سولفاكس', 15), it('نونو زيت', 6), it('بلو لاين', 4)],
    created_at: v2, updated_at: v2, sent_at: v2,
  };
  const o3 = {
    id: id('o'), seq: 3, rep_id: 'u_rep2', rep_name: 'منى خليل',
    pharmacy_id: 'ph_05', pharmacy_name: 'صيدلية النور', visit_id: null,
    status: 'review', note: 'محتاجة تأكيد على سعر الأمبول',
    items: [it('تويفل', 20), it('سوبر كيدز', 2), { id: id('oi'), item_id: null, code: '', name: 'مناديل مبللة 80 قطعة', unit: 'باكو', price: 25, qty: 6, custom: true, needs_review: true }],
    created_at: new Date(t.getTime() - 40 * 60 * 1000).toISOString(),
    updated_at: new Date(t.getTime() - 25 * 60 * 1000).toISOString(),
    sent_at: null,
  };
  db.orders.push(o1, o2, o3);

  // ديلات تجريبية
  const deal = (keyword, qty, price, result, ph, rep, when, note) => {
    const item = db.items.find((x) => x.name.includes(keyword)) || db.items[0];
    return {
      id: id('d'), rep_id: rep.id, rep_name: rep.name,
      pharmacy_id: ph.id, pharmacy_name: ph.name, visit_id: null,
      item_id: item.id, code: item.code, name: item.name, unit: item.unit,
      qty, price, result, note: note || '', created_at: when,
    };
  };
  const rep1 = db.users[0];
  const rep2 = db.users[1];
  db.deals = [
    deal('سنسوداين', 12, 27.58, 'agreed', db.pharmacies[0], rep1, v1, 'اتفقنا على 12 علبة'),
    deal('فوكس سيلفر', 24, 11.2, 'agreed', db.pharmacies[0], rep1, v1, ''),
    deal('تويفل', 10, 43.41, 'refused', db.pharmacies[2], rep1, v2, 'عندهم ستوك'),
    deal('هيمالايا', 6, 105.25, 'agreed', db.pharmacies[4], rep2, new Date(t.getTime() - 40 * 60 * 1000).toISOString(), ''),
  ];

  // عروض واصلّة للمندوبين
  db.offers = [
    {
      id: id('of'), title: 'عرض الأسبوع: سنسوداين خصم 15%',
      body: 'خصم إضافي 15% على معجون أسنان سنسوداين لكل صيدلية تطلب 12 علبة أو أكتر، العرض ساري لحد آخر الشهر.',
      source: 'message', pharmacy_id: null, area: 'طنطا',
      created_at: new Date(t.getTime() - 5 * 3600 * 1000).toISOString(), active: true,
    },
    {
      id: id('of'), title: 'عرض هيمالايا — زجاجة إضافية',
      body: 'مع كل 6 زجاجات هيمالايا غسول، زجاجة إضافية هدية للصيدلية.',
      source: 'notification', pharmacy_id: 'ph_01', area: null,
      created_at: new Date(t.getTime() - 90 * 60 * 1000).toISOString(), active: true,
    },
    {
      id: id('of'), title: 'تصفية تويفل',
      body: 'خصم 20% على تويفل منظف متعدد الأغراض 500 مل.',
      source: 'message', pharmacy_id: null, area: 'المحلة',
      created_at: new Date(t.getTime() - 26 * 3600 * 1000).toISOString(), active: true,
    },
  ];
  db.offer_actions = [
    {
      id: id('oa'), offer_id: db.offers[1].id, rep_id: rep2.id, rep_name: rep2.name,
      kind: 'visit', ref_id: null, note: 'اتكلمنا في العرض',
      created_at: new Date(t.getTime() - 30 * 60 * 1000).toISOString(),
    },
  ];
  db.settings = { ...DEFAULT_SETTINGS };
  return db;
}

/** يزامن كتالوج الأصناف مع ملف seed/catalog.xlsx (بيضيف الناقص ويشيل الأصناف التجريبية القديمة) */
function syncCatalogWithFile() {
  const candidates = ['catalog.xlsx', 'catalog.csv'];
  const name = candidates.find((f) => fs.existsSync(path.join(ROOT, 'seed', f)));
  if (!name) return;
  let parsed;
  try {
    parsed = parseCatalogFile(fs.readFileSync(path.join(ROOT, 'seed', name)), name);
  } catch (e) {
    console.error('مش قادر أزامن الكتالوج:', e.message);
    return;
  }
  if (!parsed.items.length) return;
  db.items = db.items || [];
  const byCode = new Map();
  for (const it of db.items) byCode.set(String(it.code || '').trim(), it);
  let added = 0;
  let updated = 0;
  for (const it of parsed.items) {
    const key = String(it.code || '').trim();
    const ex = key ? byCode.get(key) : db.items.find((x) => x.name === it.name);
    if (ex) {
      if (ex.name !== it.name || (it.unit && ex.unit !== it.unit)) {
        ex.name = it.name;
        ex.unit = it.unit || ex.unit;
        updated++;
      }
      ex.active = true;
      if (ex.price == null && it.price != null) ex.price = it.price;
    } else {
      const rec = {
        id: id('it'), code: it.code, name: it.name, unit: it.unit,
        price: it.price != null ? it.price : null,
        price_retail: it.price_retail != null ? it.price_retail : null,
        price_multi: !!it.price_multi,
        active: true, created_at: now(), source: 'catalog',
      };
      db.items.push(rec);
      byCode.set(key, rec);
      added++;
    }
  }
  // شيل الأصناف التجريبية اللي مش موجودة في الكتالوج الحقيقي
  const codes = new Set(parsed.items.map((i) => String(i.code || '').trim()));
  const before = db.items.length;
  db.items = db.items.filter((i) => !(i.source === 'seed' && !codes.has(String(i.code || '').trim())));
  const removed = before - db.items.length;
  if (added || updated || removed) {
    console.log(`مزامنة الكتالوج: +${added} جديد، ~${updated} متحدّث، -${removed} قديم. الإجمالي ${db.items.length}`);
  }
}

/* اسم الشركة/الماركة لأي صنف — بيستخدم في الكتالوج عند المندوب والمشرف */
function supplierNameOf(item) {
  if (!item || !item.supplier_id) return '';
  const sup = (db.suppliers || []).find((s) => s.id === item.supplier_id);
  return sup ? sup.name : '';
}
function withSupplier(items) {
  return items.map((it) => ({
    id: it.id, code: it.code, name: it.name, unit: it.unit, price: it.price,
    price_retail: it.price_retail, active: it.active !== false,
    supplier_id: it.supplier_id || null, supplier_name: supplierNameOf(it),
  }));
}

/* ------------------------------ الأدوار والصلاحيات ------------------------------ */
/* super = مدير عام (كل الفروع، بيعمل مدراء) · admin = مدير (مندوبين فرعه بس) · rep = مندوب */

function isAdmin(u) {
  if (!u) return false;
  if (u.role === 'admin' || u.role === 'super') return true;
  return STAFF_ROLES.includes(u.role) && u.role !== 'rep';
}
function isSuper(u) { return !!u && (u.role === 'super' || u.role === 'owner'); }
// المالك = حساب واحد بس (محمود). أي حد تاني — مدير أو مدير عام — مش مالك
const OWNER_USERNAME = 'mahmoud';
// المالك هو حساب mahmoud دايمًا — حتى لو العلم على الحساب ضاع في إعادة زرع القاعدة
function isOwner(u) { return !!u && (u.owner === true || String(u.username || '').toLowerCase() === OWNER_USERNAME); }

/* --------------------- أدوار الشركة (هيراركي) --------------------- */
const STAFF_ROLES = ['company_admin', 'area_manager', 'branch_manager', 'rep'];
const ROLE_LABELS = {
  owner: 'مالك', super: 'مدير عام', company_admin: 'مسئول الشركة',
  area_manager: 'مدير منطقة', branch_manager: 'مدير فرع', rep: 'مندوب',
};
function roleOf(u) {
  if (!u) return '';
  if (isOwner(u)) return 'owner';
  if (u.role === 'admin') return 'company_admin';
  if (u.role === 'super') return 'super';
  return STAFF_ROLES.includes(u.role) ? u.role : 'rep';
}
function roleLabel(u) { return ROLE_LABELS[roleOf(u)] || 'مندوب'; }
function isCompanyAdmin(u) { return roleOf(u) === 'company_admin'; }
function isBranchManager(u) { return roleOf(u) === 'branch_manager'; }
function isAreaManager(u) { return roleOf(u) === 'area_manager'; }
/** نطاق البيانات المسموح للمستخدم: المالك/المدير العام = الكل، مسئول الشركة = شركته، الباقي = فروعه */
function scopeOf(u) {
  if (!u || isOwner(u) || isSuper(u)) return { all: true, company_id: null, branches: null };
  const r = roleOf(u);
  return { all: false, company_id: u.company_id || null, branches: r === 'company_admin' ? null : branchesOf(u) };
}
/** هل المستخدم me مسموح له يشوف بيانات صاحب الحساب target؟ */
function inScope(me, target) {
  const sc = scopeOf(me);
  if (sc.all) return true;
  if (!target) return false;
  if (sc.company_id && target.company_id && target.company_id !== sc.company_id) return false;
  if (!sc.branches) return true;
  const tb = branchesOf(target);
  return tb.some((b) => sc.branches.includes(b));
}
function userById(uid) { return (db.users || []).find((x) => x.id === uid) || null; }
/** الكود الوظيفي: حروف/أرقام إنجليزي، 2 لـ20، وميتكررش */
function normEmpCode(v) { return String(v || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 20); }
function empCodeTaken(code, exceptId) {
  if (!code) return false;
  return (db.users || []).some((u) => u.id !== exceptId && String(u.employee_code || '').toUpperCase() === code);
}
/** كل المستخدمين اللي في نطاق المستخدم الحالي (null = الكل) */
function repIdsInScope(me) {
  const sc = scopeOf(me);
  if (sc.all) return null;
  const ids = new Set([me.id]);
  for (const u of db.users || []) {
    if (sc.company_id) {
      if (!u.company_id || u.company_id !== sc.company_id) continue;
    }
    if (sc.branches && !branchesOf(u).some((b) => sc.branches.includes(b))) continue;
    ids.add(u.id);
  }
  return ids;
}
function canSeeRep(me, repId) {
  const ids = repIdsInScope(me);
  return ids === null || ids.has(repId);
}
/** العميل مربوط بالفرع (area) — مش بالشركة، فالعزل عليه بالفروع */
function canSeeClient(me, ph) {
  const sc = scopeOf(me);
  if (sc.all) return true;
  // العميل بتاع شركة تانية = ممنوع
  if (sc.company_id && ph.company_id && ph.company_id !== sc.company_id) return false;
  if (!sc.branches) return true;
  return sc.branches.includes(ph.area);
}
/** تحقق من الفروع حسب الدور: مدير منطقة = فرع أو أكتر، مدير فرع/مندوب = فرع واحد، مسئول الشركة = شركته كلها */
function normalizeBranches(role, branches) {
  const list = (Array.isArray(branches) ? branches : []).map((x) => String(x || '').trim()).filter(Boolean);
  const uniq = [...new Set(list)];
  if (role === 'company_admin') return [];
  if (role === 'area_manager') return uniq;
  return uniq.slice(0, 1);
}

/* ------------------ صلاحيات تابات لوحة المشرف (لكل شركة) ------------------ */
const TAB_KEYS = ['orders', 'clients', 'reports', 'maps', 'team', 'content', 'users', 'settings'];
const TAB_LABELS = {
  orders: 'الطلبات', clients: 'العملاء', reports: 'التقارير', maps: 'الخرائط', team: 'الفريق',
  content: 'المحتوى', users: 'المستخدمين', settings: 'الإعدادات',
};
function defaultTabPerms() {
  const out = {};
  for (const k of TAB_KEYS) out[k] = true;
  return out;
}
/** صلاحيات المستخدم: المالك كل حاجة، وغيره حسب إعدادات شركته (الافتراضي كله مفتوح) */
function tabPermsOf(u, db) {
  const def = defaultTabPerms();
  if (!u || isOwner(u)) return def;
  const co = ((db && db.companies) || []).find((c) => c.id === u.company_id);
  const saved = (co && co.tab_perms) || {};
  const out = {};
  for (const k of TAB_KEYS) out[k] = saved[k] !== false;
  return out;
}
/** التاب مسئول الشركة عن المسار ده (null = مسار عام لكل المشرفين) */
function tabKeyForPath(pathname) {
  const p = String(pathname || '');
  if (/^\/api\/(ops\/maps|admin\/visits-map|track)/.test(p)) return 'maps';
  if (/^\/api\/(admin\/dashboard|admin\/summary|admin\/workhours|admin\/lost-reasons)/.test(p)) return 'reports';
  if (/^\/api\/(orders|deals|collections)/.test(p)) return 'orders';
  if (/^\/api\/(pharmacies|admin\/customers|admin\/classes|admin\/stale|admin\/geocode|location-requests)/.test(p)) return 'clients';
  if (/^\/api\/(items|aliases|suppliers|offers|announcements)/.test(p)) return 'content';
  if (/^\/api\/(admin\/settings|backup|refresh|admin\/purge-clients)/.test(p)) return 'settings';
  if (/^\/api\/users/.test(p)) return 'users';
  return null;
}
function branchesOf(u) {
  if (!u) return [];
  if (Array.isArray(u.branches) && u.branches.length) return u.branches;
  return u.area ? [u.area] : [];
}
function sameBranch(admin, user) {
  if (isSuper(admin)) return true;
  const a = branchesOf(admin);
  const b = branchesOf(user);
  if (!a.length) return false;
  return b.some((x) => a.includes(x));
}

/* ------------------------- التجربة والاشتراك ------------------------- */
/* كل حساب جديد = تجربة TRIAL_DAYS يوم من تاريخ إنشاء الحساب.
   الحساب اللي مربوط بشركة بياخد تجربة/اشتراك الشركة (فمش ممكن نعمل حساب تاني لنفس الشركة ونبدأ من الأول).
   الحالة متخزنة في القاعدة على الحساب/الشركة نفسها، والقفل بيتحسب على السيرفر — مش في الواجهة. */

function trialDays() {
  const n = Number((db.settings || {}).trial_days);
  return n > 0 ? Math.round(n) : TRIAL_DAYS;
}
function plusDays(iso, days) {
  return new Date(new Date(iso).getTime() + days * DAY_MS).toISOString();
}
/** صاحب الاشتراك: الشركة لو الحساب مربوط بشركة موجودة، وإلا الحساب نفسه */
function subTenantOf(u) {
  if (!u) return null;
  if (u.company_id) {
    const co = (db.companies || []).find((c) => c.id === u.company_id);
    if (co) return co;
  }
  return u;
}
function tenantEnd(t) {
  if (!t) return null;
  // الاشتراك المدفوع هو الأساس: لو فيه plan_until يبقى هو آخر يوم، والتجربة بتسبق الدفع بس
  if (t.plan_until) return t.plan_until;
  if (t.trial_ends_at) return t.trial_ends_at;
  return null;
}
function tenantStatus(t) {
  const end = tenantEnd(t);
  if (!end || new Date(end).getTime() <= Date.now()) return 'expired';
  if (t.plan_until && new Date(t.plan_until).getTime() > Date.now()) return 'active';
  return 'trial';
}
function daysLeft(t) {
  const end = tenantEnd(t);
  if (!end) return 0;
  return Math.max(0, Math.ceil((new Date(end).getTime() - Date.now()) / DAY_MS));
}
/** يبدأ التجربة لو لسه مالهاش تاريخ (بيتنادى عند إنشاء الحساب أو مرة واحدة للبيانات القديمة) */
function ensureTrial(t, startedAt) {
  if (!t) return t;
  if (!t.trial_started_at) t.trial_started_at = startedAt || t.created_at || now();
  if (!t.trial_ends_at) t.trial_ends_at = plusDays(t.trial_started_at, trialDays());
  return t;
}
/** القفل: المالك مستثنى دايمًا، والباقي بيتقفل لو مفيش تجربة ولا اشتراك ساري */
function accessBlocked(u) {
  if (!u) return true;
  if (isOwner(u)) return false;
  return tenantStatus(subTenantOf(u)) === 'expired';
}
function trialInfo(u) {
  const t = subTenantOf(u) || {};
  const owner = isOwner(u);
  return {
    status: owner ? 'owner' : tenantStatus(t),
    tenant: t && t.id === (u && u.id) ? 'account' : 'company',
    tenant_name: t.name || '',
    trial_started_at: t.trial_started_at || null,
    trial_ends_at: t.trial_ends_at || null,
    plan_until: t.plan_until || null,
    ends_at: tenantEnd(t),
    days_left: owner ? null : daysLeft(t),
    trial_days: trialDays(),
    contact: (db.settings || {}).trial_contact || '',
  };
}
function trialExpiredPayload(u) {
  return {
    error: 'انتهت فترة التجربة — كلّمنا للتجديد',
    code: 'TRIAL_EXPIRED',
    trial_expired: true,
    trial: trialInfo(u),
  };
}
/** مفتاح مقارنة التليفون: نشيل ٢٠ و الصفر اللي في الأول عشان 0100… و +20100… يتقارنوا صح */
function phoneKey(v) {
  let s = normPhone(v);
  if (s.startsWith('20')) s = s.slice(2);
  s = s.replace(/^0+/, '');
  return s;
}
function endOfDayCairo(dateStr) {
  const probe = new Date(dateStr + 'T12:00:00Z');
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'shortOffset' }).formatToParts(probe);
  const raw = ((parts.find((x) => x.type === 'timeZoneName') || {}).value || 'GMT+2');
  const m = /GMT([+-])(\d{1,2})/.exec(raw);
  const hours = m ? Number(m[2]) * (m[1] === '-' ? -1 : 1) : 2;
  const startUtc = new Date(dateStr + 'T00:00:00Z').getTime() - hours * 3600 * 1000;
  return new Date(startUtc + DAY_MS - 1000).toISOString();
}

/* --------------------- إشعارات الفرع (رسايل من المشرف) --------------------- */
/* المشرف بيكتب كومنت/إشعار ويوجّهه: للكل، أو لمناديب فرع/منطقة، أو لمندوب، أو لصيدلية */

function announcementFor(a, me) {
  if (isSuper(me)) return true;
  if (isAdmin(me)) return (a.created_by === me.id);
  // مندوب: لازم يكون في الفروع المستهدفة (لو الإشعار متحدد بفروع)
  if (Array.isArray(a.target_branches) && a.target_branches.length) {
    const mine = branchesOf(me);
    if (!mine.some((b) => a.target_branches.includes(b))) return false;
  }
  if (a.target_type === 'all') return true;
  if (a.target_type === 'rep') return a.target_id === me.id;
  if (a.target_type === 'area') return (me.area || '') === (a.target_name || '');
  if (a.target_type === 'pharmacy') return true; // بتظهر لكل المندوبين وتتحسب في الكارت
  return false;
}

function announcementUnseen(a, me) {
  return !(Array.isArray(a.seen_by) && a.seen_by.includes(me.id));
}

/* ------------------------------ التكويد ------------------------------ */
/* الصيدلية تعتبر «متكوّدة» لو فيه تكويد: المندوب نفسه عمله، أو حد من الشركة عمله */

function isCodedFor(pharmacyId, repId) {
  if (!pharmacyId) return false;
  return (db.codings || []).some(
    (c) => c.pharmacy_id === pharmacyId && (c.by_company || c.rep_id === repId) && c.status !== 'cancelled'
  );
}

function codingInfo(pharmacyId, repId) {
  const list = (db.codings || []).filter((c) => c.pharmacy_id === pharmacyId && c.status !== 'cancelled');
  const mine = list.find((c) => c.rep_id === repId && !c.by_company) || null;
  const company = list.find((c) => c.by_company) || null;
  return {
    coded: !!mine || !!company,
    mine: !!mine,
    by_company: !!company,
    coding: mine || company || null,
  };
}

function seedCodings() {
  if ((db.codings || []).length) return;
  const reps = (db.users || []).filter((u) => u.role === 'rep');
  const companyRep = reps[0] || null;
  // صيدليتين اتكوّدوا من الشركة (ديمو) عشان الفرق يبان
  for (const ph of (db.pharmacies || []).slice(0, 2)) {
    db.codings.push({
      id: id('cd'), pharmacy_id: ph.id, pharmacy_name: ph.name,
      rep_id: companyRep ? companyRep.id : null, rep_name: companyRep ? companyRep.name : 'الشركة',
      by_company: true, photo: null, note: 'تكويد من الشركة',
      status: 'active', created_at: now(),
    });
  }
  if (db.codings.length) console.log('[codings] اتزرع ' + db.codings.length + ' تكويد من الشركة');
}

/* أصناف العرض: بنطلّع الكلمات المميزة من نص العرض (زي «سنسوداين») ونجيب
   أصناف الكتالوج اللي اسمها فيها، بدل ما نعتمد على تحليل جملة كاملة. */
const OFFER_STOP = new Set(['عرض', 'خصم', 'خصمك', 'علبه', 'علبة', 'زجاجه', 'زجاجة', 'اضافيه', 'إضافية', 'هديه',
  'هدية', 'ساري', 'لحد', 'آخر', 'اخر', 'الشهر', 'لكل', 'صيدليه', 'صيدلية', 'اكتر', 'أكتر', 'علي', 'على',
  'اضافي', 'إضافي', 'منتج', 'مجانا', 'مجاناً', 'الاسبوع', 'الأسبوع', 'تصفيه', 'تصفية', 'سعر', 'اسعار', 'أسعار']);

function offerLines(offer) {
  const text = normalize([offer.title, offer.body].filter(Boolean).join(' '));
  const tokens = [...new Set(text.split(/[^\u0621-\u064Aa-z0-9]+/).filter((w) => w.length >= 4 && !OFFER_STOP.has(w)))];
  const items = (db.items || []).filter((x) => x.active !== false);
  const picked = [];
  const seen = new Set();
  for (const t of tokens) {
    for (const it of items) {
      if (seen.has(it.id)) continue;
      if (!normalize(it.name).includes(t)) continue;
      seen.add(it.id);
      picked.push(it);
      if (picked.length >= 24) break;
    }
    if (picked.length >= 24) break;
  }
  return picked.map((it) => ({
    item_id: it.id, code: it.code, name: it.name, unit: it.unit, price: it.price,
    qty: 1, in_catalog: true, raw: '', typed: '',
  }));
}

/* ---------------------- الشركات: تنظيف سؤال المندوب ---------------------- */
const COMPANY_NOISE = ['اعرض', 'اعرضلي', 'عرض', 'وريني', 'عايز', 'اشوف', 'أشوف', 'كل', 'جميع', 'قايمة', 'قائمة',
  'أصناف', 'اصناف', 'منتجات', 'منتج', 'شركة', 'شركه', 'شركات', 'الخاصة', 'بتاعة', 'بتاع', 'من', 'عن', 'لي', 'لى', 'عند'];

function cleanCompanyQuery(raw) {
  let t = normalize(String(raw || ''));
  if (!t) return '';
  for (const w of COMPANY_NOISE) t = t.split(' ').filter((x) => x && x !== w).join(' ');
  return t.trim();
}

/* شركات البداية: من غير ملف موردين، بنبني الشركات من أول كلمة في اسم الصنف
   (اسم الشركة/الماركة اللي بتتكرر). الملف الحقيقي يتحمّل من /api/suppliers/import */
const SUP_STOP = new Set(['ع', 'فرشاه', 'زيت', 'كريم', 'شامبو', 'معجون', 'مناديل', 'حفاضات', 'سبراي', 'سبراى',
  'جيل', 'كرتونه', 'بادي', 'بودي', 'سي', 'نات', 'دير', 'فور', 'حمام', 'بلسم', 'لوشن', 'ماسك', 'سيرم', 'مزيل',
  'صابون', 'ماء', 'بخاخ', 'قطن', 'اعواد', 'علبه', 'كيس', 'تست', 'عطر', 'برفان', 'بودره', 'ماكياج', 'احمر',
  'محدد', 'مسكره', 'ظل', 'مقص', 'مشط', 'استشوار', 'ملح', 'سكر', 'شاي', 'مياه', 'منتج', 'اصناف', 'شركه',
  'مجموعه', 'طقم', 'عدد', 'اكياس', 'سائل', 'توك', 'شريط', 'لفه', 'عبوه', 'برطمان', 'زجاجه', 'انبوبه',
  'اسفنجه', 'ليفه', 'منشفه', 'فوطه', 'قماش', 'ورق', 'اكواب', 'اطباق', 'معالق', 'شوك', 'سكاكين', 'واقي']);

function seedSuppliers() {
  if ((db.suppliers || []).length) return;
  const groups = new Map();
  for (const it of db.items || []) {
    const first = String(it.name || '').trim().split(/\s+/)[0] || '';
    const key = normalize(first);
    if (!key || key.length < 3 || SUP_STOP.has(key)) continue;
    if (!groups.has(key)) groups.set(key, { display: first, items: [] });
    groups.get(key).items.push(it);
  }
  let made = 0;
  for (const [, g] of groups) {
    if (g.items.length < 5) continue;
    const sup = { id: 'sup_' + crypto.randomBytes(4).toString('hex'), name: g.display, aliases: [], created_at: new Date().toISOString() };
    db.suppliers.push(sup);
    for (const it of g.items) it.supplier_id = sup.id;
    made++;
  }
  if (made) console.log('[suppliers] اتبنت ' + made + ' شركة من أسماء الأصناف');
}

/** إضافة الحقول الجديدة لقاعدة بيانات قديمة */
async function migrate() {
  for (const p of db.pharmacies || []) {
    if (!p.area) {
      const i = Number(String(p.id).replace(/\D/g, '')) || 0;
      p.area = i && i <= 8 ? 'طنطا' : i <= 12 ? 'المحلة' : 'كفر الزيات';
    }
  }
  db.deals = db.deals || [];
  db.suppliers = db.suppliers || [];
  db.companies = db.companies || [];
  db.location_requests = db.location_requests || [];
  for (const u of db.users || []) {
    const shouldOwn = String(u.username || '').toLowerCase() === OWNER_USERNAME;
    if (!!u.owner !== shouldOwn) u.owner = shouldOwn;
  }
  db.codings = db.codings || [];
  db.announcements = db.announcements || [];
  for (const u of db.users || []) {
    if (u.active === undefined) u.active = true;
    // المشرف التجريبي القديم (admin) بس هو اللي بيتحوّل مدير عام — مش أي مدير
    if (u.username === 'admin' && u.role === 'admin' && !u.legacyAdmin) {
      u.role = 'super';
      u.legacyAdmin = true;
      if (!Array.isArray(u.branches) || !u.branches.length) u.branches = ['طنطا', 'المحلة', 'كفر الزيات'];
    }
    if (!Array.isArray(u.branches)) u.branches = u.area ? [u.area] : [];
  }
  if (!(db.users || []).some((u) => String(u.username || '').toLowerCase() === OWNER_USERNAME)) {
    console.warn('[auth] تحذير: مفيش حساب مالك (' + OWNER_USERNAME + ') في القاعدة — صلاحيات المالك مش هتشتغل لحد ما الحساب يترجع.');
  }
  db.notifications = db.notifications || [];
  db.collections = db.collections || [];
  db.offers = db.offers || [];
  db.offer_actions = db.offer_actions || [];
  db.settings = Object.assign({}, DEFAULT_SETTINGS, db.settings || {});
  // التجربة: الحسابات والشركات الموجودة بتاخد تاريخ بداية من النهاردة مرة واحدة بس
  // (بعد كده التاريخ محفوظ في القاعدة ومش بيتغيّر مع أي إعادة تشغيل)
  const trialBoot = now();
  for (const u of db.users || []) {
    if (u.phone === undefined) u.phone = '';
    ensureTrial(u, trialBoot);
  }
  for (const c of db.companies || []) {
    if (c.phone === undefined) c.phone = '';
    ensureTrial(c, trialBoot);
  }
  seedSuppliers();
  seedCodings();
  syncCatalogWithFile();
  saveDb();

  // مسار تجريبي لليوم عشان صفحة «مسار اليوم» تبان فيها بيانات
  const today = dateKey();
  const seededDays = await TRACK.days(1);
  if (!seededDays.includes(today)) {
    const route = [
      [30.7912, 31.0006], [30.7908, 31.0012], [30.7903, 31.0021], [30.7898, 31.0029],
      [30.7893, 31.0034], [30.7888, 31.0026], [30.7882, 31.0014], [30.7878, 30.9995],
      [30.7874, 30.9985], [30.7869, 30.9979], [30.7863, 30.9988], [30.7862, 31.0031],
      [30.7868, 31.0042], [30.7875, 31.0053], [30.7884, 31.0061], [30.7895, 31.0055],
    ];
    const start = new Date();
    start.setHours(9, 5, 0, 0);
    // نقط كل دقيقتين زي التتبع الحقيقي، وفي فراغ 12 دقيقة في النص
    // عشان «الفاصل» يبان في الخريطة إنه مش خط مستقيم
    const points = route.map(([lat, lng], i) => ({
      rep_id: 'u_rep1', lat, lng,
      ts: new Date(start.getTime() + (i < 8 ? i * 2 : (i - 8) * 2 + 8 + 12) * 60000).toISOString(),
      accuracy: 12 + (i % 4) * 3,
      area: areaAt({ lat, lng }),
    }));
    const route2 = [
      [30.7925, 30.9982], [30.7929, 30.9991], [30.7931, 31.0002], [30.7927, 31.0011],
    ];
    const start2 = new Date();
    start2.setHours(10, 0, 0, 0);
    for (let i = 0; i < route2.length; i++) {
      points.push({
        rep_id: 'u_rep2', lat: route2[i][0], lng: route2[i][1],
        ts: new Date(start2.getTime() + i * 2 * 60000).toISOString(),
        accuracy: 15, area: areaAt({ lat: route2[i][0], lng: route2[i][1] }),
      });
    }
    await TRACK.add(points.map((pt, i) => ({ ...pt, id: 'tp_seed_' + pt.rep_id + '_' + today + '_' + i, date: today })));
  }
}

function loadDb() {
  if (!fs.existsSync(DB_FILE)) {
    const db = seed();
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
    return db;
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

let db = loadDb();
let dbStatus = STORE.MODE === 'file' ? 'file' : 'connecting';
let saveTimer = null;

/** حفظ: ملف محلي، أو كتابة على الجداول اللي اتغيرت في Postgres */
function saveDb() {
  if (STORE.MODE === 'file') {
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_FILE);
    return;
  }
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { flushDb(); }, 150);
}

async function flushDb() {
  saveTimer = null;
  if (STORE.MODE === 'file') return;
  try {
    await STORE.saveCollections(db, STORE.COLLECTIONS);
    await flushPhotos();
    dbStatus = 'online';
  } catch (e) {
    dbStatus = 'offline';
    console.error('[db] الحفظ فشل — الداتا لسه في الذاكرة وهنعيد المحاولة:', e.message);
    if (!saveTimer) saveTimer = setTimeout(() => { flushDb(); }, 5000);
  }
}

/** تشغيل القاعدة: اتصال + جداول + تحميل الداتا (أو زرع البداية لو فاضية) */
async function initStore() {
  if (STORE.MODE === 'file') {
    console.log('[db] التخزين: ملف محلي data/db.json');
    return;
  }
  console.log('[db] التخزين: Postgres (' + STORE.MODE + ')');
  try {
    await STORE.connect();
    await STORE.ensureSchema();
    const loaded = await STORE.loadAll();
    const hasData = (loaded.users || []).length > 0;
    if (hasData) {
      db = loaded;
      console.log('[db] اتقرأ من القاعدة: ' + STORE.COLLECTIONS.map((t) => t + '=' + (loaded[t] || []).length).join(', '));
    } else {
      console.log('[db] القاعدة فاضية — زرع بيانات البداية');
      await STORE.saveCollections(db, STORE.COLLECTIONS);
    }
    dbStatus = 'online';
  } catch (e) {
    dbStatus = 'offline';
    console.error('[db] مش قادر أوصل للقاعدة: ' + e.message + ' — التطبيق شغال بالداتا اللي في الذاكرة');
  }
}

// migrate() بتتنادى بعد تعريف الإعدادات

/* --------------------------------- الجلسات -------------------------------- */
/* التوكن بقى موقّع (HMAC) ومش محتاج أي حالة في الذاكرة، فمش بيضيع
   لما السيرفر يعيد التشغيل أو ينوم. مفتاح التوقيع ثابت ومحفوظ في القاعدة. */
const sessions = new Map(); // توكنات قديمة (توافق للخلف لحد ما تخلص)

function authSecret() {
  if (process.env.AUTH_SECRET) return process.env.AUTH_SECRET;
  db.settings = Object.assign({}, DEFAULT_SETTINGS, db.settings || {});
  let s = db.settings.auth_secret;
  if (!s) {
    s = crypto.randomBytes(32).toString('hex');
    db.settings.auth_secret = s;
    saveDb();
    console.log('[auth] اتولّد مفتاح توقيع جديد للجلسات واتحفظ في القاعدة');
  }
  return s;
}

function tokenFor(userId) {
  return AUTH.sign(authSecret(), userId);
}

function userFromReq(req) {
  const h = req.headers['authorization'] || '';
  const token = h.replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  let uid = sessions.get(token) || null;
  if (!uid) {
    const payload = AUTH.verify(authSecret(), token);
    uid = payload ? payload.u : null;
  }
  return uid ? db.users.find((u) => u.id === uid) : null;
}

/* -------------------------------- المنطق --------------------------------- */
function shiftOf(repId) {
  return db.shifts[repId] || { active: false, started_at: null, last_lat: null, last_lng: null, last_seen: null };
}

// حساب المرشح على السيرفر: أقرب صيدلية معتمدة جوه 100 متر
function evaluateGeofence(repId, pos, allowCreate = true) {
  const approved = db.pharmacies.filter((p) => p.status === 'approved');
  let nearest = null;
  let best = Infinity;
  for (const p of approved) {
    const d = distanceM(pos, p);
    if (d < best) { best = d; nearest = p; }
  }
  if (!nearest || best > geofenceM()) return { nearest, distance_m: best === Infinity ? null : best, suggestion: null };
  if (!allowCreate) return { nearest, distance_m: best, suggestion: null };

  const open = db.suggestions.find(
    (s) => s.rep_id === repId && s.pharmacy_id === nearest.id && s.status === 'open' &&
      Date.now() - new Date(s.created_at).getTime() < 15 * 60 * 1000
  );
  if (open) return { nearest, distance_m: best, suggestion: open };

  // لو اتسجلت زيارة لنفس الصيدلية آخر ساعة، منزعجوش
  const recent = db.visits.find(
    (v) => v.rep_id === repId && v.pharmacy_id === nearest.id &&
      Date.now() - new Date(v.created_at).getTime() < 60 * 60 * 1000
  );
  if (recent) return { nearest, distance_m: best, suggestion: null };

  const s = {
    id: id('sg'), rep_id: repId, pharmacy_id: nearest.id, pharmacy_name: nearest.name,
    distance_m: best, status: 'open', created_at: now(),
  };
  db.suggestions.push(s);
  saveDb();
  return { nearest, distance_m: best, suggestion: s };
}

function addVisit(repId, { pharmacy, lat, lng, photo, note, source, no_order_reason, no_order_note }) {
  // الشيفت مش بيفتح لوحده خلاص — المندوب بيبدأه بنفسه من التطبيق
  // (عشان المشوار من البيت لأول عميل يتسجل في المسار)
  const v = {
    id: id('v'),
    rep_id: repId,
    pharmacy_id: pharmacy ? pharmacy.id : null,
    pharmacy_name: pharmacy ? pharmacy.name : 'صيدلية غير مسجلة',
    lat, lng,
    distance_m: pharmacy ? distanceM({ lat, lng }, pharmacy) : null,
    photo: photo || null,
    note: note || '',
    source: source || 'manual',
    no_order_reason: no_order_reason || null,
    no_order_note: no_order_note || null,
    created_at: now(),
  };
  db.visits.push(v);
  saveDb();
  return v;
}

function publicVisit(v) {
  const linked = (db.orders || []).filter((o) => o.visit_id === v.id);
  return {
    ...v,
    time: timeLabel(v.created_at),
    order_count: linked.length,
    order_status: linked.length ? linked[linked.length - 1].status : null,
  };
}

/* --------------------------- الكتالوج والطلبات --------------------------- */
const STATUS_LABEL = { draft: 'مسودة', review: 'مراجعة', sent: 'مرسل' };
const STATUS_ORDER = { draft: 0, review: 1, sent: 2 };

/** تطبيع عربي للبحث: أ/إ/آ → ا، ى → ي، ة → ه، وأرقام عربية → لاتينية */
function normalizeAr(str) {
  return String(str == null ? '' : str)
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function money(n) {
  return n == null ? null : Math.round(Number(n) * 100) / 100;
}

function lineTotal(line) {
  if (line.price == null) return null;
  return money(Number(line.price) * Number(line.qty));
}

function orderTotals(o) {
  const items = o.items || [];
  const qty = items.reduce((s, l) => s + (Number(l.qty) || 0), 0);
  const priced = items.filter((l) => l.price != null);
  const total = priced.length ? money(priced.reduce((s, l) => s + lineTotal(l), 0)) : null;
  return {
    lines: items.length,
    qty,
    total,
    unpriced: items.length - priced.length,
  };
}

function publicOrder(o) {
  const t = orderTotals(o);
  return {
    ...o,
    status_label: STATUS_LABEL[o.status] || o.status,
    seq_label: o.seq ? String(o.seq).padStart(3, '0') : '—',
    date: dateKey(new Date(o.created_at)),
    time: timeLabel(o.created_at),
    sent_time: o.sent_at ? timeLabel(o.sent_at) : null,
    items: (o.items || []).map((l) => ({
      ...l,
      line_total: lineTotal(l),
      fulfil_label: l.fulfil ? FULFIL_LABEL[l.fulfil] : null,
    })),
    totals: t,
  };
}

function cleanItems(raw) {
  const out = [];
  for (const l of Array.isArray(raw) ? raw : []) {
    const name = String(l.name || '').trim();
    const qty = Number(l.qty);
    if (!name) continue;
    if (!isFinite(qty) || qty <= 0) continue;
    const catalogItem = l.item_id ? (db.items || []).find((x) => x.id === l.item_id) : null;
    const custom = !catalogItem;
    const provided = l.price == null || l.price === '' ? null : money(l.price);
    const basePrice = catalogItem ? catalogItem.price : null;
    const price = provided != null ? provided : basePrice;
    const price_edited = provided != null && basePrice != null && money(basePrice) !== provided;
    out.push({
      id: l.id && String(l.id).startsWith('oi_') ? l.id : id('oi'),
      item_id: catalogItem ? catalogItem.id : null,
      code: catalogItem ? catalogItem.code : String(l.code || '').trim(),
      name: catalogItem ? catalogItem.name : name,
      unit: String((catalogItem ? catalogItem.unit : l.unit) || 'علبة').trim(),
      price,
      price_edited,
      price_ref: basePrice,
      qty: Math.round(qty * 1000) / 1000,
      custom,
      needs_review: !!l.needs_review,
      raw: String(l.raw || '').trim(),
      suggestions: Array.isArray(l.suggestions) ? l.suggestions.slice(0, 3) : [],
      note: String(l.note || '').trim(),
    });
  }
  return out;
}

function filterOrders(params, me) {
  const from = params.get('from') || '';
  const to = params.get('to') || '';
  const repId = params.get('rep_id') || '';
  const phId = params.get('pharmacy_id') || '';
  const status = params.get('status') || '';
  const onlyId = params.get('order_id') || '';
  return (db.orders || [])
    .filter((o) => (onlyId ? o.id === onlyId : true))
    .filter((o) => (isAdmin(me) ? canSeeRep(me, o.rep_id) : o.rep_id === me.id))
    .filter((o) => {
      const d = dateKey(new Date(o.created_at));
      if (from && d < from) return false;
      if (to && d > to) return false;
      if (repId && repId !== 'all' && o.rep_id !== repId) return false;
      if (phId && phId !== 'all' && o.pharmacy_id !== phId) return false;
      if (status && status !== 'all' && o.status !== status) return false;
      return true;
    })
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

/* --------------------------- المسار اليومي --------------------------- */
/* النقط بقت في جدول track_points في Postgres (lib/store.js) عشان تعيش بعد
   أي deploy. الملفات data/tracks فضلت كاحتياطي للتشغيل المحلي من غير قاعدة. */
const TRACK_DIR = path.join(DATA_DIR, 'tracks');
fs.mkdirSync(TRACK_DIR, { recursive: true });

/* فلتر المسار: النقط الضعيفة والقفزات المستحيلة بتتشال قبل الرسم والحساب */
const TRACK_FILTER = { max_accuracy_m: 50, max_speed_kmh: 150, gap_min: 5 };
const TRACK_STOP_RADIUS_M = 150; // أقرب من كده من العميل = المندوب واقف عنده
const TRACK_KEEP_DAYS = 120; // بعد كده النقط القديمة بتتشال

function settings() {
  db.settings = Object.assign({}, DEFAULT_SETTINGS, db.settings || {});
  return db.settings;
}

/** دايرة العميل بالمتر — قابلة للضبط من إعدادات الشركة (30 لـ1000) */
function geofenceM() {
  const v = Number(settings().geofence_m);
  return isFinite(v) && v >= 20 && v <= 1000 ? Math.round(v) : GEOFENCE_M;
}

function trackFile(date) {
  return path.join(TRACK_DIR, date + '.json');
}

function loadTrackFile(date) {
  try {
    return JSON.parse(fs.readFileSync(trackFile(date), 'utf8'));
  } catch (e) {
    return { date, points: [] };
  }
}

function saveTrackFile(date, data) {
  const tmp = trackFile(date) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, trackFile(date));
}

/** مخزن المسار: Postgres لو متاح، وإلا ملفات data/tracks (تشغيل محلي) */
const TRACK = {
  async add(points) {
    const list = (points || [])
      .filter((p) => p && isFinite(Number(p.lat)) && isFinite(Number(p.lng)))
      .map((p) => ({
        ...p,
        lat: Number(p.lat),
        lng: Number(p.lng),
        id: p.id || ('tp_' + crypto.randomBytes(6).toString('hex')),
        date: p.date || dateKey(new Date(p.ts)),
      }));
    if (!list.length) return 0;
    if (STORE.MODE !== 'file') return (await STORE.addTrackPoints(list)).length;

    const byDate = new Map();
    for (const p of list) {
      if (!byDate.has(p.date)) byDate.set(p.date, []);
      byDate.get(p.date).push(p);
    }
    let added = 0;
    for (const [date, rows] of byDate) {
      const data = loadTrackFile(date);
      data.points = data.points || [];
      const seen = new Set(data.points.map((x) => x.id || (x.rep_id + '@' + x.ts)));
      for (const p of rows) {
        const key = p.id || (p.rep_id + '@' + p.ts);
        if (seen.has(key)) continue;
        seen.add(key);
        data.points.push(p);
        added++;
      }
      data.points.sort((a, b) => new Date(a.ts) - new Date(b.ts));
      saveTrackFile(date, data);
    }
    return added;
  },

  async day(date) {
    if (STORE.MODE !== 'file') return STORE.trackPointsFor(date);
    const data = loadTrackFile(date);
    return (data.points || []).slice().sort((a, b) => new Date(a.ts) - new Date(b.ts));
  },

  async days(limit) {
    if (STORE.MODE !== 'file') return STORE.trackDatesList(limit || 60);
    try {
      return fs.readdirSync(TRACK_DIR)
        .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
        .map((f) => f.slice(0, 10))
        .sort()
        .reverse()
        .slice(0, limit || 60);
    } catch (e) {
      return [];
    }
  },
};

/** منطقة النقطة: أقرب صيدلية معتمدة في حدود 400 متر */
function areaAt(pos) {
  let best = null;
  let bd = Infinity;
  for (const p of db.pharmacies) {
    const d = distanceM(pos, p);
    if (d < bd) { bd = d; best = p; }
  }
  if (!best || bd > 400) return 'خارج النطاق';
  return best.area || 'غير محددة';
}

/** ترتيب + تنضيف: نشيل النقط اللي دقتها وحشة والقفزات المستحيلة */
function cleanTrack(points) {
  const sorted = (points || []).slice().sort((a, b) => new Date(a.ts) - new Date(b.ts));
  const kept = [];
  const dropped = { accuracy: 0, jump: 0, duplicate: 0 };
  let last = null;
  for (const raw of sorted) {
    const p = { ...raw, lat: Number(raw.lat), lng: Number(raw.lng) };
    if (!isFinite(p.lat) || !isFinite(p.lng)) { dropped.duplicate++; continue; }
    if (p.accuracy != null && Number(p.accuracy) > TRACK_FILTER.max_accuracy_m) { dropped.accuracy++; continue; }
    if (last) {
      const dtMin = (new Date(p.ts) - new Date(last.ts)) / 60000;
      if (dtMin <= 0) { dropped.duplicate++; continue; }
      const km = distanceM(last, p) / 1000;
      if (km / (dtMin / 60) > TRACK_FILTER.max_speed_kmh) { dropped.jump++; continue; }
    }
    kept.push(p);
    last = p;
  }
  return { kept, dropped };
}

/** قطع متصلة: أي فراغ أكبر من 5 دقايق بيبقى فاصل — مفيش خط بيتوصل */
function splitTrack(points) {
  const segments = [];
  const breaks = [];
  let cur = [];
  for (const p of points) {
    if (cur.length) {
      const gapMin = (new Date(p.ts) - new Date(cur[cur.length - 1].ts)) / 60000;
      if (gapMin > TRACK_FILTER.gap_min) {
        const a = cur[cur.length - 1];
        breaks.push({
          after: a.ts, before: p.ts, minutes: Math.round(gapMin),
          after_lat: a.lat, after_lng: a.lng, before_lat: p.lat, before_lng: p.lng,
        });
        segments.push(cur);
        cur = [];
      }
    }
    cur.push(p);
  }
  if (cur.length) segments.push(cur);
  return { segments, breaks };
}

function segmentDistanceKm(points) {
  let m = 0;
  for (let i = 1; i < points.length; i++) m += distanceM(points[i - 1], points[i]);
  return m / 1000;
}

/** إحصائيات المسار: المسافة بتتحسب على النقط الموصولة بس */
function trackStats(points) {
  const { segments, breaks } = splitTrack(points);
  let dist = 0;
  for (const s of segments) dist += segmentDistanceKm(s);
  const first = points[0];
  const last = points[points.length - 1];
  return {
    points: points.length,
    distance_km: Math.round(dist * 10) / 10,
    start: first ? first.ts : null,
    end: last ? last.ts : null,
    start_label: first ? timeLabel(first.ts) : null,
    end_label: last ? timeLabel(last.ts) : null,
    segments: segments.length,
    breaks: breaks.length,
    break_minutes: breaks.reduce((a, b) => a + b.minutes, 0),
  };
}

/** وقت كل مشوار: من توقف لتوقف (زيارة → زيارة)، وأول مشوار من بداية الشيفت */
function tripsFor(repId, date, points) {
  const shift = shiftOf(repId);
  const visits = db.visits
    .filter((v) => v.rep_id === repId && dateKey(new Date(v.created_at)) === date)
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

  const stops = visits.map((v) => {
    const ph = db.pharmacies.find((p) => p.id === v.pharmacy_id);
    return {
      label: v.pharmacy_name || (ph && ph.name) || 'عميل',
      lat: v.lat != null ? v.lat : (ph ? ph.lat : null),
      lng: v.lng != null ? v.lng : (ph ? ph.lng : null),
      at: v.created_at,
      visit_id: v.id,
    };
  }).filter((s) => s.lat != null && s.lng != null);

  // وقت الوصول: أول نقطة قرب العميل قبل الزيارة (حد أقصى ساعتين قبلها)
  // وقت الخروج: آخر نقطة جوه النطاق قبل ما المندوب يطلع منه فعلاً
  const BEFORE_MS = 2 * 3600 * 1000;
  const AFTER_MS = 30 * 60000;
  const LEAVE_MS = 3 * 3600 * 1000;
  let prevExitMs = 0;
  for (const s of stops) {
    const t = new Date(s.at).getTime();
    const from = Math.max(prevExitMs, t - BEFORE_MS);
    const near = points.filter((p) => {
      const ts = new Date(p.ts).getTime();
      return ts >= from && ts <= t + AFTER_MS && distanceM(p, s) <= TRACK_STOP_RADIUS_M;
    });
    s.arrival = near.length ? near[0].ts : s.at;
    s.from_track = near.length > 0;

    let exit = s.arrival;
    const startMs = new Date(s.arrival).getTime();
    for (const p of points) {
      const ts = new Date(p.ts).getTime();
      if (ts < startMs) continue;
      if (ts > startMs + LEAVE_MS) break;
      const d = distanceM(p, s);
      if (d <= TRACK_STOP_RADIUS_M) exit = p.ts;
      else if (d > TRACK_STOP_RADIUS_M + 60) break; // خرج من النطاق خلاص
    }
    s.exit = exit;
    prevExitMs = new Date(exit).getTime();
  }

  const legs = [];
  const pushLeg = (fromLabel, departIso, toLabel, arriveIso) => {
    if (!departIso || !arriveIso) return;
    const dep = new Date(departIso).getTime();
    const arr = new Date(arriveIso).getTime();
    if (!isFinite(dep) || !isFinite(arr) || arr < dep) return;
    const between = points.filter((p) => {
      const t = new Date(p.ts).getTime();
      return t >= dep && t <= arr;
    });
    const { segments } = splitTrack(between);
    let dist = 0;
    for (const s of segments) dist += segmentDistanceKm(s);
    const minutes = Math.round((arr - dep) / 60000);
    legs.push({
      rep_id: repId,
      from: fromLabel,
      to: toLabel,
      depart_at: departIso,
      arrive_at: arriveIso,
      depart_time: timeLabel(departIso),
      arrive_time: timeLabel(arriveIso),
      duration_min: minutes,
      duration_label: minutes >= 60 ? `${Math.floor(minutes / 60)}س ${minutes % 60}د` : `${minutes}د`,
      distance_km: Math.round(dist * 100) / 100,
      points: between.length,
      has_gap: segments.length > 1, // في فراغ جوه المشوار — المسافة على النقط الموصولة
      from_track: between.length > 0,
    });
  };

  if (stops.length) {
    if (shift && shift.started_at) pushLeg('بداية الشيفت', shift.started_at, stops[0].label, stops[0].arrival);
    for (let i = 1; i < stops.length; i++) {
      pushLeg(stops[i - 1].label, stops[i - 1].exit, stops[i].label, stops[i].arrival);
    }
    const last = stops[stops.length - 1];
    if (shift && shift.ended_at) pushLeg(last.label, last.exit, 'نهاية الشيفت', shift.ended_at);
  }

  const totalMin = legs.reduce((a, l) => a + l.duration_min, 0);
  return {
    stops: stops.map((s) => ({
      label: s.label,
      visit_id: s.visit_id,
      lat: s.lat,
      lng: s.lng,
      arrival: s.arrival,
      exit: s.exit,
      arrival_time: timeLabel(s.arrival),
      exit_time: timeLabel(s.exit),
      from_track: s.from_track,
    })),
    legs,
    total_minutes: totalMin,
    total_label: totalMin >= 60 ? `${Math.floor(totalMin / 60)}س ${totalMin % 60}د` : `${totalMin}د`,
    total_distance_km: Math.round(legs.reduce((a, l) => a + l.distance_km, 0) * 10) / 10,
  };
}

/** تنضيف نقاط المسار الأقدم من TRACK_KEEP_DAYS (في القاعدة بس) */
let lastPurgeDay = null;
function purgeOldTracks() {
  if (STORE.MODE === 'file') return;
  const today = dateKey();
  if (lastPurgeDay === today) return;
  lastPurgeDay = today;
  const cutoff = dateKey(new Date(Date.now() - TRACK_KEEP_DAYS * 86400000));
  STORE.purgeTrackPoints(cutoff)
    .then((n) => { if (n) console.log('[track] اتشال ' + n + ' نقطة مسار أقدم من ' + cutoff); })
    .catch(() => {});
}

/* ------------------------- الشيفت: بداية ونهاية ------------------------- */
/** الساعة اللي بعدها الشيفت المنسي بيتقفل لوحده (بتوقيت القاهرة) */
function shiftAutoCloseHour() {
  const h = Number(settings().shift_auto_close_hour);
  return isFinite(h) && h >= 0 && h <= 23 ? h : 23;
}

/** ISO لوقت محلي بتوقيت القاهرة في يوم معين */
function localIso(dateStr, h, mi, s = 0) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  let off = 0;
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' }).format(probe);
    const mm = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
    if (mm) off = (mm[1] === '-' ? -1 : 1) * (Number(mm[2]) * 60 + Number(mm[3])) * 60000;
  } catch (e) { off = 0; }
  return new Date(Date.UTC(y, m - 1, d, h, mi, s) - off).toISOString();
}

/** إقفال تلقائي: أي شيفت مفتوح عدّى يومه، أو عدّت ساعة الإقفال */
function closeStaleShifts() {
  const today = dateKey();
  let hourNow = 0;
  try {
    hourNow = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }).format(new Date()));
  } catch (e) { hourNow = new Date().getHours(); }
  const autoHour = shiftAutoCloseHour();
  const nowIso = now();
  let closed = 0;

  for (const [repId, s] of Object.entries(db.shifts || {})) {
    if (!s || !s.active || !s.started_at) continue;
    const startDay = dateKey(new Date(s.started_at));
    let closeAt = null;
    if (startDay < today) closeAt = localIso(startDay, autoHour, 59, 59);
    else if (hourNow >= autoHour) closeAt = localIso(today, autoHour, 59, 59);
    if (!closeAt) continue;
    if (new Date(closeAt).getTime() > new Date(nowIso).getTime()) closeAt = nowIso;
    s.active = false;
    s.ended_at = closeAt;
    s.auto_closed = true;
    s.auto_closed_at = nowIso;
    s.auto_close_reason = 'end_of_day';
    db.shifts[repId] = s;
    closed++;
  }
  if (closed) {
    saveDb();
    console.log('[shift] اتقفل تلقائي ' + closed + ' شيفت (ساعة الإقفال ' + autoHour + ')');
  }
  return closed;
}

/** ساعات العمل اليومية لكل مندوب ولكل منطقة */
async function workHoursFor(date) {
  const track = { points: await TRACK.day(date) };
  const reps = db.users.filter((u) => u.role === 'rep');
  const rows = reps.map((rep) => {
    const pts = track.points.filter((p) => p.rep_id === rep.id).sort((a, b) => new Date(a.ts) - new Date(b.ts));
    const visits = db.visits
      .filter((v) => v.rep_id === rep.id && dateKey(new Date(v.created_at)) === date)
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

    const areas = new Map();
    let totalMin = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const area = p.area || 'خارج النطاق';
      const cur = areas.get(area) || { area, minutes: 0, start: p.ts, end: p.ts, points: 0 };
      cur.points++;
      if (new Date(p.ts) < new Date(cur.start)) cur.start = p.ts;
      if (new Date(p.ts) > new Date(cur.end)) cur.end = p.ts;
      if (i + 1 < pts.length) {
        const gap = (new Date(pts[i + 1].ts) - new Date(p.ts)) / 60000;
        if (gap > 0 && gap <= 15) { cur.minutes += gap; totalMin += gap; }
      }
      areas.set(area, cur);
    }

    // لو مفيش مسار مسجل، نحسب من الزيارات
    if (!pts.length && visits.length) {
      for (let i = 0; i < visits.length; i++) {
        const v = visits[i];
        const area = v.area || (db.pharmacies.find((p) => p.id === v.pharmacy_id) || {}).area || 'غير محددة';
        const cur = areas.get(area) || { area, minutes: 0, start: v.created_at, end: v.created_at, points: 0 };
        cur.points++;
        if (new Date(v.created_at) < new Date(cur.start)) cur.start = v.created_at;
        if (new Date(v.created_at) > new Date(cur.end)) cur.end = v.created_at;
        if (i + 1 < visits.length) {
          const gap = (new Date(visits[i + 1].created_at) - new Date(v.created_at)) / 60000;
          if (gap > 0 && gap <= 180) { cur.minutes += gap; totalMin += gap; }
        }
        areas.set(area, cur);
      }
    }

    const areaList = Array.from(areas.values())
      .map((a) => ({
        area: a.area,
        minutes: Math.round(a.minutes),
        hours: Math.round((a.minutes / 60) * 10) / 10,
        start_label: a.start ? timeLabel(a.start) : null,
        end_label: a.end ? timeLabel(a.end) : null,
        points: a.points,
      }))
      .sort((a, b) => b.minutes - a.minutes);

    const start = pts.length ? pts[0].ts : (visits[0] ? visits[0].created_at : null);
    const end = pts.length ? pts[pts.length - 1].ts : (visits.length ? visits[visits.length - 1].created_at : null);
    return {
      rep_id: rep.id,
      rep_name: rep.name,
      source: pts.length ? 'track' : visits.length ? 'visits' : 'none',
      start: start,
      end: end,
      start_label: start ? timeLabel(start) : null,
      end_label: end ? timeLabel(end) : null,
      hours: Math.round((totalMin / 60) * 10) / 10,
      minutes: Math.round(totalMin),
      areas: areaList,
      visits: visits.length,
    };
  });
  return {
    date,
    interval_min: settings().track_interval_min,
    reps: rows,
    totals: {
      hours: Math.round(rows.reduce((s, r) => s + r.hours, 0) * 10) / 10,
      reps: rows.filter((r) => r.hours > 0).length,
    },
  };
}

/* ------------------------------ الديلات ------------------------------ */
const DEAL_RESULT = { agreed: 'موافق', refused: 'رافض' };
const FULFIL_LABEL = { ok: 'اتوفر', missing: 'مش موجود', changed: 'كمية اتعدلت' };

function publicDeal(d) {
  return {
    ...d,
    result_label: DEAL_RESULT[d.result] || d.result,
    date: dateKey(new Date(d.created_at)),
    time: timeLabel(d.created_at),
    value: d.price != null ? money(Number(d.price) * Number(d.qty)) : null,
  };
}

function filterDeals(params, me) {
  const from = params.get('from') || '';
  const to = params.get('to') || '';
  const repId = params.get('rep_id') || '';
  const phId = params.get('pharmacy_id') || '';
  const result = params.get('result') || '';
  return (db.deals || [])
    .filter((d) => (isAdmin(me) ? true : d.rep_id === me.id))
    .filter((d) => {
      const day = dateKey(new Date(d.created_at));
      if (from && day < from) return false;
      if (to && day > to) return false;
      if (repId && repId !== 'all' && d.rep_id !== repId) return false;
      if (phId && phId !== 'all' && d.pharmacy_id !== phId) return false;
      if (result && result !== 'all' && d.result !== result) return false;
      return true;
    })
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

function dealsSummary(list) {
  const byItem = new Map();
  let agreed = 0;
  let refused = 0;
  let agreedValue = 0;
  for (const d of list) {
    const key = d.code || d.name;
    const cur = byItem.get(key) || { code: d.code || '—', name: d.name, agreed_qty: 0, refused_qty: 0, value: 0, count: 0 };
    cur.count++;
    if (d.result === 'agreed') {
      cur.agreed_qty += Number(d.qty) || 0;
      cur.value += (Number(d.price) || 0) * (Number(d.qty) || 0);
      agreed++;
      agreedValue += (Number(d.price) || 0) * (Number(d.qty) || 0);
    } else {
      cur.refused_qty += Number(d.qty) || 0;
      refused++;
    }
    byItem.set(key, cur);
  }
  return {
    count: list.length,
    agreed,
    refused,
    agreed_value: money(agreedValue),
    items: Array.from(byItem.values())
      .map((x) => ({ ...x, value: money(x.value) }))
      .sort((a, b) => b.value - a.value),
  };
}

/* --------------------------- عملاء محتاجين زيارة --------------------------- */
function staleCustomers(days, opts) {
  const o = opts || {};
  const cutoff = Date.now() - days * 86400000;
  return db.pharmacies
    .filter((p) => p.status === 'approved')
    .map((p) => {
      const visits = db.visits.filter((v) => v.pharmacy_id === p.id).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      const last = visits[0] || null;
      const dealsCount = (db.deals || []).filter((d) => d.pharmacy_id === p.id).length;
      const daysSince = last ? Math.floor((Date.now() - new Date(last.created_at).getTime()) / 86400000) : null;
      // الفرع تبع المندوب اللي كوّد أو سجّل العميل أول مرة
      const codings = (db.codings || [])
        .filter((c) => c.pharmacy_id === p.id && c.status !== 'cancelled')
        .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
      const firstCoding = codings[0] || null;
      const ownerId = firstCoding && firstCoding.rep_id ? firstCoding.rep_id : p.created_by;
      const owner = (db.users || []).find((u) => u.id === ownerId) || null;
      const coderBranch = owner ? (branchesOf(owner)[0] || p.area || '—')
        : (firstCoding && firstCoding.by_company ? 'الشركة' : (p.area || '—'));
      return {
        id: p.id,
        name: p.name,
        area: p.area || 'غير محددة',
        coded_by_name: firstCoding ? (firstCoding.rep_name || (owner ? owner.name : '—')) : (owner ? owner.name : '—'),
        coded_by_branch: coderBranch,
        coded_by_company: !!(firstCoding && firstCoding.by_company),
        registered_at: p.created_at || null,
        address: p.address || '',
        last_visit_at: last ? last.created_at : null,
        last_visit_date: last ? dateKey(new Date(last.created_at)) : null,
        last_rep: last ? (db.users.find((u) => u.id === last.rep_id) || {}).name || '—' : '—',
        days_since: daysSince,
        deals_count: dealsCount,
        ...classStatus(p),
      };
    })
    .filter((x) => x.last_visit_at == null || new Date(x.last_visit_at).getTime() < cutoff)
    .filter((x) => !o.branch || x.coded_by_branch === o.branch)
    .filter((x) => !o.branches || o.branches.length === 0
      || o.branches.includes(x.coded_by_branch) || o.branches.includes(x.area))
    .sort((a, b) => (b.days_since == null ? 9999 : b.days_since) - (a.days_since == null ? 9999 : a.days_since));
}

/* ------------------- تصنيف العملاء A/B/C وهدف الزيارات ------------------- */
function classTargets() {
  const t = (settings().class_targets) || {};
  return {
    A: Number(t.A) > 0 ? Number(t.A) : 4,
    B: Number(t.B) > 0 ? Number(t.B) : 2,
    C: Number(t.C) > 0 ? Number(t.C) : 1,
  };
}
function classOf(ph) {
  return ph && (ph.class === 'A' || ph.class === 'B' || ph.class === 'C') ? ph.class : 'C';
}
function monthKey(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit' }).format(d);
}
// حالة العميل حسب تصنيفه: كام زيارة الشهر ده، وكام باقي، وهل عدّى الميعاد
function classStatus(ph) {
  const cls = classOf(ph);
  const target = classTargets()[cls];
  const intervalDays = Math.max(1, Math.round(30 / target));
  const visits = db.visits.filter((v) => v.pharmacy_id === ph.id);
  const mk = monthKey();
  const thisMonth = visits.filter((v) => monthKey(new Date(v.created_at)) === mk).length;
  const last = visits.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0] || null;
  const daysSince = last ? Math.floor((Date.now() - new Date(last.created_at).getTime()) / 86400000) : null;
  const overdue = daysSince == null ? true : daysSince >= intervalDays;
  return {
    class: cls, class_target: target, interval_days: intervalDays,
    visits_month: thisMonth, remaining: Math.max(0, target - thisMonth),
    days_since: daysSince, overdue,
  };
}

/* ------------------- طلبات تعديل موقع العميل (موافقة المدير) ------------------- */
function publicLocRequest(r) {
  return {
    id: r.id, pharmacy_id: r.pharmacy_id, pharmacy_name: r.pharmacy_name,
    rep_id: r.rep_id, rep_name: r.rep_name,
    lat: r.lat, lng: r.lng, old_lat: r.old_lat, old_lng: r.old_lng,
    moved_m: r.moved_m == null ? null : r.moved_m,
    note: r.note || '', status: r.status,
    created_at: r.created_at, date: dateKey(new Date(r.created_at)), time: timeLabel(r.created_at),
    decided_at: r.decided_at || null, decided_by: r.decided_by || '',
  };
}

/* ----------------------------- تصدير Excel ----------------------------- */
function buildSimpleXlsx(sheetName, rows) {
  const header = (rows[0] || []).map((h) => ({ title: String(h), type: 'text', width: 18 }));
  return buildXlsx([{ name: sheetName || 'Sheet1', columns: header, rows: rows.slice(1) }]);
}

const ITEM_COLUMNS = [
  { title: 'م', type: 'int', width: 5 },
  { title: 'رقم الطلب', type: 'text', width: 12 },
  { title: 'التاريخ', type: 'text', width: 12 },
  { title: 'الوقت', type: 'text', width: 9 },
  { title: 'المندوب', type: 'text', width: 16 },
  { title: 'الصيدلية', type: 'text', width: 22 },
  { title: 'كود الصنف', type: 'text', width: 12 },
  { title: 'اسم الصنف', type: 'text', width: 30 },
  { title: 'الوحدة', type: 'text', width: 16 },
  { title: 'الكمية', type: 'int', width: 8 },
  { title: 'سعر الوحدة', type: 'money', width: 12 },
  { title: 'الإجمالي', type: 'money', width: 12 },
  { title: 'مصدر الصنف', type: 'text', width: 13 },
  { title: 'حالة الطلب', type: 'text', width: 11 },
  { title: 'ملاحظة الطلب', type: 'text', width: 28 },
];

const ORDER_COLUMNS = [
  { title: 'رقم الطلب', type: 'text', width: 12 },
  { title: 'التاريخ', type: 'text', width: 12 },
  { title: 'الوقت', type: 'text', width: 9 },
  { title: 'المندوب', type: 'text', width: 16 },
  { title: 'الصيدلية', type: 'text', width: 24 },
  { title: 'عدد الأصناف', type: 'int', width: 11 },
  { title: 'إجمالي الكميات', type: 'int', width: 13 },
  { title: 'الإجمالي (ج.م)', type: 'money', width: 14 },
  { title: 'الحالة', type: 'text', width: 10 },
  { title: 'وقت الإرسال', type: 'text', width: 11 },
];

function shortNo(o) {
  return o.seq ? String(o.seq).padStart(3, '0') : '—';
}

function orderItemRows(list) {
  const rows = [];
  let n = 0;
  list.forEach((o, oi) => {
    const po = publicOrder(o);
    for (const l of po.items) {
      n++;
      rows.push([
        n, shortNo(o), po.date, timeLabelEn(o.created_at), po.rep_name, po.pharmacy_name,
        l.code || '—', l.name, l.unit, l.qty, l.price, l.line_total,
        l.custom ? 'نص حر' : 'كتالوج', po.status_label, o.note || '',
      ]);
    }
  });
  return rows;
}

function orderSummaryRows(list) {
  return list.map((o, i) => {
    const po = publicOrder(o);
    return [
      shortNo(o), po.date, timeLabelEn(o.created_at), po.rep_name, po.pharmacy_name,
      po.totals.lines, po.totals.qty, po.totals.total, po.status_label,
      o.sent_at ? timeLabelEn(o.sent_at) : '—',
    ];
  });
}

function filterLabel(params) {
  const parts = [];
  if (params.get('from') || params.get('to')) {
    parts.push(`الفترة: ${params.get('from') || 'البداية'} ← ${params.get('to') || 'النهاردة'}`);
  }
  const repId = params.get('rep_id');
  if (repId && repId !== 'all') {
    const u = db.users.find((x) => x.id === repId);
    parts.push('المندوب: ' + (u ? u.name : repId));
  }
  const phId = params.get('pharmacy_id');
  if (phId && phId !== 'all') {
    const ph = db.pharmacies.find((x) => x.id === phId);
    parts.push('العميل: ' + (ph ? ph.name : phId));
  }
  const st = params.get('status');
  if (st && st !== 'all') parts.push('الحالة: ' + (STATUS_LABEL[st] || st));
  return parts.length ? parts.join(' • ') : 'كل الطلبات';
}

function buildOrdersXlsx(list, params) {
  const label = filterLabel(params);
  const stamp = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const items = orderItemRows(list);
  const total = list.reduce((s, o) => s + (orderTotals(o).total || 0), 0);
  if (items.length) {
    items.push(['', '', '', '', '', '', '', 'الإجمالي', '', '', '', money(total), '', '', '']);
  }
  return buildXlsx([
    {
      name: 'الطلبات',
      title: 'طلبات المندوبين — تفاصيل الأصناف',
      subtitle: `${label} • عدد الطلبات: ${list.length} • تاريخ التصدير: ${stamp}`,
      columns: ITEM_COLUMNS,
      rows: items.length ? items : [['', '', '', '', '', 'مفيش طلبات في الفلتر ده', '', '', '', '', '', '', '', '', '']],
    },
    {
      name: 'ملخص',
      title: 'ملخص الطلبات',
      subtitle: `${label} • تاريخ التصدير: ${stamp}`,
      columns: ORDER_COLUMNS,
      rows: orderSummaryRows(list),
    },
  ]);
}

function safeFilePart(s) {
  return String(s || '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || 'طلب';
}

function buildOrdersZip(list, params) {
  const files = [];
  files.push({ name: 'كل-الطلبات.xlsx', data: buildOrdersXlsx(list, params) });
  list.forEach((o) => {
    const po = publicOrder(o);
    const one = buildOrdersXlsx([o], new Map());
    files.push({
      name: `${shortNo(o)}-${safeFilePart(po.pharmacy_name)}-${po.date}.xlsx`,
      data: one,
    });
  });
  return zip(files);
}

/* --------------------------- النسخة الاحتياطية --------------------------- */
/* تصدير كامل للبيانات من غير أي تعديل فيها:
   GET /api/backup              → ملف Excel بعدة شيتات (بيتفتح في Excel على طول)
   GET /api/backup?format=zip   → ZIP: نفس الإكسل + db.json كامل + الصور (لو حجمها معقول) + اقرأني
   GET /api/backup?format=json  → JSON خام زي ملف القاعدة بالظبط
   محمي بتسجيل دخول المشرف: Authorization: Bearer <token> أو ?token=<token>. */

const APP_VERSION = (() => {
  try { return require('./package.json').version || ''; } catch (e) { return ''; }
})();

const BACKUP_LABELS = {
  id: 'المعرّف',
  name: 'الاسم',
  username: 'اسم المستخدم',
  password: 'كلمة المرور',
  role: 'الدور',
  area: 'المنطقة',
  branches: 'الفروع',
  branch: 'الفرع',
  active: 'مفعّل',
  owner: 'مالك',
  must_change_password: 'مطلوب تغيير كلمة المرور',
  created_at: 'تاريخ الإنشاء',
  updated_at: 'آخر تحديث',
  decided_at: 'تاريخ القرار',
  decided_by: 'اتقرر بواسطة',
  created_by: 'أضافه',
  lat: 'خط العرض',
  lng: 'خط الطول',
  address: 'العنوان',
  status: 'الحالة',
  class: 'التصنيف',
  type: 'النوع',
  phone: 'التليفون',
  contact_name: 'اسم مسئول الشركة',
  photo: 'الصورة',
  note: 'ملاحظة',
  reason: 'السبب',
  rep_id: 'كود المندوب',
  rep_name: 'المندوب',
  pharmacy_id: 'كود العميل',
  pharmacy_name: 'العميل',
  visit_id: 'الزيارة',
  order_id: 'الطلب',
  item_id: 'كود الصنف',
  code: 'الكود',
  unit: 'الوحدة',
  price: 'السعر',
  qty: 'الكمية',
  items: 'الأصناف (JSON)',
  seq: 'رقم الطلب',
  sent_at: 'وقت الإرسال',
  source: 'المصدر',
  distance_m: 'المسافة (م)',
  result: 'النتيجة',
  title: 'العنوان',
  body: 'النص',
  supplier_id: 'كود الشركة',
  supplier: 'الشركة',
  aliases: 'أسماء بديلة',
  offer_id: 'كود العرض',
  kind: 'النوع',
  ref_id: 'المرجع',
  covered: 'مغطّى',
  custom: 'نص حر',
  fulfil: 'حالة التنفيذ',
  needs_review: 'محتاج مراجعة',
  custom_price: 'سعر مخصص',
  seen_at: 'وقت المشاهدة',
  read_at: 'وقت القراءة',
  value: 'القيمة',
  key: 'المفتاح',
  data: 'البيانات (JSON)',
  amount: 'المبلغ',
  balance: 'الرصيد',
  method: 'طريقة الدفع',
  date: 'التاريخ',
  due_date: 'تاريخ الاستحقاق',
  paid_at: 'وقت الدفع',
  paid: 'مدفوع',
  company_id: 'كود الشركة',
  company: 'الشركة',
  user_id: 'كود المستخدم',
  claim_id: 'كود المطالبة',
  claim_no: 'رقم المطالبة',
  receipt_no: 'رقم الإيصال',
  ref: 'المرجع',
  ref_no: 'رقم المرجع',
};

const BACKUP_COLLECTIONS = [
  { key: 'pharmacies', sheet: 'العملاء', title: 'العملاء (صيدليات / عيادات / موزعين)' },
  { key: 'visits', sheet: 'الزيارات', title: 'الزيارات' },
  { key: 'orders', sheet: 'الطلبات', title: 'الطلبات' },
  { key: 'collections', sheet: 'التحصيلات', title: 'التحصيلات' },
  { key: 'payments', sheet: 'المدفوعات', title: 'المدفوعات' },
  { key: 'claims', sheet: 'المطالبات', title: 'المطالبات' },
  { key: 'deals', sheet: 'الديلات', title: 'الديلات' },
  { key: 'users', sheet: 'المستخدمون', title: 'المستخدمون' },
  { key: 'items', sheet: 'الأصناف', title: 'كتالوج الأصناف' },
  { key: 'suppliers', sheet: 'الشركات', title: 'الشركات والموردين' },
  { key: 'companies', sheet: 'ربط الشركات', title: 'ربط العملاء بالشركات' },
  { key: 'offers', sheet: 'العروض', title: 'العروض' },
  { key: 'offer_actions', sheet: 'إجراءات العروض', title: 'إجراءات العروض' },
  { key: 'notifications', sheet: 'التنبيهات', title: 'التنبيهات' },
  { key: 'announcements', sheet: 'الإعلانات', title: 'إعلانات الفرع' },
  { key: 'codings', sheet: 'التكويد', title: 'تكويد العملاء' },
  { key: 'aliases', sheet: 'المرادفات', title: 'مرادفات الأصناف' },
  { key: 'suggestions', sheet: 'اقتراحات العملاء', title: 'العملاء المقترحين' },
  { key: 'location_requests', sheet: 'طلبات المواقع', title: 'طلبات تعديل مواقع العملاء' },
  { key: 'shifts', sheet: 'الشيفتات', title: 'الشيفتات' },
  { key: 'geocache', sheet: 'ذاكرة العناوين', title: 'ذاكرة العناوين (كاش)' },
];

/** تواريخ النسخة بتوقيت القاهرة */
function backupStamp() {
  const d = new Date();
  const fmt = (opts) => new Intl.DateTimeFormat('en-CA', Object.assign({ timeZone: TZ }, opts)).format(d);
  const date = fmt({ year: 'numeric', month: '2-digit', day: '2-digit' });
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  return { date, hm, iso: d.toISOString(), full: date + ' ' + hm };
}

/** أي قيمة → خلية نصية مقروءة */
function backupCell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'نعم' : 'لا';
  if (typeof v === 'object') return JSON.stringify(v);
  return v;
}

/** مجموعة من القاعدة → مصفوفة صفوف (كائنات id->قيمة بتتحول لمصفوفة) */
function backupRowsOf(key) {
  const raw = db[key];
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    return Object.keys(raw).map((k) => {
      const v = raw[k];
      return v && typeof v === 'object' && !Array.isArray(v) ? Object.assign({ id: k }, v) : { id: k, value: backupCell(v) };
    });
  }
  return [];
}

/** نضيف اسم المندوب/العميل لو مش موجود، عشان الشيت يتقرأ من غير أكواد */
function backupEnrich(key, rows) {
  if (key === 'visits' || key === 'orders' || key === 'deals' || key === 'offer_actions' || key === 'codings') {
    const repName = new Map((db.users || []).map((u) => [u.id, u.name]));
    return rows.map((r) => (r && r.rep_id && !r.rep_name ? Object.assign({}, r, { rep_name: repName.get(r.rep_id) || '' }) : r));
  }
  if (key === 'pharmacies') {
    const userName = new Map((db.users || []).map((u) => [u.id, u.name]));
    return rows.map((r) => (r && r.created_by && userName.has(r.created_by) ? Object.assign({}, r, { created_by: userName.get(r.created_by) }) : r));
  }
  return rows;
}

/** شيت من صفوف كائنات: الأعمدة = كل المفاتيح اللي ظهرت في أي صف */
function backupSheet(name, title, subtitle, rows) {
  const keys = [];
  const seen = new Set();
  for (const r of rows) {
    for (const k of Object.keys(r || {})) {
      if (!seen.has(k)) { seen.add(k); keys.push(k); }
    }
  }
  if (!keys.length) keys.push('id');
  const columns = keys.map((k) => ({
    title: BACKUP_LABELS[k] || k,
    type: 'text',
    width: Math.min(42, Math.max(11, String(BACKUP_LABELS[k] || k).length + 6)),
  }));
  const body = rows.map((r) => keys.map((k) => backupCell(r[k])));
  return { name, title, subtitle, columns, rows: body };
}

/** أصناف الطلبات مفلطحة في شيت لوحدها */
function backupOrderLineRows() {
  const rows = [];
  (db.orders || []).forEach((o) => {
    (o.items || []).forEach((l) => {
      rows.push({
        seq: o.seq || '',
        order_id: o.id,
        date: dateKey(new Date(o.created_at)),
        rep_name: o.rep_name || '',
        pharmacy_name: o.pharmacy_name || '',
        code: l.code || '',
        name: l.name || '',
        unit: l.unit || '',
        qty: l.qty,
        price: l.price,
        line_total: l.price != null && l.qty != null ? Math.round(Number(l.price) * Number(l.qty) * 100) / 100 : '',
        custom: !!l.custom,
        covered: !!l.covered,
        status: STATUS_LABEL[o.status] || o.status,
      });
    });
  });
  return rows;
}

/** عدد الصور المربوطة بالزيارات والعملاء */
function backupPhotoNames() {
  const names = new Set();
  const add = (p) => {
    if (typeof p === 'string' && p.startsWith('/data/photos/')) names.add(path.basename(p));
  };
  (db.visits || []).forEach((v) => add(v.photo));
  (db.pharmacies || []).forEach((p) => add(p.photo));
  (db.orders || []).forEach((o) => add(o.photo));
  return Array.from(names);
}

/** خطة التصدير: الجداول المعروفة بالترتيب، وبعدها أي جدول جديد ظهر في القاعدة
    (زي المطالبات والمدفوعات والتحصيلات) */
function backupSheetPlan() {
  const known = BACKUP_COLLECTIONS.filter((c) => db[c.key] !== undefined);
  const covered = new Set(known.map((c) => c.key));
  covered.add('settings');
  const extras = Object.keys(db || {})
    .filter((k) => !covered.has(k))
    .filter((k) => Array.isArray(db[k]) || (db[k] && typeof db[k] === 'object'))
    .map((k) => ({ key: k, sheet: String(k).slice(0, 28), title: String(k) }));
  return known.concat(extras);
}

/** كل مفاتيح الجداول اللي بتتصدّر (بما فيها الإعدادات) */
function backupAllKeys() {
  const keys = backupSheetPlan().map((c) => c.key);
  if (db.settings && !keys.includes('settings')) keys.push('settings');
  return keys;
}

/** صفوف جدول كـCSV (UTF-8 مع BOM عشان Excel يفتح العربي صح) */
function backupCsv(rows, labels) {
  const keys = [];
  const seen = new Set();
  for (const r of rows) {
    for (const k of Object.keys(r || {})) {
      if (!seen.has(k)) { seen.add(k); keys.push(k); }
    }
  }
  const esc = (v) => {
    const raw = v === null || v === undefined ? '' : (typeof v === 'object' ? JSON.stringify(v) : v);
    const str = String(raw);
    return /[",\r\n]/.test(str) ? '"' + str.replace(/"/g, '""') + '"' : str;
  };
  const head = keys.map((k) => esc((labels && labels[k]) || k)).join(',');
  const body = rows.map((r) => keys.map((k) => esc(r[k])).join(','));
  return '\ufeff' + [head].concat(body).join('\r\n') + '\r\n';
}

/** كل الداتا كملف Excel بعدة شيتات */
function buildBackupXlsx() {
  const st = backupStamp();
  const photoNames = backupPhotoNames();
  const sheets = [];

  // شيت الملخص
  const plan = backupSheetPlan();
  const counts = plan.map((c) => [c.title, backupRowsOf(c.key).length]);
  const ordersTotal = (db.orders || []).reduce((s, o) => s + (orderTotals(o).total || 0), 0);
  const summaryRows = [
    ['التاريخ', st.full + ' (بتوقيت القاهرة)'],
    ['التطبيق', 'جولة — زيارات المندوبين'],
    ['نسخة التطبيق', APP_VERSION || '—'],
    ['مكان التخزين', STORE.MODE === 'file' ? 'ملف محلي' : 'قاعدة بيانات (Postgres)'],
    ['عدد المستخدمين', (db.users || []).length],
    ['عدد العملاء', (db.pharmacies || []).length],
    ['عدد الزيارات', (db.visits || []).length],
    ['عدد الطلبات', (db.orders || []).length],
    ['إجمالي قيمة الطلبات', money(ordersTotal) + ' ج.م'],
    ['عدد أصناف الكتالوج', (db.items || []).length],
    ['عدد الصور', photoNames.length],
    ['ملاحظة', 'الصور نفسها مش جوه ملف الإكسل — بتتحط في نسخة الـZIP. الملف ده فيه كلمات مرور المستخدمين، خليه في مكان آمن.'],
  ];
  counts.forEach((c) => summaryRows.push([c[0], c[1]]));
  sheets.push({
    name: 'ملخص',
    title: 'نسخة احتياطية — جولة',
    subtitle: st.full + ' • ' + (APP_VERSION ? 'نسخة ' + APP_VERSION + ' • ' : '') + 'كل الجداول اللي بعد كده',
    columns: [
      { title: 'البند', type: 'text', width: 30 },
      { title: 'القيمة', type: 'text', width: 46 },
    ],
    rows: summaryRows,
  });

  // الإعدادات
  const settingsRows = Object.keys(db.settings || {}).map((k) => ({
    key: k,
    value: backupCell(db.settings[k]),
  }));
  sheets.push(backupSheet('الإعدادات', 'إعدادات الشركة', st.full, settingsRows));

  // باقي الجداول
  for (const c of plan) {
    const rows = backupEnrich(c.key, backupRowsOf(c.key));
    sheets.push(backupSheet(c.sheet, c.title, st.full + ' • ' + rows.length + ' صف', rows));
  }

  // أصناف الطلبات
  const lines = backupOrderLineRows();
  sheets.push(backupSheet('أصناف الطلبات', 'أصناف الطلبات (بند في كل سطر)', st.full + ' • ' + lines.length + ' بند', lines));

  return buildXlsx(sheets);
}

/** الداتا كـJSON زي ملف القاعدة بالظبط */
function backupJsonPayload() {
  const st = backupStamp();
  return {
    app: 'rep-visits-demo',
    version: APP_VERSION,
    exported_at: st.iso,
    exported_at_cairo: st.full,
    storage: STORE.MODE,
    counts: backupAllKeys().reduce((acc, key) => {
      acc[key] = backupRowsOf(key).length;
      return acc;
    }, {}),
    photos: backupPhotoNames(),
    data: db,
  };
}

/** الصور كملفات للـZIP — بنوقف عند حد الحجم عشان السيرفر ما يتخنقش */
async function backupPhotoFiles(maxBytes) {
  const out = [];
  let total = 0;
  let skipped = 0;
  for (const name of backupPhotoNames()) {
    let buf = null;
    if (STORE.MODE !== 'file') {
      const pid = photoMap.get(name) || (name.startsWith('db_') ? name : null);
      if (pid) {
        try {
          const ph = await STORE.getPhoto(pid);
          if (ph && ph.bytes) buf = ph.bytes;
        } catch (e) { /* نكمل للملف المحلي */ }
      }
    }
    if (!buf) {
      try { buf = fs.readFileSync(path.join(PHOTO_DIR, name)); } catch (e) { buf = null; }
    }
    if (!buf) { skipped++; continue; }
    if (total + buf.length > maxBytes) { skipped++; continue; }
    total += buf.length;
    out.push({ name: 'صور/' + name, data: buf });
  }
  return { files: out, total, skipped };
}

/** ZIP فيه الإكسل + JSON + الصور + اقرأني */
async function buildBackupZip() {
  const st = backupStamp();
  const MAX_PHOTO_BYTES = 25 * 1024 * 1024;
  const photos = await backupPhotoFiles(MAX_PHOTO_BYTES);
  const files = [];
  files.push({ name: `بيانات-جولة-${st.date}.xlsx`, data: buildBackupXlsx() });
  files.push({ name: 'db.json', data: JSON.stringify(backupJsonPayload(), null, 1) });
  // ملف JSON و CSV لكل جدول — مقروءة لوحدها من غير ما تفتح حاجة
  const keys = backupAllKeys();
  for (const key of keys) {
    const rows = backupEnrich(key, backupRowsOf(key));
    files.push({
      name: `json/${key}.json`,
      data: JSON.stringify({
        app: 'rep-visits-demo',
        exported_at: st.iso,
        exported_at_cairo: st.full,
        collection: key,
        count: rows.length,
        rows,
      }, null, 1),
    });
    files.push({ name: `csv/${key}.csv`, data: backupCsv(rows, BACKUP_LABELS) });
  }
  const readme = [
    'نسخة احتياطية — جولة (زيارات المندوبين)',
    'التاريخ: ' + st.full + ' (بتوقيت القاهرة)',
    'نسخة التطبيق: ' + (APP_VERSION || '—'),
    '',
    'المحتوى:',
    `- بيانات-جولة-${st.date}.xlsx : كل البيانات في شيتات تقدر تفتحها في Excel.`,
    '- db.json : نسخة كاملة من قاعدة البيانات زي ما هي (للاسترجاع).',
    `- json/ : ${keys.length} ملف JSON، ملف لكل جدول (العملاء، الزيارات، الطلبات، المستخدمين، المطالبات، المدفوعات، التحصيلات، الإعدادات…).`,
    '- csv/ : نفس الجداول بصيغة CSV تفتح في Excel على طول.',
    photos.files.length
      ? `- صور/ : ${photos.files.length} صورة من الزيارات والعملاء (${Math.round(photos.total / 1024)} كيلوبايت).`
      : '- صور/: مفيش صور في النسخة دي (مفيش صور مرفوعة، أو حجمها أكبر من الحد).',
    photos.skipped ? `- صور مش اتحطت: ${photos.skipped} (حجمها كبير أو مش موجودة على السيرفر).` : '',
    '',
    'الاسترجاع: db.json فيه نفس شكل قاعدة البيانات. لو التخزين ملف محلي، حطّه مكان data/db.json. لو Postgres، كل مفتاح جوه data هو جدول.',
    'تحذير: الملف فيه كلمات مرور المستخدمين ومفتاح توقيع الجلسات — خليه في مكان آمن ومتنشرش.',
    '',
  ].filter(Boolean).join('\n');
  files.push({ name: 'اقرأني.txt', data: readme });
  photos.files.forEach((f) => files.push(f));
  return { data: zip(files), photos: photos.files.length, photoBytes: photos.total, skipped: photos.skipped };
}

/** التوكن ممكن ييجي في الهيدر أو في ?token= عشان السحب الآلي يبقى سهل */
function userFromBackupReq(req, q) {
  const direct = userFromReq(req);
  if (direct) return direct;
  const t = String(q.get('token') || q.get('key') || '').trim();
  if (!t) return null;
  const payload = AUTH.verify(authSecret(), t);
  return payload ? db.users.find((u) => u.id === payload.u) || null : null;
}


/* ---------------------------------- HTTP ---------------------------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

function serveFile(res, filePath) {
  fs.readFile(filePath, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not found'); return; }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  const q = url.searchParams;

  // ملفات ثابتة
  if (req.method === 'GET' && (p === '/' || p === '/index.html')) return serveFile(res, path.join(PUB, 'index.html'));
  if (req.method === 'GET' && p === '/admin') return serveFile(res, path.join(PUB, 'admin.html'));
  if (req.method === 'GET' && p.startsWith('/pay/')) return serveFile(res, path.join(PUB, 'pay.html'));
  if (req.method === 'GET' && p === '/api/brand') return send(res, 200, readBrand());
  if (req.method === 'GET' && p === '/theme.css') {
    const t = (readBrand().theme) || {};
    const css = ':root{' +
      '--bg:' + (t.bg || '#F1F4F5') + ';' +
      '--ink:' + (t.ink || '#0D2124') + ';' +
      '--line:' + (t.line || '#E0E7E8') + ';' +
      '--muted:' + (t.muted || '#5E7376') + ';' +
      '--primary:' + (t.primary || '#0A3F49') + ';' +
      '--primary-dark:' + (t.dark || '#062B33') + ';' +
      '--primary-soft:' + (t.soft || '#E8F0F1') + ';' +
      '--accent:' + (t.accent || '#8FD3D8') + ';' +
      '--brand-c1:' + (t.c1 || '#0A3F49') + ';' +
      '--brand-c2:' + (t.c2 || '#12616C') + ';' +
      '--ok:' + (t.primary || '#0E7C66') + ';' +
      '--ok-ink:' + (t.dark || '#0A5F4E') + ';' +
      '--ok-soft:' + (t.soft || '#E7F2EF') + ';' +
      '--ok-line:' + (t.accent || '#9FE0C9') + ';' +
      '--warn:#F0A13A;--warn-ink:#8A6414;--warn-soft:#FFF7E6;--warn-line:#F3E2B8;' +
      '--danger:#B3261E;--danger-soft:#FFE9EC;--danger-line:#F7C9CC;' +
      '--info:#3B6FE0;--info-soft:#E8F0FF;--info-line:#C7D6F7;' +
      '}';
    res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-cache' });
    return res.end(css);
  }
  if (req.method === 'GET' && p === '/manifest.webmanifest') {
    const body = JSON.stringify(brandManifest(readBrand()));
    res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' });
    return res.end(body);
  }
  if (req.method === 'GET' && p.startsWith('/data/photos/')) {
    if (STORE.MODE !== 'file') {
      const nm = p.slice('/data/photos/'.length);
      const pid = photoMap.get(nm) || (nm.startsWith('db_') ? nm : null);
      if (pid) {
        try {
          const ph = await STORE.getPhoto(pid);
          if (ph) {
            res.writeHead(200, { 'Content-Type': ph.mime, 'Cache-Control': 'public, max-age=86400' });
            return res.end(ph.bytes);
          }
        } catch (e) { /* نكمل للملف المحلي */ }
      }
    }
    const name = path.basename(p);
    return serveFile(res, path.join(PHOTO_DIR, name));
  }
  if (req.method === 'GET' && !p.startsWith('/api/')) {
    const safe = path.normalize(p).replace(/^(\.\.[/\\])+/, '');
    return serveFile(res, path.join(PUB, safe));
  }

  try {
    /* ------------------------------- الدخول ------------------------------- */
    if (p === '/api/login' && req.method === 'POST') {
      const b = await readBody(req);
      const uname = String(b.username || '').trim();
      const ucode = uname.toUpperCase();
      const u = db.users.find(
        (x) => (x.username === uname || (x.employee_code && String(x.employee_code).toUpperCase() === ucode)) &&
          x.password === String(b.password || '')
      );
      if (!u) return send(res, 401, { error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
      if (u.active === false) return send(res, 403, { error: 'الحساب ده متوقف — كلم المدير' });
      // التجربة خلصت؟ مفيش توكن خالص — القفل على السيرفر
      if (accessBlocked(u)) return send(res, 403, trialExpiredPayload(u));
      const token = tokenFor(u.id);
      return send(res, 200, {
        token,
        expires_in: AUTH.TTL_DAYS * 86400,
        user: { id: u.id, name: u.name, role: u.role, area: u.area || '', branches: branchesOf(u), must_change_password: !!u.must_change_password, owner: isOwner(u) },
        trial: trialInfo(u),
      });
    }

    // فحص حالة التخزين — مفتوح من غير تسجيل دخول (للمراقبة)
    if (p === '/api/health' && req.method === 'GET') {
      const ok = dbStatus === 'online' || STORE.MODE === 'file';
      return send(res, ok ? 200 : 503, {
        storage: STORE.MODE, status: dbStatus, version: APP_VERSION,
        counts: { users: (db.users || []).length, items: (db.items || []).length, orders: (db.orders || []).length },
      });
    }

    /* تجديد الجلسة: بياخد توكن سليم (حتى لو قرب يخلص) ويرجّع واحد جديد */
    if (p === '/api/refresh' && req.method === 'POST') {
      const who = userFromReq(req);
      if (!who) return send(res, 401, { error: 'الجلسة انتهت' });
      if (accessBlocked(who)) return send(res, 403, trialExpiredPayload(who));
      return send(res, 200, {
        token: tokenFor(who.id),
        expires_in: AUTH.TTL_DAYS * 86400,
        user: { id: who.id, name: who.name, role: who.role, area: who.area || '' },
        trial: trialInfo(who),
      });
    }

    /* ---------------------------- نسخة احتياطية ---------------------------- */
    if (p === '/api/backup' && req.method === 'GET') {
      const who = userFromBackupReq(req, q);
      if (!who) return send(res, 401, { error: 'محتاج تسجيل دخول المشرف' });
      if (accessBlocked(who)) return send(res, 403, trialExpiredPayload(who));
      if (!isAdmin(who)) return send(res, 403, { error: 'النسخة الاحتياطية للمشرف بس' });
      const fmt = String(q.get('format') || 'xlsx').toLowerCase();
      const st = backupStamp();
      const dl = (name) => `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}`;
      if (fmt === 'json') {
        const body = Buffer.from(JSON.stringify(backupJsonPayload(), null, 1), 'utf8');
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': dl('backup-' + st.date + '.json'),
          'Content-Length': body.length,
          'Cache-Control': 'no-store',
        });
        return res.end(body);
      }
      if (fmt === 'zip') {
        const out = await buildBackupZip();
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': dl('نسخة-جولة-' + st.date + '.zip'),
          'Content-Length': out.data.length,
          'Cache-Control': 'no-store',
          'X-Backup-Photos': String(out.photos),
        });
        return res.end(out.data);
      }
      const xl = buildBackupXlsx();
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': dl('نسخة-جولة-' + st.date + '.xlsx'),
        'Content-Length': xl.length,
        'Cache-Control': 'no-store',
      });
      return res.end(xl);
    }

    /* ---------- صفحة الدفع العامة (إنستاباي) — من غير تسجيل دخول ---------- */
    const payPub = /^\/api\/pay\/([\w-]+)$/.exec(p);
    if (payPub && req.method === 'GET') {
      const c = (db.companies || []).find((x) => x.pay_token === payPub[1]);
      if (!c) return send(res, 404, { error: 'لينك الدفع مش صحيح' });
      c.pay_views = (Number(c.pay_views) || 0) + 1;
      c.pay_viewed_at = now();
      saveDb();
      const due = payDueOf(c);
      const s2 = settings();
      return send(res, 200, {
        company: c.name || '',
        ref_code: c.ref_code || '',
        amount: due.amount,
        period: due.period,
        instapay: s2.instapay_address || '',
        instapay_link: s2.instapay_link || '',
        plan: c.plan || '',
        status: companyPayStateLite(c),
        currency: 'ج.م',
      });
    }

    const me = userFromReq(req);
    if (!me) return send(res, 401, { error: 'محتاج تسجيل دخول' });
    // القفل: أي حساب تجربته خلصت بيترفض من السيرفر قبل أي شاشة أو بيانات
    if (accessBlocked(me)) return send(res, 403, trialExpiredPayload(me));

    if (p === '/api/me') {
      return send(res, 200, {
        user: {
          id: me.id, name: me.name, role: me.role, area: me.area || '',
          branches: branchesOf(me), must_change_password: !!me.must_change_password,
          owner: isOwner(me), tab_perms: tabPermsOf(me, db),
          client_terms: clientTermsOf((db.companies || []).find((c) => c.id === me.company_id)),
        },
        trial: trialInfo(me),
      });
    }

    /* --------------------------- الشركات / الموردين --------------------------- */
    if (p === '/api/suppliers' && req.method === 'GET') {
      const list = db.suppliers.map((sp) => ({
        id: sp.id,
        name: sp.name,
        count: db.items.filter((i) => i.supplier_id === sp.id && i.active !== false).length,
      })).sort((a, b) => b.count - a.count);
      return send(res, 200, { suppliers: list });
    }

    // استيراد ربط الأصناف بالشركات: rows = [{code, supplier}]
    if (p === '/api/suppliers/import' && req.method === 'POST') {
      const b = await readBody(req);
      const rows = Array.isArray(b.rows) ? b.rows : [];
      const byCode = new Map();
      for (const it of db.items) byCode.set(String(it.code || '').trim().toLowerCase(), it);
      let created = 0, linked = 0, missing = 0;
      for (const r of rows) {
        const name = String((r && r.supplier) || '').trim();
        const code = String((r && r.code) || '').trim();
        if (!name || !code) continue;
        let sup = db.suppliers.find((x) => normalize(x.name) === normalize(name));
        if (!sup) {
          sup = { id: 'sup_' + crypto.randomBytes(4).toString('hex'), name, aliases: [], created_at: new Date().toISOString() };
          db.suppliers.push(sup);
          created++;
        }
        const it = byCode.get(code.toLowerCase());
        if (it) { it.supplier_id = sup.id; linked++; } else missing++;
      }
      saveDb();
      return send(res, 200, { created, linked, missing, suppliers: db.suppliers.length });
    }

    // أصناف شركة: بيفهم «أصناف شركة إيبيكو» و«ايبيكو» وبيتحمّل أخطاء التحويل
    if (p === '/api/company-items' && req.method === 'GET') {
      const term = cleanCompanyQuery(q.get('q'));
      if (!term) return send(res, 200, { supplier: null, suggestions: [], items: [] });
      const nterm = normalize(term);
      const itemsOf = (sup) => db.items
        .filter((i) => i.supplier_id === sup.id && i.active !== false)
        .map((i) => ({ id: i.id, code: i.code, name: i.name, unit: i.unit, price: i.price }))
        .sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'));
      let best = null, bestScore = 0;
      for (const sup of db.suppliers) {
        for (const cand of [sup.name, ...(sup.aliases || [])]) {
          const c = normalize(cand);
          if (!c) continue;
          let sc;
          if (c === nterm) sc = 1;
          else if (c.startsWith(nterm) || nterm.startsWith(c)) sc = 0.92;
          else if (nterm.length >= 3 && c.includes(nterm)) sc = 0.85;
          else sc = simRatio(nterm, c) * 0.9;
          if (sc > bestScore) { bestScore = sc; best = sup; }
        }
      }
      if (best && bestScore >= 0.62) {
        return send(res, 200, {
          supplier: { id: best.id, name: best.name },
          score: Math.round(bestScore * 100) / 100,
          items: itemsOf(best),
          suggestions: [],
        });
      }
      const suggestions = db.suppliers
        .map((sup) => {
          let sc = 0;
          for (const cand of [sup.name, ...(sup.aliases || [])]) sc = Math.max(sc, simRatio(nterm, normalize(cand)));
          return { sup, sc };
        })
        .filter((x) => x.sc >= 0.35)
        .sort((a, b) => b.sc - a.sc)
        .slice(0, 3)
        .map((x) => ({
          id: x.sup.id, name: x.sup.name, score: Math.round(x.sc * 100) / 100,
          count: db.items.filter((i) => i.supplier_id === x.sup.id && i.active !== false).length,
        }));
      return send(res, 200, { supplier: null, suggestions, items: [] });
    }

    /* ------------------------------ الصيدليات ----------------------------- */
    if (p === '/api/pharmacies' && req.method === 'GET') {
      const lat = parseFloat(q.get('lat'));
      const lng = parseFloat(q.get('lng'));
      const status = q.get('status') || 'approved';
      let list = db.pharmacies
        .filter((x) => x.status !== 'rejected')
        .filter((x) => (status === 'all' ? true : x.status === status))
        .filter((x) => canSeeClient(me, x));
      if (!isNaN(lat) && !isNaN(lng)) {
        list = list
          .map((x) => ({ ...x, distance_m: distanceM({ lat, lng }, x) }))
          .sort((a, b) => a.distance_m - b.distance_m);
      }
      // حالة التكويد لكل صيدلية (المندوب نفسه أو من الشركة)
      list = list.map((x) => {
        const ci = codingInfo(x.id, me.id);
        const cs = classStatus(x);
        return {
          ...x, coded: ci.coded, coded_by_me: ci.mine, coded_by_company: ci.by_company,
          class: cs.class, class_target: cs.class_target, visits_month: cs.visits_month,
          remaining: cs.remaining, interval_days: cs.interval_days, overdue: cs.overdue,
          days_since: cs.days_since,
        };
      });
      return send(res, 200, { pharmacies: list, geofence_m: geofenceM() });
    }

    if (p === '/api/pharmacies' && req.method === 'POST') {
      const b = await readBody(req);
      const name = String(b.name || '').trim();
      const lat = parseFloat(b.lat);
      const lng = parseFloat(b.lng);
      const terms = clientTermsOf((db.companies || []).find((c) => c.id === me.company_id));
      if (!name) return send(res, 400, { error: 'اسم ' + terms.singular + ' مطلوب' });
      if (isNaN(lat) || isNaN(lng)) return send(res, 400, { error: 'حدد مكان ' + terms.singular + ' على الخريطة' });
      if (!CLIENT_TYPES.some((t) => t.code === b.type)) return send(res, 400, { error: 'اختار نوع العميل' });
      if (!String(b.contact_name || '').trim()) return send(res, 400, { error: 'اسم المسئول مطلوب' });
      const phoneChk = normPhone(b.phone);
      if (!phoneChk) return send(res, 400, { error: 'رقم التليفون مطلوب' });
      const typeCode = b.type;
      const cls = ['A', 'B', 'C'].includes(String(b.class || '').toUpperCase()) ? String(b.class).toUpperCase() : 'C';
      const phone = normPhone(b.phone);
      if (phone && (phone.length < 8 || phone.length > 15)) return send(res, 400, { error: 'رقم التليفون مش صح' });
      const ph = {
        id: id('ph'), name, lat, lng, address: String(b.address || '').trim(),
        company_id: me.company_id || null,
        type: typeCode, class: cls,
        contact_name: String(b.contact_name || '').trim(), phone,
        status: 'pending', photo: savePhoto(b.photo, 'ph'),
        created_by: me.id, created_at: now(),
      };
      db.pharmacies.push(ph);
      saveDb();
      if (!ph.address) await ensureAddress(ph);
      return send(res, 200, { pharmacy: ph });
    }

    /* ------------------------------- الزيارات ------------------------------ */
    if (p === '/api/visits' && req.method === 'GET') {
      const today = dateKey();
      const list = db.visits
        .filter((v) => (q.get('all') === '1' ? true : dateKey(new Date(v.created_at)) === today))
        .filter((v) => (isAdmin(me) ? canSeeRep(me, v.rep_id) : v.rep_id === me.id))
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .map(publicVisit);
      return send(res, 200, { visits: list, date: today });
    }

    if (p === '/api/visits' && req.method === 'POST') {
      const b = await readBody(req);
      const lat = parseFloat(b.lat);
      const lng = parseFloat(b.lng);
      if (isNaN(lat) || isNaN(lng)) return send(res, 400, { error: 'الموقع غير متاح، فعّل GPS وحاول تاني' });
      let ph = b.pharmacy_id ? db.pharmacies.find((x) => x.id === b.pharmacy_id) : null;
      // اسم جديد مش في القايمة → بنضيفه كصيدلية «بانتظار الاعتماد»
      const newName = String(b.pharmacy_name || '').trim();
      if (!ph && newName) {
        const existing = db.pharmacies.find((x) => x.name.trim() === newName);
        if (existing) {
          ph = existing;
        } else {
          ph = {
            id: id('ph'), name: newName, lat, lng,
            address: String(b.address || '').trim(), area: areaAt({ lat, lng }),
            type: CLIENT_TYPES.some((t) => t.code === b.type) ? b.type : 'pharmacy',
            class: ['A', 'B', 'C'].includes(String(b.class || '').toUpperCase()) ? String(b.class).toUpperCase() : 'C',
            contact_name: String(b.contact_name || '').trim(), phone: normPhone(b.phone),
            status: 'pending', photo: savePhoto(b.photo, 'ph'),
            created_by: me.id, created_at: now(),
          };
          db.pharmacies.push(ph);
          if (!ph.address) await ensureAddress(ph);
        }
      }
      if (!ph && b.lat && b.lng) {
        // لو مفيش صيدلية مختارة، خد أقرب صيدلية معتمدة جوه 100 متر
        const ev = evaluateGeofence(me.id, { lat, lng }, false);
        if (ev.nearest && ev.distance_m <= geofenceM()) ph = ev.nearest;
      }
      // التكويد بقى اقتراح/تنبيه مش شرط: الزيارة بتتسجل حتى لو العميل مش متكوّد.
      const needsCoding = !!(ph && !isCodedFor(ph.id, me.id));
      // شرط الموقع: الزيارة متتسجلش من بره نطاق العميل
      if (ph) {
        const dist = distanceM({ lat, lng }, ph);
        if (dist > geofenceM()) {
          return send(res, 409, {
            error: 'انت بعيد عن العميل ' + dist + ' متر — مينفعش تسجل زيارة من بره النطاق (' + geofenceM() + ' متر)',
            code: 'out_of_range',
            distance_m: dist,
            geofence_m: geofenceM(),
            pharmacy: { id: ph.id, name: ph.name, lat: ph.lat, lng: ph.lng },
          });
        }
      }
      // سبب عدم الطلب (اختياري، لكن لو اتبعت لازم يكون من القايمة)
      const reasonCode = String(b.no_order_reason || '').trim();
      if (reasonCode && !VISIT_REASON_CODES.includes(reasonCode)) {
        return send(res, 400, { error: 'سبب عدم الطلب مش معروف' });
      }
      const v = addVisit(me.id, {
        pharmacy: ph, lat, lng, photo: savePhoto(b.photo, 'v'), note: b.note, source: b.source,
        no_order_reason: reasonCode || null, no_order_note: String(b.no_order_note || '').trim() || null,
      });
      if (b.suggestion_id) {
        const s = db.suggestions.find((x) => x.id === b.suggestion_id);
        if (s) { s.status = 'confirmed'; saveDb(); }
      }
      return send(res, 200, { visit: publicVisit(v) });
    }

    /* ------------------------------- التكويد ------------------------------- */
    if (p === '/api/codings' && req.method === 'GET') {
      const phId = q.get('pharmacy_id') || '';
      let list = (db.codings || []).filter((c) => c.status !== 'cancelled');
      if (phId) list = list.filter((c) => c.pharmacy_id === phId);
      if (!isAdmin(me)) list = list.filter((c) => c.rep_id === me.id || c.by_company);
      return send(res, 200, {
        codings: list.map((c) => ({
          id: c.id, pharmacy_id: c.pharmacy_id, pharmacy_name: c.pharmacy_name,
          rep_name: c.rep_name, by_company: !!c.by_company, date: dateKey(new Date(c.created_at)),
          time: timeLabel(c.created_at), photo: c.photo || null, note: c.note || '',
        })),
      });
    }

    if (p === '/api/codings' && req.method === 'POST') {
      const b = await readBody(req);
      const ph = b.pharmacy_id ? db.pharmacies.find((x) => x.id === b.pharmacy_id) : null;
      if (!ph) return send(res, 400, { error: 'اختار العميل الأول' });
      const byCompany = isAdmin(me) || b.by_company === true;
      const c = {
        id: id('cd'), pharmacy_id: ph.id, pharmacy_name: ph.name,
        rep_id: me.id, rep_name: me.name, by_company: byCompany,
        photo: savePhoto(b.photo, 'cd'), note: String(b.note || '').trim(),
        status: 'active', created_at: now(),
      };
      db.codings.push(c);
      // لو الصيدلية كانت بانتظار الاعتماد، التكويد بيعتمدها
      if (ph.status === 'pending') ph.status = 'approved';
      saveDb();
      return send(res, 200, { coding: { id: c.id, pharmacy_id: c.pharmacy_id, by_company: c.by_company } });
    }

    const cdCancel = /^\/api\/codings\/([\w]+)$/.exec(p);
    if (cdCancel && req.method === 'DELETE') {
      const c = (db.codings || []).find((x) => x.id === cdCancel[1]);
      if (!c) return send(res, 404, { error: 'التكويد مش موجود' });
      if (!isAdmin(me) && c.rep_id !== me.id) return send(res, 403, { error: 'التكويد ده مش بتاعك' });
      c.status = 'cancelled';
      c.cancelled_at = now();
      saveDb();
      return send(res, 200, { ok: true });
    }

    /* -------------------- طلبات تعديل موقع العميل -------------------- */
    if (p === '/api/location-requests' && req.method === 'GET') {
      let list = (db.location_requests || []).slice();
      if (!isAdmin(me)) {
        list = list.filter((r) => r.rep_id === me.id);
      } else if (!isSuper(me)) {
        const mineBranches = branchesOf(me);
        list = list.filter((r) => {
          const ph = db.pharmacies.find((x) => x.id === r.pharmacy_id);
          const rep = (db.users || []).find((u) => u.id === r.rep_id);
          return (ph && mineBranches.includes(ph.area)) || (rep && sameBranch(me, rep));
        });
      }
      const st = String(q.get('status') || '').trim();
      if (st) list = list.filter((r) => r.status === st);
      list.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      return send(res, 200, {
        requests: list.map(publicLocRequest),
        count: list.length,
        pending: (db.location_requests || []).filter((r) => r.status === 'pending').length,
      });
    }

    if (p === '/api/location-requests' && req.method === 'POST') {
      const b = await readBody(req);
      const ph = b.pharmacy_id ? db.pharmacies.find((x) => x.id === b.pharmacy_id) : null;
      if (!ph) return send(res, 400, { error: 'اختار العميل الأول' });
      const lat = parseFloat(b.lat);
      const lng = parseFloat(b.lng);
      if (isNaN(lat) || isNaN(lng)) return send(res, 400, { error: 'الموقع مش متاح، فعّل GPS وحاول تاني' });
      const dup = (db.location_requests || []).find(
        (r) => r.pharmacy_id === ph.id && r.rep_id === me.id && r.status === 'pending'
      );
      if (dup) return send(res, 409, { error: 'فيه طلب تعديل للعميل ده مرفوع ومستني موافقة المدير', code: 'duplicate' });
      const r = {
        id: id('lr'), pharmacy_id: ph.id, pharmacy_name: ph.name,
        rep_id: me.id, rep_name: me.name,
        old_lat: ph.lat, old_lng: ph.lng, lat, lng,
        moved_m: distanceM({ lat, lng }, ph),
        note: String(b.note || '').trim(),
        status: 'pending', created_at: now(),
      };
      db.location_requests.push(r);
      saveDb();
      return send(res, 200, { request: publicLocRequest(r) });
    }

    const lrM = /^\/api\/location-requests\/([\w]+)\/(approve|reject)$/.exec(p);
    if (lrM && req.method === 'POST') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الموافقة على تعديل الموقع لمسئول الشركة بس' });
      const r = (db.location_requests || []).find((x) => x.id === lrM[1]);
      if (!r) return send(res, 404, { error: 'الطلب مش موجود' });
      if (r.status !== 'pending') return send(res, 409, { error: 'الطلب ده اتحسم قبل كده' });
      if (lrM[2] === 'reject') {
        r.status = 'rejected'; r.decided_at = now(); r.decided_by = me.name;
        saveDb();
        return send(res, 200, { ok: true, status: 'rejected' });
      }
      const ph = db.pharmacies.find((x) => x.id === r.pharmacy_id);
      if (!ph) return send(res, 404, { error: 'العميل مش موجود' });
      ph.location_history = (ph.location_history || []).concat([{ lat: ph.lat, lng: ph.lng, at: now(), by: me.name }]);
      ph.lat = r.lat; ph.lng = r.lng;
      ph.location_updated_at = now(); ph.location_updated_by = me.name;
      r.status = 'approved'; r.decided_at = now(); r.decided_by = me.name;
      saveDb();
      return send(res, 200, { ok: true, status: 'approved', pharmacy: { id: ph.id, name: ph.name, lat: ph.lat, lng: ph.lng } });
    }

    /* -------------------------------- الشيفت ------------------------------- */
    if (p === '/api/shift/start' && req.method === 'POST') {
      // بدء شيفت صريح من التطبيق — قبل كده الشيفت كان بيفتح لوحده بأول زيارة
      // والمشوار من البيت لأول عميل كان بيضيع.
      const s = shiftOf(me.id);
      const today = dateKey();
      const alreadyToday = !!(s.active && s.started_at && dateKey(new Date(s.started_at)) === today);
      if (!alreadyToday) {
        s.active = true;
        s.started_at = now();
        s.ended_at = null;
        s.auto_closed = false;
        s.auto_closed_at = null;
        s.started_from = 'app';
        db.shifts[me.id] = s;
        saveDb();
      }
      return send(res, 200, {
        shift: s,
        already: alreadyToday,
        interval_min: settings().track_interval_min,
        auto_close_hour: shiftAutoCloseHour(),
      });
    }
    if (p === '/api/shift/stop' && req.method === 'POST') {
      const s = shiftOf(me.id);
      s.active = false; s.ended_at = now(); s.stopped_from = 'app';
      db.shifts[me.id] = s; saveDb();
      return send(res, 200, {
        shift: s,
        interval_min: settings().track_interval_min,
        auto_close_hour: shiftAutoCloseHour(),
      });
    }
    if (p === '/api/shift/state' && req.method === 'GET') {
      const s = shiftOf(me.id);
      const today = dateKey();
      const pointsToday = (await TRACK.day(today)).filter((x) => x.rep_id === me.id).length;
      return send(res, 200, {
        shift: s,
        interval_min: settings().track_interval_min,
        auto_close_hour: shiftAutoCloseHour(),
        points_today: pointsToday,
        today,
      });
    }

    /* -------------------------- تحديث الموقع (ping) ------------------------- */
    if (p === '/api/ping' && req.method === 'POST') {
      const b = await readBody(req);
      const lat = parseFloat(b.lat);
      const lng = parseFloat(b.lng);
      if (isNaN(lat) || isNaN(lng)) return send(res, 400, { error: 'إحداثيات غير صالحة' });
      const s = shiftOf(me.id);
      s.last_lat = lat; s.last_lng = lng; s.last_seen = now();
      s.last_accuracy = b.accuracy != null ? Math.round(b.accuracy) : null;
      db.shifts[me.id] = s;
      const ev = evaluateGeofence(me.id, { lat, lng }, !!s.active);
      saveDb();
      return send(res, 200, {
        shift: s,
        nearest: ev.nearest ? { id: ev.nearest.id, name: ev.nearest.name, distance_m: ev.distance_m } : null,
        suggestion: ev.suggestion,
        geofence_m: geofenceM(),
      });
    }

    /* --------------------- وصول المندوب لعميل (للإشعار) --------------------- */
    // الخدمة في الـAPK بتنده ده مع قراءات الموقع، وبتقرر لوحدها لو هتنبّه
    // المندوب. قراءة بس: مابيعملش مرشح ولا زيارة.
    if (p === '/api/arrivals' && req.method === 'GET') {
      const lat = parseFloat(q.get('lat'));
      const lng = parseFloat(q.get('lng'));
      if (!isFinite(lat) || !isFinite(lng)) return send(res, 400, { error: 'إحداثيات غير صالحة' });
      const radius = geofenceM();
      const today = dateKey();
      const sh = shiftOf(me.id);
      const near = db.pharmacies
        .filter((ph) => ph.status === 'approved' && ph.lat != null && ph.lng != null)
        .map((ph) => {
          const visitsToday = db.visits.filter(
            (v) => v.rep_id === me.id && v.pharmacy_id === ph.id && dateKey(new Date(v.created_at)) === today
          );
          const lastVisit = db.visits
            .filter((v) => v.rep_id === me.id && v.pharmacy_id === ph.id)
            .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
          return {
            id: ph.id,
            name: ph.name,
            area: ph.area || '',
            lat: ph.lat,
            lng: ph.lng,
            distance_m: distanceM({ lat, lng }, ph),
            coded: isCodedFor(ph.id, me.id),
            visited_today: visitsToday.length > 0,
            visits_today: visitsToday.length,
            last_visit_at: lastVisit ? lastVisit.created_at : null,
          };
        })
        .filter((ph) => ph.distance_m <= radius)
        .sort((a, b) => a.distance_m - b.distance_m)
        .slice(0, 3);
      return send(res, 200, {
        geofence_m: radius,
        shift_active: !!sh.active,
        repeat_hours: Number(settings().arrival_repeat_hours) || 4,
        overlay: settings().arrival_overlay === true,
        server_time: now(),
        near,
      });
    }

    if (p === '/api/suggestions' && req.method === 'GET') {
      const list = db.suggestions.filter(
        (s) => s.rep_id === me.id && s.status === 'open' &&
          Date.now() - new Date(s.created_at).getTime() < 15 * 60 * 1000
      );
      return send(res, 200, { suggestions: list });
    }

    const sm = /^\/api\/suggestions\/([\w]+)\/(confirm|dismiss)$/.exec(p);
    if (sm && req.method === 'POST') {
      const s = db.suggestions.find((x) => x.id === sm[1] && x.rep_id === me.id);
      if (!s) return send(res, 404, { error: 'المرشح مش موجود' });
      if (sm[2] === 'dismiss') { s.status = 'dismissed'; saveDb(); return send(res, 200, { ok: true }); }
      const ph = db.pharmacies.find((x) => x.id === s.pharmacy_id);
      const b = await readBody(req);
      const sh = shiftOf(me.id);
      const v = addVisit(me.id, {
        pharmacy: ph, lat: sh.last_lat, lng: sh.last_lng,
        photo: savePhoto(b.photo, 'v'), note: b.note || 'زيارة مؤكدة من تتبع الموقع', source: 'geofence',
      });
      s.status = 'confirmed'; saveDb();
      return send(res, 200, { visit: publicVisit(v) });
    }

    /* --------------------------------- الأدمن ------------------------------ */
    // خريطة الزيارات في فترة: المدير يشوف فرعه، المدير العام يشوف الكل
    /* تحقق صلاحيات التابات على السيرفر — مش إخفاء في الواجهة بس */
    if (me && isAdmin(me) && !isOwner(me)) {
      const tabKey = tabKeyForPath(p);
      if (tabKey) {
        const perms = tabPermsOf(me, db);
        const allowed = tabKey === 'users' ? (perms.users || perms.team) : perms[tabKey];
        if (!allowed) return send(res, 403, { error: 'التاب ده مش مفعّل لشركتك — كلّم صاحب البرنامج', tab: tabKey });
      }
    }

    if (p === '/api/admin/visits-map' && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الصفحة دي لمسئول الشركة بس' });
      const q = new URL(req.url, 'http://x').searchParams;
      const fromS = q.get('from');
      const toS = q.get('to');
      const fromT = fromS ? new Date(fromS + 'T00:00:00') : new Date(Date.now() - 29 * 864e5);
      const toT = toS ? new Date(toS + 'T23:59:59') : new Date();
      const inRange = (t) => { const d = new Date(t); return d >= fromT && d <= toT; };
      const reps = (db.users || []).filter((u) => u.role === 'rep' && (isSuper(me) || sameBranch(me, u)));
      const repIds = new Set(reps.map((u) => u.id));
      const repName = new Map(reps.map((u) => [u.id, u.name]));
      const visits = (db.visits || []).filter((v) => repIds.has(v.rep_id) && inRange(v.created_at));
      const perPh = new Map();
      const extra = [];
      for (const v of visits) {
        if (v.pharmacy_id) perPh.set(v.pharmacy_id, (perPh.get(v.pharmacy_id) || 0) + 1);
        else extra.push({ id: v.id, name: v.pharmacy_name || 'عميل غير مسجلة', lat: v.lat, lng: v.lng, area: '', visits: 1, rep_name: repName.get(v.rep_id) || '' });
      }
      const areas = new Map();
      const points = [];
      for (const ph of db.pharmacies || []) {
        const ar = ph.area || 'بدون منطقة';
        if (!isSuper(me) && !sameBranch(me, { branches: [ar], area: ar })) continue;
        const n = perPh.get(ph.id) || 0;
        const a = areas.get(ar) || { area: ar, visits: 0, clients: 0, clients_without: 0 };
        a.visits += n; a.clients += n ? 1 : 0; a.clients_without += n ? 0 : 1;
        areas.set(ar, a);
        points.push({ id: ph.id, name: ph.name, area: ar, lat: ph.lat, lng: ph.lng, visits: n });
      }
      const repStats = reps.map((u) => ({
        id: u.id, name: u.name,
        visits: visits.filter((v) => v.rep_id === u.id).length,
        clients: new Set(visits.filter((v) => v.rep_id === u.id).map((v) => v.pharmacy_id || v.pharmacy_name)).size,
      }));
      return send(res, 200, {
        from: fromT.toISOString().slice(0, 10),
        to: toT.toISOString().slice(0, 10),
        totals: {
          visits: visits.length,
          clients: new Set(visits.map((v) => v.pharmacy_id || v.pharmacy_name)).size,
          clients_without: [...areas.values()].reduce((s2, a) => s2 + a.clients_without, 0),
          areas: areas.size,
        },
        areas: [...areas.values()].sort((a, b) => b.visits - a.visits),
        points,
        extra_points: extra,
        reps: repStats,
      });
    }

    /* ------------------------- داشبورد تفاعلية ------------------------- */
    if (p === '/api/admin/dashboard' && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الصفحة دي لمسئول الشركة بس' });
      const range = String(q.get('range') || 'today');
      const days = range === 'month' ? 30 : range === 'week' ? 7 : 1;
      const since = Date.now() - days * 86400000;
      const inScope = (repId) => {
        const u = (db.users || []).find((x) => x.id === repId);
        if (!u) return false;
        return isSuper(me) ? true : sameBranch(me, u);
      };
      const visits = (db.visits || []).filter((v) => new Date(v.created_at).getTime() >= since && inScope(v.rep_id));
      const orders = (db.orders || []).filter((o) => new Date(o.created_at).getTime() >= since && inScope(o.rep_id));
      const sent = orders.filter((o) => o.status === 'sent');
      const orderValue = (o) => {
        if (o.totals && o.totals.total != null) return Number(o.totals.total) || 0;
        return (o.items || []).reduce((t, l) => t + (Number(l.price) || 0) * (Number(l.qty) || 0), 0);
      };
      const value = sent.reduce((sum, o) => sum + orderValue(o), 0);
      const noOrder = visits.filter((v) => !orders.some((o) => o.visit_id === v.id));
      const reps = (db.users || []).filter((u) => u.role === 'rep' && (isSuper(me) || sameBranch(me, u)));
      const onShift = reps.filter((u) => shiftOf(u.id).active);
      const pendingClients = db.pharmacies.filter((ph) => ph.status === 'pending'
        && (isSuper(me) || branchesOf(me).includes(ph.area) || branchesOf(me).includes(ph.created_by ? ((db.users.find((u) => u.id === ph.created_by) || {}).area || '') : '')));

      // سلسلة آخر ٧ أيام (أو ٣٠) للرسم
      const buckets = [];
      const n = range === 'month' ? 30 : 7;
      for (let i = n - 1; i >= 0; i--) {
        const d = new Date(Date.now() - i * 86400000);
        const k = dateKey(d);
        buckets.push({
          date: k,
          label: new Intl.DateTimeFormat('ar-EG', { timeZone: TZ, day: '2-digit', month: '2-digit' }).format(d),
          visits: (db.visits || []).filter((v) => dateKey(new Date(v.created_at)) === k && inScope(v.rep_id)).length,
          orders: (db.orders || []).filter((o) => dateKey(new Date(o.created_at)) === k && inScope(o.rep_id) && o.status === 'sent').length,
        });
      }

      const byRep = reps.map((u) => {
        const v = visits.filter((x) => x.rep_id === u.id).length;
        const o = sent.filter((x) => x.rep_id === u.id);
        return {
          id: u.id, name: u.name, area: branchesOf(u)[0] || '—',
          visits: v, orders: o.length,
          value: Math.round(o.reduce((s2, x) => s2 + orderValue(x), 0)),
          on_shift: shiftOf(u.id).active,
          last_seen: shiftOf(u.id).last_seen || null,
        };
      }).sort((a, b) => b.visits - a.visits);

      const branchNames = [...new Set(reps.flatMap((u) => branchesOf(u)))];
      const byBranch = branchNames.map((b) => {
        const ids = reps.filter((u) => branchesOf(u).includes(b)).map((u) => u.id);
        const v = visits.filter((x) => ids.includes(x.rep_id)).length;
        const o = sent.filter((x) => ids.includes(x.rep_id));
        return {
          name: b, reps: ids.length, visits: v, orders: o.length,
          value: Math.round(o.reduce((s2, x) => s2 + orderValue(x), 0)),
        };
      }).sort((a, b) => b.visits - a.visits);

      const reasonCounts = {};
      for (const v of noOrder) if (v.no_order_reason) reasonCounts[v.no_order_reason] = (reasonCounts[v.no_order_reason] || 0) + 1;
      const topReasons = Object.entries(reasonCounts)
        .map(([code, count]) => ({ code, label: reasonLabel(code), count }))
        .sort((a, b) => b.count - a.count).slice(0, 3);

      // توزيع الزيارات على نوع العميل (للدونات)
      const typeCounts = {};
      for (const v of visits) {
        const ph = db.pharmacies.find((x) => x.id === v.pharmacy_id);
        const t = (ph && ph.type) || 'pharmacy';
        typeCounts[t] = (typeCounts[t] || 0) + 1;
      }
      const byType = CLIENT_TYPES.map((t) => ({ code: t.code, label: t.label, count: typeCounts[t.code] || 0 }));

      // أعلى العملاء بالقيمة
      const clientValue = {};
      for (const o of sent) {
        const k = o.pharmacy_id || '—';
        clientValue[k] = (clientValue[k] || 0) + orderValue(o);
      }
      const topClients = Object.entries(clientValue)
        .map(([id, val]) => ({ name: (db.pharmacies.find((p2) => p2.id === id) || {}).name || 'عميل محذوف', value: Math.round(val) }))
        .sort((a, b) => b.value - a.value).slice(0, 6);

      const allReasons = NO_ORDER_REASONS
        .map((r) => ({ code: r.code, label: r.label, count: noOrder.filter((v) => v.no_order_reason === r.code).length }))
        .filter((r) => r.count > 0 || r.code !== 'competitor');

      const lastVisit = (db.visits || []).filter((v) => inScope(v.rep_id))
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0] || null;

      return send(res, 200, {
        range, days,
        kpis: {
          visits: visits.length,
          orders: sent.length,
          value: Math.round(value),
          no_order: noOrder.length,
          pending_clients: pendingClients.length,
          stale: staleCustomers(settings().stale_days || 7, {
            branch: null, branches: isSuper(me) ? null : branchesOf(me),
          }).length,
          reps_total: reps.length,
          reps_on_shift: onShift.length,
          active_reps: byRep.filter((r) => r.visits > 0).length,
        },
        series: buckets,
        by_rep: byRep,
        by_branch: byBranch,
        by_type: byType,
        top_clients: topClients,
        all_reasons: allReasons,
        top_reasons: topReasons,
        last_visit: lastVisit ? {
          at: lastVisit.created_at, pharmacy: lastVisit.pharmacy_name,
          rep: (db.users.find((u) => u.id === lastVisit.rep_id) || {}).name || '—',
          label: dateKey(new Date(lastVisit.created_at)) + ' · ' + timeLabel(lastVisit.created_at),
        } : null,
      });
    }

    if (p === '/api/admin/summary' && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الصفحة دي لمسئول الشركة بس' });
      const scopeReps = repIdsInScope(me);
      const reps = db.users.filter((u) => u.role === 'rep' && (scopeReps === null || scopeReps.has(u.id))).map((u) => {
        const s = shiftOf(u.id);
        const visitsToday = db.visits.filter(
          (v) => v.rep_id === u.id && dateKey(new Date(v.created_at)) === dateKey()
        ).length;
        return {
          id: u.id, name: u.name, area: u.area,
          shift_active: !!s.active, started_at: s.started_at,
          last_lat: s.last_lat, last_lng: s.last_lng, last_seen: s.last_seen,
          last_seen_label: s.last_seen ? timeLabel(s.last_seen) : null,
          visits_today: visitsToday,
          orders_today: (db.orders || []).filter(
            (o) => o.rep_id === u.id && o.status === 'sent' && dateKey(new Date(o.created_at)) === dateKey()
          ).length,
        };
      });
      const sentToday = (db.orders || []).filter(
        (o) => o.status === 'sent' && dateKey(new Date(o.created_at)) === dateKey()
      );
      const allVisits = (db.visits || []).slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      const lastVisit = allVisits[0] || null;
      return send(res, 200, {
        last_visit: lastVisit ? {
          id: lastVisit.id, at: lastVisit.created_at,
          rep_id: lastVisit.rep_id,
          rep_name: ((db.users || []).find((u) => u.id === lastVisit.rep_id) || {}).name || '',
          pharmacy_name: lastVisit.pharmacy_name || '',
        } : null,
        reps,
        orders_stats: {
          sent_today: sentToday.length,
          value_today: money(sentToday.reduce((s, o) => s + (orderTotals(o).total || 0), 0)),
          pending: (db.orders || []).filter((o) => o.status !== 'sent').length,
        },
        visits: db.visits
          .filter((v) => dateKey(new Date(v.created_at)) === dateKey())
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
          .map(publicVisit),
        pending: db.pharmacies.filter((x) => x.status === 'pending'),
        pharmacies: db.pharmacies,
        geofence_m: geofenceM(),
      });
    }

    const am = /^\/api\/admin\/pharmacies\/([\w]+)\/(approve|reject)$/.exec(p);
    if (am && req.method === 'POST') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الصفحة دي لمسئول الشركة بس' });
      const ph = db.pharmacies.find((x) => x.id === am[1]);
      if (!ph) return send(res, 404, { error: 'العميل مش موجود' });
      ph.status = am[2] === 'approve' ? 'approved' : 'rejected';
      ph.reviewed_at = now();
      saveDb();
      return send(res, 200, { pharmacy: ph });
    }

    /* ------------------------------- الكتالوج ------------------------------ */
    /* ------- مسح بيانات العملاء (العملاء + الزيارات + الطلبات) — لمسئول الشركة ------- */
    if (p === '/api/admin/purge-clients' && req.method === 'POST') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الصفحة دي لمسئول الشركة بس' });
      const before = {
        pharmacies: (db.pharmacies || []).length,
        visits: (db.visits || []).length,
        orders: (db.orders || []).length,
        deals: (db.deals || []).length,
        location_requests: (db.location_requests || []).length,
        aliases: (db.aliases || []).length,
        suggestions: (db.suggestions || []).length,
      };
      db.pharmacies = [];
      db.visits = [];
      db.orders = [];
      db.deals = [];
      db.location_requests = [];
      db.aliases = [];
      db.suggestions = [];
      saveDb();
      return send(res, 200, {
        ok: true, before,
        after: {
          pharmacies: (db.pharmacies || []).length, visits: (db.visits || []).length,
          orders: (db.orders || []).length, deals: (db.deals || []).length,
        },
      });
    }

    /* ------- مسح أصناف الكتالوج (كلها أو شركة معينة) — لمسئول الشركة ------- */
    if (p === '/api/items/purge' && req.method === 'POST') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الصفحة دي لمسئول الشركة بس' });
      const b = await readBody(req);
      const term = normalize(String(b.supplier || ''));
      const before = (db.items || []).length;
      if (b.all === true) {
        db.items = [];
        db.suppliers = [];
      } else if (term) {
        const supIds = (db.suppliers || [])
          .filter((s) => normalize(s.name).includes(term) || (s.aliases || []).some((a) => normalize(a).includes(term)))
          .map((s) => s.id);
        db.items = (db.items || []).filter(
          (it) => !(supIds.includes(it.supplier_id) || normalize(it.name).includes(term) || normalize(it.code).includes(term))
        );
        db.suppliers = (db.suppliers || []).filter((s) => !supIds.includes(s.id));
      } else {
        return send(res, 400, { error: 'حدد الشركة أو all=true' });
      }
      saveDb();
      return send(res, 200, { ok: true, before, removed: before - (db.items || []).length, left: (db.items || []).length, suppliers_left: (db.suppliers || []).length });
    }

    if (p === '/api/items' && req.method === 'GET') {
      const raw = String(q.get('q') || '').trim();
      const term = normalizeAr(raw);
      const plain = raw.toLowerCase();
      const limit = Math.min(Number(q.get('limit')) || 20, 500);
      let list = (db.items || []).filter((x) => x.active !== false);
      if (term) {
        list = list.filter(
          (x) => normalizeAr(x.name).includes(term) || normalizeAr(x.code).includes(term) || String(x.name || '').toLowerCase().includes(plain)
        );
      }
      return send(res, 200, { items: withSupplier(list.slice(0, limit)), total: (db.items || []).length });
    }

    if (p === '/api/items/all' && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الصفحة دي لمسئول الشركة بس' });
      return send(res, 200, { items: withSupplier(db.items || []), count: (db.items || []).length });
    }

    // كتالوج كامل للمندوب يتخزن على الموبايل ويشتغل أوفلاين
    if (p === '/api/items/offline' && req.method === 'GET') {
      const items = withSupplier((db.items || []).filter((x) => x.active !== false))
        .map((i) => ({ id: i.id, code: i.code, name: i.name, unit: i.unit, price: i.price, supplier_name: i.supplier_name }));
      return send(res, 200, { items, count: items.length, generated_at: new Date().toISOString() });
    }

    if (p === '/api/items/template.csv' && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الصفحة دي لمسئول الشركة بس' });
      const csv = '\uFEFF' + [
        'كود,اسم الصنف,الوحدة,السعر',
        'AUG625,أوجمنتين 625 مجم,علبة 14 قرص,210',
        'PAN500,بنادول إكسترا,علبة 24 قرص,45',
        'NEBAMP,أمبول جلسات تنفس,أمبول,',
      ].join('\r\n');
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="items-template.csv"; filename*=UTF-8''${encodeURIComponent('نموذج-الكتالوج.csv')}`,
      });
      return res.end(csv);
    }

    if (p === '/api/items/import' && req.method === 'POST') {
      if (!isAdmin(me)) return send(res, 403, { error: 'استيراد الكتالوج لمسئول الشركة بس' });
      const b = await readBody(req, 20 * 1024 * 1024);
      let parsed;
      try {
        if (b.base64) {
          const buf = Buffer.from(String(b.base64), 'base64');
          parsed = parseCatalogFile(buf, String(b.filename || ''));
        } else if (b.csv) {
          parsed = parseCatalogFile(Buffer.from(String(b.csv), 'utf8'), 'paste.csv');
        } else {
          return send(res, 400, { error: 'مفيش ملف ولا نص' });
        }
      } catch (e) {
        return send(res, 400, { error: 'مش قادر أقرا الملف: ' + e.message });
      }
      if (!parsed.items.length) return send(res, 400, { error: 'مفيش أصناف مقروءة — تأكد إن فيه عمود اسم' });
      const keepZero = b.keep_zero === true; // لو العميل عايز الصنف بسعر صفر يتحفظ صفر مش فاضي
      let added = 0;
      let updated = 0;
      for (const it of parsed.items) {
        const match = it.code
          ? (db.items || []).find((x) => String(x.code).toLowerCase() === it.code.toLowerCase())
          : (db.items || []).find((x) => x.name === it.name);
        if (match) {
          match.name = it.name;
          match.unit = it.unit || match.unit;
          match.price = it.price != null ? it.price : (keepZero && it.price_zero ? 0 : match.price);
          match.price_retail = it.price_retail != null ? it.price_retail : match.price_retail;
          match.price_multi = !!it.price_multi;
          match.code = it.code || match.code;
          match.active = true;
          updated++;
        } else {
          db.items.push({
            id: id('it'), code: it.code, name: it.name, unit: it.unit,
            price: it.price != null ? it.price : (keepZero && it.price_zero ? 0 : null),
            price_retail: it.price_retail != null ? it.price_retail : null,
            price_multi: !!it.price_multi,
            active: true, created_at: now(), source: 'import',
          });
          added++;
        }
      }
      saveDb();
      return send(res, 200, { added, updated, skipped: parsed.skipped, total: db.items.length });
    }

    if (p === '/api/items' && req.method === 'POST') {
      if (!isAdmin(me)) return send(res, 403, { error: 'إضافة أصناف لمسئول الشركة بس' });
      const b = await readBody(req);
      const name = String(b.name || '').trim();
      if (!name) return send(res, 400, { error: 'اسم الصنف مطلوب' });
      const code = String(b.code || '').trim();
      if (code && (db.items || []).some((x) => String(x.code).toLowerCase() === code.toLowerCase())) {
        return send(res, 400, { error: 'الكود مستخدم لصنف تاني' });
      }
      const item = {
        id: id('it'), code, name, unit: String(b.unit || 'علبة').trim(),
        price: b.price === '' || b.price == null ? null : money(b.price),
        active: true, created_at: now(), source: 'manual',
      };
      db.items.push(item);
      saveDb();
      return send(res, 200, { item });
    }

    const im = /^\/api\/items\/([\w]+)$/.exec(p);
    if (im && req.method === 'DELETE') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الصفحة دي لمسئول الشركة بس' });
      const i = (db.items || []).findIndex((x) => x.id === im[1]);
      if (i < 0) return send(res, 404, { error: 'الصنف مش موجود' });
      db.items.splice(i, 1);
      saveDb();
      return send(res, 200, { ok: true });
    }

    /* ------------------------------- المرادفات ------------------------------- */
    if (p === '/api/aliases' && req.method === 'GET') {
      const list = (db.aliases || []).map((al) => {
        const it = (db.items || []).find((x) => x.id === al.item_id);
        return {
          id: al.id, typed: al.typed, item_id: al.item_id,
          code: it ? it.code : '', name: it ? it.name : '(صنف محذوف)',
          unit: it ? it.unit : '', created_at: al.created_at,
        };
      });
      return send(res, 200, { aliases: list.reverse() });
    }

    if (p === '/api/aliases' && req.method === 'POST') {
      const b = await readBody(req);
      const typed = String(b.typed || '').trim();
      const item = (db.items || []).find((x) => x.id === b.item_id);
      if (!typed) return send(res, 400, { error: 'اكتب الاسم اللي المندوب كتبه' });
      if (!item) return send(res, 404, { error: 'الصنف مش موجود' });
      db.aliases = db.aliases || [];
      const key = aliasKey(typed);
      const ex = db.aliases.find((al) => aliasKey(al.typed) === key);
      if (ex) {
        ex.item_id = item.id;
        ex.typed = typed;
        ex.created_at = now();
        saveDb();
        return send(res, 200, { alias: ex, updated: true });
      }
      const al = { id: id('al'), typed, item_id: item.id, created_at: now(), by: me.id };
      db.aliases.push(al);
      saveDb();
      return send(res, 201, { alias: al });
    }

    const alDel = p.match(/^\/api\/aliases\/([^/]+)$/);
    if (alDel && req.method === 'DELETE') {
      const i = (db.aliases || []).findIndex((x) => x.id === alDel[1]);
      if (i < 0) return send(res, 404, { error: 'المرادف مش موجود' });
      db.aliases.splice(i, 1);
      saveDb();
      return send(res, 200, { ok: true });
    }

    /* -------------------------------- الطلبات ------------------------------- */
    if (p === '/api/orders/parse' && req.method === 'POST') {
      const b = await readBody(req);
      const text = String(b.text || '').trim();
      if (!text) return send(res, 400, { error: 'اكتب أو املي الطلب الأول' });
      const lines = parseToLines(text, db.items || [], db.aliases || []);
      for (const l of lines) {
        const tag = l.in_catalog ? 'مطابقة' : 'مش في الكتالوج';
        if (!l.in_catalog || (l.match_score || 0) < 0.9) {
          console.log(`[match ${(l.match_score || 0).toFixed(3)}] ${tag} | كتب: "${l.typed}" | بقى: "${l.name}" ${l.code ? '(' + l.code + ')' : ''} | مندوب ${me.username}`);
        }
      }
      return send(res, 200, {
        lines,
        matched: lines.filter((l) => !l.needs_review).length,
        review: lines.filter((l) => l.needs_review).length,
      });
    }

    if (p === '/api/orders' && req.method === 'POST') {
      const b = await readBody(req);
      const items = cleanItems(b.items);
      if (!items.length) return send(res, 400, { error: 'ضيف صنف واحد على الأقل' });
      const ph = b.pharmacy_id ? db.pharmacies.find((x) => x.id === b.pharmacy_id) : null;
      if (!ph) return send(res, 400, { error: 'اختار العميل' });
      let visitId = null;
      if (b.visit_id) {
        const v = db.visits.find((x) => x.id === b.visit_id && x.rep_id === me.id);
        if (v) visitId = v.id;
      }
      if (!visitId) {
        const todayVisit = db.visits
          .filter((v) => v.rep_id === me.id && v.pharmacy_id === ph.id && dateKey(new Date(v.created_at)) === dateKey())
          .sort((a, b2) => new Date(b2.created_at) - new Date(a.created_at))[0];
        if (todayVisit) visitId = todayVisit.id;
      }
      const nextSeq = (db.orders || []).reduce((m, x) => Math.max(m, Number(x.seq) || 0), 0) + 1;
      const o = {
        id: id('o'), seq: nextSeq, rep_id: me.id, rep_name: me.name,
        pharmacy_id: ph.id, pharmacy_name: ph.name, visit_id: visitId,
        status: 'draft', note: String(b.note || '').trim(), items,
        offer_id: b.offer_id || null, offer_title: b.offer_title ? String(b.offer_title).slice(0, 120) : null,
        created_at: now(), updated_at: now(), sent_at: null,
      };
      db.orders.push(o);
      // أي صنف كان معلق لنفس الصيدلية واتطلب تاني → يتقفل
      let coveredNow = 0;
      for (const old of db.orders) {
        if (old.id === o.id || old.pharmacy_id !== o.pharmacy_id) continue;
        for (const line of old.items || []) {
          if (!line.fulfil || line.fulfil === 'ok' || line.covered) continue;
          const match = items.some((it) => (it.item_id && it.item_id === line.item_id) || (!it.item_id && it.name === line.name));
          if (match) {
            line.covered = true;
            line.covered_at = now();
            line.covered_by = 'أوردر جديد #' + (o.seq || '');
            for (const nt of db.notifications) if (nt.line_id === line.id) nt.covered = true;
            coveredNow++;
          }
        }
      }
      saveDb();
      return send(res, 200, { order: publicOrder(o), covered_pending: coveredNow });
    }

    if (p === '/api/orders' && req.method === 'GET') {
      const list = filterOrders(q, me);
      return send(res, 200, {
        orders: list.map(publicOrder),
        count: list.length,
        totals: list.reduce(
          (acc, o) => {
            const t = orderTotals(o);
            acc.orders++;
            acc.items += t.qty;
            acc.value += t.total || 0;
            return acc;
          },
          { orders: 0, items: 0, value: 0 }
        ),
      });
    }

    const om = /^\/api\/orders\/([\w]+)$/.exec(p);
    if (om && req.method === 'GET') {
      const o = db.orders.find((x) => x.id === om[1]);
      if (!o) return send(res, 404, { error: 'الطلب مش موجود' });
      if (!isAdmin(me) && o.rep_id !== me.id) return send(res, 403, { error: 'الطلب ده مش بتاعك' });
      if (isAdmin(me) && !isOwner(me) && !canSeeRep(me, o.rep_id)) return send(res, 403, { error: 'الطلب ده بره نطاقك' });
      return send(res, 200, { order: publicOrder(o) });
    }

    if (om && req.method === 'PATCH') {
      const o = db.orders.find((x) => x.id === om[1]);
      if (!o) return send(res, 404, { error: 'الطلب مش موجود' });
      if (!isAdmin(me) && o.rep_id !== me.id) return send(res, 403, { error: 'الطلب ده مش بتاعك' });
      if (isAdmin(me) && !isOwner(me) && !canSeeRep(me, o.rep_id)) return send(res, 403, { error: 'الطلب ده بره نطاقك' });
      if (o.status === 'sent') return send(res, 400, { error: 'الطلب اترسل خلاص — مينفعش يتعدل' });
      const b = await readBody(req);
      if (b.items) {
        const items = cleanItems(b.items);
        if (!items.length) return send(res, 400, { error: 'ضيف صنف واحد على الأقل' });
        o.items = items;
      }
      if (b.note != null) o.note = String(b.note).trim();
      if (b.status && ['draft', 'review'].includes(b.status)) o.status = b.status;
      o.updated_at = now();
      saveDb();
      return send(res, 200, { order: publicOrder(o) });
    }

    // تعديل كمية صنف أو مسحه من غير ما نلمس أسعار باقي الأصناف
    const lineM = /^\/api\/orders\/([\w]+)\/line$/.exec(p);
    if (lineM && req.method === 'PATCH') {
      const o = db.orders.find((x) => x.id === lineM[1]);
      if (!o) return send(res, 404, { error: 'الطلب مش موجود' });
      if (!isAdmin(me) && o.rep_id !== me.id) return send(res, 403, { error: 'الطلب ده مش بتاعك' });
      if (isAdmin(me) && !isOwner(me) && !canSeeRep(me, o.rep_id)) return send(res, 403, { error: 'الطلب ده بره نطاقك' });
      if (o.status === 'sent') return send(res, 400, { error: 'الطلب اترسل خلاص — مينفعش يتعدل' });
      const b = await readBody(req);
      const idx = (o.items || []).findIndex((l) => l.id === b.line_id);
      if (idx < 0) return send(res, 404, { error: 'الصنف مش في الطلب' });
      if (b.remove) {
        if ((o.items || []).length <= 1) return send(res, 400, { error: 'الطلب لازم يفضل فيه صنف واحد على الأقل' });
        o.items.splice(idx, 1);
      } else {
        if ('price' in b) {
          o.items[idx].price = b.price == null || b.price === '' ? null : money(b.price);
          o.items[idx].price_ref = null;
          o.items[idx].price_edited = false;
        }
        if ('qty' in b) {
          const q = Number(b.qty);
          if (!isFinite(q) || q <= 0) return send(res, 400, { error: 'كمية غير صالحة' });
          o.items[idx].qty = Math.round(q * 1000) / 1000;
        }
      }
      o.updated_at = now();
      saveDb();
      return send(res, 200, { order: publicOrder(o) });
    }

    if (om && req.method === 'DELETE') {
      const i = db.orders.findIndex((x) => x.id === om[1]);
      if (i < 0) return send(res, 404, { error: 'الطلب مش موجود' });
      const o = db.orders[i];
      if (!isAdmin(me) && o.rep_id !== me.id) return send(res, 403, { error: 'الطلب ده مش بتاعك' });
      if (isAdmin(me) && !isOwner(me) && !canSeeRep(me, o.rep_id)) return send(res, 403, { error: 'الطلب ده بره نطاقك' });
      if (o.status === 'sent' && !isAdmin(me)) return send(res, 400, { error: 'الطلب اترسل — مينفعش يتمسح' });
      db.orders.splice(i, 1);
      saveDb();
      return send(res, 200, { ok: true });
    }

    const sendM = /^\/api\/orders\/([\w]+)\/send$/.exec(p);
    if (sendM && req.method === 'POST') {
      const o = db.orders.find((x) => x.id === sendM[1]);
      if (!o) return send(res, 404, { error: 'الطلب مش موجود' });
      if (o.rep_id !== me.id) return send(res, 403, { error: 'الطلب ده مش بتاعك' });
      if (o.status === 'sent') return send(res, 400, { error: 'الطلب اترسل قبل كده' });
      if (!(o.items || []).length) return send(res, 400, { error: 'الطلب مفيهوش أصناف' });
      const pending = (o.items || []).filter((l) => l.needs_review);
      if (pending.length) {
        return send(res, 400, {
          error: `فيه ${pending.length} صنف محتاج مراجعة قبل الإرسال: ${pending.map((l) => l.name).join('، ')}`,
          needs_review: pending.map((l) => l.id),
        });
      }
      o.status = 'sent';
      o.sent_at = now();
      o.updated_at = now();
      saveDb();
      return send(res, 200, { order: publicOrder(o) });
    }

    /* ----------------------------- تصدير الطلبات ---------------------------- */
    if (p === '/api/export/orders.xlsx' && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'التصدير لمسئول الشركة بس' });
      const list = filterOrders(q, me);
      const buf = buildOrdersXlsx(list, q);
      const name = `طلبات-المندوبين-${dateKey()}.xlsx`;
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="orders-${dateKey()}.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'Content-Length': buf.length,
        'Cache-Control': 'no-store',
      });
      return res.end(buf);
    }

    if (p === '/api/export/orders.zip' && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'التصدير لمسئول الشركة بس' });
      const list = filterOrders(q, me);
      if (!list.length) return send(res, 400, { error: 'مفيش طلبات في الفلتر ده' });
      const buf = buildOrdersZip(list, q);
      const name = `طلبات-${dateKey()}.zip`;
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="orders-${dateKey()}.zip"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'Content-Length': buf.length,
        'Cache-Control': 'no-store',
      });
      return res.end(buf);
    }

    /* -------------------------------- الديلات ------------------------------- */
    if (p === '/api/deals' && req.method === 'POST') {
      const b = await readBody(req);
      const ph = b.pharmacy_id ? db.pharmacies.find((x) => x.id === b.pharmacy_id) : null;
      if (!ph) return send(res, 400, { error: 'اختار العميل' });
      const qty = Number(b.qty);
      if (!isFinite(qty) || qty <= 0) return send(res, 400, { error: 'الكمية غلط' });
      const result = b.result === 'refused' ? 'refused' : 'agreed';
      const catalogItem = b.item_id ? (db.items || []).find((x) => x.id === b.item_id) : null;
      const name = catalogItem ? catalogItem.name : String(b.name || '').trim();
      if (!name) return send(res, 400, { error: 'اكتب اسم الصنف' });
      const price = b.price == null || b.price === '' ? (catalogItem ? catalogItem.price : null) : money(b.price);
      let visitId = null;
      if (b.visit_id) {
        const v = db.visits.find((x) => x.id === b.visit_id && x.rep_id === me.id);
        if (v) visitId = v.id;
      }
      const d = {
        id: id('d'), rep_id: me.id, rep_name: me.name,
        pharmacy_id: ph.id, pharmacy_name: ph.name, visit_id: visitId,
        item_id: catalogItem ? catalogItem.id : null,
        code: catalogItem ? catalogItem.code : String(b.code || '').trim(),
        name, unit: catalogItem ? catalogItem.unit : String(b.unit || 'قطعة'),
        qty, price, result, note: String(b.note || '').trim(),
        created_at: now(),
      };
      db.deals.push(d);
      saveDb();
      return send(res, 200, { deal: publicDeal(d) });
    }

    if (p === '/api/deals/parse' && req.method === 'POST') {
      const b = await readBody(req);
      const text = String(b.text || '').trim();
      if (!text) return send(res, 400, { error: 'اكتب أو املي الديل الأول' });
      const parsed = parseDealText(text);
      const vocab = buildVocab(db.items || []);
      const line = matchLine({ raw: text, name: parsed.name || text, qty: parsed.qty }, db.items || [], vocab, db.aliases || []);
      return send(res, 200, {
        name: line.needs_review ? parsed.name : line.name,
        typed: parsed.name,
        qty: parsed.qty,
        price: parsed.price,
        item_id: line.item_id,
        code: line.code,
        unit: line.unit,
        needs_review: line.needs_review,
        suggestions: line.suggestions || [],
      });
    }

    if (p === '/api/deals' && req.method === 'GET') {
      const list = filterDeals(q, me);
      return send(res, 200, { deals: list.map(publicDeal), summary: dealsSummary(list), count: list.length });
    }

    if (p === '/api/admin/stale' && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الصفحة دي لمسئول الشركة بس' });
      const days = Number(q.get('days')) || settings().stale_days || 7;
      const branch = String(q.get('branch') || '').trim();
      const list = staleCustomers(days, {
        branch: branch || null,
        branches: isSuper(me) ? null : branchesOf(me),
      });
      const branches = [...new Set((db.users || []).filter((u) => u.role === 'rep').flatMap((u) => branchesOf(u)))].sort();
      return send(res, 200, { days, branch, branches, count: list.length, customers: list });
    }

    // ملف Excel بعملاء محتاجين زيارة (بالفرع والمندوب) — يفلتره في إكسل
    if (p === '/api/admin/stale.xlsx' && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'التصدير لمسئول الشركة بس' });
      const days = Number(q.get('days')) || settings().stale_days || 7;
      const branch = String(q.get('branch') || '').trim();
      const list = staleCustomers(days, {
        branch: branch || null,
        branches: isSuper(me) ? null : branchesOf(me),
      });
      const header = ['م', 'العميل', 'المنطقة', 'الفرع', 'المندوب اللي كوّده', 'آخر زيارة', 'أيام من غير زيارة', 'العنوان'];
      const rows = [header].concat(list.map((c, i) => ([
        String(i + 1), c.name, c.area, c.coded_by_branch || '—',
        c.coded_by_company ? 'الشركة' : (c.coded_by_name || '—'),
        c.last_visit_date || 'مفيش زيارات',
        c.days_since == null ? '' : String(c.days_since),
        c.address || '',
      ])));
      const buf = buildSimpleXlsx('عملاء محتاجين زيارة', rows);
      const name = `عملاء-محتاجين-زيارة-${days}-يوم-${dateKey()}.xlsx`;
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="stale-${dateKey()}.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'Content-Length': buf.length,
        'Cache-Control': 'no-store',
      });
      return res.end(buf);
    }

    // تنبيه داخلي للمندوبين بعملاء محتاجين زيارة
    if (p === '/api/admin/stale/notify' && req.method === 'POST') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الإشعارات لمسئول الشركة بس' });
      const b = await readBody(req);
      const days = Number(b.days) || settings().stale_days || 7;
      const branch = String(b.branch || '').trim();
      const list = staleCustomers(days, {
        branch: branch || null,
        branches: isSuper(me) ? null : branchesOf(me),
      });
      if (!list.length) return send(res, 400, { error: 'مفيش عملاء محتاجين زيارة في الفترة دي' });
      const names = list.slice(0, 8).map((c) => c.name).join('، ');
      const a = {
        id: id('an'),
        text: `عملاء محتاجين زيارة (${list.length} عميل عدّوا ${days} يوم من غير زيارة${branch ? ' — فرع ' + branch : ''}): ${names}${list.length > 8 ? '…' : ''}`,
        target_type: branch ? 'area' : 'all',
        target_id: null,
        target_name: branch || '',
        target_label: branch ? 'منطقة: ' + branch : 'كل المندوبين',
        created_by: me.id, created_by_name: me.name,
        status: 'active', created_at: now(), seen_by: [],
      };
      db.announcements = db.announcements || [];
      db.announcements.push(a);
      saveDb();
      return send(res, 200, { ok: true, count: list.length, announcement: { id: a.id, text: a.text, target_label: a.target_label } });
    }

    /* ------------------- تصنيف العملاء A/B/C + أهداف الزيارات ------------------- */
    if (p === '/api/admin/classes' && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الصفحة دي لمسئول الشركة بس' });
      const branch = String(q.get('branch') || '').trim();
      const branches = [...new Set((db.users || []).filter((u) => u.role === 'rep').flatMap((u) => branchesOf(u)))].sort();
      const rows = db.pharmacies
        .filter((x) => x.status === 'approved')
        .map((ph) => {
          const codings = (db.codings || [])
            .filter((c) => c.pharmacy_id === ph.id && c.status !== 'cancelled')
            .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
          const firstCoding = codings[0] || null;
          const ownerId = firstCoding && firstCoding.rep_id ? firstCoding.rep_id : ph.created_by;
          const owner = (db.users || []).find((u) => u.id === ownerId) || null;
          const coderBranch = owner ? (branchesOf(owner)[0] || ph.area || '—')
            : (firstCoding && firstCoding.by_company ? 'الشركة' : (ph.area || '—'));
          const cs = classStatus(ph);
          return {
            id: ph.id, name: ph.name, area: ph.area || 'غير محددة',
            coded_by_name: firstCoding ? (firstCoding.rep_name || (owner ? owner.name : '—')) : (owner ? owner.name : '—'),
            coded_by_branch: coderBranch,
            ...cs,
          };
        })
        .filter((x) => !branch || x.coded_by_branch === branch)
        .filter((x) => isSuper(me) || branchesOf(me).length === 0
          || branchesOf(me).includes(x.coded_by_branch) || branchesOf(me).includes(x.area))
        .sort((a, b) => (a.class === b.class ? (b.days_since == null ? 9999 : b.days_since) - (a.days_since == null ? 9999 : a.days_since) : a.class.localeCompare(b.class)));
      return send(res, 200, {
        branch, branches, targets: classTargets(), count: rows.length, customers: rows,
        summary: {
          A: rows.filter((r) => r.class === 'A').length,
          B: rows.filter((r) => r.class === 'B').length,
          C: rows.filter((r) => r.class === 'C').length,
          overdue: rows.filter((r) => r.overdue).length,
        },
      });
    }

    if (p === '/api/admin/classes' && req.method === 'POST') {
      if (!isAdmin(me)) return send(res, 403, { error: 'تعديل التصنيف لمسئول الشركة بس' });
      const b = await readBody(req);
      // تعديل أهداف التصنيفات
      if (b.targets && typeof b.targets === 'object') {
        const st = settings();
        const t = { A: Number(b.targets.A), B: Number(b.targets.B), C: Number(b.targets.C) };
        for (const k of ['A', 'B', 'C']) {
          if (!isFinite(t[k]) || t[k] < 1 || t[k] > 31) return send(res, 400, { error: 'هدف الزيارات لازم يكون من 1 لـ31 في الشهر' });
        }
        st.class_targets = t;
        saveDb();
        return send(res, 200, { ok: true, targets: t });
      }
      const ph = b.pharmacy_id ? db.pharmacies.find((x) => x.id === b.pharmacy_id) : null;
      if (!ph) return send(res, 404, { error: 'العميل مش موجود' });
      const cls = String(b.class || '').trim().toUpperCase();
      if (!['A', 'B', 'C'].includes(cls)) return send(res, 400, { error: 'التصنيف لازم يكون A أو B أو C' });
      ph.class = cls;
      ph.class_updated_at = now();
      ph.class_updated_by = me.name;
      saveDb();
      return send(res, 200, { ok: true, pharmacy: { id: ph.id, name: ph.name, class: cls }, status: classStatus(ph) });
    }

    /* ------------------- قاعدة عملاء الشركة (نوع + تصنيف + مسئول + تليفون) ------------------- */
    const customersList = (query) => {
      const typeF = String(query.get('type') || '').trim();
      const classF = String(query.get('class') || '').trim().toUpperCase();
      const branchF = String(query.get('branch') || '').trim();
      const statusF = String(query.get('status') || '').trim();
      const search = String(query.get('q') || '').trim();
      return db.pharmacies
        .map((ph) => {
          const codings = (db.codings || [])
            .filter((c) => c.pharmacy_id === ph.id && c.status !== 'cancelled')
            .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
          const firstCoding = codings[0] || null;
          const ownerId = firstCoding && firstCoding.rep_id ? firstCoding.rep_id : ph.created_by;
          const owner = (db.users || []).find((u) => u.id === ownerId) || null;
          const coderBranch = owner ? (branchesOf(owner)[0] || ph.area || '—')
            : (firstCoding && firstCoding.by_company ? 'الشركة' : (ph.area || '—'));
          const cs = classStatus(ph);
          return {
            id: ph.id, name: ph.name, area: ph.area || 'غير محددة', address: ph.address || '',
            type: ph.type || 'pharmacy', type_label: clientTypeLabel(ph.type),
            contact_name: ph.contact_name || '', phone: ph.phone || '',
            coded_by_branch: coderBranch,
            status: ph.status, registered_at: ph.created_at || null,
            ...cs,
          };
        })
        .filter((x) => x.status !== 'rejected')
        .filter((x) => !typeF || x.type === typeF)
        .filter((x) => !classF || x.class === classF)
        .filter((x) => !branchF || x.coded_by_branch === branchF)
        .filter((x) => !statusF || x.status === statusF)
        .filter((x) => !search || normalizeAr(x.name).includes(normalizeAr(search))
          || normalizeAr(x.contact_name).includes(normalizeAr(search)) || (x.phone || '').includes(search))
        .filter((x) => isSuper(me) || branchesOf(me).length === 0
          || branchesOf(me).includes(x.coded_by_branch) || branchesOf(me).includes(x.area))
        .sort((a, b) => a.name.localeCompare(b.name));
    };

    if (p === '/api/admin/customers' && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الصفحة دي لمسئول الشركة بس' });
      const scC = scopeOf(me);
      const list = customersList(q).filter((x) => {
        if (scC.all) return true;
        if (scC.company_id && x.company_id && x.company_id !== scC.company_id) return false;
        return !scC.branches || scC.branches.includes(x.area);
      });
      const branches = [...new Set((db.users || []).filter((u) => u.role === 'rep' && (scC.all || !scC.branches ? true : branchesOf(u).some((b) => scC.branches.includes(b)))).flatMap((u) => branchesOf(u)))].sort();
      return send(res, 200, {
        count: list.length, customers: list, branches, types: CLIENT_TYPES,
        summary: {
          total: list.length,
          with_phone: list.filter((x) => x.phone).length,
          by_type: CLIENT_TYPES.map((t) => ({ code: t.code, label: t.label, count: list.filter((x) => x.type === t.code).length })),
        },
      });
    }

    // ملف العميل: بياناته المسجلة + مكانه + آخر زياراته
    const custM = /^\/api\/admin\/customers\/([\w]+)$/.exec(p);
    if (custM && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الصفحة دي لمسئول الشركة بس' });
      const ph = db.pharmacies.find((x) => x.id === custM[1]);
      if (!ph) return send(res, 404, { error: 'العميل مش موجود' });
      const codings = (db.codings || [])
        .filter((c) => c.pharmacy_id === ph.id && c.status !== 'cancelled')
        .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
      const firstCoding = codings[0] || null;
      const ownerId = firstCoding && firstCoding.rep_id ? firstCoding.rep_id : ph.created_by;
      const owner = (db.users || []).find((u) => u.id === ownerId) || null;
      const coderBranch = owner ? (branchesOf(owner)[0] || ph.area || '—')
        : (firstCoding && firstCoding.by_company ? 'الشركة' : (ph.area || '—'));
      if (!isSuper(me) && branchesOf(me).length
        && !branchesOf(me).includes(coderBranch) && !branchesOf(me).includes(ph.area)) {
        return send(res, 403, { error: 'العميل ده مش في فرعك' });
      }
      if (!ph.address) await ensureAddress(ph);
      const visits = db.visits
        .filter((v) => v.pharmacy_id === ph.id)
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      const cs = classStatus(ph);
      return send(res, 200, {
        customer: {
          id: ph.id, name: ph.name, type: ph.type || 'pharmacy', type_label: clientTypeLabel(ph.type),
          class: cs.class, class_target: cs.class_target, visits_month: cs.visits_month,
          remaining: cs.remaining, interval_days: cs.interval_days, overdue: cs.overdue,
          days_since: cs.days_since,
          contact_name: ph.contact_name || '', phone: ph.phone || '',
          area: ph.area || 'غير محددة', address: ph.address || '',
          status: ph.status, registered_at: ph.created_at || null,
          coded_by_name: firstCoding ? (firstCoding.rep_name || (owner ? owner.name : '—')) : (owner ? owner.name : '—'),
          coded_by_branch: coderBranch,
          lat: ph.lat, lng: ph.lng,
          location_updated_at: ph.location_updated_at || null,
          location_updated_by: ph.location_updated_by || '',
          maps_url: 'https://www.google.com/maps/dir/?api=1&destination=' + ph.lat + ',' + ph.lng,
        },
        visits: visits.slice(0, 8).map((v) => ({
          id: v.id, date: dateKey(new Date(v.created_at)), time: timeLabel(v.created_at),
          rep_name: (db.users.find((u) => u.id === v.rep_id) || {}).name || '—',
          note: v.note || '', distance_m: v.distance_m,
          reason: reasonLabel(v.no_order_reason) || '',
          has_order: (db.orders || []).some((o) => o.visit_id === v.id),
        })),
        visits_total: visits.length,
        codings: codings.map((c) => ({ date: dateKey(new Date(c.created_at)), rep_name: c.rep_name, by_company: !!c.by_company })),
        // صور اليافطة اللي اتاخدت للعميل ده (التسجيل الأول، وبعدها التكويد، وبعدها الزيارات)
        photos: [
          ph.photo ? { url: ph.photo, label: 'صورة العميل وقت التسجيل', date: dateKey(new Date(ph.created_at)) } : null,
          ...codings.filter((c) => c.photo).map((c) => ({
            url: c.photo,
            label: 'صورة التكويد' + (c.rep_name ? ' — ' + c.rep_name : ''),
            date: dateKey(new Date(c.created_at)),
          })),
          ...visits.filter((v) => v.photo).slice(0, 6).map((v) => ({
            url: v.photo,
            label: 'صورة زيارة' + (v.rep_name ? ' — ' + (db.users.find((u) => u.id === v.rep_id) || {}).name : ''),
            date: dateKey(new Date(v.created_at)),
          })),
        ].filter(Boolean),
      });
    }

    if (p === '/api/admin/customers/info' && req.method === 'POST') {
      if (!isAdmin(me)) return send(res, 403, { error: 'تعديل بيانات العميل لمسئول الشركة بس' });
      const b = await readBody(req);
      const ph = b.pharmacy_id ? db.pharmacies.find((x) => x.id === b.pharmacy_id) : null;
      if (!ph) return send(res, 404, { error: 'العميل مش موجود' });
      if (b.type != null) {
        if (!CLIENT_TYPES.some((t) => t.code === b.type)) return send(res, 400, { error: 'نوع العميل مش معروف' });
        ph.type = b.type;
      }
      if (b.class != null) {
        const cls = String(b.class).toUpperCase();
        if (!['A', 'B', 'C'].includes(cls)) return send(res, 400, { error: 'التصنيف لازم A أو B أو C' });
        ph.class = cls; ph.class_updated_at = now(); ph.class_updated_by = me.name;
      }
      if (b.contact_name != null) ph.contact_name = String(b.contact_name).trim();
      if (b.phone != null) {
        const phone = normPhone(b.phone);
        if (phone && (phone.length < 8 || phone.length > 15)) return send(res, 400, { error: 'رقم التليفون مش صح' });
        ph.phone = phone;
      }
      ph.info_updated_at = now(); ph.info_updated_by = me.name;
      saveDb();
      return send(res, 200, {
        ok: true,
        pharmacy: { id: ph.id, type: ph.type, type_label: clientTypeLabel(ph.type), class: ph.class, contact_name: ph.contact_name || '', phone: ph.phone || '' },
      });
    }

    /* تعديل بيانات العميل من المندوب/المدير — في نطاق فروعه بس */
    const cliM = /^\/api\/clients\/([\w]+)$/.exec(p);
    if (cliM && req.method === 'PATCH') {
      const ph = (db.pharmacies || []).find((x) => x.id === cliM[1]);
      if (!ph) return send(res, 404, { error: 'العميل مش موجود' });
      const mine = branchesOf(me);
      const sc = scopeOf(me);
      if (!sc.all && !(!sc.branches || sc.branches.includes(ph.area))) {
        return send(res, 403, { error: 'العميل ده مش في فرعك' });
      }
      const b = await readBody(req);
      if (b.name != null) {
        const nm = String(b.name).trim();
        if (!nm) return send(res, 400, { error: 'اسم العميل مطلوب' });
        ph.name = nm;
      }
      if (b.contact_name != null) {
        const cn = String(b.contact_name).trim();
        if (!cn) return send(res, 400, { error: 'اسم المسئول مطلوب' });
        ph.contact_name = cn;
      }
      if (b.phone != null) {
        const phn = normPhone(b.phone);
        if (!phn) return send(res, 400, { error: 'رقم التليفون مطلوب' });
        if (phn.length < 8 || phn.length > 15) return send(res, 400, { error: 'رقم التليفون مش صح' });
        ph.phone = phn;
      }
      if (b.address != null) ph.address = String(b.address).trim();
      if (b.type != null && CLIENT_TYPES.some((t) => t.code === b.type)) ph.type = b.type;
      ph.info_updated_at = now();
      ph.info_updated_by = me.name || me.username;
      saveDb();
      return send(res, 200, {
        ok: true,
        client: { id: ph.id, name: ph.name, type: ph.type, type_label: clientTypeLabel(ph.type), contact_name: ph.contact_name || '', phone: ph.phone || '', address: ph.address || '' },
      });
    }

    // جلب عناوين العملاء اللي ليها مكان على الخريطة وملها عنوان
    if (p === '/api/admin/geocode/backfill' && req.method === 'POST') {
      if (!isAdmin(me)) return send(res, 403, { error: 'العملية دي لمسئول الشركة بس' });
      const targets = db.pharmacies.filter((x) => !String(x.address || '').trim() && x.lat != null && x.lng != null);
      let updated = 0;
      let failed = 0;
      const limitN = Math.min(targets.length, 40);
      for (let i = 0; i < limitN; i++) {
        const addr = await geocodeReverse(targets[i].lat, targets[i].lng);
        if (addr) {
          targets[i].address = addr;
          targets[i].geocoded_at = now();
          updated++;
        } else failed++;
        saveDb();
        if (i < limitN - 1) await new Promise((r) => setTimeout(r, 1100)); // سياسة Nominatim: طلب كل ثانية
      }
      return send(res, 200, { ok: true, updated, failed, remaining: Math.max(0, targets.length - limitN) });
    }

    if (p === '/api/admin/customers.xlsx' && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'التصدير لمسئول الشركة بس' });
      const list = customersList(q);
      const header = ['م', 'العميل', 'النوع', 'التصنيف', 'مسئول الشركة', 'التليفون', 'المنطقة', 'الفرع', 'العنوان', 'الحالة', 'زيارات الشهر', 'هدف الشهر', 'آخر زيارة', 'أيام من غير زيارة'];
      const rows = [header].concat(list.map((c, i) => ([
        String(i + 1), c.name, c.type_label, c.class, c.contact_name || '', c.phone || '',
        c.area, c.coded_by_branch || '—', c.address || '',
        c.status === 'approved' ? 'معتمد' : 'بانتظار الاعتماد',
        String(c.visits_month), String(c.class_target),
        c.days_since == null ? 'مفيش زيارات' : String(c.days_since), c.days_since == null ? '' : String(c.days_since),
      ])));
      const buf = buildSimpleXlsx('العملاء', rows);
      const name = `العملاء-${dateKey()}.xlsx`;
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="customers-${dateKey()}.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'Content-Length': buf.length,
        'Cache-Control': 'no-store',
      });
      return res.end(buf);
    }

    /* ------------------- تقرير أسباب عدم الطلب ------------------- */
    if (p === '/api/admin/lost-reasons' && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'التقرير ده لمسئول الشركة بس' });
      const days = Number(q.get('days')) || 30;
      const branch = String(q.get('branch') || '').trim();
      const companyId = String(q.get('company') || '').trim();
      const since = Date.now() - days * 86400000;
      const reps = (db.users || []).filter((u) => u.role === 'rep');
      const repOf = (rid) => reps.find((u) => u.id === rid) || null;
      const inScope = (rid) => {
        const u = repOf(rid);
        if (!u) return false;
        if (companyId && u.company_id !== companyId) return false;
        if (!isSuper(me) && !sameBranch(me, u)) return false;
        return true;
      };
      let visits = db.visits.filter((v) => new Date(v.created_at).getTime() >= since && inScope(v.rep_id));
      if (branch) visits = visits.filter((v) => { const u = repOf(v.rep_id); return u && branchesOf(u).includes(branch); });
      const hasOrder = (vid) => (db.orders || []).some((o) => o.visit_id === vid);
      const noOrder = visits.filter((v) => !hasOrder(v.id));
      const total = noOrder.length;
      const reasons = NO_ORDER_REASONS.map((r) => {
        const c = noOrder.filter((v) => v.no_order_reason === r.code).length;
        return { code: r.code, label: r.label, count: c, pct: total ? Math.round((c / total) * 100) : 0 };
      })
        // «منافس» اتشال من اختيارات المندوب — بيظهر بس لو فيه زيارات قديمة متسجلة بيه
        .filter((r) => r.code !== 'competitor' || r.count > 0)
        .sort((a, b) => b.count - a.count);
      const unlabeled = noOrder.filter((v) => !v.no_order_reason).length;
      const groupBy = (keyFn) => {
        const map = new Map();
        for (const v of noOrder) {
          const k = keyFn(v) || '—';
          if (!map.has(k)) map.set(k, { key: k, total: 0, counts: {} });
          const g = map.get(k);
          g.total++;
          if (v.no_order_reason) g.counts[v.no_order_reason] = (g.counts[v.no_order_reason] || 0) + 1;
        }
        return [...map.values()]
          .map((g) => {
            const top = Object.entries(g.counts).sort((a, b) => b[1] - a[1])[0] || null;
            return { key: g.key, total: g.total, top_reason: top ? reasonLabel(top[0]) : 'من غير سبب', top_count: top ? top[1] : 0 };
          })
          .sort((a, b) => b.total - a.total);
      };
      const byBranch = groupBy((v) => { const u = repOf(v.rep_id); return u ? (branchesOf(u)[0] || '—') : '—'; });
      const byCompany = groupBy((v) => {
        const u = repOf(v.rep_id);
        const co = u && u.company_id ? (db.companies || []).find((c) => c.id === u.company_id) : null;
        return co ? co.name : 'من غير شركة';
      });
      const recent = noOrder
        .slice()
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .slice(0, 25)
        .map((v) => ({
          id: v.id, pharmacy_name: v.pharmacy_name,
          rep_name: (db.users.find((u) => u.id === v.rep_id) || {}).name || '—',
          reason: reasonLabel(v.no_order_reason) || 'من غير سبب',
          reason_code: v.no_order_reason || null,
          note: v.no_order_note || v.note || '',
          date: dateKey(new Date(v.created_at)), time: timeLabel(v.created_at),
        }));
      const branches = [...new Set(reps.flatMap((u) => branchesOf(u)))].sort();
      const companies = (db.companies || []).map((c) => ({ id: c.id, name: c.name }));
      return send(res, 200, {
        days, branch, company: companyId, branches, companies,
        total_visits: visits.length, total_no_order: total,
        with_order: visits.length - total,
        labeled: total - unlabeled, unlabeled,
        reasons, top_reason: reasons[0] && reasons[0].count ? reasons[0] : null,
        by_branch: byBranch, by_company: byCompany, recent,
      });
    }

    if (p === '/api/admin/workhours' && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الصفحة دي لمسئول الشركة بس' });
      const date = q.get('date') || dateKey();
      return send(res, 200, await workHoursFor(date));
    }

    if (p === '/api/track' && req.method === 'POST') {
      // بيقبل نقطة واحدة أو دفعة نقاط (الخدمة على الموبايل بتبعت اللي اتخزن
      // وهي أوفلاين بالـtimestamp الأصلي). النقطة المكررة بتتجاهل بهدوء.
      const b = await readBody(req);
      const list = Array.isArray(b.points) ? b.points : [b];
      if (list.length > 500) return send(res, 413, { error: 'أقصى عدد نقاط في الطلب 500' });
      const oldest = Date.now() - TRACK_KEEP_DAYS * 86400000;
      const out = [];
      for (const raw of list) {
        const lat = parseFloat(raw.lat);
        const lng = parseFloat(raw.lng);
        if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
        const t = raw.ts ? new Date(raw.ts) : new Date();
        const ts = isNaN(t.getTime()) ? now() : t.toISOString();
        if (new Date(ts).getTime() < oldest) continue; // نقط قديمة قوي بتترفض
        out.push({
          id: raw.id || raw.point_id ? String(raw.id || raw.point_id).slice(0, 64) : undefined,
          rep_id: me.id,
          date: dateKey(new Date(ts)),
          ts,
          lat,
          lng,
          accuracy: raw.accuracy != null && isFinite(Number(raw.accuracy)) ? Math.round(Number(raw.accuracy)) : null,
          area: areaAt({ lat, lng }),
          source: raw.source === 'native' ? 'native' : 'web',
          received_at: now(),
        });
      }
      const added = await TRACK.add(out);
      // آخر إشارة للمندوب (بتظهر في لوحة المشرف)
      const sh = shiftOf(me.id);
      // آخر إشارة: بناخد أخر نقطة معقولة (دقة ≤ 50 متر) — مش قفزة غلط
      const latest = out
        .filter((x) => x.accuracy == null || x.accuracy <= TRACK_FILTER.max_accuracy_m)
        .sort((a, b2) => new Date(b2.ts) - new Date(a.ts))[0];
      if (latest && (!sh.last_seen || new Date(latest.ts) > new Date(sh.last_seen))) {
        sh.last_lat = latest.lat;
        sh.last_lng = latest.lng;
        sh.last_seen = latest.ts;
        sh.last_accuracy = latest.accuracy;
        db.shifts[me.id] = sh;
        saveDb();
      }
      const today = dateKey();
      const todayPoints = (await TRACK.day(today)).filter((x) => x.rep_id === me.id).length;
      return send(res, 200, {
        ok: true,
        date: today,
        sent: out.length,
        accepted: added,
        duplicates: out.length - added,
        points: todayPoints,
        interval_min: settings().track_interval_min,
        filters: TRACK_FILTER,
        shift: sh,
      });
    }

    if (p === '/api/track/day' && req.method === 'GET') {
      const date = q.get('date') || dateKey();
      const repId = q.get('rep_id') || '';
      const all = await TRACK.day(date);
      const scopeT = repIdsInScope(me);
      const mine = all.filter((x) => {
        if (!isAdmin(me)) return x.rep_id === me.id;
        if (scopeT !== null && !scopeT.has(x.rep_id)) return false;
        return repId && repId !== 'all' ? x.rep_id === repId : true;
      });
      const repIds = Array.from(new Set(mine.map((x) => x.rep_id)));

      const byRep = repIds.map((rid) => {
        const rep = db.users.find((u) => u.id === rid) || { name: rid };
        const { kept, dropped } = cleanTrack(mine.filter((x) => x.rep_id === rid));
        const { segments, breaks } = splitTrack(kept);
        const trips = tripsFor(rid, date, kept);
        return {
          rep_id: rid,
          rep_name: rep.name || rid,
          points: kept,
          dropped,
          stats: trackStats(kept),
          segments: segments.map((s) => ({
            rep_id: rid,
            rep_name: rep.name || rid,
            points: s.map((x) => [x.lat, x.lng]),
            start: s[0].ts,
            end: s[s.length - 1].ts,
            start_label: timeLabel(s[0].ts),
            end_label: timeLabel(s[s.length - 1].ts),
            distance_km: Math.round(segmentDistanceKm(s) * 10) / 10,
          })),
          breaks: breaks.map((b) => ({
            ...b,
            rep_id: rid,
            rep_name: rep.name || rid,
            after_label: timeLabel(b.after),
            before_label: timeLabel(b.before),
          })),
          trips: { ...trips, rep_name: rep.name || rid },
        };
      });

      const points = byRep.flatMap((r) => r.points).sort((a, b) => new Date(a.ts) - new Date(b.ts));
      const segments = byRep.flatMap((r) => r.segments);
      const breaks = byRep.flatMap((r) => r.breaks);
      const legs = byRep.flatMap((r) => r.trips.legs.map((l) => ({ ...l, rep_name: r.trips.rep_name })));
      const totalMin = legs.reduce((a, l) => a + l.duration_min, 0);
      const dropped = byRep.reduce((acc, r) => ({
        accuracy: acc.accuracy + r.dropped.accuracy,
        jump: acc.jump + r.dropped.jump,
        duplicate: acc.duplicate + r.dropped.duplicate,
      }), { accuracy: 0, jump: 0, duplicate: 0 });
      const first = points[0];
      const last = points[points.length - 1];

      return send(res, 200, {
        date,
        rep_id: repId || 'all',
        interval_min: settings().track_interval_min,
        filters: TRACK_FILTER,
        points, // النقط بعد التنضيف (للتوافق)
        raw_points: mine.length,
        segments, // كل قطعة خط لوحدها — الفراغ مش بيتوصل
        breaks,
        by_rep: byRep,
        trips: legs,
        trips_total_minutes: totalMin,
        trips_total_label: totalMin >= 60 ? `${Math.floor(totalMin / 60)}س ${totalMin % 60}د` : `${totalMin}د`,
        trips_total_distance_km: Math.round(legs.reduce((a, l) => a + l.distance_km, 0) * 10) / 10,
        stats: {
          points: points.length,
          raw_points: mine.length,
          distance_km: Math.round(byRep.reduce((a, r) => a + r.stats.distance_km, 0) * 10) / 10,
          start: first ? first.ts : null,
          end: last ? last.ts : null,
          start_label: first ? timeLabel(first.ts) : null,
          end_label: last ? timeLabel(last.ts) : null,
          segments: segments.length,
          breaks: breaks.length,
          break_minutes: breaks.reduce((a, b) => a + b.minutes, 0),
          dropped,
          reps: byRep.length,
        },
      });
    }

    if (p === '/api/track/days' && req.method === 'GET') {
      return send(res, 200, { days: await TRACK.days(60), today: dateKey() });
    }

    if (p === '/api/settings' && req.method === 'GET') {
      const st = settings();
      return send(res, 200, {
        settings: st,
        track: {
          interval_min: st.track_interval_min,
          filters: TRACK_FILTER,
          stop_radius_m: TRACK_STOP_RADIUS_M,
        },
        shift: { auto_close_hour: shiftAutoCloseHour() },
      });
    }

    if (p === '/api/admin/settings' && req.method === 'POST') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الإعدادات لمسئول الشركة بس' });
      const b = await readBody(req);
      const s2 = settings();
      if (b.track_interval_min != null) s2.track_interval_min = Math.max(1, Math.min(60, Math.round(Number(b.track_interval_min) || 2)));
      if (b.stale_days != null) s2.stale_days = Math.max(1, Math.min(90, Math.round(Number(b.stale_days) || 7)));
      if (b.shift_auto_close_hour != null) s2.shift_auto_close_hour = Math.max(0, Math.min(23, Math.round(Number(b.shift_auto_close_hour) || 0)));
      if (b.geofence_m != null) s2.geofence_m = Math.max(20, Math.min(1000, Math.round(Number(b.geofence_m) || 50)));
      if (b.arrival_repeat_hours != null) s2.arrival_repeat_hours = Math.max(1, Math.min(24, Math.round(Number(b.arrival_repeat_hours) || 4)));
      if (b.arrival_overlay != null) s2.arrival_overlay = !!b.arrival_overlay;
      if (b.company) s2.company = String(b.company).slice(0, 80);
      db.settings = s2;
      saveDb();
      return send(res, 200, { settings: s2 });
    }

    if (p === '/api/offers' && req.method === 'GET') {
      const offers = (db.offers || []).filter((o) => o.active !== false);
      const actions = db.offer_actions || [];
      return send(res, 200, {
        offers: offers.map((o) => {
          const mine = actions.filter((a) => a.offer_id === o.id && a.rep_id === me.id);
          return {
            ...o,
            date: dateKey(new Date(o.created_at)),
            time: timeLabel(o.created_at),
            worked: mine.length > 0,
            worked_at: mine.length ? timeLabel(mine[mine.length - 1].created_at) : null,
            actions: isAdmin(me)
              ? actions.filter((a) => a.offer_id === o.id).map((a) => ({ rep_id: a.rep_id, rep_name: a.rep_name, kind: a.kind, time: timeLabel(a.created_at) }))
              : [],
          };
        }),
      });
    }

    if (p === '/api/offers' && req.method === 'POST') {
      if (!isAdmin(me)) return send(res, 403, { error: 'إضافة العروض لمسئول الشركة بس' });
      const b = await readBody(req);
      const title = String(b.title || '').trim();
      if (!title) return send(res, 400, { error: 'عنوان العرض مطلوب' });
      const o = {
        id: id('of'), title, body: String(b.body || '').trim(),
        source: b.source === 'notification' ? 'notification' : 'message',
        pharmacy_id: b.pharmacy_id || null, area: b.area ? String(b.area) : null,
        created_at: now(), active: true,
      };
      db.offers.push(o);
      saveDb();
      return send(res, 200, { offer: o });
    }

    const ofm = /^\/api\/offers\/([\w]+)\/worked$/.exec(p);
    if (ofm && req.method === 'POST') {
      const o = db.offers.find((x) => x.id === ofm[1]);
      if (!o) return send(res, 404, { error: 'العرض مش موجود' });
      const b = await readBody(req);
      const a = {
        id: id('oa'), offer_id: o.id, rep_id: me.id, rep_name: me.name,
        kind: b.kind === 'order' ? 'order' : 'visit',
        ref_id: b.ref_id || null,
        note: String(b.note || '').trim(),
        created_at: now(),
      };
      db.offer_actions.push(a);
      saveDb();
      return send(res, 200, { action: a });
    }

    // أصناف العرض كطلب: بنحلل نص العرض نفسه ونطلّع منه الأصناف
    const ofLines = /^\/api\/offers\/([\w]+)\/order-lines$/.exec(p);
    if (ofLines && req.method === 'GET') {
      const o = db.offers.find((x) => x.id === ofLines[1]);
      if (!o) return send(res, 404, { error: 'العرض مش موجود' });
      const lines = offerLines(o);
      return send(res, 200, { offer: { id: o.id, title: o.title }, lines });
    }

    // إلغاء الاتفاق: بنشيل تسجيل «اتعمل عليه» بتاع المندوب نفسه
    const ofCancel = /^\/api\/offers\/([\w]+)\/worked$/.exec(p);
    if (ofCancel && req.method === 'DELETE') {
      const o = db.offers.find((x) => x.id === ofCancel[1]);
      if (!o) return send(res, 404, { error: 'العرض مش موجود' });
      const before = (db.offer_actions || []).length;
      const removed = (db.offer_actions || []).filter((a) => a.offer_id === o.id && (isAdmin(me) || a.rep_id === me.id));
      db.offer_actions = (db.offer_actions || []).filter((a) => !(a.offer_id === o.id && (isAdmin(me) || a.rep_id === me.id)));
      saveDb();
      return send(res, 200, { removed: before - (db.offer_actions || []).length, order_ids: removed.map((a) => a.ref_id).filter(Boolean) });
    }

    /* --------------------- حالة الأصناف من الفرع/المشرف --------------------- */
    const linesM = /^\/api\/orders\/([\w]+)\/lines$/.exec(p);
    if (linesM && req.method === 'PATCH') {
      if (!isAdmin(me)) return send(res, 403, { error: 'تحديث حالة الأصناف للفرع/المشرف بس' });
      const o = db.orders.find((x) => x.id === linesM[1]);
      if (!o) return send(res, 404, { error: 'الطلب مش موجود' });
      if (o.status !== 'sent') return send(res, 400, { error: 'الطلب لسه ما اترسلش — الحالة بتتحدث بعد الإرسال' });
      const b = await readBody(req);
      let updates = Array.isArray(b.lines) ? b.lines : [];
      // زرار «اتنفذ بالكامل»: كل البنود اتوفرت بضغطة
      if (b.all === 'ok') {
        updates = (o.items || []).map((l) => ({ id: l.id, fulfil: 'ok' }));
      }
      if (!updates.length) return send(res, 400, { error: 'مفيش أصناف للتحديث' });
      let changed = 0;
      for (const upd of updates) {
        const line = (o.items || []).find((l) => l.id === upd.id);
        if (!line) continue;
        const fulfil = ['ok', 'missing', 'changed'].includes(upd.fulfil) ? upd.fulfil : null;
        if (!fulfil) continue;
        line.fulfil = fulfil;
        line.fulfil_at = now();
        line.fulfil_by = me.name;
        line.fulfil_note = String(upd.note || '').trim();
        if (fulfil === 'changed') {
          const q = Number(upd.fulfil_qty);
          line.fulfil_qty = isFinite(q) && q >= 0 ? q : 0;
        } else if (fulfil === 'missing') {
          line.fulfil_qty = 0;
        } else {
          line.fulfil_qty = Number(line.qty);
        }
        if (fulfil === 'ok') {
          line.covered = true;
          for (const n of db.notifications) if (n.line_id === line.id) n.covered = true;
        } else {
          line.covered = false;
          db.notifications.push({
            id: id('n'), rep_id: o.rep_id, order_id: o.id, order_seq: o.seq, line_id: line.id,
            pharmacy_id: o.pharmacy_id, pharmacy_name: o.pharmacy_name,
            item_name: line.name, code: line.code, item_id: line.item_id,
            kind: fulfil === 'missing' ? 'missing' : 'changed',
            old_qty: Number(line.qty), new_qty: line.fulfil_qty,
            note: line.fulfil_note, created_at: now(), seen: false, covered: false,
          });
        }
        changed++;
      }
      o.fulfil_updated_at = now();
      saveDb();
      return send(res, 200, { order: publicOrder(o), updated: changed });
    }

    /* ---------------------------- إشعارات المندوب ---------------------------- */
    /* ---------------------- مواعيد التحصيل المالي ---------------------- */
    if (p === '/api/collections' && req.method === 'GET') {
      const day = q.get('date') || '';
      const rows = (db.collections || [])
        .filter((c) => (isAdmin(me) ? canSeeRep(me, c.rep_id) : c.rep_id === me.id))
        .filter((c) => (day ? dateKey(new Date(c.due_at)) === day : true))
        .sort((a, b2) => new Date(a.due_at) - new Date(b2.due_at))
        .map((c) => ({ ...c, date: dateKey(new Date(c.due_at)), time: timeLabel(c.due_at) }));
      return send(res, 200, { collections: rows, today: dateKey() });
    }

    if (p === '/api/collections' && req.method === 'POST') {
      const b = await readBody(req);
      const ph = b.pharmacy_id ? db.pharmacies.find((x) => x.id === b.pharmacy_id) : null;
      const name = String(b.pharmacy_name || (ph && ph.name) || '').trim();
      if (!name) return send(res, 400, { error: 'اختار العميل' });
      const due = b.due_at ? new Date(b.due_at) : null;
      if (!due || isNaN(due.getTime())) return send(res, 400, { error: 'حدد تاريخ ووقت التحصيل' });
      const rawAmount = b.amount === '' || b.amount == null ? null : Number(b.amount);
      const c = {
        id: id('col'),
        rep_id: me.id, rep_name: me.name, branch: me.area || '',
        pharmacy_id: ph ? ph.id : null, pharmacy_name: name,
        note: String(b.note || '').trim().slice(0, 300),
        amount: rawAmount != null && Number.isFinite(rawAmount) ? rawAmount : null,
        due_at: due.toISOString(),
        remind_at: new Date(due.getTime() - 3 * 3600 * 1000).toISOString(),
        status: 'open', created_at: now(),
      };
      db.collections = db.collections || [];
      db.collections.push(c);
      saveDb();
      return send(res, 200, { collection: c });
    }

    const colDone = /^\/api\/collections\/([\w]+)\/done$/.exec(p);
    if (colDone && req.method === 'POST') {
      const c = (db.collections || []).find((x) => x.id === colDone[1] && (isAdmin(me) || x.rep_id === me.id));
      if (!c) return send(res, 404, { error: 'الموعد مش موجود' });
      c.status = 'done';
      c.done_at = now();
      saveDb();
      return send(res, 200, { collection: c });
    }

    if (p === '/api/notifications' && req.method === 'GET') {
      const list = (db.notifications || [])
        .filter((n) => (isAdmin(me) ? true : n.rep_id === me.id))
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .slice(0, 40)
        .map((n) => ({
          ...n,
          kind_label: n.kind === 'missing' ? 'الصنف مش موجود' : `الكمية اتعدلت من ${n.old_qty} لـ ${n.new_qty}`,
          time: timeLabel(n.created_at),
          date: dateKey(new Date(n.created_at)),
        }));
      const anns = (db.announcements || [])
        .filter((a) => a.status !== 'cancelled' && announcementFor(a, me))
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .slice(0, 40)
        .map((a) => ({
          id: a.id,
          kind: 'announcement',
          kind_label: 'إشعار من الفرع',
          text: a.text,
          by_name: a.created_by_name || 'الفرع',
          target_label: a.target_label || 'الكل',
          seen: !announcementUnseen(a, me),
          created_at: a.created_at,
          time: timeLabel(a.created_at),
          date: dateKey(new Date(a.created_at)),
        }));
      const merged = anns.concat(list).sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 40);
      return send(res, 200, {
        notifications: merged,
        unseen: merged.filter((n) => !n.seen).length,
      });
    }

    /* -------------------- الشركات: عدد المندوبين والإجماليات -------------------- */
    if (p === '/api/companies/summary' && req.method === 'GET') {
      if (!isOwner(me)) return send(res, 403, { error: 'الشاشة دي للمالك بس' });
      const reps = (db.users || []).filter((u) => u.role === 'rep');
      const rows = (db.companies || []).map((c) => {
        const mine = reps.filter((u) => u.company_id === c.id);
        const repIds = new Set(mine.map((u) => u.id));
        const orders = (db.orders || []).filter((o) => repIds.has(o.rep_id));
        let amount = 0;
        for (const o of orders) for (const l of o.items || []) {
          amount += Number(l.line_total != null ? l.line_total : (l.price || 0) * (l.qty || 0)) || 0;
        }
        const billing = c.billing || { mode: 'per_rep', per_rep: 0, package: 0 };
        const repsCount = mine.length;
        const due = billing.mode === 'package'
          ? Number(billing.package || 0)
          : repsCount * Number(billing.per_rep || 0);
        return {
          id: c.id, name: c.name,
          reps_count: repsCount,
          reps: mine.map((u) => ({ id: u.id, name: u.name })),
          orders_count: orders.length,
          orders_amount: Math.round(amount * 100) / 100,
          billing: { mode: billing.mode, per_rep: Number(billing.per_rep || 0), package: Number(billing.package || 0) },
          due_amount: Math.round(due * 100) / 100,
          total_amount: Math.round(due * 100) / 100,
        };
      }).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
      return send(res, 200, {
        companies: rows,
        totals: {
          companies: rows.length,
          amount: Math.round(rows.reduce((s2, r) => s2 + r.total_amount, 0) * 100) / 100,
          reps: reps.filter((u) => u.company_id).length,
        },
        free_reps: reps.filter((u) => !u.company_id || !(db.companies || []).some((c) => c.id === u.company_id))
          .map((u) => ({ id: u.id, name: u.name })),
        basis: 'المبلغ = عدد مندوبين الشركة × سعر المندوب، أو سعر الباقة الشهرية',
      });
    }

    // إضافة شركة من عند المالك
    if (p === '/api/companies' && req.method === 'POST') {
      if (!isOwner(me)) return send(res, 403, { error: 'الشركات دي للمالك بس' });
      const b = await readBody(req);
      const name = String(b.name || '').trim();
      if (!name) return send(res, 400, { error: 'اكتب اسم الشركة' });
      if ((db.companies || []).some((c) => c.name.trim() === name)) return send(res, 400, { error: 'الشركة موجودة بالفعل' });
      const mode = b.mode === 'package' ? 'package' : 'per_rep';
      const perRep = Math.max(0, Number(b.per_rep) || 0);
      const pkg = Math.max(0, Number(b.package) || 0);
      const c = {
        id: id('co'), name, phone: normPhone(b.phone) || '',
        billing: { mode, per_rep: Math.round(perRep * 100) / 100, package: Math.round(pkg * 100) / 100 },
        created_at: now(),
      };
      ensureTrial(c, c.created_at);
      db.companies.push(c);
      saveDb();
      return send(res, 200, { company: c });
    }

    const coM = /^\/api\/companies\/([\w]+)$/.exec(p);
    if (coM && req.method === 'DELETE') {
      if (!isOwner(me)) return send(res, 403, { error: 'الشركات دي للمالك بس' });
      const c = (db.companies || []).find((x) => x.id === coM[1]);
      if (!c) return send(res, 404, { error: 'الشركة مش موجودة' });
      db.companies = db.companies.filter((x) => x.id !== c.id);
      for (const u of db.users || []) if (u.company_id === c.id) u.company_id = null;
      saveDb();
      return send(res, 200, { ok: true });
    }

    // تسعير الشركة: بالمندوب أو باقة شهرية
    const billM = /^\/api\/companies\/([\w]+)\/billing$/.exec(p);
    if (billM && req.method === 'PATCH') {
      if (!isOwner(me)) return send(res, 403, { error: 'التسعير للمالك بس' });
      const c = (db.companies || []).find((x) => x.id === billM[1]);
      if (!c) return send(res, 404, { error: 'الشركة مش موجودة' });
      const b = await readBody(req);
      const mode = b.mode === 'package' ? 'package' : 'per_rep';
      const perRep = Math.max(0, Number(b.per_rep) || 0);
      const pkg = Math.max(0, Number(b.package) || 0);
      c.billing = { mode, per_rep: Math.round(perRep * 100) / 100, package: Math.round(pkg * 100) / 100 };
      saveDb();
      return send(res, 200, { billing: c.billing });
    }

    // ربط / فك ربط مندوب بشركة
    const coRepM = /^\/api\/companies\/([\w]+)\/reps$/.exec(p);
    if (coRepM && req.method === 'POST') {
      if (!isOwner(me)) return send(res, 403, { error: 'الشركات دي للمالك بس' });
      const c = (db.companies || []).find((x) => x.id === coRepM[1]);
      if (!c) return send(res, 404, { error: 'الشركة مش موجودة' });
      const b = await readBody(req);
      const u = (db.users || []).find((x) => x.id === b.rep_id);
      if (!u || u.role !== 'rep') return send(res, 404, { error: 'المندوب مش موجود' });
      u.company_id = c.id;
      saveDb();
      return send(res, 200, { ok: true, rep: { id: u.id, name: u.name, company_id: u.company_id } });
    }
    const coRepDelM = /^\/api\/companies\/([\w]+)\/reps\/([\w]+)$/.exec(p);
    if (coRepDelM && req.method === 'DELETE') {
      if (!isOwner(me)) return send(res, 403, { error: 'الشركات دي للمالك بس' });
      const u = (db.users || []).find((x) => x.id === coRepDelM[2]);
      if (!u) return send(res, 404, { error: 'المندوب مش موجود' });
      if (u.company_id === coRepDelM[1]) u.company_id = null;
      saveDb();
      return send(res, 200, { ok: true });
    }

    /* -------------------- التجربة والاشتراكات (لوحة المالك) -------------------- */
    function ownerTenant(type, tid) {
      if (type === 'company') return (db.companies || []).find((c) => c.id === tid) || null;
      return (db.users || []).find((u) => u.id === tid) || null;
    }
    function ownerAccountRow(t, type) {
      const reps = type === 'company'
        ? (db.users || []).filter((u) => u.company_id === t.id)
        : [];
      const ownerRow = type === 'user' && isOwner(t);
      return {
        type,
        id: t.id,
        name: t.name || '',
        phone: t.phone || '',
        username: type === 'user' ? (t.username || '') : '',
        role: type === 'user' ? t.role : 'company',
        owner: ownerRow,
        active: t.active !== false,
        created_at: t.created_at || null,
        trial_started_at: t.trial_started_at || null,
        trial_ends_at: t.trial_ends_at || null,
        plan_until: t.plan_until || null,
        ends_at: tenantEnd(t),
        days_left: ownerRow ? null : daysLeft(t),
        status: ownerRow ? 'owner' : tenantStatus(t),
        reps: reps.map((u) => ({ id: u.id, name: u.name, username: u.username, role: u.role, phone: u.phone || '', active: u.active !== false })),
        renewals: Array.isArray(t.renewals) ? t.renewals.slice(-5) : [],
      };
    }
    function ownerAccountsPayload() {
      const rows = [];
      for (const c of db.companies || []) rows.push(ownerAccountRow(c, 'company'));
      for (const u of db.users || []) {
        // اللي مربوط بشركة موجودة بيتحسب مع الشركة — مش صف لوحده
        if (u.company_id && (db.companies || []).some((c) => c.id === u.company_id)) continue;
        rows.push(ownerAccountRow(u, 'user'));
      }
      // تنبيه التحايل: نفس رقم التليفون (أي حساب جوه الشركة) أو نفس اسم الشركة
      const byPhone = {};
      const byName = {};
      const nameKey = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/^شركة\s+/, '');
      const rowPhones = (r) => (r.type === 'company'
        ? r.reps.map((x) => phoneKey(x.phone)).concat([phoneKey(r.phone)])
        : [phoneKey(r.phone)]).filter((p) => p.length >= 7);
      for (const r of rows) {
        for (const ph of rowPhones(r)) if (!(byPhone[ph] || []).includes(r.id)) (byPhone[ph] = byPhone[ph] || []).push(r.id);
        const nm = nameKey(r.name);
        if (nm) (byName[nm] = byName[nm] || []).push(r.id);
      }
      const nameOf = (rid) => ((rows.find((x) => x.id === rid) || {}).name || rid);
      for (const r of rows) {
        const flags = [];
        const dupPhones = [];
        for (const ph of rowPhones(r)) {
          for (const other of (byPhone[ph] || [])) if (other !== r.id && !dupPhones.includes(other)) dupPhones.push(other);
        }
        if (dupPhones.length) flags.push({ kind: 'phone', with: dupPhones.map(nameOf) });
        const nm = nameKey(r.name);
        if (nm) {
          const others = (byName[nm] || []).filter((x) => x !== r.id);
          if (others.length) flags.push({ kind: 'company', with: others.map(nameOf) });
        }
        r.flags = flags;
      }
      const summary = {
        total: rows.length,
        trial: rows.filter((r) => !r.owner && r.status === 'trial').length,
        active: rows.filter((r) => r.status === 'active').length,
        expired: rows.filter((r) => !r.owner && r.status === 'expired').length,
        expiring_soon: rows.filter((r) => !r.owner && r.status !== 'expired' && r.days_left <= 3).length,
        flagged: rows.filter((r) => r.flags.length).length,
        trial_days: trialDays(),
      };
      const rank = (r) => (r.owner ? 2 : r.status === 'expired' ? 0 : 1);
      rows.sort((a, b) => (rank(a) - rank(b)) || (a.days_left - b.days_left) || a.name.localeCompare(b.name));
      return { accounts: rows, summary };
    }

    if (p === '/api/owner/accounts' && req.method === 'GET') {
      if (!isOwner(me)) return send(res, 403, { error: 'الشاشة دي للمالك بس' });
      return send(res, 200, ownerAccountsPayload());
    }

    // تجديد: بيمد آخر يوم من آخر يوم ساري (مش من النهاردة) عشان مايضيعش أيام مدفوعة
    if (p === '/api/owner/renew' && req.method === 'POST') {
      if (!isOwner(me)) return send(res, 403, { error: 'التجديد للمالك بس' });
      const b = await readBody(req);
      const t = ownerTenant(b.type, b.id);
      if (!t) return send(res, 404, { error: 'الحساب مش موجود' });
      const days = Math.round(Number(b.days));
      if (!days || days < 1 || days > 3650) return send(res, 400, { error: 'المدة لازم تكون بين ١ و٣٦٥٠ يوم' });
      const end = tenantEnd(t);
      const baseMs = Math.max(Date.now(), end ? new Date(end).getTime() : 0);
      t.plan_until = new Date(baseMs + days * DAY_MS).toISOString();
      t.renewals = (Array.isArray(t.renewals) ? t.renewals : []).concat([{ at: now(), days, until: t.plan_until, by: me.username }]);
      ensureTrial(t, t.created_at || now());
      saveDb();
      return send(res, 200, { ok: true, account: ownerAccountRow(t, b.type) });
    }

    // إنهاء التجربة حالًا (أو على تاريخ معيّن) — للمالك، وبيفيد في الدعم والاختبار
    if (p === '/api/owner/trial-end' && req.method === 'POST') {
      if (!isOwner(me)) return send(res, 403, { error: 'للمالك بس' });
      const b = await readBody(req);
      const t = ownerTenant(b.type, b.id);
      if (!t) return send(res, 404, { error: 'الحساب مش موجود' });
      if (b.date) {
        const raw = String(b.date).trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return send(res, 400, { error: 'التاريخ لازم يكون بصيغة YYYY-MM-DD' });
        t.trial_ends_at = endOfDayCairo(raw);
      } else {
        t.trial_ends_at = new Date(Date.now() - 60 * 1000).toISOString();
      }
      if (b.clear_plan === true) t.plan_until = null;
      saveDb();
      return send(res, 200, { ok: true, account: ownerAccountRow(t, b.type) });
    }

    /* ==================== لوحة صاحب البرنامج: شركات / مدفوعات / إحصائيات ==================== */
    function ownerPayments() {
      db.payments = Array.isArray(db.payments) ? db.payments : [];
      return db.payments;
    }
    function sumAmounts(list) { return list.reduce((s, x) => s + (Number(x.amount) || 0), 0); }
    function payMonthOf(x) {
      if (x && /^\d{4}-\d{2}$/.test(String(x.period || ''))) return String(x.period);
      const iso = x && (x.paid_at || x.created_at);
      try { return dateKey(new Date(iso)).slice(0, 7); } catch (e) { return ''; }
    }
    function companyReps(cid) {
      return (db.users || []).filter((u) => u.company_id === cid && u.role === 'rep' && u.active !== false);
    }
    function companyPrice(c) {
      const b = c.billing || {};
      const fixed = Number(c.price_monthly) || 0;
      if (fixed > 0) return fixed;
      if (b.mode === 'package') return Number(b.package) || 0;
      return Math.round((Number(b.per_rep) || 0) * Math.max(companyReps(c.id).length, 1));
    }
    function companyPlanLabel(c) {
      if (c.plan) return String(c.plan);
      const b = c.billing || {};
      return b.mode === 'package' ? 'باقة شهرية' : 'بالمندوب';
    }
    function companyPayState(c) {
      if (c.active === false) return 'stopped';
      const nowMs = Date.now();
      const planMs = c.plan_until ? new Date(c.plan_until).getTime() : 0;
      const trialMs = c.trial_ends_at ? new Date(c.trial_ends_at).getTime() : 0;
      const due = ownerPayments().some((x) => x.company_id === c.id && x.status !== 'paid');
      if (planMs) return planMs > nowMs ? 'paid' : 'late';
      if (due) return 'late';
      if (trialMs) return trialMs > nowMs ? 'trial' : 'late';
      return 'late';
    }
    function lastPaymentOf(cid) {
      const list = ownerPayments()
        .filter((x) => x.company_id === cid)
        .sort((a, b) => String(a.paid_at || a.created_at).localeCompare(String(b.paid_at || b.created_at)));
      return list.length ? list[list.length - 1] : null;
    }
    function ownerCompanyRow(c) {
      const lp = lastPaymentOf(c.id);
      return {
        id: c.id, name: c.name || '', phone: c.phone || '',
        plan: companyPlanLabel(c), price: companyPrice(c),
        started_at: c.started_at || c.created_at || null,
        ends_at: tenantEnd(c), status: companyPayState(c),
        days_left: daysLeft(c), users: companyReps(c.id).length,
        active: c.active !== false,
        ref_code: c.ref_code || '', pay_token: c.pay_token || '',
        pay_url: c.pay_token ? ('/pay/' + c.pay_token) : '',
        pay_views: Number(c.pay_views) || 0, pay_viewed_at: c.pay_viewed_at || null,
        claims: claimsSummaryOf(c.id, dateKey(new Date())),
        client_type: c.client_type || 'pharmacy',
        client_terms: clientTermsOf(c),
        tab_perms: tabPermsOf({ company_id: c.id }, db),
        last_payment: lp
          ? { amount: Number(lp.amount) || 0, period: payMonthOf(lp), paid_at: lp.paid_at || lp.created_at || null, status: lp.status === 'paid' ? 'paid' : 'due' }
          : null,
      };
    }
    const MONTH_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    function monthLabelOf(key) { const m = Number(String(key).slice(5, 7)); return MONTH_AR[m - 1] || String(key); }
    function lastSixMonths() {
      const out = [];
      const base = new Date();
      for (let i = 5; i >= 0; i--) {
        const d = new Date(base.getFullYear(), base.getMonth() - i, 1);
        out.push(dateKey(d).slice(0, 7));
      }
      return out;
    }
    function monthLastDayIso(period) {
      const y = Number(period.slice(0, 4));
      const m = Number(period.slice(5, 7));
      const day = new Date(Date.UTC(y, m, 0)).getUTCDate();
      return endOfDayCairo(period + '-' + String(day).padStart(2, '0'));
    }

    /* --------------------------- المطالبات (تحصيلات) --------------------------- */
    const CLAIM_AGING = [
      { key: 'not_due', label: 'لسه ما استحقتش' },
      { key: 'b0_30', label: 'متأخر 1-30 يوم' },
      { key: 'b31_60', label: 'متأخر 31-60 يوم' },
      { key: 'b61_90', label: 'متأخر 61-90 يوم' },
      { key: 'b90', label: 'أكتر من ٩٠ يوم' },
    ];
    const CLAIM_STATUS_AR = {
      draft: 'مسودة', due: 'مستحقة', partial: 'مدفوعة جزئيًا',
      paid: 'مدفوعة', overdue: 'متأخرة', cancelled: 'ملغاة',
    };
    const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
    function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
    function claimsOf(companyId) {
      return (db.claims || []).filter((c) => !companyId || c.company_id === companyId);
    }
    function claimPaid(c) { return round2((c.payments || []).reduce((s, x) => s + (Number(x.amount) || 0), 0)); }
    function claimCalc(c, today) {
      const amount = round2(c.amount);
      const paid = claimPaid(c);
      const remaining = Math.max(0, round2(amount - paid));
      let status = 'due';
      if (c.status === 'cancelled') status = 'cancelled';
      else if (c.status === 'draft') status = 'draft';
      else if (remaining <= 0.009) status = 'paid';
      else if (c.due_date && c.due_date < today) status = 'overdue';
      else if (paid > 0) status = 'partial';
      const late = status === 'overdue' && c.due_date
        ? Math.max(0, Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(c.due_date + 'T00:00:00Z')) / 86400000))
        : 0;
      let bucket = 'closed';
      if (remaining > 0.009 && status !== 'cancelled' && status !== 'draft') {
        if (!c.due_date || c.due_date >= today) bucket = 'not_due';
        else if (late <= 30) bucket = 'b0_30';
        else if (late <= 60) bucket = 'b31_60';
        else if (late <= 90) bucket = 'b61_90';
        else bucket = 'b90';
      }
      return { amount, paid, remaining, status, late, bucket };
    }
    function claimRow(c, today) {
      const k = claimCalc(c, today);
      const co = (db.companies || []).find((x) => x.id === c.company_id) || {};
      return {
        id: c.id, no: c.no || '', company_id: c.company_id, company_name: co.name || '',
        period_from: c.period_from || '', period_to: c.period_to || '',
        amount: k.amount, paid: k.paid, remaining: k.remaining,
        due_date: c.due_date || '', status: k.status, status_label: CLAIM_STATUS_AR[k.status] || '',
        days_late: k.late, bucket: k.bucket, notes: c.notes || '', attachment: c.attachment || null,
        payments: (c.payments || []).slice().sort((a, b) => String(b.paid_at || '').localeCompare(String(a.paid_at || ''))),
        created_at: c.created_at || null, created_by: c.created_by || '',
        cancelled: c.status === 'cancelled', is_draft: c.status === 'draft',
      };
    }
    function claimTotalsOf(list, today) {
      const rows = list.map((c) => claimRow(c, today));
      const live = rows.filter((r) => r.status !== 'cancelled' && r.status !== 'draft');
      const open = live.filter((r) => r.status !== 'paid');
      const overdue = open.filter((r) => r.status === 'overdue');
      const aging = { not_due: 0, b0_30: 0, b31_60: 0, b61_90: 0, b90: 0 };
      for (const r of open) if (aging[r.bucket] != null) aging[r.bucket] = round2(aging[r.bucket] + r.remaining);
      return {
        rows,
        totals: {
          count: rows.length,
          open_count: open.length,
          amount: round2(live.reduce((s, r) => s + r.amount, 0)),
          paid: round2(live.reduce((s, r) => s + r.paid, 0)),
          remaining: round2(open.reduce((s, r) => s + r.remaining, 0)),
          overdue_remaining: round2(overdue.reduce((s, r) => s + r.remaining, 0)),
          overdue_count: overdue.length,
          cancelled_count: rows.filter((r) => r.status === 'cancelled').length,
        },
        aging,
      };
    }
    function nextClaimNo(companyId) {
      const prefix = 'CLM-' + dateKey(new Date()).slice(0, 4) + '-';
      const used = (db.claims || [])
        .filter((c) => c.company_id === companyId && String(c.no || '').startsWith(prefix))
        .map((c) => Number(String(c.no).slice(prefix.length)) || 0);
      return prefix + String((used.length ? Math.max.apply(null, used) : 0) + 1).padStart(4, '0');
    }
    function claimInPeriod(c, from, to) {
      const pf = c.period_from || '';
      const pt = c.period_to || pf;
      if (from && pt && pt < from) return false;
      if (to && pf && pf > to) return false;
      return true;
    }
    function claimsSummaryOf(companyId, today) {
      const t = claimTotalsOf(claimsOf(companyId), today);
      return { due: t.totals.remaining, overdue: t.totals.overdue_remaining, open: t.totals.open_count, count: t.totals.count };
    }
    function claimsXlsx(companyName, from, to, t) {
      const stamp = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const periodLabel = (from || to) ? ('من ' + (from || 'البداية') + ' إلى ' + (to || 'النهاردة')) : 'كل الفترات';
      const summaryRows = [
        ['عدد المطالبات', String(t.totals.count)],
        ['عدد المطالبات المفتوحة', String(t.totals.open_count)],
        ['إجمالي المطالبات', round2(t.totals.amount)],
        ['المحصّل', round2(t.totals.paid)],
        ['المتبقي (المستحق)', round2(t.totals.remaining)],
        ['منه متأخر', round2(t.totals.overdue_remaining)],
        ['عدد المتأخر', String(t.totals.overdue_count)],
        ['نسبة التحصيل %', t.totals.amount > 0 ? Math.round((t.totals.paid / t.totals.amount) * 1000) / 10 : 0],
      ];
      for (const a of CLAIM_AGING) summaryRows.push(['تأخير ' + a.label, round2(t.aging[a.key] || 0)]);
      const cols = [
        { title: 'رقم المطالبة', width: 16 }, { title: 'من', width: 12 }, { title: 'إلى', width: 12 },
        { title: 'المبلغ', width: 14, type: 'money' }, { title: 'المدفوع', width: 14, type: 'money' },
        { title: 'المتبقي', width: 14, type: 'money' }, { title: 'الاستحقاق', width: 12 },
        { title: 'الحالة', width: 14 }, { title: 'أيام التأخير', width: 12, type: 'int' },
        { title: 'شريحة التأخير', width: 16 }, { title: 'ملاحظات', width: 32 },
      ];
      const rows = t.rows.map((r) => [
        r.no, r.period_from, r.period_to, r.amount, r.paid, r.remaining, r.due_date,
        r.status_label, r.days_late,
        (CLAIM_AGING.find((a) => a.key === r.bucket) || {}).label || '—',
        r.notes,
      ]);
      rows.push(['', '', '', '', '', '', '', '', '', '', '']);
      rows.push(['الإجماليات', '', '', t.totals.amount, t.totals.paid, t.totals.remaining, '', '', t.totals.overdue_count, 'متأخر: ' + round2(t.totals.overdue_remaining), '']);
      return buildXlsx([
        {
          name: 'ملخص',
          title: 'ملخص مطالبات — ' + companyName,
          subtitle: periodLabel + ' • تاريخ التصدير: ' + stamp,
          columns: [{ title: 'البند', width: 30 }, { title: 'القيمة', width: 18, type: 'money' }],
          rows: summaryRows,
        },
        {
          name: 'المطالبات',
          title: 'مطالبات — ' + companyName,
          subtitle: periodLabel + ' • عدد المطالبات: ' + t.rows.length + ' • تاريخ التصدير: ' + stamp,
          columns: cols,
          rows: rows.length ? rows : [['مفيش مطالبات في الفترة دي', '', '', '', '', '', '', '', '', '', '']],
        },
      ]);
    }

    if (p === '/api/owner/overview' && req.method === 'GET') {
      if (!isOwner(me)) return send(res, 403, { error: 'الشاشة دي لصاحب البرنامج بس' });
      const today = dateKey(new Date());
      const thisMonth = today.slice(0, 7);
      const pays = ownerPayments();
      const paid = pays.filter((x) => x.status === 'paid');
      const due = pays.filter((x) => x.status !== 'paid');
      const rows = (db.companies || []).map(ownerCompanyRow);
      const lateRows = rows.filter((r) => r.status === 'late');
      const overdueAmount = lateRows.reduce((s, r) => {
        const mine = due.filter((x) => x.company_id === r.id);
        return s + (mine.length ? sumAmounts(mine) : r.price);
      }, 0);
      const months = lastSixMonths().map((k) => ({
        key: k, label: monthLabelOf(k),
        amount: sumAmounts(paid.filter((x) => payMonthOf(x) === k)),
      }));
      return send(res, 200, {
        currency: 'ج.م',
        revenue_month: sumAmounts(paid.filter((x) => payMonthOf(x) === thisMonth)),
        revenue_total: sumAmounts(paid),
        companies_total: rows.length,
        companies_active: rows.filter((r) => r.status === 'paid').length,
        companies_trial: rows.filter((r) => r.status === 'trial').length,
        companies_late: lateRows.length,
        overdue_amount: overdueAmount,
        claims: (() => {
          const ct = claimTotalsOf(claimsOf(''), today);
          return { outstanding: ct.totals.remaining, overdue: ct.totals.overdue_remaining, open_count: ct.totals.open_count, count: ct.totals.count, aging: ct.aging };
        })(),
        users_total: (db.users || []).length,
        users_active: (db.users || []).filter((u) => u.active !== false).length,
        today: {
          visits: (db.visits || []).filter((v) => dateKey(new Date(v.created_at)) === today).length,
          orders: (db.orders || []).filter((o) => dateKey(new Date(o.created_at)) === today).length,
          collections: (db.collections || []).filter((c) => dateKey(new Date(c.created_at)) === today).length,
        },
        months,
      });
    }

    if (p === '/api/owner/companies' && req.method === 'GET') {
      if (!isOwner(me)) return send(res, 403, { error: 'الشاشة دي لصاحب البرنامج بس' });
      let touched = false;
      for (const c of db.companies || []) { if (ensurePayIds(c)) touched = true; }
      if (touched) saveDb();
      const rows = (db.companies || []).map(ownerCompanyRow);
      return send(res, 200, {
        companies: rows,
        totals: { monthly: rows.filter((r) => r.status !== 'stopped').reduce((s, r) => s + r.price, 0) },
      });
    }

    if (p === '/api/owner/companies' && req.method === 'POST') {
      if (!isOwner(me)) return send(res, 403, { error: 'إضافة شركة لصاحب البرنامج بس' });
      const b = await readBody(req);
      const name = String(b.name || '').trim();
      if (!name) return send(res, 400, { error: 'اكتب اسم الشركة' });
      if ((db.companies || []).some((c) => String(c.name || '').trim() === name)) return send(res, 400, { error: 'الشركة موجودة بالفعل' });
      const price = Math.max(0, Math.round((Number(b.price) || 0) * 100) / 100);
      const startedAt = /^\d{4}-\d{2}-\d{2}$/.test(String(b.started_at || '')) ? endOfDayCairo(String(b.started_at)) : now();
      const c = {
        id: id('co'), name, phone: normPhone(b.phone) || '',
        client_type: CLIENT_TYPES.some((t) => t.code === b.client_type) ? b.client_type : 'pharmacy',
        plan: String(b.plan || 'باقة شهرية').slice(0, 40),
        price_monthly: price,
        billing: { mode: 'package', per_rep: 0, package: price },
        started_at: startedAt,
        created_at: now(),
      };
      ensurePayIds(c);
      const days = Math.round(Number(b.days) || 0);
      if (days > 0) c.plan_until = plusDays(now(), days);
      ensureTrial(c, c.created_at);
      if (b.trial === false) { c.trial_started_at = null; c.trial_ends_at = null; }
      db.companies = db.companies || [];
      db.companies.push(c);
      saveDb();
      return send(res, 200, { company: ownerCompanyRow(c) });
    }

    const ocM = /^\/api\/owner\/companies\/([\w]+)$/.exec(p);
    if (ocM && req.method === 'PATCH') {
      if (!isOwner(me)) return send(res, 403, { error: 'تعديل الشركة لصاحب البرنامج بس' });
      const c = (db.companies || []).find((x) => x.id === ocM[1]);
      if (!c) return send(res, 404, { error: 'الشركة مش موجودة' });
      const b = await readBody(req);
      if (b.name != null) {
        const nm = String(b.name).trim();
        if (!nm) return send(res, 400, { error: 'اسم الشركة مينفعش يبقى فاضي' });
        if ((db.companies || []).some((x) => x.id !== c.id && String(x.name || '').trim() === nm)) return send(res, 400, { error: 'فيه شركة بنفس الاسم' });
        c.name = nm;
      }
      if (b.phone != null) c.phone = normPhone(b.phone) || '';
      if (b.client_type != null && CLIENT_TYPES.some((t) => t.code === b.client_type)) c.client_type = b.client_type;
      if (b.plan != null) c.plan = String(b.plan).slice(0, 40);
      if (b.price != null) {
        const pr = Math.max(0, Math.round((Number(b.price) || 0) * 100) / 100);
        c.price_monthly = pr;
        c.billing = { mode: 'package', per_rep: 0, package: pr };
      }
      if (b.started_at != null && /^\d{4}-\d{2}-\d{2}$/.test(String(b.started_at))) c.started_at = endOfDayCairo(String(b.started_at));
      if (b.ends_at != null && /^\d{4}-\d{2}-\d{2}$/.test(String(b.ends_at))) c.plan_until = endOfDayCairo(String(b.ends_at));
      if (b.active === true || b.active === false) c.active = b.active;
      if (b.tab_perms && typeof b.tab_perms === 'object') {
        const next = {};
        for (const k of TAB_KEYS) next[k] = b.tab_perms[k] !== false;
        c.tab_perms = next;
      }
      saveDb();
      return send(res, 200, { company: ownerCompanyRow(c) });
    }

    /* --------------------------- مسح البيانات التجريبية --------------------------- */
    if (p === '/api/owner/wipe-demo' && req.method === 'POST') {
      if (!isOwner(me)) return send(res, 403, { error: 'المسح لصاحب البرنامج بس' });
      const b = await readBody(req);
      if (String(b.confirm || '') !== 'WIPE') return send(res, 400, { error: 'اكتب WIPE للتأكيد' });
      const cleared = {};
      const emptyArr = ['visits', 'orders', 'collections', 'claims', 'payments', 'deals', 'pharmacies',
        'notifications', 'offers', 'offer_actions', 'codings', 'suggestions', 'announcements', 'location_requests'];
      for (const k of emptyArr) {
        cleared[k] = (db[k] || []).length;
        db[k] = [];
      }
      cleared.shifts = Object.keys(db.shifts || {}).length;
      db.shifts = {};
      const before = (db.users || []).length;
      db.users = (db.users || []).filter((u) => isOwner(u));
      cleared.users = before - db.users.length;
      saveDb();
      return send(res, 200, { ok: true, cleared, users_left: db.users.length, companies_left: (db.companies || []).length });
    }

    /* --------------------------- الخرائط (تاب مستقل) --------------------------- */
    if (p === '/api/ops/maps/visits' && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الخرائط لمسئول الشركة بس' });
      const from = isDay(q.get('from')) ? String(q.get('from')) : dateKey(new Date(Date.now() - 29 * 864e5));
      const to = isDay(q.get('to')) ? String(q.get('to')) : dateKey();
      const sc = repIdsInScope(me);
      const repName = new Map((db.users || []).map((u) => [u.id, u.name]));
      const list = (db.visits || []).filter((v) => {
        const d = dateKey(new Date(v.created_at));
        if (d < from || d > to) return false;
        if (sc !== null && !sc.has(v.rep_id)) return false;
        return true;
      }).map((v) => {
        const ph = v.pharmacy_id ? (db.pharmacies || []).find((x) => x.id === v.pharmacy_id) : null;
        const lat = v.lat != null ? Number(v.lat) : (ph ? Number(ph.lat) : null);
        const lng = v.lng != null ? Number(v.lng) : (ph ? Number(ph.lng) : null);
        return {
          id: v.id, lat, lng,
          client: (ph && ph.name) || v.pharmacy_name || 'عميل غير مسجلة',
          rep_id: v.rep_id, rep_name: repName.get(v.rep_id) || '',
          date: dateKey(new Date(v.created_at)), time: timeLabel(v.created_at),
          coded: !!(ph && ph.status === 'approved'),
        };
      }).filter((x) => x.lat != null && x.lng != null);
      return send(res, 200, { from, to, count: list.length, visits: list });
    }

    if (p === '/api/ops/maps/routes' && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الخرائط لمسؤول الشركة بس' });
      const from = isDay(q.get('from')) ? String(q.get('from')) : dateKey();
      const to = isDay(q.get('to')) ? String(q.get('to')) : from;
      const repId = String(q.get('rep_id') || '');
      const sc = repIdsInScope(me);
      const days = [];
      let cur = new Date(from + 'T00:00:00');
      const end = new Date(to + 'T00:00:00');
      while (cur <= end && days.length < 31) {
        days.push(dateKey(cur));
        cur = new Date(cur.getTime() + 864e5);
      }
      const byRep = new Map();
      for (const d of days) {
        const pts = await TRACK.day(d);
        for (const pt of pts) {
          if (sc !== null && !sc.has(pt.rep_id)) continue;
          if (repId && repId !== 'all' && pt.rep_id !== repId) continue;
          if (!byRep.has(pt.rep_id)) byRep.set(pt.rep_id, []);
          byRep.get(pt.rep_id).push({ lat: Number(pt.lat), lng: Number(pt.lng), ts: pt.ts, date: d });
        }
      }
      const repName = new Map((db.users || []).map((u) => [u.id, u.name]));
      const routes = [...byRep.entries()].map(([rid, pts]) => {
        pts.sort((a, b2) => String(a.ts).localeCompare(String(b2.ts)));
        return { rep_id: rid, rep_name: repName.get(rid) || rid, count: pts.length, points: pts.slice(0, 2000) };
      });
      const reps = (db.users || []).filter((u) => roleOf(u) === 'rep' && (sc === null || sc.has(u.id)))
        .map((u) => ({ id: u.id, name: u.name, area: u.area || '' }));
      return send(res, 200, { from, to, reps, routes });
    }

    if (p === '/api/ops/maps/live' && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الخرائط لمسؤول الشركة بس' });
      const sc = repIdsInScope(me);
      const today = dateKey();
      const pts = await TRACK.day(today);
      const lastByRep = new Map();
      for (const pt of pts) {
        if (sc !== null && !sc.has(pt.rep_id)) continue;
        const prev = lastByRep.get(pt.rep_id);
        if (!prev || String(pt.ts) > String(prev.ts)) lastByRep.set(pt.rep_id, pt);
      }
      const rows = (db.users || []).filter((u) => roleOf(u) === 'rep' && (sc === null || sc.has(u.id))).map((u) => {
        const sh = shiftOf(u.id);
        const pt = lastByRep.get(u.id) || null;
        const lastSeen = pt ? pt.ts : (sh && sh.last_seen ? sh.last_seen : null);
        const mins = lastSeen ? Math.round((Date.now() - new Date(lastSeen).getTime()) / 60000) : null;
        return {
          id: u.id, name: u.name, area: u.area || '',
          shift_active: !!(sh && sh.active),
          lat: pt ? Number(pt.lat) : (sh && sh.last_lat != null ? Number(sh.last_lat) : null),
          lng: pt ? Number(pt.lng) : (sh && sh.last_lng != null ? Number(sh.last_lng) : null),
          last_seen: lastSeen, minutes_ago: mins,
          state: !lastSeen ? 'never' : mins <= 10 ? 'online' : mins <= 45 ? 'late' : 'offline',
        };
      });
      return send(res, 200, { today, reps: rows });
    }

    /* --------------------- ملف عملاء الشركة (للمالك) --------------------- */
    function companyClientsOf(cid) {
      const co = (db.companies || []).find((c) => c.id === cid);
      if (!co) return { co: null, list: [] };
      const brs = new Set((db.users || []).filter((u) => u.company_id === cid).flatMap((u) => branchesOf(u)));
      const ids = new Set((db.users || []).filter((u) => u.company_id === cid).map((u) => u.id));
      const list = (db.pharmacies || []).filter((ph) => ph.company_id === cid || brs.has(ph.area) || ids.has(ph.created_by));
      return { co, list };
    }
    function clientRow(ph) {
      return {
        id: ph.id, name: ph.name || '', type: ph.type || 'pharmacy', type_label: clientTypeLabel(ph.type),
        address: ph.address || '', phone: ph.phone || '', contact_name: ph.contact_name || '',
        area: ph.area || '', status: ph.status || '', created_at: ph.created_at || null,
        info_updated_at: ph.info_updated_at || null, info_updated_by: ph.info_updated_by || '',
      };
    }
    const occM = /^\/api\/owner\/companies\/([\w]+)\/clients$/.exec(p);
    if (occM && req.method === 'GET') {
      if (!isOwner(me)) return send(res, 403, { error: 'ملف العملاء لصاحب البرنامج بس' });
      const { co, list } = companyClientsOf(occM[1]);
      if (!co) return send(res, 404, { error: 'الشركة مش موجودة' });
      return send(res, 200, {
        company: { id: co.id, name: co.name || '', client_terms: clientTermsOf(co) },
        clients: list.map(clientRow), count: list.length,
        types: CLIENT_TYPES.map((t) => ({ code: t.code, label: t.label, plural: t.plural })),
      });
    }
    if (p === '/api/owner/clients.xlsx' && req.method === 'GET') {
      if (!isOwner(me)) return send(res, 403, { error: 'التصدير لصاحب البرنامج بس' });
      const cid = String(q.get('company_id') || '');
      const { co, list } = companyClientsOf(cid);
      if (!co) return send(res, 400, { error: 'اختار الشركة' });
      const terms = clientTermsOf(co);
      const rows = list.map((ph) => [ph.name || '', clientTypeLabel(ph.type), ph.contact_name || '', ph.phone || '', ph.address || '', ph.area || '', ph.status === 'approved' ? 'معتمد' : ph.status === 'pending' ? 'بانتظار الاعتماد' : (ph.status || '')]);
      const buf = buildXlsx([{
        name: terms.plural,
        title: terms.plural + ' — ' + (co.name || ''),
        subtitle: 'عدد العملاء: ' + list.length + ' • تاريخ التصدير: ' + dateKey(new Date()),
        columns: [
          { title: 'اسم العميل', width: 28 }, { title: 'النوع', width: 12 }, { title: 'المسئول', width: 18 },
          { title: 'التليفون', width: 16 }, { title: 'العنوان', width: 34 }, { title: 'الفرع', width: 14 }, { title: 'الحالة', width: 16 },
        ],
        rows: rows.length ? rows : [['مفيش عملاء لسه', '', '', '', '', '', '']],
      }]);
      const fname = 'عملاء-' + safeFilePart(co.name || 'شركة') + '-' + dateKey(new Date()) + '.xlsx';
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="clients.xlsx"; filename*=UTF-8''${encodeURIComponent(fname)}`,
        'Content-Length': buf.length, 'Cache-Control': 'no-store',
      });
      return res.end(buf);
    }

    /* --------------------------- مسارات المطالبات --------------------------- */
    if (p === '/api/owner/claims' && req.method === 'GET') {
      if (!isOwner(me)) return send(res, 403, { error: 'المطالبات لصاحب البرنامج بس' });
      const today = dateKey(new Date());
      const cid = String(q.get('company_id') || '');
      const from = isDay(q.get('from')) ? String(q.get('from')) : '';
      const to = isDay(q.get('to')) ? String(q.get('to')) : '';
      const st = String(q.get('status') || '');
      let list = claimsOf(cid).filter((c) => claimInPeriod(c, from, to));
      if (st && st !== 'all') {
        list = list.filter((c) => {
          const r = claimRow(c, today);
          return st === 'open'
            ? (r.status !== 'paid' && r.status !== 'cancelled' && r.status !== 'draft')
            : st === 'closed' ? (r.status === 'paid' || r.status === 'cancelled')
              : r.status === st;
        });
      }
      const t = claimTotalsOf(list, today);
      t.rows.sort((a, b) => String(b.period_to || '').localeCompare(String(a.period_to || '')) || String(b.no).localeCompare(String(a.no)));
      return send(res, 200, {
        currency: 'ج.م', company_id: cid, from, to, status: st || 'all',
        claims: t.rows, totals: t.totals, aging: t.aging, aging_labels: CLAIM_AGING,
        statuses: Object.keys(CLAIM_STATUS_AR).map((k) => ({ key: k, label: CLAIM_STATUS_AR[k] })),
        companies: (db.companies || []).map((c) => ({ id: c.id, name: c.name || '' })),
      });
    }

    if (p === '/api/owner/claims' && req.method === 'POST') {
      if (!isOwner(me)) return send(res, 403, { error: 'المطالبات لصاحب البرنامج بس' });
      const b = await readBody(req);
      const cid = String(b.company_id || '');
      const co = (db.companies || []).find((c) => c.id === cid);
      if (!co) return send(res, 400, { error: 'اختار الشركة الأول' });
      const amount = round2(b.amount);
      if (!(amount > 0)) return send(res, 400, { error: 'اكتب مبلغ المطالبة' });
      const today = dateKey(new Date());
      const from = isDay(b.period_from) ? String(b.period_from) : today;
      const to = isDay(b.period_to) ? String(b.period_to) : from;
      if (to < from) return send(res, 400, { error: 'نهاية الفترة قبل بدايتها' });
      const due = isDay(b.due_date) ? String(b.due_date) : to;
      const c = {
        id: id('clm'), no: nextClaimNo(cid), company_id: cid,
        period_from: from, period_to: to, amount, due_date: due,
        status: b.status === 'draft' ? 'draft' : 'due',
        notes: String(b.notes || '').slice(0, 500),
        attachment: b.attachment && b.attachment.name
          ? { name: String(b.attachment.name).slice(0, 80), path: String(b.attachment.path || '').slice(0, 300) }
          : null,
        payments: [], created_at: now(), created_by: me.username,
      };
      db.claims = db.claims || [];
      db.claims.push(c);
      saveDb();
      return send(res, 200, { claim: claimRow(c, today) });
    }

    const clmM = /^\/api\/owner\/claims\/([\w]+)$/.exec(p);
    if (clmM && req.method === 'PATCH') {
      if (!isOwner(me)) return send(res, 403, { error: 'المطالبات لصاحب البرنامج بس' });
      const c = (db.claims || []).find((x) => x.id === clmM[1]);
      if (!c) return send(res, 404, { error: 'المطالبة مش موجودة' });
      const b = await readBody(req);
      if (b.amount != null) {
        const amount = round2(b.amount);
        if (!(amount > 0)) return send(res, 400, { error: 'المبلغ لازم يكون أكبر من صفر' });
        if (amount + 0.01 < claimPaid(c)) return send(res, 400, { error: 'المبلغ أقل من اللي اتحصّل بالفعل' });
        c.amount = amount;
      }
      if (isDay(b.period_from)) c.period_from = String(b.period_from);
      if (isDay(b.period_to)) c.period_to = String(b.period_to);
      if (isDay(b.due_date)) c.due_date = String(b.due_date);
      if (b.notes != null) c.notes = String(b.notes).slice(0, 500);
      if (b.status === 'cancelled' || b.status === 'due' || b.status === 'draft') c.status = b.status;
      if (b.attachment !== undefined) {
        c.attachment = b.attachment && b.attachment.name
          ? { name: String(b.attachment.name).slice(0, 80), path: String(b.attachment.path || '').slice(0, 300) }
          : null;
      }
      c.updated_at = now();
      saveDb();
      return send(res, 200, { claim: claimRow(c, dateKey(new Date())) });
    }

    const clmPayM = /^\/api\/owner\/claims\/([\w]+)\/payments$/.exec(p);
    if (clmPayM && req.method === 'POST') {
      if (!isOwner(me)) return send(res, 403, { error: 'المطالبات لصاحب البرنامج بس' });
      const c = (db.claims || []).find((x) => x.id === clmPayM[1]);
      if (!c) return send(res, 404, { error: 'المطالبة مش موجودة' });
      const b = await readBody(req);
      const today = dateKey(new Date());
      const k = claimCalc(c, today);
      if (k.status === 'cancelled') return send(res, 400, { error: 'المطالبة ملغاة' });
      const amount = round2(b.amount);
      if (!(amount > 0)) return send(res, 400, { error: 'اكتب مبلغ الدفعة' });
      if (amount > k.remaining + 0.01) return send(res, 400, { error: 'المبلغ أكبر من المتبقي (' + k.remaining + ')' });
      c.payments = c.payments || [];
      c.payments.push({
        id: id('cp'), amount,
        paid_at: isDay(b.paid_at) ? String(b.paid_at) : today,
        method: ['cash', 'instapay', 'bank', 'cheque', 'other'].includes(b.method) ? b.method : 'cash',
        note: String(b.note || '').slice(0, 200),
        at: now(), by: me.username,
      });
      saveDb();
      return send(res, 200, { claim: claimRow(c, today) });
    }

    const clmPayDelM = /^\/api\/owner\/claims\/([\w]+)\/payments\/([\w]+)$/.exec(p);
    if (clmPayDelM && req.method === 'DELETE') {
      if (!isOwner(me)) return send(res, 403, { error: 'المطالبات لصاحب البرنامج بس' });
      const c = (db.claims || []).find((x) => x.id === clmPayDelM[1]);
      if (!c) return send(res, 404, { error: 'المطالبة مش موجودة' });
      const before = (c.payments || []).length;
      c.payments = (c.payments || []).filter((x) => x.id !== clmPayDelM[2]);
      if (c.payments.length === before) return send(res, 404, { error: 'الدفعة مش موجودة' });
      saveDb();
      return send(res, 200, { claim: claimRow(c, dateKey(new Date())) });
    }

    if (p === '/api/owner/claims.xlsx' && req.method === 'GET') {
      if (!isOwner(me)) return send(res, 403, { error: 'التصدير لصاحب البرنامج بس' });
      const today = dateKey(new Date());
      const cid = String(q.get('company_id') || '');
      const from = isDay(q.get('from')) ? String(q.get('from')) : '';
      const to = isDay(q.get('to')) ? String(q.get('to')) : '';
      const co = (db.companies || []).find((c) => c.id === cid);
      if (!co) return send(res, 400, { error: 'اختار الشركة' });
      const t = claimTotalsOf(claimsOf(cid).filter((c) => claimInPeriod(c, from, to)), today);
      t.rows.sort((a, b) => String(a.period_to || '').localeCompare(String(b.period_to || '')) || String(a.no).localeCompare(String(b.no)));
      const buf = claimsXlsx(co.name || 'شركة', from, to, t);
      const fname = 'مطالبات-' + safeFilePart(co.name || 'شركة') + '-' + (from || 'البداية') + '-' + (to || today) + '.xlsx';
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="claims.xlsx"; filename*=UTF-8''${encodeURIComponent(fname)}`,
        'Content-Length': buf.length,
        'Cache-Control': 'no-store',
      });
      return res.end(buf);
    }

    if (p === '/api/owner/users' && req.method === 'GET') {
      if (!isOwner(me)) return send(res, 403, { error: 'الشاشة دي لصاحب البرنامج بس' });
      const coName = (cid) => ((db.companies || []).find((c) => c.id === cid) || {}).name || '';
      return send(res, 200, {
        users: (db.users || []).map((u) => ({
          employee_code: u.employee_code || '',
          id: u.id, name: u.name || '', username: u.username || '', role: u.role || 'rep',
          owner: isOwner(u), company_id: u.company_id || null, company_name: coName(u.company_id),
          active: u.active !== false, phone: u.phone || '',
        })),
        companies: (db.companies || []).map((c) => ({ id: c.id, name: c.name || '' })),
      });
    }

    // إعادة تعيين كلمة مرور مستخدم — المالك لأي حد، ومسئول الشركة لمستخدمين شركته بس.
    // الباسورد المؤقت ثابت (1234) والتغيير إجباري أول دخول.
    const rpM = /^\/api\/(?:owner\/)?users\/([\w]+)\/reset-password$/.exec(p);
    if (rpM && req.method === 'POST') {
      const u = (db.users || []).find((x) => x.id === rpM[1]);
      if (!u) return send(res, 404, { error: 'المستخدم مش موجود' });
      if (isOwner(u)) return send(res, 400, { error: 'باسورد المالك بيتغير من «كلمة مروري»' });
      const companyAdmin = isAdmin(me) && !isOwner(me) && !!me.company_id && u.company_id === me.company_id;
      if (!isOwner(me) && !companyAdmin) {
        return send(res, 403, { error: 'إعادة التعيين لصاحب البرنامج أو مسئول الشركة بس' });
      }
      if (!isOwner(me) && (isSuper(u) || u.role === 'admin')) {
        return send(res, 403, { error: 'مش من حقك تعيد تعيين حساب مدير' });
      }
      u.password = RESET_PASSWORD;
      u.must_change_password = true;
      u.password_reset_at = now();
      u.password_reset_by = me.username;
      u.password_reset_by_name = me.name || me.username;
      u.password_reset_forced = true;
      saveDb();
      return send(res, 200, {
        ok: true, password: RESET_PASSWORD, must_change_password: true,
        user: { id: u.id, name: u.name || '', username: u.username || '' },
        reset_at: u.password_reset_at,
        reset_by: { username: me.username, name: me.name || me.username, owner: isOwner(me) },
      });
    }

    if (p === '/api/owner/users' && req.method === 'POST') {
      if (!isOwner(me)) return send(res, 403, { error: 'إضافة مستخدمين لصاحب البرنامج بس' });
      const b = await readBody(req);
      const name = String(b.name || '').trim();
      const username = String(b.username || '').trim().toLowerCase();
      const password = String(b.password || '').trim();
      if (!name || !username || password.length < 4) return send(res, 400, { error: 'الاسم واسم الدخول وكلمة مرور ٤ حروف على الأقل' });
      if (username === OWNER_USERNAME) return send(res, 400, { error: 'اسم الدخول ده محجوز للمالك' });
      if ((db.users || []).some((u) => u.username === username)) return send(res, 400, { error: 'اسم المستخدم مستخدم بالفعل' });
      const cid = b.company_id ? String(b.company_id) : null;
      if (cid && !(db.companies || []).some((c) => c.id === cid)) return send(res, 404, { error: 'الشركة مش موجودة' });
      const role = ['rep', 'admin', 'super'].includes(b.role) ? b.role : 'rep';
      const empCode = normEmpCode(b.employee_code);
      if (b.employee_code && !empCode) return send(res, 400, { error: 'الكود الوظيفي لازم حروف أو أرقام إنجليزي' });
      if (empCodeTaken(empCode)) return send(res, 400, { error: 'الكود الوظيفي مستخدم بالفعل' });
      if (empCode && (db.users || []).some((x) => x.username === empCode.toLowerCase())) {
        return send(res, 400, { error: 'الكود الوظيفي متعارض مع اسم دخول موجود' });
      }
      const u = {
        id: id('u'), name, username, password, role, company_id: cid,
        employee_code: empCode || '',
        phone: normPhone(b.phone) || '', active: true, created_at: now(),
      };
      ensureTrial(u, u.created_at);
      db.users = db.users || [];
      db.users.push(u);
      saveDb();
      return send(res, 200, { user: { id: u.id, name: u.name, username: u.username, role: u.role, company_id: cid } });
    }

    const ouM = /^\/api\/owner\/users\/([\w]+)$/.exec(p);
    if (ouM && req.method === 'PATCH') {
      if (!isOwner(me)) return send(res, 403, { error: 'تعديل المستخدمين لصاحب البرنامج بس' });
      const u = (db.users || []).find((x) => x.id === ouM[1]);
      if (!u) return send(res, 404, { error: 'المستخدم مش موجود' });
      const b = await readBody(req);
      if (isOwner(u) && u.id === me.id && b.active === false) return send(res, 400, { error: 'مش ممكن توقف حسابك انت' });
      if (b.active === true || b.active === false) u.active = b.active;
      if (b.company_id !== undefined) {
        const cid = b.company_id ? String(b.company_id) : null;
        if (cid && !(db.companies || []).some((c) => c.id === cid)) return send(res, 404, { error: 'الشركة مش موجودة' });
        u.company_id = cid;
      }
      saveDb();
      return send(res, 200, { user: { id: u.id, active: u.active !== false, company_id: u.company_id || null } });
    }

    if (p === '/api/owner/pending' && req.method === 'GET') {
      if (!isOwner(me)) return send(res, 403, { error: 'الشاشة دي لصاحب البرنامج بس' });
      let touched = false;
      for (const c of db.companies || []) { if (ensurePayIds(c)) touched = true; }
      if (touched) saveDb();
      const rows = (db.companies || [])
        .map((c) => {
          const due = payDueOf(c);
          return {
            id: c.id, name: c.name || '', ref_code: c.ref_code || '', pay_url: '/pay/' + (c.pay_token || ''),
            amount: due.amount, period: due.period, status: companyPayStateLite(c),
            pay_views: Number(c.pay_views) || 0, pay_viewed_at: c.pay_viewed_at || null,
            plan: c.plan || '', phone: c.phone || '',
          };
        })
        .filter((r) => r.amount > 0 || r.pay_views > 0 || r.status === 'late');
      return send(res, 200, { pending: rows, instapay: (settings().instapay_address || '') });
    }

    if (p === '/api/owner/payments' && req.method === 'GET') {
      if (!isOwner(me)) return send(res, 403, { error: 'الشاشة دي لصاحب البرنامج بس' });
      const period = String(q.get('period') || '');
      const all = ownerPayments();
      let list = all.slice();
      if (period) list = list.filter((x) => payMonthOf(x) === period);
      list.sort((a, b) => String(b.paid_at || b.created_at).localeCompare(String(a.paid_at || a.created_at)));
      const nameOf = (cid) => ((db.companies || []).find((c) => c.id === cid) || {}).name || '—';
      const thisMonth = dateKey(new Date()).slice(0, 7);
      return send(res, 200, {
        payments: list.map((x) => ({
          id: x.id, company_id: x.company_id, company_name: nameOf(x.company_id),
          amount: Number(x.amount) || 0, period: payMonthOf(x),
          paid_at: x.paid_at || null, method: x.method || '', status: x.status === 'paid' ? 'paid' : 'due',
          note: x.note || '',
        })),
        totals: {
          paid: sumAmounts(all.filter((x) => x.status === 'paid')),
          due: sumAmounts(all.filter((x) => x.status !== 'paid')),
          month: sumAmounts(all.filter((x) => x.status === 'paid' && payMonthOf(x) === thisMonth)),
          month_due: sumAmounts(all.filter((x) => x.status !== 'paid' && payMonthOf(x) === thisMonth)),
        },
        periods: [...new Set(all.map((x) => payMonthOf(x)).filter(Boolean))].sort().reverse(),
        this_month: thisMonth,
      });
    }

    if (p === '/api/owner/payments' && req.method === 'POST') {
      if (!isOwner(me)) return send(res, 403, { error: 'تسجيل الدفعات لصاحب البرنامج بس' });
      const b = await readBody(req);
      const c = (db.companies || []).find((x) => x.id === String(b.company_id || ''));
      if (!c) return send(res, 400, { error: 'اختار الشركة' });
      const amount = Math.round((Number(b.amount) || 0) * 100) / 100;
      if (!(amount > 0)) return send(res, 400, { error: 'اكتب مبلغ صحيح' });
      const period = /^\d{4}-\d{2}$/.test(String(b.period || '')) ? String(b.period) : dateKey(new Date()).slice(0, 7);
      const isDue = b.status === 'due';
      const rec = {
        id: id('pay'), company_id: c.id, amount, period,
        method: String(b.method || 'كاش').slice(0, 30),
        status: isDue ? 'due' : 'paid',
        note: String(b.note || '').slice(0, 200),
        paid_at: isDue ? null : (b.paid_at ? new Date(b.paid_at).toISOString() : now()),
        created_at: now(), created_by: me.username,
      };
      // لو فيه دفعة مستنية لنفس الشركة ونفس الشهر، بنأكدها بدل ما نضيف واحدة جديدة
      const existingDue = isDue ? null : ownerPayments().find((x) => x.company_id === c.id && x.status !== 'paid' && payMonthOf(x) === period);
      if (existingDue) {
        existingDue.amount = amount;
        existingDue.method = rec.method;
        existingDue.status = 'paid';
        existingDue.paid_at = rec.paid_at;
        existingDue.note = rec.note || existingDue.note || '';
        existingDue.confirmed_at = now();
        existingDue.confirmed_by = me.username;
      } else {
        ownerPayments().push(rec);
      }
      const savedRec = existingDue || rec;
      if (!isDue) {
        const endIso = monthLastDayIso(period);
        if (!c.plan_until || new Date(c.plan_until).getTime() < new Date(endIso).getTime()) c.plan_until = endIso;
        if (c.active === false) c.active = true;
      }
      saveDb();
      return send(res, 200, { payment: savedRec, company: ownerCompanyRow(c) });
    }

    const payM = /^\/api\/owner\/payments\/([\w]+)$/.exec(p);
    if (payM && req.method === 'DELETE') {
      if (!isOwner(me)) return send(res, 403, { error: 'حذف الدفعات لصاحب البرنامج بس' });
      const rec = ownerPayments().find((x) => x.id === payM[1]);
      if (!rec) return send(res, 404, { error: 'الدفعة مش موجودة' });
      db.payments = ownerPayments().filter((x) => x.id !== rec.id);
      saveDb();
      return send(res, 200, { ok: true });
    }

    if (p === '/api/owner/settings' && req.method === 'GET') {
      if (!isOwner(me)) return send(res, 403, { error: 'الإعدادات دي لصاحب البرنامج بس' });
      const s2 = settings();
      return send(res, 200, {
        settings: {
          sub_price: Number(s2.sub_price) > 0 ? Number(s2.sub_price) : 250,
          trial_days: trialDays(),
          renew_contact: s2.renew_contact || s2.trial_contact || '',
          email_notify: s2.email_notify !== false,
          instapay_address: s2.instapay_address || '',
          instapay_link: s2.instapay_link || '',
          geofence_m: Number(s2.geofence_m) >= 30 ? Number(s2.geofence_m) : GEOFENCE_M,
        },
        db: { mode: STORE.MODE, status: dbStatus },
      });
    }

    if (p === '/api/owner/settings' && req.method === 'POST') {
      if (!isOwner(me)) return send(res, 403, { error: 'الإعدادات دي لصاحب البرنامج بس' });
      const b = await readBody(req);
      const s2 = settings();
      if (b.sub_price != null) s2.sub_price = Math.max(0, Math.round(Number(b.sub_price) || 0));
      if (b.trial_days != null) s2.trial_days = Math.max(1, Math.min(365, Math.round(Number(b.trial_days) || 14)));
      if (b.renew_contact != null) {
        s2.renew_contact = normPhone(b.renew_contact) || '';
        if (s2.renew_contact) s2.trial_contact = s2.renew_contact;
      }
      if (b.email_notify != null) s2.email_notify = !!b.email_notify;
      if (b.instapay_address != null) s2.instapay_address = String(b.instapay_address).trim().slice(0, 80);
      if (b.instapay_link != null) s2.instapay_link = String(b.instapay_link).trim().slice(0, 300);
      if (b.geofence_m != null) s2.geofence_m = Math.max(30, Math.min(1000, Math.round(Number(b.geofence_m) || 50)));
      db.settings = s2;
      saveDb();
      return send(res, 200, { settings: { sub_price: s2.sub_price, trial_days: trialDays(), renew_contact: s2.renew_contact || '', email_notify: s2.email_notify !== false, instapay_address: s2.instapay_address || '', instapay_link: s2.instapay_link || '', geofence_m: Number(s2.geofence_m) >= 30 ? Number(s2.geofence_m) : GEOFENCE_M } });
    }

    // بيانات عيّنة (بتشتغل مرة واحدة بس لو مفيش شركات ولا دفعات)
    if (p === '/api/owner/seed-demo' && req.method === 'POST') {
      if (!isOwner(me)) return send(res, 403, { error: 'ده لصاحب البرنامج بس' });
      if ((db.companies || []).length || ownerPayments().length) return send(res, 200, { ok: true, skipped: true });
      db.companies = db.companies || [];
      const mk = (name, phone, plan, price, startedAt, planUntil, trial) => {
        const c = { id: id('co'), name, phone, plan, price_monthly: price, billing: { mode: 'package', per_rep: 0, package: price }, started_at: endOfDayCairo(startedAt), created_at: now() };
        ensurePayIds(c);
        if (planUntil) c.plan_until = endOfDayCairo(planUntil);
        if (trial) { c.trial_started_at = endOfDayCairo(startedAt); c.trial_ends_at = plusDays(c.trial_started_at, trialDays()); }
        db.companies.push(c);
        return c;
      };
      const nil = mk('شركة النيل للأدوية', '01001234567', 'باقة شهرية', 4500, '2026-08-01', '2027-01-31', false);
      const delta = mk('شركة الدلتا للتوزيع', '01112345678', 'باقة شهرية', 2400, '2026-10-15', '2026-11-30', false);
      const sharq = mk('شركة الشرق للتجارة', '01223456789', 'باقة شهرية', 1800, '2026-12-20', null, true);
      const addPay = (cid, amount, period, method, status, paidAt) => {
        ownerPayments().push({ id: id('pay'), company_id: cid, amount, period, method, status, paid_at: status === 'paid' ? endOfDayCairo(paidAt || (period + '-05')) : null, created_at: now(), created_by: me.username, note: 'عيّنة' });
      };
      ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01'].forEach((pm, i) => addPay(nil.id, 4500, pm, i % 2 ? 'تحويل بنكي' : 'كاش', 'paid'));
      addPay(delta.id, 2400, '2026-10', 'كاش', 'paid', '2026-10-20');
      addPay(delta.id, 2400, '2026-11', 'فودافون كاش', 'paid', '2026-11-18');
      addPay(delta.id, 2400, dateKey(new Date()).slice(0, 7), 'كاش', 'due');
      const link = (username, cid) => {
        const u = (db.users || []).find((x) => x.username === username);
        if (u) u.company_id = cid;
      };
      link('ahmed', nil.id);
      link('eslam', delta.id);
      saveDb();
      return send(res, 200, { ok: true, companies: db.companies.map((c) => ({ id: c.id, name: c.name })), payments: ownerPayments().length, sharq: sharq.id });
    }

    /* ------------------------------ المستخدمين ------------------------------ */
    if (p === '/api/users' && req.method === 'GET') {
      if (!isAdmin(me)) return send(res, 403, { error: 'الشاشة دي للمدراء بس' });
      let list = (db.users || []).filter((u) => u.role !== 'super' || isSuper(me));
      if (!isSuper(me)) {
        const sc = scopeOf(me);
        list = list.filter((u) => {
          if (u.id === me.id) return true;
          if (sc.company_id && u.company_id && u.company_id !== sc.company_id) return false;
          if (!sc.branches) return true;
          return branchesOf(u).some((b) => sc.branches.includes(b));
        });
      }
      return send(res, 200, {
        users: list.map((u) => ({
          id: u.id, name: u.name, username: u.username, role: u.role,
          employee_code: u.employee_code || '',
          role_label: roleLabel(u), role_key: roleOf(u),
          owner: isOwner(u),
          area: u.area || '', branches: branchesOf(u), active: u.active !== false,
          company_id: u.company_id || null,
          company_name: ((db.companies || []).find((c) => c.id === u.company_id) || {}).name || '',
          must_change_password: !!u.must_change_password,
        })),
        branches: [...new Set((db.users || []).flatMap((u) => branchesOf(u)))].sort(),
        me: { id: me.id, role: me.role, branches: branchesOf(me), owner: isOwner(me) },
      });
    }

    if (p === '/api/users' && req.method === 'POST') {
      if (!isAdmin(me)) return send(res, 403, { error: 'مش من حقك تضيف مستخدم' });
      const b = await readBody(req);
      const roleIn = ['rep', 'admin', 'super'].concat(STAFF_ROLES).includes(b.role) ? b.role : 'rep';
      const role = roleIn === 'admin' ? 'company_admin' : roleIn;
      if (b.owner === true) return send(res, 403, { error: 'مفيش مالك تاني — المالك حساب واحد بس' });
      if (role === 'super' && !isSuper(me)) return send(res, 403, { error: 'المدير العام بس هو اللي بيعمل مدراء عامين' });
      if (role === 'company_admin' && !isSuper(me) && !isCompanyAdmin(me)) return send(res, 403, { error: 'مش من حقك تعمل مسئول شركة' });
      if (role === 'company_admin' && isCompanyAdmin(me) && b.company_id && String(b.company_id) !== String(me.company_id || '')) {
        return send(res, 403, { error: 'مسئول الشركة بيعمل مستخدمين شركته بس' });
      }
      const name = String(b.name || '').trim();
      const username = String(b.username || '').trim().toLowerCase();
      const password = String(b.password || '').trim();
      if (!name || !username || password.length < 4) return send(res, 400, { error: 'الاسم واسم المستخدم وكلمة مرور ٤ حروف على الأقل' });
      if (username === OWNER_USERNAME) return send(res, 400, { error: 'اسم الدخول ده محجوز للمالك' });
      if ((db.users || []).some((u) => u.username === username)) return send(res, 400, { error: 'اسم المستخدم مستخدم بالفعل' });
      let branches = normalizeBranches(role, Array.isArray(b.branches) ? b.branches : (b.area ? [b.area] : []));
      if (!isSuper(me) && !isCompanyAdmin(me)) {
        // مدير المنطقة/الفرع بيسكّن المستخدم في فروعه هو بس
        const mine = branchesOf(me);
        branches = branches.filter((x) => mine.includes(x));
        if (!branches.length && role !== 'company_admin') return send(res, 400, { error: 'اختار فرع من فروعك' });
      }
      if (role !== 'company_admin' && !branches.length) return send(res, 400, { error: 'اختار الفرع' });
      const cid0 = isCompanyAdmin(me) ? (me.company_id || null) : (b.company_id ? String(b.company_id) : null);
      if (cid0 && !(db.companies || []).some((c) => c.id === cid0)) return send(res, 400, { error: 'الشركة مش موجودة' });
      if (role === 'company_admin' && cid0) {
        const hasAdmin = (db.users || []).some((u) => u.company_id === cid0 && roleOf(u) === 'company_admin' && u.active !== false);
        if (hasAdmin) return send(res, 400, { error: 'الشركة ليها مسئول واحد بس' });
      }
      const u = {
        id: id('u'), name, username, password, role,
        company_id: cid0,
        phone: normPhone(b.phone) || '',
        area: branches[0] || '', branches, active: true,
        must_change_password: !!b.must_change_password,
        created_by: me.id, created_at: now(),
      };
      // كل حساب جديد بيبدأ تجربة من دلوقتي — القفل بيتحسب على السيرفر
      ensureTrial(u, u.created_at);
      db.users.push(u);
      saveDb();
      return send(res, 200, { user: { id: u.id, name: u.name, username: u.username, role: u.role } });
    }

    const um = /^\/api\/users\/([\w]+)$/.exec(p);
    if (um && req.method === 'PATCH') {
      if (!isAdmin(me)) return send(res, 403, { error: 'مش من حقك تعدّل مستخدم' });
      const u = (db.users || []).find((x) => x.id === um[1]);
      if (!u) return send(res, 404, { error: 'المستخدم مش موجود' });
      if (isOwner(u) && !isOwner(me)) return send(res, 403, { error: 'حساب المالك ميتعدّلش من حد تاني' });
      if (u.role === 'super' && !isSuper(me)) return send(res, 403, { error: 'مش من حقك تعدّل مدير عام' });
      if (!isSuper(me) && !isCompanyAdmin(me)) {
        const r2 = roleOf(u);
        if (r2 === 'company_admin' || r2 === 'super' || r2 === 'owner' || !sameBranch(me, u)) {
          return send(res, 403, { error: 'المستخدم ده مش في فرعك' });
        }
      }
      const b = await readBody(req);
      if (b.name) u.name = String(b.name).trim();
      if (b.role && STAFF_ROLES.includes(b.role) && isSuper(me)) {
        u.role = b.role;
        u.branches = normalizeBranches(b.role, branchesOf(u));
        u.area = u.branches[0] || '';
      }
      if (Array.isArray(b.branches) && (isSuper(me) || isCompanyAdmin(me))) {
        u.branches = normalizeBranches(roleOf(u), b.branches);
        u.area = u.branches[0] || '';
      }
      if (b.password) {
        const pw = String(b.password).trim();
        if (pw.length < 4) return send(res, 400, { error: 'كلمة المرور ٤ حروف على الأقل' });
        u.password = pw;
        u.must_change_password = b.must_change !== false;
      }
      if (b.active === true || b.active === false) u.active = b.active;
      if (b.employee_code !== undefined) {
        const ec = normEmpCode(b.employee_code);
        if (b.employee_code && !ec) return send(res, 400, { error: 'الكود الوظيفي لازم حروف أو أرقام إنجليزي' });
        if (empCodeTaken(ec, u.id)) return send(res, 400, { error: 'الكود الوظيفي مستخدم بالفعل' });
        u.employee_code = ec || '';
      }
      if (b.phone !== undefined) u.phone = normPhone(b.phone) || '';
      if (b.company_id !== undefined) {
        const cid = b.company_id ? String(b.company_id) : null;
        if (cid && !(db.companies || []).some((c) => c.id === cid)) return send(res, 404, { error: 'الشركة مش موجودة' });
        u.company_id = cid;
      }
      saveDb();
      return send(res, 200, { user: { id: u.id, name: u.name, active: u.active !== false, company_id: u.company_id || null } });
    }

    if (um && req.method === 'DELETE') {
      if (!isAdmin(me)) return send(res, 403, { error: 'مش من حقك تحذف مستخدم' });
      const u = (db.users || []).find((x) => x.id === um[1]);
      if (!u) return send(res, 404, { error: 'المستخدم مش موجود' });
      if (u.id === me.id) return send(res, 400, { error: 'مش ممكن تعطّل حسابك انت' });
      if (isOwner(u)) return send(res, 403, { error: 'حساب المالك ميتعطّلش' });
      if (u.role === 'super') return send(res, 403, { error: 'المدير العام ميتعطّلش من هنا' });
      if (!isSuper(me) && !isCompanyAdmin(me)) {
        const r2 = roleOf(u);
        if (r2 === 'company_admin' || r2 === 'super' || r2 === 'owner' || !sameBranch(me, u)) {
          return send(res, 403, { error: 'المستخدم ده مش في فرعك' });
        }
      }
      // حذف نهائي (purge) للحسابات اللي ملهاش أي بيانات — غير كده تعطيل
      const purge = new URL(req.url, 'http://x').searchParams.get('purge') === '1';
      if (purge) {
        const hasVisits = (db.visits || []).some((v) => v.rep_id === u.id);
        const hasOrders = (db.orders || []).some((o) => o.rep_id === u.id);
        if (hasVisits || hasOrders) {
          return send(res, 400, { error: 'الحساب ده ليه زيارات أو طلبات — بيتعطّل مش بيتحذف' });
        }
        db.users = (db.users || []).filter((x) => x.id !== u.id);
        for (const c of db.companies || []) {
          if (c.rep_ids) c.rep_ids = c.rep_ids.filter((x) => x !== u.id);
        }
        saveDb();
        return send(res, 200, { ok: true, deleted: true });
      }
      // تعطيل مش حذف: زياراته وطلباته بتفضل باسمه
      u.active = false;
      u.disabled_at = now();
      u.disabled_by = me.name;
      saveDb();
      return send(res, 200, { ok: true, disabled: true });
    }

    // تغيير كلمة المرور لنفسه — من شاشة «كلمة مروري» جوه البرنامج
    // لازم كلمة المرور الحالية، إلا في أول دخول (المدير عمل reset وطلب تغييرها)
    if (p === '/api/me/password' && req.method === 'POST') {
      const b = await readBody(req);
      const pw = String(b.password || '').trim();
      const cur = b.current == null ? null : String(b.current);
      if (pw.length < 4) return send(res, 400, { error: 'كلمة المرور ٤ حروف على الأقل' });
      const u = (db.users || []).find((x) => x.id === me.id);
      if (!u) return send(res, 404, { error: 'المستخدم مش موجود' });
      if (!u.must_change_password) {
        if (!cur) return send(res, 400, { error: 'اكتب كلمة المرور الحالية' });
        if (cur !== u.password) return send(res, 401, { error: 'كلمة المرور الحالية مش صح' });
      }
      if (pw === u.password) return send(res, 400, { error: 'كلمة المرور الجديدة زي القديمة' });
      u.password = pw;
      u.must_change_password = false;
      u.password_changed_at = now();
      saveDb();
      return send(res, 200, { ok: true });
    }

    // إلغاء إشعار (المدير العام أو صاحب الإشعار)
    const annDel = /^\/api\/announcements\/([\w]+)$/.exec(p);
    if (annDel && req.method === 'DELETE') {
      if (!isAdmin(me)) return send(res, 403, { error: 'مش من حقك تلغي إشعار' });
      const a = (db.announcements || []).find((x) => x.id === annDel[1]);
      if (!a) return send(res, 404, { error: 'الإشعار مش موجود' });
      if (!isSuper(me) && a.created_by !== me.id) return send(res, 403, { error: 'الإشعار ده مش بتاعك' });
      a.status = 'cancelled';
      a.cancelled_at = now();
      a.cancelled_by = me.name;
      saveDb();
      return send(res, 200, { ok: true, cancelled: true });
    }

    /* ------------------------- إشعارات الفرع (إنشاء) ------------------------- */
    if (p === '/api/announcements' && req.method === 'POST') {
      if (!isAdmin(me)) return send(res, 403, { error: 'إرسال الإشعارات لمسئول الشركة بس' });
      const b = await readBody(req);
      const text = String(b.text || '').trim();
      if (!text) return send(res, 400, { error: 'اكتب نص الإشعار' });
      const type = ['all', 'rep', 'area', 'pharmacy'].includes(b.target_type) ? b.target_type : 'all';
      let targetId = null;
      let targetName = '';
      let targetLabel = 'كل المندوبين';
      if (type === 'rep') {
        const u = (db.users || []).find((x) => x.id === b.target_id);
        if (!u) return send(res, 400, { error: 'اختار المندوب' });
        targetId = u.id; targetName = u.name; targetLabel = 'المندوب: ' + u.name;
      } else if (type === 'area') {
        targetName = String(b.target_name || '').trim();
        if (!targetName) return send(res, 400, { error: 'اكتب اسم المنطقة' });
        targetLabel = 'منطقة: ' + targetName;
      } else if (type === 'pharmacy') {
        const ph = db.pharmacies.find((x) => x.id === b.target_id);
        if (!ph) return send(res, 400, { error: 'اختار العميل' });
        targetId = ph.id; targetName = ph.name; targetLabel = 'العميل: ' + ph.name;
      }
      // المدير العادي: إشعاراته لفروعـه بس، ومش يقدر يبعت لمندوب فرع تاني
      let targetBranches = [];
      if (!isSuper(me)) {
        targetBranches = branchesOf(me);
        if (type === 'rep') {
          const u = (db.users || []).find((x) => x.id === targetId);
          if (!u || !sameBranch(me, u)) return send(res, 403, { error: 'المندوب ده مش في فرعك' });
        }
        if (type === 'pharmacy') {
          // الصيدلية لازم تكون في منطقة من فروعه
          const ph = db.pharmacies.find((x) => x.id === targetId);
          if (ph && ph.area && !targetBranches.includes(ph.area)) return send(res, 403, { error: 'العميل ده مش في فرعك' });
        }
        if (type === 'area') {
          if (!targetBranches.includes(targetName)) return send(res, 403, { error: 'المنطقة دي مش فرعك' });
        }
        if (type === 'all') targetLabel = 'مناديب فرع: ' + targetBranches.join(', ');
      }
      const a = {
        id: id('an'), text: text.slice(0, 600),
        target_type: type, target_id: targetId, target_name: targetName, target_label: targetLabel,
        target_branches: targetBranches,
        created_by: me.id, created_by_name: me.name,
        status: 'active', seen_by: [], created_at: now(),
      };
      db.announcements.push(a);
      saveDb();
      return send(res, 200, { announcement: a });
    }

    if (p === '/api/announcements' && req.method === 'GET') {
      const list = (db.announcements || [])
        .filter((a) => a.status !== 'cancelled' && (isSuper(me) || a.created_by === me.id))
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .slice(0, 60)
        .map((a) => ({
          id: a.id, text: a.text, target_type: a.target_type, target_label: a.target_label,
          by_name: a.created_by_name, date: dateKey(new Date(a.created_at)), time: timeLabel(a.created_at),
          seen_count: (a.seen_by || []).length,
        }));
      return send(res, 200, { announcements: list });
    }

    const annSeen = /^\/api\/announcements\/([\w]+)\/seen$/.exec(p);
    if (annSeen && req.method === 'POST') {
      const a = (db.announcements || []).find((x) => x.id === annSeen[1]);
      if (!a) return send(res, 404, { error: 'الإشعار مش موجود' });
      a.seen_by = Array.isArray(a.seen_by) ? a.seen_by : [];
      if (!a.seen_by.includes(me.id)) a.seen_by.push(me.id);
      saveDb();
      return send(res, 200, { ok: true });
    }

    if (p === '/api/notifications/seen' && req.method === 'POST') {
      const b = await readBody(req);
      const ids = Array.isArray(b.ids) ? b.ids : null;
      // إشعارات الفرع بتتعلّم مقروءة لنفس المندوب
      for (const a of db.announcements || []) {
        if (ids && !ids.includes(a.id)) continue;
        if (!announcementFor(a, me)) continue;
        a.seen_by = Array.isArray(a.seen_by) ? a.seen_by : [];
        if (!a.seen_by.includes(me.id)) a.seen_by.push(me.id);
      }
      for (const n of db.notifications || []) {
        if (n.rep_id !== me.id) continue;
        if (!ids || ids.includes(n.id)) n.seen = true;
      }
      saveDb();
      return send(res, 200, { ok: true });
    }

    /* ------------------------- طلبات معلقة في ملف العميل ------------------------- */
    const pendM = /^\/api\/pharmacies\/([\w]+)\/pending$/.exec(p);
    if (pendM && req.method === 'GET') {
      const ph = db.pharmacies.find((x) => x.id === pendM[1]);
      if (!ph) return send(res, 404, { error: 'العميل مش موجود' });
      const lines = [];
      for (const o of db.orders) {
        if (o.pharmacy_id !== ph.id) continue;
        for (const l of o.items || []) {
          if (l.fulfil && l.fulfil !== 'ok' && !l.covered) {
            lines.push({
              line_id: l.id, order_id: o.id, order_seq: o.seq,
              order_date: dateKey(new Date(o.created_at)), order_time: timeLabel(o.created_at),
              item_id: l.item_id, code: l.code, name: l.name, unit: l.unit,
              qty: l.qty, fulfil_qty: l.fulfil_qty, price: l.price,
              kind: l.fulfil, kind_label: FULFIL_LABEL[l.fulfil],
              note: l.fulfil_note || '', fulfil_at: l.fulfil_at || null,
            });
          }
        }
      }
      return send(res, 200, { pharmacy: { id: ph.id, name: ph.name, area: ph.area }, count: lines.length, lines });
    }

    const coverM = /^\/api\/pharmacies\/([\w]+)\/pending\/cover$/.exec(p);
    if (coverM && req.method === 'POST') {
      const b = await readBody(req);
      const ids = Array.isArray(b.line_ids) ? b.line_ids : [];
      let n = 0;
      for (const o of db.orders) {
        if (o.pharmacy_id !== coverM[1]) continue;
        for (const l of o.items || []) {
          if (ids.includes(l.id) && !l.covered) {
            l.covered = true;
            l.covered_at = now();
            l.covered_by = me.name;
            for (const nt of db.notifications) if (nt.line_id === l.id) nt.covered = true;
            n++;
          }
        }
      }
      saveDb();
      return send(res, 200, { covered: n });
    }

    return send(res, 404, { error: 'المسار غير موجود' });
  } catch (e) {
    return send(res, 400, { error: e.message || 'خطأ في الطلب' });
  }
});

initStore().then(async () => {
  await migrate();
  closeStaleShifts();
  purgeOldTracks();
  // فحص دوري: أي شيفت منسي بيتقفل آخر اليوم، وتنضيف نقاط المسار القديمة
  setInterval(() => {
    try { closeStaleShifts(); } catch (e) { /* تجاهل */ }
    try { purgeOldTracks(); } catch (e) { /* تجاهل */ }
  }, 5 * 60 * 1000).unref?.();
  server.listen(PORT, () => {
    console.log(`زيارات المندوبين demo شغال على http://localhost:${PORT} | التخزين: ${STORE.MODE}`);
  });
});

process.on('SIGTERM', async () => { try { await flushDb(); await STORE.close(); } catch (e) { /* تجاهل */ } process.exit(0); });
