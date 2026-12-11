package com.carmode.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.ContactsContract;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.text.Collator;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

public class NativeBridge {
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private final MainActivity activity;
    private final WebView webView;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final SharedPreferences prefs;

    private LocationManager locationManager;
    private LocationListener locationListener;
    private TextToSpeech tts;
    private boolean ttsReady = false;

    private BluetoothSocket obdSocket;
    private Thread obdThread;
    private volatile boolean obdRunning = false;
    private String obdState = "disconnected";
    private String obdMsg = "";
    private String obdAddr = "";
    private String obdName = "";

    // أيقونات التطبيقات (Base64) تُحسب مرة وحدة لكل تطبيق
    private static final Map<String, String> ICON_CACHE = new ConcurrentHashMap<>();
    private static final int ICON_SIZE = 96;
    private volatile boolean lastBtPerm;

    public NativeBridge(MainActivity activity, WebView webView) {
        this.activity = activity;
        this.webView = webView;
        this.prefs = activity.getSharedPreferences("carmode_native", Context.MODE_PRIVATE);
        this.lastBtPerm = hasBtPermissions();
        initTts();
        // ربط خدمة قراءة الوسائط مباشرةً بالواجهة: كل تغيّر في الأغنية/الصورة/التشغيل يصل إلى window.onNativeMedia
        MediaNotificationListener.setListener(json ->
                evalJs("if(window.onNativeMedia) window.onNativeMedia(" + json + ");"));
    }

    private void initTts() {
        try {
            tts = new TextToSpeech(activity.getApplicationContext(), status -> {
                if (status == TextToSpeech.SUCCESS) {
                    int res = tts.setLanguage(new Locale("ar"));
                    ttsReady = (res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED);
                }
            });
        } catch (Exception ignored) {}
    }

    public void evalJs(String js) {
        mainHandler.post(() -> {
            try {
                webView.evaluateJavascript(js, null);
            } catch (Exception ignored) {}
        });
    }

    @JavascriptInterface
    public void pageReady() {
        // WebView rendered successfully
    }

    @JavascriptInterface
    public boolean mapOff() {
        return prefs.getBoolean("compat_mode", false);
    }

    @JavascriptInterface
    public String compatStatus() {
        try {
            JSONObject o = new JSONObject();
            o.put("enabled", prefs.getBoolean("compat_mode", false));
            return o.toString();
        } catch (Exception e) {
            return "{\"enabled\":false}";
        }
    }

    @JavascriptInterface
    public void setCompatMode(boolean enabled) {
        prefs.edit().putBoolean("compat_mode", enabled).apply();
        mainHandler.post(activity::recreate);
    }

    @JavascriptInterface
    public void setKeepScreenOn(boolean on) {
        mainHandler.post(() -> {
            if (on) {
                activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
        });
    }

    @JavascriptInterface
    public void setScreenMode(String mode) {
        prefs.edit().putString("screen_mode", mode).apply();
        mainHandler.post(() -> {
            if ("rotate".equals(mode)) {
                activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            } else {
                activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            }
        });
    }

    @JavascriptInterface
    public String screenInfo() {
        try {
            DisplayMetrics dm = new DisplayMetrics();
            activity.getWindowManager().getDefaultDisplay().getRealMetrics(dm);
            int w = webView.getWidth() > 0 ? webView.getWidth() : dm.widthPixels;
            int h = webView.getHeight() > 0 ? webView.getHeight() : dm.heightPixels;
            JSONObject o = new JSONObject();
            o.put("w", w);
            o.put("h", h);
            o.put("dw", dm.widthPixels);
            o.put("dh", dm.heightPixels);
            o.put("portrait", h > w);
            o.put("split", w < dm.widthPixels * 0.9 || h < dm.heightPixels * 0.9);
            o.put("mode", prefs.getString("screen_mode", "auto"));
            return o.toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    @JavascriptInterface
    public boolean hasGpsHardware() {
        return activity.getPackageManager().hasSystemFeature(PackageManager.FEATURE_LOCATION_GPS);
    }

    @SuppressLint("MissingPermission")
    @JavascriptInterface
    public void startLocation() {
        mainHandler.post(() -> {
            if (ContextCompat.checkSelfPermission(activity, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(activity, new String[]{
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                }, 101);
                evalJs("if(window.onNativeGpsState) window.onNativeGpsState('denied');");
                return;
            }
            try {
                if (locationManager == null) {
                    locationManager = (LocationManager) activity.getSystemService(Context.LOCATION_SERVICE);
                }
                if (locationListener == null) {
                    locationListener = new LocationListener() {
                        @Override
                        public void onLocationChanged(Location loc) {
                            sendLocationToJs(loc);
                        }
                        @Override
                        public void onStatusChanged(String provider, int status, Bundle extras) {}
                        @Override
                        public void onProviderEnabled(String provider) {
                            evalJs("if(window.onNativeGpsState) window.onNativeGpsState('searching');");
                        }
                        @Override
                        public void onProviderDisabled(String provider) {
                            evalJs("if(window.onNativeGpsState) window.onNativeGpsState('off');");
                        }
                    };
                }
                boolean gpsOn = locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER);
                evalJs("if(window.onNativeGpsState) window.onNativeGpsState('" + (gpsOn ? "searching" : "off") + "');");
                if (gpsOn) {
                    locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 1, locationListener);
                    Location lastGps = locationManager.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                    if (lastGps != null) sendLocationToJs(lastGps);
                }
                if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                    locationManager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 3000, 5, locationListener);
                    Location lastNet = locationManager.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
                    if (lastNet != null) sendLocationToJs(lastNet);
                }
            } catch (Exception e) {
                evalJs("if(window.onNativeGpsState) window.onNativeGpsState('error');");
            }
        });
    }

