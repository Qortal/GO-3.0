package com.github.Qortal.qortalMobile;

import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.media.ToneGenerator;
import android.os.Build;
import android.os.Handler;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.util.Log;

/**
 * Rings while GO's own ring screen is in front, where no notification does:
 * the user's ringtone and vibration, as the phone's ringer switch says, and
 * only a soft call-waiting tone while another call runs. Quiet with Do Not
 * Disturb on; the ring screen shows the call.
 *
 * When to ring is CallSession's decision (CallSessionPolicy.ringsOnScreen).
 * Main thread only.
 */
final class CallRinger {
    private static final String TAG = "QortalCallRinger";
    /** Same as the ringing notification's channel. */
    static final long[] VIBRATION_PATTERN = {0L, 1000L, 1000L};
    /** Of 100, the loudness Android's own phone app uses for this tone. */
    private static final int CALL_WAITING_VOLUME = 80;
    /** Android 8 cannot loop a ringtone by itself: started again when it ended. */
    private static final long LOOP_CHECK_MS = 1_000L;

    private final Context app;
    private final Handler main;
    private final Runnable loopCheck = this::playAgainIfEnded;
    private boolean ringing;
    private Ringtone ringtone;
    private Vibrator vibrator;
    private ToneGenerator callWaiting;

    CallRinger(Context app, Handler main) {
        this.app = app;
        this.main = main;
    }

    /** Starts ringing; a ring in progress goes on as it began. */
    void start(boolean callActive) {
        if (ringing) return;
        ringing = true;
        AudioManager audio = app.getSystemService(AudioManager.class);
        if (audio == null) return;
        NotificationManager notifications = app.getSystemService(NotificationManager.class);
        String style = CallSessionPolicy.screenRingStyle(
            callActive || CallSessionPolicy.audioModeInCall(audio.getMode()),
            audio.getRingerMode(),
            notifications == null
                ? CallSessionPolicy.INTERRUPTION_FILTER_UNKNOWN
                : notifications.getCurrentInterruptionFilter()
        );
        if (CallSessionPolicy.SCREEN_RING_CALL_WAITING.equals(style)) {
            startCallWaitingTone();
        } else {
            if (CallSessionPolicy.SCREEN_RING_SOUND.equals(style)) startRingtone();
            if (!CallSessionPolicy.SCREEN_RING_QUIET.equals(style)) startVibration();
        }
        Log.i(TAG, "Ringing on screen (" + style + ")");
    }

    void stop() {
        if (!ringing) return;
        ringing = false;
        main.removeCallbacks(loopCheck);
        try {
            if (ringtone != null) ringtone.stop();
        } catch (RuntimeException error) {
            Log.w(TAG, "Ringtone not stopped", error);
        }
        ringtone = null;
        try {
            if (vibrator != null) vibrator.cancel();
        } catch (RuntimeException error) {
            Log.w(TAG, "Vibration not stopped", error);
        }
        vibrator = null;
        if (callWaiting != null) callWaiting.release();
        callWaiting = null;
    }

    private static AudioAttributes ringAttributes() {
        return new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
    }

    private void startRingtone() {
        try {
            ringtone = RingtoneManager.getRingtone(app, Settings.System.DEFAULT_RINGTONE_URI);
            if (ringtone == null) return;
            ringtone.setAudioAttributes(ringAttributes());
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                ringtone.setLooping(true);
            } else {
                main.postDelayed(loopCheck, LOOP_CHECK_MS);
            }
            ringtone.play();
        } catch (RuntimeException error) {
            Log.w(TAG, "Ringtone not played", error);
        }
    }

    private void playAgainIfEnded() {
        if (ringtone == null) return;
        try {
            if (!ringtone.isPlaying()) ringtone.play();
            main.postDelayed(loopCheck, LOOP_CHECK_MS);
        } catch (RuntimeException error) {
            Log.w(TAG, "Ringtone not played again", error);
        }
    }

    private void startVibration() {
        try {
            vibrator = app.getSystemService(Vibrator.class);
            if (vibrator == null || !vibrator.hasVibrator()) return;
            vibrator.vibrate(VibrationEffect.createWaveform(VIBRATION_PATTERN, 0), ringAttributes());
        } catch (RuntimeException error) {
            Log.w(TAG, "Vibration not started", error);
        }
    }

    private void startCallWaitingTone() {
        try {
            callWaiting = new ToneGenerator(AudioManager.STREAM_VOICE_CALL, CALL_WAITING_VOLUME);
            callWaiting.startTone(ToneGenerator.TONE_SUP_CALL_WAITING);
        } catch (RuntimeException error) {
            Log.w(TAG, "Call-waiting tone not played", error);
        }
    }
}
