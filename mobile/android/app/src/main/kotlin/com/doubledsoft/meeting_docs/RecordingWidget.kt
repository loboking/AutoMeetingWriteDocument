package com.doubledsoft.meeting_docs

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews

// 홈 화면 위젯: 녹음 상태·경과 시간과 시작/일시정지/정지 버튼.
// 시작은 앱 화면을 열어서 한다(안드로이드는 백그라운드에서 마이크 녹음 시작을 막는다). 일시정지·정지는 서비스에 바로 보낸다.
class RecordingWidget : AppWidgetProvider() {
    override fun onUpdate(ctx: Context, mgr: AppWidgetManager, ids: IntArray) = update(ctx)

    companion object {
        fun update(ctx: Context) {
            val mgr = AppWidgetManager.getInstance(ctx)
            val ids = mgr.getAppWidgetIds(ComponentName(ctx, RecordingWidget::class.java))
            if (ids.isEmpty()) return
            val state = RecordingService.state
            val v = RemoteViews(ctx.packageName, R.layout.recording_widget)
            val active = state == "recording" || state == "paused"
            v.setTextViewText(R.id.status, when (state) {
                "recording" -> "녹음 중"
                "paused" -> "일시정지됨"
                "saving" -> "저장 중…"
                else -> "회의 녹음"
            })
            v.setViewVisibility(R.id.timer, if (active) View.VISIBLE else View.GONE)
            v.setChronometer(R.id.timer, SystemClock.elapsedRealtime() - RecordingService.elapsedMs(), null, state == "recording")
            v.setViewVisibility(R.id.start, if (state == "idle") View.VISIBLE else View.GONE)
            v.setViewVisibility(R.id.toggle, if (active) View.VISIBLE else View.GONE)
            v.setViewVisibility(R.id.stop, if (active) View.VISIBLE else View.GONE)
            v.setTextViewText(R.id.toggle, if (state == "paused") "계속" else "일시정지")
            val open = { action: String? -> PendingIntent.getActivity(
                ctx, (action ?: "open").hashCode(),
                Intent(ctx, MainActivity::class.java).setAction(action)
                    // 같은 동작이 이미 실행된 앱이어도 onNewIntent로 전달되게
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            ) }
            v.setOnClickPendingIntent(R.id.root, open(null))
            v.setOnClickPendingIntent(R.id.start, open("record"))
            v.setOnClickPendingIntent(R.id.toggle, RecordingService.command(ctx, if (state == "paused") "resume" else "pause"))
            v.setOnClickPendingIntent(R.id.stop, RecordingService.command(ctx, "stop"))
            mgr.updateAppWidget(ids, v)
        }
    }
}
