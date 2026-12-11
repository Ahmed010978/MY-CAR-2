package com.example.carlauncher

import android.content.ComponentName
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.net.Uri
import android.service.notification.NotificationListenerService
import android.util.Base64
import org.json.JSONObject
import java.io.ByteArrayOutputStream

class MediaNotificationListener : NotificationListenerService() {

    private lateinit var mediaSessionManager: MediaSessionManager
    private var activeController: MediaController? = null

    companion object {
        var onMediaUpdate: ((String) -> Unit)? = null
        var lastMediaJson: String = """{"title":"لا يوجد تشغيل","artist":"في انتظار الاتصال","isPlaying":false,"albumArt":""}"""
    }

    private val sessionListener = MediaSessionManager.OnActiveSessionsChangedListener { controllers ->
        registerCallbackForControllers(controllers)
    }

    private val mediaCallback = object : MediaController.Callback() {
        override fun onMetadataChanged(metadata: MediaMetadata?) {
            sendMediaData(metadata, activeController?.playbackState)
        }

        override fun onPlaybackStateChanged(state: PlaybackState?) {
            sendMediaData(activeController?.metadata, state)
        }
    }

    override fun onListenerConnected() {
        super.onListenerConnected()
        mediaSessionManager = getSystemService(Context.MEDIA_SESSION_SERVICE) as MediaSessionManager
        val componentName = ComponentName(this, MediaNotificationListener::class.java)
        mediaSessionManager.addOnActiveSessionsChangedListener(sessionListener, componentName)
        registerCallbackForControllers(mediaSessionManager.getActiveSessions(componentName))
    }

    private fun registerCallbackForControllers(controllers: List<MediaController>?) {
        activeController?.unregisterCallback(mediaCallback)
        activeController = controllers?.firstOrNull()
        activeController?.let { controller ->
            controller.registerCallback(mediaCallback)
            sendMediaData(controller.metadata, controller.playbackState)
        }
    }

    private fun sendMediaData(metadata: MediaMetadata?, state: PlaybackState?) {
        val title = metadata?.getString(MediaMetadata.METADATA_KEY_TITLE) ?: "لا يوجد تشغيل"
        val artist = metadata?.getString(MediaMetadata.METADATA_KEY_ARTIST)
            ?: metadata?.getString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST)
            ?: ""
        val isPlaying = state?.state == PlaybackState.STATE_PLAYING
        val albumArtBase64 = extractAlbumArtBase64(metadata) ?: ""

        val json = JSONObject().apply {
            put("title", title)
            put("artist", artist)
            put("isPlaying", isPlaying)
            put("albumArt", albumArtBase64)
        }.toString()

        lastMediaJson = json
        onMediaUpdate?.invoke(json)
    }

    private fun extractAlbumArtBase64(metadata: MediaMetadata?): String? {
        if (metadata == null) return null

        // 1. استخراج الصورة المباشرة (Bitmap)
        var bitmap: Bitmap? = metadata.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART)
            ?: metadata.getBitmap(MediaMetadata.METADATA_KEY_ART)
            ?: metadata.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON)

        // 2. إذا لم تتوفر كـ Bitmap، محاولة قراءتها من مسار URI
        if (bitmap == null) {
            val uriString = metadata.getString(MediaMetadata.METADATA_KEY_ALBUM_ART_URI)
                ?: metadata.getString(MediaMetadata.METADATA_KEY_ART_URI)
                ?: metadata.getString(MediaMetadata.METADATA_KEY_DISPLAY_ICON_URI)

            if (!uriString.isNullOrEmpty()) {
                try {
                    contentResolver.openInputStream(Uri.parse(uriString))?.use { stream ->
                        bitmap = BitmapFactory.decodeStream(stream)
                    }
                } catch (_: Exception) {
                }
            }
        }

        // 3. تصغير وضغط الصورة لتسريع عرضها في WebView
        return bitmap?.let { bmp ->
            val scaled = Bitmap.createScaledBitmap(bmp, 300, 300, true)
            val outputStream = ByteArrayOutputStream()
            scaled.compress(Bitmap.CompressFormat.JPEG, 80, outputStream)
            val base64 = Base64.encodeToString(outputStream.toByteArray(), Base64.NO_WRAP)
            "data:image/jpeg;base64,$base64"
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        activeController?.unregisterCallback(mediaCallback)
        mediaSessionManager.removeOnActiveSessionsChangedListener(sessionListener)
    }
}
