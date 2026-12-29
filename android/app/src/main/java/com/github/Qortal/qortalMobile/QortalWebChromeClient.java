package com.github.Qortal.qortalMobile;

import android.app.Activity;
import android.content.pm.ActivityInfo;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.widget.FrameLayout;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;

import java.lang.ref.WeakReference;
import java.util.Arrays;

/**
 * Capacitor's BridgeWebChromeClient declines HTML5 fullscreen video (its
 * onShowCustomView immediately calls onCustomViewHidden), so videos play
 * letterboxed inside the page with the status bar still showing. This subclass
 * implements true fullscreen: the video's custom view fills the whole screen,
 * the system bars hide (immersive), and phones rotate to landscape while
 * playing, or stay upright for a video taller than wide (tablets are left as
 * they are held). Back leaves full screen on every Android version.
 *
 * It also limits what pages may ask for (N-19): only GO's own page gets the
 * microphone and camera, and nobody gets location, DRM ids or MIDI.
 */
public class QortalWebChromeClient extends BridgeWebChromeClient {

    private static final String TAG = "QortalWebChrome";

    private final Bridge bridge;
    private View customView;
    private CustomViewCallback customViewCallback;
    private FrameLayout fullscreenContainer;
    private int originalOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
    /** True while this client turned a phone for a video. */
    private boolean orientationForced = false;
    /**
     * Back while a video is full screen. Android 16 no longer sends the Back
     * key to the WebView's full-screen view (target SDK 36), so without this
     * Back went to GO's page, which switched to Home under the video.
     * Added last and tied to the activity's lifecycle, it runs before
     * Capacitor's own Back callback, also after GO stopped and started again.
     */
    private OnBackPressedCallback exitOnBack;
    /** The shape go_media_watch.js last said a full-screen video has. */
    private String shapeHint = "";
    private long shapeHintAtMs = 0;

    /** The client of GO's WebView, for hints from the media watcher. */
    private static WeakReference<QortalWebChromeClient> current = new WeakReference<>(null);

    public QortalWebChromeClient(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
        current = new WeakReference<>(this);
    }

    /**
     * The page's watcher says what shape the video going (or gone) full
     * screen has. Called on the main thread (GoMediaHub). Used when full
     * screen starts within {@link FullscreenOrientationPolicy#HINT_MAX_AGE_MS},
     * or at once while it is already showing (the hint came late).
     */
    static void noteFullscreenShape(String shape) {
        QortalWebChromeClient client = current.get();
        if (client != null) client.onShapeHint(shape);
    }

    private void onShapeHint(String raw) {
        String shape = FullscreenOrientationPolicy.cleanShape(raw);
        if (shape.isEmpty()) return;
        shapeHint = shape;
        shapeHintAtMs = SystemClock.elapsedRealtime();
        Activity activity = bridge.getActivity();
        if (customView != null && orientationForced && activity != null) {
            activity.setRequestedOrientation(FullscreenOrientationPolicy.orientationFor(shape));
        }
    }

    /**
     * Capacitor grants every requested resource to every origin. Here only
     * GO's own page (http://localhost: calls and the QR scanner) may have the
     * microphone and camera. Q-Apps, QDN sites and anything else are denied,
     * and so is any request that includes DRM ids (PROTECTED_MEDIA_ID), MIDI
     * or another resource. An allowed request goes on to Capacitor, which
     * asks Android for RECORD_AUDIO/CAMERA as before.
     */
    @Override
    public void onPermissionRequest(final PermissionRequest request) {
        Uri origin = request.getOrigin();
        String localUrl = bridge.getLocalUrl();
        Uri app = localUrl == null ? null : Uri.parse(localUrl);
        boolean allowed = app != null && WebMediaPermissionPolicy.allow(
            origin == null ? null : origin.getScheme(),
            origin == null ? null : origin.getHost(),
            origin == null ? -1 : origin.getPort(),
            app.getScheme(),
            app.getHost(),
            app.getPort(),
            request.getResources()
        );
        if (!allowed) {
            Log.w(TAG, "Denied " + Arrays.toString(request.getResources()) + " to " + origin);
            request.deny();
            return;
        }
        super.onPermissionRequest(request);
    }

