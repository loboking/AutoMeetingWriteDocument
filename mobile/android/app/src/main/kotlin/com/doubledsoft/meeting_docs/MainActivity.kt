package com.doubledsoft.meeting_docs

import android.content.Intent
import android.os.Build
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "meeting_docs/native").setMethodCallHandler { call, result ->
            when (call.method) {
                // 뒤로가기로 더 갈 곳이 없을 때: 앱을 끄지 않고 홈으로(녹음 유지)
                "moveToBack" -> { moveTaskToBack(true); result.success(null) }
                "start", "pause", "resume", "stop" -> {
                    val i = Intent(this, RecordingService::class.java).setAction(call.method)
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
                else -> result.notImplemented()
            }
        }
    }
}
