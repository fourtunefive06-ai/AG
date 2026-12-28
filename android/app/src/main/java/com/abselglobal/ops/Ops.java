package com.abselglobal.ops;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.net.Uri;
import android.webkit.CookieManager;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Shared settings, notification channels and the call to the server. */
final class Ops {
    // A channel's sound can't change once created: when the sound file changes, give the channel a new id (urgent_v2 …).
    static final String CH_URGENT = "urgent_v1", CH_QUIET = "quiet_v1", CH_DUTY = "duty_v1";
    static final int ID_DUTY = 1, ID_QUIET = 2, ID_SIGNIN = 3;

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("ops", Context.MODE_PRIVATE); }
    static boolean onDuty(Context c) { return prefs(c).getBoolean("duty", true); }
    static boolean signedIn(Context c) { return prefs(c).getBoolean("signed_in", false); }

    static String origin() {
        Uri u = Uri.parse(BuildConfig.SERVER_URL);
        return u.getScheme() + "://" + u.getAuthority();
    }

    static void channels(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        AudioAttributes aa = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build();
        NotificationChannel urgent = new NotificationChannel(CH_URGENT, "Urgent: act now", NotificationManager.IMPORTANCE_HIGH);
        urgent.setDescription("High risk alerts, clients waiting in chat, withdrawals with a risk alert. Rings and vibrates.");
        urgent.setSound(Uri.parse("android.resource://" + c.getPackageName() + "/" + R.raw.alert), aa);
        urgent.enableVibration(true);
        urgent.setVibrationPattern(new long[]{0, 400, 200, 400, 200, 700});
        urgent.enableLights(true);
        urgent.setLightColor(Color.RED);
        urgent.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        urgent.setBypassDnd(false);
        NotificationChannel quiet = new NotificationChannel(CH_QUIET, "To do (summary)", NotificationManager.IMPORTANCE_DEFAULT);
        quiet.setDescription("KYC, account opening, bonus and deposits waiting. A soft sound, at most every 15 minutes.");
        quiet.setSound(Uri.parse("android.resource://" + c.getPackageName() + "/" + R.raw.soft), aa);
        NotificationChannel duty = new NotificationChannel(CH_DUTY, "On duty", NotificationManager.IMPORTANCE_LOW);
        duty.setDescription("Shown while the app is checking for new items.");
        duty.setShowBadge(false);
        nm.createNotificationChannel(urgent);
        nm.createNotificationChannel(quiet);
        nm.createNotificationChannel(duty);
    }

    static PendingIntent openApp(Context c, String hash, int req) {
        Intent i = new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (hash != null) i.putExtra("hash", hash);
        return PendingIntent.getActivity(c, req, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** POST /api/crm/rpc with the WebView's sign-in cookie. Returns the JSON text, or throws (code 401 = signed out). */
    static String rpc(String method) throws Exception { return rpc(method, "[]", 20000); }

    /** args is a JSON array text; readMs is how long the server may hold the call (opsWait holds it up to ~25 s). */
    static String rpc(String method, String args, int readMs) throws Exception {
        URL url = new URL(origin() + "/api/crm/rpc");
        HttpURLConnection h = (HttpURLConnection) url.openConnection();
        h.setConnectTimeout(15000);
        h.setReadTimeout(readMs);
        h.setRequestMethod("POST");
        h.setDoOutput(true);
        h.setRequestProperty("Content-Type", "application/json");
        h.setRequestProperty("X-Requested-With", "absel-crm");
        String ck = CookieManager.getInstance().getCookie(origin());
        if (ck != null) h.setRequestProperty("Cookie", ck);
        byte[] body = ("{\"method\":\"" + method + "\",\"args\":" + args + "}").getBytes(StandardCharsets.UTF_8);
        try (OutputStream os = h.getOutputStream()) { os.write(body); }
        int code = h.getResponseCode();
        if (code == 401) throw new HttpError(401);
        InputStream in = code < 400 ? h.getInputStream() : h.getErrorStream();
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while (in != null && (n = in.read(buf)) > 0) bo.write(buf, 0, n);
        h.disconnect();
        if (code >= 400) throw new HttpError(code);
        return bo.toString("UTF-8");
    }

    static final class HttpError extends Exception {
        final int code;
        HttpError(int code) { super("HTTP " + code); this.code = code; }
    }

    private Ops() {}
}
