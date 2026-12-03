package com.doubledsoft.meeting_docs

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.media.MediaPlayer
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    // 위젯 "녹음 시작"(record)·저장 완료 알림(upload)으로 열렸을 때 Flutter가 가져갈 동작
    private var pending: Map<String, String?>? = null
    private var player: MediaPlayer? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        take(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        take(intent)
    }

    private fun take(i: Intent?) {
        if (i?.action == "record" || i?.action == "upload") pending = mapOf("action" to i.action, "file" to i.getStringExtra("file"))
    }

    override fun onDestroy() {
        player?.release()
        super.onDestroy()
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "meeting_docs/native").setMethodCallHandler { call, result ->
            when (call.method) {
                // 뒤로가기로 더 갈 곳이 없을 때: 앱을 끄지 않고 홈으로(녹음 유지)
                "moveToBack" -> { moveTaskToBack(true); result.success(null) }
                "start", "pause", "resume", "stop" -> {
                    val i = Intent(this, RecordingService::class.java).setAction(call.method).putExtra("fromApp", true)
                    if (call.method == "start" && Build.VERSION.SDK_INT >= 26) startForegroundService(i) else startService(i)
                    result.success(null)
                }
                "status" -> result.success(mapOf(
                    "state" to RecordingService.state,
                    "elapsedMs" to RecordingService.elapsedMs(),
                    "lastFile" to RecordingService.lastFile,
                    "error" to RecordingService.lastError,
                ))
                "dir" -> result.success(RecordingService.recordingsDir(this).absolutePath)
                // 큰 조각 세션을 합치는 동안 화면이 멈추지 않게 따로 처리
                "recover" -> Thread {
                    val files = RecordingService.recover(this)
                    runOnUiThread { result.success(files) }
                }.start()
                "takeAction" -> { result.success(pending); pending = null }
                // 옵션(켜고 끄기)
                "getSettings" -> result.success(mapOf(
                    "notif_controls" to RecordingService.notifControls(this),
                    "done_notify" to RecordingService.doneNotify(this),
                ))
                "setSetting" -> {
                    RecordingService.settings(this).edit().putBoolean(call.argument<String>("key")!!, call.argument<Boolean>("value")!!).apply()
                    result.success(null)
                }
                // 홈 화면에 위젯 추가 요청(런처가 지원할 때)
                "pinWidget" -> {
                    val mgr = AppWidgetManager.getInstance(this)
                    val ok = Build.VERSION.SDK_INT >= 26 && mgr.isRequestPinAppWidgetSupported &&
                        mgr.requestPinAppWidget(ComponentName(this, RecordingWidget::class.java), null, null)
                    result.success(ok)
                }
                // 저장된 녹음 듣기. 끝나면 Flutter가 status로 알 수 있게 playing을 내린다.
                "play" -> {
                    player?.release()
                    player = runCatching {
                        MediaPlayer().apply {
                            setDataSource(call.argument<String>("path"))
                            setOnCompletionListener { release(); player = null }
                            prepare()
                            start()
                        }
                    }.getOrNull()
                    result.success(player != null)
                }
                "stopPlay" -> { player?.release(); player = null; result.success(null) }
                "playing" -> result.success(player?.let { runCatching { it.isPlaying }.getOrDefault(false) } ?: false)
                else -> result.notImplemented()
            }
        }
    }
}
