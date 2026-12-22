package com.github.Qortal.qortalMobile;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.webkit.MimeTypeMap;
import android.webkit.WebView;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.ScriptHandler;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * GO's long-press menu inside Q-Apps and websites: the native side.
 *
 * <p>Every frame GO's WebView loads gets a channel ({@link #CHANNEL_OBJECT},
 * a WebMessageListener) and, once GO's page installs it, the frame script
 * (src/components/Apps/QAppLongPressMenu/qappPressFrame.ts) at document
 * start. The script takes the channel off the page before the page runs and
 * posts only with the secret this class made for the run, which the page
 * never sees. A press is passed to GO's page ("press") only while
 * {@link QappPressWatch} sees a real long press on the WebView, so a page can
 * neither open the menu by itself nor answer for a frame that wasn't pressed.
 *
 * <p>GO's page then asks for what was chosen. A file from the app's own node
 * is fetched here, never with the node's API key and never from anywhere
 * else (redirects included), or read from memory for an app GO keeps itself
 * (PrivateQappStore); a data: one is read here too, since the app's
 * Content-Security-Policy keeps its frame from fetching it; a blob: one is
 * read by the frame that showed it and sent here in chunks, which this class
 * takes as fast as it writes them. Saves go to Documents/Qortal Go/&lt;type&gt;, like GO's other
 * saves, under a name no other file has there. A video's sound is saved as
 * M4A by the phone's own media tools (QappSoundSaver), without ffmpeg.
 */
@CapacitorPlugin(name = "QappPress")
public class QappPressPlugin extends Plugin {

    private static final String TAG = "QappPress";
    static final String CHANNEL_OBJECT = "goQappPress";
    /** A report with a picture's data: address is the longest message. */
    private static final int MAX_MESSAGE_CHARS = 2_200_000;
    private static final int MAX_MENUS = 8;
    /** A menu left open longer than this does nothing. */
    private static final long MENU_TTL_MS = 2 * 60_000L;
    /** A frame that sends nothing for this long has stopped. */
    private static final long READ_IDLE_MS = 60_000L;
    /** The most a frame may send for a save (a whole video). */
    private static final long MAX_SAVE_BYTES = 4L * 1024 * 1024 * 1024;
    /** The most a frame may send for a picture to copy. */
    private static final long MAX_COPY_BYTES = 30L * 1024 * 1024;
    private static final int BUFFER_BYTES = 64 * 1024;
    private static final int MAX_REDIRECTS = 5;
    private static final String WORK_DIR = "qapp-press";

    static volatile QappPressPlugin instance;

    private final Handler main = new Handler(Looper.getMainLooper());
    /** Writes the frames' chunks, in the order they came. */
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    /** Fetches from the node and stores saves. */
    private final ExecutorService jobs = Executors.newFixedThreadPool(2);
    private final String secret = newId(24);
    private final Map<String, Menu> menus = new LinkedHashMap<>();
    private final Map<JavaScriptReplyProxy, Read> readsByFrame = new IdentityHashMap<>();
    private QappPressWatch watch;
    private float density = 1f;
    private boolean binaryMessages;
    private ScriptHandler scriptHandler;
    private WebView scriptWebView;
    private String installedScript;

    /** A press passed to GO's page, kept for what is chosen in its menu. */
    private static final class Menu {
        final JavaScriptReplyProxy frame;
        final String origin;
        final long openedAt;

        Menu(JavaScriptReplyProxy frame, String origin, long openedAt) {
            this.frame = frame;
            this.origin = origin;
            this.openedAt = openedAt;
        }
    }

    /** What a read from a frame ends with (on the io thread). */
    private interface ReadDone {
        void ok(File file, String type, long bytes);

        void failed(String code);
    }

    /** A file a frame is sending. Its fields are the io thread's. */
    private final class Read {
        final String id;
        final JavaScriptReplyProxy frame;
        final File file;
        final long max;
        final ReadDone done;
        final String saveId;
        OutputStream out;
        long bytes;
        int chunks;
        boolean finished;
        volatile long lastAt;

