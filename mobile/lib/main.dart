import 'dart:async';
import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';
import 'package:webview_flutter_wkwebview/webview_flutter_wkwebview.dart';

import 'recorder.dart';

// 앱은 운영 웹을 그대로 띄운다(웹과 100% 동일). 녹음만 앱 자체 기능(recorder.dart). 다른 주소: --dart-define=WEB_URL=...
const webUrl = String.fromEnvironment(
  'WEB_URL',
  defaultValue:
      'https://meeting-auto-docs-monggles-projects-2bc61c71.vercel.app',
);

final messenger = GlobalKey<ScaffoldMessengerState>();

void main() => runApp(
  MaterialApp(
    title: 'MeetingDocs',
    debugShowCheckedModeBanner: false,
    scaffoldMessengerKey: messenger,
    theme: ThemeData(
      colorSchemeSeed: const Color(0xFF2F4F3E),
      useMaterial3: true,
    ),
    home: const WebShell(),
  ),
);

class WebShell extends StatefulWidget {
  const WebShell({super.key});

  @override
  State<WebShell> createState() => _WebShellState();
}

class _WebShellState extends State<WebShell> {
  late final WebViewController _web;
  String _recState = 'idle';
  Duration _recElapsed = Duration.zero;
  String? _pendingUpload; // 녹음을 끝내고 웹 업로드로 넘길 파일
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    final params = WebViewPlatform.instance is WebKitWebViewPlatform
        ? WebKitWebViewControllerCreationParams(
            allowsInlineMediaPlayback: true,
            mediaTypesRequiringUserAction: const {},
          )
        : const PlatformWebViewControllerCreationParams();
    _web =
        WebViewController.fromPlatformCreationParams(
            params,
            onPermissionRequest: (req) async {
              if (Platform.isAndroid &&
                  !await Permission.microphone.request().isGranted) {
                return req.deny();
              }
              req.grant();
            },
          )
          ..setJavaScriptMode(JavaScriptMode.unrestricted)
          ..addJavaScriptChannel(
            'MeetingDocsApp',
            onMessageReceived: (m) => _onWebMessage(m.message),
          )
          ..setNavigationDelegate(
            NavigationDelegate(
              onPageFinished: (_) => _web.runJavaScript(bridgeJs),
            ),
          )
          ..loadRequest(Uri.parse(webUrl));
    final p = _web.platform;
    if (p is AndroidWebViewController) {
      p.setMediaPlaybackRequiresUserGesture(false);
      p.setOnShowFileSelector((params) => _pickFile(params.acceptTypes));
    }
    Recorder.recover().then((n) {
      if (n > 0) {
        messenger.currentState?.showSnackBar(
          SnackBar(content: Text('끊겼던 녹음 $n개를 복구해 저장했습니다.')),
        );
      }
    });
    _tick = Timer.periodic(const Duration(seconds: 1), (_) async {
      // 위젯 "녹음 시작" / 저장 완료 알림으로 열린 경우
      final a = await native.invokeMapMethod<String, String?>('takeAction');
      if (a?['action'] == 'record') _openRecorder(autoStart: true);
      if (a?['action'] == 'upload' && a?['file'] != null) _handOff(a!['file']!);
      final s = await Recorder.status();
      if (mounted && (s.state != _recState || s.state != 'idle')) {
        setState(() {
          _recState = s.state;
          _recElapsed = s.elapsed;
        });
      }
    });
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
  }

  // 웹의 파일 업로드: 녹음 직후면 그 파일을 바로, 아니면 앱 녹음 목록과 다른 파일 선택
  Future<List<String>> _pickFile(List<String> accept) async {
    final pending = _pendingUpload;
    // 방금 녹음은 음성을 받는 칸(회의록 업로드)에만 넘긴다. CHANGES.md 같은 다른 칸엔 넘기지 않음.
    final takesAudio = accept.isEmpty || accept.any((t) => t.contains('m4a') || t.contains('audio'));
    if (pending != null && takesAudio) {
      _pendingUpload = null;
      return [Uri.file(pending).toString()];
    }
    final files = await Recorder.list();
    if (!mounted) return [];
    final picked = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (c) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          children: [
            const ListTile(
              title: Text(
                '올릴 파일 선택',
                style: TextStyle(fontWeight: FontWeight.bold),
              ),
            ),
            for (final f in files)
              ListTile(
                leading: const Icon(Icons.mic),
                title: Text(fileLabel(f)),
                subtitle: Text('앱 녹음 · ${sizeLabel(f)}'),
                onTap: () => Navigator.pop(c, f.path),
              ),
            ListTile(
              leading: const Icon(Icons.folder_open),
              title: const Text('다른 파일 선택…'),
              onTap: () => Navigator.pop(c, ''),
            ),
          ],
        ),
      ),
    );
    if (picked == null) return [];
    if (picked.isNotEmpty) return [Uri.file(picked).toString()];
    final other = await FilePicker.pickFiles();
    return [
      for (final f in other)
        if (f.path != null) Uri.file(f.path!).toString(),
    ];
  }

  Future<void> _onWebMessage(String msg) async {
    if (msg == 'record') return _openRecorder();
    if (msg == 'logout') {
      final ok = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
          title: const Text('로그아웃할까요?'),
          content: const Text('다시 쓰려면 이메일과 비밀번호로 로그인해야 합니다.'),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(c, false),
              child: const Text('취소'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(c, true),
              child: const Text('로그아웃'),
            ),
          ],
        ),
      );
      if (ok == true)
        await _web.runJavaScript('window.__mdLogout && window.__mdLogout()');
    }
  }

  // 녹음 화면을 열고, 녹음을 끝내면 그 파일을 웹 "파일 업로드"로 넘긴다.
  bool _recorderOpen = false;
  Future<void> _openRecorder({bool autoStart = false}) async {
    if (_recorderOpen) return;
    _recorderOpen = true;
    final path = await Navigator.push<String>(
      context,
      MaterialPageRoute(builder: (_) => RecorderPage(autoStart: autoStart)),
    );
    _recorderOpen = false;
    if (path != null) await _handOff(path);
  }

  Future<void> _handOff(String path) async {
    // 알림에서 끝낸 경우 녹음 화면이 위에 떠 있을 수 있다 → 웹 화면으로 돌아온 뒤 업로드
    Navigator.of(context).popUntil((r) => r.isFirst);
    _pendingUpload = path;
    // 로그인 전이면 업로드 칸이 없다 → 로그인부터 안내(녹음은 앱에 저장돼 있음)
    final loggedOut = await _web
        .runJavaScriptReturningResult('!!document.querySelector("input[type=password]")')
        .then((r) => r == true || r.toString() == 'true', onError: (_) => false);
    if (!loggedOut) {
      await _web.runJavaScript('window.__mdOpenUpload && window.__mdOpenUpload()');
    }
    messenger.currentState?.showSnackBar(
      SnackBar(
        duration: const Duration(seconds: 8),
        content: Text(
          loggedOut
              ? '녹음을 앱에 저장했습니다. 로그인한 뒤 회의록 → 파일 업로드에서 방금 녹음을 고르면 회의록이 만들어집니다.'
              : Platform.isAndroid
              ? '녹음을 저장했습니다. 파일 업로드 칸을 누르면 방금 녹음이 바로 올라갑니다.'
              : '녹음을 저장했습니다. 파일 업로드 칸 → 파일 선택 → 나의 iPad → MeetingDocs → recordings에서 고르세요.',
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final recording = _recState != 'idle';
    return PopScope(
      canPop: false,
      // 뒤로가기: 웹 안에서 뒤로. 더 갈 곳이 없으면 앱을 끄지 않고 홈으로 보낸다(녹음 유지).
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        if (await _web.canGoBack()) {
          await _web.goBack();
        } else if (Platform.isAndroid) {
          await native.invokeMethod('moveToBack');
        }
      },
      child: Scaffold(
        body: SafeArea(child: WebViewWidget(controller: _web)),
        floatingActionButtonLocation: FloatingActionButtonLocation.startFloat,
        floatingActionButton: recording
            ? FloatingActionButton.extended(
                backgroundColor: Colors.red,
                foregroundColor: Colors.white,
                onPressed: () => _openRecorder(),
                icon: Icon(
                  _recState == 'paused'
                      ? Icons.pause
                      : Icons.fiber_manual_record,
                ),
                label: Text(clock(_recElapsed)),
              )
            : FloatingActionButton(
                backgroundColor: Colors.red,
                foregroundColor: Colors.white,
                tooltip: '회의 녹음',
                onPressed: () => _openRecorder(),
                child: const Icon(Icons.mic),
              ),
      ),
    );
  }
}

// 운영 웹은 그대로 두고, 앱 안에서만 버튼 동작을 바꾼다.
// - 웹 녹음("바로 녹음", "녹음 시작") → 앱 자체 녹음(화면이 꺼져도 끊기지 않음)
// - "로그아웃" → 앱 확인 창을 거친 뒤 실제 로그아웃
// - 녹음 후: "파일 업로드"를 열고 파일 선택을 띄워 방금 녹음을 넘긴다
const bridgeJs = r'''
(() => {
  // 이미 앱 안이므로 웹의 "앱으로 설치하기" 안내는 끈다(다음부터 안 뜨게 + 지금 뜬 것 닫기)
  try { localStorage.setItem('pwa-install-dismissed', '1'); } catch (_) {}
  const closeInstall = () => document.querySelector('[aria-label="설치 안내 닫기"]')?.click();
  closeInstall(); setTimeout(closeInstall, 500);
  if (window.__mdBridge) return;
  window.__mdBridge = true;
  const text = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim();
  const findButton = (pred) => [...document.querySelectorAll('button')].find(pred);
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('button');
    if (!b) return;
    const t = text(b);
    if (t.startsWith('바로 녹음') || b.getAttribute('aria-label') === '녹음 시작') {
      e.preventDefault(); e.stopImmediatePropagation();
      MeetingDocsApp.postMessage('record');
    } else if (t === '로그아웃' && !window.__mdLogoutOk) {
      e.preventDefault(); e.stopImmediatePropagation();
      MeetingDocsApp.postMessage('logout');
    }
  }, true);
  window.__mdLogout = () => {
    const b = findButton((x) => text(x) === '로그아웃');
    if (!b) return;
    window.__mdLogoutOk = true; b.click(); window.__mdLogoutOk = false;
  };
  window.__mdOpenUpload = () => {
    const pick = () => {
      const input = document.querySelector('input[type=file][accept*=".m4a"]');
      if (input) { input.click(); return true; }
      return false;
    };
    if (pick()) return;
    const tab = findButton((x) => text(x) === '회의록');
    if (tab) tab.click();
    setTimeout(() => {
      const quick = findButton((x) => text(x).startsWith('파일 업로드'));
      if (quick) quick.click();
      setTimeout(pick, 600);
    }, 400);
  };
})();
''';
