import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:permission_handler/permission_handler.dart';

const native = MethodChannel('meeting_docs/native');

// 녹음은 전부 네이티브가 한다. 안드로이드: 포그라운드 서비스(RecordingService.kt), iOS: AVAudioRecorder(AppDelegate.swift).
// 화면이 꺼지거나 앱 화면이 죽어도 녹음이 계속되고, .aac(ADTS)라 끊겨도 그때까지는 남는다. 끝나면 .m4a로 감싼다.
class Recorder {
  static Future<Directory> dir() async =>
      Directory(await native.invokeMethod('dir'));

  // 끊긴 녹음(앱·서비스 강제 종료)을 파일로 합친다. 합친 파일 수.
  static Future<int> recover() async =>
      (await native.invokeMethod<List>('recover'))?.length ?? 0;

  static Future<String?> start() async {
    if (Platform.isAndroid) {
      if (!await Permission.microphone.request().isGranted)
        return '마이크 권한이 필요합니다.';
      await Permission.notification.request(); // 거부해도 녹음은 된다(알림만 안 보임)
    }
    await native.invokeMethod('start');
    return null;
  }

  static Future<void> pause() => native.invokeMethod('pause');
  static Future<void> resume() => native.invokeMethod('resume');
  static Future<void> stop() => native.invokeMethod('stop');

  static Future<
    ({String state, Duration elapsed, String? error, String? lastFile})
  >
  status() async {
    final m = Map<String, dynamic>.from(await native.invokeMethod('status'));
    return (
      state: m['state'] as String,
      elapsed: Duration(milliseconds: m['elapsedMs'] as int),
      error: m['error'] as String?,
      lastFile: m['lastFile'] as String?,
    );
  }

  static Future<bool> play(String path) async =>
      await native.invokeMethod<bool>('play', {'path': path}) ?? false;
  static Future<void> stopPlay() => native.invokeMethod('stopPlay');
  static Future<bool> playing() async =>
      await native.invokeMethod<bool>('playing') ?? false;

  static Future<List<File>> list() async {
    final files = (await dir())
        .listSync()
        .whereType<File>()
        .where((f) => f.path.endsWith('.m4a') || f.path.endsWith('.aac'))
        .toList();
    files.sort((a, b) => b.path.compareTo(a.path));
    return files;
  }
}

String two(int n) => n.toString().padLeft(2, '0');
String stamp(DateTime d) =>
    '${d.year}${two(d.month)}${two(d.day)}_${two(d.hour)}${two(d.minute)}${two(d.second)}';
String clock(Duration d) =>
    '${two(d.inHours)}:${two(d.inMinutes % 60)}:${two(d.inSeconds % 60)}';
// 회의_20261204_232057.m4a → "12월 4일 23:20 회의" (형식이 다르면 파일 이름 그대로)
String fileLabel(File f) {
  final name = f.uri.pathSegments.last;
  final m = RegExp(r'(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})').firstMatch(name);
  if (m == null) return name;
  return '${int.parse(m[2]!)}월 ${int.parse(m[3]!)}일 ${m[4]}:${m[5]} 회의';
}
String sizeLabel(File f) =>
    '${(f.lengthSync() / 1024 / 1024).toStringAsFixed(1)}MB';

class RecorderPage extends StatefulWidget {
  const RecorderPage({super.key, this.autoStart = false});
  final bool autoStart; // 위젯 "녹음 시작"으로 열렸을 때 바로 녹음

  @override
  State<RecorderPage> createState() => _RecorderPageState();
}

