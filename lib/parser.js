/**
 * تحليل نص عربي حر (من مايك الكيبورد) وتحويله لأصناف + كميات.
 * أمثلة يفهمها:
 *   "أوجمنتين ٦٢٥ الكمية ١٢ علبة، بنادول ٢٤"
 *   "كونكور خمسة وجلوكوفاج تمانية علب"
 *   "٢ علبة فولتارين"
 */

/* ------------------------------ تطبيع النص ------------------------------ */
const AR_DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };

function toLatinDigits(s) {
  return String(s).replace(/[٠-٩۰-۹]/g, (d) => AR_DIGITS[d] || d);
}

function normalize(s) {
  return toLatinDigits(s)
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '') // تشكيل وتطويل
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\w\u0600-\u06FF\s.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/* ------------------------------ الأرقام ------------------------------ */
const NUM_WORDS = {
  واحد: 1, واحده: 1, اتنين: 2, اثنين: 2, اتنان: 2, تلاته: 3, ثلاثه: 3, تلات: 3, ثلاث: 3,
  اربعه: 4, اربع: 4, خمسه: 5, خمس: 5, سته: 6, ست: 6, سبعه: 7, سبع: 7, تمانيه: 8, ثمانيه: 8, تمان: 8,
  تسعه: 9, تسع: 9, عشره: 10, عشر: 10, احداشر: 11, اتناشر: 12, اثناشر: 12, تلاتاشر: 13, اربعتاشر: 14,
  خمستاشر: 15, ستاشر: 16, سبعتاشر: 17, تمنتاشر: 18, تسعتاشر: 19, عشرين: 20, تلاتين: 30, ثلاثين: 30,
  اربعين: 40, خمسين: 50, ستين: 60, سبعين: 70, تمانين: 80, ثمانين: 80, تسعين: 90, ميه: 100, مايه: 100,
};

const UNIT_WORDS = new Set([
  'علبه', 'علب', 'عبوه', 'عبوات', 'برشام', 'اقراص', 'قرص', 'كبسوله', 'كبسولات', 'شريط', 'شرايط',
  'امبول', 'امبولات', 'زجاجه', 'زجاجات', 'قطعه', 'قطع', 'انبوبه', 'انابيب', 'كرتونه', 'كراتين',
  'باكو', 'باكيت', 'كيس', 'اكياس', 'وحده', 'وحدات', 'قلم', 'اقلام', 'بخاخ', 'قطره', 'قطرات',
]);

const STRENGTH_WORDS = new Set(['مجم', 'ملجم', 'مل', 'جم', 'جرام', 'ملي', 'iu', 'mg', 'ml', 'gm']);

const FILLERS = new Set([
  'الصنف', 'صنف', 'الاصناف', 'الكميه', 'كميه', 'الكميات', 'عدد', 'العدد', 'من', 'و', 'كمان', 'بعدين', 'برضه',
  'عايز', 'اطلب', 'اطلبلي', 'ضيف', 'اضف', 'لي', 'لى', 'هات', 'هاتلي', 'معايا', 'الطلب', 'طلب',
  'ده', 'دي', 'دا', 'كذا', 'علي', 'على', 'بس', 'يعني', 'تمام', 'لو', 'سمحت', 'فضلك',
]);

const QTY_MARKERS = new Set(['الكميه', 'كميه', 'الكميات', 'عدد', 'العدد']);

/** يحوّل كلمات الأرقام لأرقام: "خمسه وعشرين" -> 25 */
function digitize(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (NUM_WORDS[t] != null) {
      let val = NUM_WORDS[t];
      if (val < 10 && tokens[i + 1] === 'و' && NUM_WORDS[tokens[i + 2]] != null && NUM_WORDS[tokens[i + 2]] >= 20) {
        val += NUM_WORDS[tokens[i + 2]];
        i += 2;
      }
      out.push(String(val));
    } else {
      out.push(t);
    }
  }
  return out;
}

