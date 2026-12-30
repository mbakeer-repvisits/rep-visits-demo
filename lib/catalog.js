/**
 * تحويل ملف كتالوج (CSV أو Excel) لمصفوفة أصناف.
 * الأعمدة المطلوبة: كود، اسم، وحدة، سعر (اختياري) — بأي ترتيب وبتسميات عربية أو إنجليزية.
 */
const { readXlsx, parseCsv } = require('./xlsx');

const ALIASES = {
  code: ['كود', 'الكود', 'كود الصنف', 'رمز', 'الرمز', 'code', 'sku', 'item code', 'itemcode', 'id'],
  name: ['اسم', 'الاسم', 'اسم الصنف', 'الصنف', 'صنف', 'name', 'item', 'item name', 'description', 'البيان'],
  unit: ['وحدة', 'الوحدة', 'الوحده', 'unit', 'uom', 'package', 'العبوة', 'العلبة'],
  price: ['سعر القطعة', 'سعر القطعه', 'سعر البيع', 'سعر الوحدة', 'سعر', 'price', 'unit price', 'unitprice', 'sale price'],
  retail: ['سعر المستهلك', 'سعر الجمهور', 'مستهلك', 'retail', 'consumer', 'public price'],
};

function norm(s) {
  return String(s == null ? '' : s)
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/[إأآا]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function pickColumns(header) {
  const map = {};
  const cols = header.map((h) => norm(h));
  // مرحلة 1: تطابق بالظبط
  cols.forEach((n, i) => {
    if (!n) return;
    for (const [key, list] of Object.entries(ALIASES)) {
      if (map[key] != null) continue;
      if (list.some((a) => n === norm(a))) { map[key] = i; break; }
    }
  });
  // مرحلة 2: تطابق جزئي (العمود اللي اتاخد مبيتاخدش تاني)
  const used = new Set(Object.values(map));
  cols.forEach((n, i) => {
    if (!n || used.has(i)) return;
    for (const [key, list] of Object.entries(ALIASES)) {
      if (map[key] != null) continue;
      if (list.some((a) => n.includes(norm(a)))) { map[key] = i; used.add(i); break; }
    }
  });
  return map;
}

/** رقم واحد من خلية — لو فيها أكتر من سعر زي "13.93 / 15.68" بياخد الأول ويرجّع multi=true */
function toNumber(v) {
  if (v == null || v === '') return { value: null, multi: false };
  const parts = String(v).match(/-?\d+(\.\d+)?/g) || [];
  if (!parts.length) return { value: null, multi: false };
  const n = Number(parts[0]);
  return { value: isFinite(n) ? n : null, multi: parts.length > 1 };
}

/** rows: مصفوفة صفوف نصية. يرجّع {items, skipped, headerFound} */
function rowsToItems(rows) {
  const clean = rows.filter((r) => r.some((c) => String(c).trim() !== ''));
  if (!clean.length) return { items: [], skipped: 0, headerFound: false };

  // هل أول صف عنوان أعمدة؟
  const first = clean[0].map(norm);
  const looksHeader = first.some((c) => ALIASES.code.some((a) => c === norm(a) || c.includes(norm(a)))) ||
    first.some((c) => ALIASES.name.some((a) => c === norm(a)));

  let cols = looksHeader ? pickColumns(clean[0]) : null;
  let start = looksHeader ? 1 : 0;
  if (!cols || cols.code == null || cols.name == null) {
    // مفيش عنوان واضح: نفترض الترتيب كود، اسم، وحدة، سعر
    cols = { code: 0, name: 1, unit: 2, price: 3 };
    start = 0;
  }

  const items = [];
  let skipped = 0;
  for (let i = start; i < clean.length; i++) {
    const r = clean[i];
    const code = String(r[cols.code] == null ? '' : r[cols.code]).trim();
    const name = String(r[cols.name] == null ? '' : r[cols.name]).trim();
    if (!name) { skipped++; continue; }
    const unit = cols.unit != null ? String(r[cols.unit] == null ? '' : r[cols.unit]).trim() : '';
    const p = cols.price != null ? toNumber(r[cols.price]) : { value: null, multi: false };
    const retail = cols.retail != null ? toNumber(r[cols.retail]) : { value: null, multi: false };
    items.push({
      code: code || '',
      name,
      unit: unit || 'قطعة',
      price: p.value && p.value > 0 ? p.value : null,
      price_zero: p.value === 0,
      price_multi: p.multi,
      price_raw: p.multi && cols.price != null ? String(r[cols.price]).trim() : '',
      price_retail: retail.value && retail.value > 0 ? retail.value : null,
    });
  }
  return { items, skipped, headerFound: !!looksHeader };
}

/** يقرأ Buffer لملف CSV أو XLSX ويرجّع أصناف */
function parseCatalogFile(buf, filename = '') {
  const isXlsx = /\.xlsx?$/i.test(filename) || (buf[0] === 0x50 && buf[1] === 0x4b);
  const rows = isXlsx ? readXlsx(buf) : parseCsv(buf.toString('utf8'));
  return rowsToItems(rows);
}

module.exports = { rowsToItems, parseCatalogFile };