class _RecorderPageState extends State<RecorderPage> {
  String _state = 'idle';
  Duration _elapsed = Duration.zero;
  String? _error;
  List<File> _files = [];
  String? _playing; // 재생 중인 파일 경로
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    _refresh();
    if (widget.autoStart) _start();
    _tick = Timer.periodic(const Duration(seconds: 1), (_) => _refresh());
  }

  @override
  void dispose() {
    _tick?.cancel();
    if (_playing != null) Recorder.stopPlay();
    super.dispose();
  }

  Future<void> _refresh() async {
    final s = await Recorder.status();
    final files = await Recorder.list();
    final playing = _playing != null && await Recorder.playing();
    if (!mounted) return;
    setState(() {
      if (!playing) _playing = null;
      _state = s.state;
      _elapsed = s.state == 'idle' ? Duration.zero : s.elapsed; // 끝난 뒤엔 0으로
      _error ??= s.state == 'idle' ? s.error : null;
      _files = files;
    });
  }

  Future<bool> _confirm(String title, String body, String ok) async =>
      await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
          title: Text(title),
          content: Text(body),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(c, false),
              child: const Text('취소'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(c, true),
              child: Text(ok),
            ),
          ],
        ),
      ) ??
      false;

  Future<void> _start() async {
    setState(() => _error = null);
    final err = await Recorder.start();
    if (err != null) setState(() => _error = err);
    await _refresh();
  }

  Future<void> _stop() async {
    if (!await _confirm(
      '녹음을 끝낼까요?',
      '지금까지 녹음한 내용이 파일로 저장되고, 웹의 파일 업로드로 넘어갑니다.',
      '끝내기',
    ))
      return;
    await Recorder.stop();
    // 서비스가 조각을 합쳐 .m4a로 만들 때까지 기다린다(6시간 녹음도 보통 수 초, 최대 2분)
    String? file;
    for (var i = 0; i < 600 && file == null; i++) {
      await Future.delayed(const Duration(milliseconds: 200));
      if (i % 5 == 0) _refresh();
      final s = await Recorder.status();
      if (s.state == 'idle') file = s.lastFile;
    }
    if (!mounted) return;
    if (file != null) return Navigator.pop(context, file);
    await _refresh();
    setState(() => _error = '녹음 파일을 만들지 못했습니다. 아래 저장된 녹음 목록을 확인하세요.');
  }

  @override
  Widget build(BuildContext context) {
    final busy = _state != 'idle';
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(
        title: const Text('회의 녹음'),
        actions: [
          if (Platform.isAndroid)
            IconButton(
              tooltip: '녹음 설정',
              icon: const Icon(Icons.settings_outlined),
              onPressed: () => Navigator.push(
                context,
                MaterialPageRoute(builder: (_) => const SettingsPage()),
              ),
            ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(24),
        children: [
          const SizedBox(height: 16),
          Center(
            child: Text(
              clock(_elapsed),
              style: Theme.of(context).textTheme.displayMedium?.copyWith(
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ),
          const SizedBox(height: 8),
          Center(
            child: Text(
              switch (_state) {
                'recording' => '녹음 중 · 화면을 꺼도 계속 녹음됩니다',
                'paused' => '일시정지됨',
                'saving' => '녹음 파일을 저장하는 중…',
                _ => '버튼을 누르면 녹음을 시작합니다',
              },
              style: TextStyle(
                color: _state == 'recording'
                    ? Colors.red
                    : scheme.onSurfaceVariant,
              ),
            ),
          ),
          const SizedBox(height: 32),
          if (!busy)
            Center(
              child: SizedBox(
                width: 120,
                height: 120,
                child: FilledButton(
                  style: FilledButton.styleFrom(
                    backgroundColor: Colors.red,
                    shape: const CircleBorder(),
                  ),
                  onPressed: _start,
                  child: const Icon(Icons.mic, size: 56),
                ),
              ),
            )
          else if (_state == 'saving')
            const Center(child: CircularProgressIndicator())
          else
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                FilledButton.tonalIcon(
                  onPressed: () async {
                    await (_state == 'recording'
                        ? Recorder.pause()
                        : Recorder.resume());
                    await _refresh();
                  },
                  icon: Icon(
                    _state == 'recording' ? Icons.pause : Icons.play_arrow,
                  ),
                  label: Text(_state == 'recording' ? '일시정지' : '계속'),
                ),
                const SizedBox(width: 16),
                FilledButton.icon(
                  style: FilledButton.styleFrom(backgroundColor: Colors.red),
                  onPressed: _stop,
                  icon: const Icon(Icons.stop),
                  label: const Text('끝내기'),
                ),
              ],
            ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(top: 16),
              child: Text(
                _error!,
                style: const TextStyle(color: Colors.red),
                textAlign: TextAlign.center,
              ),
            ),
          const SizedBox(height: 40),
          Text('저장된 녹음', style: Theme.of(context).textTheme.titleMedium),
          if (_files.isEmpty)
            const Padding(
              padding: EdgeInsets.only(top: 8),
              child: Text('아직 없습니다.'),
            ),
          for (final f in _files)
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: const Icon(Icons.audio_file),
              title: Text(fileLabel(f)),
              subtitle: Text(sizeLabel(f)),
              trailing: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  IconButton(
                    tooltip: _playing == f.path ? '멈추기' : '듣기',
                    icon: Icon(
                      _playing == f.path
                          ? Icons.stop_circle_outlined
                          : Icons.play_circle_outline,
                    ),
                    onPressed: () async {
                      if (_playing == f.path) {
                        await Recorder.stopPlay();
                        setState(() => _playing = null);
                      } else if (await Recorder.play(f.path)) {
                        setState(() => _playing = f.path);
                      } else {
                        setState(() => _error = '이 파일을 재생하지 못했습니다.');
                      }
                    },
                  ),
                  IconButton(
                    icon: const Icon(Icons.delete_outline),
                    onPressed: () async {
                      if (await _confirm(
                        '녹음을 지울까요?',
                        '${fileLabel(f)}\n지우면 되돌릴 수 없습니다.',
                        '지우기',
                      )) {
                        if (_playing == f.path) await Recorder.stopPlay();
                        await f.delete();
                        await _refresh();
                      }
                    },
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

// 녹음 설정(안드로이드): 알림 버튼·완료 알림 켜고 끄기, 홈 화면 위젯 추가
class SettingsPage extends StatefulWidget {
  const SettingsPage({super.key});

  @override
  State<SettingsPage> createState() => _SettingsPageState();
}

class _SettingsPageState extends State<SettingsPage> {
  Map<String, bool> _s = {};

  @override
  void initState() {
    super.initState();
    native.invokeMethod('getSettings').then((m) {
      if (mounted) setState(() => _s = Map<String, bool>.from(m));
    });
  }

  Future<void> _set(String key, bool v) async {
    await native.invokeMethod('setSetting', {'key': key, 'value': v});
    setState(() => _s[key] = v);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('녹음 설정')),
    body: ListView(
      children: [
        SwitchListTile(
          title: const Text('알림에 일시정지·정지 버튼'),
          subtitle: const Text('앱을 열지 않고 알림에서 녹음을 멈추거나 끝냅니다. 다음 녹음부터 적용'),
          value: _s['notif_controls'] ?? true,
          onChanged: (v) => _set('notif_controls', v),
        ),
        SwitchListTile(
          title: const Text('저장 완료 알림'),
          subtitle: const Text(
            '알림·위젯에서 녹음을 끝내면 "저장했습니다" 알림을 띄웁니다. 누르면 바로 회의록으로 올립니다',
          ),
          value: _s['done_notify'] ?? true,
          onChanged: (v) => _set('done_notify', v),
        ),
        const Divider(),
        ListTile(
          leading: const Icon(Icons.widgets_outlined),
          title: const Text('홈 화면에 녹음 위젯 추가'),
          subtitle: const Text('홈 화면에서 바로 녹음 시작·일시정지·정지'),
          onTap: () async {
            final ok = await native.invokeMethod<bool>('pinWidget') ?? false;
            if (!ok && context.mounted) {
              ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(
                  content: Text('홈 화면을 길게 눌러 위젯 → MeetingDocs → 회의 녹음을 추가하세요.'),
                ),
              );
            }
          },
        ),
      ],
    ),
  );
}
