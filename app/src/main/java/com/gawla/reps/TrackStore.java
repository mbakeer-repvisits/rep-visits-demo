package com.gawla.reps;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import java.util.ArrayList;
import java.util.List;

/**
 * طابور النقط اللي لسه ما اتبعتتش للسيرفر.
 *
 * كل نقطة بتتخزن على القرص أول ما الـGPS يجيبها، وبتتشال بس لما السيرفر
 * يأكد إنه استلمها. لو النت قطع أو التطبيق اتقفل، النقط بتتبعت بعد كده
 * بالـtimestamp الأصلي بتاعها (مش وقت الإرسال).
 */
public class TrackStore extends SQLiteOpenHelper {

    private static final String DB_NAME = "gawla_track.db";
    private static final int DB_VERSION = 1;

    public static class Pending {
        public String id;
        public long ts;
        public double lat;
        public double lng;
        public float accuracy;
    }

    private static TrackStore instance;

    private TrackStore(Context ctx) {
        super(ctx.getApplicationContext(), DB_NAME, null, DB_VERSION);
    }

    private static synchronized TrackStore get(Context ctx) {
        if (instance == null) instance = new TrackStore(ctx);
        return instance;
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS pending_points ("
                + "id TEXT PRIMARY KEY,"
                + "ts INTEGER NOT NULL,"
                + "lat REAL NOT NULL,"
                + "lng REAL NOT NULL,"
                + "accuracy REAL,"
                + "created INTEGER NOT NULL)");
        db.execSQL("CREATE INDEX IF NOT EXISTS pending_ts_idx ON pending_points (ts)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        // مفيش تغييرات لسه
    }

    /** بيضيف نقطة للطابور — نفس الـid بيتجاهل (يعني مفيش تكرار لو اتنده مرتين) */
    public static void enqueue(Context ctx, String id, long ts, double lat, double lng, float accuracy) {
        try {
            ContentValues v = new ContentValues();
            v.put("id", id);
            v.put("ts", ts);
            v.put("lat", lat);
            v.put("lng", lng);
            v.put("accuracy", accuracy);
            v.put("created", System.currentTimeMillis());
            get(ctx).getWritableDatabase().insertWithOnConflict("pending_points", null, v, SQLiteDatabase.CONFLICT_IGNORE);
        } catch (Exception ignored) {
        }
    }

    /** أقدم النقط الأول عشان تتبعت بالترتيب */
    public static List<Pending> pending(Context ctx, int limit) {
        List<Pending> out = new ArrayList<>();
        Cursor c = null;
        try {
            c = get(ctx).getReadableDatabase().query(
                    "pending_points", new String[]{"id", "ts", "lat", "lng", "accuracy"},
                    null, null, null, null, "ts ASC", String.valueOf(limit));
            while (c.moveToNext()) {
                Pending p = new Pending();
                p.id = c.getString(0);
                p.ts = c.getLong(1);
                p.lat = c.getDouble(2);
                p.lng = c.getDouble(3);
                p.accuracy = c.getFloat(4);
                out.add(p);
            }
        } catch (Exception ignored) {
        } finally {
            if (c != null) c.close();
        }
        return out;
    }

    public static void remove(Context ctx, List<String> ids) {
        if (ids == null || ids.isEmpty()) return;
        StringBuilder in = new StringBuilder();
        for (int i = 0; i < ids.size(); i++) {
            if (i > 0) in.append(',');
            in.append('?');
        }
        try {
            get(ctx).getWritableDatabase().delete("pending_points", "id IN (" + in + ")", ids.toArray(new String[0]));
        } catch (Exception ignored) {
        }
    }

    public static int count(Context ctx) {
        Cursor c = null;
        try {
            c = get(ctx).getReadableDatabase().rawQuery("SELECT COUNT(*) FROM pending_points", null);
            if (c.moveToFirst()) return c.getInt(0);
        } catch (Exception ignored) {
        } finally {
            if (c != null) c.close();
        }
        return 0;
    }
}

