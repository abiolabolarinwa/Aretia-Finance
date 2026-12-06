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
    /** The launch screen (logo blue, white logo) stays at least this long. */
    private static final long MIN_MS = 2000;
    /** ...and never longer than this, even if the page has not loaded (no connection). */
    private static final long MAX_MS = 8000;

    private volatile boolean pageLoaded = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        final long start = SystemClock.uptimeMillis();
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        // One opening only: the launch screen stays until the page has loaded (and at least 2 s), so the web view's own blank
        // moment and the page's loading never show between the launch screen and the wallet.
        splash.setKeepOnScreenCondition(() -> {
            long t = SystemClock.uptimeMillis() - start;
            if (t >= MAX_MS) return false;
            return t < MIN_MS || !pageLoaded;
        });
        super.onCreate(savedInstanceState);
        // The page draws under the status bar and the navigation bar (it keeps clear of them itself).
        EdgeToEdge.enable(this);
        if (getBridge() != null) {
            if (getBridge().getWebView() != null) getBridge().getWebView().setBackgroundColor(Color.parseColor("#0070C0"));
            getBridge().addWebViewListener(new WebViewListener() {
                @Override
                public void onPageLoaded(WebView webView) {
                    pageLoaded = true;
                }
            });
        }
    }
}
