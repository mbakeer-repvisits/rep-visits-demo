package com.gawla.reps;

import android.app.Activity;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.TextView;

/**
 * شاشة الوصول: بتظهر لما المندوب يدخل دايرة عميل مسجل وهو في الشيفت.
 * اسم الصيدلية كبير + المسافة + وقت الوصول + زرار «ابدأ الزيارة» اللي
 * بيفتح التطبيق على تأكيد الزيارة لنفس العميل.
 */
public class ArrivalActivity extends Activity {

    public static final String EXTRA_ID = "pharmacy_id";
    public static final String EXTRA_NAME = "pharmacy_name";
    public static final String EXTRA_DISTANCE = "distance_m";
    public static final String EXTRA_AREA = "area";
    public static final String EXTRA_AT = "arrived_at";

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.arrival);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(false);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        }

        final Intent in = getIntent();
        final String id = in.getStringExtra(EXTRA_ID);
        final String name = in.getStringExtra(EXTRA_NAME);
        final int distance = in.getIntExtra(EXTRA_DISTANCE, -1);
        final String area = in.getStringExtra(EXTRA_AREA);
        long at = in.getLongExtra(EXTRA_AT, System.currentTimeMillis());

        TextView nameView = findViewById(R.id.arr_name);
        TextView metaView = findViewById(R.id.arr_meta);
        TextView areaView = findViewById(R.id.arr_area);

        nameView.setText(name != null && !name.isEmpty() ? name : "عميل مسجل");

        String dist = distance >= 0 ? "على بعد " + distance + " متر" : "جوه دايرة العميل";
        String when;
        try {
            when = android.text.format.DateFormat.getTimeFormat(this).format(new java.util.Date(at));
        } catch (Exception e) {
            when = "";
        }
        metaView.setText(when.isEmpty() ? dist : dist + " · وصلت " + when);

        if (area != null && !area.isEmpty()) {
            areaView.setText(area);
            areaView.setVisibility(View.VISIBLE);
        }

        Button start = findViewById(R.id.arr_start);
        start.setOnClickListener(v -> {
            try {
                Intent app = new Intent(ArrivalActivity.this, MainActivity.class);
                app.putExtra("arrival", id);
                app.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                startActivity(app);
            } catch (Exception ignored) {
            }
            finish();
        });

        Button later = findViewById(R.id.arr_later);
        later.setOnClickListener(v -> finish());
    }
}

