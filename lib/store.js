/* طبقة تخزين قابلة للتبديل
   - لو فيه DATABASE_URL → Postgres (Neon) وكل حاجة بتتحفظ في القاعدة.
   - لو مفيش → الملف المحلي data/db.json زي الأول بالظبط.
   القراءة كلها بتحصل مرة عند التشغيل، والكتابة بتتم على الجداول اللي اتغيرت بس.
   للاختبار المحلي من غير سيرفر Postgres: PGLITE_DIR=/tmp/pgdata (WASM Postgres). */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const COLLECTIONS = ['users', 'items', 'pharmacies', 'visits', 'orders', 'deals', 'shifts', 'offers', 'offer_actions', 'notifications', 'aliases', 'suggestions', 'suppliers', 'companies', 'codings', 'announcements', 'location_requests', 'collections', 'settings', 'geocache', 'payments', 'claims'];
// مجموعات شكلها كائن (id -> قيمة) مش مصفوفة
const OBJECT_COLLECTIONS = new Set(['shifts', 'settings', 'geocache']);

const DATABASE_URL = process.env.DATABASE_URL || '';
const PGLITE_DIR = process.env.PGLITE_DIR || '';
// ممكن نوصل للقاعدة بأجزاء منفصلة (PGHOST/PGUSER/PGPASSWORD/PGDATABASE) بدل رابط كامل
const PG_PARTS = !!(process.env.PGHOST && process.env.PGUSER && process.env.PGDATABASE);
const MODE = DATABASE_URL || PG_PARTS ? 'pg' : (PGLITE_DIR ? 'pglite' : 'file');

let pool = null;
let lastSynced = {}; // اسم المجموعة -> آخر JSON اتزامن

const SCHEMA_SQL = `
${COLLECTIONS.map((t) => `CREATE TABLE IF NOT EXISTS ${t} (id text PRIMARY KEY, doc jsonb NOT NULL);`).join('\n')}
CREATE TABLE IF NOT EXISTS order_lines (
  id text PRIMARY KEY,
  order_id text NOT NULL,
  item_id text,
  code text,
  name text,
  unit text,
  price numeric,
  qty numeric,
  fulfil text,
  custom boolean DEFAULT false,
  covered boolean DEFAULT false,
  doc jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS order_lines_order_idx ON order_lines (order_id);
CREATE TABLE IF NOT EXISTS photos (
  id text PRIMARY KEY,
  mime text NOT NULL,
  bytes bytea NOT NULL,
  created_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS track_points (
  id text PRIMARY KEY,
  rep_id text NOT NULL,
  date text NOT NULL,
  ts timestamptz NOT NULL,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  accuracy integer,
  area text,
  source text,
  doc jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS track_points_date_idx ON track_points (date, rep_id, ts);
CREATE UNIQUE INDEX IF NOT EXISTS track_points_rep_ts_key ON track_points (rep_id, ts);
`;

async function connect() {
  if (MODE === 'pg') {
    const { Pool } = require('pg');
    const cfg = DATABASE_URL
      ? { connectionString: DATABASE_URL }
      : {
        host: process.env.PGHOST,
        port: Number(process.env.PGPORT || 5432),
        user: process.env.PGUSER,
        password: process.env.PGPASSWORD,
        database: process.env.PGDATABASE,
      };
    const hostStr = String(cfg.host || DATABASE_URL || '');
    const ssl = /localhost|127\.0\.0\.1/.test(hostStr) || process.env.PGSSLMODE === 'disable'
      ? undefined
      : { rejectUnauthorized: false };
    pool = new Pool({ ...cfg, ssl, max: 5, connectionTimeoutMillis: 8000 });
    pool.on('error', (e) => console.error('[db] خطأ في الاتصال:', e.message));
  } else if (MODE === 'pglite') {
    const { PGlite } = require('@electric-sql/pglite');
    const lite = new PGlite(PGLITE_DIR);
    pool = {
      query: async (sql, params) => {
        const res = await lite.query(sql, params);
        if (Array.isArray(res)) return { rows: res };
        return { rows: (res && res.rows) || [] };
      },
      end: () => lite.close(),
      __lite: lite,
    };
  }
}

