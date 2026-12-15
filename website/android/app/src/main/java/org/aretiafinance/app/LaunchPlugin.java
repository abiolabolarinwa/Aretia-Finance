package org.aretiafinance.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The page says when its first screen is drawn (the launch screen for someone new, the wallet for someone signed in), so the
 * app's opening screen hands over at that moment, not when every picture on the page has finished loading.
 */
@CapacitorPlugin(name = "AretiaLaunch")
public class LaunchPlugin extends Plugin {
    static volatile boolean ready = false;

    @PluginMethod
    public void ready(PluginCall call) {
        ready = true;
        call.resolve();
    }
}