        Read(String id, JavaScriptReplyProxy frame, File file, long max, String saveId, ReadDone done) {
            this.id = id;
            this.frame = frame;
            this.file = file;
            this.max = max;
            this.saveId = saveId;
            this.done = done;
            this.lastAt = SystemClock.uptimeMillis();
        }
    }

    @Override
    public void load() {
        instance = this;
        Context context = getContext();
        density = Math.max(0.5f, context.getResources().getDisplayMetrics().density);
        watch = new QappPressWatch(ViewConfiguration.get(context).getScaledTouchSlop() * 1.5f);
        binaryMessages = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER);
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        try {
            // Before GO's page loads: every frame from now on gets the channel.
            WebViewCompat.addWebMessageListener(
                getBridge().getWebView(),
                CHANNEL_OBJECT,
                Collections.singleton("*"),
                (view, message, sourceOrigin, isMainFrame, replyProxy) ->
                    onMessage(message, sourceOrigin != null ? sourceOrigin.toString() : "", isMainFrame, replyProxy)
            );
        } catch (Exception e) {
            Log.w(TAG, "Long-press channel not installed", e);
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
        super.handleOnDestroy();
    }

    // ── Touches (from GoWebView, before the page sees them) ────────────────

    /** Never throws: a failure here must not cost a touch. */
    static void onWebViewTouch(View view, MotionEvent event) {
        QappPressPlugin plugin = instance;
        if (plugin == null || plugin.watch == null) return;
        try {
            QappPressWatch watch = plugin.watch;
            long time = event.getEventTime();
            boolean secondary = (event.getButtonState() & MotionEvent.BUTTON_SECONDARY) != 0;
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    if (secondary && event.getToolType(0) == MotionEvent.TOOL_TYPE_MOUSE) {
                        watch.secondaryButton(time, event.getX(), event.getY());
                    } else {
                        watch.down(time, event.getX(), event.getY());
                    }
                    break;
                case MotionEvent.ACTION_BUTTON_PRESS:
                    if (event.getActionButton() == MotionEvent.BUTTON_SECONDARY) {
                        watch.secondaryButton(time, event.getX(), event.getY());
                    }
                    break;
                case MotionEvent.ACTION_MOVE:
                    watch.move(event.getX(0), event.getY(0));
                    break;
                case MotionEvent.ACTION_POINTER_DOWN:
                    watch.pointerDown();
                    break;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    watch.up(time);
                    break;
                default:
                    break;
            }
        } catch (Exception ignored) {
            // The touch goes on to the page regardless.
        }
    }

    // ── Installing the frame script ────────────────────────────────────────

    /**
     * Runs the frame script in every frame loaded from now on. GO's page gives
     * the script's source and settings; the secret is added here.
     */
    @PluginMethod
    public void install(PluginCall call) {
        String source = call.getString("source");
        JSObject config = call.getObject("config");
        if (source == null || source.isEmpty() || config == null) {
            call.reject("source and config are required");
            return;
        }
        final String script = "(" + source + ")(" + config.toString() + "," + JSONObject.quote(secret) + ");";
        main.post(() -> {
            JSObject ret = new JSObject();
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
                || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                ret.put("installed", false);
                call.resolve(ret);
                return;
            }
            try {
                WebView webView = getBridge().getWebView();
                boolean current = scriptHandler != null
                    && scriptWebView == webView
                    && script.equals(installedScript);
                if (!current) {
                    if (scriptHandler != null) scriptHandler.remove();
                    scriptHandler = WebViewCompat.addDocumentStartJavaScript(
                        webView, script, Collections.singleton("*"));
                    scriptWebView = webView;
                    installedScript = script;
                }
                ret.put("installed", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Could not install the long-press script: " + e.getMessage());
            }
        });
    }

    // ── Messages from frames (main thread) ─────────────────────────────────

    private void onMessage(WebMessageCompat message, String origin, boolean isMainFrame,
                           JavaScriptReplyProxy frame) {
        if (message == null || frame == null) return;
        if (message.getType() == WebMessageCompat.TYPE_ARRAY_BUFFER) {
            byte[] bytes;
            try {
                bytes = message.getArrayBuffer();
            } catch (RuntimeException e) {
                return;
            }
            Read read = readsByFrame.get(frame);
            if (read != null) chunk(read, bytes);
            return;
        }
        String data;
        try {
            data = message.getData();
        } catch (RuntimeException e) {
            return;
        }
        if (data == null || data.length() > MAX_MESSAGE_CHARS) return;
        JSONObject msg;
        try {
            msg = new JSONObject(data);
        } catch (Exception e) {
            return;
        }
        // Only the frame script knows the secret; the page never sees it.
        if (msg.optInt("v", 0) != 1 || !secret.equals(msg.optString("n", ""))) return;
        String type = msg.optString("t", "");
        if ("press".equals(type)) {
            onPress(msg, origin, isMainFrame, frame);
            return;
        }
        Read read = readsByFrame.get(frame);
        if (read == null || !read.id.equals(msg.optString("id", ""))) return;
        switch (type) {
            case "b":
                chunkBase64(read, msg.optString("d", ""));
                break;
            case "end":
                finishRead(read, msg.optString("type", ""));
                break;
            case "fail":
                failRead(read, msg.optString("e", "read"));
                break;
            default:
                break;
        }
    }

    private void onPress(JSONObject msg, String origin, boolean isMainFrame, JavaScriptReplyProxy frame) {
        // GO's own page has menus of its own.
        if (isGoOrigin(origin)) return;
        QappPressWatch.Press press = watch.take(SystemClock.uptimeMillis());
        if (press == null) return;
        long now = SystemClock.uptimeMillis();
        dropOldMenus(now);
        String menuId = newId(12);
        menus.put(menuId, new Menu(frame, origin, now));
        JSObject event = new JSObject();
        event.put("menuId", menuId);
        event.put("origin", origin);
        event.put("mainFrame", isMainFrame);
        // GO's page works in CSS pixels.
        event.put("x", press.x / density);
        event.put("y", press.y / density);
        msg.remove("n");
        event.put("report", msg.toString());
        notifyListeners("press", event);
    }

    private boolean isGoOrigin(String origin) {
        String normalized = MediaPlayerPolicy.normalizeOrigin(origin);
        if (normalized == null) return false;
        if ("http://localhost".equals(normalized) || "https://localhost".equals(normalized)) {
            return true;
        }
        try {
            return normalized.equals(MediaPlayerPolicy.normalizeOrigin(getBridge().getLocalUrl()));
        } catch (Exception e) {
            return false;
        }
    }

    private void dropOldMenus(long now) {
        Iterator<Map.Entry<String, Menu>> it = menus.entrySet().iterator();
        while (it.hasNext()) {
            Map.Entry<String, Menu> entry = it.next();
            if (now - entry.getValue().openedAt > MENU_TTL_MS || menus.size() >= MAX_MENUS) {
                it.remove();
            }
        }
    }

    /** The menu still open for this id, else null. Main thread. */
    private Menu menu(String menuId) {
        if (menuId == null) return null;
        Menu menu = menus.get(menuId);
        if (menu == null) return null;
        if (SystemClock.uptimeMillis() - menu.openedAt > MENU_TTL_MS) {
            menus.remove(menuId);
            return null;
        }
        return menu;
    }

    // ── Reading a file from a frame ────────────────────────────────────────

    /** Asks the frame to send a file (main thread). */
    private void startRead(Menu menu, String command, String url, long max, String saveId, ReadDone done) {
        if (readsByFrame.containsKey(menu.frame)) {
            io.execute(() -> done.failed("busy"));
            return;
        }
        File file;
        try {
            file = File.createTempFile("read-", ".part", workDir());
        } catch (IOException e) {
            io.execute(() -> done.failed("read"));
            return;
        }
        String id = newId(10);
        Read read = new Read(id, menu.frame, file, max, saveId, done);
        readsByFrame.put(menu.frame, read);
        JSONObject ask = new JSONObject();
        try {
            ask.put("c", command);
            ask.put("id", id);
            if (url != null) ask.put("url", url);
            ask.put("bin", binaryMessages);
            ask.put("max", max);
            ask.put("n", secret);
            menu.frame.postMessage(ask.toString());
        } catch (Exception e) {
            readsByFrame.remove(menu.frame);
            io.execute(() -> {
                deleteQuietly(file);
                done.failed("read");
            });
            return;
        }
        watchIdle(read);
    }

    private void watchIdle(Read read) {
        main.postDelayed(() -> {
            if (readsByFrame.get(read.frame) != read) return;
            if (SystemClock.uptimeMillis() - read.lastAt > READ_IDLE_MS) {
                tellFrame(read, "cancel");
                failRead(read, "timeout");
            } else {
                watchIdle(read);
            }
        }, READ_IDLE_MS / 4);
    }

    private void chunk(Read read, byte[] bytes) {
        read.lastAt = SystemClock.uptimeMillis();
        io.execute(() -> write(read, bytes));
    }

    private void chunkBase64(Read read, String base64) {
        read.lastAt = SystemClock.uptimeMillis();
        io.execute(() -> {
            byte[] bytes;
            try {
                bytes = Base64.decode(base64, Base64.DEFAULT);
            } catch (IllegalArgumentException e) {
                endRead(read, null, "read");
                return;
            }
            write(read, bytes);
        });
    }

    /** io thread. */
    private void write(Read read, byte[] bytes) {
        if (read.finished) return;
        try {
            if (read.out == null) read.out = new FileOutputStream(read.file);
            read.out.write(bytes);
            read.bytes += bytes.length;
            read.chunks += 1;
        } catch (IOException e) {
            endRead(read, null, "write");
            return;
        }
        if (read.bytes > read.max) {
            main.post(() -> tellFrame(read, "cancel"));
            endRead(read, null, "too-big");
            return;
        }
        reportProgress(read.saveId, read.bytes, 0);
        final int written = read.chunks;
        main.post(() -> {
            if (readsByFrame.get(read.frame) != read) return;
            try {
                JSONObject ack = new JSONObject();
                ack.put("c", "ack");
                ack.put("id", read.id);
                ack.put("k", written);
                ack.put("n", secret);
                read.frame.postMessage(ack.toString());
            } catch (Exception ignored) {
                // The frame is gone: the idle check ends the read.
            }
        });
    }

    private void tellFrame(Read read, String command) {
        try {
            JSONObject message = new JSONObject();
            message.put("c", command);
            message.put("id", read.id);
            message.put("n", secret);
            read.frame.postMessage(message.toString());
        } catch (Exception ignored) {
            // Nothing more to tell a frame that is gone.
        }
    }

    private void finishRead(Read read, String type) {
        io.execute(() -> endRead(read, type, null));
    }

    private void failRead(Read read, String code) {
        io.execute(() -> endRead(read, null, code));
    }

    /** io thread: closes the file and answers, once. */
    private void endRead(Read read, String type, String error) {
        if (read.finished) return;
        read.finished = true;
        main.post(() -> {
            if (readsByFrame.get(read.frame) == read) readsByFrame.remove(read.frame);
        });
        try {
            if (read.out != null) read.out.close();
        } catch (IOException e) {
            if (error == null) error = "write";
        }
        if (error != null) {
            deleteQuietly(read.file);
            read.done.failed(error);
            return;
        }
        if (read.out == null) {
            // An empty file: nothing was written.
            try {
                new FileOutputStream(read.file).close();
            } catch (IOException e) {
                deleteQuietly(read.file);
                read.done.failed("write");
                return;
            }
        }
        read.done.ok(read.file, type, read.bytes);
    }

    // ── Saving ─────────────────────────────────────────────────────────────

    /**
     * Saves a file the menu was opened on to Documents/Qortal Go/&lt;type&gt;.
     * {@code url}: one from the app's own node (fetched here, or read from
     * memory for an app GO keeps itself), a data: one (decoded here), or a
     * blob: one (read by the frame).
     */
    @PluginMethod
    public void save(PluginCall call) {
        String menuId = call.getString("menuId");
        String url = call.getString("url");
        String fileName = call.getString("fileName");
        String saveId = call.getString("saveId", "");
        if (url == null || url.isEmpty() || fileName == null || fileName.isEmpty()) {
            call.reject("url and fileName are required");
            return;
        }
        main.post(() -> {
            Menu menu = menu(menuId);
            if (menu == null) {
                call.reject("The menu has closed", "expired");
                return;
            }
            fetch(menu, url, MAX_SAVE_BYTES, saveId, new Fetched() {
                @Override
                public void ok(File file, String type, long bytes) {
                    try {
                        call.resolve(store(file, type, fileName));
                    } catch (Exception e) {
                        call.reject("Couldn't save: " + SecretRedaction.redactText(e.getMessage()), "write");
                    } finally {
                        deleteQuietly(file);
                    }
                }

                @Override
                public void failed(String code) {
                    call.reject("Couldn't save (" + code + ")", code);
                }
            });
        });
    }

    /**
     * Saves the sound of a video the menu was opened on as M4A, to
     * Documents/Qortal Go/Audio: AAC as it is, other sound converted to AAC
     * (QappSoundSaver). Rejects with "no-sound" for a video without sound.
     */
    @PluginMethod
    public void saveSoundM4a(PluginCall call) {
        String menuId = call.getString("menuId");
        String url = call.getString("url");
        String fileName = call.getString("fileName");
        String saveId = call.getString("saveId", "");
        if (url == null || url.isEmpty() || fileName == null || fileName.isEmpty()) {
            call.reject("url and fileName are required");
            return;
        }
        main.post(() -> {
            Menu menu = menu(menuId);
            if (menu == null) {
                call.reject("The menu has closed", "expired");
                return;
            }
            fetch(menu, url, MAX_SAVE_BYTES, saveId, new Fetched() {
                @Override
                public void ok(File video, String type, long bytes) {
                    File sound = null;
                    try {
                        sound = File.createTempFile("sound-", ".m4a", workDir());
                        final long size = Math.max(bytes, 1L);
                        // The sound's progress, through the video: a step of
                        // its own after the download, on the same card.
                        QappSoundSaver.save(video, sound,
                            fraction -> reportProgress(saveId, Math.round(fraction * size), size, "sound"));
                        call.resolve(store(sound, "audio/mp4", fileName));
                    } catch (QappSoundSaver.NoSound e) {
                        call.reject("This video has no sound", "no-sound");
                    } catch (Exception e) {
                        Log.w(TAG, "Sound not saved: " + SecretRedaction.redactText(String.valueOf(e)));
                        call.reject("Couldn't save the sound", "convert");
                    } finally {
                        deleteQuietly(video);
                        deleteQuietly(sound);
                    }
                }

                @Override
                public void failed(String code) {
                    call.reject("Couldn't save (" + code + ")", code);
                }
            });
        });
    }

    /** A picture's bytes, for "Copy picture": {base64, mimeType}. */
    @PluginMethod
    public void read(PluginCall call) {
        String menuId = call.getString("menuId");
        String url = call.getString("url");
        if (url == null || url.isEmpty()) {
            call.reject("url is required");
            return;
        }
        main.post(() -> {
            Menu menu = menu(menuId);
            if (menu == null) {
                call.reject("The menu has closed", "expired");
                return;
            }
            fetch(menu, url, MAX_COPY_BYTES, "", new Fetched() {
                @Override
                public void ok(File file, String type, long bytes) {
                    try {
                        JSObject ret = new JSObject();
                        ret.put("base64", Base64.encodeToString(readAll(file), Base64.NO_WRAP));
                        ret.put("mimeType", QappSaveNames.baseType(type));
                        call.resolve(ret);
                    } catch (IOException e) {
                        call.reject("Couldn't read", "read");
                    } finally {
                        deleteQuietly(file);
                    }
                }

                @Override
                public void failed(String code) {
                    call.reject("Couldn't read (" + code + ")", code);
                }
            });
        });
    }

    /**
     * The pressed video's current frame, as the frame script draws it: saved
     * as a PNG to Documents/Qortal Go/Images ({@code save}), else returned as
     * {base64, mimeType} for the clipboard.
     */
    @PluginMethod
    public void videoFrame(PluginCall call) {
        String menuId = call.getString("menuId");
        boolean save = Boolean.TRUE.equals(call.getBoolean("save", false));
        String fileName = call.getString("fileName", "");
        if (save && (fileName == null || fileName.isEmpty())) {
            call.reject("fileName is required");
            return;
        }
        main.post(() -> {
            Menu menu = menu(menuId);
            if (menu == null) {
                call.reject("The menu has closed", "expired");
                return;
            }
            startRead(menu, "frame", null, MAX_COPY_BYTES, "", new ReadDone() {
                @Override
                public void ok(File file, String type, long bytes) {
                    jobs.execute(() -> {
                        try {
                            if (save) {
                                call.resolve(store(file, "image/png", fileName));
                            } else {
                                JSObject ret = new JSObject();
                                ret.put("base64", Base64.encodeToString(readAll(file), Base64.NO_WRAP));
                                ret.put("mimeType", "image/png");
                                call.resolve(ret);
                            }
                        } catch (Exception e) {
                            call.reject("Couldn't keep the frame", "write");
                        } finally {
                            deleteQuietly(file);
                        }
                    });
                }

                @Override
                public void failed(String code) {
                    call.reject("No frame (" + code + ")", code);
                }
            });
        });
    }

    /** What a fetch ends with, off the main thread. */
    private interface Fetched {
        void ok(File file, String type, long bytes);

        void failed(String code);
    }

    /**
     * Gets a file the frame's page shows into GO's own cache folder: from
     * the app's own node over http(s) (from memory for an app GO keeps
     * itself), else through the frame. Main thread.
     */
    private void fetch(Menu menu, String url, long max, String saveId, Fetched done) {
        String lower = url.trim().toLowerCase(Locale.ROOT);
        if (lower.startsWith("http://") || lower.startsWith("https://")) {
            UrlOrigin node = UrlOrigin.parse(menu.origin);
            UrlOrigin target = UrlOrigin.parse(url);
            if (node == null || !node.sameAs(target)) {
                done.failed("refused");
                return;
            }
            jobs.execute(() -> {
                // A private Q-App, dev-mode app or widget GO keeps itself
                // (PrivateQappStore) is read from memory, as its frame is
                // served: the node has no such address, and the request
                // stays on the phone.
                PrivateQappRenderer.Reply kept = PrivateQappStore.shared().respondTo(url);
                if (kept != null) {
                    fromPrivateApp(kept, max, saveId, done);
                } else {
                    fetchFromNode(url, node, max, saveId, done);
                }
            });
            return;
        }
        if (QappDataUrl.isDataUrl(url)) {
            // The app's own Content-Security-Policy keeps its frame from
            // fetching data: addresses: they are read here.
            jobs.execute(() -> fromDataUrl(url, max, saveId, done));
            return;
        }
        if (!lower.startsWith("blob:")) {
            done.failed("refused");
            return;
        }
        startRead(menu, "read", url, max, saveId, new ReadDone() {
            @Override
            public void ok(File file, String type, long bytes) {
                jobs.execute(() -> done.ok(file, type, bytes));
            }

            @Override
            public void failed(String code) {
                done.failed(code);
            }
        });
    }

    /** jobs thread. */
    private void fromDataUrl(String url, long max, String saveId, Fetched done) {
        QappDataUrl.Decoded decoded;
        try {
            decoded = QappDataUrl.decode(url, max);
        } catch (QappDataUrl.TooBig e) {
            done.failed("too-big");
            return;
        } catch (IOException e) {
            done.failed("read");
            return;
        }
        fromBytes(decoded.bytes, decoded.mime, saveId, done);
    }

    /** jobs thread: a file of an app GO keeps itself. */
    private void fromPrivateApp(PrivateQappRenderer.Reply reply, long max, String saveId, Fetched done) {
        if (reply.status < 200 || reply.status >= 300) {
            done.failed("http-" + reply.status);
            return;
        }
        if (reply.body.length > max) {
            done.failed("too-big");
            return;
        }
        fromBytes(reply.body, reply.mimeType != null ? reply.mimeType : "", saveId, done);
    }

    /** jobs thread: bytes GO already has, in a file of its own. */
    private void fromBytes(byte[] bytes, String type, String saveId, Fetched done) {
        File file = null;
        try {
            file = File.createTempFile("bytes-", ".part", workDir());
            try (OutputStream out = new FileOutputStream(file)) {
                out.write(bytes);
            }
            reportProgress(saveId, bytes.length, bytes.length);
            File read = file;
            file = null;
            done.ok(read, type, bytes.length);
        } catch (IOException e) {
            done.failed("read");
        } finally {
            if (file != null) deleteQuietly(file);
        }
    }

    /** jobs thread. */
    private void fetchFromNode(String url, UrlOrigin node, long max, String saveId, Fetched done) {
        HttpURLConnection connection = null;
        File file = null;
        try {
            connection = LocalHttp.openFollowingRedirects(new URL(url), MAX_REDIRECTS, (hop, hopUrl) -> {
                // Only the app's own node: a redirect elsewhere is not followed.
                if (!node.sameAs(UrlOrigin.parse(hopUrl))) throw new IOException("refused");
                hop.setConnectTimeout(30_000);
                // QDN can stall while the node gathers a big file.
                hop.setReadTimeout(120_000);
            });
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) {
                done.failed("http-" + status);
                return;
            }
            long total = connection.getContentLengthLong();
            if (total > max) {
                done.failed("too-big");
                return;
            }
            String type = connection.getContentType();
            file = File.createTempFile("node-", ".part", workDir());
            long bytes = 0;
            byte[] buffer = new byte[BUFFER_BYTES];
            long reportedAt = 0;
            try (InputStream in = new BufferedInputStream(connection.getInputStream(), BUFFER_BYTES);
                 OutputStream out = new FileOutputStream(file)) {
                int n;
                while ((n = in.read(buffer)) != -1) {
                    out.write(buffer, 0, n);
                    bytes += n;
                    if (bytes > max) throw new TooBig();
                    long now = SystemClock.uptimeMillis();
                    if (now - reportedAt >= 250) {
                        reportedAt = now;
                        reportProgress(saveId, bytes, Math.max(total, 0));
                    }
                }
            }
            reportProgress(saveId, bytes, Math.max(total, bytes));
            File fetched = file;
            file = null;
            done.ok(fetched, type, bytes);
        } catch (TooBig e) {
            done.failed("too-big");
        } catch (IOException e) {
            Log.w(TAG, "Fetch from the node failed: " + SecretRedaction.redactText(String.valueOf(e)));
            done.failed("refused".equals(e.getMessage()) ? "refused" : "network");
        } catch (Exception e) {
            done.failed("network");
        } finally {
            if (connection != null) connection.disconnect();
            if (file != null) deleteQuietly(file);
        }
    }

    private static final class TooBig extends IOException {}

    /** Android's own list of types, for names and folders. */
    private static final QappSaveNames.Types ANDROID_TYPES = new QappSaveNames.Types() {
        @Override
        public String extensionFor(String mime) {
            return MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);
        }

        @Override
        public boolean isKnown(String extension) {
            return MimeTypeMap.getSingleton().hasExtension(extension);
        }
    };

    /**
     * Puts a fetched file into Documents/Qortal Go/&lt;type&gt; under a name of
     * its own (an existing file is never written over).
     */
    private JSObject store(File file, String type, String fileName) throws IOException {
        String mime = QappSaveNames.baseType(type);
        String name = QappSaveNames.withExtension(SavedFilePolicy.cleanName(fileName), mime, ANDROID_TYPES);
        if (mime.isEmpty() || "application/octet-stream".equals(mime)) {
            String guessed = MimeTypeMap.getSingleton()
                .getMimeTypeFromExtension(QappSaveNames.extensionOf(name));
            if (guessed != null) mime = guessed;
        }
        // Web pages, SVG and XML are saved as plain text, as GO saves them elsewhere.
        SavedFilePolicy.Target target = SavedFilePolicy.forSave(name, mime, DocumentSaver.EXTENSION_TYPES);
        String folder = SaveCategory.folderFor(SaveCategory.BASE_FOLDER, target.name, target.mime);
        String saved;
        try (InputStream in = new FileInputStream(file)) {
            saved = DocumentSaver.saveStream(getContext(), folder, target.name, target.mime, in);
        }
        String shownName = savedName(saved);
        JSObject ret = new JSObject();
        ret.put("path", saved);
        ret.put("uri", saved.startsWith("content://") ? saved : "file://" + saved);
        ret.put("name", shownName != null ? shownName : target.name);
        ret.put("folder", "Documents/" + folder);
        ret.put("mimeType", target.mime);
        ret.put("bytesWritten", file.length());
        return ret;
    }

    /** The name a save got (MediaStore may number it), else null. */
    private String savedName(String saved) {
        if (!saved.startsWith("content://")) {
            int slash = saved.lastIndexOf('/');
            return slash >= 0 ? saved.substring(slash + 1) : saved;
        }
        ContentResolver resolver = getContext().getContentResolver();
        try (Cursor cursor = resolver.query(Uri.parse(saved),
            new String[] { MediaStore.MediaColumns.DISPLAY_NAME }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) return cursor.getString(0);
        } catch (Exception ignored) {
            // The name native chose is shown instead.
        }
        return null;
    }

    private void reportProgress(String saveId, long bytes, long total) {
        reportProgress(saveId, bytes, total, null);
    }

    /** {@code step}: "sound" while a video's sound is taken out, else null. */
    private void reportProgress(String saveId, long bytes, long total, String step) {
        if (saveId == null || saveId.isEmpty()) return;
        JSObject event = new JSObject();
        event.put("saveId", saveId);
        event.put("bytes", bytes);
        event.put("total", total);
        if (step != null) event.put("step", step);
        notifyListeners("saveProgress", event);
    }

    // ── Helpers ────────────────────────────────────────────────────────────

    private File workDir() throws IOException {
        File dir = new File(getContext().getCacheDir(), WORK_DIR);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("No work folder");
        return dir;
    }

    private static byte[] readAll(File file) throws IOException {
        try (InputStream in = new FileInputStream(file);
             ByteArrayOutputStream out = new ByteArrayOutputStream((int) Math.min(file.length(), MAX_COPY_BYTES))) {
            byte[] buffer = new byte[BUFFER_BYTES];
            int n;
            while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
            return out.toByteArray();
        }
    }

    private static void deleteQuietly(File file) {
        if (file != null && file.exists() && !file.delete()) {
            Log.w(TAG, "Couldn't remove " + file.getName());
        }
    }

    private static final SecureRandom RANDOM = new SecureRandom();

    private static String newId(int bytes) {
        byte[] raw = new byte[bytes];
        RANDOM.nextBytes(raw);
        StringBuilder out = new StringBuilder(bytes * 2);
        for (byte b : raw) out.append(String.format(Locale.ROOT, "%02x", b));
        return out.toString();
    }
}
