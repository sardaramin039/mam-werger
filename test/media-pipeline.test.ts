import { describe, it, expect, beforeEach, vi } from 'vitest';

const mockCreate = vi.fn();
const mockUpload = vi.fn();
const mockGet = vi.fn();
const mockDelete = vi.fn();

vi.mock('../server/geminiKeyPool', async () => {
  const actual = await vi.importActual<typeof import('../server/geminiKeyPool')>(
    '../server/geminiKeyPool'
  );
  return {
    ...actual,
    withGeminiRotation: async (operation: (ai: any) => Promise<any>) =>
      operation({
        interactions: { create: mockCreate },
        files: {
          upload: mockUpload,
          get: mockGet,
          delete: mockDelete,
        },
      }),
  };
});

import { executeMediaInteraction, INLINE_MEDIA_MAX_BYTES } from '../server/mediaPipeline';

describe('Resilient MediaPipeline (Files API + Multi-Model Failover)', () => {
  beforeEach(() => {
    mockCreate.mockReset();
    mockUpload.mockReset();
    mockGet.mockReset();
    mockDelete.mockReset();
    mockDelete.mockResolvedValue({});
  });

  it('uses inline base64 for media <= 4 MB on primary model', async () => {
    const smallB64 = Buffer.alloc(1024, 1).toString('base64');
    mockCreate.mockResolvedValueOnce({
      output_text: '{"fullSourceTranscript":"hi","fullTranslation":"سڵاو","segments":[]}',
    });

    const res = await executeMediaInteraction({
      mediaBase64: smallB64,
      mimeType: 'audio/wav',
      mediaBlockType: 'audio',
      fileName: 'clip.wav',
      prompt: 'Transcribe',
      models: ['gemini-helium', 'gemini-2.5-flash'],
      thinkingLevel: 'low',
    });

    expect(res.transport).toBe('inline');
    expect(res.modelUsed).toBe('gemini-helium');
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockCreate.mock.calls[0][0].input[0]).toMatchObject({
      type: 'audio',
      mime_type: 'audio/wav',
      data: smallB64,
    });
  });

  it('uploads media > 4 MB via Gemini Files API, polls until ACTIVE, and cleans up remote file', async () => {
    const bigB64 = Buffer.alloc(INLINE_MEDIA_MAX_BYTES + 256, 2).toString('base64');
    mockUpload.mockResolvedValueOnce({
      name: 'files/abc123',
      uri: 'https://generativelanguage.googleapis.com/v1beta/files/abc123',
      mimeType: 'video/mp4',
      state: 'PROCESSING',
    });
    mockGet.mockResolvedValueOnce({
      name: 'files/abc123',
      uri: 'https://generativelanguage.googleapis.com/v1beta/files/abc123',
      mimeType: 'video/mp4',
      state: 'ACTIVE',
    });
    mockCreate.mockResolvedValueOnce({
      output_text: '{"fullSourceTranscript":"ok","fullTranslation":"باشە","segments":[]}',
    });

    const res = await executeMediaInteraction({
      mediaBase64: bigB64,
      mimeType: 'video/mp4',
      mediaBlockType: 'video',
      fileName: 'lecture.mp4',
      prompt: 'Translate video',
      models: ['gemini-helium', 'gemini-2.5-flash'],
      thinkingLevel: 'low',
    });

    expect(res.transport).toBe('files_api');
    expect(res.modelUsed).toBe('gemini-helium');
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockCreate.mock.calls[0][0].input[0]).toMatchObject({
      type: 'video',
      mime_type: 'video/mp4',
      uri: 'https://generativelanguage.googleapis.com/v1beta/files/abc123',
    });
    expect(mockCreate.mock.calls[0][0].input[0].data).toBeUndefined();
    expect(mockDelete).toHaveBeenCalledWith({ name: 'files/abc123' });
  });

  it('automatically fails over to gemini-2.5-flash when primary model returns 503', async () => {
    const smallB64 = Buffer.alloc(512, 3).toString('base64');
    const err503: any = new Error('Model overloaded');
    err503.status = 503;

    mockCreate
      .mockRejectedValueOnce(err503)
      .mockResolvedValueOnce({
        output_text: '{"fullSourceTranscript":"hello","fullTranslation":"سڵاو","segments":[]}',
      });

    const res = await executeMediaInteraction({
      mediaBase64: smallB64,
      mimeType: 'audio/mp3',
      mediaBlockType: 'audio',
      prompt: 'Translate audio',
      models: ['gemini-helium', 'gemini-2.5-flash', 'gemini-3.1-flash-lite'],
      thinkingLevel: 'low',
    });

    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(mockCreate.mock.calls[0][0].model).toBe('gemini-helium');
    expect(mockCreate.mock.calls[1][0].model).toBe('gemini-2.5-flash');
    expect(res.modelUsed).toBe('gemini-2.5-flash');
  });

  it('retries without optional response_format/thinking_level if model rejects schema with 400', async () => {
    const smallB64 = Buffer.alloc(512, 4).toString('base64');
    const schemaErr: any = new Error('API error occurred');
    schemaErr.statusCode = 400;
    schemaErr.body = JSON.stringify({
      error: { status: 'INVALID_ARGUMENT', message: 'Invalid response_format schema' },
    });

    mockCreate
      .mockRejectedValueOnce(schemaErr)
      .mockResolvedValueOnce({
        output_text: '```json\n{"fullSourceTranscript":"done","fullTranslation":"تەواو","segments":[]}\n```',
      });

    const res = await executeMediaInteraction({
      mediaBase64: smallB64,
      mimeType: 'audio/wav',
      mediaBlockType: 'audio',
      prompt: 'Translate',
      models: ['gemini-helium'],
      thinkingLevel: 'low',
      responseFormat: { type: 'text', mime_type: 'application/json', schema: {} },
    });

    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(mockCreate.mock.calls[0][0].response_format).toBeDefined();
    expect(mockCreate.mock.calls[1][0].response_format).toBeUndefined();
    expect(mockCreate.mock.calls[1][0].generation_config).toBeUndefined();
    expect(res.outputText).toContain('تەواو');
  });
});

