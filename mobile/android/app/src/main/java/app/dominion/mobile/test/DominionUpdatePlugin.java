package app.dominion.mobile.test;

import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.FirebaseApp;
import com.google.firebase.appcheck.AppCheckToken;
import com.google.firebase.appcheck.FirebaseAppCheck;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

@CapacitorPlugin(name = "DominionUpdate")
public class DominionUpdatePlugin extends Plugin {
    private final java.util.concurrent.atomic.AtomicBoolean busy = new java.util.concurrent.atomic.AtomicBoolean();
    private static final String CERT = "5bd0d9ca9ae3605069d468a3221c9816a6176cdce2c37ff575634fc26fcebb14";
    private static final String PKG = DominionUpdateDownload.PACKAGE;
    private static long version(PackageInfo p) {
        return Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode;
    }
    private static boolean trusted(PackageInfo p) throws Exception {
        android.content.pm.Signature[] signatures = Build.VERSION.SDK_INT >= 28
            ? p.signingInfo.getApkContentsSigners() : p.signatures;
        return signatures != null && signatures.length == 1 &&
            CERT.equals(DominionUpdateDownload.hex(java.security.MessageDigest.getInstance("SHA-256").digest(signatures[0].toByteArray())));
    }

    private boolean trustedWebView() {
        String url = getBridge().getWebView().getUrl();
        if (url == null || !PKG.equals(getContext().getPackageName())) return false;
        Uri uri = Uri.parse(url);
        return "https".equals(uri.getScheme()) && "localhost".equals(uri.getEncodedAuthority())
            && ("/".equals(uri.getEncodedPath()) || "/index.html".equals(uri.getEncodedPath()));
    }

    // Called from the update worker. The action runs in the same UI callback as the session check.
    private <T> T inSession(String sessionId, Callable<T> operation) throws Exception {
        CompletableFuture<Boolean> approval = new CompletableFuture<>();
        FutureTask<T> action = new FutureTask<>(operation);
        getActivity().runOnUiThread(() -> {
            try {
                if (!trustedWebView()) {
                    approval.complete(false);
                    return;
                }
                String check = "window.dominionUpdateSessionCurrent?.('" + sessionId + "') === true";
                getBridge().getWebView().evaluateJavascript(check, result -> {
                    try {
                        boolean valid = "true".equals(result) && trustedWebView();
                        if (approval.complete(valid) && valid) action.run();
                    } catch (RuntimeException e) {
                        approval.complete(false);
                    }
                });
            } catch (RuntimeException e) {
                approval.complete(false);
            }
        });
        try {
            if (!approval.get(5, TimeUnit.SECONDS)) throw new SecurityException("TEST session changed");
        } catch (TimeoutException e) {
            if (approval.complete(false) || !approval.getNow(false)) {
                throw new SecurityException("TEST session could not be verified");
            }
        } catch (InterruptedException e) {
            approval.complete(false);
            throw e;
        }
        return action.get();
    }

    private static String updateAppCheckToken() throws Exception {
        FirebaseApp app = FirebaseApp.getInstance();
        if (!DominionUpdateDownload.PROJECT.equals(app.getOptions().getProjectId())
            || !DominionUpdateDownload.BUCKET.equals(app.getOptions().getStorageBucket())) {
            throw new SecurityException("Unexpected Firebase environment");
        }
        FirebaseAppCheck provider = FirebaseAppCheck.getInstance(app);
        AppCheckToken result = Tasks.await(provider.getAppCheckToken(false), 15, TimeUnit.SECONDS);
        if (!DominionUpdateDownload.validAttestation(result.getToken(), result.getExpireTimeMillis(), System.currentTimeMillis())) {
            result = Tasks.await(provider.getAppCheckToken(true), 15, TimeUnit.SECONDS);
        }
        if (!DominionUpdateDownload.validAttestation(result.getToken(), result.getExpireTimeMillis(), System.currentTimeMillis())) {
            throw new SecurityException("Native attestation unavailable");
        }
        return result.getToken();
    }

