package app.dominion.mobile.test;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    static volatile boolean foreground = false;
    @Override public void onResume() { super.onResume(); foreground = true; }
    @Override public void onPause() { foreground = false; super.onPause(); }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(DominionUpdatePlugin.class);
        registerPlugin(DominionPushPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