async function q(sql, params) {
  if (!pool) throw new Error('قاعدة البيانات مش متصلة');
  return pool.query(sql, params);
}

async function ensureSchema() {
  if (MODE === 'file') return;
  // بننفذ كل أمر لوحده (بعض المكتبات مش بتقبل أكتر من أمر في استعلام واحد)
  const statements = SCHEMA_SQL.split(';').map((x) => x.trim()).filter(Boolean);
  for (const st of statements) await q(st);
}

/** تحميل كل الداتا من القاعدة على شكل نفس شكل db.json */
async function loadAll() {
  const db = {};
  for (const t of COLLECTIONS) {
    const r = await q(`SELECT id, doc FROM ${t} ORDER BY id`);
    if (OBJECT_COLLECTIONS.has(t)) {
      const obj = {};
      for (const row of r.rows) obj[row.id] = row.doc;
      db[t] = obj;
    } else {
      db[t] = r.rows.map((row) => row.doc);
    }
  }
  return db;
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** كتابة المجموعات اللي اتغيرت بس (upsert + حذف اللي اتشال) */
async function saveCollections(db, names) {
  if (MODE === 'file') return;
  const list = (names && names.length ? names : COLLECTIONS).filter((n) => COLLECTIONS.includes(n));
  for (const name of list) {
    const raw = db[name];
    const rows = OBJECT_COLLECTIONS.has(name)
      ? Object.keys(raw || {}).map((k) => ({ id: k, doc: raw[k] }))
      : (raw || []);
    const json = JSON.stringify(rows);
    if (lastSynced[name] === json) continue;
    const ids = rows.map((r) => String(r.id || (r.doc && r.doc.id)));
    for (const part of chunk(rows, 200)) {
      const values = [];
      const params = [];
      part.forEach((row, i) => {
        params.push(String(row.id), JSON.stringify(row.doc !== undefined ? row.doc : row));
        values.push(`($${i * 2 + 1}, $${i * 2 + 2}::jsonb)`);
      });
      await q(
        `INSERT INTO ${name} (id, doc) VALUES ${values.join(',')}
         ON CONFLICT (id) DO UPDATE SET doc = EXCLUDED.doc`,
        params
      );
    }
    await q(`DELETE FROM ${name} WHERE NOT (id = ANY($1::text[]))`, [ids]);
    if (name === 'orders') await syncOrderLines(raw || []);
    lastSynced[name] = json;
  }
}

async function syncOrderLines(orders) {
  const lines = [];
  for (const o of orders) {
    for (const l of o.items || []) {
      lines.push({
        id: String(l.id || `${o.id}_${lines.length}`),
        order_id: o.id,
        item_id: l.item_id || null,
        code: l.code || null,
        name: l.name || null,
        unit: l.unit || null,
        price: l.price != null ? Number(l.price) : null,
        qty: l.qty != null ? Number(l.qty) : null,
        fulfil: l.fulfil || null,
        custom: !!l.custom,
        covered: !!l.covered,
        doc: l,
      });
    }
  }
  for (const part of chunk(lines, 200)) {
    const values = [];
    const params = [];
    part.forEach((row, i) => {
      const b = i * 12;
      params.push(row.id, row.order_id, row.item_id, row.code, row.name, row.unit, row.price, row.qty, row.fulfil, row.custom, row.covered, JSON.stringify(row.doc));
      values.push(`($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8},$${b + 9},$${b + 10},$${b + 11},$${b + 12}::jsonb)`);
    });
    await q(
      `INSERT INTO order_lines (id, order_id, item_id, code, name, unit, price, qty, fulfil, custom, covered, doc)
       VALUES ${values.join(',')}
       ON CONFLICT (id) DO UPDATE SET order_id = EXCLUDED.order_id, item_id = EXCLUDED.item_id,
         code = EXCLUDED.code, name = EXCLUDED.name, unit = EXCLUDED.unit, price = EXCLUDED.price,
         qty = EXCLUDED.qty, fulfil = EXCLUDED.fulfil, custom = EXCLUDED.custom,
         covered = EXCLUDED.covered, doc = EXCLUDED.doc`,
      params
    );
  }
  const ids = lines.map((l) => l.id);
  if (ids.length) await q('DELETE FROM order_lines WHERE NOT (id = ANY($1::text[]))', [ids]);
  else await q('DELETE FROM order_lines');
}

/** الصور: بتتخزن في القاعدة عشان تفضل بعد restart */
async function putPhoto(buffer, mime, explicitId) {
  const id = explicitId || 'ph_' + crypto.randomBytes(8).toString('hex');
  await q(
    'INSERT INTO photos (id, mime, bytes, created_at) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO UPDATE SET bytes = EXCLUDED.bytes, mime = EXCLUDED.mime',
    [id, mime, buffer, new Date().toISOString()]
  );
  return id;
}

async function getPhoto(id) {
  const r = await q('SELECT mime, bytes FROM photos WHERE id = $1', [id]);
  if (!r.rows.length) return null;
  const row = r.rows[0];
  const bytes = row.bytes && row.bytes.__proto__ ? row.bytes : row.bytes;
  return { mime: row.mime, bytes: Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes) };
}

