#!/usr/bin/env node
/**
 * migrate.js — ينشئ جداول Postgres (CREATE TABLE IF NOT EXISTS) ويوري اللي فيها.
 *
 *   DATABASE_URL=postgres://... node migrate.js
 *
 * زرع بيانات البداية بيحصل تلقائي على أول تشغيل للسيرفر لو الجداول فاضية.
 * للاختبار المحلي من غير سيرفر: PGLITE_DIR=/tmp/rv-pg node migrate.js
 */
const STORE = require('./lib/store');

async function main() {
  if (STORE.MODE === 'file') {
    console.log('مفيش DATABASE_URL — التطبيق شغال بالملف المحلي data/db.json، مش محتاج ترحيل.');
    return;
  }
  console.log('الترحيل على: ' + STORE.MODE);
  await STORE.connect();
  await STORE.ensureSchema();
  console.log('الجداول جاهزة: ' + STORE.COLLECTIONS.join(', ') + ', order_lines, photos');

  const loaded = await STORE.loadAll();
  const counts = STORE.COLLECTIONS.map((t) => `${t}=${(loaded[t] || []).length}`).join(' ');
  if ((loaded.users || []).length) {
    console.log('القاعدة فيها داتا: ' + counts);
  } else {
    console.log('الجداول فاضية — أول تشغيل للسيرفر هيزرع بيانات البداية تلقائي.');
  }
  await STORE.close();
  console.log('خلص ✓');
}

main().catch((e) => {
  console.error('الترحيل فشل: ' + e.message);
  process.exit(1);
});
