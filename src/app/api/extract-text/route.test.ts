import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';
vi.mock('@/lib/apiAuth', () => ({ requireUser: vi.fn(async () => ({ user: { id: 'test' } })) }));
import { POST } from './route';
import { MAX_DOCUMENT_BYTES } from '@/lib/inputPolicy';

async function upload(name: string, contents: BlobPart, type = 'text/plain') {
  const form = new FormData();
  form.set('document', new File([contents], name, { type }));
  return POST(new NextRequest('http://localhost/api/extract-text', { method: 'POST', body: form }));
}

describe('document API boundary', () => {
  it('returns the original text and extraction report', async () => {
    const res = await upload('회의.txt', '첫 안건\n마지막 결정');
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.text).toBe('첫 안건\n마지막 결정');
    expect(data.report.units).toEqual([{ label: '본문', characters: data.text.length }]);
  });
  it('enforces file size on the server', async () => {
    expect((await upload('large.txt', new Uint8Array(MAX_DOCUMENT_BYTES + 1))).status).toBe(413);
    const exact = Buffer.alloc(MAX_DOCUMENT_BYTES, 32); Buffer.from('회의 본문').copy(exact);
    expect((await upload('exact.txt', exact)).status).toBe(200);
  });
  it('rejects unsupported, empty, corrupt and overlong inputs', async () => {
    expect((await upload('slides.pptx', 'body')).status).toBe(415);
    expect((await upload('empty.txt', '')).status).toBe(400);
    expect((await upload('broken.pdf', 'not pdf', 'application/pdf')).status).toBe(422);
    expect((await upload('long.txt', '가'.repeat(100001))).status).toBe(422);
    expect((await upload('renamed.xlsx', 'col1,col2')).status).toBe(422);
  });
});
