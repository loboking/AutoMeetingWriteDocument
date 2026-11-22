package com.doubledsoft.meeting_docs

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.MediaRecorder
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// 녹음은 전부 이 포그라운드 서비스가 한다. 화면이 꺼지거나 앱 화면(Flutter)이 죽어도 계속된다.
// 데이터 보호:
// - AAC ADTS(.aac)는 프레임 단위 스트림이라 중간에 끊겨도 그때까지 읽힌다. 조각을 이어 붙이기만 하면 하나의 파일.
// - 서비스가 강제 종료 후 재시작되면 새 조각으로 이어 녹음한다(시스템이 막으면 조각은 남고, 앱 실행 시 recover로 합친다).
class RecordingService : Service() {
    companion object {
        @Volatile var state = "idle" // idle | recording | paused
        @Volatile var lastFile: String? = null
        @Volatile var lastError: String? = null
        private var accumulatedMs = 0L
        private var resumedAt = 0L

        fun elapsedMs(): Long = accumulatedMs + if (state == "recording") SystemClock.elapsedRealtime() - resumedAt else 0L

        fun recordingsDir(ctx: Context) = File(ctx.filesDir, "recordings").apply { mkdirs() }
        private fun prefs(ctx: Context) = ctx.getSharedPreferences("recording", Context.MODE_PRIVATE)

        // 서비스가 끝나지 못하고 남긴 조각 세션을 하나의 파일로 합친다. 합친 파일 경로 목록.
        fun recover(ctx: Context): List<String> {
            if (state != "idle") return emptyList()
            prefs(ctx).edit().remove("session").apply()
            return recordingsDir(ctx).listFiles { f -> f.isDirectory && f.name.startsWith("session_") }
                ?.mapNotNull { finalize(ctx, it) } ?: emptyList()
        }

        private fun finalize(ctx: Context, dir: File): String? {
            val parts = dir.listFiles { f -> f.name.endsWith(".aac") && f.length() > 0 }?.sortedBy { it.name } ?: emptyList()
            if (parts.isEmpty()) { dir.deleteRecursively(); return null }
            val out = File(recordingsDir(ctx), "회의_${dir.name.removePrefix("session_")}.aac")
            out.outputStream().use { o -> parts.forEach { p -> p.inputStream().use { it.copyTo(o) } } }
            dir.deleteRecursively()
            return out.absolutePath
        }
    }

    private var recorder: MediaRecorder? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var sessionDir: File? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action ?: "restart") {
            "start" -> if (state == "idle") {
                val name = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.KOREA).format(Date())
                sessionDir = File(recordingsDir(this), "session_$name").apply { mkdirs() }
                prefs(this).edit().putString("session", sessionDir!!.absolutePath).apply()
                accumulatedMs = 0L
                lastFile = null
                lastError = null
                if (goForeground()) startPart()
            }
            "pause" -> if (state == "recording") {
                runCatching { recorder?.pause() }
                accumulatedMs = elapsedMs()
                state = "paused"
            }
            "resume" -> if (state == "paused") {
                runCatching { recorder?.resume() }
                resumedAt = SystemClock.elapsedRealtime()
                state = "recording"
            }
            "stop" -> { stopAll(); return START_NOT_STICKY }
            "restart" -> {
                // 시스템이 서비스를 재시작한 경우: 진행 중이던 세션에 새 조각으로 이어서 녹음
                val path = prefs(this).getString("session", null)
                if (path == null || !File(path).isDirectory) { stopSelf(); return START_NOT_STICKY }
                sessionDir = File(path)
                if (goForeground()) startPart()
            }
        }
        return START_STICKY
    }

    private fun goForeground(): Boolean = try {
        val nm = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) {
            // 보통 중요도: 상태 표시줄 아이콘과 알림이 보이게. 소리·진동은 없음.
            nm.createNotificationChannel(
                NotificationChannel("recording_active", "녹음 중", NotificationManager.IMPORTANCE_DEFAULT).apply {
                    setSound(null, null)
                    enableVibration(false)
                    setShowBadge(false)
                },
            )
        }
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        @Suppress("DEPRECATION")
        val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, "recording_active") else Notification.Builder(this)
        val n: Notification = b.setContentTitle("회의 녹음 중")
            .setContentText("화면이 꺼져도 녹음이 계속됩니다. 눌러서 앱으로 돌아가기")
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentIntent(open)
            .setOngoing(true)
            .setCategory(Notification.CATEGORY_SERVICE)
            .setWhen(System.currentTimeMillis() - elapsedMs())
            .setUsesChronometer(true) // 알림에 녹음 경과 시간 표시
            .apply { if (Build.VERSION.SDK_INT >= 31) setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE) }
            .build()
        if (Build.VERSION.SDK_INT >= 30) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE) else startForeground(1, n)
        if (wakeLock == null) {
            wakeLock = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "meeting_docs:recording").apply { acquire() }
        }
        true
    } catch (e: Exception) {
        // 백그라운드 재시작에서 마이크 서비스가 막힌 경우 등. 조각은 남아 있고 앱 실행 시 recover로 합친다.
        lastError = e.toString()
        state = "idle"
        stopSelf()
        false
    }

    private fun startPart() {
        val dir = sessionDir ?: return
        val n = (dir.listFiles()?.size ?: 0) + 1
        val file = File(dir, "part_%04d.aac".format(n))
        try {
            @Suppress("DEPRECATION")
            val r = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(this) else MediaRecorder()
            r.setAudioSource(MediaRecorder.AudioSource.MIC)
            r.setOutputFormat(MediaRecorder.OutputFormat.AAC_ADTS)
            r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            r.setAudioChannels(1)
            r.setAudioSamplingRate(16000)
            r.setAudioEncodingBitRate(32000)
            r.setOutputFile(file.absolutePath)
            r.setOnErrorListener { _, what, extra -> lastError = "recorder error $what/$extra"; rotatePart() }
            r.prepare()
            r.start()
            recorder = r
            resumedAt = SystemClock.elapsedRealtime()
            state = "recording"
        } catch (e: Exception) {
            lastError = e.toString()
            stopAll()
        }
    }

    // 녹음기 오류 시 지금 조각을 닫고 새 조각으로 계속
    private fun rotatePart() {
        runCatching { recorder?.stop() }
        runCatching { recorder?.release() }
        recorder = null
        startPart()
    }

    private fun stopAll() {
        if (state == "recording") accumulatedMs = elapsedMs()
        runCatching { recorder?.stop() }
        runCatching { recorder?.release() }
        recorder = null
        state = "idle"
        prefs(this).edit().remove("session").apply()
        sessionDir?.let { lastFile = finalize(this, it) }
        sessionDir = null
        wakeLock?.takeIf { it.isHeld }?.release()
        wakeLock = null
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE) else @Suppress("DEPRECATION") stopForeground(true)
        stopSelf()
    }

    override fun onDestroy() {
        // 시스템이 서비스를 내릴 때: 지금 조각을 정상 종료(세션 정보는 남겨 재시작·recover가 이어받게)
        if (recorder != null) {
            runCatching { recorder?.stop() }
            runCatching { recorder?.release() }
            recorder = null
            state = "idle"
        }
        wakeLock?.takeIf { it.isHeld }?.release()
        super.onDestroy()
    }
}
