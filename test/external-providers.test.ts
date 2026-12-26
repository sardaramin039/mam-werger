import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  getExternalProvidersStatus,
  tryExternalTextFallback,
  tryGroqWhisperTranscribe,
  GROQ_WHISPER_MAX_BYTES,
} from "../server/externalProviders";

const ORIGINAL_ENV = { ...process.env };

function restoreEnv() {
  for (const key of [
    "GROQ_API_KEY",
    "GROQ_MODELS",
    "GROQ_MODEL",
    "GROQ_WHISPER_MODEL",
    "OPENROUTER_API_KEY",
    "OPENROUTER_MODELS",
    "OPENROUTER_MODEL",
  ]) {
    if (ORIGINAL_ENV[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = ORIGINAL_ENV[key];
    }
  }
}

describe("externalProviders (Groq & OpenRouter :free)", () => {
  beforeEach(() => {
    delete process.env.GROQ_API_KEY;
    delete process.env.GROQ_MODELS;
    delete process.env.GROQ_MODEL;
    delete process.env.GROQ_WHISPER_MODEL;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_MODELS;
    delete process.env.OPENROUTER_MODEL;
  });

  afterEach(() => {
    restoreEnv();
    vi.restoreAllMocks();
  });

  it("reports configured=false with zero secrets when env keys are unset", async () => {
    const status = getExternalProvidersStatus();
    expect(status.groq.configured).toBe(false);
    expect(status.openrouter.configured).toBe(false);
    expect(status.groq.chatModels.length).toBeGreaterThan(0);
    expect(status.openrouter.models.length).toBeGreaterThan(0);
    expect(JSON.stringify(status)).not.toMatch(/gsk_|sk-or-v1-|apiKey/i);

    const res = await tryExternalTextFallback({ input: "Hello world" });
    expect(res).toBeNull();

    const whisper = await tryGroqWhisperTranscribe({
      mediaBase64: Buffer.from("fake-audio").toString("base64"),
      mimeType: "audio/mpeg",
    });
    expect(whisper).toBeNull();
  });

  it("skips non-string multimodal inputs and tool-grounded requests", async () => {
    process.env.GROQ_API_KEY = "gsk_test_fake_key_123456";
    const fetchMock = vi.fn();

    const nonString = await tryExternalTextFallback({
      input: [{ type: "image", data: "abc" }],
      fetchImpl: fetchMock as any,
    });
    expect(nonString).toBeNull();

    const withTools = await tryExternalTextFallback({
      input: "Search latest news",
      tools: [{ type: "google_search" }],
      fetchImpl: fetchMock as any,
    });
    expect(withTools).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails over from Groq 429 to OpenRouter :free and redacts keys in warnings", async () => {
    const fakeGroqKey = "gsk_supersecretgroqkeyvalue999";
    const fakeOrKey = "sk-or-v1-supersecretorkeyvalue999";
    process.env.GROQ_API_KEY = fakeGroqKey;
    process.env.GROQ_MODELS = "llama-3.3-70b-versatile";
    process.env.OPENROUTER_API_KEY = fakeOrKey;
    process.env.OPENROUTER_MODELS = "google/gemma-3-27b-it:free";

    const status = getExternalProvidersStatus();
    expect(status.groq.configured).toBe(true);
    expect(status.openrouter.configured).toBe(true);
    expect(JSON.stringify(status)).not.toContain(fakeGroqKey);
    expect(JSON.stringify(status)).not.toContain(fakeOrKey);

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    const fetchMock = vi.fn(async (url: string | URL) => {
      const target = String(url);
      if (target.includes("api.groq.com")) {
        return new Response(`Rate limit reached for key ${fakeGroqKey}`, { status: 429 });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "سڵاو لە تۆ" } }],
          usage: { prompt_tokens: 12, completion_tokens: 6 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const attempted: string[] = [];
    const result = await tryExternalTextFallback({
      input: "Hello to you",
      systemInstruction: "Translate to Kurdish Sorani.",
      onAttemptModel: (m) => attempted.push(m),
      fetchImpl: fetchMock as any,
    });

    expect(result).not.toBeNull();
    expect(result?.provider).toBe("openrouter");
    expect(result?.modelUsed).toBe("openrouter/google/gemma-3-27b-it:free");
    expect(result?.outputText).toBe("سڵاو لە تۆ");
    expect(result?.sdkUsage).toEqual({
      total_input_tokens: 12,
      total_output_tokens: 6,
    });
    expect(attempted).toEqual([
      "groq/llama-3.3-70b-versatile",
      "openrouter/google/gemma-3-27b-it:free",
    ]);

    const loggedWarnings = warnSpy.mock.calls.flat().join(" ");
    expect(loggedWarnings).not.toContain(fakeGroqKey);
    expect(loggedWarnings).toContain("[REDACTED]");
    expect(infoSpy).toHaveBeenCalled();
  });

  it("retries without response_format when a model rejects JSON mode with HTTP 400", async () => {
    process.env.GROQ_API_KEY = "gsk_test_json_retry_key_12345";
    process.env.GROQ_MODELS = "llama-3.3-70b-versatile";

    const requestBodies: any[] = [];
    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body || "{}"));
      requestBodies.push(parsed);
      if (parsed.response_format) {
        return new Response("json_object unsupported", { status: 400 });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"translation":"سڵاو"}' } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const result = await tryExternalTextFallback({
      input: "Hello",
      responseFormat: { mime_type: "application/json" },
      fetchImpl: fetchMock as any,
    });

    expect(requestBodies.length).toBe(2);
    expect(requestBodies[0].response_format).toEqual({ type: "json_object" });
    expect(requestBodies[1].response_format).toBeUndefined();
    expect(result?.outputText).toBe('{"translation":"سڵاو"}');
  });

  it("parses Groq Whisper verbose_json segments and skips buffers above max size", async () => {
    process.env.GROQ_API_KEY = "gsk_test_whisper_key_123456";
    vi.spyOn(console, "info").mockImplementation(() => {});

    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      expect(String(url)).toContain("api.groq.com/openai/v1/audio/transcriptions");
      expect(init?.body).toBeInstanceOf(FormData);
      return new Response(
        JSON.stringify({
          text: "First sentence. Second sentence.",
          language: "english",
          duration: 6.4,
          segments: [
            { start: 0, end: 3.1, text: "First sentence." },
            { start: 3.1, end: 6.4, text: "Second sentence." },
            { start: 6.4, end: 6.5, text: "   " },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const okRes = await tryGroqWhisperTranscribe({
      mediaBase64: Buffer.from("small-audio-bytes").toString("base64"),
      mimeType: "audio/mpeg",
      fileName: "sample.mp3",
      sourceLang: "English",
      fetchImpl: fetchMock as any,
    });

    expect(okRes).not.toBeNull();
    expect(okRes?.modelUsed).toBe("groq/whisper-large-v3-turbo");
    expect(okRes?.language).toBe("english");
    expect(okRes?.durationSeconds).toBe(6.4);
    expect(okRes?.segments).toEqual([
      { start: 0, end: 3.1, text: "First sentence." },
      { start: 3.1, end: 6.4, text: "Second sentence." },
    ]);

    const oversizeMock = vi.fn();
    const hugeBase64 = Buffer.alloc(GROQ_WHISPER_MAX_BYTES + 16).toString("base64");
    const oversizeRes = await tryGroqWhisperTranscribe({
      mediaBase64: hugeBase64,
      mimeType: "audio/mpeg",
      fetchImpl: oversizeMock as any,
    });
    expect(oversizeRes).toBeNull();
    expect(oversizeMock).not.toHaveBeenCalled();
  });
});
