package com.carmode.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.Manifest;
import android.content.ActivityNotFoundException;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.GeolocationPermissions;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.ValueCallback;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.appcompat.app.AppCompatActivity;
import androidx.webkit.WebViewAssetLoader;

import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

public class MainActivity extends AppCompatActivity {
    private WebView webView;
    private NativeBridge bridge;
    private String pendingSavePayload;
    private ValueCallback<Uri[]> fileCallback;
    private WebChromeClient.FileChooserParams pendingChooserParams;
    private static final int REQ_FILE_PERM = 301;
    private static final int REQ_FILE_PICK = 302;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        setContentView(webView);
        // شاشات السيارة تعامل اللمس كتنقّل DPAD فيرسم النظام مربعًا أصفر حول العنصر: نعطّله
        if (Build.VERSION.SDK_INT >= 26) webView.setDefaultFocusHighlightEnabled(false);
        webView.setFocusable(true);
        webView.setFocusableInTouchMode(true);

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

            // بدونه لا يعمل أي <input type="file"> داخل WebView (زر «ارفع صورة سيارتك» كان لا يفعل شيئًا)
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                pendingChooserParams = params;
                String perm = Build.VERSION.SDK_INT >= 33
                        ? Manifest.permission.READ_MEDIA_IMAGES : Manifest.permission.READ_EXTERNAL_STORAGE;
                if (ContextCompat.checkSelfPermission(MainActivity.this, perm) != PackageManager.PERMISSION_GRANTED) {
                    ActivityCompat.requestPermissions(MainActivity.this, new String[]{perm}, REQ_FILE_PERM);
                } else {
                    launchFilePicker();
                }
                return true;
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

    private void finishFileChooser(Uri[] result) {
        if (fileCallback != null) fileCallback.onReceiveValue(result);
        fileCallback = null;
        pendingChooserParams = null;
    }

    /** يفتح منتقي الملفات. نعرض «اختيار» ليتمكن المستخدم من اختيار تطبيق «إدارة الملفات» في الشاشة. */
    private void launchFilePicker() {
        try {
            Intent base = pendingChooserParams != null ? pendingChooserParams.createIntent() : new Intent(Intent.ACTION_GET_CONTENT);
            if (pendingChooserParams == null) { base.addCategory(Intent.CATEGORY_OPENABLE); base.setType("image/*"); }
            startActivityForResult(Intent.createChooser(base, "اختر صورة"), REQ_FILE_PICK);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "لا يوجد تطبيق لاختيار الملفات على هذه الشاشة", Toast.LENGTH_LONG).show();
            finishFileChooser(null);
        } catch (Exception e) {
            finishFileChooser(null);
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
        if (requestCode == REQ_FILE_PICK) {
            Uri[] r = null;
            try { r = WebChromeClient.FileChooserParams.parseResult(resultCode, data); } catch (Exception ignored) {}
            finishFileChooser(r);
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
        if (bridge != null) {
            bridge.syncBtPermission();
            bridge.evalJs("if(window.onAppResume) window.onAppResume();");
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_FILE_PERM) {
            // نفتح المنتقي سواء مُنح الإذن أم لا: المنتقي يعمل في الغالب بدونه
            launchFilePicker();
            return;
        }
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
