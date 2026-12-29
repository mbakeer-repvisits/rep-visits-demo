/* توكنات موقّعة (HMAC) بدل الجلسات اللي في الذاكرة.
   السبب: الجلسات القديمة كانت Map في الذاكرة — أي إعادة تشغيل للسيرفر
   (نشر جديد، أو نوم السيرفر المجاني بعد ١٥ دقيقة سكون) كانت بتضيّعها كلها،
   فيطلع للمندوب «محتاج تسجيل دخول» وهو داخل. التوكن الموقّع بيتحقق منه
   من غير أي حالة محفوظة، فبيفضل شغال بعد أي إعادة تشغيل. */

const crypto = require('crypto');

const DAY = 24 * 60 * 60 * 1000;
const TTL_DAYS = 180;      // عمر التوكن
const GRACE_DAYS = 30;     // سماحية بعد الانتهاء عشان التجديد التلقائي

function b64u(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64u(str) {
  return Buffer.from(String(str).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}
function mac(secret, body) {
  return b64u(crypto.createHmac('sha256', secret).update(body).digest());
}

/** توكن جديد لمستخدم: base64url({u,e}).hmac */
function sign(secret, userId, days = TTL_DAYS) {
  const exp = Date.now() + days * DAY;
  const body = b64u(JSON.stringify({ u: userId, e: exp }));
  return body + '.' + mac(secret, body);
}

/** يرجّع {u, e} لو التوكن سليم، أو null */
function verify(secret, token, graceDays = GRACE_DAYS) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [body, got] = parts;
  const want = mac(secret, body);
  if (got.length !== want.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want))) return null;
  let payload = null;
  try { payload = JSON.parse(unb64u(body)); } catch (e) { return null; }
  if (!payload || !payload.u) return null;
  if (typeof payload.e === 'number' && Date.now() > payload.e + graceDays * DAY) return null;
  return payload;
}

module.exports = { sign, verify, TTL_DAYS, GRACE_DAYS };
