package app.dominion.mobile.test;

import android.Manifest;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.view.WindowManager;
import android.os.SystemClock;
import android.webkit.PermissionRequest;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.google.firebase.appcheck.FirebaseAppCheck;
import com.google.firebase.appcheck.playintegrity.PlayIntegrityAppCheckProviderFactory;

public class MainActivity extends BridgeActivity {
    static volatile boolean foreground = false;
    private boolean discretionPreviewProtected;
    private final ChatMicrophonePermit microphonePermit = new ChatMicrophonePermit();
    private final OnBackPressedCallback chatImageBack = new OnBackPressedCallback(false) {
        @Override public void handleOnBackPressed() {
            if (!trustedChatPage()) {
                fallThrough();
                return;
            }
            getBridge().eval("window.closeChatImage?.() === true", result -> {
                if (!"true".equals(result)) fallThrough();
            });
        }

        private void fallThrough() {
            setEnabled(false);
            getOnBackPressedDispatcher().onBackPressed();
        }
    };

    @Override public void onResume() {
        super.onResume();
        foreground = true;
        updatePreviewProtection();
    }

    void setDiscretionPreviewProtected(boolean enabled) {
        discretionPreviewProtected = enabled;
        updatePreviewProtection();
    }

    private void updatePreviewProtection() {
        if ((!foreground && Build.VERSION.SDK_INT < 33) || discretionPreviewProtected) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }
    }
    @Override public void onPause() {
        foreground = false;
        updatePreviewProtection();
        microphonePermit.clear();
        if (trustedChatPage()) getBridge().eval("window.cancelChatRecording?.(true)", null);
        super.onPause();
    }

    private static boolean localOrigin(Uri uri) {
        return "https".equals(uri.getScheme()) && "localhost".equals(uri.getEncodedAuthority());
    }

    boolean trustedChatPage() {
        if (getBridge() == null || !"app.dominion.mobile.test".equals(getPackageName())) return false;
        String url = getBridge().getWebView().getUrl();
        if (url == null) return false;
        Uri uri = Uri.parse(url);
        return localOrigin(uri) && ("/".equals(uri.getEncodedPath()) || "/index.html".equals(uri.getEncodedPath()));
    }

    boolean armChatMicrophone() {
        return microphonePermit.arm(SystemClock.elapsedRealtime(),
            foreground && trustedChatPage() && hasMicrophonePermission());
    }

    void clearChatMicrophone() { microphonePermit.clear(); }
    void setChatImageOpen(boolean open) { chatImageBack.setEnabled(open && trustedChatPage()); }

    private boolean hasMicrophonePermission() {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        FirebaseAppCheck.getInstance().installAppCheckProviderFactory(
            PlayIntegrityAppCheckProviderFactory.getInstance());
        registerPlugin(DominionAppCheckPlugin.class);
        registerPlugin(DominionUpdatePlugin.class);
        registerPlugin(DominionPushPlugin.class);
        registerPlugin(DominionChatMediaPlugin.class);
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false);
        getOnBackPressedDispatcher().addCallback(this, chatImageBack);
        getBridge().getWebView().setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
            @Override public void onPermissionRequest(PermissionRequest request) {
                String[] resources = request.getResources();
                if (!java.util.Arrays.asList(resources).contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                    super.onPermissionRequest(request);
                    return;
                }
                boolean eligible = resources.length == 1 && foreground && trustedChatPage()
                    && localOrigin(request.getOrigin()) && hasMicrophonePermission();
                if (microphonePermit.consume(SystemClock.elapsedRealtime(), eligible)) {
                    request.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
                } else {
                    request.deny();
                }
            }
        });
        EdgeToEdge.enable(this);
    }
}