    private void sendLocationToJs(Location loc) {
        try {
            JSONObject o = new JSONObject();
            o.put("lat", loc.getLatitude());
            o.put("lng", loc.getLongitude());
            o.put("accuracy", loc.hasAccuracy() ? loc.getAccuracy() : 10);
            o.put("speed", loc.hasSpeed() ? loc.getSpeed() : JSONObject.NULL);
            o.put("heading", loc.hasBearing() ? loc.getBearing() : JSONObject.NULL);
            o.put("altitude", loc.hasAltitude() ? loc.getAltitude() : JSONObject.NULL);
            o.put("provider", loc.getProvider());
            o.put("time", loc.getTime());
            evalJs("if(window.onNativeLocation) window.onNativeLocation(" + o.toString() + ");");
        } catch (Exception ignored) {}
    }

    @JavascriptInterface
    public void stopLocation() {
        mainHandler.post(() -> {
            try {
                if (locationManager != null && locationListener != null) {
                    locationManager.removeUpdates(locationListener);
                }
            } catch (Exception ignored) {}
        });
    }

    @JavascriptInterface
    public String audioInfo() {
        try {
            AudioManager am = (AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
            boolean playing = am != null && am.isMusicActive();
            boolean bt = false;
            if (am != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    for (AudioDeviceInfo dev : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
                        int type = dev.getType();
                        if (type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
                            bt = true;
                            break;
                        }
                    }
                } else {
                    bt = am.isBluetoothA2dpOn() || am.isBluetoothScoOn();
                }
            }
            JSONObject o = new JSONObject();
            o.put("playing", playing);
            o.put("bt", bt);
            return o.toString();
        } catch (Exception e) {
            return "{\"playing\":false,\"bt\":false}";
        }
    }

    // --- الوسائط: اسم الأغنية والصورة وأزرار التحكم ---
    /** آخر حالة وسائط (JSON): has, title, artist, album, isPlaying, albumArt (data URI), pkg, app */
    @JavascriptInterface
    public String mediaInfo() {
        return MediaNotificationListener.getLastMediaJson();
    }

    /** هل منح المستخدم التطبيق «الوصول إلى الإشعارات» (شرط قراءة الوسائط)؟ */
    @JavascriptInterface
    public boolean mediaAccess() {
        try {
            return NotificationManagerCompat.getEnabledListenerPackages(activity).contains(activity.getPackageName());
        } catch (Exception e) {
            return false;
        }
    }

    @JavascriptInterface
    public void openNotificationAccess() {
        mainHandler.post(() -> {
            try {
                Intent i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                activity.startActivity(i);
            } catch (Exception e) {
                openAppSettings();
            }
        });
    }

