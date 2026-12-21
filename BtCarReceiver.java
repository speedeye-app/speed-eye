package com.speedeye.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.bluetooth.BluetoothClass;
import android.bluetooth.BluetoothDevice;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.provider.Settings;
import java.util.Locale;

/** Kur telefoni lidhet me Bluetooth-in e makinës, del njoftimi për të nisur NooW me një prekje. */
public class BtCarReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (intent == null) return;
        boolean connected = BluetoothDevice.ACTION_ACL_CONNECTED.equals(intent.getAction());
        if (!connected && !BluetoothDevice.ACTION_ACL_DISCONNECTED.equals(intent.getAction())) return;
        SharedPreferences prefs = ctx.getSharedPreferences("noow_mobility", Context.MODE_PRIVATE);
        boolean car = false;
        String address = "";
        try {
            BluetoothDevice dev = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
            if (dev == null) return;
            address = dev.getAddress();
            if (!connected) car = address.equals(prefs.getString("activeCar", ""));
            BluetoothClass cls = dev.getBluetoothClass();
            if (connected && cls != null) {
                int d = cls.getDeviceClass();
                car = d == BluetoothClass.Device.AUDIO_VIDEO_CAR_AUDIO;
            }
        } catch (SecurityException e) {
            return;
        }
        if (!car) return;
        if (connected && prefs.getBoolean("carConnected", false) && address.equals(prefs.getString("activeCar", ""))) return;
        prefs.edit().putBoolean("carKnown", true).putBoolean("carConnected", connected)
            .putString("activeCar", connected ? address : "").putLong("carElapsed", android.os.SystemClock.elapsedRealtime()).apply();
        if (!connected) {
            NotificationManager manager = (NotificationManager)ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) manager.cancel(4242);
            return;
        }
        if (!prefs.getBoolean("autoCar", true)) return;

        Intent open = new Intent(ctx, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        open.putExtra("fromCar", true);

        // Me lejen "Shfaq mbi app-et e tjera", Android-i e lejon hapjen e app-it vetë.
        if (Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(ctx)) {
            try { ctx.startActivity(open); return; } catch (RuntimeException ignored) { }
        }

        boolean sq = "sq".equals(Locale.getDefault().getLanguage());
        String text = sq ? "U lidhe me makinën. Prek për paralajmërimet e radarëve."
                         : "Connected to your car. Tap to start radar alerts.";
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel("car", sq ? "Makina" : "Car", NotificationManager.IMPORTANCE_HIGH));
        }
        PendingIntent pi = PendingIntent.getActivity(ctx, 1, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder nb = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(ctx, "car") : new Notification.Builder(ctx);
        nb.setSmallIcon(R.drawable.ic_stat_speedeye)
          .setContentTitle("NooW")
          .setContentText(text)
          .setContentIntent(pi)
          .setAutoCancel(true);
        try { nm.notify(4242, nb.build()); } catch (SecurityException ignored) { }
    }
}
