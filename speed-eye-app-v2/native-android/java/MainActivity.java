package com.speedeye.app;

import android.Manifest;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NoowAudioPlugin.class);
        super.onCreate(savedInstanceState);
        // The system-selected media output requires no Bluetooth permission.
        // Only optional automatic vehicle detection needs Nearby devices.
        getWindow().getDecorView().postDelayed(this::offerCarDetectionOnce, 12000);
    }
    private void offerCarDetectionOnce() {
        if (isFinishing() || !hasWindowFocus() || Build.VERSION.SDK_INT < 31) return;
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) return;
        if (checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED) return;
        SharedPreferences p = getSharedPreferences("noow_mobility", MODE_PRIVATE);
        if (!p.getBoolean("autoCar", true) || p.getBoolean("nearbyAsked", false)) return;
        p.edit().putBoolean("nearbyAsked", true).apply();
        requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT}, 77);
    }
    @Override public void onResume() {
        super.onResume();
        // Recheck after initial location permission dialog, but ask at most once.
        getWindow().getDecorView().postDelayed(this::offerCarDetectionOnce, 1500);
    }
}
