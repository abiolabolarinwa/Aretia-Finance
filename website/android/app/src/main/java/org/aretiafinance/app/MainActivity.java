package org.aretiafinance.app;

import android.graphics.Color;
import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {
    /** The opening screen stays at least this long. */
    private static final long MIN_MS = 600;
    /** ...and never longer than this, even if the page has not loaded (no connection). */
    private static final long MAX_MS = 8000;

    private volatile boolean pageLoaded = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        final long start = SystemClock.uptimeMillis();
        LaunchPlugin.ready = false;
        registerPlugin(LaunchPlugin.class);
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        // One opening only: the app's opening screen (the launch screen's glowing icon on its dark background) stays until the page
        // says its first screen is drawn (LaunchPlugin), or has loaded, so no blank moment shows between the two; never past MAX_MS.
        splash.setKeepOnScreenCondition(() -> {
            long t = SystemClock.uptimeMillis() - start;
            if (t >= MAX_MS) return false;
            return t < MIN_MS || !(LaunchPlugin.ready || pageLoaded);
        });
        super.onCreate(savedInstanceState);
        // The page draws under the status bar and the navigation bar (it keeps clear of them itself).
        EdgeToEdge.enable(this);
        if (getBridge() != null) {
            if (getBridge().getWebView() != null) getBridge().getWebView().setBackgroundColor(Color.parseColor("#05060A"));
            getBridge().addWebViewListener(new WebViewListener() {
                @Override
                public void onPageLoaded(WebView webView) {
                    pageLoaded = true;
                }
            });
        }
    }
}
