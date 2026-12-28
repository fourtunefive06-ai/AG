package com.abselglobal.ops;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;

/**
 * While the person is signed in and on duty: keeps one call open to the server (opsWait), which answers as soon as
 * anything is added or handled (or after ~25 s), so new items ring within a few seconds.
 * Urgent items (High risk, client waiting in chat, withdrawal with a risk alert) ring with the alert sound and ring again
 * every 3 minutes while nobody has handled them (at most 5 times). Everything else is one quiet summary, at most every 15 minutes.
 */
public class DutyService extends Service {
    static final long EVERY_MS = 20_000, AGAIN_MS = 400, RING_AGAIN_MS = 180_000, QUIET_EVERY_MS = 900_000;
    static final int MAX_RINGS = 5;
    private HandlerThread thread;
    private Handler handler;
    private int fails = 0;
    private String sig = "";

    static void sync(Context c) {
        Intent i = new Intent(c, DutyService.class);
        if (Ops.signedIn(c) && Ops.onDuty(c)) {
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
        } else {
            c.stopService(i);
            c.getSystemService(NotificationManager.class).cancel(Ops.ID_QUIET);
        }
    }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        Ops.channels(this);
        goForeground("On duty · checking for new items");
        thread = new HandlerThread("ops-duty");
        thread.start();
        handler = new Handler(thread.getLooper());
        handler.post(this::tick);
    }

    @Override public int onStartCommand(Intent i, int flags, int id) { return START_STICKY; }

    @Override
    public void onDestroy() {
        if (handler != null) handler.removeCallbacksAndMessages(null);
        if (thread != null) thread.quitSafely();
        super.onDestroy();
    }

    private void goForeground(String text) {
        Notification n = new Notification.Builder(this, Ops.CH_DUTY)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle("Absel Ops · on duty")
                .setContentText(text)
                .setOngoing(true)
                .setContentIntent(Ops.openApp(this, null, 0))
                .build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(Ops.ID_DUTY, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(Ops.ID_DUTY, n);
    }

    private void tick() {
        if (!Ops.signedIn(this) || !Ops.onDuty(this)) { stopSelf(); return; }
        PowerManager.WakeLock wl = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "absel:ops");
        wl.acquire(45_000);
        long next = EVERY_MS;
        try {
            JSONObject r = new JSONObject(Ops.rpc("opsWait", "[" + JSONObject.quote(sig) + ",25000]", 40_000));
            if (!r.optBoolean("ok")) throw new Exception(r.optString("error"));
            JSONObject res = r.getJSONObject("result");
            handle(res);
            sig = res.optString("sig", "");
            fails = 0;
            next = AGAIN_MS;
        } catch (Ops.HttpError e) {
            if (e.code == 401) { signedOut(); return; }
            failed();
        } catch (Exception e) {
            failed();
        } finally {
            if (wl.isHeld()) wl.release();
        }
        handler.postDelayed(this::tick, next);
    }

    private void failed() {
        if (++fails >= 3) goForeground("Can't reach the server · trying again");
    }

    private void signedOut() {
        Ops.prefs(this).edit().putBoolean("signed_in", false).apply();
        Notification n = new Notification.Builder(this, Ops.CH_URGENT)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle("Sign in again to keep getting alerts")
                .setContentText("Your session ended. Open Absel Ops and sign in.")
                .setAutoCancel(true)
                .setContentIntent(Ops.openApp(this, null, Ops.ID_SIGNIN))
                .build();
        getSystemService(NotificationManager.class).notify(Ops.ID_SIGNIN, n);
        stopSelf();
    }

    private void handle(JSONObject res) throws Exception {
        NotificationManager nm = getSystemService(NotificationManager.class);
        long now = System.currentTimeMillis();
        JSONObject seen = new JSONObject(Ops.prefs(this).getString("seen", "{}"));
        JSONArray urgent = res.optJSONArray("urgent");
        Set<String> present = new HashSet<>();
        for (int i = 0; urgent != null && i < urgent.length(); i++) {
            JSONObject u = urgent.getJSONObject(i);
            String key = u.getString("kind") + ":" + u.getString("id");
            present.add(key);
            JSONObject st = seen.optJSONObject(key);
            boolean ring = st == null || (st.getInt("n") < MAX_RINGS && now - st.getLong("at") >= RING_AGAIN_MS);
            if (!ring) continue;
            int n = st == null ? 1 : st.getInt("n") + 1;
            seen.put(key, new JSONObject().put("n", n).put("at", now));
            String title = label(u.getString("kind")) + (n > 1 ? " · still waiting" : "") + ": " + u.optString("title");
            Notification note = new Notification.Builder(this, Ops.CH_URGENT)
                    .setSmallIcon(R.drawable.ic_stat)
                    .setColor(0xFFD7263D)
                    .setContentTitle(title)
                    .setContentText(u.optString("sub"))
                    .setStyle(new Notification.BigTextStyle().bigText(u.optString("sub")))
                    .setCategory(Notification.CATEGORY_MESSAGE)
                    .setAutoCancel(true)
                    .setContentIntent(Ops.openApp(this, "open-" + u.getString("kind") + "-" + u.getString("id"), key.hashCode()))
                    .build();
            nm.notify(key.hashCode(), note);
        }
        // handled elsewhere (approved, taken, dismissed): forget it and take its notification away
        for (Iterator<String> it = seen.keys(); it.hasNext(); ) {
            String k = it.next();
            if (!present.contains(k)) { nm.cancel(k.hashCode()); it.remove(); }
        }
        // the rest: one quiet summary when there is more than before, at most every 15 minutes
        int quiet = res.optInt("quiet"), lastQ = Ops.prefs(this).getInt("quiet_n", 0);
        long lastAt = Ops.prefs(this).getLong("quiet_at", 0);
        if (quiet == 0) nm.cancel(Ops.ID_QUIET);
        else if (quiet > lastQ && now - lastAt >= QUIET_EVERY_MS) {
            JSONObject c = res.optJSONObject("counts");
            Notification q = new Notification.Builder(this, Ops.CH_QUIET)
                    .setSmallIcon(R.drawable.ic_stat)
                    .setContentTitle(quiet + " waiting for you")
                    .setContentText(summary(c))
                    .setNumber(quiet)
                    .setAutoCancel(true)
                    .setContentIntent(Ops.openApp(this, null, Ops.ID_QUIET))
                    .build();
            nm.notify(Ops.ID_QUIET, q);
            Ops.prefs(this).edit().putLong("quiet_at", now).apply();
        }
        Ops.prefs(this).edit().putString("seen", seen.toString()).putInt("quiet_n", quiet).apply();
        int total = res.optInt("total");
        goForeground(total == 0 ? "All clear · live, new items ring at once" : total + " waiting · " + (urgent != null ? urgent.length() : 0) + " urgent");
    }

    private static String label(String kind) {
        switch (kind) {
            case "risk": return "Risk";
            case "chat": return "Client waiting";
            case "withdrawal": return "Withdrawal with a risk alert";
            default: return "Act now";
        }
    }

    private static String summary(JSONObject c) {
        if (c == null) return "";
        StringBuilder b = new StringBuilder();
        String[][] parts = {{"kyc", "KYC & accounts"}, {"bonus", "bonus"}, {"money", "money"}, {"risk", "risk"}, {"chat", "chat"}};
        for (String[] p : parts) { int n = c.optInt(p[0]); if (n > 0) b.append(b.length() > 0 ? " · " : "").append(n).append(" ").append(p[1]); }
        return b.toString();
    }
}
