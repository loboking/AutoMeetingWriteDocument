import 'package:flutter_test/flutter_test.dart';
import 'package:meeting_docs/main.dart';

void main() {
  test('Doc는 웹 행을 읽고 빈 제목을 대체한다', () {
    final d = Doc('기획서', {
      'client_id': 'm1',
      'title': '  ',
      'updated_at': '2026-11-04T01:00:00Z',
      'data': {'prd': '# PRD'},
    });
    expect(d.id, 'm1');
    expect(d.title, '(제목 없음)');
    expect(d.data['prd'], '# PRD');
  });
}
