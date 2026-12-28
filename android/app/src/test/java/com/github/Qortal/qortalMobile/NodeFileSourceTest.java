package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;
import java.util.Random;
import java.util.concurrent.CopyOnWriteArrayList;

/** NodeFileSource, and a whole download over real connections that break. */
public class NodeFileSourceTest {
    private static final int TIMEOUT_MS = 5_000;

    @Rule
    public final TemporaryFolder folder = new TemporaryFolder();

    /**
     * Serves a file as a node does: a Range gets 206 and its Content-Range.
     * It hangs up after {@code bodyLimit} bytes of a body.
     */
    private static final class FileServer implements AutoCloseable {
        final List<String> requests = new CopyOnWriteArrayList<>();
        volatile int bodyLimit = Integer.MAX_VALUE;
        /** Takes the request and answers nothing, as while a node unpacks a file. */
        volatile boolean silent;
        private final byte[] file;
        private final ServerSocket socket;

        FileServer(byte[] file) throws IOException {
            this.file = file;
            socket = new ServerSocket(0, 50, InetAddress.getLoopbackAddress());
            Thread acceptor = new Thread(() -> {
                while (!socket.isClosed()) {
                    try {
                        Socket client = socket.accept();
                        Thread worker = new Thread(() -> serve(client));
                        worker.setDaemon(true);
                        worker.start();
                    } catch (IOException closed) {
                        return;
                    }
                }
            });
            acceptor.setDaemon(true);
            acceptor.start();
        }

        String url() {
            return "http://127.0.0.1:" + socket.getLocalPort() + "/arbitrary/FILE/Publisher/film";
        }

        private void serve(Socket client) {
            try (Socket connection = client) {
                InputStream in = connection.getInputStream();
                StringBuilder head = new StringBuilder();
                int next;
                while (head.indexOf("\r\n\r\n") < 0 && (next = in.read()) != -1) head.append((char) next);
                requests.add(head.toString());
                int start = 0;
                for (String line : head.toString().split("\r\n")) {
                    if (!line.startsWith("Range: bytes=")) continue;
                    start = Integer.parseInt(line.substring(13, line.indexOf('-')));
                }
                if (silent) {
                    while (in.read() != -1) { /* until the other side hangs up */ }
                    return;
                }
                OutputStream out = connection.getOutputStream();
                out.write((
                    "HTTP/1.1 206 Partial Content\r\n"
                        + "Content-Type: application/octet-stream\r\n"
                        + "Content-Range: bytes " + start + "-" + (file.length - 1) + "/" + file.length + "\r\n"
                        + "Content-Length: " + (file.length - start) + "\r\n"
                        + "Connection: close\r\n\r\n"
                ).getBytes(StandardCharsets.US_ASCII));
                out.write(file, start, Math.min(bodyLimit, file.length - start));
                out.flush();
            } catch (IOException gone) {
                // The client hung up.
            }
        }

        @Override
        public void close() throws IOException {
            socket.close();
        }
    }

    private static byte[] bytes(int size) {
        byte[] out = new byte[size];
        new Random(size).nextBytes(out);
        return out;
    }

    /** Always online, with pauses that take no time. */
    private static final class NoLink implements ResumableDownload.Link {
        private long now = 1;

        @Override
        public synchronized long now() {
            return now;
        }

        @Override
        public boolean online() {
            return true;
        }

        @Override
        public int nudges() {
            return 0;
        }

        @Override
        public synchronized void await(long ms, int seenNudges) {
            now += ms;
        }

        @Override
        public void endWaits() {}
    }

    private static final ResumableDownload.Terms TERMS =
        new ResumableDownload.Terms(true, -1, DownloadResumePolicy.GIVE_UP_AFTER_MS);

    private static final ResumableDownload.Listener NOBODY = new ResumableDownload.Listener() {
        @Override
        public void onBusy(int upToMs) {}

        @Override
        public void onResting() {}

        @Override
        public void onProgress(long written, long total) {}

        @Override
        public void onWaiting(boolean waiting, long written, long total) {}
    };

