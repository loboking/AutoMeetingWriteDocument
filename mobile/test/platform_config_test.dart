import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

// 앱은 웹을 띄우고 웹 녹음을 쓰므로, 이 권한이 빠지면 릴리스에서 접속·녹음이 안 된다.
void main() {
  test('안드로이드: 인터넷·마이크 권한', () {
    final xml = File('android/app/src/main/AndroidManifest.xml')
        .readAsStringSync();
    expect(xml, contains('android.permission.INTERNET'));
    expect(xml, contains('android.permission.RECORD_AUDIO'));
    // 화면이 꺼져도 녹음: 마이크 포그라운드 서비스
    expect(xml, contains('android.permission.FOREGROUND_SERVICE_MICROPHONE'));
    expect(xml, contains('android:foregroundServiceType="microphone"'));
  });

  test('iOS: 마이크·백그라운드 녹음', () {
    expect(
      File('ios/Runner/Info.plist').readAsStringSync(),
      contains('NSMicrophoneUsageDescription'),
    );
  });
}
