package com.github.Qortal.qortalMobile;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * A file at a node's address, for {@link ResumableDownload}. Every request
 * carries a Range, the first one too: only then does the answer tell the full
 * size of a file of 2 GB and more. No Android types.
 */
final class NodeFileSource implements ResumableDownload.Source {
    private static final int CONNECT_TIMEOUT_MS = 30_000;

    private final String url;
    private final String apiKey;
    private final boolean webPage;
    private final RedirectPolicy.AddressCheck addressCheck;
    /** Connections that are open or being opened. Guarded by this. */
    private final List<HttpURLConnection> connections = new ArrayList<>();
    private boolean shutDown;

    /**
     * @param webPage the file is an HTML page itself; for any other file an
     *     answer that is one (the login page of a Wi-Fi) is not the node's
     */
    NodeFileSource(String url, String apiKey, boolean webPage) {
        this(url, apiKey, webPage, null);
    }

    /**
     * @param addressCheck throws {@link ResumableDownload.Refused} for an
     *     address the file may not come from, redirects included; may be null
     */
    NodeFileSource(
        String url,
        String apiKey,
        boolean webPage,
        RedirectPolicy.AddressCheck addressCheck
    ) {
        this.url = url;
        this.apiKey = apiKey;
        this.webPage = webPage;
        this.addressCheck = addressCheck;
    }

    @Override
    public ResumableDownload.Answer open(long from, long to, int readTimeoutMs) throws IOException {
        String range = "bytes=" + from + "-" + (to < 0 ? "" : String.valueOf(to));
        List<HttpURLConnection> hops = new ArrayList<>();
        try {
            HttpURLConnection connection = NodeHttp.open(
                url,
                apiKey,
                CONNECT_TIMEOUT_MS,
                readTimeoutMs,
                addressCheck,
                (hop, hopUrl) -> {
                    hop.setRequestProperty("Range", range);
                    // Packed bytes could not be counted against the range.
                    hop.setRequestProperty("Accept-Encoding", "identity");
                    hops.add(hop);
                    add(hop);
                }
            );
            HttpAnswer answer = new HttpAnswer(connection);
            if (answer.status() == 200 && !webPage && isWebPage(connection.getContentType())) {
                throw new ResumableDownload.OutOfReach(
                    new IOException("Got a web page instead of the file")
                );
            }
            hops.remove(connection);
            return answer;
        } catch (NodeHttp.RedirectNotFollowed e) {
            throw new ResumableDownload.NodeError(e.status, e.getMessage());
        } catch (NodeHttp.NotConnected e) {
            throw new ResumableDownload.OutOfReach(e);
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException(e.getMessage(), e);
        } finally {
            // Redirects on the way, and all of them when no answer came.
            for (HttpURLConnection hop : hops) close(hop);
        }
    }

    private static boolean isWebPage(String contentType) {
        return contentType != null
            && contentType.trim().toLowerCase(Locale.ROOT).startsWith("text/html");
    }

    @Override
    public void drop() {
        List<HttpURLConnection> open;
        synchronized (this) {
            open = new ArrayList<>(connections);
        }
        for (HttpURLConnection connection : open) connection.disconnect();
    }

    @Override
    public void shutDown() {
        synchronized (this) {
            shutDown = true;
        }
        drop();
    }

    private synchronized void add(HttpURLConnection connection) throws IOException {
        if (shutDown) throw new IOException("The download has ended");
        connections.add(connection);
    }

    private void close(HttpURLConnection connection) {
        synchronized (this) {
            connections.remove(connection);
        }
        connection.disconnect();
    }

    private final class HttpAnswer implements ResumableDownload.Answer {
        private final HttpURLConnection connection;
        private final int status;
        private InputStream body;

        HttpAnswer(HttpURLConnection connection) throws IOException {
            this.connection = connection;
            this.status = connection.getResponseCode();
        }

        @Override
        public int status() {
            return status;
        }

        @Override
        public String contentRange() {
            return connection.getHeaderField("Content-Range");
        }

        @Override
        public long contentLength() {
            return connection.getContentLengthLong();
        }

        @Override
        public int read(byte[] buffer, int offset, int length) throws IOException {
            if (body == null) body = connection.getInputStream();
            return body.read(buffer, offset, length);
        }

        @Override
        public void close() {
            // First the connection: closing the body alone would read on.
            NodeFileSource.this.close(connection);
            if (body == null) return;
            try {
                body.close();
            } catch (IOException ignored) {
                /* it is given up anyway */
            }
        }
    }
}
