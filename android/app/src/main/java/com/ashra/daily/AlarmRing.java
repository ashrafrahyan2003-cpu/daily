package com.ashra.daily;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.os.Build;

/** Looping alarm sound + vibration while the completion notification rings. Process stays alive via the player wake lock. */
public class AlarmRing {
    private static MediaPlayer mp;
    private static Vibrator vib;

    public static synchronized void start(Context c) {
        stop();
        try {
            Uri u = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (u == null) u = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            mp = new MediaPlayer();
            mp.setDataSource(c, u);
            mp.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build());
            mp.setLooping(true);
            mp.setWakeMode(c, PowerManager.PARTIAL_WAKE_LOCK);
            mp.prepare();
            mp.start();
        } catch (Exception ignored) {}
        try {
            vib = Build.VERSION.SDK_INT >= 31
                    ? c.getSystemService(VibratorManager.class).getDefaultVibrator()
                    : (Vibrator) c.getSystemService(Context.VIBRATOR_SERVICE);
            if (vib != null) vib.vibrate(VibrationEffect.createWaveform(new long[]{0, 600, 600}, 0));
        } catch (Exception ignored) {}
    }

    public static synchronized void stop() {
        try { if (mp != null) { mp.stop(); mp.release(); } } catch (Exception ignored) {}
        mp = null;
        try { if (vib != null) vib.cancel(); } catch (Exception ignored) {}
        vib = null;
    }
}
