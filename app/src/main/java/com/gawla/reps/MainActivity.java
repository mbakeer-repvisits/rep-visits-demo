package com.gawla.reps;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.webkit.GeolocationPermissions;
import android.webkit.WebResourceError;
import android.webkit.WebResourceResponse;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

public class MainActivity extends Activity {

    // أكتر من دومين لنفس التطبيق: لو الأول محجوب على شبكة المستخدم بنجرب اللي بعده
    private static final String[] HOSTS = {
            "rep-visits-demo.vercel.app",
            "rep-visits.netlify.app",
            "rep-visits-demo.onrender.com"
    };

    private static final long LOAD_TIMEOUT_MS = 15000L;
    private static final int REQ_WEB = 1001;
    private static final int REQ_START = 1002;
    private static final int REQ_FILE = 1003;
    private static final int REQ_BG = 1004;

    private WebView web;
    private LinearLayout loadingView;
    private LinearLayout errorView;
    private TextView errorDetail;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean pageReady = false;
    private int hostIndex = 0;
    private ValueCallback<Uri[]> fileCallback;
    private PermissionRequest pendingWebPermission;
    private GeolocationPermissions.Callback pendingGeo;
    private String pendingGeoOrigin;
    private boolean askedBackground = false;
    private String arrivalId = null; // عميل وصله إشعار «أنت عند» — بيفتح تأكيد الزيارة

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);

        setContentView(R.layout.main);
        web = findViewById(R.id.web);
        loadingView = findViewById(R.id.loading);
        errorView = findViewById(R.id.error);
        errorDetail = findViewById(R.id.error_detail);

        Button retry = findViewById(R.id.retry);
        retry.setOnClickListener(v -> loadApp());
        Button openBrowser = findViewById(R.id.open_browser);
        openBrowser.setOnClickListener(v -> {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(startUrl())));
            } catch (Exception ignored) { }
        });

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setGeolocationEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setUserAgentString(s.getUserAgentString() + " RepVisitsApp/1.0");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                handler.removeCallbacksAndMessages(null);
                if (errorView.getVisibility() == View.VISIBLE) return; // سيب شاشة الخطأ زي ما هي
                pageReady = true;
                showContent();
                // الصفحة قرأت ?arrival= — منسيبها في الـURL تاني
                arrivalId = null;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req != null && req.isForMainFrame()) {
                    tryNextHost();
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest req, WebResourceResponse res) {
                if (req != null && req.isForMainFrame() && res != null && res.getStatusCode() >= 400) {
                    tryNextHost();
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (u != null && HOSTS[hostIndex].equals(u.getHost())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) { }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    List<String> need = new ArrayList<>();
                    for (String res : request.getResources()) {
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)
                                && !granted(Manifest.permission.RECORD_AUDIO)) {
                            need.add(Manifest.permission.RECORD_AUDIO);
                        }
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)
                                && !granted(Manifest.permission.CAMERA)) {
                            need.add(Manifest.permission.CAMERA);
                        }
                    }
                    if (need.isEmpty()) {
                        request.grant(request.getResources());
                    } else {
                        pendingWebPermission = request;
                        requestPermissions(need.toArray(new String[0]), REQ_WEB);
                    }
                });
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
                runOnUiThread(() -> {
                    if (granted(Manifest.permission.ACCESS_FINE_LOCATION)) {
                        cb.invoke(origin, true, false);
                    } else {
                        pendingGeo = cb;
                        pendingGeoOrigin = origin;
                        requestPermissions(new String[]{
                                Manifest.permission.ACCESS_FINE_LOCATION,
                                Manifest.permission.ACCESS_COARSE_LOCATION
                        }, REQ_WEB);
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                fileCallback = cb;
                try {
                    startActivityForResult(params.createIntent(), REQ_FILE);
                    return true;
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
            }
        });

        // جسر بسيط: الصفحة تقدر تفتح إعدادات إذن الموقع من زرار «اسمح بالموقع»
        web.addJavascriptInterface(new AppBridge(), "AndroidApp");

        handleArrivalIntent(getIntent());
        loadApp();
        askStartupPermissions();
    }

    private String startUrl() {
        String url = "https://" + HOSTS[hostIndex] + "/?source=apk";
        if (arrivalId != null && !arrivalId.isEmpty()) {
            url += "&arrival=" + Uri.encode(arrivalId);
        }
        return url;
    }

    /** جاي من إشعار/شاشة الوصول: بنفتح التطبيق على تأكيد زيارة نفس العميل */
    private boolean handleArrivalIntent(Intent intent) {
        if (intent == null) return false;
        String id = intent.getStringExtra("arrival");
        if (id == null || id.isEmpty()) return false;
        arrivalId = id;
        return true;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (handleArrivalIntent(intent)) {
            loadHost();
        }
    }

    private void loadApp() {
        hostIndex = 0;
        loadHost();
    }

    private void loadHost() {
        pageReady = false;
        errorView.setVisibility(View.GONE);
        loadingView.setVisibility(View.VISIBLE);
        handler.removeCallbacksAndMessages(null);
        handler.postDelayed(() -> {
            if (!pageReady) tryNextHost();
        }, LOAD_TIMEOUT_MS);
        web.loadUrl(startUrl());
    }

    private void tryNextHost() {
        handler.removeCallbacksAndMessages(null);
        if (hostIndex + 1 < HOSTS.length) {
            hostIndex++;
            loadHost();
        } else {
            showError("جربت كل السيرفرات ومفيش واحد رد — اتأكد من النت وجرب تاني");
        }
    }

    private void showContent() {
        loadingView.setVisibility(View.GONE);
        errorView.setVisibility(View.GONE);
        web.setVisibility(View.VISIBLE);
    }

    private void showError(String detail) {
        if (pageReady) return;
        handler.removeCallbacksAndMessages(null);
        errorDetail.setText(detail);
        loadingView.setVisibility(View.GONE);
        web.setVisibility(View.GONE);
        errorView.setVisibility(View.VISIBLE);
    }

    private void askStartupPermissions() {
        List<String> need = new ArrayList<>();
        List<String> wanted = new ArrayList<>();
        wanted.add(Manifest.permission.ACCESS_FINE_LOCATION);
        wanted.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        wanted.add(Manifest.permission.CAMERA);
        wanted.add(Manifest.permission.RECORD_AUDIO);
        // إشعار الخدمة الدايم لازم إذن على أندرويد 13+
        if (Build.VERSION.SDK_INT >= 33) wanted.add("android.permission.POST_NOTIFICATIONS");
        for (String p : wanted) if (!granted(p)) need.add(p);
        if (!need.isEmpty()) {
            requestPermissions(need.toArray(new String[0]), REQ_START);
        } else {
            maybeAskBackgroundLocation();
        }
    }

    /* ------------------- إذن «الموقع دايمًا» عشان التتبع في الخلفية ------------------- */

    private boolean hasBackgroundLocation() {
        if (Build.VERSION.SDK_INT < 29) return granted(Manifest.permission.ACCESS_FINE_LOCATION);
        return granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION);
    }

    /** شاشة الإذن: بنشرح للمندوب ليه محتاجين الموقع «دايمًا» قبل ما نطلبها */
    private void maybeAskBackgroundLocation() {
        if (Build.VERSION.SDK_INT < 29) return; // قبل أندرويد 10 مفيش إذن منفصل للخلفية
        if (!granted(Manifest.permission.ACCESS_FINE_LOCATION)) {
            warnLocationOff();
            return;
        }
        if (hasBackgroundLocation()) return;
        if (askedBackground) return;
        askedBackground = true;
        new AlertDialog.Builder(this)
                .setTitle("خلي المسار يتسجل وانت مش فاتح التطبيق")
                .setMessage("مسار اليوم بيتبني من موقعك طول الشيفت. عشان يفضل شغال والتطبيق في الخلفية أو الشاشة مقفولة، محتاجين إذن «الموقع» على «السماح دائمًا»، وإشعار دايم بيوريك إن التسجيل شغال.\n\nمن غير الإذن ده، المسار بيتوقف أول ما تقفل الشاشة.")
                .setPositiveButton("اسمح", (d, w) -> promptBackgroundLocation())
                .setNegativeButton("مش دلوقتي", (d, w) -> warnBackgroundOff())
                .setCancelable(false)
                .show();
    }

    private void promptBackgroundLocation() {
        if (Build.VERSION.SDK_INT >= 30) {
            // أندرويد 11+: النظام بيمنع طلبها من الديالوج — لازم من شاشة الإعدادات
            openAppSettings();
        } else {
            requestPermissions(new String[]{Manifest.permission.ACCESS_BACKGROUND_LOCATION}, REQ_BG);
        }
    }

    /** تنبيه لو رفض: المسار هيبقى ناقص وده اللي بيعمله */
    private void warnBackgroundOff() {
        new AlertDialog.Builder(this)
                .setTitle("التتبع هيتوقف في الخلفية")
                .setMessage("لو رفضت «الموقع دايمًا»، المسار بيتسجل بس وانت فاتح التطبيق، والمشاوير بين العملاء هتبان ناقصة. تقدر تفعّلها في أي وقت من إعدادات التطبيق ← الأذونات ← الموقع ← السماح دائمًا.")
                .setPositiveButton("افتح الإعدادات", (d, w) -> openAppSettings())
                .setNegativeButton("تمام", null)
                .show();
    }

    private void warnLocationOff() {
        new AlertDialog.Builder(this)
                .setTitle("إذن الموقع مقفول")
                .setMessage("من غير إذن الموقع، مفيش مسار ومفيش تحقق من مكان الزيارة. فعّل «الموقع» للتطبيق من الإعدادات.")
                .setPositiveButton("افتح الإعدادات", (d, w) -> openAppSettings())
                .setNegativeButton("تمام", null)
                .show();
    }

    private void openAppSettings() {
        try {
            Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            i.setData(Uri.parse("package:" + getPackageName()));
            startActivity(i);
        } catch (Exception ignored) { }
    }

    private boolean granted(String perm) {
        return checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);

        if (pendingWebPermission != null) {
            List<String> ok = new ArrayList<>();
            for (int i = 0; i < perms.length; i++) {
                if (results[i] == PackageManager.PERMISSION_GRANTED) ok.add(perms[i]);
            }
            if (ok.isEmpty()) {
                pendingWebPermission.deny();
            } else {
                pendingWebPermission.grant(pendingWebPermission.getResources());
            }
            pendingWebPermission = null;
        }

        if (code == REQ_START) {
            maybeAskBackgroundLocation();
        }
        if (code == REQ_BG) {
            boolean ok = false;
            for (int i = 0; i < perms.length; i++) {
                if (Manifest.permission.ACCESS_BACKGROUND_LOCATION.equals(perms[i])
                        && results[i] == PackageManager.PERMISSION_GRANTED) ok = true;
            }
            if (!ok) warnBackgroundOff();
        }

        if (pendingGeo != null) {
            boolean allow = granted(Manifest.permission.ACCESS_FINE_LOCATION)
                    || granted(Manifest.permission.ACCESS_COARSE_LOCATION);
            pendingGeo.invoke(pendingGeoOrigin, allow, false);
            pendingGeo = null;
            pendingGeoOrigin = null;
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code == REQ_FILE) {
            if (fileCallback != null) {
                Uri[] out = null;
                if (result == Activity.RESULT_OK && data != null) {
                    if (data.getClipData() != null) {
                        int n = data.getClipData().getItemCount();
                        out = new Uri[n];
                        for (int i = 0; i < n; i++) out[i] = data.getClipData().getItemAt(i).getUri();
                    } else if (data.getData() != null) {
                        out = new Uri[]{data.getData()};
                    }
                }
                fileCallback.onReceiveValue(out);
                fileCallback = null;
            }
            return;
        }
        super.onActivityResult(code, result, data);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
        } else {
            super.onBackPressed();
        }
    }

    /** الجسر بين الصفحة والجزء النيتف: التوكن + حالة الشيفت + إذن الموقع */
    public class AppBridge {

        /** الصفحة بتقول للنيتف مين المندوب (التوكن) وعنوان السيرفر */
        @JavascriptInterface
        public void setAuth(String token, String base) {
            SharedPreferences.Editor e = TrackUploader.prefs(MainActivity.this).edit();
            if (token != null && !token.isEmpty()) e.putString(TrackUploader.KEY_TOKEN, token);
            if (base != null && !base.isEmpty()) e.putString(TrackUploader.KEY_BASE, base);
            e.apply();
        }

        /** الشيفت بدأ/خلص: الخدمة بتشتغل أو بتقف، والـinterval بيتبعت من السيرفر */
        @JavascriptInterface
        public void setShift(boolean active, int intervalMin) {
            SharedPreferences.Editor e = TrackUploader.prefs(MainActivity.this).edit();
            e.putBoolean(TrackUploader.KEY_ACTIVE, active);
            if (intervalMin > 0) e.putInt(TrackUploader.KEY_INTERVAL, intervalMin);
            e.apply();
            if (active) {
                TrackService.start(MainActivity.this);
            } else {
                TrackService.stop(MainActivity.this);
            }
        }

        /** إرسال فوري للنقط المتراكمة (بعد ما النت يرجع مثلاً) */
        @JavascriptInterface
        public void syncNow() {
            new Thread(() -> TrackUploader.flush(MainActivity.this)).start();
        }

        /** حالة الأذونات + الخدمة، بشكل JSON للصفحة */
        @JavascriptInterface
        public String locationStatus() {
            JSONObject o = new JSONObject();
            try {
                o.put("fine", granted(Manifest.permission.ACCESS_FINE_LOCATION));
                o.put("background", hasBackgroundLocation());
                o.put("notifications", Build.VERSION.SDK_INT < 33
                        || granted("android.permission.POST_NOTIFICATIONS"));
                o.put("active", TrackUploader.prefs(MainActivity.this).getBoolean(TrackUploader.KEY_ACTIVE, false));
                o.put("queued", TrackStore.count(MainActivity.this));
                o.put("interval_min", TrackUploader.intervalMin(MainActivity.this));
                o.put("last_error", TrackUploader.prefs(MainActivity.this).getString(TrackUploader.KEY_LAST_ERROR, ""));
            } catch (Exception ignored) { }
            return o.toString();
        }

        @JavascriptInterface
        public void requestBackgroundLocation() {
            runOnUiThread(() -> {
                if (hasBackgroundLocation()) return;
                askedBackground = true;
                promptBackgroundLocation();
            });
        }

        /** هل إذن «العرض فوق التطبيقات» متاح؟ (خيار شاشة الوصول فوق أي تطبيق) */
        @JavascriptInterface
        public boolean hasOverlay() {
            if (Build.VERSION.SDK_INT < 23) return false;
            try {
                return Settings.canDrawOverlays(MainActivity.this);
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public void requestOverlayPermission() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT < 23) return;
                try {
                    Intent i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                            Uri.parse("package:" + getPackageName()));
                    startActivity(i);
                } catch (Exception ignored) { }
            });
        }

        @JavascriptInterface
        public void openLocationSettings() {
            runOnUiThread(MainActivity.this::openAppSettings);
        }
    }
}
