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

function cleanName(tokens) {
  // بنشيل كلمات الحشو والوحدات، ونسيب كلمة التركيز (مل/مجم) لو قبلها رقم — عشان نعرف نقارن المقاس
  const kept = [];
  for (const t of tokens) {
    if (FILLERS.has(t) || UNIT_WORDS.has(t)) continue;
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

function scoreItem(name, item) {
  const n = normalize(name);
  const nTokens = n.split(' ').filter(Boolean);
  const full = normalize(item.name);
  const fullTokens = full.split(' ').filter(Boolean);
  const code = normalize(item.code || '');
  const a = n.replace(/\s+/g, '');
  const b = full.replace(/\s+/g, '');
  const aNoNum = a.replace(/\d+/g, '');
  const bNoNum = b.replace(/\d+/g, '');
  let sim = Math.max(similarity(a, b), similarity(aNoNum, bNoNum));
  if (bNoNum.startsWith(aNoNum) && aNoNum.length >= 3) sim = Math.max(sim, 0.9);
  if (aNoNum.length >= 3 && bNoNum.includes(aNoNum)) sim = Math.max(sim, 0.85);
  const cov = tokenCoverage(nTokens, fullTokens.concat(code ? [code] : []));
  let score = 0.45 * sim + 0.55 * cov;
  if (code && a === code) score = 1;
  return Math.round(score * 1000) / 1000;
}

const MATCH_OK = 0.62;
const MATCH_MAYBE = 0.38;

/** مقاس/تركيز الصنف: "20 مل"، "625 مجم" — عشان نمسك لو الصنف اللي اتطابق مقاسه مختلف */
function sizeOf(str) {
  const m = normalize(str).match(/(\d+(?:\.\d+)?)\s*(مل|مجم|ملجم|جم|جرام|قرص|كبسوله|امبول|شريط|قطعه)/);
  return m ? m[1] + m[2] : null;
}

/** مفردات الكتالوج — بنستخدمها نشيل الكلام الزيادة قبل اسم الصنف */
function buildVocab(items) {
  const v = new Set();
  for (const it of items) {
    for (const t of normalize(it.name + ' ' + (it.code || '')).split(' ')) if (t) v.add(t);
  }
  return v;
}

function baseTokens(name) {
  let tokens = normalize(name).split(' ').filter(Boolean);
  // "وكتافلام" -> "كتافلام"
  if (tokens.length && tokens[0].length > 3 && tokens[0].startsWith('و') && !NUM_WORDS[tokens[0]] && !UNIT_WORDS.has(tokens[0])) {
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

/** يطابق سطر واحد على الكتالوج */
function matchLine(line, items, vocab) {
  const v = vocab || buildVocab(items);
  const tokens = trimLeadingNoise(baseTokens(line.name), v);

  function bestFor(variantTokens) {
    const name = variantTokens.join(' ');
    const scored = items
      .map((it) => ({ item: it, score: scoreItem(name, it) }))
      .sort((x, y) => y.score - x.score)
      .slice(0, 3);
    return { scored, top: scored[0] ? scored[0].score : 0 };
  }

  let best = bestFor(tokens);
  if (best.top < MATCH_OK) {
    for (let i = 1; i < tokens.length; i++) {
      const cand = bestFor(tokens.slice(i));
      if (cand.top * 0.95 > best.top) best = { scored: cand.scored, top: cand.top * 0.95 };
    }
  }
  const topScore = Math.round(best.top * 1000) / 1000;
  let matched = !!(best.scored[0] && topScore >= MATCH_OK);
  const chosen = matched ? best.scored[0].item : null;
  // لو المقاس اللي المندوب قاله مختلف عن مقاس الصنف اللي اتطابق → مراجعة
  let sizeMismatch = false;
  if (chosen) {
    const askedSize = sizeOf(line.name);
    const itemSize = sizeOf(chosen.name);
    if (askedSize && itemSize && askedSize !== itemSize) {
      sizeMismatch = true;
      matched = false;
    }
  }
  return {
    raw: line.raw,
    typed: line.name,
    qty: line.qty,
    item_id: chosen ? chosen.id : null,
    code: chosen ? chosen.code : '',
    name: chosen ? chosen.name : line.name,
    unit: chosen ? chosen.unit : 'قطعة',
    price: chosen ? chosen.price : null,
    needs_review: !matched,
    size_mismatch: sizeMismatch,
    asked_size: chosen ? sizeOf(line.name) : null,
    item_size: chosen ? sizeOf(chosen.name) : null,
    match_score: topScore,
    suggestions: best.scored
      .filter((s) => s.score >= MATCH_MAYBE)
      .map((s) => ({ id: s.item.id, code: s.item.code, name: s.item.name, unit: s.item.unit, price: s.item.price, score: s.score })),
  };
}

function parseToLines(text, items) {
  const vocab = buildVocab(items);
  return parseOrderText(text).map((l) => matchLine(l, items, vocab));
}

module.exports = { parseOrderText, parseToLines, matchLine, normalize, buildVocab, MATCH_OK };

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
