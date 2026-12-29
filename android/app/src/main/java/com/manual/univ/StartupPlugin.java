package com.manual.univ;

import android.view.View;
import android.webkit.WebView;

import androidx.core.splashscreen.SplashScreenViewProvider;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "AppStartup")
public class StartupPlugin extends Plugin {
    private SplashScreenViewProvider splash;
    private boolean ready;
    private final Runnable fallback = this::dismiss;

    void onSplashExit(SplashScreenViewProvider provider) {
        // Let the WebView draw behind the system splash instead of blocking its first draw.
        splash = provider;
        if (ready) {
            dismiss();
        } else {
            provider.getView().postDelayed(fallback, 7000);
        }
    }

    private void dismiss() {
        if (splash == null) return;
        SplashScreenViewProvider provider = splash;
        splash = null;
        View view = provider.getView();
        view.removeCallbacks(fallback);
        view.animate().alpha(0f).setDuration(160).withEndAction(provider::remove).start();
    }

    @Override
    protected void handleOnDestroy() {
        if (splash != null) {
            splash.getView().removeCallbacks(fallback);
            splash.remove();
            splash = null;
        }
    }

    @PluginMethod
    public void contentReady(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            WebView view = getBridge().getWebView();
            if (view.isAttachedToWindow()) {
                // React has committed the route; wait for that frame to reach the compositor.
                view.postVisualStateCallback(0, new WebView.VisualStateCallback() {
                    @Override
                    public void onComplete(long requestId) {
                        ready = true;
                        view.postOnAnimation(StartupPlugin.this::dismiss);
                    }
                });
            }
            call.resolve();
        });
    }
}
