package com.abselglobal.ops;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** After the phone restarts (or the app is updated), carry on with the duty checks if the person was on duty. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        Ops.channels(c);
        DutyService.sync(c);
    }
}
