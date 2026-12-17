package com.speedeye.app;

import android.Manifest;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import com.getcapacitor.BridgeActivity;
import java.util.Locale;

public class MainActivity extends BridgeActivity {
    private final Handler handler = new Handler(Looper.getMainLooper());

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Pasi jepet leja e lokacionit: (1) leja e Bluetooth-it, (2) leja për t'u hapur vetë kur lidhet makina.
        handler.postDelayed(this::askCarPermissions, 12000);
    }

    private void askCarPermissions() {
        if (isFinishing()) return;
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            handler.postDelayed(this::askCarPermissions, 10000);
            return;
        }
        if (Build.VERSION.SDK_INT >= 31 && checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT}, 77);
            return;
        }
        askOverlayOnce();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 77) handler.postDelayed(this::askOverlayOnce, 800);
    }

    private void askOverlayOnce() {
        if (isFinishing() || Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(this)) return;
        SharedPreferences prefs = getSharedPreferences("speedeye", MODE_PRIVATE);
        if (prefs.getBoolean("overlayAsked", false)) return;
        prefs.edit().putBoolean("overlayAsked", true).apply();
        boolean sq = "sq".equals(Locale.getDefault().getLanguage());
        new AlertDialog.Builder(this)
            .setTitle(sq ? "Hape vetë në makinë" : "Start automatically in the car")
            .setMessage(sq
                ? "Që Speed Eye të hapet vetë kur telefoni lidhet me Bluetooth-in e makinës, aktivizo \"Shfaq mbi app-et e tjera\" në faqen që hapet."
                : "To open Speed Eye by itself when your phone connects to the car's Bluetooth, turn on \"Display over other apps\" on the next screen.")
            .setPositiveButton(sq ? "Vazhdo" : "Continue", (d, w) -> {
                try {
                    startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName())));
                } catch (RuntimeException ignored) { }
            })
            .setNegativeButton(sq ? "Jo tani" : "Not now", null)
            .show();
    }
}