async function ping() {
  if (MODE === 'file') return true;
  try { await q('SELECT 1'); return true; } catch (e) { return false; }
}

async function close() {
  if (pool && pool.end) await pool.end();
}

/** نقاط المسار: إدخال دفعي — أي نقطة مكررة (نفس المندوب ونفس الوقت) بتتجاهل
    عشان الخدمة على الموبايل تقدر تعيد الإرسال من غير نقط مكررة. */
async function addTrackPoints(points) {
  if (MODE === 'file') return [];
  const inserted = [];
  for (const part of chunk(points, 200)) {
    const values = [];
    const params = [];
    part.forEach((p, i) => {
      const b = i * 10;
      params.push(
        String(p.id), String(p.rep_id), String(p.date), String(p.ts),
        Number(p.lat), Number(p.lng),
        p.accuracy != null ? Math.round(Number(p.accuracy)) : null,
        p.area || null, p.source || null, JSON.stringify(p)
      );
      values.push(`($${b + 1},$${b + 2},$${b + 3},$${b + 4}::timestamptz,$${b + 5},$${b + 6},$${b + 7},$${b + 8},$${b + 9},$${b + 10}::jsonb)`);
    });
    const r = await q(
      `INSERT INTO track_points (id, rep_id, date, ts, lat, lng, accuracy, area, source, doc)
       VALUES ${values.join(',')}
       ON CONFLICT DO NOTHING
       RETURNING id`,
      params
    );
    for (const row of r.rows || []) inserted.push(row.id);
  }
  return inserted;
}

/** نقاط يوم واحد مرتبة بالوقت */
async function trackPointsFor(date) {
  if (MODE === 'file') return [];
  const r = await q('SELECT doc FROM track_points WHERE date = $1 ORDER BY ts', [String(date)]);
  return (r.rows || []).map((row) => row.doc);
}

/** الأيام اللي فيها نقاط مسار، الأحدث الأول */
async function trackDatesList(limit) {
  if (MODE === 'file') return [];
  const r = await q(
    'SELECT date FROM track_points GROUP BY date ORDER BY date DESC LIMIT $1',
    [Math.max(1, Math.min(365, Number(limit) || 60))]
  );
  return (r.rows || []).map((row) => row.date);
}

/** تنظيف تلقائي: نشيل النقط الأقدم من عدد الأيام ده */
async function purgeTrackPoints(beforeDate) {
  if (MODE === 'file') return 0;
  const r = await q('DELETE FROM track_points WHERE date < $1', [String(beforeDate)]);
  return r.rowCount || 0;
}

module.exports = {
  MODE, COLLECTIONS, connect, ensureSchema, loadAll, saveCollections, putPhoto, getPhoto, ping, close,
  addTrackPoints, trackPointsFor, trackDatesList, purgeTrackPoints,
};