    @JavascriptInterface
    public String volumeInfo() {
        try {
            AudioManager am = (AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
            JSONObject o = new JSONObject();
            o.put("cur", am.getStreamVolume(AudioManager.STREAM_MUSIC));
            o.put("max", am.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
            return o.toString();
        } catch (Exception e) {
            return "{\"cur\":0,\"max\":15}";
        }
    }

    @JavascriptInterface
    public void setVolume(int level) {
        try {
            AudioManager am = (AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
            int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            am.setStreamVolume(AudioManager.STREAM_MUSIC, Math.max(0, Math.min(max, level)), 0);
        } catch (Exception ignored) {}
    }

    /** dir: up | down | mute (تبديل كتم الصوت) */
    @JavascriptInterface
    public void adjustVolume(String dir) {
        try {
            AudioManager am = (AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
            int d = AudioManager.ADJUST_SAME;
            if ("up".equals(dir)) d = AudioManager.ADJUST_RAISE;
            else if ("down".equals(dir)) d = AudioManager.ADJUST_LOWER;
            else if ("mute".equals(dir)) d = AudioManager.ADJUST_TOGGLE_MUTE;
            am.adjustStreamVolume(AudioManager.STREAM_MUSIC, d, 0);
        } catch (Exception ignored) {}
    }

    @JavascriptInterface
    public void mediaKey(String key) {
        // الأفضل: التحكم المباشر بجلسة المشغّل النشطة. وإلا نرسل زر وسائط عام للنظام.
        if (MediaNotificationListener.sendTransport(key)) return;
        try {
            AudioManager am = (AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            int code = KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE;
            if ("next".equals(key)) code = KeyEvent.KEYCODE_MEDIA_NEXT;
            else if ("prev".equals(key)) code = KeyEvent.KEYCODE_MEDIA_PREVIOUS;
            else if ("play".equals(key)) code = KeyEvent.KEYCODE_MEDIA_PLAY;
            else if ("pause".equals(key)) code = KeyEvent.KEYCODE_MEDIA_PAUSE;

            long now = SystemClock.uptimeMillis();
            am.dispatchMediaKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0));
            am.dispatchMediaKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_UP, code, 0));
        } catch (Exception ignored) {}
    }

    @JavascriptInterface
    public String ttsStatus() {
        return ttsReady ? "ready" : "none";
    }

    @JavascriptInterface
    public void speak(String text) {
        if (tts != null && ttsReady) {
            tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "carmode_tts");
        }
    }

