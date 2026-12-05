package app.dominion.mobile.test;

import android.content.pm.PackageInfo;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "DominionUpdate")
public class DominionUpdatePlugin extends Plugin {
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
