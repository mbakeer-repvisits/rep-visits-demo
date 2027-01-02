package com.gawla.reps;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.provider.Settings;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * خدمة تتبع المسار في الخلفية.
 *
 * بتشتغل كـForeground Service بإشعار دايم «بيتسجل مسارك» — يعني الـGPS
 * بيفضل شغال والتطبيق مقفول أو في الخلفية أو الشاشة طافية.
 *
 * كل قراءة موقع: بتتخزن على القرص الأول (TrackStore) وبعدين بتتبعت
 * (TrackUploader). لو النت قطع، النقط بتتبعت بعد كده بالوقت الأصلي.
 */
public class TrackService extends Service implements LocationListener {

    public static final String CHANNEL_ID = "gawla_track";
    public static final String ARRIVAL_CHANNEL_ID = "gawla_arrival";
    public static final int NOTIF_ID = 4711;
    private static final long NEAR_CHECK_MS = 45 * 1000L; // فحص القرب كل 45 ثانية بالكتير
    private long lastNearCheck = 0;

    public static final String ACTION_START = "com.gawla.reps.TRACK_START";
    public static final String ACTION_STOP = "com.gawla.reps.TRACK_STOP";

    private LocationManager lm;
    private HandlerThread thread;
    private Handler worker;
    private ExecutorService executor;
    private volatile boolean tracking = false;
    private String lastNote = "";
    private static final long SHIFT_CHECK_MS = 10 * 60 * 1000L; // كل 10 دقايق نسأل الشيفت لسه شغال؟

    /** لو السيرفر قفل الشيفت (آخر اليوم) والخدمة لسه شغالة، بنقفل التسجيل */
    private final Runnable shiftCheck = new Runnable() {
        @Override
        public void run() {
            if (executor == null || executor.isShutdown()) return;
            executor.execute(() -> {
                Boolean active = TrackUploader.shiftActive(TrackService.this);
                if (active != null && !active) {
                    lastNote = "الشيفت خلص — وقفت التسجيل";
                    if (worker != null) worker.post(() -> {
                        refreshNotification();
                        stopTracking();
                        stopSelf();
                    });
                    return;
                }
                if (worker != null) worker.postDelayed(shiftCheck, SHIFT_CHECK_MS);
            });
        }
    };

