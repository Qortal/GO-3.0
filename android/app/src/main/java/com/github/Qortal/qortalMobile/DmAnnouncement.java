package com.github.Qortal.qortalMobile;

import java.math.BigInteger;
import java.util.Base64;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * A "there is something new in our chat" announcement (dm_notify), as another
 * device sent it: who it is for, whose key signed it, which event it names and
 * the exact text that was signed. It carries no message text and does not say
 * what kind of event it names (a message, a reaction, an edit or a removal).
 *
 * The checks and the signed text follow reticulumDmNotifySignatureMaterial and
 * buildReticulumDmNotifySignedFields in electron/src/reticulum-chat.ts. No
 * Android types: the JVM tests check it against announcements the chat engine
 * made (src/test/resources/dm-announcements.tsv).
 */
public final class DmAnnouncement {
    /** Far above any real announcement (about 500 characters). */
    static final int FRAME_MAX_CHARS = 4096;
    private static final long MAX_HOPS = 5L;
    private static final long MAX_FANOUT = 8L;

    // Python writes compact JSON with type and event first (presence_bridge
    // .emit_event), so most frames are ruled out without a parse.
    private static final String FRAME_PREFIX =
        "{\"type\":\"event\",\"event\":\"reticulum_chat_message\"";
    private static final String KIND_MARKER = "\"k\":\"dm_notify\"";

    private static final Pattern BASE58 = Pattern.compile("[1-9A-HJ-NP-Za-km-z]{20,100}");
    private static final Pattern REQUEST_ID = Pattern.compile("[0-9a-f]{8,64}");
    private static final Pattern PEER_HASH = Pattern.compile("[0-9a-f]{16,64}");
    private static final Pattern PEER_HASH_COMPACT = Pattern.compile("[A-Za-z0-9_+/-]{22}(==)?");
    private static final Pattern CURSOR = Pattern.compile("[A-Za-z0-9_-]{8,16}");

    /** The account the announcement is for. */
    public final String recipient;
    /** The key that signed it (Base58), so whose device it comes from. */
    public final String publicKey;
    /** Base58, 64 bytes once decoded. */
    public final String signature;
    /** Names the newest event of the chat; empty when the sender left it out. */
    public final String cursor;
    /**
     * An answer to a question this phone asked ("what is new?"). It names the
     * newest event whoever wrote it, also one of our own, so it is no sign of
     * a new message.
     */
    public final boolean answer;
    /** The sender's clock, epoch ms. */
    public final long signedAtMs;

    private final String requestId;
    private final String answeredRequestId;
    private final String sourcePeerHash;
    private final long maxHops;

    private DmAnnouncement(
        String recipient,
        String publicKey,
        String signature,
        String cursor,
        String requestId,
        String answeredRequestId,
        String sourcePeerHash,
        long maxHops,
        long signedAtMs
    ) {
        this.recipient = recipient;
        this.publicKey = publicKey;
        this.signature = signature;
        this.cursor = cursor;
        this.requestId = requestId;
        this.answeredRequestId = answeredRequestId;
        this.answer = !answeredRequestId.isEmpty();
        this.sourcePeerHash = sourcePeerHash;
        this.maxHops = maxHops;
        this.signedAtMs = signedAtMs;
    }

    /**
     * Whether a Python event frame is worth parsing: a plain text check, so
     * audio and other chat frames cost next to nothing. A quote inside a chat
     * text is escaped in JSON, so no message can contain the marker.
     */
    public static boolean mayBeAnnouncement(String frame) {
        return frame != null
            && frame.length() <= FRAME_MAX_CHARS
            && frame.startsWith(FRAME_PREFIX)
            && frame.contains(KIND_MARKER);
    }

    /** The wire's {@code d} object (JSON null left out), or null when the chat engine would refuse it. */
    public static DmAnnouncement parse(Map<String, ?> d) {
        if (d == null) return null;
        String recipient = text(d.get("b"));
        String publicKey = text(d.get("p"));
        String signature = text(d.get("z"));
        if (!BASE58.matcher(recipient).matches()) return null;
        if (!BASE58.matcher(publicKey).matches()) return null;
        if (!BASE58.matcher(signature).matches()) return null;
        String requestId = requestId(d.get("q"));
        String sourcePeerHash = peerHash(text(d.get("sp")));
        if (requestId.isEmpty() || sourcePeerHash.isEmpty()) return null;
        String cursor = text(d.get("lc"));
        if (!cursor.isEmpty() && !CURSOR.matcher(cursor).matches()) return null;
        Long signedAt = whole(d.get("n"));
        if (signedAt == null || signedAt <= 0) return null;
        Long maxHops = d.get("m") == null ? Long.valueOf(MAX_HOPS) : whole(d.get("m"));
        if (maxHops == null || maxHops < 0 || maxHops > MAX_HOPS) return null;
        Long hop = d.get("h") == null ? Long.valueOf(0L) : whole(d.get("h"));
        if (hop == null || hop < 0 || hop > maxHops) return null;
        if (d.get("fw") != null) {
            Long fanout = whole(d.get("fw"));
            if (fanout == null || fanout < 1 || fanout > MAX_FANOUT) return null;
        }
        return new DmAnnouncement(
            recipient,
            publicKey,
            signature,
            cursor,
            requestId,
            // An answer id of a wrong shape counts as none, as in the engine.
            requestId(d.get("r")),
            sourcePeerHash,
            maxHops,
            signedAt
        );
    }

    /**
     * The text the sender signed: its fields in alphabetical order, as
     * JSON.stringify writes them. Every value here is Base58, hex, a cursor or
     * a number, so nothing needs escaping.
     *
     * @param authorAddress the address {@link #publicKey} belongs to
     */
    public String signedText(String authorAddress) {
        return "{\"authorAddress\":\"" + authorAddress
            + "\",\"authorPublicKey\":\"" + publicKey
            + "\",\"latestCursor\":\"" + cursor
            + "\",\"maxHops\":" + maxHops
            + ",\"peerAddress\":\"" + recipient
            + "\",\"probeRequestId\":"
            + (answeredRequestId.isEmpty() ? "null" : "\"" + answeredRequestId + "\"")
            + ",\"requestId\":\"" + requestId
            + "\",\"sourcePeerHash\":\"" + sourcePeerHash
            + "\",\"timestamp\":" + signedAtMs
            + ",\"type\":\"RCHAT_DM_NOTIFY\"}";
    }

    private static String text(Object value) {
        return value instanceof String ? ((String) value).trim() : "";
    }

    private static String requestId(Object value) {
        String id = text(value).toLowerCase(Locale.ROOT);
        return REQUEST_ID.matcher(id).matches() ? id : "";
    }

    /** Hex as is, or the 16 bytes a device writes shorter as Base64, as hex; else empty. */
    private static String peerHash(String value) {
        String hex = value.toLowerCase(Locale.ROOT);
        if (PEER_HASH.matcher(hex).matches()) return hex;
        if (!PEER_HASH_COMPACT.matcher(value).matches()) return "";
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(
                value.substring(0, 22).replace('-', '+').replace('_', '/') + "=="
            );
        } catch (IllegalArgumentException error) {
            return "";
        }
        return String.format(Locale.ROOT, "%032x", new BigInteger(1, bytes));
    }

    /** A whole number, or null. */
    private static Long whole(Object value) {
        if (!(value instanceof Number)) return null;
        double number = ((Number) value).doubleValue();
        long asLong = ((Number) value).longValue();
        return number == (double) asLong ? Long.valueOf(asLong) : null;
    }
}
