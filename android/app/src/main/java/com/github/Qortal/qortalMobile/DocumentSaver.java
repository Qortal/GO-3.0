package com.github.Qortal.qortalMobile;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Log;
import android.webkit.MimeTypeMap;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * Writes files into the public Documents/&lt;folder&gt; directory.
 *
 * Android WebView silently drops in-page downloads (anchor `download`, blob/data
 * URLs, `Content-Disposition: attachment`) because no DownloadListener is set and
 * the WebView has no save UI. {@link QortalDownloadListener} routes those here so
 * Q-Apps and published websites can save files the same way they do on desktop.
 *
 * Every save goes through {@link SavedFilePolicy#forSave}: web pages, SVG and
 * XML (including any extension Android maps to an XML type, such as ".rss")
 * become ".txt" plain text, so no saved file is named or typed as a page.
 */
public final class DocumentSaver {

    private static final String TAG = "DocumentSaver";
    private static final Object FILE_LOCK = new Object();

    /** Android's MIME type for an extension, for {@link SavedFilePolicy#forSave}. */
    public static final SavedFilePolicy.ExtensionTypes EXTENSION_TYPES =
        ext -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);

    private DocumentSaver() {}

    /** Stream an InputStream into Documents/<subFolder>/<displayName>. Returns the saved uri/path. */
    public static String saveStream(
        Context context,
        String subFolder,
        String displayName,
        String mimeType,
        InputStream in
    ) throws IOException {
        SavedFilePolicy.Target target = SavedFilePolicy.forSave(displayName, mimeType, EXTENSION_TYPES);
        displayName = target.name;
        mimeType = target.mime;
        String saved = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
            ? createMediaStoreUri(context, subFolder, displayName, mimeType).toString()
            : legacyTargetFile(subFolder, displayName).getAbsolutePath();
        fill(context, saved, in);
        return saved;
    }

    /** Writes a new file. Nothing of it is left when that fails. */
    static void fill(Context context, String saved, InputStream in) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        synchronized (FILE_LOCK) {
            try (OutputStream os = openFile(context, saved, false)) {
                int read;
                while ((read = in.read(buffer)) != -1) {
                    os.write(buffer, 0, read);
                }
                os.flush();
            } catch (IOException | RuntimeException e) {
                deleteFile(context, saved);
                throw e;
            }
        }
    }

    /** @param saved content:// address, or path on Android 8/9 */
    static OutputStream openFile(Context context, String saved, boolean append) throws IOException {
        if (!saved.startsWith("content://")) return new FileOutputStream(saved, append);
        OutputStream out = context.getContentResolver()
            .openOutputStream(Uri.parse(saved), append ? "wa" : "wt");
        if (out == null) throw new IOException("Failed to open output stream");
        return out;
    }

    /** Removes a file whose save did not finish. */
    static void deleteFile(Context context, String saved) {
        try {
            if (saved.startsWith("content://")) {
                context.getContentResolver().delete(Uri.parse(saved), null, null);
            } else {
                //noinspection ResultOfMethodCallIgnored
                new File(saved).delete();
            }
        } catch (RuntimeException e) {
            Log.w(TAG, "could not remove unfinished save", e);
        }
    }

    private static Uri createMediaStoreUri(
        Context context,
        String subFolder,
        String displayName,
        String mimeType
    ) throws IOException {
        ContentResolver resolver = context.getContentResolver();
        String relativePath = Environment.DIRECTORY_DOCUMENTS;
        if (subFolder != null && !subFolder.isEmpty()) {
            relativePath = relativePath + "/" + subFolder;
        }
        if (!relativePath.endsWith("/")) {
            relativePath = relativePath + "/";
        }

        return MediaStoreFile.insert(
            resolver, displayName, relativePath, resolveMimeType(mimeType, displayName), false
        );
    }

    private static File legacyTargetFile(String subFolder, String displayName) throws IOException {
        File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS);
        if (subFolder != null && !subFolder.isEmpty()) {
            dir = new File(dir, subFolder);
        }
        if (!dir.exists() && !dir.mkdirs()) {
            throw new IOException("Failed to create Documents directory");
        }
        return NumberedName.create(dir, displayName);
    }

    /**
     * The name a save got, which may have a number, else null.
     *
     * @param saved its content:// address or path
     */
    static String savedName(Context context, String saved) {
        if (!saved.startsWith("content://")) return new File(saved).getName();
        try (Cursor cursor = context.getContentResolver().query(Uri.parse(saved),
            new String[] { MediaStore.MediaColumns.DISPLAY_NAME }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) return cursor.getString(0);
        } catch (Exception ignored) {
            // The name it was saved for is shown instead.
        }
        return null;
    }

    private static String resolveMimeType(String mimeType, String displayName) {
        if (mimeType != null && !mimeType.trim().isEmpty()
                && !"application/force-download".equalsIgnoreCase(mimeType.trim())) {
            return mimeType.trim();
        }
        String ext = MimeTypeMap.getFileExtensionFromUrl(displayName);
        if (ext != null && !ext.isEmpty()) {
            String guessed = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext.toLowerCase());
            if (guessed != null) {
                return guessed;
            }
        }
        return "application/octet-stream";
    }
}
