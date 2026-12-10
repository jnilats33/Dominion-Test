package app.dominion.mobile.test;

import android.Manifest;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(name = "DominionChatMedia", permissions = {
    @Permission(alias = "microphone", strings = {Manifest.permission.RECORD_AUDIO})
})
public class DominionChatMediaPlugin extends Plugin {
    private boolean microphoneRequestPending;

    @PluginMethod public void requestMicrophone(PluginCall call) {
        MainActivity activity = (MainActivity) getActivity();
        activity.runOnUiThread(() -> {
            if (!MainActivity.foreground || !activity.trustedChatPage() || microphoneRequestPending) {
                call.reject("Microphone request unavailable");
                return;
            }
            PermissionState permission = getPermissionState("microphone");
            if (permission == PermissionState.PROMPT || permission == PermissionState.PROMPT_WITH_RATIONALE) {
                microphoneRequestPending = true;
                try {
                    requestPermissionForAlias("microphone", call, "microphoneResult");
                } catch (RuntimeException e) {
                    microphoneRequestPending = false;
                    call.reject("Microphone request unavailable");
                }
            } else {
                microphoneResult(call);
            }
        });
    }

    @PermissionCallback private void microphoneResult(PluginCall call) {
        microphoneRequestPending = false;
        JSObject result = new JSObject();
        result.put("state", getPermissionState("microphone").toString());
        call.resolve(result);
    }

    @PluginMethod public void armMicrophone(PluginCall call) {
        MainActivity activity = (MainActivity) getActivity();
        activity.runOnUiThread(() -> {
            if (activity.armChatMicrophone()) call.resolve();
            else call.reject("Microphone capture unavailable");
        });
    }

    @PluginMethod public void clearMicrophone(PluginCall call) {
        MainActivity activity = (MainActivity) getActivity();
        activity.runOnUiThread(() -> {
            activity.clearChatMicrophone();
            call.resolve();
        });
    }

    @PluginMethod public void setImageOpen(PluginCall call) {
        MainActivity activity = (MainActivity) getActivity();
        activity.runOnUiThread(() -> {
            activity.setChatImageOpen(Boolean.TRUE.equals(call.getBoolean("open")));
            call.resolve();
        });
    }
}
