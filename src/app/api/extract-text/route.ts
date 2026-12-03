import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/apiAuth';
import { documentFormat, MAX_DOCUMENT_BYTES } from '@/lib/inputPolicy';
import { extractDocument } from '@/lib/documentExtraction';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const auth = await requireUser(request);
  if (auth.response) return auth.response;

  // multipart 헤더 여유를 포함한다. 실제 파일 크기도 아래에서 다시 검사한다.
  if (Number(request.headers.get('content-length')) > MAX_DOCUMENT_BYTES + 256 * 1024) {
    return NextResponse.json({ error: '문서는 파일당 4MB까지 받습니다.' }, { status: 413 });
  }
  try {
    const data = await request.formData();
    const document = data.get('document');
    if (!(document instanceof File) || !document.size) {
      return NextResponse.json({ error: '내용이 있는 파일이 필요합니다.' }, { status: 400 });
    }
    if (document.size > MAX_DOCUMENT_BYTES) {
      return NextResponse.json({ error: '문서는 파일당 4MB까지 받습니다. 파일을 나누어 올려 주세요.' }, { status: 413 });
    }
    const format = documentFormat(document);
    if (!format) {
      return NextResponse.json({ error: 'TXT·MD·PDF·DOCX·XLSX만 받습니다. PPT/PPTX·DOC·XLS·HWP와 이미지 파일은 지원하지 않습니다. 지원 형식으로 변환해 주세요.' }, { status: 415 });
    }
    try {
      return NextResponse.json(await extractDocument(Buffer.from(await document.arrayBuffer()), format));
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      const known = /^(추출된|문자 인코딩|PDF에서|파일에서|「)/.test(message);
      return NextResponse.json({ error: known ? message : '파일을 읽지 못했습니다. 손상·암호화 여부와 실제 파일 형식을 확인해 주세요.' }, { status: 422 });
    }
  } catch {
    return NextResponse.json({ error: '올바른 파일 업로드 요청이 아닙니다.' }, { status: 400 });
  }
}
