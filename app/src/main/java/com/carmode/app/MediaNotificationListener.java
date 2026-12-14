package com.carmode.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.SystemClock;
import android.service.notification.NotificationListenerService;
import android.util.Base64;
import android.view.KeyEvent;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * يقرأ جلسة الوسائط النشطة (اسم الأغنية، الفنان، صورة الألبوم، حالة التشغيل) ويمرّرها إلى NativeBridge
 * الذي يرسلها بدوره إلى واجهة الويب (window.onNativeMedia). يحتاج المستخدم أن يمنح التطبيق «الوصول إلى الإشعارات».
 * (نسخة جافا من الملف القديم com.example.carlauncher.MediaNotificationListener.kt
 * لأن المشروع لا يحتوي على إضافة Kotlin ولذلك لم يكن الملف القديم يُترجم أصلًا.)
 */
public class MediaNotificationListener extends NotificationListenerService {

    public interface Listener {
        void onMediaUpdate(String json);
    }

    private static final String EMPTY_JSON =
            "{\"has\":false,\"title\":\"\",\"artist\":\"\",\"album\":\"\",\"isPlaying\":false,\"albumArt\":\"\",\"pkg\":\"\",\"app\":\"\"}";
    private static final int ART_MAX_SIDE = 480;
    private static final int ART_MAX_BYTES = 4 * 1024 * 1024;
    /** البحث عن غلاف الأغنية في الإنترنت (Deezer ثم iTunes) عندما لا يرسله المشغّل. اجعلها false لإيقافه. */
    private static final boolean ONLINE_ART_ENABLED = true;
    private static final Map<String, String> ONLINE_ART_CACHE = java.util.Collections.synchronizedMap(
            new LinkedHashMap<String, String>() {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, String> e) {
                    return size() > 20;
                }
            });

    private static volatile String lastMediaJson = EMPTY_JSON;
    private static volatile Listener listener;
    private static volatile MediaNotificationListener instance;

    private static final ExecutorService ART_EXECUTOR = Executors.newSingleThreadExecutor();

    private MediaSessionManager sessionManager;
    private ComponentName componentName;
    private volatile MediaController activeController;
    private final List<MediaController> controllers = new ArrayList<>();
    private final AtomicInteger seq = new AtomicInteger();
    private final Map<String, String> appLabels = new HashMap<>();

    // آخر أغنية حُسبت صورتها (لا نعيد الترميز عند كل تغيّر في حالة التشغيل)
    private String artKey = "";
    private String artData = "";

    // ---------- واجهة ثابتة يستعملها NativeBridge ----------

    public static String getLastMediaJson() {
        return lastMediaJson;
    }

    public static void setListener(Listener l) {
        listener = l;
    }

    /** يرسل أمر تشغيل للمشغّل الحالي. يرجع false إن لم توجد جلسة فعّالة (فيُستعمل زر الوسائط العام بدلها). */
    public static boolean sendTransport(String cmd) {
        MediaNotificationListener svc = instance;
        MediaController c = svc != null ? svc.activeController : null;
        if (c == null || cmd == null) return false;
        try {
            MediaController.TransportControls t = c.getTransportControls();
            switch (cmd) {
                case "next":
                    t.skipToNext();
                    return true;
                case "prev":
                    t.skipToPrevious();
                    return true;
                case "pause":
                    t.pause();
                    return true;
                case "play":
                    t.play();
                    return true;
                case "toggle": {
                    PlaybackState s = c.getPlaybackState();
                    int st = s == null ? PlaybackState.STATE_NONE : s.getState();
                    if (st == PlaybackState.STATE_PLAYING || st == PlaybackState.STATE_BUFFERING) {
                        t.pause();
                    } else if (st == PlaybackState.STATE_PAUSED || st == PlaybackState.STATE_STOPPED) {
                        t.play();
                    } else {
                        // جلسات البلوتوث (خصوصًا من آيفون) كثيرًا لا تُبلغ بحالة التشغيل فتكون الحالة NONE:
                        // نرسل زر «تشغيل/إيقاف» الحقيقي بدل تخمين play أو pause (الخطأ في التخمين يجعل الزر «لا يعمل»)
                        long now = SystemClock.uptimeMillis();
                        c.dispatchMediaButtonEvent(new KeyEvent(now, now, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, 0));
                        c.dispatchMediaButtonEvent(new KeyEvent(now, now, KeyEvent.ACTION_UP, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, 0));
                    }
                    return true;
                }
                default:
                    return false;
            }
        } catch (Exception e) {
            return false;
        }
    }

    // ---------- دورة حياة الخدمة ----------

    private final MediaSessionManager.OnActiveSessionsChangedListener sessionsListener =
            this::attach;

    private final MediaController.Callback mediaCallback = new MediaController.Callback() {
        @Override
        public void onMetadataChanged(MediaMetadata metadata) {
            reselect();
        }

        @Override
        public void onPlaybackStateChanged(PlaybackState state) {
            reselect();
        }

        @Override
        public void onSessionDestroyed() {
            reselect();
        }
    };

    @Override
    public void onListenerConnected() {
        super.onListenerConnected();
        instance = this;
        try {
            sessionManager = (MediaSessionManager) getSystemService(Context.MEDIA_SESSION_SERVICE);
            componentName = new ComponentName(this, MediaNotificationListener.class);
            sessionManager.addOnActiveSessionsChangedListener(sessionsListener, componentName);
            attach(sessionManager.getActiveSessions(componentName));
        } catch (SecurityException e) {
            publish(EMPTY_JSON);
        }
    }

    @Override
    public void onListenerDisconnected() {
        super.onListenerDisconnected();
        release();
        publish(EMPTY_JSON);
        try {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.N) {
                NotificationListenerService.requestRebind(new ComponentName(this, MediaNotificationListener.class));
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onDestroy() {
        release();
        super.onDestroy();
    }

    private void release() {
        if (instance == this) instance = null;
        for (MediaController c : controllers) {
            try {
                c.unregisterCallback(mediaCallback);
            } catch (Exception ignored) {
            }
        }
        controllers.clear();
        activeController = null;
        try {
            if (sessionManager != null) sessionManager.removeOnActiveSessionsChangedListener(sessionsListener);
        } catch (Exception ignored) {
        }
    }

    // ---------- اختيار الجلسة ونشر البيانات ----------

    private void attach(List<MediaController> list) {
        for (MediaController c : controllers) {
            try {
                c.unregisterCallback(mediaCallback);
            } catch (Exception ignored) {
            }
        }
        controllers.clear();
        if (list != null) {
            for (MediaController c : list) {
                try {
                    c.registerCallback(mediaCallback);
                    controllers.add(c);
                } catch (Exception ignored) {
                }
            }
        }
        reselect();
    }

    /** الأولوية للجلسة التي تعمل الآن، ثم الجلسة السابقة إن بقيت، ثم أول جلسة فيها عنوان أغنية، وإلا أول جلسة. */
    private MediaController choose() {
        MediaController first = null, withTitle = null, previous = null;
        for (MediaController c : controllers) {
            if (first == null) first = c;
            PlaybackState s = c.getPlaybackState();
            if (s != null && s.getState() == PlaybackState.STATE_PLAYING) return c;
            if (c == activeController) previous = c;
            if (withTitle == null) {
                MediaMetadata md = c.getMetadata();
                if (md != null && !firstNonEmpty(md, MediaMetadata.METADATA_KEY_TITLE, MediaMetadata.METADATA_KEY_DISPLAY_TITLE).isEmpty()) {
                    withTitle = c;
                }
            }
        }
        if (previous != null) return previous;
        return withTitle != null ? withTitle : first;
    }

    private void reselect() {
        MediaController c = choose();
        activeController = c;
        if (c == null) {
            seq.incrementAndGet();
            artKey = "";
            artData = "";
            publish(EMPTY_JSON);
            return;
        }

        MediaMetadata md = c.getMetadata();
        PlaybackState st = c.getPlaybackState();
        final String pkg = c.getPackageName() == null ? "" : c.getPackageName();
        final String title = firstNonEmpty(md, MediaMetadata.METADATA_KEY_TITLE, MediaMetadata.METADATA_KEY_DISPLAY_TITLE);
        final String artist = firstNonEmpty(md, MediaMetadata.METADATA_KEY_ARTIST, MediaMetadata.METADATA_KEY_ALBUM_ARTIST,
                MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE, MediaMetadata.METADATA_KEY_AUTHOR);
        final String album = firstNonEmpty(md, MediaMetadata.METADATA_KEY_ALBUM);
        final boolean playing = st != null && (st.getState() == PlaybackState.STATE_PLAYING
                || st.getState() == PlaybackState.STATE_BUFFERING);
        final boolean has = !title.isEmpty() || !artist.isEmpty();

        final Bitmap direct = md == null ? null : firstBitmap(md);
        final String uri = md == null ? "" : firstNonEmpty(md, MediaMetadata.METADATA_KEY_ALBUM_ART_URI,
                MediaMetadata.METADATA_KEY_ART_URI, MediaMetadata.METADATA_KEY_DISPLAY_ICON_URI);
        final String key = pkg + "|" + title + "|" + artist + "|" + album + "|" + uri + "|"
                + (direct != null ? System.identityHashCode(direct) : 0);
        final String app = appLabel(pkg);

        if (key.equals(artKey)) {
            publish(buildJson(has, title, artist, album, playing, artData, pkg, app));
            return;
        }

        // نرسل النص فورًا بلا صورة، ثم الصورة حين تجهز (الترميز خارج الخيط الرئيسي)
        final int my = seq.incrementAndGet();
        artKey = key;
        artData = "";
        publish(buildJson(has, title, artist, album, playing, "", pkg, app));
        // بلوتوث الآيفون لا يرسل غلاف الأغنية أصلًا: نبحث عنه في الإنترنت بالاسم (إن وُجد اتصال)
        final boolean canLookup = ONLINE_ART_ENABLED && has && !title.isEmpty();
        if (direct == null && uri.isEmpty() && !canLookup) return;

        ART_EXECUTOR.execute(() -> {
            String art = "";
            try {
                Bitmap bmp = direct != null ? direct : (uri.isEmpty() ? null : loadFromUri(uri));
                if (bmp != null) art = encode(bmp, bmp != direct);
                if (art.isEmpty() && canLookup && my == seq.get()) art = onlineArt(title, artist);
            } catch (Throwable ignored) {
            }
            if (my != seq.get() || art.isEmpty()) return;
            artData = art;
            // الحالة قد تغيّرت أثناء الترميز: نقرأها من جديد
            boolean nowPlaying = playing;
            MediaController cur = activeController;
            if (cur != null) {
                PlaybackState s2 = cur.getPlaybackState();
                nowPlaying = s2 != null && (s2.getState() == PlaybackState.STATE_PLAYING
                        || s2.getState() == PlaybackState.STATE_BUFFERING);
            }
            publish(buildJson(has, title, artist, album, nowPlaying, art, pkg, app));
        });
    }

    private void publish(String json) {
        lastMediaJson = json;
        Listener l = listener;
        if (l != null) l.onMediaUpdate(json);
    }

    private static String buildJson(boolean has, String title, String artist, String album,
                                    boolean playing, String art, String pkg, String app) {
        try {
            JSONObject o = new JSONObject();
            o.put("has", has);
            o.put("title", title);
            o.put("artist", artist);
            o.put("album", album);
            o.put("isPlaying", playing);
            o.put("albumArt", art);
            o.put("pkg", pkg);
            o.put("app", app);
            return o.toString();
        } catch (Exception e) {
            return EMPTY_JSON;
        }
    }

    // ---------- البحث عن غلاف الأغنية في الإنترنت ----------

    private static final Pattern NOISE = Pattern.compile(
            "official\\s*(music\\s*)?(video|audio|lyric\\s*video)|lyric\\s*video|music\\s*video|video\\s*clip|lyrics?|official|"
                    + "\\bhd\\b|\\b4k\\b|\\baudio\\b|فيديو\\s*كليب|كليب|الرسمي|رسمي|بالكلمات|كلمات",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    /** ينظّف عنوان يوتيوب: يشيل «Official Music Video» والأقواس والفواصل. */
    static String cleanTitle(String s) {
        if (s == null) return "";
        String t = NOISE.matcher(s).replaceAll(" ");
        t = t.replaceAll("[()\\[\\]{}\\-–—ـ|:/•·\"“”]", " ");
        return t.replaceAll("\\s+", " ").trim();
    }

    private static List<String> artQueries(String title, String artist) {
        List<String> qs = new ArrayList<>();
        String ct = cleanTitle(title);
        String ca = cleanTitle(artist);
        if (ct.isEmpty()) return qs;
        String full = (!ca.isEmpty() && !ct.toLowerCase().contains(ca.toLowerCase())) ? ca + " " + ct : ct;
        qs.add(full);
        String latin = ct.replaceAll("[^A-Za-z0-9' ]", " ").replaceAll("\\s+", " ").trim();
        String arabic = ct.replaceAll("[^\\u0600-\\u06FF ]", " ").replaceAll("\\s+", " ").trim();
        if (latin.length() >= 3 && !qs.contains(latin)) qs.add(latin);
        if (arabic.length() >= 3 && !qs.contains(arabic)) qs.add(arabic);
        List<String> out = new ArrayList<>();
        for (String q : qs) out.add(q.length() > 100 ? q.substring(0, 100) : q);
        return out;
    }

    /** نتيجة البحث لازم تشارك الاستعلام كلمة واحدة على الأقل، حتى لا نعرض غلاف أغنية أخرى. */
    private static boolean plausible(String query, String resTitle, String resArtist) {
        String hay = ((resTitle == null ? "" : resTitle) + " " + (resArtist == null ? "" : resArtist)).toLowerCase();
        for (String tok : query.toLowerCase().split(" ")) {
            if (tok.length() >= 3 && hay.contains(tok)) return true;
        }
        return false;
    }

    private static String httpGetText(String url) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(3000);
            conn.setReadTimeout(4000);
            conn.setRequestProperty("User-Agent", "CarLauncher/1.0");
            try (InputStream in = conn.getInputStream()) {
                byte[] data = readLimited(in);
                return data == null ? "" : new String(data, "UTF-8");
            }
        } catch (Exception e) {
            return "";
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String deezerCover(String q) {
        try {
            String body = httpGetText("https://api.deezer.com/search?limit=5&q=" + URLEncoder.encode(q, "UTF-8"));
            if (body.isEmpty()) return "";
            JSONArray arr = new JSONObject(body).optJSONArray("data");
            if (arr == null) return "";
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                JSONObject al = o.optJSONObject("album");
                JSONObject ar = o.optJSONObject("artist");
                if (al == null) continue;
                if (!plausible(q, o.optString("title"), ar == null ? "" : ar.optString("name"))) continue;
                String url = al.optString("cover_big", "");
                if (url.isEmpty()) url = al.optString("cover_medium", "");
                if (!url.isEmpty()) return url;
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    private static String itunesCover(String q) {
        try {
            String body = httpGetText("https://itunes.apple.com/search?media=music&entity=song&limit=5&country=eg&term="
                    + URLEncoder.encode(q, "UTF-8"));
            if (body.isEmpty()) return "";
            JSONArray arr = new JSONObject(body).optJSONArray("results");
            if (arr == null) return "";
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                if (!plausible(q, o.optString("trackName"), o.optString("artistName"))) continue;
                String url = o.optString("artworkUrl100", "");
                if (!url.isEmpty()) return url.replace("100x100", "600x600");
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    private Bitmap loadHttpBitmap(String url) {
        return loadFromUri(url);
    }

    private String onlineArt(String title, String artist) {
        for (String q : artQueries(title, artist)) {
            String cached = ONLINE_ART_CACHE.get(q);
            if (cached != null) return cached;
            String url = deezerCover(q);
            if (url.isEmpty()) url = itunesCover(q);
            if (url.isEmpty()) continue;
            Bitmap b = loadHttpBitmap(url);
            if (b == null) continue;
            String art = encode(b, true);
            if (!art.isEmpty()) {
                ONLINE_ART_CACHE.put(q, art);
                return art;
            }
        }
        return "";
    }

    // ---------- أدوات مساعدة ----------

    private static String firstNonEmpty(MediaMetadata md, String... keys) {
        if (md == null) return "";
        for (String k : keys) {
            String v = md.getString(k);
            if (v != null && !v.trim().isEmpty()) return v.trim();
        }
        return "";
    }

    private static Bitmap firstBitmap(MediaMetadata md) {
        Bitmap b = md.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART);
        if (b == null) b = md.getBitmap(MediaMetadata.METADATA_KEY_ART);
        if (b == null) b = md.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON);
        return b;
    }

    private String appLabel(String pkg) {
        if (pkg == null || pkg.isEmpty()) return "";
        String cached = appLabels.get(pkg);
        if (cached != null) return cached;
        String label = "";
        try {
            PackageManager pm = getPackageManager();
            label = String.valueOf(pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)));
        } catch (Exception ignored) {
        }
        appLabels.put(pkg, label);
        return label;
    }

    private Bitmap loadFromUri(String uriString) {
        if (uriString == null || uriString.isEmpty()) return null;
        try {
            Uri uri = Uri.parse(uriString);
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
            byte[] data;
            if (scheme.equals("http") || scheme.equals("https")) {
                HttpURLConnection conn = (HttpURLConnection) new URL(uriString).openConnection();
                conn.setConnectTimeout(3000);
                conn.setReadTimeout(4000);
                try (InputStream in = conn.getInputStream()) {
                    data = readLimited(in);
                } finally {
                    conn.disconnect();
                }
            } else {
                try (InputStream in = getContentResolver().openInputStream(uri)) {
                    if (in == null) return null;
                    data = readLimited(in);
                }
            }
            if (data == null || data.length == 0) return null;
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(data, 0, data.length, bounds);
            int side = Math.max(bounds.outWidth, bounds.outHeight);
            int sample = 1;
            while (side / (sample * 2) >= ART_MAX_SIDE) sample *= 2;
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            return BitmapFactory.decodeByteArray(data, 0, data.length, opts);
        } catch (Exception e) {
            return null;
        }
    }

    private static byte[] readLimited(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16 * 1024];
        int n, total = 0;
        while ((n = in.read(buf)) > 0) {
            total += n;
            if (total > ART_MAX_BYTES) return null;
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    /** يصغّر الصورة مع الحفاظ على النسبة ويحوّلها إلى data URI بصيغة JPEG. */
    private static String encode(Bitmap src, boolean ownsSource) {
        int w = src.getWidth(), h = src.getHeight();
        if (w <= 0 || h <= 0) return "";
        float scale = Math.min(1f, (float) ART_MAX_SIDE / Math.max(w, h));
        Bitmap b = src;
        boolean scaled = false;
        if (scale < 1f) {
            b = Bitmap.createScaledBitmap(src, Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)), true);
            scaled = b != src;
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        b.compress(Bitmap.CompressFormat.JPEG, 85, out);
        if (scaled) b.recycle();
        if (ownsSource) src.recycle();
        return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    }
}
