package com.abselglobal.ops;

import android.Manifest;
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
        askPermissions();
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

    private void askPermissions() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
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
        @JavascriptInterface public String version() { return BuildConfig.VERSION_NAME + " (" + BuildConfig.VERSION_CODE + ")"; }
    }
}
