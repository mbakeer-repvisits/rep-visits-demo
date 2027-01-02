package com.gawla.reps;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.ArrayList;
import java.util.List;

/**
 * إرسال النقط المتراكمة للسيرفر (POST /api/track).
 *
 * - بيبعت أقدم 50 نقطة كل مرة بالـtimestamp الأصلي.
 * - النقط بتتشال من الطابور بس لما السيرفر يرد 200.
 * - لو التوكن خلص (401) بيجدد نفسه من /api/refresh ويكمّل، من غير ما
 *   المندوب يفتح التطبيق.
 * - لو النت واقف، النقط بتفضل على القرص وتتبعت أول ما يرجع.
 */
public class TrackUploader {

    private static final Object LOCK = new Object();
    private static volatile boolean running = false;

    public static final String PREFS = "gawla_track";
    public static final String KEY_TOKEN = "token";
    public static final String KEY_BASE = "base";
    public static final String KEY_INTERVAL = "interval_min";
    public static final String KEY_ACTIVE = "active";
    public static final String KEY_LAST_SEND = "last_send_at";
    public static final String KEY_LAST_ERROR = "last_error";

    public static final String DEFAULT_BASE = "https://rep-visits-demo.vercel.app";

    public static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static String base(Context ctx) {
        String b = prefs(ctx).getString(KEY_BASE, "");
        if (b == null || b.isEmpty()) b = DEFAULT_BASE;
        while (b.endsWith("/")) b = b.substring(0, b.length() - 1);
        return b;
    }

    public static int intervalMin(Context ctx) {
        return Math.max(1, Math.min(60, prefs(ctx).getInt(KEY_INTERVAL, 2)));
    }

    /** بيحاول يفضّي الطابور. آمن إنه يتنده من أكتر من مكان في نفس الوقت. */
    public static void flush(Context ctx) {
        synchronized (LOCK) {
            if (running) return;
            running = true;
        }
        try {
            for (int round = 0; round < 5; round++) {
                List<TrackStore.Pending> rows = TrackStore.pending(ctx, 50);
                if (rows.isEmpty()) return;
                String token = prefs(ctx).getString(KEY_TOKEN, "");
                if (token == null || token.isEmpty()) {
                    setError(ctx, "مفيش تسجيل دخول");
                    return;
                }
                int code = postPoints(ctx, token, rows);
                if (code == 200) {
                    List<String> ids = new ArrayList<>();
                    for (TrackStore.Pending p : rows) ids.add(p.id);
                    TrackStore.remove(ctx, ids);
                    prefs(ctx).edit().putLong(KEY_LAST_SEND, System.currentTimeMillis())
                            .remove(KEY_LAST_ERROR).apply();
                    continue;
                }
                if (code == 401) {
                    if (refreshToken(ctx, token)) continue;
                    setError(ctx, "الجلسة انتهت — افتح التطبيق");
                    return;
                }
                setError(ctx, code == -1 ? "مفيش نت" : ("السيرفر رد " + code));
                return;
            }
        } catch (Exception e) {
            setError(ctx, e.getMessage() == null ? "خطأ في الإرسال" : e.getMessage());
        } finally {
            synchronized (LOCK) {
                running = false;
            }
        }
    }

