package app.dominion.mobile.test;

import static org.junit.Assert.*;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.cert.Certificate;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import javax.net.ssl.HttpsURLConnection;
import org.junit.Test;

public class DominionUpdateDownloadTest {
    private static final int CODE = 22204;
    private static final String AUTH = "firebase.auth.token";
    private static final String APP_CHECK = "native.app.check";

    private static final class Connection extends HttpsURLConnection {
        int status = 200;
        int requests;
        int reads;
        boolean broken;

        Connection(URL url) { super(url); }

        @Override public int getResponseCode() { requests++; return status; }
        @Override public InputStream getInputStream() throws IOException {
            reads++;
            if (broken) throw new IOException("Synthetic network interruption");
            return new ByteArrayInputStream("abc".getBytes(StandardCharsets.UTF_8));
        }
        @Override public void connect() {}
        @Override public void disconnect() {}
        @Override public boolean usingProxy() { return false; }
        @Override public String getCipherSuite() { return "test"; }
        @Override public Certificate[] getLocalCertificates() { return null; }
        @Override public Certificate[] getServerCertificates() { return null; }
    }

    private Connection testConnection() throws Exception {
        return new Connection(DominionUpdateDownload.url(CODE));
    }

    private String transfer(Connection connection, String appCheck, ByteArrayOutputStream out,
                            DominionUpdateDownload.SessionGuard guard) throws Exception {
        return DominionUpdateDownload.transfer(connection, CODE, AUTH, appCheck, out, guard, () -> 0);
    }

    @Test public void successfulDownloadUsesBothHeadersAndComputesSha256() throws Exception {
        Connection connection = testConnection();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        String actual = transfer(connection, APP_CHECK, out, () -> {});
        assertEquals("Firebase " + AUTH, connection.getRequestProperty("Authorization"));
        assertEquals(APP_CHECK, connection.getRequestProperty("X-Firebase-AppCheck"));
        assertFalse(connection.getInstanceFollowRedirects());
        assertEquals(1, connection.requests);
        assertArrayEquals("abc".getBytes(StandardCharsets.UTF_8), out.toByteArray());
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", actual);
    }

    @Test public void foreignAndProductionUrlsNeverReceiveCredentials() throws Exception {
        String real = DominionUpdateDownload.url(CODE).toExternalForm();
        for (String url : new String[]{real.replace("firebasestorage.googleapis.com", "example.invalid"),
                                      real.replace("%2Ftest%2F", "%2Fproduction%2F")}) {
            Connection connection = new Connection(URI.create(url).toURL());
            assertThrows(SecurityException.class,
                () -> transfer(connection, APP_CHECK, new ByteArrayOutputStream(), () -> {}));
            assertNull(connection.getRequestProperty("Authorization"));
            assertNull(connection.getRequestProperty("X-Firebase-AppCheck"));
            assertEquals(0, connection.requests);
        }
    }

    @Test public void redirectAndInterruptedTransferNeverReturnAPayloadDigest() throws Exception {
        Connection redirect = testConnection();
        redirect.status = 302;
        assertThrows(IOException.class, () -> transfer(redirect, APP_CHECK, new ByteArrayOutputStream(), () -> {}));
        assertFalse(redirect.getInstanceFollowRedirects());
        assertEquals(0, redirect.reads);
        Connection interrupted = testConnection();
        interrupted.broken = true;
        assertThrows(IOException.class, () -> transfer(interrupted, APP_CHECK, new ByteArrayOutputStream(), () -> {}));
    }

    @Test public void missingInvalidOrExpiredAttestationIsRejected() throws Exception {
        Connection connection = testConnection();
        for (String invalid : new String[]{null, "invalid"}) {
            assertThrows(SecurityException.class,
                () -> transfer(connection, invalid, new ByteArrayOutputStream(), () -> {}));
        }
        assertEquals(0, connection.requests);
        assertFalse(DominionUpdateDownload.validAttestation(APP_CHECK, 100000, 90000));
        assertTrue(DominionUpdateDownload.validAttestation(APP_CHECK, 130001, 100000));
    }

    @Test public void sessionChangesBeforeAndDuringRequestAbortTransfer() throws Exception {
        Connection before = testConnection();
        assertThrows(SecurityException.class, () -> transfer(before, APP_CHECK, new ByteArrayOutputStream(),
            () -> { throw new SecurityException("Session expired"); }));
        assertEquals(0, before.requests);
        Connection during = testConnection();
        AtomicInteger checks = new AtomicInteger();
        assertThrows(SecurityException.class, () -> transfer(during, APP_CHECK, new ByteArrayOutputStream(),
            () -> { if (checks.incrementAndGet() == 2) throw new SecurityException("Role changed"); }));
        assertEquals(1, during.requests);
        assertEquals(0, during.reads);
        Connection stream = testConnection();
        checks.set(0);
        AtomicLong elapsed = new AtomicLong();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        assertThrows(SecurityException.class, () -> DominionUpdateDownload.transfer(stream, CODE, AUTH, APP_CHECK,
            out, () -> { if (checks.incrementAndGet() == 3) throw new SecurityException("Role changed"); },
            () -> elapsed.getAndAdd(1100)));
        assertEquals(1, stream.reads);
        assertEquals(0, out.size());
    }

    @Test public void hashSignerPackageAndBuildCodeRemainRequired() {
        String pkg = DominionUpdateDownload.PACKAGE;
        DominionUpdateDownload.verifyHash("expected", "expected");
        assertThrows(SecurityException.class, () -> DominionUpdateDownload.verifyHash("expected", "modified"));
        assertTrue(DominionUpdateDownload.matchesCandidate(pkg, CODE, CODE, true));
        assertFalse(DominionUpdateDownload.matchesCandidate(pkg, CODE, CODE, false));
        assertFalse(DominionUpdateDownload.matchesCandidate("other.package", CODE, CODE, true));
        assertFalse(DominionUpdateDownload.matchesCandidate(pkg, CODE - 1, CODE, true));
        assertTrue(DominionUpdateDownload.canUpdate(CODE - 1, CODE, true));
        assertFalse(DominionUpdateDownload.canUpdate(CODE, CODE, true));
        assertFalse(DominionUpdateDownload.canUpdate(CODE + 1, CODE, true));
        assertFalse(DominionUpdateDownload.canUpdate(CODE - 1, CODE, false));
    }

    @Test public void candidateVersionNameMustMatchTheManifestExactly() {
        DominionUpdateDownload.verifyVersionName("2.22.4", "2.22.4");
        DominionUpdateDownload.verifyVersionName("2.22", "2.22");
        assertThrows(SecurityException.class, () -> DominionUpdateDownload.verifyVersionName("2.22.4", "2.22.3"));
        assertThrows(SecurityException.class, () -> DominionUpdateDownload.verifyVersionName("2.22.4", null));
        assertThrows(SecurityException.class, () -> DominionUpdateDownload.verifyVersionName("2.22.4-beta", "2.22.4-beta"));
        assertThrows(SecurityException.class, () -> DominionUpdateDownload.verifyVersionName(null, "2.22.4"));
    }
}