function isNumberToken(t) {
  return /^\d+(\.\d+)?$/.test(t);
}

/* ------------------------------ التقسيم ------------------------------ */
function splitSegments(text) {
  return normalize(text)
    .split(/[،,;؛\n\r]+|\s+و\s+(?=(?:الصنف|صنف|الكميه|كميه|عدد)\s)/g)
    .map((s) => s.trim())
    .filter(Boolean);
}

/* كلمات زيادة بتتقال في الطلب ومش من اسم الصنف — بتتشال قبل المطابقة */
const NOISE_WORDS = new Set([
  'متعدد', 'متعدده', 'متنوع', 'متنوعه', 'انواع', 'كل', 'جميع', 'برشام', 'برشامه',
  'دوا', 'دواء', 'علاج', 'منتج', 'منتجات', 'اصناف', 'نوع',
]);

function cleanName(tokens) {
  // بنشيل كلمات الحشو والوحدات، ونسيب كلمة التركيز (مل/مجم) لو قبلها رقم — عشان نعرف نقارن المقاس
  const kept = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (FILLERS.has(t) || UNIT_WORDS.has(t) || NOISE_WORDS.has(t)) continue;
    if (isNumberToken(t)) { kept.push(t); continue; }
    if (STRENGTH_WORDS.has(t)) {
      if (kept.length && isNumberToken(kept[kept.length - 1])) kept.push(t);
      continue;
    }
    kept.push(t);
  }
  let out = kept;
  // "وشراب فيتامين" -> "شراب فيتامين"
  if (out.length && out[0].length > 3 && out[0].startsWith('و') && !NUM_WORDS[out[0]] && !UNIT_WORDS.has(out[0])) {
    out = [out[0].slice(1)].concat(out.slice(1));
  }
  return out
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** يرجّع [{raw, name, qty}] من نص واحد */
function parseOrderText(text) {
  const segments = splitSegments(text);
  const lines = [];
  for (const seg of segments) {
    const tokens = digitize(seg.split(' ').filter(Boolean));
    if (!tokens.length) continue;

    // قاعدة الكمية:
    // - رقم بعده كلمة تركيز (مجم/مل) => جزء من اسم الصنف
    // - رقم بعده "الكمية/عدد" => جزء من الاسم، والكمية بعده
    // - آخر رقم في الجملة => الكمية
    // - رقم بعده وحدة وبعده اسم جديد => كمية كمان
    const numIdx = tokens.map((t, i) => (isNumberToken(t) ? i : -1)).filter((i) => i >= 0);
    const qtyAt = [];
    numIdx.forEach((idx, k) => {
      const next = tokens[idx + 1] || '';
      if (STRENGTH_WORDS.has(next)) return;
      if (QTY_MARKERS.has(next)) return;
      if (k === numIdx.length - 1) { qtyAt.push(idx); return; }
      if (UNIT_WORDS.has(next)) {
        const nextNum = numIdx[k + 1];
        const between = tokens.slice(idx + 2, nextNum);
        const hasName = between.some(
          (t) => t.length >= 3 && !FILLERS.has(t) && !UNIT_WORDS.has(t) && !STRENGTH_WORDS.has(t) && !isNumberToken(t)
        );
        if (hasName) qtyAt.push(idx);
      }
    });

    if (!qtyAt.length) {
      const name = cleanName(tokens);
      if (name) lines.push({ raw: seg, name, qty: 1 });
      continue;
    }

    let prevEnd = 0;
    for (let k = 0; k < qtyAt.length; k++) {
      const idx = qtyAt[k];
      let nameTokens = tokens.slice(prevEnd, idx);
      const qty = Number(tokens[idx]);
      if (!cleanName(nameTokens)) {
        // الاسم جه بعد الرقم: "٢ علبة فولتارين"
        const stop = k + 1 < qtyAt.length ? qtyAt[k + 1] : tokens.length;
        nameTokens = tokens.slice(idx + 1, stop);
        prevEnd = stop;
      } else {
        prevEnd = idx + 1;
      }
      const name = cleanName(nameTokens);
      if (name) lines.push({ raw: seg, name, qty: isFinite(qty) && qty > 0 ? qty : 1 });
    }
  }
  return lines;
}