    @Test
    public void asksForARangeUnpackedAndWithTheKey() throws Exception {
        try (RecordingHttpServer node = new RecordingHttpServer((target, headers) ->
            new RecordingHttpServer.Reply(206, "video/mp4", "cde").header("Content-Range", "bytes 2-4/5"))) {
            String url = "http://127.0.0.1:" + node.port() + "/arbitrary/VIDEO/Publisher/film";
            NodeFileSource source = new NodeFileSource(url, "test-key", false);
            ResumableDownload.Answer answer = source.open(2, -1, TIMEOUT_MS);
            assertEquals(206, answer.status());
            assertEquals("bytes 2-4/5", answer.contentRange());
            assertEquals(3, answer.contentLength());
            answer.close();
            source.open(0, 9, TIMEOUT_MS).close();
            assertEquals("bytes=2-", node.requests.get(0).headers.get("Range"));
            assertEquals("bytes=0-9", node.requests.get(1).headers.get("Range"));
            assertEquals("identity", node.requests.get(0).headers.get("Accept-Encoding"));
            assertEquals("test-key", node.requests.get(0).headers.get("X-API-KEY"));
        }
    }

    @Test
    public void aRedirectKeepsTheRangeButNotTheKey() throws Exception {
        try (RecordingHttpServer other = new RecordingHttpServer((target, headers) ->
            new RecordingHttpServer.Reply(206, "video/mp4", "ab").header("Content-Range", "bytes 0-1/2"));
            RecordingHttpServer node = new RecordingHttpServer((target, headers) ->
                new RecordingHttpServer.Reply(302, null, "")
                    .header("Location", "http://127.0.0.1:" + other.port() + "/film"))) {
            NodeFileSource source =
                new NodeFileSource("http://127.0.0.1:" + node.port() + "/film", "test-key", false);
            ResumableDownload.Answer answer = source.open(0, -1, TIMEOUT_MS);
            assertEquals(206, answer.status());
            answer.close();
            assertEquals("bytes=0-", other.requests.get(0).headers.get("Range"));
            assertNull(other.requests.get(0).headers.get("X-API-KEY"));
        }
    }

    /** For a file with a rule of its own for where it may come from. */
    @Test
    public void everyHopIsHeldToTheRuleForTheAddress() throws Exception {
        List<String> checked = new CopyOnWriteArrayList<>();
        try (RecordingHttpServer other = new RecordingHttpServer((target, headers) ->
            new RecordingHttpServer.Reply(206, "video/mp4", "ab").header("Content-Range", "bytes 0-1/2"));
            RecordingHttpServer node = new RecordingHttpServer((target, headers) ->
                new RecordingHttpServer.Reply(302, null, "")
                    .header("Location", "http://127.0.0.1:" + other.port() + "/elsewhere"))) {
            NodeFileSource source = new NodeFileSource(
                "http://127.0.0.1:" + node.port() + "/film", "test-key", false,
                hopUrl -> {
                    checked.add(hopUrl);
                    if (hopUrl.endsWith("/elsewhere")) {
                        throw new ResumableDownload.Refused("NOT_FROM_THERE", "Not from there");
                    }
                }
            );
            PartFile target = new PartFile(new File(folder.getRoot(), "film.mp4"));
            try {
                new ResumableDownload(source, target, new NoLink(), NOBODY, TERMS).run();
                fail("The redirect was followed");
            } catch (ResumableDownload.Failure ended) {
                assertEquals(ResumableDownload.Reason.REFUSED, ended.reason);
                assertEquals("NOT_FROM_THERE", ((ResumableDownload.Refused) ended.getCause()).code);
            }
            assertEquals(2, checked.size());
            // Final at once: no second try, and no word to the other address.
            assertEquals(1, node.requests.size());
            assertEquals(0, other.requests.size());
        }
    }

