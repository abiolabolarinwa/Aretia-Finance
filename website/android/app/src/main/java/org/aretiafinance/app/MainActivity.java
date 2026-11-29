package org.aretiafinance.app;

import android.graphics.Color;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // The page draws under the status bar and the navigation bar (it keeps clear of them itself).
        EdgeToEdge.enable(this);
        // Until the page paints, the web view shows indigo instead of its default white, so the launch screen runs straight into
        // the page's indigo opening. The page sets its own background once it is drawn.
        if (getBridge() != null && getBridge().getWebView() != null) getBridge().getWebView().setBackgroundColor(Color.parseColor("#3730A3"));
    }
}
