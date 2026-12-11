package com.carmode.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.GeolocationPermissions;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.webkit.WebViewAssetLoader;

import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

public class MainActivity extends AppCompatActivity {
    private WebView webView;
    private NativeBridge bridge;
    private String pendingSavePayload;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setGeolocationEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);

        bridge = new NativeBridge(this, webView);
        webView.addJavascriptInterface(bridge, "NativeBridge");

        final WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (url.startsWith("https://appassets.androidplatform.net/")) {
                    return false;
                }
                bridge.openUrl(url);
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                callback.invoke(origin, true, false);
            }
        });

        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent != null && Intent.ACTION_MAIN.equals(intent.getAction()) && intent.hasCategory(Intent.CATEGORY_HOME)) {
            if (bridge != null) {
                bridge.evalJs("if(window.onHomeKey) window.onHomeKey();");
            }
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null) {
            webView.evaluateJavascript("(function(){ return window.handleBack ? window.handleBack() : false; })()", value -> {
                if (!"true".equals(value)) {
                    super.onBackPressed();
                }
            });
        } else {
            super.onBackPressed();
        }
    }

    public void startSaveFile(String name, String mime, String payload) {
        this.pendingSavePayload = payload;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mime != null ? mime : "application/json");
        intent.putExtra(Intent.EXTRA_TITLE, name != null ? name : "carmode-backup.json");
        startActivityForResult(intent, 201);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, @Nullable Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == 103 && bridge != null) {
            // رجع المستخدم من حوار تشغيل Bluetooth: نعيد رسم الشاشة بالحالة الجديدة
            bridge.onBtPermissionResult(bridge.hasBtPermissions());
        }
        if (requestCode == 201) {
            boolean ok = false;
            if (resultCode == Activity.RESULT_OK && data != null && data.getData() != null && pendingSavePayload != null) {
                try (OutputStream os = getContentResolver().openOutputStream(data.getData())) {
                    if (os != null) {
                        os.write(pendingSavePayload.getBytes(StandardCharsets.UTF_8));
                        ok = true;
                    }
                } catch (Exception ignored) {}
            }
            pendingSavePayload = null;
            if (bridge != null) {
                bridge.evalJs("if(window.onNativeSaved) window.onNativeSaved(" + ok + ");");
            }
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        // عاد المستخدم من صفحة أذونات التطبيق في الإعدادات؟ نحدّث حالة زر «السماح» فورًا
        if (bridge != null) bridge.syncBtPermission();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 101 && grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            if (bridge != null) bridge.startLocation();
        } else if (requestCode == 102) {
            // نعتمد على الحالة الفعلية لكل الأذونات المطلوبة في هذا الإصدار، لا على أول نتيجة فقط
            if (bridge != null) bridge.onBtPermissionResult(bridge.hasBtPermissions());
        }
    }

    @Override
    protected void onDestroy() {
        if (bridge != null) bridge.destroy();
        super.onDestroy();
    }
}