    /** تشغيل الخدمة من الصفحة أو من التطبيق */
    public static void start(Context ctx) {
        Intent i = new Intent(ctx, TrackService.class);
        i.setAction(ACTION_START);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i);
            else ctx.startService(i);
        } catch (Exception ignored) {
        }
    }

    public static void stop(Context ctx) {
        Intent i = new Intent(ctx, TrackService.class);
        i.setAction(ACTION_STOP);
        try {
            ctx.startService(i);
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
        thread = new HandlerThread("gawla-track");
        thread.start();
        worker = new Handler(thread.getLooper());
        executor = Executors.newSingleThreadExecutor();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_STOP.equals(action)) {
            stopTracking();
            stopSelf();
            return START_NOT_STICKY;
        }
        startForegroundCompat(buildNotification());
        if (!tracking) {
            startTracking();
            if (worker != null) worker.removeCallbacks(shiftCheck);
            if (worker != null) worker.postDelayed(shiftCheck, SHIFT_CHECK_MS);
        }
        // لو النظام قتل الخدمة، بيرجع يشتغل لوحده لو الشيفت لسه شغال
        return START_STICKY;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "تسجيل المسار", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("إشعار دايم بيقول للمندوب إن مساره بيتسجل وقت الشيفت");
        ch.setShowBadge(false);
        ch.setSound(null, null);
        nm.createNotificationChannel(ch);

        // إشعار الوصول لعميل: عالي الأولوية عشان يبان فورًا
        NotificationChannel arr = new NotificationChannel(ARRIVAL_CHANNEL_ID, "وصلت لعميل", NotificationManager.IMPORTANCE_HIGH);
        arr.setDescription("لما المندوب يدخل دايرة عميل مسجل وهو في الشيفت");
        arr.setShowBadge(true);
        arr.enableVibration(true);
        nm.createNotificationChannel(arr);
    }

    /** «كل دقيقتين» مش «كل 2 دقيقة» */
    private static String every(int n) {
        if (n == 1) return "كل دقيقة";
        if (n == 2) return "كل دقيقتين";
        return "كل " + n + " دقيقة";
    }

    private Notification buildNotification() {
        int queued = TrackStore.count(this);
        int interval = TrackUploader.intervalMin(this);
        String text = queued > 0
                ? every(interval) + " · " + queued + " نقطة مستنية الإرسال"
                : every(interval) + " · كل حاجة اتبعتت";
        if (!lastNote.isEmpty()) text = lastNote + " · " + text;

        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open,
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

        Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);
        b.setContentTitle("بيتسجل مسارك")
                .setContentText(text)
                .setSmallIcon(android.R.drawable.ic_menu_mylocation)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(pi);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) b.setCategory(Notification.CATEGORY_SERVICE);
        return b.build();
    }

    private void startForegroundCompat(Notification n) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
                return;
            } catch (Exception ignored) {
            }
        }
        startForeground(NOTIF_ID, n);
    }

    private void refreshNotification() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTIF_ID, buildNotification());
        } catch (Exception ignored) {
        }
    }

    private void startTracking() {
        lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) {
            lastNote = "الموقع مش متاح على الجهاز";
            refreshNotification();
            return;
        }
        long intervalMs = Math.max(1, TrackUploader.intervalMin(this)) * 60000L;
        boolean any = false;
        try {
            if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, intervalMs, 20f, this, worker.getLooper());
                any = true;
            }
        } catch (SecurityException ignored) {
        } catch (Exception ignored) {
        }
        try {
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, intervalMs, 20f, this, worker.getLooper());
                any = true;
            }
        } catch (SecurityException ignored) {
        } catch (Exception ignored) {
        }
        tracking = any;
        if (!any) {
            lastNote = "الموقع مقفول — افتح GPS واسمح بالموقع دايمًا";
        } else {
            lastNote = "";
            // لو فيه نقط قديمة من مرة فاتت، بنحاول نبعت أول ما الخدمة تفتح
            executor.execute(() -> TrackUploader.flush(TrackService.this));
        }
        refreshNotification();
    }

    private void stopTracking() {
        tracking = false;
        if (lm != null) {
            try {
                lm.removeUpdates(this);
            } catch (Exception ignored) {
            }
        }
        // فرصة أخيرة لإرسال اللي في الطابور قبل ما الخدمة تقف
        if (executor != null) {
            try {
                executor.execute(() -> TrackUploader.flush(TrackService.this));
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onLocationChanged(Location loc) {
        if (loc == null) return;
        long ts = loc.getTime() > 0 ? loc.getTime() : System.currentTimeMillis();
        String id = "tp_" + ts + "_" + Math.abs((loc.getLatitude() + "," + loc.getLongitude()).hashCode());
        TrackStore.enqueue(this, id, ts, loc.getLatitude(), loc.getLongitude(), loc.getAccuracy());
        refreshNotification();
        maybeAnnounceArrival(loc.getLatitude(), loc.getLongitude());
        if (executor != null) executor.execute(() -> {
            TrackUploader.flush(TrackService.this);
            refreshNotification();
        });
    }

    /* --------------------- «أنت عند صيدلية X» --------------------- */

    /** بيسأل السيرفر عن أقرب العملاء؛ لو المندوب دخل دايرة عميل مسجل بينبّهه */
    private void maybeAnnounceArrival(final double lat, final double lng) {
        long nowMs = System.currentTimeMillis();
        if (nowMs - lastNearCheck < NEAR_CHECK_MS) return;
        lastNearCheck = nowMs;
        if (executor == null || executor.isShutdown()) return;
        executor.execute(() -> {
            JSONObject r = TrackUploader.nearby(TrackService.this, lat, lng);
            if (r == null) return;
            // برة الشيفت مفيش إزعاج
            if (!r.optBoolean("shift_active", false)) return;
            int repeatHours = r.optInt("repeat_hours", 4);
            boolean overlay = r.optBoolean("overlay", false);
            JSONArray near = r.optJSONArray("near");
            if (near == null || near.length() == 0) return;

            long now = System.currentTimeMillis();
            for (int i = 0; i < near.length(); i++) {
                JSONObject ph = near.optJSONObject(i);
                if (ph == null) continue;
                // عميل اتزار النهاردة: مفيش تنبيه تاني
                if (ph.optBoolean("visited_today", false)) continue;
                String pid = ph.optString("id", "");
                if (pid.isEmpty()) continue;
                long last = TrackUploader.prefs(TrackService.this).getLong("arr_" + pid, 0L);
                if (last > 0 && now - last < repeatHours * 3600_000L) continue; // مرة كل 4 ساعات
                TrackUploader.prefs(TrackService.this).edit().putLong("arr_" + pid, now).apply();
                showArrival(ph, overlay, now);
                break; // إشعار واحد بس في المرة
            }
        });
    }

    private void showArrival(JSONObject ph, boolean overlay, long now) {
        final String pid = ph.optString("id", "");
        final String name = ph.optString("name", "عميل");
        final int dist = ph.optInt("distance_m", -1);
        final String area = ph.optString("area", "");

        Intent open = new Intent(this, ArrivalActivity.class);
        open.putExtra(ArrivalActivity.EXTRA_ID, pid);
        open.putExtra(ArrivalActivity.EXTRA_NAME, name);
        open.putExtra(ArrivalActivity.EXTRA_DISTANCE, dist);
        open.putExtra(ArrivalActivity.EXTRA_AREA, area);
        open.putExtra(ArrivalActivity.EXTRA_AT, now);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);

        // الخيار الاختياري: الشاشة فوق أي تطبيق (لو الإذن متاح والشركة فعّلته)
        if (overlay && Settings.canDrawOverlays(this)) {
            try {
                startActivity(open);
                return;
            } catch (Exception ignored) {
            }
        }

        PendingIntent pi = PendingIntent.getActivity(this, pid.hashCode() & 0xffff, open,
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT : PendingIntent.FLAG_UPDATE_CURRENT);

        Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, ARRIVAL_CHANNEL_ID)
                : new Notification.Builder(this);
        b.setContentTitle("أنت عند " + name)
                .setContentText(dist >= 0 ? "على بعد " + dist + " متر · اضغط لتبدأ الزيارة" : "اضغط لتبدأ الزيارة")
                .setSmallIcon(android.R.drawable.ic_menu_mylocation)
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(pi)
                .setPriority(Notification.PRIORITY_HIGH)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .addAction(0, "ابدأ الزيارة", pi);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            b.setCategory(Notification.CATEGORY_RECOMMENDATION);
        }
        // لو النظام بيسمح، الشاشة تفتح لوحدها زي المكالمة (مش إجباري)
        try {
            if (Build.VERSION.SDK_INT < 34 || ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE)).canUseFullScreenIntent()) {
                b.setFullScreenIntent(pi, true);
            }
        } catch (Exception ignored) {
        }

        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(ARRIVAL_NOTIF_BASE + (Math.abs(pid.hashCode()) % 1000), b.build());
        } catch (Exception ignored) {
        }
    }

    private static final int ARRIVAL_NOTIF_BASE = 5200;

    @Override
    public void onProviderEnabled(String provider) {
        lastNote = "";
        refreshNotification();
    }

    @Override
    public void onProviderDisabled(String provider) {
        lastNote = "الموقع مقفول — افتح GPS";
        refreshNotification();
    }

    @Override
    public void onStatusChanged(String provider, int status, Bundle extras) {
        // مش محتاجينها
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        stopTracking();
        if (thread != null) thread.quitSafely();
        if (executor != null) executor.shutdown();
        super.onDestroy();
    }
}