    /** GO never uses location (and declares no location permission). */
    /**
     * What a video without a picture of its own shows until it plays: nothing.
     * Android's default is a small grey sign, stretched over the whole player.
     */
    @Override
    public Bitmap getDefaultVideoPoster() {
        return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
    }

    @Override
    public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
        callback.invoke(origin, false, false);
    }

    @Override
    public void onShowCustomView(View view, CustomViewCallback callback) {
        Activity activity = bridge.getActivity();
        if (activity == null) {
            callback.onCustomViewHidden();
            return;
        }
        // A view is already shown — bail out per the WebView contract.
        if (customView != null) {
            callback.onCustomViewHidden();
            return;
        }

        customView = view;
        customViewCallback = callback;

        ViewGroup decor = (ViewGroup) activity.getWindow().getDecorView();
        fullscreenContainer = new FrameLayout(activity);
        fullscreenContainer.setBackgroundColor(Color.BLACK);
        fullscreenContainer.addView(
            customView,
            new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        );
        decor.addView(
            fullscreenContainer,
            new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        );

        // Hide the WebView behind the fullscreen video so it can't intercept
        // touches or repaint over the custom view.
        if (bridge.getWebView() != null) {
            bridge.getWebView().setVisibility(View.GONE);
        }

        activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        // Video reads best landscape on a phone, unless it is taller than
        // wide; let the sensor pick the side. Tablets fit a video either way,
        // and forcing them would re-lay out the whole page under the video
        // for nothing.
        if (activity.getResources().getConfiguration().smallestScreenWidthDp < 600) {
            originalOrientation = activity.getRequestedOrientation();
            orientationForced = true;
            String shape = FullscreenOrientationPolicy.freshShape(
                shapeHint, shapeHintAtMs, SystemClock.elapsedRealtime());
            activity.setRequestedOrientation(FullscreenOrientationPolicy.orientationFor(shape));
        }
        setSystemBarsVisible(activity, false);

        if (activity instanceof ComponentActivity) {
            ComponentActivity ca = (ComponentActivity) activity;
            exitOnBack = FullscreenBackCallback.add(
                ca.getOnBackPressedDispatcher(), ca, this::onHideCustomView);
        }
    }

    @Override
    public void onHideCustomView() {
        if (exitOnBack != null) {
            exitOnBack.remove();
            exitOnBack = null;
        }
        // A shape is for one full screen only.
        shapeHint = "";
        Activity activity = bridge.getActivity();
        if (customView == null || activity == null) {
            return;
        }

        ViewGroup decor = (ViewGroup) activity.getWindow().getDecorView();
        if (fullscreenContainer != null) {
            decor.removeView(fullscreenContainer);
            fullscreenContainer = null;
        }
        customView = null;

        if (bridge.getWebView() != null) {
            bridge.getWebView().setVisibility(View.VISIBLE);
            // The full-screen view had focus and is gone; without this no
            // view has focus afterwards, and the next full screen's view
            // can't take Back (or keys) itself.
            bridge.getWebView().requestFocus();
        }

        activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (orientationForced) {
            orientationForced = false;
            activity.setRequestedOrientation(originalOrientation);
        }
        setSystemBarsVisible(activity, true);

        if (customViewCallback != null) {
            customViewCallback.onCustomViewHidden();
            customViewCallback = null;
        }
    }

    private void setSystemBarsVisible(Activity activity, boolean visible) {
        View decorView = activity.getWindow().getDecorView();
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(activity.getWindow(), decorView);
        if (controller == null) {
            return;
        }
        if (visible) {
            controller.show(WindowInsetsCompat.Type.systemBars());
            // Immersive mode keeps the status bar hidden after the video.
            ImmersivePlugin.applyStatusBar(activity);
        } else {
            controller.setSystemBarsBehavior(
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            );
            controller.hide(WindowInsetsCompat.Type.systemBars());
        }
    }
}
