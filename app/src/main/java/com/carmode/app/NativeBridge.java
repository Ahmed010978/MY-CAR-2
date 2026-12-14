package com.carmode.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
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
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.ToneGenerator;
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
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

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

    private volatile BluetoothSocket obdSocket;
    private volatile BleSerial obdBle;
    private volatile Thread obdThread;
    private volatile boolean obdRunning = false;
    private volatile String obdState = "off";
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
                    try {
                        tts.setAudioAttributes(new AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());
                        tts.setOnUtteranceProgressListener(new android.speech.tts.UtteranceProgressListener() {
                            @Override public void onStart(String id) {}
                            @Override public void onDone(String id) { abandonVoiceFocus(); }
                            @Override public void onError(String id) { abandonVoiceFocus(); }
                        });
                    } catch (Exception ignored) {}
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

    private AudioFocusRequest focusReq;

    @SuppressLint("NewApi")
    private void requestVoiceFocus() {
        try {
            AudioManager am = (AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= 26) {
                if (focusReq == null) {
                    focusReq = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                            .setAudioAttributes(new AudioAttributes.Builder()
                                    .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
                                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                            .build();
                }
                am.requestAudioFocus(focusReq);
            } else {
                am.requestAudioFocus(null, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
            }
        } catch (Exception ignored) {}
    }

    @SuppressLint("NewApi")
    private void abandonVoiceFocus() {
        try {
            AudioManager am = (AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= 26) { if (focusReq != null) am.abandonAudioFocusRequest(focusReq); }
            else am.abandonAudioFocus(null);
        } catch (Exception ignored) {}
    }

    @JavascriptInterface
    public boolean speak(String text) {
        if (tts != null && ttsReady) {
            requestVoiceFocus();
            Bundle params = new Bundle();
            params.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_MUSIC);
            tts.speak(text, TextToSpeech.QUEUE_FLUSH, params, "carmode_tts");
            return true;
        }
        return false;
    }

    /** نغمة تنبيه أصلية من النظام: تعمل حتى لو WebAudio محجوب أو محرك TTS غير مثبّت. */
    @JavascriptInterface
    public void playTone(boolean urgent) {
        try {
            final ToneGenerator tg = new ToneGenerator(AudioManager.STREAM_ALARM, 100);
            tg.startTone(urgent ? ToneGenerator.TONE_CDMA_EMERGENCY_RINGBACK : ToneGenerator.TONE_PROP_BEEP2, urgent ? 600 : 300);
            mainHandler.postDelayed(tg::release, urgent ? 900 : 600);
        } catch (Exception ignored) {}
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
    private static String devType(BluetoothDevice d) {
        try {
            int t = d.getType();
            if (t == BluetoothDevice.DEVICE_TYPE_LE) return "le";
            if (t == BluetoothDevice.DEVICE_TYPE_CLASSIC) return "classic";
        } catch (Exception ignored) {}
        return "auto"; // DUAL أو غير معروف: نجرّب الاثنين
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
                    o.put("type", devType(device));
                    arr.put(o);
                }
            }
            return arr.toString();
        } catch (Exception e) {
            return "[]";
        }
    }

    // ---------- البحث عن القطع القريبة (Classic + BLE) ----------
    private volatile boolean scanning = false;
    private BroadcastReceiver discoveryReceiver;
    private ScanCallback bleScanCallback;
    private final Set<String> foundAddrs = new HashSet<>();
    private final Runnable stopScanRunnable = this::stopScan;

    private void emitScan(String state) {
        try {
            JSONObject ev = new JSONObject();
            ev.put("t", "scan");
            ev.put("state", state);
            evalJs("if(window.onObd) window.onObd(" + ev.toString() + ");");
        } catch (Exception ignored) {}
    }

    private void obdLog(String line) {
        try {
            JSONObject ev = new JSONObject();
            ev.put("t", "log");
            ev.put("line", line);
            evalJs("if(window.onObd) window.onObd(" + ev.toString() + ");");
        } catch (Exception ignored) {}
    }

    @SuppressLint("MissingPermission")
    private void emitFound(BluetoothDevice d, String name, String type) {
        try {
            if (d == null || d.getAddress() == null) return;
            if (d.getBondState() == BluetoothDevice.BOND_BONDED) return; // المقترن له قسمه
            synchronized (foundAddrs) {
                if (!foundAddrs.add(d.getAddress())) return;
            }
            JSONObject ev = new JSONObject();
            ev.put("t", "found");
            ev.put("address", d.getAddress());      // الواجهة تقرأ address/name/type مباشرة من الحدث
            ev.put("name", name == null ? "" : name);
            ev.put("type", type);
            evalJs("if(window.onObd) window.onObd(" + ev.toString() + ");");
        } catch (Exception ignored) {}
    }

    private boolean locationServicesOn() {
        try {
            LocationManager lm = (LocationManager) activity.getSystemService(Context.LOCATION_SERVICE);
            return lm != null && (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)
                    || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER));
        } catch (Exception e) {
            return true;
        }
    }

    @JavascriptInterface
    public void obdScan() {
        mainHandler.post(this::startScan);
    }

    @SuppressLint("MissingPermission")
    private void startScan() {
        stopScan();
        BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
        if (adapter == null) { emitScan("nobt"); return; }
        if (!hasBtPermissions()) { emitScan("noperm"); obdRequestPermission(); return; }
        if (!adapter.isEnabled()) { emitScan("btoff"); return; }
        // أندرويد 11 وما قبل: البحث لا يُرجع شيئًا إن كان «الموقع» مغلقًا في الإعدادات السريعة
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S && !locationServicesOn()) { emitScan("noloc"); return; }

        synchronized (foundAddrs) { foundAddrs.clear(); }
        scanning = true;
        emitScan("scanning");

        // 1) (المقترنة تظهر في قسمها «القطع المقترنة» ولا تتكرر هنا)

        // 2) بحث Bluetooth العادي (ELM327 الرخيصة غير المقترنة)
        try {
            discoveryReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context c, Intent i) {
                    if (!BluetoothDevice.ACTION_FOUND.equals(i.getAction())) return;
                    BluetoothDevice d = i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
                    if (d == null) return;
                    String n = i.getStringExtra(BluetoothDevice.EXTRA_NAME);
                    if (n == null) { try { n = d.getName(); } catch (Exception ignored) {} }
                    emitFound(d, n, devType(d));
                }
            };
            ContextCompat.registerReceiver(activity, discoveryReceiver,
                    new IntentFilter(BluetoothDevice.ACTION_FOUND), ContextCompat.RECEIVER_EXPORTED);
            adapter.startDiscovery();
        } catch (Exception e) {
            obdLog("تعذر بدء البحث العادي: " + e.getMessage());
        }

        // 3) بحث BLE (القطع الحديثة «Bluetooth 4.0» التي لا تظهر في إعدادات النظام)
        try {
            BluetoothLeScanner sc = adapter.getBluetoothLeScanner();
            if (sc != null) {
                bleScanCallback = new ScanCallback() {
                    @Override
                    public void onScanResult(int callbackType, ScanResult r) {
                        try {
                            BluetoothDevice d = r.getDevice();
                            String n = r.getScanRecord() != null ? r.getScanRecord().getDeviceName() : null;
                            if (n == null) n = d.getName();
                            if (n == null || n.isEmpty()) return; // نتجاهل الأجهزة بلا اسم (ضوضاء)
                            emitFound(d, n, "le");
                        } catch (Exception ignored) {}
                    }
                };
                sc.startScan(null, new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), bleScanCallback);
            }
        } catch (Exception e) {
            obdLog("تعذر بدء بحث BLE: " + e.getMessage());
        }

        mainHandler.postDelayed(stopScanRunnable, 12000);
    }

    @SuppressLint("MissingPermission")
    private void stopScan() {
        mainHandler.removeCallbacks(stopScanRunnable);
        BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
        try { if (adapter != null && adapter.isDiscovering()) adapter.cancelDiscovery(); } catch (Exception ignored) {}
        try { if (discoveryReceiver != null) activity.unregisterReceiver(discoveryReceiver); } catch (Exception ignored) {}
        discoveryReceiver = null;
        try {
            if (bleScanCallback != null && adapter != null) {
                BluetoothLeScanner s = adapter.getBluetoothLeScanner();
                if (s != null) s.stopScan(bleScanCallback);
            }
        } catch (Exception ignored) {}
        bleScanCallback = null;
        if (scanning) {
            scanning = false;
            emitScan("done");
        }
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
            return "{\"state\":\"off\"}";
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

    // ---------- الاتصال بالقطعة ----------
    @JavascriptInterface
    public void obdConnect(String address, String type) {
        obdDisconnect();
        if (address == null || address.isEmpty()) return;
        obdAddr = address;
        if (!hasBtPermissions()) {
            emitObdState("perm", "يلزم إذن «الأجهزة القريبة»");
            return;
        }
        stopScan();
        obdRunning = true;
        emitObdState("connecting", "جاري الاتصال بالقطعة...");
        final String wanted = type == null || type.isEmpty() ? "auto" : type;
        obdThread = new Thread(() -> runObd(address, wanted), "obd-link");
        obdThread.start();
    }

    private static void closeQuiet(BluetoothSocket s) {
        try { if (s != null) s.close(); } catch (Exception ignored) {}
    }

    @SuppressLint("MissingPermission")
    private BluetoothSocket openClassic(BluetoothDevice d) {
        BluetoothSocket s = null;
        try {
            s = d.createRfcommSocketToServiceRecord(SPP_UUID);
            s.connect();
            return s;
        } catch (Exception e) { closeQuiet(s); }
        try {
            s = d.createInsecureRfcommSocketToServiceRecord(SPP_UUID);
            s.connect();
            return s;
        } catch (Exception e) { closeQuiet(s); }
        try {
            // حيلة قديمة تنفع مع بعض قطع ELM327 الصينية (قد تُحجب على أندرويد الحديث)
            s = (BluetoothSocket) d.getClass().getMethod("createRfcommSocket", int.class).invoke(d, 1);
            s.connect();
            return s;
        } catch (Exception e) { closeQuiet(s); }
        return null;
    }

    private boolean linkAlive() {
        BluetoothSocket s = obdSocket;
        BleSerial b = obdBle;
        if (s != null) return s.isConnected();
        return b != null && b.isConnected();
    }

    @SuppressLint("MissingPermission")
    private void runObd(String address, String wanted) {
        final Thread me = Thread.currentThread();
        while (obdRunning && obdThread == me) {
            BluetoothSocket sock = null;
            BleSerial ble = null;
            try {
                BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
                if (adapter == null || !adapter.isEnabled()) {
                    emitObdState("lost", "البلوتوث مغلق");
                    Thread.sleep(4000);
                    continue;
                }
                BluetoothDevice device = adapter.getRemoteDevice(address);
                String nm = device.getName();
                obdName = nm != null ? nm : address;
                try { adapter.cancelDiscovery(); } catch (Exception ignored) {}

                boolean bleFirst = "le".equals(wanted)
                        || ("auto".equals(wanted) && "le".equals(devType(device)));
                boolean fallback = "auto".equals(wanted);
                for (int pass = 0; pass < 2 && sock == null && ble == null; pass++) {
                    boolean useBle = (pass == 0) == bleFirst;
                    if (pass == 1 && !fallback) break;
                    if (useBle) {
                        obdLog("محاولة اتصال BLE…");
                        BleSerial b = new BleSerial(activity, device);
                        if (b.connect(12000)) ble = b;
                        else { obdLog("BLE: " + b.getError()); b.close(); }
                    } else {
                        obdLog("محاولة اتصال Bluetooth العادي (SPP)…");
                        sock = openClassic(device);
                        if (sock == null) obdLog("SPP: فشل الاتصال");
                    }
                }
                if (sock == null && ble == null) {
                    emitObdState("lost", "تعذر الاتصال بالقطعة. تأكد أنها غير متصلة بموبايلك (مثل CarScanner) ثم أعد المحاولة");
                    Thread.sleep(5000);
                    continue;
                }

                InputStream in;
                OutputStream out;
                if (sock != null) {
                    obdSocket = sock;
                    in = sock.getInputStream();
                    out = sock.getOutputStream();
                } else {
                    obdBle = ble;
                    in = ble.in;
                    out = ble.out;
                }
                obdLog(sock != null ? "تم الاتصال عبر SPP" : "تم الاتصال عبر BLE");

                // تهيئة ELM327
                String z = sendElmCmd(out, in, "ATZ", 3000);
                sendElmCmd(out, in, "ATE0");
                sendElmCmd(out, in, "ATL0");
                sendElmCmd(out, in, "ATH0");
                sendElmCmd(out, in, "ATSP0");
                String first = sendElmCmd(out, in, "0100", 9000); // أول أمر يستغرق وقتًا (SEARCHING...)
                boolean carOn = first != null && first.replaceAll("\\s+", " ").toUpperCase().contains("41 00");
                emitObdState(carOn ? "connected" : "nocar", carOn ? "متصل" : "القطعة جاهزة · شغّل السيارة");
                emitInfo(z, sendElmCmd(out, in, "ATDP"));

                // اختبار ما تدعمه السيارة: الأمر المدمج للسرعة+RPM، وحساسات الوقود
                ObdCaps caps = new ObdCaps();
                boolean tested = false;
                if (carOn) { detectCaps(out, in, caps); tested = true; }

                dtcRequested = true; // أول فحص أعطال فور الاتصال
                long lastDtc = 0;
                int lastSpeed = 0;
                int misses = 0;
                int cycle = 0;
                while (obdRunning && obdThread == me && linkAlive()) {
                    JSONObject v = new JSONObject();
                    boolean got = false;

                    // الرقم «1» في آخر الأمر يقول للقطعة: ارجع بمجرد أول رد ولا تنتظر باقي الوحدات (أسرع بكثير)
                    if (caps.multi) {
                        int[] rs = parsePids(sendElmCmd(out, in, "010C0D1", 450), new int[]{0x0C, 0x0D}, new int[]{2, 1});
                        if (rs != null) { v.put("rpm", rs[0] / 4); v.put("speed", rs[1]); got = true; }
                    } else {
                        int spd = parseObdByte(sendElmCmd(out, in, "010D1", 400), "41 0D");
                        if (spd >= 0) { v.put("speed", spd); got = true; }

                        int rpm = parseObdTwoBytes(sendElmCmd(out, in, "010C1", 400), "41 0C");
                        if (rpm >= 0) { v.put("rpm", rpm / 4); got = true; }
                    }

                    // حساسات الاستهلاك: كل دورتين
                    if (got && cycle % 2 == 1) readFuel(out, in, caps, v, cycle);

                    // الحرارة والفولت يتغيران ببطء: نقرأهما مرة كل 10 دورات فقط
                    if (cycle % 10 == 0) {
                        int temp = parseObdByte(sendElmCmd(out, in, "01051"), "41 05");
                        if (temp >= 0) { v.put("coolant", temp - 40); got = true; }

                        String voltResp = sendElmCmd(out, in, "ATRV");
                        if (voltResp != null) {
                            Matcher m = Pattern.compile("(\\d+(?:\\.\\d+)?)\\s*V", Pattern.CASE_INSENSITIVE).matcher(voltResp);
                            if (m.find()) v.put("volt", Double.parseDouble(m.group(1)));
                        }
                    }
                    // عداد المسافات لا يتغير بسرعة: مرة كل 20 دورة
                    if (caps.odometer && cycle % 20 == 0) {
                        int[] odo = parsePids(sendElmCmd(out, in, "01A61", 600), new int[]{0xA6}, new int[]{4});
                        // القيمة 32 بت: parsePids يرجع int قد يكون سالبًا، فنحوّله لقيمة بدون إشارة
                        if (odo != null && odo[0] != 0) {
                            v.put("odometer", (odo[0] & 0xFFFFFFFFL) / 10.0);
                            got = true;
                        }
                    }
                    cycle++;

                    if (got && !tested) { // أول قراءة ناجحة بعد تشغيل السيارة
                        tested = true;
                        detectCaps(out, in, caps);
                    }
                    if (got) {
                        misses = 0;
                        if (!"connected".equals(obdState)) emitObdState("connected", "متصل");
                    } else if (++misses >= 3 && !"nocar".equals(obdState)) {
                        emitObdState("nocar", "القطعة جاهزة · شغّل السيارة");
                    }
                    if (v.has("speed")) lastSpeed = v.getInt("speed");
                    if (v.length() > 0) emitObdData(v);

                    // الأعطال: عند الطلب، وتلقائيًا كل دقيقة والسيارة واقفة (حتى لا تتقطع القراءة أثناء السير)
                    if (clearRequested) {
                        clearRequested = false;
                        doClearDtc(out, in);
                        dtcRequested = true;
                    }
                    long nowMs = System.currentTimeMillis();
                    if (dtcRequested || (nowMs - lastDtc > 60000 && lastSpeed == 0)) {
                        dtcRequested = false;
                        lastDtc = nowMs;
                        readDtc(out, in);
                    }
                    if (!got) Thread.sleep(300); // السيارة مطفأة: لا داعي للإلحاح
                }
                if (obdRunning && obdThread == me) emitObdState("lost", "انقطع الاتصال بقطعة OBD");
            } catch (InterruptedException ie) {
                break;
            } catch (Exception e) {
                if (obdRunning && obdThread == me) emitObdState("lost", "تعذر الاتصال بقطعة OBD");
            } finally {
                closeQuiet(sock);
                if (ble != null) ble.close();
                if (obdSocket == sock) obdSocket = null;
                if (obdBle == ble) obdBle = null;
            }
            try {
                if (obdRunning && obdThread == me) Thread.sleep(4000); // إعادة المحاولة تلقائيًا
            } catch (InterruptedException ie) {
                break;
            }
        }
    }

    private void emitObdData(JSONObject values) {
        try {
            JSONObject ev = new JSONObject();
            ev.put("t", "data");
            ev.put("v", values);   // الواجهة تتوقع كائنًا فيه المفاتيح: speed, rpm, coolant, volt
            evalJs("if(window.onObd) window.onObd(" + ev.toString() + ");");
        } catch (Exception ignored) {}
    }

    private String sendElmCmd(OutputStream out, InputStream in, String cmd) throws Exception {
        return sendElmCmd(out, in, cmd, 1500);
    }

    private String sendElmCmd(OutputStream out, InputStream in, String cmd, long timeoutMs) throws Exception {
        while (in.available() > 0) { if (in.read() < 0) break; } // نتخلص من بقايا ردود قديمة
        out.write((cmd + "\r").getBytes());
        out.flush();
        StringBuilder sb = new StringBuilder();
        long start = System.currentTimeMillis();
        while (System.currentTimeMillis() - start < timeoutMs) {
            if (in.available() > 0) {
                int c = in.read();
                if (c < 0 || c == '>') break;
                sb.append((char) c);
            } else {
                Thread.sleep(3);
            }
        }
        return sb.toString().trim();
    }

    /** رد الأمر المدمج 010C0D: «41 0C aa bb 0D cc» → {RPM, السرعة} أو null لو غير مدعوم. */
    private int[] parseRpmSpeed(String resp) {
        if (resp == null) return null;
        String[] t = resp.replaceAll("\\s+", " ").toUpperCase().trim().split(" ");
        for (int i = 0; i + 5 < t.length; i++) {
            if (t[i].equals("41") && t[i + 1].equals("0C") && t[i + 4].equals("0D")) {
                try {
                    int rpm = (Integer.parseInt(t[i + 2], 16) * 256 + Integer.parseInt(t[i + 3], 16)) / 4;
                    int sp = Integer.parseInt(t[i + 5], 16);
                    return new int[]{rpm, sp};
                } catch (Exception e) {
                    return null;
                }
            }
        }
        return null;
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
        dtcRequested = true; // تُنفَّذ في دورة القراءة التالية (نفس الخيط حتى لا تتداخل الأوامر)
    }

    @JavascriptInterface
    public void obdClearCodes() {
        clearRequested = true;
    }

    // ---------- أعطال السيارة (Mode 03 / 07 / 0A / 04) ----------
    private volatile boolean dtcRequested = false;
    private volatile boolean clearRequested = false;

    private static class ObdCaps {
        boolean multi, fuelRate, maf, map, iat, multiMapIat, fuelLevel, odometer;
    }

    private void emitInfo(String atz, String atdp) {
        try {
            JSONObject ev = new JSONObject();
            ev.put("t", "info");
            if (atz != null) {
                for (String ln : atz.split("[\\r\\n]+")) {
                    if (ln.toUpperCase().contains("ELM") || ln.toUpperCase().contains("OBD")) { ev.put("elm", ln.trim()); break; }
                }
            }
            if (atdp != null) {
                String p = atdp.replaceAll("[\\r\\n]+", " ").replaceFirst("(?i)^AUTO,?\\s*", "").trim();
                if (!p.isEmpty() && !p.contains("?")) ev.put("protocol", p);
            }
            evalJs("if(window.onObd) window.onObd(" + ev.toString() + ");");
        } catch (Exception ignored) {}
    }

    private void emitDtc(List<String> stored, List<String> pending, List<String> permanent, boolean mil, int count) {
        try {
            JSONObject ev = new JSONObject();
            ev.put("t", "dtc");
            ev.put("stored", new JSONArray(stored));
            ev.put("pending", new JSONArray(pending));
            ev.put("permanent", new JSONArray(permanent));
            ev.put("mil", mil);
            ev.put("count", count);
            evalJs("if(window.onObd) window.onObd(" + ev.toString() + ");");
        } catch (Exception ignored) {}
    }

    private void emitDtcFail(String msg) {
        try {
            JSONObject ev = new JSONObject();
            ev.put("t", "dtc");
            ev.put("failed", true);
            ev.put("msg", msg);
            evalJs("if(window.onObd) window.onObd(" + ev.toString() + ");");
        } catch (Exception ignored) {}
    }

    private static boolean isCanProtocol(String dpn) {
        if (dpn == null) return false;
        String s = dpn.replaceAll("[^0-9A-Ca-c]", "");
        if (s.isEmpty()) return false;
        char c = s.charAt(s.length() - 1);
        return c >= '6' && c <= '9'; // 6..9 = ISO 15765 (CAN)
    }

    private static String dtcString(int a, int b) {
        char[] letters = {'P', 'C', 'B', 'U'};
        return "" + letters[(a >> 6) & 3] + ((a >> 4) & 3) + Integer.toHexString(a & 0xF).toUpperCase() + String.format("%02X", b);
    }

    /** يفك رد وضع 03/07/0A. يرجع null إن لم يوجد رد صالح أصلًا، وقائمة (قد تكون فارغة) إن رجعت السيارة ردًا. */
    private static List<String> parseDtcResponse(String resp, String hdr, boolean can) {
        if (resp == null) return null;
        List<List<String>> msgs = new ArrayList<>();
        List<String> cur = null;
        for (String ln : resp.split("[\\r\\n]+")) {
            String l = ln.trim().toUpperCase();
            if (l.isEmpty() || l.contains("SEARCHING") || l.contains("NO DATA") || l.contains("UNABLE")
                    || l.contains("ERROR") || l.contains("STOPPED") || l.contains("BUS") || l.equals("?")) continue;
            boolean idx = l.matches("^[0-9A-F]:.*");
            char idxCh = idx ? l.charAt(0) : ' ';
            l = l.replaceAll("^[0-9A-F]:\\s*", "").trim();
            if (l.isEmpty() || l.matches("^[0-9A-F]{3}$")) continue; // سطر الطول في ردود CAN متعددة الإطارات
            List<String> tok = new ArrayList<>(Arrays.asList(l.split("\\s+")));
            if (idx && idxCh != '0') { if (cur != null) cur.addAll(tok); continue; }
            cur = tok;
            msgs.add(cur);
        }
        Set<String> codes = new LinkedHashSet<>();
        boolean found = false;
        for (List<String> m : msgs) {
            if (m.isEmpty() || !m.get(0).equals(hdr)) continue;
            found = true;
            int start = can ? 2 : 1; // في CAN البايت الثاني = عدد الرموز
            for (int i = start; i + 1 < m.size(); i += 2) {
                try {
                    int a = Integer.parseInt(m.get(i), 16), b = Integer.parseInt(m.get(i + 1), 16);
                    if (a == 0 && b == 0) continue;
                    codes.add(dtcString(a, b));
                } catch (Exception ignored) {}
            }
        }
        return found ? new ArrayList<>(codes) : null;
    }

    private void readDtc(OutputStream out, InputStream in) throws Exception {
        boolean can = isCanProtocol(sendElmCmd(out, in, "ATDPN"));
        int[] st = parsePids(sendElmCmd(out, in, "01011", 3000), new int[]{0x01}, new int[]{4});
        List<String> stored = parseDtcResponse(sendElmCmd(out, in, "03", 5000), "43", can);
        if (st == null && stored == null) {
            obdLog("فحص الأعطال: لا يوجد رد من كمبيوتر السيارة");
            emitDtcFail("تعذّرت قراءة الأعطال: لا رد من كمبيوتر السيارة. شغّل الكونتاكت (ON) وأعد الفحص.");
            return;
        }
        List<String> pending = parseDtcResponse(sendElmCmd(out, in, "07", 5000), "47", can);
        List<String> perm = can ? parseDtcResponse(sendElmCmd(out, in, "0A", 4000), "4A", true) : null;
        if (stored == null) stored = new ArrayList<>();
        if (pending == null) pending = new ArrayList<>();
        if (perm == null) perm = new ArrayList<>();
        int a = st != null ? (st[0] >> 24) & 0xFF : 0;
        boolean mil = (a & 0x80) != 0;
        int count = st != null ? (a & 0x7F) : stored.size();
        obdLog("فحص الأعطال: مخزّن " + stored.size() + " · معلّق " + pending.size() + " · لمبة " + (mil ? "مضاءة" : "مطفأة"));
        emitDtc(stored, pending, perm, mil, count);
    }

    private void doClearDtc(OutputStream out, InputStream in) throws Exception {
        String r = sendElmCmd(out, in, "04", 6000);
        boolean ok = false;
        if (r != null) {
            for (String t : r.replaceAll("\\s+", " ").toUpperCase().trim().split(" ")) if (t.equals("44")) ok = true;
        }
        obdLog("مسح الأعطال: " + (ok ? "تم" : "رفضتها السيارة"));
        try {
            JSONObject ev = new JSONObject();
            ev.put("t", "cleared");
            ev.put("ok", ok ? "1" : "0");
            evalJs("if(window.onObd) window.onObd(" + ev.toString() + ");");
        } catch (Exception ignored) {}
    }

    // ---------- حساسات الوقود وأوامر PID المتعددة ----------
    /** يفك رد «41 pid بايتات…» لعدة PID في رد واحد. يرجع القيم الخام (big-endian) أو null. */
    private static int[] parsePids(String resp, int[] pids, int[] lens) {
        if (resp == null) return null;
        try {
            String[] t = resp.replaceAll("\\s+", " ").toUpperCase().trim().split(" ");
            for (int i = 0; i < t.length; i++) {
                if (!t[i].equals("41")) continue;
                int pos = i + 1;
                int[] vals = new int[pids.length];
                boolean ok = true;
                for (int k = 0; k < pids.length; k++) {
                    if (pos + lens[k] > t.length - 1 || !t[pos].equals(String.format("%02X", pids[k]))) { ok = false; break; }
                    int val = 0;
                    for (int j = 1; j <= lens[k]; j++) val = val * 256 + Integer.parseInt(t[pos + j], 16);
                    vals[k] = val;
                    pos += 1 + lens[k];
                }
                if (ok) return vals;
            }
        } catch (Exception ignored) {}
        return null;
    }

    private void detectCaps(OutputStream out, InputStream in, ObdCaps c) throws Exception {
        c.multi = parsePids(sendElmCmd(out, in, "010C0D1"), new int[]{0x0C, 0x0D}, new int[]{2, 1}) != null;
        c.fuelLevel = parsePids(sendElmCmd(out, in, "012F1", 1000), new int[]{0x2F}, new int[]{1}) != null;
        // PID A6: عداد المسافات الإجمالي (0.1 كم لكل وحدة)
        c.odometer = parsePids(sendElmCmd(out, in, "01A61", 800), new int[]{0xA6}, new int[]{4}) != null;
        c.fuelRate = parsePids(sendElmCmd(out, in, "015E1"), new int[]{0x5E}, new int[]{2}) != null;
        if (!c.fuelRate) {
            c.maf = parsePids(sendElmCmd(out, in, "01101"), new int[]{0x10}, new int[]{2}) != null;
            if (!c.maf) {
                c.map = parsePids(sendElmCmd(out, in, "010B1"), new int[]{0x0B}, new int[]{1}) != null;
                if (c.map) {
                    c.iat = parsePids(sendElmCmd(out, in, "010F1"), new int[]{0x0F}, new int[]{1}) != null;
                    if (c.iat) c.multiMapIat = parsePids(sendElmCmd(out, in, "010B0F1"), new int[]{0x0B, 0x0F}, new int[]{1, 1}) != null;
                }
            }
        }
        obdLog("سرعة+RPM: " + (c.multi ? "أمر واحد" : "أمران")
                + " · مستوى الوقود (2F): " + (c.fuelLevel ? "مدعوم" : "غير مدعوم")
                + " · عداد المسافات (A6): " + (c.odometer ? "مدعوم" : "غير مدعوم")
                + " · الاستهلاك: " + (c.fuelRate ? "معدل مباشر" : c.maf ? "حساس الهواء MAF" : c.map ? "ضغط المنفذ MAP" + (c.iat ? "+حرارة الهواء" : "") : "غير مدعوم"));
    }

    private void readFuel(OutputStream out, InputStream in, ObdCaps c, JSONObject v, int cycle) throws Exception {
        // مستوى الوقود (PID 2F) يتغير ببطء: نقرأه كل 6 دورات فقط حتى لا يبطّئ RPM والسرعة
        if (c.fuelLevel && cycle % 6 == 1) {
            int[] fl = parsePids(sendElmCmd(out, in, "012F1", 600), new int[]{0x2F}, new int[]{1});
            if (fl != null && fl[0] >= 0 && fl[0] <= 255) {
                v.put("fuel", Math.round((fl[0] * 100.0 / 255.0) * 10.0) / 10.0);
            }
        }
        if (c.fuelRate) {
            int[] r = parsePids(sendElmCmd(out, in, "015E1"), new int[]{0x5E}, new int[]{2});
            if (r != null) v.put("fuelRate", r[0] / 20.0);
        } else if (c.maf) {
            int[] r = parsePids(sendElmCmd(out, in, "01101"), new int[]{0x10}, new int[]{2});
            if (r != null) v.put("maf", r[0] / 100.0);
        } else if (c.map) {
            if (c.multiMapIat) {
                int[] r = parsePids(sendElmCmd(out, in, "010B0F1"), new int[]{0x0B, 0x0F}, new int[]{1, 1});
                if (r != null) { v.put("map", r[0]); v.put("intake", r[1] - 40); }
            } else {
                int[] r = parsePids(sendElmCmd(out, in, "010B1"), new int[]{0x0B}, new int[]{1});
                if (r != null) v.put("map", r[0]);
                if (c.iat && cycle % 8 == 1) {
                    int[] t = parsePids(sendElmCmd(out, in, "010F1"), new int[]{0x0F}, new int[]{1});
                    if (t != null) v.put("intake", t[0] - 40);
                }
            }
        }
    }

    @JavascriptInterface
    public void obdDisconnect() {
        obdRunning = false;
        Thread t = obdThread;
        obdThread = null;
        if (t != null) t.interrupt();
        closeQuiet(obdSocket);
        obdSocket = null;
        BleSerial b = obdBle;
        obdBle = null;
        if (b != null) b.close();
        emitObdState("off", "");
    }

    public void destroy() {
        MediaNotificationListener.setListener(null);
        stopLocation();
        stopScan();
        obdDisconnect();
        if (tts != null) {
            tts.stop();
            tts.shutdown();
        }
    }
}