    /** ISO-8601 بتوقيت UTC — من غير java.time عشان تشتغل على أندرويد 6 */
    private static String iso(long ts) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date(ts));
    }

    private static void setError(Context ctx, String msg) {
        prefs(ctx).edit().putString(KEY_LAST_ERROR, msg).apply();
    }

    private static int postPoints(Context ctx, String token, List<TrackStore.Pending> rows) {
        try {
            JSONArray arr = new JSONArray();
            for (TrackStore.Pending p : rows) {
                JSONObject o = new JSONObject();
                o.put("id", p.id);
                o.put("lat", p.lat);
                o.put("lng", p.lng);
                o.put("ts", iso(p.ts));
                o.put("accuracy", (int) Math.round(p.accuracy));
                o.put("source", "native");
                arr.put(o);
            }
            JSONObject body = new JSONObject();
            body.put("points", arr);

            HttpURLConnection c = open(base(ctx) + "/api/track", "POST", token);
            writeBody(c, body.toString());
            int code = c.getResponseCode();
            String text = readAll(code >= 400 ? c.getErrorStream() : c.getInputStream());
            c.disconnect();
            if (code == 200) {
                try {
                    JSONObject r = new JSONObject(text);
                    if (r.has("interval_min")) {
                        prefs(ctx).edit().putInt(KEY_INTERVAL, r.optInt("interval_min", intervalMin(ctx))).apply();
                    }
                } catch (Exception ignored) {
                }
            }
            return code;
        } catch (Exception e) {
            return -1;
        }
    }

    private static boolean refreshToken(Context ctx, String token) {
        try {
            HttpURLConnection c = open(base(ctx) + "/api/refresh", "POST", token);
            writeBody(c, "{}");
            int code = c.getResponseCode();
            String text = readAll(code >= 400 ? c.getErrorStream() : c.getInputStream());
            c.disconnect();
            if (code != 200) return false;
            JSONObject r = new JSONObject(text);
            String fresh = r.optString("token", "");
            if (fresh.isEmpty()) return false;
            prefs(ctx).edit().putString(KEY_TOKEN, fresh).apply();
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** أقرب العملاء حوالين المندوب (لإشعار الوصول) — GET /api/arrivals */
    public static JSONObject nearby(Context ctx, double lat, double lng) {
        try {
            String token = prefs(ctx).getString(KEY_TOKEN, "");
            if (token == null || token.isEmpty()) return null;
            HttpURLConnection c = openGet(base(ctx) + "/api/arrivals?lat=" + lat + "&lng=" + lng, token);
            int code = c.getResponseCode();
            String text = readAll(code >= 400 ? c.getErrorStream() : c.getInputStream());
            c.disconnect();
            if (code == 401) {
                if (refreshToken(ctx, token)) return nearby(ctx, lat, lng);
                return null;
            }
            if (code != 200) return null;
            return new JSONObject(text);
        } catch (Exception e) {
            return null;
        }
    }

    /** حالة الشيفت من السيرفر: true/false، أو null لو مش قادر يوصل */
    public static Boolean shiftActive(Context ctx) {
        try {
            String token = prefs(ctx).getString(KEY_TOKEN, "");
            if (token == null || token.isEmpty()) return null;
            HttpURLConnection c = openGet(base(ctx) + "/api/shift/state", token);
            int code = c.getResponseCode();
            String text = readAll(code >= 400 ? c.getErrorStream() : c.getInputStream());
            c.disconnect();
            if (code == 401) {
                if (!refreshToken(ctx, token)) return null;
                return shiftActive(ctx);
            }
            if (code != 200) return null;
            JSONObject r = new JSONObject(text);
            JSONObject sh = r.optJSONObject("shift");
            return sh != null && sh.optBoolean("active", false);
        } catch (Exception e) {
            return null;
        }
    }

    private static HttpURLConnection openGet(String url, String token) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod("GET");
        c.setConnectTimeout(20000);
        c.setReadTimeout(20000);
        c.setRequestProperty("Accept", "application/json");
        if (token != null && !token.isEmpty()) c.setRequestProperty("Authorization", "Bearer " + token);
        return c;
    }

    private static HttpURLConnection open(String url, String method, String token) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod(method);
        c.setConnectTimeout(20000);
        c.setReadTimeout(20000);
        c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        c.setRequestProperty("Accept", "application/json");
        if (token != null && !token.isEmpty()) c.setRequestProperty("Authorization", "Bearer " + token);
        c.setDoOutput(true);
        return c;
    }

    private static void writeBody(HttpURLConnection c, String body) throws Exception {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        c.setFixedLengthStreamingMode(bytes.length);
        OutputStream os = c.getOutputStream();
        os.write(bytes);
        os.flush();
        os.close();
    }

    private static String readAll(InputStream in) {
        if (in == null) return "";
        try {
            BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = r.readLine()) != null) sb.append(line);
            r.close();
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }
}

