package com.speedeye.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.SharedPreferences;
import android.content.res.AssetFileDescriptor;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;

@CapacitorPlugin(name = "NoowAudio")
public class NoowAudioPlugin extends Plugin {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final AudioAttributes attributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
    private AudioManager manager;
    private AudioFocusRequest focus;
    private MediaPlayer player;
    private TextToSpeech speech;
    private boolean speechReady, busy, hasFocus;
    private int remaining, generation;
    private String pendingText = "", utteranceId = "", lastRoute = "system";
    private final Runnable deadline = () -> finish();
    private final AudioManager.OnAudioFocusChangeListener listener = change -> {
        if (change < 0) handler.post(() -> finish());
    };

    @Override public void load() {
        manager = (AudioManager)getContext().getSystemService(Context.AUDIO_SERVICE);
        handler.post(() -> {
            speech = new TextToSpeech(getContext(), status -> handler.post(() -> {
                if (speech == null || status != TextToSpeech.SUCCESS) return;
                speechReady = speech.setLanguage(Locale.US) >= TextToSpeech.LANG_AVAILABLE;
                speech.setAudioAttributes(attributes);
                speech.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String id) {}
                    @Override public void onDone(String id) { handler.post(() -> { if (id.equals(utteranceId)) finish(); }); }
                    @Override public void onError(String id) { handler.post(() -> { if (id.equals(utteranceId)) finish(); }); }
                });
            }));
        });
    }
    private JSObject result(boolean ok, String reason) {
        JSObject r = new JSObject(); r.put("ok", ok);
        if (reason != null) r.put("reason", reason);
        r.put("route", lastRoute);
        return r;
    }
    private String route() {
        if (player != null && Build.VERSION.SDK_INT >= 28) {
            try {
                AudioDeviceInfo d = player.getRoutedDevice();
                if (d != null) {
                    switch (d.getType()) {
                        case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP:
                        case AudioDeviceInfo.TYPE_BLUETOOTH_SCO: return "bluetooth";
                        case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER:
                        case AudioDeviceInfo.TYPE_BUILTIN_EARPIECE: return "phone";
                        case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
                        case AudioDeviceInfo.TYPE_WIRED_HEADSET: return "headphones";
                        default: return "system";
                    }
                }
            } catch (RuntimeException ignored) {}
        }
        return "system";
    }
    @PluginMethod public void getStatus(PluginCall call) {
        handler.post(() -> {
            JSObject r = new JSObject();
            r.put("available", true); r.put("busy", busy);
            r.put("route", busy ? route() : "system"); call.resolve(r);
        });
    }
    @PluginMethod public void setCarAutomation(PluginCall call) {
        getContext().getSharedPreferences("noow_mobility", Context.MODE_PRIVATE).edit()
                .putBoolean("autoCar", Boolean.TRUE.equals(call.getBoolean("enabled", true))).apply();
        call.resolve(result(true, null));
    }
    @PluginMethod public void getCarState(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences("noow_mobility", Context.MODE_PRIVATE);
        JSObject r = new JSObject();
        boolean known = prefs.getBoolean("carKnown", false)
            && prefs.getLong("carElapsed", Long.MAX_VALUE) <= android.os.SystemClock.elapsedRealtime();
        r.put("known", known);
        r.put("connected", known && prefs.getBoolean("carConnected", false)); call.resolve(r);
    }
    private boolean requestFocus() {
        if (manager == null) return false;
        if (Build.VERSION.SDK_INT >= 26) {
            focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                    .setAudioAttributes(attributes).setOnAudioFocusChangeListener(listener, handler).build();
            return manager.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        }
        return manager.requestAudioFocus(listener, AudioManager.STREAM_MUSIC,
                AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
    }
    @PluginMethod public void playAlert(PluginCall call) {
        handler.post(() -> {
            if (busy) { JSObject r = result(false, "busy"); r.put("busy", true); call.resolve(r); return; }
            if (manager != null && (manager.getMode() == AudioManager.MODE_IN_CALL ||
                   manager.getMode() == AudioManager.MODE_IN_COMMUNICATION)) {
                call.resolve(result(false, "call_active")); return;
            }
            boolean fixed = Boolean.TRUE.equals(call.getBoolean("fixed", false));
            int count = Math.max(1, Math.min(5, call.getInt("count", 1)));
            String text = call.getString("text", "");
            pendingText = text.substring(0, Math.min(text.length(), 160));
            lastRoute = "system";
            try {
                hasFocus = requestFocus();
                if (!hasFocus) { finish(); call.resolve(result(false, "audio_focus_unavailable")); return; }
                busy = true; generation++; remaining = count;
                player = new MediaPlayer();
                player.setAudioAttributes(attributes);
                try (AssetFileDescriptor fd = getContext().getAssets().openFd(
                        "public/assets/" + (fixed ? "alarm-fixed.wav" : "alarm.wav"))) {
                    player.setDataSource(fd.getFileDescriptor(), fd.getStartOffset(), fd.getLength());
                }
                player.setOnCompletionListener(mp -> {
                    if (mp != player || !busy) return;
                    if (--remaining > 0) { try { mp.seekTo(0); mp.start(); } catch (RuntimeException e) { finish(); } }
                    else {
                        lastRoute = route();
                        releasePlayer();
                        if (!pendingText.isEmpty() && speechReady && speech != null) {
                            utteranceId = "noow-" + generation;
                            if (speech.speak(pendingText, TextToSpeech.QUEUE_FLUSH, null, utteranceId) == TextToSpeech.ERROR) finish();
                        } else finish();
                    }
                });
                player.setOnErrorListener((mp, what, extra) -> { if (mp == player) finish(); return true; });
                player.prepare();
                player.setVolume(1f, 1f);
                player.start();
                lastRoute = route();
                handler.postDelayed(deadline, 18000);
                call.resolve(result(true, null));
            } catch (Exception e) { finish(); call.resolve(result(false, "playback_failed")); }
        });
    }
    @PluginMethod public void notifyVisual(PluginCall call) {
        Context c = getContext();
        try {
            if (Build.VERSION.SDK_INT >= 33 && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) { call.resolve(result(false,"permission")); return; }
            NotificationManager nm = (NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) { call.resolve(result(false,"unavailable")); return; }
            String channelId = "noow_silent_audio_alerts_v1";
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel channel = new NotificationChannel(channelId, "Radar visual alerts", NotificationManager.IMPORTANCE_HIGH);
                channel.setSound(null, null); channel.enableVibration(false);
                nm.createNotificationChannel(channel);
            }
            int id = call.getInt("id", 1000);
            Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent pi = PendingIntent.getActivity(c,id,open,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
            Notification.Builder builder = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c,channelId) : new Notification.Builder(c);
            builder.setSmallIcon(R.drawable.ic_stat_speedeye)
                .setContentTitle(call.getString("title","NooW")).setContentText(call.getString("body","Radar ahead"))
                .setContentIntent(pi).setVisibility(Notification.VISIBILITY_PUBLIC).setAutoCancel(true);
            if (Build.VERSION.SDK_INT < 26) builder.setDefaults(0).setSound(null);
            nm.notify(id,builder.build());
            call.resolve(result(true,null));
        } catch (RuntimeException e) { call.resolve(result(false,"notification_failed")); }
    }
    @PluginMethod public void stopAlert(PluginCall call) {
        handler.post(() -> { finish(); call.resolve(result(true, null)); });
    }
    private void releasePlayer() {
        if (player == null) return;
        try { player.release(); } catch (RuntimeException ignored) {}
        player = null;
    }
    private void finish() {
        boolean wasBusy = busy; busy = false;
        handler.removeCallbacks(deadline);
        releasePlayer();
        utteranceId = "";
        if (speech != null && wasBusy) speech.stop();
        if (hasFocus && manager != null) {
            if (Build.VERSION.SDK_INT >= 26 && focus != null) manager.abandonAudioFocusRequest(focus);
            else manager.abandonAudioFocus(listener);
        }
        hasFocus = false; focus = null; pendingText = "";
        if (wasBusy) notifyListeners("alertEnded", result(true, null));
    }
    @Override protected void handleOnDestroy() {
        handler.post(() -> { finish(); if (speech != null) { speech.shutdown(); speech = null; } });
        super.handleOnDestroy();
    }
}
