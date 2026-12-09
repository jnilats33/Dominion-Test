package app.dominion.mobile.test;

import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.appcheck.FirebaseAppCheck;

@CapacitorPlugin(name = "DominionAppCheck")
public class DominionAppCheckPlugin extends Plugin {
    private boolean isTrustedWebView() {
        String url = getBridge().getWebView().getUrl();
        if (url == null || !"app.dominion.mobile.test".equals(getContext().getPackageName())) return false;
        Uri origin = Uri.parse(url);
        String path = origin.getEncodedPath();
        return "https".equals(origin.getScheme()) && "localhost".equals(origin.getEncodedAuthority()) &&
            ("/".equals(path) || "/index.html".equals(path));
    }

    @PluginMethod
    public void getToken(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                if (!isTrustedWebView()) {
                    call.reject("Unverified TEST WebView", "NATIVE_APPCHECK_ORIGIN");
                    return;
                }
                FirebaseAppCheck.getInstance().getAppCheckToken(false)
                    .addOnSuccessListener(result -> {
                        if (!isTrustedWebView()) {
                            call.reject("Unverified TEST WebView", "NATIVE_APPCHECK_ORIGIN");
                            return;
                        }
                        JSObject response = new JSObject();
                        response.put("token", result.getToken());
                        response.put("expireTimeMillis", result.getExpireTimeMillis());
                        call.resolve(response);
                    })
                    .addOnFailureListener(error -> call.reject("Native App Check failed", "NATIVE_APPCHECK_FAILED"));
            } catch (Exception error) {
                call.reject("Native App Check unavailable", "NATIVE_APPCHECK_UNAVAILABLE");
            }
        });
    }
}