    @PluginMethod
    public void installUpdate(PluginCall call) {
        String token = call.getString("token");
        String sessionId = call.getString("sessionId");
        String hash = call.getString("sha256");
        Integer code = call.getInt("versionCode");
        String versionName = call.getString("versionName");
        if (!DominionUpdateDownload.validToken(token) ||
            sessionId == null || !sessionId.matches("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}") ||
            hash == null || !hash.matches("[a-f0-9]{64}") || code == null || code <= 0 ||
            !DominionUpdateDownload.validVersionName(versionName)) {
            call.reject("Invalid update parameters"); return;
        }
        if (!busy.compareAndSet(false, true)) { call.reject("Update already running"); return; }
        new Thread(() -> {
            java.io.File file = null;
            javax.net.ssl.HttpsURLConnection connection = null;
            String stage = "session";
            boolean handedOff = false;
            try {
                android.content.pm.PackageManager pm = getContext().getPackageManager();
                int flags = Build.VERSION.SDK_INT >= 28 ? android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES : android.content.pm.PackageManager.GET_SIGNATURES;
                PackageInfo installed = pm.getPackageInfo(PKG, flags);
                if (!DominionUpdateDownload.canUpdate(version(installed), code, trusted(installed))) throw new SecurityException();
                boolean needsPermission = inSession(sessionId, () -> {
                    if (pm.canRequestPackageInstalls()) return false;
                    getActivity().startActivity(new android.content.Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + PKG)));
                    return true;
                });
                if (needsPermission) {
                    JSObject result = new JSObject(); result.put("permissionRequired", true); call.resolve(result);
                    return;
                }
                stage = "app-check";
                String appCheck = updateAppCheckToken();
                stage = "download";
                java.io.File dir = new java.io.File(getContext().getCacheDir(), "dominion-updates");
                if (!dir.isDirectory() && !dir.mkdirs()) throw new java.io.IOException();
                file = java.io.File.createTempFile("update-", ".apk", dir);
                connection = (javax.net.ssl.HttpsURLConnection) DominionUpdateDownload.url(code).openConnection();
                String actualHash;
                try (java.io.FileOutputStream out = new java.io.FileOutputStream(file)) {
                    actualHash = DominionUpdateDownload.transfer(connection, code, token, appCheck, out,
                        () -> inSession(sessionId, () -> null), SystemClock::elapsedRealtime);
                }
                stage = "integrity";
                DominionUpdateDownload.verifyHash(hash, actualHash);
                stage = "package";
                PackageInfo candidate = pm.getPackageArchiveInfo(file.getAbsolutePath(), flags);
                if (candidate == null || !DominionUpdateDownload.matchesCandidate(
                    candidate.packageName, version(candidate), code, trusted(candidate))) throw new SecurityException();
                stage = "version-name";
                DominionUpdateDownload.verifyVersionName(versionName, candidate.versionName);
                stage = "installer";
                android.net.Uri uri = androidx.core.content.FileProvider.getUriForFile(getContext(), PKG + ".updates", file);
                android.content.Intent intent = new android.content.Intent(android.content.Intent.ACTION_VIEW);
                intent.setDataAndType(uri, "application/vnd.android.package-archive");
                intent.addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION | android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
                inSession(sessionId, () -> { getContext().startActivity(intent); return null; });
                handedOff = true;
                JSObject result = new JSObject(); result.put("installerOpened", true); call.resolve(result);
            } catch (Exception e) {
                if ("app-check".equals(stage)) call.reject("Native App Check unavailable", "UPDATE_APP_CHECK");
                else if ("version-name".equals(stage)) call.reject("Update version name differs from the manifest", "UPDATE_VERSION_NAME");
                else call.reject("Update failed: " + stage);
            }
            finally {
                if (connection != null) connection.disconnect();
                if (!handedOff && file != null) file.delete();
                busy.set(false);
            }
        }).start();
    }
    @PluginMethod
    public void getVersion(PluginCall call) {
        try {
            String packageName = getContext().getPackageName();
            PackageInfo info = getContext().getPackageManager().getPackageInfo(packageName, 0);
            JSObject result = new JSObject();
            result.put("packageName", packageName);
            result.put("versionName", info.versionName);
            result.put("versionCode", Build.VERSION.SDK_INT >= 28
                ? info.getLongVersionCode() : (long) info.versionCode);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Unable to read installed app version");
        }
    }
}
