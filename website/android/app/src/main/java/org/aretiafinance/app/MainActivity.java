package org.aretiafinance.app;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // The page draws under the status bar and the navigation bar (it keeps clear of them itself).
        EdgeToEdge.enable(this);
    }
}