    @Test
    public void theFilesOwnRuleSaysWhyAPlainAddressIsRefused() throws Exception {
        String node = "https://node.example/film";
        RedirectPolicy.AddressCheck own = hopUrl -> {
            if (hopUrl.startsWith("http://192.")) {
                throw new ResumableDownload.Refused("PLAIN_HTTP", "Not over plain HTTP");
            }
        };
        NodeHttp.rulesFor(node, own).check("https://mirror.example/film");
        try {
            NodeHttp.rulesFor(node, own).check("http://192.168.1.20/film");
            fail("Accepted a plain address");
        } catch (ResumableDownload.Refused refused) {
            assertEquals("PLAIN_HTTP", refused.code);
        }
        // What it lets pass still never leaves https.
        for (RedirectPolicy.AddressCheck check : new RedirectPolicy.AddressCheck[] { own, null }) {
            try {
                NodeHttp.rulesFor(node, check).check("http://127.0.0.1:12391/film");
                fail("Went from https to http");
            } catch (NodeHttp.RedirectNotFollowed notFollowed) {
                assertEquals(302, notFollowed.status);
            }
        }
        NodeHttp.rulesFor("http://127.0.0.1:12391/film", null).check("http://127.0.0.1/film");
    }

    @Test
    public void aWebPageIsNotTakenForAFile() throws Exception {
        try (RecordingHttpServer login = new RecordingHttpServer((target, headers) ->
            new RecordingHttpServer.Reply(200, "text/html; charset=utf-8", "<html>Log in</html>"))) {
            String url = "http://127.0.0.1:" + login.port() + "/film";
            // The node was not asked: its own error would end a download that has not begun.
            try {
                new NodeFileSource(url, null, false).open(0, -1, TIMEOUT_MS);
                fail("The page was taken for the file");
            } catch (ResumableDownload.OutOfReach refused) {
                assertEquals("Got a web page instead of the file", refused.getMessage());
            }
            // Unless the file is one itself.
            ResumableDownload.Answer page = new NodeFileSource(url, null, true).open(0, -1, TIMEOUT_MS);
            assertEquals(200, page.status());
            page.close();
        }
    }

    @Test
    public void tellsANodeThatIsNotThereFromOneThatDoesNotAnswer() throws Exception {
        int closedPort;
        try (ServerSocket socket = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            closedPort = socket.getLocalPort();
        }
        try {
            new NodeFileSource("http://127.0.0.1:" + closedPort + "/film", null, false)
                .open(0, -1, TIMEOUT_MS);
            fail("There was an answer");
        } catch (ResumableDownload.OutOfReach expected) {
            // Nobody there.
        }
        try (FileServer node = new FileServer(bytes(1000))) {
            node.silent = true;
            try {
                new NodeFileSource(node.url(), null, false).open(0, -1, 300);
                fail("There was an answer");
            } catch (IOException busy) {
                assertFalse(busy instanceof ResumableDownload.OutOfReach);
            }
        }
    }

    @Test
    public void aFileComesWholeOverConnectionsThatBreak() throws Exception {
        byte[] film = bytes(3_000_000);
        try (FileServer node = new FileServer(film)) {
            node.bodyLimit = 700_000;
            File saved = new File(folder.getRoot(), "film.mp4");
            PartFile target = new PartFile(saved);
            ResumableDownload download = new ResumableDownload(
                new NodeFileSource(node.url(), null, false), target, new NoLink(), NOBODY, TERMS
            );
            assertEquals(film.length, download.run());
            target.publish();
            assertArrayEquals(film, Files.readAllBytes(saved.toPath()));
            assertTrue(node.requests.size() >= 5);
        }
    }

    // Only until the answer begins: Java on a PC, unlike Android, cannot
    // break off the reading of a body from another thread.
    @Test(timeout = 20_000)
    public void aCancelEndsARequestThatHangs() throws Exception {
        try (FileServer node = new FileServer(bytes(1000))) {
            node.silent = true;
            PartFile target = new PartFile(new File(folder.getRoot(), "film.mp4"));
            ResumableDownload download = new ResumableDownload(
                new NodeFileSource(node.url(), null, false), target, new NoLink(), NOBODY, TERMS
            );
            Thread cancels = new Thread(() -> {
                try {
                    while (node.requests.isEmpty()) Thread.sleep(20);
                    Thread.sleep(200);
                } catch (InterruptedException ignored) {
                    return;
                }
                download.cancel();
            });
            cancels.start();
            try {
                download.run();
                fail("The download did not end");
            } catch (ResumableDownload.Failure ended) {
                assertEquals(ResumableDownload.Reason.CANCELLED, ended.reason);
            }
            cancels.join();
            // And it makes no new request.
            assertEquals(1, node.requests.size());
        }
    }
}