import {
  sanitizeMediaSegments,
  parseSrtTimestampToMs,
  parseCompactTimedLines,
} from '../server/mediaHelpers';

describe('Deterministic subtitle timestamp sanitizer (sanitizeMediaSegments)', () => {
  it('fixes overlaps, negative durations, empty cues, and clamps to durationSeconds', () => {
    const cleaned = sanitizeMediaSegments(
      [
        {
          index: 1,
          start: '00:00:01,000',
          end: '00:00:05,000',
          speaker: 'Speaker 1',
          sourceText: 'Hello world',
          translatedText: 'سڵاو جیهان',
        },
        {
          index: 2,
          start: '00:00:03,500', // overlaps previous cue!
          end: '00:00:03,000', // negative duration!
          speaker: 'Speaker 2',
          sourceText: 'Welcome back',
          translatedText: 'بەخێربێنەوە',
        },
        {
          index: 3,
          start: '00:00:08,000',
          end: '00:00:10,000',
          speaker: '',
          sourceText: '   ',
          translatedText: '   ',
        },
        {
          index: 4,
          start: '00:00:09,000',
          end: '00:00:18,000', // exceeds 12s media duration!
          speaker: 'Speaker 1',
          sourceText: 'Final line',
          translatedText: 'دواین دێڕ',
        },
      ],
      12
    );

    expect(cleaned).toHaveLength(3);
    expect(cleaned.map((c) => c.index)).toEqual([1, 2, 3]);
    expect(cleaned[0].start).toBe('00:00:01,000');
    expect(cleaned[0].end).toBe('00:00:05,000');

    const c2Start = parseSrtTimestampToMs(cleaned[1].start)!;
    const c2End = parseSrtTimestampToMs(cleaned[1].end)!;
    expect(c2Start).toBeGreaterThanOrEqual(5000);
    expect(c2End).toBeGreaterThan(c2Start);

    const c3Start = parseSrtTimestampToMs(cleaned[2].start)!;
    const c3End = parseSrtTimestampToMs(cleaned[2].end)!;
    expect(c3Start).toBeGreaterThanOrEqual(c2End);
    expect(c3End).toBeLessThanOrEqual(12000);
  });

  it('parses compact pipe-formatted timed lines including MM:SS and speaker prefixes', () => {
    const raw = [
      '```text',
      '00:07,046 --> 00:14,046 | Welcome to Stanford.',
      '00:00:15,103 --> 00:00:21,550 | [Speaker 1] Thank you everyone.',
      '2. 00:22.000 -> 00:25.500 | [Dr. Aras] Let us begin.',
      '```',
    ].join('\n');

    const parsed = parseCompactTimedLines(raw);
    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toMatchObject({
      index: 1,
      start: '00:00:07,046',
      end: '00:00:14,046',
      speaker: '',
      sourceText: 'Welcome to Stanford.',
    });
    expect(parsed[1]).toMatchObject({
      index: 2,
      start: '00:00:15,103',
      end: '00:00:21,550',
      speaker: 'Speaker 1',
      sourceText: 'Thank you everyone.',
    });
    expect(parsed[2]).toMatchObject({
      index: 3,
      start: '00:00:22,000',
      end: '00:00:25,500',
      speaker: 'Dr. Aras',
      sourceText: 'Let us begin.',
    });
  });

  it('passes retries: none to interactions.create so stalled models fail over immediately', async () => {
    mockCreate.mockReset();
    mockCreate.mockResolvedValueOnce({ output_text: '{"segments":[]}' });
    const smallB64 = Buffer.alloc(128, 5).toString('base64');

    await executeMediaInteraction({
      mediaBase64: smallB64,
      mimeType: 'audio/wav',
      mediaBlockType: 'audio',
      prompt: 'Transcribe',
      models: ['gemini-3-flash-preview'],
    });

    expect(mockCreate.mock.calls[0][1]?.retries).toEqual({ strategy: 'none' });
  });
});