/* ------------------------------ المطابقة ------------------------------ */
function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Array(n + 1);
  let cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = cur;
    cur = tmp;
  }
  return prev[n];
}

function similarity(a, b) {
  if (!a || !b) return 0;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}

function tokenCoverage(nameTokens, itemTokens) {
  if (!nameTokens.length) return 0;
  let hit = 0;
  for (const nt of nameTokens) {
    if (itemTokens.some((it) => it === nt || it.startsWith(nt) || nt.startsWith(it) || it.includes(nt))) hit++;
  }
  return hit / nameTokens.length;
}

const GENERIC_WORDS = new Set(['معجون', 'اسنان', 'كريم', 'شامبو', 'غسول', 'صابون', 'جل', 'محلول', 'بخاخ',
  'بودره', 'فرشاه', 'مناديل', 'لوشن', 'زيت', 'ماء', 'مياه', 'سبراي', 'مرطب', 'ماسك', 'سيروم', 'بلسم', 'مزيل']);

const UNIT_RE = /^(مل|مجم|ملجم|جم|جرام|قرص|كبسوله|امبول|شريط|قطعه|لتر|كجم|مم)$/;
const isLatinToken = (t) => /^[a-z][a-z0-9.*+\/-]*$/i.test(t);

/** تقسيم الاسم لكلمات كاملة، والأرقام بتتفصل عن الوحدة: «20مل» → 20 + مل */
function tokenize(name) {
  const cleaned = normalize(name).replace(/[*+\/|,()]/g, ' ');
  const raw = cleaned.split(/[^0-9a-z\u0600-\u06FF.]+/i).filter(Boolean);
  const out = [];
  for (const t of raw) {
    const m = t.match(/^(\d+(?:\.\d+)?)(مل|مجم|ملجم|جم|جرام|قرص|كبسوله|امبول|شريط|قطعه|لتر|كجم|مم)?$/);
    if (m) {
      out.push(m[1]);
      if (m[2]) out.push(m[2]);
    } else if (t.includes('-') || t.includes('.')) {
      out.push(...t.split(/[-.]+/).filter(Boolean));
    } else out.push(t);
  }
  return out;
}

const uniq = (arr) => Array.from(new Set(arr));

function compactCode(x) {
  return normalize(x).replace(/[^a-z0-9\u0600-\u06FF]/g, '');
}

/** مطابقة على مستوى الكلمة الكاملة — مفيش «جزء من كلمة» */
function scoreItem(name, item) {
  const typed = tokenize(name);
  if (!typed.length) return { score: 0, covTyped: 0, covItem: 0 };
  const itemTok = tokenize(item.name);
  const codeTok = item.code ? tokenize(item.code) : [];
  const itemSet = new Set(itemTok.concat(codeTok));
  const typedSet = new Set(typed);

  const typedWords = uniq(typed);
  const hitTyped = typedWords.filter((t) => itemSet.has(t)).length;
  const covTyped = hitTyped / typedWords.length;

  const core = uniq(itemTok).filter((t) => !GENERIC_WORDS.has(t) && !isLatinToken(t) && !isNumberToken(t));
  const itemWords = uniq(itemTok).filter((t) => !isLatinToken(t) && !isNumberToken(t));
  const hitItem = itemWords.filter((t) => typedSet.has(t)).length;
  const covItem = core.length ? Math.min(1, hitItem / core.length) : 0;

  const typedDistinct = uniq(typed).filter((t) => !GENERIC_WORDS.has(t) && !isNumberToken(t) && !UNIT_RE.test(t));
  const score = Math.round((0.6 * covTyped + 0.4 * covItem) * 1000) / 1000;
  return { score, covTyped, covItem, typedDistinct: typedDistinct.length };
}

