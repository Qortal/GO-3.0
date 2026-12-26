package com.github.Qortal.qortalMobile;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.util.Log;

import androidx.annotation.RequiresApi;

import java.io.FileOutputStream;
import java.io.IOException;

/**
 * A download through MediaStore (Android 10 and newer): a pending entry, which
 * other apps do not see, until it is complete.
 */
@RequiresApi(Build.VERSION_CODES.Q)
final class MediaStoreFile implements DownloadTarget {
    private static final String TAG = "MediaStoreFile";

    private final ContentResolver resolver;
    private final String name;
    private final String relativePath;
    private final Uri uri;
    private final FileOutputStream out;
    private boolean published;

    /** @param relativePath folder under shared storage, ending with a slash */
    MediaStoreFile(ContentResolver resolver, String name, String relativePath, String mimeType)
        throws IOException {
        this.resolver = resolver;
        this.name = name;
        this.relativePath = relativePath;
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath);
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        this.uri = resolver.insert(collection(), values);
        if (uri == null) throw new IOException("Failed to create file in Documents");
        ParcelFileDescriptor opened = null;
        try {
            opened = resolver.openFileDescriptor(uri, "rw");
        } finally {
            if (opened == null) resolver.delete(uri, null, null);
        }
        if (opened == null) throw new IOException("Failed to open output stream");
        this.out = new ParcelFileDescriptor.AutoCloseOutputStream(opened);
    }

    static Uri collection() {
        return MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
    }

    /** Removes an entry that was never finished; a finished one stays. */
    static void deleteUnfinished(ContentResolver resolver, Uri uri) {
        resolver.delete(uri, MediaStore.MediaColumns.IS_PENDING + "=1", null);
    }

    @Override
    public String unfinished() {
        return uri.toString();
    }

    @Override
    public void write(byte[] buffer, int offset, int length) throws IOException {
        out.write(buffer, offset, length);
    }

    @Override
    public void restart() throws IOException {
        out.getChannel().truncate(0);
    }

    @Override
    public String publish() throws IOException {
        out.close();
        ContentValues done = new ContentValues();
        done.put(MediaStore.MediaColumns.IS_PENDING, 0);
        if (resolver.update(uri, done, null, null) < 1) {
            throw new IOException("The file is no longer in Documents");
        }
        published = true;
        replaceOlder();
        return uri.toString();
    }

    /**
     * Beside an older file of its name MediaStore called this one "name (1)".
     * That one goes only now, when nothing can be lost any more. A phone that
     * does not let either happen keeps the file under the name it has. Android
     * 10 never lets a file in Documents be renamed, so there both stay.
     */
    private void replaceOlder() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return;
        try {
            Uri older = FileWriter.findExistingFile(resolver, collection(), name, relativePath);
            if (older == null || older.equals(uri)) return;
            resolver.delete(older, null, null);
            ContentValues renamed = new ContentValues();
            renamed.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            resolver.update(uri, renamed, null, null);
        } catch (RuntimeException refused) {
            Log.w(TAG, "an older file was not replaced: " + refused.getMessage());
        }
    }

    @Override
    public void discard() {
        if (published) return;
        try {
            out.close();
        } catch (IOException ignored) {
            /* it is deleted anyway */
        }
        resolver.delete(uri, null, null);
    }
}
