package com.abselglobal.ops;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.net.ConnectivityManager;
import org.json.JSONArray;
import org.json.JSONObject;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** The phone screens (served by the back office at /ops/) in a WebView, plus a small bridge for the duty switch. */
public class MainActivity extends Activity {
    private WebView web;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Ops.channels(this);
        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setUserAgentString(s.getUserAgentString() + " AbselOps/" + BuildConfig.VERSION_NAME);
        CookieManager.getInstance().setAcceptCookie(true);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (Ops.origin().equals(u.getScheme() + "://" + u.getAuthority())) return false; // our server: stay in the app
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception e) { /* no app for it */ }
                return true; // anything else opens outside
            }
        });
        web.addJavascriptInterface(new Bridge(), "AbselApp");
        open(getIntent());
        if (Ops.signedIn(this)) askPermissions();
    }

    @Override
    protected void onResume() { super.onResume(); permsChanged(); }

    @Override
    public void onRequestPermissionsResult(int req, String[] p, int[] r) {
        super.onRequestPermissionsResult(req, p, r);
        askBattery();
        permsChanged();
    }

    private void permsChanged() { if (web != null) web.evaluateJavascript("window.opsPermsChanged&&opsPermsChanged()", null); }

    /** What the alerts need, for the "Turn these on" card in the page. */
    private String permsJson() {
        JSONArray a = new JSONArray();
        try {
            NotificationManager nm = getSystemService(NotificationManager.class);
            boolean notes = nm.areNotificationsEnabled() && (Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED);
            a.put(new JSONObject().put("id", "notifications").put("ok", notes).put("label", "Notifications").put("why", "Without this the phone can't ring for new chats, risk alerts and withdrawals."));
            NotificationChannel ch = nm.getNotificationChannel(Ops.CH_URGENT);
            if (notes) a.put(new JSONObject().put("id", "urgent").put("ok", ch == null || ch.getImportance() >= NotificationManager.IMPORTANCE_HIGH).put("label", "Urgent alerts with sound").put("why", "The \"Urgent: act now\" alerts are turned down. Set them to sound and pop on screen."));
            PowerManager pm = getSystemService(PowerManager.class);
            a.put(new JSONObject().put("id", "battery").put("ok", pm == null || pm.isIgnoringBatteryOptimizations(getPackageName())).put("label", "Run in the background").put("why", "Battery saver stops the app when the screen is off, so alerts come late. Choose Allow / Unrestricted."));
            ConnectivityManager cm = getSystemService(ConnectivityManager.class);
            a.put(new JSONObject().put("id", "data").put("ok", cm == null || cm.getRestrictBackgroundStatus() != ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED).put("label", "Background data").put("why", "Data saver blocks the app when it's in the background. Allow unrestricted data for Absel Ops."));
        } catch (Exception e) { /* report what we have */ }
        return a.toString();
    }

    private void fixPerm(String id) {
        Intent i = null;
        String pkg = getPackageName();
        switch (id) {
            case "notifications":
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED && !Ops.prefs(this).getBoolean("notif_denied_twice", false)) {
                    int n = Ops.prefs(this).getInt("notif_asks", 0);
                    Ops.prefs(this).edit().putInt("notif_asks", n + 1).putBoolean("notif_denied_twice", n + 1 >= 2).apply();
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
                    return;
                }
                i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, pkg);
                break;
            case "urgent":
                i = new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, pkg).putExtra(Settings.EXTRA_CHANNEL_ID, Ops.CH_URGENT);
                break;
            case "battery":
                i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + pkg));
                break;
            case "data":
                i = new Intent(Settings.ACTION_IGNORE_BACKGROUND_DATA_RESTRICTIONS_SETTINGS, Uri.parse("package:" + pkg));
                break;
        }
        if (i == null) return;
        try { startActivity(i); }
        catch (Exception e) { try { startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg))); } catch (Exception x) { /* nothing to open */ } }
    }

    private void open(Intent i) {
        String hash = i != null ? i.getStringExtra("hash") : null;
        String url = BuildConfig.SERVER_URL + (hash != null ? "#" + hash : "");
        if (web.getUrl() != null && hash != null) web.evaluateJavascript("location.hash=" + jsString(hash), null);
        else web.loadUrl(url);
    }

    private static String jsString(String s) { return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\""; }

    @Override
    protected void onNewIntent(Intent i) { super.onNewIntent(i); setIntent(i); open(i); }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack(); else super.onBackPressed();
    }

    @Override
    protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }

    /** First sign-in: ask for notifications, then (after the answer) to run in the background. */
    private void askPermissions() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED && !Ops.prefs(this).getBoolean("asked_notif", false)) {
            Ops.prefs(this).edit().putBoolean("asked_notif", true).putInt("notif_asks", 1).apply();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
            return; // battery is asked in onRequestPermissionsResult
        }
        askBattery();
    }

    private void askBattery() {
        PowerManager pm = getSystemService(PowerManager.class);
        if (pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName()) && !Ops.prefs(this).getBoolean("asked_battery", false)) {
            Ops.prefs(this).edit().putBoolean("asked_battery", true).apply();
            try { startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()))); } catch (Exception e) { /* not offered */ }
        }
    }

    /** Called by the page (window.AbselApp). */
    private class Bridge {
        @JavascriptInterface public void signedIn(String name, boolean duty) {
            Ops.prefs(MainActivity.this).edit().putBoolean("signed_in", true).putBoolean("duty", duty).putString("name", name).apply();
            CookieManager.getInstance().flush();
            DutyService.sync(MainActivity.this);
            runOnUiThread(MainActivity.this::askPermissions);
        }
        @JavascriptInterface public void signedOut() {
            Ops.prefs(MainActivity.this).edit().putBoolean("signed_in", false).apply();
            DutyService.sync(MainActivity.this);
        }
        @JavascriptInterface public void setDuty(boolean on) {
            Ops.prefs(MainActivity.this).edit().putBoolean("duty", on).apply();
            DutyService.sync(MainActivity.this);
        }
        @JavascriptInterface public void setCounts(String json) { /* the badge comes from the notifications */ }
        @JavascriptInterface public String perms() { return permsJson(); }
        @JavascriptInterface public void fixPerm(String id) { runOnUiThread(() -> MainActivity.this.fixPerm(id)); }
        @JavascriptInterface public String version() { return BuildConfig.VERSION_NAME + " (" + BuildConfig.VERSION_CODE + ")"; }
    }
}
