package app.dominion.mobile.test;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.URL;
import java.security.MessageDigest;
import java.util.function.LongSupplier;
import javax.net.ssl.HttpsURLConnection;

final class DominionUpdateDownload {
    static final String PROJECT = "dominionapp-45bfa";
    static final String BUCKET = PROJECT + ".firebasestorage.app";
    static final String PACKAGE = "app.dominion.mobile.test";

    @FunctionalInterface
    interface SessionGuard {
        void check() throws Exception;
    }

    private DominionUpdateDownload() {}

    static URL url(int code) throws IOException {
        if (code <= 0) throw new IllegalArgumentException("Invalid build code");
        return URI.create("https://firebasestorage.googleapis.com/v0/b/" + BUCKET
            + "/o/updates%2Ftest%2FDominion-TEST-" + code + ".apk?alt=media").toURL();
    }

    static boolean validToken(String token) {
        return token != null && token.length() <= 16384
            && token.matches("[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+");
    }

    static boolean validAttestation(String token, long expiresAt, long now) {
        return validToken(token) && expiresAt > now + 30_000;
    }

    static String transfer(HttpsURLConnection connection, int code, String auth, String appCheck,
                           OutputStream out, SessionGuard session, LongSupplier elapsed) throws Exception {
        if (!url(code).toExternalForm().equals(connection.getURL().toExternalForm())) {
            throw new SecurityException("Untrusted update URL");
        }
        if (!validToken(appCheck) || !validToken(auth)) throw new SecurityException("Missing update credentials");
        session.check();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(30000);
        connection.setRequestProperty("Authorization", "Firebase " + auth);
        connection.setRequestProperty("X-Firebase-AppCheck", appCheck);
        connection.setRequestProperty("Cache-Control", "no-cache");
        if (connection.getResponseCode() != 200) throw new IOException("Update HTTP request failed");
        session.check();
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        long total = 0;
        long deadline = elapsed.getAsLong() + 180000;
        long nextSessionCheck = elapsed.getAsLong() + 1000;
        try (InputStream in = connection.getInputStream()) {
            byte[] buffer = new byte[32768];
            int n;
            while ((n = in.read(buffer)) != -1) {
                total += n;
                long now = elapsed.getAsLong();
                if (total > 100L * 1024 * 1024 || now > deadline) throw new IOException("Update download limit");
                if (now >= nextSessionCheck) {
                    session.check();
                    nextSessionCheck = now + 1000;
                }
                digest.update(buffer, 0, n);
                out.write(buffer, 0, n);
            }
        }
        session.check();
        return hex(digest.digest());
    }

    static void verifyHash(String expectedHash, String actualHash) {
        if (!expectedHash.equals(actualHash)) throw new SecurityException("Update digest differs");
    }

    static boolean matchesCandidate(String packageName, long candidateCode, int requestedCode, boolean trustedSigner) {
        return PACKAGE.equals(packageName) && candidateCode == requestedCode && trustedSigner;
    }

    static boolean validVersionName(String versionName) {
        return versionName != null && versionName.matches("[0-9]+\\.[0-9]+(?:\\.[0-9]+)?");
    }

    static void verifyVersionName(String expected, String actual) {
        if (!validVersionName(expected) || !expected.equals(actual)) {
            throw new SecurityException("Update version name differs from the manifest");
        }
    }

    static boolean canUpdate(long installedCode, int requestedCode, boolean trustedSigner) {
        return trustedSigner && requestedCode > installedCode;
    }

    static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder();
        for (byte b : bytes) out.append(String.format(java.util.Locale.ROOT, "%02x", b & 255));
        return out.toString();
    }
}
