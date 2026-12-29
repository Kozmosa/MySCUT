package com.manual.univ;

import android.os.Bundle;

import androidx.core.splashscreen.SplashScreen;

import com.getcapacitor.BridgeActivity;
import com.manual.univ.widget.CourseWidgetPlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        StartupPlugin startup = new StartupPlugin();
        bridgeBuilder.addPluginInstance(startup);
        registerPlugin(ApkUpdaterPlugin.class);
        registerPlugin(CourseWidgetPlugin.class);
        registerPlugin(WebViewHistoryPlugin.class);
        super.onCreate(savedInstanceState);
        if (getBridge() != null) {
            splash.setOnExitAnimationListener(startup::onSplashExit);
        }
    }
}
