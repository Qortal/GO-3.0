package com.github.Qortal.qortalMobile;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;

/** Opens node addresses for GO's native downloads. No Android types. */
final class NodeHttp {
    private NodeHttp() {}

    private static final int MAX_NODE_REDIRECTS = 5;

    /** A redirect GO does not follow. */
    static final class RedirectNotFollowed extends IOException {
        private static final long serialVersionUID = 1L;
        final int status;

        RedirectNotFollowed(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    /** There is nobody at the address, or no way there. */
    static final class NotConnected extends IOException {
        private static final long serialVersionUID = 1L;

        NotConnected(IOException cause) {
            super(cause.getMessage(), cause);
        }
    }

    /**
     * Opens a node URL. Redirects are followed by hand ({@link RedirectPolicy}):
     * HttpURLConnection's own following would carry the X-API-KEY header to
     * wherever a reply points. The key only goes to the origin the request
     * started on, and an https request is never redirected to plain http.
     *
     * @param check a further rule for every hop's address; may be null
     * @param setup run on every hop before it connects; may be null
     * @throws RedirectNotFollowed for a redirect from https to http, one too
     *     many or one without a usable address
     * @throws NotConnected when the request could not even be made
     */
    static HttpURLConnection open(
        String url,
        String apiKey,
        int connectTimeoutMs,
        int readTimeoutMs,
        RedirectPolicy.AddressCheck check,
        LocalHttp.HopSetup setup
    ) throws Exception {
        try {
            return RedirectPolicy.open(
                url,
                apiKey,
                MAX_NODE_REDIRECTS,
                rulesFor(url, check),
                new RedirectPolicy.Transport<HttpURLConnection>() {
                    @Override
                    public HttpURLConnection open(String hopUrl, boolean withKey) throws Exception {
                        HttpURLConnection connection =
                            (HttpURLConnection) LocalHttp.openConnection(new URL(hopUrl));
                        connection.setInstanceFollowRedirects(false);
                        connection.setConnectTimeout(connectTimeoutMs);
                        connection.setReadTimeout(readTimeoutMs);
                        if (withKey) connection.setRequestProperty("X-API-KEY", apiKey);
                        try {
                            if (setup != null) setup.apply(connection, hopUrl);
                            connection.connect();
                        } catch (Exception e) {
                            connection.disconnect();
                            throw e instanceof IOException ? new NotConnected((IOException) e) : e;
                        }
                        return connection;
                    }

                    @Override
                    public int status(HttpURLConnection connection) throws Exception {
                        return connection.getResponseCode();
                    }

                    @Override
                    public String location(HttpURLConnection connection) {
                        return connection.getHeaderField("Location");
                    }

                    @Override
                    public void close(HttpURLConnection connection) {
                        connection.disconnect();
                    }
                }
            );
        } catch (RedirectPolicy.RedirectRefused refused) {
            throw new RedirectNotFollowed(
                refused.status,
                "HTTP " + refused.status + " from node"
            );
        }
    }

    /** What every hop's address is held to, the caller's own rule and its reason first. */
    static RedirectPolicy.AddressCheck rulesFor(String url, RedirectPolicy.AddressCheck check) {
        final boolean startedSecure = isHttps(url.trim());
        return hopUrl -> {
            if (check != null) check.check(hopUrl);
            if (startedSecure && !isHttps(hopUrl)) {
                throw new RedirectNotFollowed(302, "Refused a redirect from https to http");
            }
        };
    }

    private static boolean isHttps(String url) {
        return url.toLowerCase(Locale.ROOT).startsWith("https:");
    }
}
