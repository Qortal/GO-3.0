package com.github.Qortal.qortalMobile;

import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * The name a file saved from GO's long-press menu in a Q-App gets. The menu
 * names a file after QDN (its identifier, its publisher), which usually has
 * no type in it, so the type the file came with is added: a picture saved as
 * "cover" is no use to a gallery, "cover.jpg" is.
 *
 * <p>No Android types, so the JVM unit tests can check it.
 */
final class QappSaveNames {

    /** A name's type: a dot and 1 to 8 letters or digits at its end. */
    private static final Pattern EXTENSION = Pattern.compile("\\.[A-Za-z0-9]{1,8}$");

    private static final Map<String, String> KNOWN = new HashMap<>();

    static {
        KNOWN.put("image/png", "png");
        KNOWN.put("image/jpeg", "jpg");
        KNOWN.put("image/jpg", "jpg");
        KNOWN.put("image/gif", "gif");
        KNOWN.put("image/webp", "webp");
        KNOWN.put("image/avif", "avif");
        KNOWN.put("image/bmp", "bmp");
        KNOWN.put("video/mp4", "mp4");
        KNOWN.put("video/webm", "webm");
        KNOWN.put("video/quicktime", "mov");
        KNOWN.put("video/x-matroska", "mkv");
        KNOWN.put("audio/mpeg", "mp3");
        KNOWN.put("audio/mp3", "mp3");
        KNOWN.put("audio/mp4", "m4a");
        KNOWN.put("audio/aac", "aac");
        KNOWN.put("audio/ogg", "ogg");
        KNOWN.put("audio/opus", "opus");
        KNOWN.put("audio/wav", "wav");
        KNOWN.put("audio/x-wav", "wav");
        KNOWN.put("audio/flac", "flac");
        KNOWN.put("audio/webm", "weba");
        KNOWN.put("application/pdf", "pdf");
        KNOWN.put("application/zip", "zip");
        KNOWN.put("text/plain", "txt");
    }

    private QappSaveNames() {}

    /** The type without its parameters, lower case ("" for none). */
    static String baseType(String mime) {
        if (mime == null) return "";
        int semicolon = mime.indexOf(';');
        String base = semicolon >= 0 ? mime.substring(0, semicolon) : mime;
        return base.trim().toLowerCase(Locale.ROOT);
    }

    /** The extension at a name's end, lower case, without its dot ("" for none). */
    static String extensionOf(String name) {
        java.util.regex.Matcher matcher = EXTENSION.matcher(name == null ? "" : name);
        return matcher.find() ? matcher.group().substring(1).toLowerCase(Locale.ROOT) : "";
    }

    /**
     * {@code name} as it is when it names a type ("song.mp3"); else with the
     * extension of the type the file came with, when one is known. A dot in a
     * name is no type by itself ("Pub.Name").
     */
    static String withExtension(String name, String mime, Types types) {
        String clean = name == null ? "" : name.trim();
        if (clean.isEmpty()) return clean;
        String own = extensionOf(clean);
        if (!own.isEmpty() && (KNOWN.containsValue(own) || (types != null && types.isKnown(own)))) {
            return clean;
        }
        String type = baseType(mime);
        String extension = KNOWN.get(type);
        if (extension == null && types != null && !type.isEmpty()) {
            extension = types.extensionFor(type);
        }
        if (extension == null || extension.isEmpty()) return clean;
        return clean + "." + extension.toLowerCase(Locale.ROOT);
    }

    /** Android's own list of types (MimeTypeMap), for the ones not above. */
    interface Types {
        /** The extension for a type, or null. */
        String extensionFor(String mime);

        /** Whether an extension names a type. */
        boolean isKnown(String extension);
    }
}
