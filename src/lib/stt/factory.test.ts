import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { getServerProvider, createProvider, WhisperApiProvider, DummyProvider, GeminiAudioProvider } from './factory';
import { NO_STT_PROVIDER } from './types';

// verbose_json 형태의 Whisper 응답 mock
function makeVerboseJsonResponse() {
  return {
    text: '안녕하세요 회의를 시작하겠습니다',
    duration: 12.5,
    language: 'korean',
    segments: [
      { start: 0, end: 5.2, text: '안녕하세요' },
      { start: 5.2, end: 12.5, text: '회의를 시작하겠습니다' },
    ],
  };
}

function mockFetchOk(body: unknown) {
  return vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => body,
  })) as unknown as typeof fetch;
}

function mockFetchError(status: number) {
  return vi.fn(async () => ({
    ok: false,
    status,
    text: async () => 'unauthorized',
    json: async () => ({ error: 'unauthorized' }),
  })) as unknown as typeof fetch;
}

describe('getServerProvider', () => {
  const original = process.env.OPENAI_API_KEY;
  const origSttProvider = process.env.STT_PROVIDER;
  const origGeminiKey = process.env.GEMINI_API_KEY;

  afterEach(() => {
    if (original === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = original;
    if (origSttProvider === undefined) delete process.env.STT_PROVIDER;
    else process.env.STT_PROVIDER = origSttProvider;
    if (origGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = origGeminiKey;
  });

  it('OPENAI_API_KEY가 있으면 whisper-api provider를 반환한다', () => {
    delete process.env.STT_PROVIDER;
    process.env.OPENAI_API_KEY = 'sk-test';
    const provider = getServerProvider();
    expect(provider.name).toBe('whisper-api');
    expect(provider.isAvailable()).toBe(true);
  });

  it('OPENAI_API_KEY가 없으면 dummy provider를 반환한다', () => {
    delete process.env.STT_PROVIDER;
    delete process.env.OPENAI_API_KEY;
    const provider = getServerProvider();
    expect(provider.name).toBe('dummy');
  });

  it('STT_PROVIDER=gemini-audio + GEMINI_API_KEY 있으면 gemini-audio를 반환한다', () => {
    process.env.STT_PROVIDER = 'gemini-audio';
    process.env.GEMINI_API_KEY = 'gemini-test';
    const provider = getServerProvider();
    expect(provider.name).toBe('gemini-audio');
    expect(provider).toBeInstanceOf(GeminiAudioProvider);
  });

  it('STT_PROVIDER=gemini-audio지만 GEMINI_API_KEY 없으면 Whisper로 폴백한다', () => {
    process.env.STT_PROVIDER = 'gemini-audio';
    delete process.env.GEMINI_API_KEY;
    process.env.OPENAI_API_KEY = 'sk-test';
    const provider = getServerProvider();
    expect(provider.name).toBe('whisper-api');
  });

  it('STT_PROVIDER=whisper(기본)면 OPENAI_API_KEY 있을 때 Whisper를 반환한다', () => {
    process.env.STT_PROVIDER = 'whisper';
    process.env.GEMINI_API_KEY = 'gemini-test'; // Gemini 키 있어도 STT는 Whisper
    process.env.OPENAI_API_KEY = 'sk-test';
    const provider = getServerProvider();
    expect(provider.name).toBe('whisper-api');
  });
});

describe('createProvider', () => {
  it('이름으로 해당 provider 인스턴스를 반환한다', () => {
    expect(createProvider('whisper-api').name).toBe('whisper-api');
    expect(createProvider('gemini-audio').name).toBe('gemini-audio');
    expect(createProvider('gemini-audio')).toBeInstanceOf(GeminiAudioProvider);
    expect(createProvider('dummy').name).toBe('dummy');
  });
});

describe('DummyProvider', () => {
  it('isAvailable()는 true다', () => {
    expect(new DummyProvider().isAvailable()).toBe(true);
  });

  it('transcribe()는 NO_STT_PROVIDER 에러를 throw한다', async () => {
    const provider = new DummyProvider();
    await expect(provider.transcribe(Buffer.from('x'))).rejects.toThrow(NO_STT_PROVIDER);
  });
});

describe('WhisperApiProvider', () => {
  const original = process.env.OPENAI_API_KEY;

  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'sk-test';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (original === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = original;
  });

  it('isAvailable()은 OPENAI_API_KEY 유무로 판정한다', () => {
    const provider = new WhisperApiProvider();
    process.env.OPENAI_API_KEY = 'sk-test';
    expect(provider.isAvailable()).toBe(true);
    delete process.env.OPENAI_API_KEY;
    expect(provider.isAvailable()).toBe(false);
  });

  it('기본 모델은 gpt-transcribe + json, 전체를 한 구간으로 매핑한다', async () => {
    const fetchMock = mockFetchOk({ text: '안녕하세요 회의를 시작하겠습니다', usage: { type: 'duration', seconds: 94 } });
    vi.stubGlobal('fetch', fetchMock);

    const result = await new WhisperApiProvider().transcribe(Buffer.from('audio'), { language: 'ko' });

    const form = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body as FormData;
    expect(form.get('model')).toBe('gpt-transcribe');
    expect(form.get('response_format')).toBe('json');
    expect(result.duration).toBe(94);
    expect(result.segments).toEqual([{ speaker: 'Unknown', text: '안녕하세요 회의를 시작하겠습니다', start: 0, end: 94 }]);
  });

  it('OPENAI_STT_MODEL=whisper-1이면 verbose_json 응답을 TranscriptionResult로 매핑한다', async () => {
    process.env.OPENAI_STT_MODEL = 'whisper-1';
    const body = makeVerboseJsonResponse();
    vi.stubGlobal('fetch', mockFetchOk(body));

    const provider = new WhisperApiProvider();
    const result = await provider.transcribe(Buffer.from('audio'), { language: 'ko' });

    expect(result.provider).toBe('whisper-api');
    expect(result.hasSpeakerDiarization).toBe(false);
    expect(result.text).toBe(body.text);
    expect(result.duration).toBe(body.duration);
    expect(result.segments).toHaveLength(2);
    expect(result.segments[0]).toMatchObject({
      speaker: 'Unknown',
      text: '안녕하세요',
      start: 0,
      end: 5.2,
    });
    expect(result.segments[1]).toMatchObject({
      speaker: 'Unknown',
      text: '회의를 시작하겠습니다',
      start: 5.2,
      end: 12.5,
    });    delete process.env.OPENAI_STT_MODEL;
  });

  it('OpenAI 엔드포인트(api.openai.com)로 호출한다 (z.ai BASE 미사용)', async () => {
    const fetchMock = mockFetchOk(makeVerboseJsonResponse());
    vi.stubGlobal('fetch', fetchMock);

    // z.ai 환경변수가 설정돼 있어도 무시해야 함
    process.env.ZAI_BASE_URL = 'https://open.bigmodel.cn/api/coding/paas/v4';

    const provider = new WhisperApiProvider();
    await provider.transcribe(Buffer.from('audio'));

    const calledUrl = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    expect(calledUrl).toContain('api.openai.com');
    expect(calledUrl).not.toContain('bigmodel.cn');

    delete process.env.ZAI_BASE_URL;
  });

  it('fetch가 비-OK(401)면 에러를 throw한다', async () => {
    vi.stubGlobal('fetch', mockFetchError(401));
    const provider = new WhisperApiProvider();
    await expect(provider.transcribe(Buffer.from('audio'))).rejects.toThrow();
  });
});
