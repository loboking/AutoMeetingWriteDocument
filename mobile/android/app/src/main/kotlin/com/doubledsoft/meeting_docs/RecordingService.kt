package com.doubledsoft.meeting_docs

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaMuxer
import android.media.MediaRecorder
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import java.io.File
import java.nio.ByteBuffer
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// 녹음은 전부 이 포그라운드 서비스가 한다. 화면이 꺼지거나 앱 화면(Flutter)이 죽어도 계속된다.
// 데이터 보호:
// - AAC ADTS(.aac)는 프레임 단위 스트림이라 중간에 끊겨도 그때까지 읽힌다. 조각을 이어 붙이기만 하면 하나의 파일.
// - 서비스가 강제 종료 후 재시작되면 새 조각으로 이어 녹음한다(시스템이 막으면 조각은 남고, 앱 실행 시 recover로 합친다).
class RecordingService : Service() {
    companion object {
        @Volatile var state = "idle" // idle | recording | paused | saving
        @Volatile var lastFile: String? = null
        @Volatile var lastError: String? = null
        private var accumulatedMs = 0L
        private var resumedAt = 0L

        fun elapsedMs(): Long = accumulatedMs + if (state == "recording") SystemClock.elapsedRealtime() - resumedAt else 0L

        fun recordingsDir(ctx: Context) = File(ctx.filesDir, "recordings").apply { mkdirs() }
        private fun prefs(ctx: Context) = ctx.getSharedPreferences("recording", Context.MODE_PRIVATE)

        // 사용자 옵션(앱 설정 화면에서 켜고 끔)
        fun settings(ctx: Context) = ctx.getSharedPreferences("settings", Context.MODE_PRIVATE)
        fun notifControls(ctx: Context) = settings(ctx).getBoolean("notif_controls", true) // 알림에 일시정지·정지 버튼
        fun doneNotify(ctx: Context) = settings(ctx).getBoolean("done_notify", true) // 알림·위젯에서 끝냈을 때 저장 완료 알림

        // 위젯·알림 버튼이 보내는 서비스 명령
        fun command(ctx: Context, action: String): PendingIntent = PendingIntent.getService(
            ctx, action.hashCode(), Intent(ctx, RecordingService::class.java).setAction(action),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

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
            val base = "회의_${dir.name.removePrefix("session_")}"
            val aac = File(recordingsDir(ctx), "$base.aac")
            aac.outputStream().use { o -> parts.forEach { p -> p.inputStream().use { it.copyTo(o) } } }
            dir.deleteRecursively()
            // 전사 서버(OpenAI)는 .aac(ADTS)를 받지 않는다 → .m4a로 감싼다(재인코딩 없음). 실패하면 .aac를 그대로 남긴다.
            val m4a = File(recordingsDir(ctx), "$base.m4a")
            if (!toM4a(aac, m4a)) { m4a.delete(); return aac.absolutePath }
            aac.delete()
            return m4a.absolutePath
        }

        fun toM4a(src: File, dst: File): Boolean = runCatching {
            val ex = MediaExtractor()
            val mux = MediaMuxer(dst.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            try {
                ex.setDataSource(src.absolutePath)
                ex.selectTrack(0)
                val track = mux.addTrack(ex.getTrackFormat(0))
                mux.start()
                val buf = ByteBuffer.allocate(1 shl 16)
                val info = MediaCodec.BufferInfo()
                var samples = 0
                while (true) {
                    val size = ex.readSampleData(buf, 0)
                    if (size < 0) break
                    info.set(0, size, ex.sampleTime, MediaCodec.BUFFER_FLAG_KEY_FRAME)
                    mux.writeSampleData(track, buf, info)
                    samples++
                    ex.advance()
                }
                mux.stop()
                samples > 0 && dst.length() > 0
            } finally {
                runCatching { mux.release() }
                ex.release()
            }
        }.getOrDefault(false)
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
                refresh()
            }
            "resume" -> if (state == "paused") {
                runCatching { recorder?.resume() }
                resumedAt = SystemClock.elapsedRealtime()
                state = "recording"
                refresh()
            }
            // fromApp: 앱 화면에서 끝내면 앱이 바로 업로드로 넘기므로 완료 알림을 띄우지 않는다
            "stop" -> { if (state != "saving") stopAll(intent?.getBooleanExtra("fromApp", false) == true); return START_NOT_STICKY }
            "restart" -> {
                // 시스템이 서비스를 재시작한 경우: 진행 중이던 세션에 새 조각으로 이어서 녹음
                val path = prefs(this).getString("session", null)
                if (path == null || !File(path).isDirectory) { stopSelf(); return START_NOT_STICKY }
                sessionDir = File(path)
                // 프로세스가 죽어 경과 시간을 잃었으므로 남은 조각 크기로 추정(32kbps, 일시정지 시간은 빠짐)
                accumulatedMs = (sessionDir!!.listFiles()?.sumOf { it.length() } ?: 0L) * 8 / 32
                if (goForeground()) startPart()
            }
        }
        return START_STICKY
    }

    private fun channels() {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = getSystemService(NotificationManager::class.java)
        // 보통 중요도: 상태 표시줄 아이콘과 알림이 보이게. 소리·진동은 없음.
        nm.createNotificationChannel(
            NotificationChannel("recording_active", "녹음 중", NotificationManager.IMPORTANCE_DEFAULT).apply {
                setSound(null, null)
                enableVibration(false)
                setShowBadge(false)
            },
        )
        nm.createNotificationChannel(NotificationChannel("recording_done", "녹음 저장 완료", NotificationManager.IMPORTANCE_DEFAULT))
    }

    // 녹음 중 알림: 녹음 중이면 경과 시간이 흐르고, 일시정지면 멈춘 시간 표시. 옵션이 켜져 있으면 일시정지/계속·정지 버튼.
    private fun buildNotification(): Notification {
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val paused = state == "paused"
        @Suppress("DEPRECATION")
        val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, "recording_active") else Notification.Builder(this)
        b.setContentTitle(if (paused) "회의 녹음 일시정지됨" else "회의 녹음 중")
            .setContentText(if (paused) "${clockText(elapsedMs())}에서 멈춤 · 계속을 누르면 이어서 녹음" else "화면이 꺼져도 녹음이 계속됩니다. 눌러서 앱으로 돌아가기")
            .setSmallIcon(if (paused) android.R.drawable.ic_media_pause else android.R.drawable.ic_btn_speak_now)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(Notification.CATEGORY_SERVICE)
            .setShowWhen(!paused)
            .setWhen(System.currentTimeMillis() - elapsedMs())
            .setUsesChronometer(!paused)
        if (notifControls(this)) {
            @Suppress("DEPRECATION")
            b.addAction(
                if (paused) android.R.drawable.ic_media_play else android.R.drawable.ic_media_pause,
                if (paused) "계속" else "일시정지",
                command(this, if (paused) "resume" else "pause"),
            )
            @Suppress("DEPRECATION")
            b.addAction(android.R.drawable.ic_menu_save, "정지·저장", command(this, "stop"))
        }
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        return b.build()
    }

    private fun clockText(ms: Long): String {
        val s = ms / 1000
        return "%02d:%02d:%02d".format(s / 3600, s / 60 % 60, s % 60)
    }

    // 상태가 바뀌면 알림과 위젯을 다시 그린다
    private fun refresh() {
        if (state == "recording" || state == "paused") getSystemService(NotificationManager::class.java).notify(1, buildNotification())
        RecordingWidget.update(this)
    }

    private fun goForeground(): Boolean = try {
        channels()
        val n = buildNotification()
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
            refresh()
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

    private fun stopAll(fromApp: Boolean = true) {
        if (state == "recording") accumulatedMs = elapsedMs()
        runCatching { recorder?.stop() }
        runCatching { recorder?.release() }
        recorder = null
        prefs(this).edit().remove("session").apply()
        val dir = sessionDir
        sessionDir = null
        // 6시간 녹음(약 90MB)도 합치고 감싸는 동안 화면이 멈추지 않게 따로 처리. 끝나면 idle + lastFile.
        state = "saving"
        RecordingWidget.update(this)
        Thread {
            val file = dir?.let { finalize(this, it) }
            android.os.Handler(mainLooper).post {
                lastFile = file
                state = "idle"
                RecordingWidget.update(this)
                if (!fromApp && file != null && doneNotify(this)) notifyDone(file)
                wakeLock?.takeIf { it.isHeld }?.release()
                wakeLock = null
                if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE) else @Suppress("DEPRECATION") stopForeground(true)
                stopSelf()
            }
        }.start()
    }

    // 알림·위젯에서 끝냈을 때: 저장 완료 알림. 누르면 앱이 열리고 웹 파일 업로드로 넘긴다.
    private fun notifyDone(file: String) {
        val open = PendingIntent.getActivity(
            this, 2,
            Intent(this, MainActivity::class.java).setAction("upload").putExtra("file", file)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        @Suppress("DEPRECATION")
        val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, "recording_done") else Notification.Builder(this)
        val n = b.setContentTitle("녹음을 저장했습니다 (${clockText(accumulatedMs)})")
            .setContentText("눌러서 회의록으로 올리기")
            .setSmallIcon(android.R.drawable.ic_menu_save)
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        getSystemService(NotificationManager::class.java).notify(2, n)
    }

    override fun onDestroy() {
        // 시스템이 서비스를 내릴 때: 지금 조각을 정상 종료(세션 정보는 남겨 재시작·recover가 이어받게)
        if (recorder != null) {
            runCatching { recorder?.stop() }
            runCatching { recorder?.release() }
            recorder = null
            state = "idle"
        }
        RecordingWidget.update(this)
        wakeLock?.takeIf { it.isHeld }?.release()
        super.onDestroy()
    }
}