    @JavascriptInterface
    public void openUrl(String url) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(i);
        } catch (Exception ignored) {}
    }

    @JavascriptInterface
    public boolean isInstalled(String pkg) {
        try {
            activity.getPackageManager().getPackageInfo(pkg, 0);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** يرجع true إذا فُتح التطبيق (app.js يعتمد على القيمة ليقرر هل يفتح رابط المتجر بدلًا منه). */
    @JavascriptInterface
    public boolean openApp(String pkg) {
        try {
            final Intent i = activity.getPackageManager().getLaunchIntentForPackage(pkg);
            if (i == null) return false;
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            mainHandler.post(() -> {
                try { activity.startActivity(i); } catch (Exception ignored) {}
            });
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** يفتح صفحة معلومات التطبيق في إعدادات النظام (لإعادة منح الأذونات المرفوضة نهائيًا). */
    @JavascriptInterface
    public void openAppSettings() {
        mainHandler.post(() -> {
            try {
                Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", activity.getPackageName(), null));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                activity.startActivity(i);
            } catch (Exception ignored) {}
        });
    }

    @JavascriptInterface
    public boolean openActivity(String pkg, String cls) {
        try {
            Intent i = new Intent(Intent.ACTION_MAIN);
            i.addCategory(Intent.CATEGORY_LAUNCHER);
            i.setComponent(new ComponentName(pkg, cls));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
            activity.startActivity(i);
            return true;
        } catch (Exception e) {
            return false; // يرجع للواجهة فتجرّب openApp بدلًا منه
        }
    }

    @JavascriptInterface
    public boolean openSystem(String kind) {
        try {
            Intent i = null;
            if ("music".equals(kind)) {
                i = Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_MUSIC);
            } else if ("dialer".equals(kind)) {
                i = new Intent(Intent.ACTION_DIAL);
            } else if ("contacts".equals(kind)) {
                i = new Intent(Intent.ACTION_VIEW, ContactsContract.Contacts.CONTENT_URI);
            } else if ("assistant".equals(kind)) {
                i = new Intent(Intent.ACTION_VOICE_COMMAND);
            } else if ("settings".equals(kind)) {
                i = new Intent(Settings.ACTION_SETTINGS);
            } else if ("wifi".equals(kind)) {
                i = new Intent(Settings.ACTION_WIFI_SETTINGS);
            } else if ("bluetooth".equals(kind)) {
                i = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
            } else if ("location".equals(kind)) {
                i = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
            }
            if (i == null) return false;
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(i);
            return true;
        } catch (Exception e) {
            return false; // لا يوجد تطبيق يتولّى هذا الطلب في الجهاز
        }
    }

    @JavascriptInterface
    public void openBluetoothSettings() {
        openSystem("bluetooth");
    }

    @JavascriptInterface
    public void openHomeSettings() {
        try {
            Intent i = new Intent(Settings.ACTION_HOME_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(i);
        } catch (Exception ignored) {}
    }

    @JavascriptInterface
    public String homeStatus() {
        try {
            PackageManager pm = activity.getPackageManager();
            ComponentName cn = new ComponentName(activity, "com.carmode.app.HomeLauncherAlias");
            int state = pm.getComponentEnabledSetting(cn);
            boolean enabled = (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED);

            Intent homeIntent = new Intent(Intent.ACTION_MAIN);
            homeIntent.addCategory(Intent.CATEGORY_HOME);
            ResolveInfo res = pm.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY);
            boolean isDefault = res != null && res.activityInfo != null && activity.getPackageName().equals(res.activityInfo.packageName);

            JSONObject o = new JSONObject();
            o.put("enabled", enabled);
            o.put("isDefault", isDefault);
            return o.toString();
        } catch (Exception e) {
            return "{\"enabled\":false,\"isDefault\":false}";
        }
    }

    @JavascriptInterface
    public void setHomeEnabled(boolean enabled) {
        try {
            PackageManager pm = activity.getPackageManager();
            ComponentName cn = new ComponentName(activity, "com.carmode.app.HomeLauncherAlias");
            pm.setComponentEnabledSetting(cn,
                    enabled ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED : PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                    PackageManager.DONT_KILL_APP);
        } catch (Exception ignored) {}
    }

    @JavascriptInterface
    public void openOtherLauncher() {
        try {
            PackageManager pm = activity.getPackageManager();
            Intent homeIntent = new Intent(Intent.ACTION_MAIN);
            homeIntent.addCategory(Intent.CATEGORY_HOME);
            List<ResolveInfo> list = pm.queryIntentActivities(homeIntent, 0);
            for (ResolveInfo ri : list) {
                if (!activity.getPackageName().equals(ri.activityInfo.packageName)) {
                    Intent launch = pm.getLaunchIntentForPackage(ri.activityInfo.packageName);
                    if (launch != null) {
                        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        activity.startActivity(launch);
                        return;
                    }
                }
            }
            openHomeSettings();
        } catch (Exception ignored) {}
    }

    @JavascriptInterface
    public String listApps() {
        try {
            PackageManager pm = activity.getPackageManager();
            Intent mainIntent = new Intent(Intent.ACTION_MAIN, null);
            mainIntent.addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> apps = new ArrayList<>(pm.queryIntentActivities(mainIntent, 0));
            final Collator collator = Collator.getInstance();
            final PackageManager fpm = pm;
            Collections.sort(apps, (a, b) -> collator.compare(a.loadLabel(fpm).toString(), b.loadLabel(fpm).toString()));
            JSONArray arr = new JSONArray();
            for (ResolveInfo ri : apps) {
                String pkg = ri.activityInfo.packageName;
                if (pkg.equals(activity.getPackageName())) continue;
                JSONObject o = new JSONObject();
                o.put("pkg", pkg);
                o.put("cls", ri.activityInfo.name);
                o.put("label", ri.loadLabel(pm).toString());
                o.put("icon", appIconBase64(ri, pm));
                arr.put(o);
            }
            return arr.toString();
        } catch (Exception e) {
            return "[]";
        }
    }

    /** أيقونة التطبيق كصورة PNG مصغّرة (data URI). تُخزَّن بعد أول حساب. */
    private String appIconBase64(ResolveInfo ri, PackageManager pm) {
        String key = ri.activityInfo.packageName + "/" + ri.activityInfo.name;
        String cached = ICON_CACHE.get(key);
        if (cached != null) return cached;
        String out = "";
        try {
            Drawable d = ri.loadIcon(pm);
            if (d != null) {
                Drawable.ConstantState cs = d.getConstantState();
                if (cs != null) d = cs.newDrawable().mutate();
                Bitmap bmp = Bitmap.createBitmap(ICON_SIZE, ICON_SIZE, Bitmap.Config.ARGB_8888);
                Canvas canvas = new Canvas(bmp);
                d.setBounds(0, 0, ICON_SIZE, ICON_SIZE);
                d.draw(canvas);
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                bmp.compress(Bitmap.CompressFormat.PNG, 100, bos);
                bmp.recycle();
                out = "data:image/png;base64," + Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
            }
        } catch (Throwable ignored) {
            // بعض الأيقونات المخصصة قد ترفض الرسم؛ تظهر الواجهة الحرف الأول بدلها
        }
        ICON_CACHE.put(key, out);
        return out;
    }

    @JavascriptInterface
    public void shareText(String text) {
        try {
            Intent sendIntent = new Intent(Intent.ACTION_SEND);
            sendIntent.putExtra(Intent.EXTRA_TEXT, text);
            sendIntent.setType("text/plain");
            Intent shareIntent = Intent.createChooser(sendIntent, "مشاركة");
            shareIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(shareIntent);
        } catch (Exception ignored) {}
    }

    @JavascriptInterface
    public void saveFile(String name, String mime, String payload, boolean base64) {
        activity.startSaveFile(name, mime, payload);
    }

    // --- Bluetooth & OBD2 ---
    /**
     * الأذونات المطلوبة للعثور على الأجهزة القريبة والاتصال بها، حسب إصدار أندرويد:
     *  - أندرويد 12 وما فوق: BLUETOOTH_CONNECT + BLUETOOTH_SCAN
     *  - أندرويد 6 إلى 11: ACCESS_FINE_LOCATION (النظام يشترطه للبحث عن Bluetooth)
     * (BLUETOOTH وBLUETOOTH_ADMIN أذونات عادية تُمنح تلقائيًا من الـManifest.)
     */
    private List<String> missingBtPermissions() {
        List<String> need = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            need.add(Manifest.permission.BLUETOOTH_CONNECT);
            need.add(Manifest.permission.BLUETOOTH_SCAN);
        } else {
            need.add(Manifest.permission.ACCESS_FINE_LOCATION);
        }
        List<String> missing = new ArrayList<>();
        for (String p : need) {
            if (ContextCompat.checkSelfPermission(activity, p) != PackageManager.PERMISSION_GRANTED) missing.add(p);
        }
        return missing;
    }

    public boolean hasBtPermissions() {
        return missingBtPermissions().isEmpty();
    }

    @JavascriptInterface
    public void obdRequestPermission() {
        mainHandler.post(() -> {
            List<String> missing = missingBtPermissions();
            if (missing.isEmpty()) {
                lastBtPerm = true;
                evalJs("if(window.onObdPermission) window.onObdPermission(true);");
                return;
            }
            // رُفض الإذن سابقًا مع «لا تسأل مرة أخرى» (أو منعه النظام): الحوار لن يظهر، فنفتح صفحة أذونات التطبيق مباشرة
            boolean asked = prefs.getBoolean("bt_perm_asked", false);
            boolean canAsk = false;
            for (String p : missing) {
                if (ActivityCompat.shouldShowRequestPermissionRationale(activity, p)) canAsk = true;
            }
            if (asked && !canAsk) {
                openAppSettings();
                evalJs("if(window.onObdPermission) window.onObdPermission(false,'settings');");
                return;
            }
            prefs.edit().putBoolean("bt_perm_asked", true).apply();
            ActivityCompat.requestPermissions(activity, missing.toArray(new String[0]), 102);
        });
    }

    /** يُستدعى من MainActivity بعد ردّ المستخدم على حوار الأذونات. */
    public void onBtPermissionResult(boolean granted) {
        lastBtPerm = granted;
        evalJs("if(window.onObdPermission) window.onObdPermission(" + granted + ");");
    }

    /** يُستدعى عند العودة للتطبيق (مثلًا من صفحة الأذونات في الإعدادات): نحدّث الزر فورًا إن تغيّرت الحالة. */
    public void syncBtPermission() {
        boolean now = hasBtPermissions();
        if (now != lastBtPerm) {
            lastBtPerm = now;
            evalJs("if(window.onObdPermission) window.onObdPermission(" + now + ",'sync');");
        }
    }

    @SuppressLint("MissingPermission")
    @JavascriptInterface
    public void enableBluetooth() {
        try {
            BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
            if (adapter != null && !adapter.isEnabled()) {
                Intent enableBtIntent = new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE);
                activity.startActivityForResult(enableBtIntent, 103);
            }
        } catch (Exception ignored) {}
    }

    @SuppressLint("MissingPermission")
    @JavascriptInterface
    public String obdPaired() {
        try {
            BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
            if (adapter == null) return "[]";
            Set<BluetoothDevice> pairedDevices = adapter.getBondedDevices();
            JSONArray arr = new JSONArray();
            if (pairedDevices != null) {
                for (BluetoothDevice device : pairedDevices) {
                    JSONObject o = new JSONObject();
                    o.put("name", device.getName() != null ? device.getName() : "Bluetooth Device");
                    o.put("address", device.getAddress());
                    arr.put(o);
                }
            }
            return arr.toString();
        } catch (Exception e) {
            return "[]";
        }
    }

    @JavascriptInterface
    public void obdScan() {
        // Re-emit paired devices as scan results for ELM327 compatibility
        try {
            JSONArray arr = new JSONArray(obdPaired());
            for (int i = 0; i < arr.length(); i++) {
                JSONObject dev = arr.getJSONObject(i);
                JSONObject ev = new JSONObject();
                ev.put("t", "found");
                ev.put("device", dev);
                evalJs("if(window.onObd) window.onObd(" + ev.toString() + ");");
            }
        } catch (Exception ignored) {}
    }

    @JavascriptInterface
    public String obdStatus() {
        try {
            BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
            JSONObject o = new JSONObject();
            boolean on = adapter != null && adapter.isEnabled();
            o.put("btSupported", adapter != null);
            o.put("btOn", on);
            o.put("enabled", on);                       // app.js يقرأ enabled وpermission
            o.put("permission", hasBtPermissions());
            o.put("state", obdState);
            o.put("msg", obdMsg);
            if (!obdAddr.isEmpty()) {
                JSONObject d = new JSONObject();
                d.put("address", obdAddr);
                d.put("name", obdName);
                o.put("device", d);
            }
            return o.toString();
        } catch (Exception e) {
            return "{\"state\":\"disconnected\"}";
        }
    }

    private void emitObdState(String state, String msg) {
        obdState = state;
        obdMsg = msg;
        try {
            JSONObject ev = new JSONObject();
            ev.put("t", "state");
            ev.put("state", state);
            ev.put("msg", msg);
            if (!obdAddr.isEmpty()) {
                JSONObject d = new JSONObject();
                d.put("address", obdAddr);
                d.put("name", obdName);
                ev.put("device", d);
            }
            evalJs("if(window.onObd) window.onObd(" + ev.toString() + ");");
        } catch (Exception ignored) {}
    }

    @SuppressLint("MissingPermission")
    @JavascriptInterface
    public void obdConnect(String address, String type) {
        obdDisconnect();
        if (address == null || address.isEmpty()) return;
        if (!hasBtPermissions()) {
            obdAddr = address;
            emitObdState("perm", "يلزم إذن «الأجهزة القريبة»");
            return;
        }
        obdAddr = address;
        obdRunning = true;
        emitObdState("connecting", "جاري الاتصال بالقطعة...");

        obdThread = new Thread(() -> {
            try {
                BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
                if (adapter == null || !adapter.isEnabled()) {
                    emitObdState("error", "البلوتوث مغلق");
                    return;
                }
                BluetoothDevice device = adapter.getRemoteDevice(address);
                obdName = device.getName() != null ? device.getName() : address;
                obdSocket = device.createRfcommSocketToServiceRecord(SPP_UUID);
                adapter.cancelDiscovery();
                obdSocket.connect();

                OutputStream out = obdSocket.getOutputStream();
                InputStream in = obdSocket.getInputStream();

                // ELM327 Init
                sendElmCmd(out, in, "ATZ");
                sendElmCmd(out, in, "ATE0");
                sendElmCmd(out, in, "ATL0");
                sendElmCmd(out, in, "ATSP0");

                emitObdState("connected", "متصل");

                while (obdRunning && obdSocket != null && obdSocket.isConnected()) {
                    // Speed (010D)
                    String spdResp = sendElmCmd(out, in, "010D");
                    int spd = parseObdByte(spdResp, "41 0D");
                    if (spd >= 0) emitObdData("speed", spd);

                    // RPM (010C)
                    String rpmResp = sendElmCmd(out, in, "010C");
                    int rpm = parseObdTwoBytes(rpmResp, "41 0C");
                    if (rpm >= 0) emitObdData("rpm", rpm / 4);

                    // Coolant Temp (0105)
                    String tempResp = sendElmCmd(out, in, "0105");
                    int temp = parseObdByte(tempResp, "41 05");
                    if (temp >= 0) emitObdData("coolant", temp - 40);

                    // Battery Voltage (ATRV)
                    String voltResp = sendElmCmd(out, in, "ATRV");
                    if (voltResp != null && voltResp.contains("V")) {
                        try {
                            float v = Float.parseFloat(voltResp.replaceAll("[^0-9.]", ""));
                            emitObdData("voltage", v);
                        } catch (Exception ignored) {}
                    }

                    Thread.sleep(500);
                }
            } catch (Exception e) {
                if (obdRunning) {
                    emitObdState("lost", "تعذر الاتصال بقطعة OBD");
                }
            }
        });
        obdThread.start();
    }

    private void emitObdData(String k, double v) {
        try {
            JSONObject ev = new JSONObject();
            ev.put("t", "data");
            ev.put("k", k);
            ev.put("v", v);
            evalJs("if(window.onObd) window.onObd(" + ev.toString() + ");");
        } catch (Exception ignored) {}
    }

    private String sendElmCmd(OutputStream out, InputStream in, String cmd) throws Exception {
        out.write((cmd + "\r").getBytes());
        out.flush();
        StringBuilder sb = new StringBuilder();
        long start = System.currentTimeMillis();
        while (System.currentTimeMillis() - start < 1500) {
            if (in.available() > 0) {
                int c = in.read();
                if (c == '>') break;
                sb.append((char) c);
            } else {
                Thread.sleep(20);
            }
        }
        return sb.toString().trim();
    }

    private int parseObdByte(String resp, String header) {
        if (resp == null) return -1;
        String clean = resp.replaceAll("\\s+", " ").toUpperCase();
        int idx = clean.indexOf(header);
        if (idx == -1) return -1;
        String[] parts = clean.substring(idx).split(" ");
        if (parts.length >= 3) {
            try { return Integer.parseInt(parts[2], 16); } catch (Exception ignored) {}
        }
        return -1;
    }

    private int parseObdTwoBytes(String resp, String header) {
        if (resp == null) return -1;
        String clean = resp.replaceAll("\\s+", " ").toUpperCase();
        int idx = clean.indexOf(header);
        if (idx == -1) return -1;
        String[] parts = clean.substring(idx).split(" ");
        if (parts.length >= 4) {
            try {
                int a = Integer.parseInt(parts[2], 16);
                int b = Integer.parseInt(parts[3], 16);
                return (a * 256) + b;
            } catch (Exception ignored) {}
        }
        return -1;
    }

    @JavascriptInterface
    public void obdRefreshDtc() {
        // Basic DTC request stub
    }

    @JavascriptInterface
    public void obdClearCodes() {
        // Basic DTC clear stub
    }

    @JavascriptInterface
    public void obdDisconnect() {
        obdRunning = false;
        try {
            if (obdSocket != null) obdSocket.close();
        } catch (Exception ignored) {}
        obdSocket = null;
        emitObdState("disconnected", "");
    }

    public void destroy() {
        MediaNotificationListener.setListener(null);
        stopLocation();
        obdDisconnect();
        if (tts != null) {
            tts.stop();
            tts.shutdown();
        }
    }
}
