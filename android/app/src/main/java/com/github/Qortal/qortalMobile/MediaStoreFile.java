package com.github.Qortal.qortalMobile;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;

import androidx.annotation.RequiresApi;

import java.io.FileOutputStream;
import java.io.IOException;
import java.util.function.Supplier;

/**
 * A download through MediaStore (Android 10 and newer): a pending entry, which
 * other apps do not see, until it is complete.
 */
@RequiresApi(Build.VERSION_CODES.Q)
final class MediaStoreFile implements DownloadTarget {
    /** MediaStore numbers a taken name up to 31 and then refuses it. */
    private static final int FIRST_OWN_NUMBER = 32;
    private static final int LAST_OWN_NUMBER = 99;

    private final ContentResolver resolver;
    private final String name;
    private final Uri uri;
    private final FileOutputStream out;
    private boolean published;

    /** @param relativePath folder under shared storage, ending with a slash */
    MediaStoreFile(ContentResolver resolver, String name, String relativePath, String mimeType)
        throws IOException {
        this.resolver = resolver;
        this.name = name;
        this.uri = insert(resolver, name, relativePath, mimeType, true);
        ParcelFileDescriptor opened = null;
        try {
            opened = resolver.openFileDescriptor(uri, "rw");
        } finally {
            if (opened == null) resolver.delete(uri, null, null);
        }
        if (opened == null) throw new IOException("Failed to open output stream");
        this.out = new ParcelFileDescriptor.AutoCloseOutputStream(opened);
    }

    /**
     * A new entry. Beside a file of its name MediaStore calls it "name (1)": a
     * pending one on Android 11 and newer only once it is {@link #publish}ed.
     *
     * @param relativePath folder under shared storage, ending with a slash
     */
    static Uri insert(
        ContentResolver resolver,
        String name,
        String relativePath,
        String mimeType,
        boolean pending
    ) throws IOException {
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath);
        if (pending) values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri collection = MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
        Uri uri = underFreeName(name, values, () -> resolver.insert(collection, values));
        if (uri == null) throw new IOException("Failed to create file in Documents");
        return uri;
    }

    /** Shows a finished pending entry to other apps. {@code name} is the one it was made for. */
    static void publish(ContentResolver resolver, Uri uri, String name) throws IOException {
        ContentValues done = new ContentValues();
        done.put(MediaStore.MediaColumns.IS_PENDING, 0);
        if (underFreeName(name, done, () -> resolver.update(uri, done, null, null)) < 1) {
            throw new IOException("The file is no longer in Documents");
        }
    }

    private static <T> T underFreeName(String name, ContentValues values, Supplier<T> attempt)
        throws IOException {
        for (int number = FIRST_OWN_NUMBER; ; number++) {
            try {
                return attempt.get();
            } catch (IllegalStateException noFreeName) {
                if (number > LAST_OWN_NUMBER) {
                    throw new IOException(noFreeName.getMessage(), noFreeName);
                }
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, NumberedName.of(name, number));
            }
        }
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
        publish(resolver, uri, name);
        published = true;
        return uri.toString();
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