const MATCH_OK = 0.8;      // لازم درجة عالية
const MIN_COV_TYPED = 0.99; // كل اللي المندوب كتبه لازم يكون موجود في الصنف
const MIN_COV_ITEM = 0.4;   // وأغلب كلمات اسم الصنف موجودة في اللي كتبه

/** مقاس/تركيز الصنف: "20 مل"، "625 مجم" */
function sizeOf(str) {
  const m = normalize(str).match(/(\d+(?:\.\d+)?)\s*(مل|مجم|ملجم|جم|جرام|قرص|كبسوله|امبول|شريط|قطعه|لتر|كجم|مم)/);
  return m ? m[1] + m[2] : null;
}

/* --------------------- قاعدة اختيار التركيز (٢٩/١٢) ---------------------
   الخيارات بتظهر في حالة واحدة بس: الصنف اتحدد بالظبط، والمندوب مكتبش التركيز،
   والصنف ليه أكتر من تركيز/حجم في الكتالوج. غير كده مفيش قوائم خيارات خالص. */
const SIZE_ALL_RE = /(\d+(?:\.\d+)?)\s*(مل|مجم|ملجم|جم|جرام|قرص|كبسوله|امبول|شريط|قطعه|لتر|كجم|مم)/g;

/** اسم الصنف من غير التركيز/الحجم — عشان نقارن «دابر املا كيدز» بأنواعه */
function baseName(name) {
  return normalize(name)
    .replace(SIZE_ALL_RE, ' ')
    .replace(/[^\w\u0600-\u06FF\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** كل الأرقام+الوحدات في الاسم: «625 مجم 14 قرص» */
function sizeLabel(name) {
  const m = normalize(name).match(SIZE_ALL_RE);
  return m ? m.join(' ').replace(/\s+/g, ' ').trim() : '';
}

const baseIndexCache = new WeakMap();
function baseIndex(items) {
  let m = baseIndexCache.get(items);
  if (m) return m;
  m = new Map();
  for (const it of items) {
    const k = baseName(it.name || '');
    if (!k) continue;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(it);
  }
  baseIndexCache.set(items, m);
  return m;
}

/** التركيز اللي المندوب كتبه: من الاسم، أو من النص الخام لو الاسم اتشال منه الوحدة.
    «2 قرص» اللي هي كمية مش تركيز بتتجاهل. */
const COUNT_UNITS = new Set(['قرص', 'قطعه', 'كبسوله', 'امبول', 'شريط']);
function askedSizeOf(line) {
  const fromName = sizeOf(line.name || '');
  if (fromName) return fromName;
  const m = normalize(String(line.raw || '')).match(/(\d+(?:\.\d+)?)\s*(مل|مجم|ملجم|جم|جرام|قرص|كبسوله|امبول|شريط|قطعه|لتر|كجم|مم)/);
  if (!m) return null;
  if (COUNT_UNITS.has(m[2]) && Number(m[1]) === Number(line.qty)) return null;
  return m[1] + m[2];
}

/** تركيزات الصنف لو ليه أكتر من واحد — وإلا null (مفيش خيارات) */
function sizeOptions(baseKey, items) {
  if (!baseKey) return null;
  const list = baseIndex(items).get(baseKey) || [];
  if (list.length < 2) return null;
  const seen = new Set();
  const out = [];
  for (const it of list) {
    const label = sizeLabel(it.name) || it.name;
    const key = label + '|' + (it.code || '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: it.id, code: it.code, name: it.name, unit: it.unit, price: it.price, size: label });
  }
  if (out.length < 2) return null;
  return out;
}

/** تركيزات كل الأصناف اللي فيها الكلام اللي المندوب كتبه (زي ما يكتب البراند لوحده) */
function brandSizeOptions(typedName, items) {
  const toks = baseTokens(typedName).filter((t) => t.length >= 3 && !isNumberToken(t));
  if (!toks.length) return null;
  const typedSet = new Set(toks);
  const out = [];
  const seen = new Set();
  for (const it of items) {
    const itSet = new Set(tokenize(it.name));
    if (!toks.every((t) => itSet.has(t))) continue;
    const label = sizeLabel(it.name);
    if (!label) continue;
    const base = baseName(it.name);
    let short = base.split(' ').filter((w) => w && !typedSet.has(w)).join(' ');
    const text = short ? label + ' · ' + short : label;
    const key = it.code || text;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: it.id, code: it.code, name: it.name, unit: it.unit, price: it.price, size: text });
  }
  if (out.length < 2) return null;
  out.sort((a, b) => (a.price == null ? 1 : 0) - (b.price == null ? 1 : 0) || (a.price || 0) - (b.price || 0));
  return out.slice(0, 10);
}

/** تركيزات عيلة الصنف: نفس الاسم، وبعده نفس البراند */
function familySizeOptions(item, items) {
  const a = sizeOptions(baseName(item.name), items);
  if (a) return a;
  const b = brandSizeOptions(item.name, items);
  if (b) return b;
  const toks = tokenize(item.name).filter((t) => t.length >= 4 && !isNumberToken(t) && !GENERIC_WORDS.has(t));
  for (const t of toks) {
    const c = brandSizeOptions(t, items);
    if (c) return c;
  }
  return null;
}

function buildVocab(items) {
  const v = new Set();
  for (const it of items) for (const t of tokenize(it.name + ' ' + (it.code || ''))) if (t) v.add(t);
  return v;
}

function baseTokens(name) {
  let tokens = tokenize(name);
  if (tokens.length && tokens[0].length > 3 && tokens[0].startsWith('و') && !NUM_WORDS[tokens[0]] && !UNIT_RE.test(tokens[0])) {
    tokens = [tokens[0].slice(1)].concat(tokens.slice(1));
  }
  return tokens;
}

/** يشيل الكلام اللي مش من عالم الأدوية من أول الاسم (زي "من صيدلية العزبي") */
function trimLeadingNoise(tokens, vocab) {
  let i = 0;
  while (i < tokens.length - 1 && !vocab.has(tokens[i]) && tokens[i].length >= 3) i++;
  return tokens.slice(i);
}

function aliasKey(x) {
  return normalize(x).replace(/\s+/g, ' ').trim();
}

/** يطابق سطر واحد على الكتالوج. مش متطابق = «مش في الكتالوج» */
function matchLine(line, items, vocab, aliases) {
  const v = vocab || buildVocab(items);
  const typedName = line.name || '';

  // ١) مرادف اتحفظ قبل كده لنفس الاسم اللي المندوب كتبه
  if (Array.isArray(aliases) && aliases.length) {
    const key = aliasKey(typedName);
    const hit = aliases.find((al) => al && aliasKey(al.typed || '') === key);
    const item = hit ? items.find((it) => it.id === hit.item_id) : null;
    if (item) {
      return {
        raw: line.raw, typed: typedName, qty: line.qty,
        item_id: item.id, code: item.code, name: item.name, unit: item.unit,
        price: item.price, in_catalog: true, needs_review: false,
        asked_size: askedSizeOf(line), item_size: sizeOf(item.name),
        match_score: 1, from_alias: true, suggestions: [],
      };
    }
  }

  // ٢) مطابقة كود كاملة
  const typedCompact = compactCode(typedName);
  if (typedCompact.length >= 4) {
    const byCode = items.find((it) => compactCode(it.code || '') === typedCompact);
    if (byCode) {
      return {
        raw: line.raw, typed: typedName, qty: line.qty,
        item_id: byCode.id, code: byCode.code, name: byCode.name, unit: byCode.unit,
        price: byCode.price, in_catalog: true, needs_review: false,
        asked_size: askedSizeOf(line), item_size: sizeOf(byCode.name),
        match_score: 1, suggestions: [],
      };
    }
  }

  // ٢.٥) الاسم مطابق بالظبط للصنف، بس التركيز مش مكتوب والصنف ليه تركيزات => اعرض التركيزات
  const askedSize = askedSizeOf(line);
  if (!askedSize) {
    const opts = sizeOptions(baseName(typedName), items);
    if (opts) {
      return {
        raw: line.raw, typed: typedName, qty: line.qty,
        item_id: null, code: '', name: typedName, unit: '', price: null,
        in_catalog: true, needs_review: true, needs_size_choice: true, size_options: opts,
        asked_size: null, item_size: null, match_score: 1, suggestions: [],
      };
    }
  }

  // ٣) مطابقة كلمات كاملة
  const tokens = trimLeadingNoise(baseTokens(typedName), v);
  const probe = tokens.join(' ') || typedName;
  const scored = items
    .map((it) => {
      const r = scoreItem(probe, it);
      return { item: it, ...r };
    })
    .filter((x) => x.covTyped >= MIN_COV_TYPED && x.typedDistinct >= 1 &&
      x.score >= MATCH_OK &&
      (x.covItem >= 0.5 || (uniq(tokenize(probe)).length >= 2 && x.covItem >= 0.33)))
    .sort((a, b) => (b.score - a.score) || (b.covItem - a.covItem) || (a.item.name.length - b.item.name.length));

  const best = scored[0] || null;
  let chosen = best ? best.item : null;
  let score = best ? best.score : 0;

  // الصنف اتحدد بثقة بس التركيز مش مكتوب وليه أكتر من تركيز => اعرض التركيزات
  if (chosen && !askedSize) {
    const opts = sizeOptions(baseName(chosen.name), items);
    if (opts) {
      return {
        raw: line.raw, typed: typedName, qty: line.qty,
        item_id: null, code: '', name: typedName, unit: '', price: null,
        in_catalog: true, needs_review: true, needs_size_choice: true, size_options: opts,
        asked_size: null, item_size: null, match_score: score, suggestions: [],
      };
    }
  }

  // المقاس لازم يطابق لو الاتنين فيهم مقاس
  if (chosen) {
    const itemSize = sizeOf(chosen.name);
    if (askedSize && itemSize && askedSize !== itemSize) { chosen = null; score = best.score; }
  }

  // ٤) مفيش تطابق عادي => لو كتب براند/كلمة موجودة في أكتر من صنف، اعرض تركيزاتهم
  if (!chosen && !askedSize) {
    const brandOpts = brandSizeOptions(typedName, items);
    if (brandOpts) {
      return {
        raw: line.raw, typed: typedName, qty: line.qty,
        item_id: null, code: '', name: typedName, unit: '', price: null,
        in_catalog: true, needs_review: true, needs_size_choice: true, size_options: brandOpts,
        asked_size: null, item_size: null, match_score: 1, suggestions: [],
      };
    }
  }

  // ٥) مفيش تطابق عادي => جرّب المطابقة الصوتية (غلطات النطق)
  let suggest = null;
  let fuzzyAuto = null;
  if (!chosen) {
    const fb = fuzzyBest(typedName, items);
    if (fb && fb.score >= 0.62 && fb.best >= 0.62 && (fb.anchored || 0) >= 0.6) {
      const opts = !askedSize ? sizeOptions(baseName(fb.item.name), items) : null;
      if (opts) {
        return {
          raw: line.raw, typed: typedName, qty: line.qty,
          item_id: null, code: '', name: typedName, unit: '', price: null,
          in_catalog: true, needs_review: true, needs_size_choice: true, size_options: opts,
          asked_size: askedSize, item_size: null, match_score: fb.score, suggestions: [],
        };
      }
      const margin = fb.score - (fb.second || 0);
      if (fb.score >= 0.94 && fb.best >= 0.92 && fb.cover >= 0.9 && margin >= 0.04) {
        fuzzyAuto = fb.item;
        chosen = fb.item;
        score = Math.round(fb.score * 1000) / 1000;
      } else {
        suggest = {
          id: fb.item.id, code: fb.item.code, name: fb.item.name, unit: fb.item.unit,
          price: fb.item.price, score: Math.round(fb.score * 1000) / 1000,
          size_options: askedSize ? null : familySizeOptions(fb.item, items),
        };
      }
    }
  }

  return {
    raw: line.raw,
    typed: typedName,
    qty: line.qty,
    item_id: chosen ? chosen.id : null,
    code: chosen ? chosen.code : '',
    name: chosen ? chosen.name : typedName,
    unit: chosen ? chosen.unit : '',
    price: chosen ? chosen.price : null,
    in_catalog: !!chosen,
    needs_review: false,
    asked_size: askedSize,
    item_size: chosen ? sizeOf(chosen.name) : null,
    match_score: score,
    suggestions: [],
    fuzzy: !!fuzzyAuto,
    suggest: suggest || null,
  };
}


/* ------------------ مطابقة صوتية تتغاضى عن أخطاء النطق ------------------
   الصوت بيكتب الاسم زي ما سمعه: «سنسوداين» -> «حسين سودان». فبنقارن
   الهيكل الصوتي للحروف (من غير حروف العلة) بدل الحروف نفسها.
   لو الثقة عالية بنطابق على طول، ولو متوسطة بنرجع اقتراح واحد بس (مش قايمة). */

const PHON_MAP = {
  'ا': 'ا', 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ى': 'ي', 'ي': 'ي', 'ئ': 'ي',
  'ة': 'ه', 'ه': 'ه', 'ح': 'ه', 'خ': 'ه',
  'س': 'س', 'ص': 'س', 'ث': 'س',
  'ت': 'ت', 'ط': 'ت',
  'ز': 'ز', 'ذ': 'ز', 'ظ': 'ز',
  'ق': 'ك', 'ك': 'ك',
  'د': 'د', 'ض': 'د',
  'ع': 'ا', 'ء': 'ا', 'ؤ': 'و',
  'غ': 'ج', 'ج': 'ج',
  'ف': 'ف', 'ب': 'ب', 'م': 'م', 'ن': 'ن', 'ل': 'ل', 'ر': 'ر', 'ش': 'ش', 'و': 'و',
};

/** الهيكل الصوتي لكلمة: حروف متقاربة في النطق بتتوحّد، وحروف العلة بتتشال */
function phonWord(word) {
  let out = '';
  for (const ch of normalize(word)) {
    if (PHON_MAP[ch]) out += PHON_MAP[ch];
  }
  if (out.length > 3) out = out.replace(/[اوي]/g, '');
  return out.replace(/(.)\1+/g, '$1');
}

function levDist(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Array(n + 1);
  let cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    const t = prev; prev = cur; cur = t;
  }
  return prev[n];
}

function simRatio(a, b) {
  if (!a || !b) return 0;
  const max = Math.max(a.length, b.length);
  return 1 - levDist(a, b) / max;
}

const PHON_SKIP = new Set(['متعدد', 'متعدده', 'جديد', 'جديده', 'عرض', 'مجانا', 'مجاناً', 'قطعه', 'علبه',
  'مش', 'موجود', 'موجوده', 'خالص', 'حاجه', 'حاجة', 'اي', 'أي', 'عايز', 'عاوز']);

function phonTokens(name) {
  const out = [];
  for (const rawTok of tokenize(name)) {
    if (PHON_SKIP.has(rawTok) || /^\d+$/.test(rawTok)) continue;
    const t = phonWord(rawTok);
    if (t.length >= 2) out.push(t);
  }
  return out;
}

const phonCache = new WeakMap();
function phonIndex(items) {
  let m = phonCache.get(items);
  if (m) return m;
  m = items.map((it) => ({ item: it, toks: phonTokens(it.name), joined: phonTokens(it.name).join('') }));
  phonCache.set(items, m);
  return m;
}

/** أقرب صنف صوتيًا: {item, score, anchor} أو null */
function fuzzyBest(typedName, items) {
  const typed = phonTokens(typedName);
  if (!typed.length) return null;
  const typedJoined = typed.join('');
  const scored = [];
  for (const row of phonIndex(items)) {
    if (!row.toks.length) continue;
    let best = 0;
    let anchored = 0;
    let hits = 0;
    for (const t of typed) {
      let s = 0;
      for (const it of row.toks) {
        const v = simRatio(t, it);
        if (v > s) s = v;
      }
      if (s >= 0.7) hits++;
      if (s > best) best = s;
      // كلمة عامة (كريم/شامبو/معجون) مش دليل كافي على الصنف
      if (!GENERIC_WORDS.has(t) && s > anchored) anchored = s;
    }
    const joined = simRatio(typedJoined, row.joined);
    let joinedTok = 0;
    for (const it of row.toks) {
      const v = simRatio(typedJoined, it);
      if (v > joinedTok) joinedTok = v;
    }
    const cover = hits / typed.length;
    const score = Math.max(
      best * 0.6 + cover * 0.4,
      joined * 0.85 + cover * 0.15,
      joinedTok * 0.9 + cover * 0.1
    );
    if (score > 0) scored.push({ item: row.item, score, best, cover, anchored });
  }
  if (!scored.length) return null;
  scored.sort((a, b) => b.score - a.score || b.cover - a.cover || a.item.name.length - b.item.name.length);
  const top = scored[0];
  top.second = scored[1] ? scored[1].score : 0;
  top.anchored = top.anchored || 0;
  return top;
}

function parseToLines(text, items, aliases) {
  const vocab = buildVocab(items);
  return parseOrderText(text).map((l) => matchLine(l, items, vocab, aliases));
}

module.exports = { parseOrderText, parseToLines, matchLine, normalize, buildVocab, aliasKey, MATCH_OK, baseName, sizeOptions, sizeOf, askedSizeOf, fuzzyBest, phonWord, simRatio, brandSizeOptions, familySizeOptions };

/* ---------------------- تحليل نص الديل (صنف + كمية + سعر) ---------------------- */
const PRICE_HINTS = ['بسعر', 'سعر', 'بقيمه', 'قيمه', 'ب', 'بـ'];
const CURRENCY = new Set(['جنيه', 'جنية', 'egp', 'ج', 'م']);

/** يرجّع {name, qty, price} من كلام زي «سنسوداين ١٢ علبة بسعر ٢٥» */
function parseDealText(text) {
  const norm = normalize(text);
  const tokens = digitize(norm.split(' ').filter(Boolean));
  let qty = null;
  let price = null;
  const nameTokens = [];

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const prev = tokens[i - 1] || '';
    if (isNumberToken(t)) {
      const next = tokens[i + 1] || '';
      if (PRICE_HINTS.includes(prev) || next === 'جنيه' || next === 'جنية' || next === 'egp') {
        if (price == null) { price = Number(t); continue; }
      }
      if (STRENGTH_WORDS.has(next)) { nameTokens.push(t, next); i++; continue; }
      if (qty == null) { qty = Number(t); continue; }
      if (price == null) { price = Number(t); continue; }
    }
    if (UNIT_WORDS.has(t) || FILLERS.has(t) || PRICE_HINTS.includes(t) || CURRENCY.has(t)) continue;
    nameTokens.push(t);
  }
  return {
    name: cleanName(nameTokens),
    qty: qty != null && qty > 0 ? qty : 1,
    price: price != null && price >= 0 ? price : null,
  };
}

module.exports.parseDealText = parseDealText;
