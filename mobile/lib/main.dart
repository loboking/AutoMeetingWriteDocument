import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

// 실행: flutter run --dart-define-from-file=env.json
// env.json 키: SUPABASE_URL, SUPABASE_ANON_KEY (웹의 NEXT_PUBLIC_* 값과 동일)
const supabaseUrl = String.fromEnvironment('SUPABASE_URL');
const supabaseAnonKey = String.fromEnvironment('SUPABASE_ANON_KEY');

final supabase = Supabase.instance.client;

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Supabase.initialize(url: supabaseUrl, publishableKey: supabaseAnonKey);
  runApp(const MeetingDocsApp());
}

class MeetingDocsApp extends StatelessWidget {
  const MeetingDocsApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'MeetingDocs',
      theme: ThemeData(colorSchemeSeed: Colors.indigo, useMaterial3: true),
      darkTheme: ThemeData(
        colorSchemeSeed: Colors.indigo,
        brightness: Brightness.dark,
        useMaterial3: true,
      ),
      home: StreamBuilder<AuthState>(
        stream: supabase.auth.onAuthStateChange,
        builder: (context, _) => supabase.auth.currentSession == null
            ? const LoginPage()
            : const DocumentsPage(),
      ),
    );
  }
}

class LoginPage extends StatefulWidget {
  const LoginPage({super.key});

  @override
  State<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends State<LoginPage> {
  final _email = TextEditingController();
  final _password = TextEditingController();
  bool _busy = false;
  String? _error;

  Future<void> _signIn() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await supabase.auth.signInWithPassword(
        email: _email.text.trim(),
        password: _password.text,
      );
    } on AuthException catch (e) {
      setState(() => _error = e.message);
    } catch (e) {
      setState(() => _error = '로그인 실패: $e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: AutofillGroup(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text('MeetingDocs',
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.headlineMedium),
                  const SizedBox(height: 32),
                  TextField(
                    controller: _email,
                    keyboardType: TextInputType.emailAddress,
                    autofillHints: const [AutofillHints.email],
                    decoration: const InputDecoration(labelText: '이메일'),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _password,
                    obscureText: true,
                    autofillHints: const [AutofillHints.password],
                    decoration: const InputDecoration(labelText: '비밀번호'),
                    onSubmitted: (_) => _signIn(),
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 12),
                    Text(_error!,
                        style: TextStyle(
                            color: Theme.of(context).colorScheme.error)),
                  ],
                  const SizedBox(height: 24),
                  FilledButton(
                    onPressed: _busy ? null : _signIn,
                    child: _busy
                        ? const SizedBox(
                            width: 20,
                            height: 20,
                            child: CircularProgressIndicator(strokeWidth: 2))
                        : const Text('로그인'),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

// 웹의 meetings(기획서)·meeting_notes(회의록) 행. data 컬럼에 웹 객체 전체가 들어있다.
class Doc {
  Doc(this.kind, Map<String, dynamic> row)
      : id = row['client_id'] as String,
        title = (row['title'] as String?)?.trim().isNotEmpty == true
            ? row['title'] as String
            : '(제목 없음)',
        updatedAt = DateTime.parse(row['updated_at'] as String).toLocal(),
        data = (row['data'] as Map?)?.cast<String, dynamic>() ?? {};

  final String kind; // '회의록' | '기획서'
  final String id;
  final String title;
  final DateTime updatedAt;
  final Map<String, dynamic> data;
}

const _cols = 'client_id,title,data,updated_at';

class DocumentsPage extends StatefulWidget {
  const DocumentsPage({super.key});

  @override
  State<DocumentsPage> createState() => _DocumentsPageState();
}

class _DocumentsPageState extends State<DocumentsPage> {
  late Future<List<Doc>> _docs = _load();

  // 두 테이블을 동시에 조회. 하나라도 실패하면 오류를 보여주고 빈 목록으로 덮지 않는다.
  Future<List<Doc>> _load() async {
    final results = await Future.wait([
      supabase.from('meeting_notes').select(_cols),
      supabase.from('meetings').select(_cols),
    ]);
    final docs = [
      ...results[0].map((r) => Doc('회의록', r)),
      ...results[1].map((r) => Doc('기획서', r)),
    ]..sort((a, b) => b.updatedAt.compareTo(a.updatedAt));
    return docs;
  }

  Future<void> _refresh() async {
    final next = _load();
    setState(() => _docs = next);
    await next.catchError((_) => <Doc>[]);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('내 문서'),
        actions: [
          IconButton(
            tooltip: '로그아웃',
            icon: const Icon(Icons.logout),
            onPressed: () => supabase.auth.signOut(),
          ),
        ],
      ),
      body: FutureBuilder<List<Doc>>(
        future: _docs,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) {
            return const Center(child: CircularProgressIndicator());
          }
          if (snap.hasError) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Text('문서를 불러오지 못했습니다.\n${snap.error}',
                      textAlign: TextAlign.center),
                  const SizedBox(height: 12),
                  OutlinedButton(
                      onPressed: _refresh, child: const Text('다시 시도')),
                ]),
              ),
            );
          }
          final docs = snap.data!;
          return RefreshIndicator(
            onRefresh: _refresh,
            child: docs.isEmpty
                ? ListView(children: const [
                    SizedBox(height: 120),
                    Center(child: Text('아직 문서가 없습니다.')),
                  ])
                : ListView.separated(
                    itemCount: docs.length,
                    separatorBuilder: (_, _) => const Divider(height: 1),
                    itemBuilder: (context, i) {
                      final d = docs[i];
                      return ListTile(
                        leading: Chip(label: Text(d.kind)),
                        title: Text(d.title,
                            maxLines: 1, overflow: TextOverflow.ellipsis),
                        subtitle: Text(_fmt(d.updatedAt)),
                        onTap: () => Navigator.push(
                          context,
                          MaterialPageRoute(
                              builder: (_) => DocDetailPage(doc: d)),
                        ),
                      );
                    },
                  ),
          );
        },
      ),
    );
  }
}

String _fmt(DateTime t) =>
    '${t.year}.${t.month.toString().padLeft(2, '0')}.${t.day.toString().padLeft(2, '0')} '
    '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';

// ponytail: 문자열 필드만 섹션으로 나열. 웹처럼 문서별 뷰어(표·다이어그램)는 2차.
class DocDetailPage extends StatelessWidget {
  const DocDetailPage({super.key, required this.doc});

  final Doc doc;

  static const _hidden = {'id', 'title', 'createdAt', 'updatedAt', 'step', 'audioUrl'};

  @override
  Widget build(BuildContext context) {
    final sections = doc.data.entries
        .where((e) =>
            !_hidden.contains(e.key) &&
            e.value is String &&
            (e.value as String).trim().isNotEmpty)
        .toList();
    return Scaffold(
      appBar: AppBar(title: Text(doc.title)),
      body: sections.isEmpty
          ? const Center(child: Text('표시할 내용이 없습니다.'))
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                for (final s in sections) ...[
                  Text(s.key, style: Theme.of(context).textTheme.titleMedium),
                  const SizedBox(height: 8),
                  SelectableText(s.value as String),
                  const SizedBox(height: 24),
                ],
              ],
            ),
    );
  }
}
