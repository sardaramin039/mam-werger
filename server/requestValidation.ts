import { z } from "zod";

export const ALLOWED_YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

export const VALID_TTS_VOICES = ["Puck", "Charon", "Kore", "Fenrir", "Zephyr"] as const;

export const sanitizeUntrustedPromptMarkers = (text: string): string =>
  text
    .replace(/<<<\s*(?:END|SOURCE|SEG_[^>]*|CUE_[^>]*)\s*>>>/gi, (m) =>
      m.replace("<<<", "< < <").replace(">>>", "> > >")
    )
    .replace(
      /---\s*(?:END OF SOURCE CONTENT|SOURCE CONTENT TO TRANSLATE|END SOURCE POEM|SOURCE POEM)\s*---/gi,
      "[boundary-marker]"
    );

export const isValidYouTubeUrl = (rawUrl: string): boolean => {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    return ALLOWED_YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
};

export const poetryOptionsSchema = z
  .object({
    preserveMeterAndRhyme: z.boolean().optional(),
    preserveWordplayAndMusic: z.boolean().optional(),
    includePoeticAnalysis: z.boolean().optional(),
  })
  .optional();

export const glossaryEntrySchema = z.object({
  source: z.string().trim().min(1).max(300),
  target: z.string().trim().min(1).max(300),
  context: z.string().trim().max(500).optional(),
});

export const entityEntrySchema = z.object({
  source: z.string().trim().min(1).max(200),
  target: z.string().trim().min(1).max(200),
  type: z.string().trim().max(60).optional(),
});

export const translateRequestSchema = z.object({
  content: z.string().max(150_000).optional().default(""),
  inputType: z
    .enum(["text", "file", "link", "document", "live", "audio", "video"])
    .optional()
    .default("text"),
  sourceLang: z.string().max(120).optional().default("Auto-Detect"),
  targetLang: z.string().max(120).optional().default("Kurdish Sorani"),
  instructions: z.string().max(25_000).optional().default(""),
  useThinking: z.boolean().optional().default(false),
  deepAudit: z.boolean().optional().default(false),
  glossary: z.array(glossaryEntrySchema).max(200).optional(),
  useMaps: z.boolean().optional().default(false),
  quality: z.string().max(100).optional(),
  style: z.string().max(100).optional().default("Auto-Detect"),
  domain: z.string().max(120).optional().default(""),
  poetryOptions: poetryOptionsSchema,
  showInsights: z.boolean().optional().default(false),
  smartGrammar: z.boolean().optional().default(true),
  culturalInsights: z.boolean().optional().default(false),
  password: z.string().max(200).optional(),
  fileData: z.string().optional(),
  mimeType: z.string().max(200).optional(),
  fileName: z.string().max(500).optional(),
  taskMode: z.enum(["translate", "ocr", "describe", "transcribe"]).optional().default("translate"),
});

export const mediaTranslateRequestSchema = z.object({
  mediaData: z.string().min(1).max(140 * 1024 * 1024),
  mimeType: z.string().max(200).optional().default(""),
  fileName: z.string().max(500).optional().default("media"),
  sourceLang: z.string().max(120).optional().default("Auto-Detect"),
  targetLang: z.string().max(120).optional().default("Kurdish (Kurdish Sorani)"),
  mode: z.enum(["translate", "transcribe"]).optional().default("translate"),
  identifySpeakers: z.boolean().optional().default(true),
  style: z.string().max(100).optional().default("Auto-Detect"),
  domain: z.string().max(120).optional().default(""),
  poetryOptions: poetryOptionsSchema,
  instructions: z.string().max(25_000).optional().default(""),
  durationSeconds: z.number().finite().positive().max(86_400).optional(),
});

export const youtubeTranscriptRequestSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine(isValidYouTubeUrl, {
      message: "تکایە بەستەرێکی دروستی یوتیوب بنێرە (youtube.com یان youtu.be).",
    }),
  includeSegments: z.boolean().optional().default(false),
});

export const generateSpeechRequestSchema = z.object({
  text: z.string().trim().min(1).max(20_000),
  language: z.string().trim().min(1).max(100),
  voice: z.string().max(50).optional(),
});

export const extractTermsRequestSchema = z.object({
  text: z.string().trim().min(1).max(50_000),
  sourceLang: z.string().max(120).optional().default("Auto-Detect"),
  targetLang: z.string().max(120).optional().default("Kurdish (Sorani)"),
});

export const submitBookRequestSchema = z.object({
  title: z.string().trim().min(1).max(200),
  fileType: z.string().trim().max(40).optional().default("txt"),
  content: z.string().trim().min(1).max(2_000_000),
  projectId: z.string().trim().max(120).optional(),
  sourceLang: z.string().trim().max(120).optional().default("Auto-Detect"),
  targetLang: z.string().trim().max(120).optional().default("Kurdish (Sorani)"),
  style: z.string().trim().max(100).optional().default("Formal"),
  domain: z.string().trim().max(120).optional().default("academic"),
  instructions: z.string().max(10_000).optional().default(""),
  chunkSize: z.number().int().min(400).max(8000).optional().default(4200),
  glossary: z.array(glossaryEntrySchema).max(500).optional(),
  entities: z.array(entityEntrySchema).max(500).optional(),
  deepAudit: z.boolean().optional().default(false),
});

export const createJobRequestSchema = z.object({
  type: z
    .enum(["TRANSLATION", "PDF", "OCR", "DOCX", "AUDIO", "VIDEO", "SUBTITLE", "YOUTUBE", "EXPORT"])
    .optional()
    .default("TRANSLATION"),
  priority: z.enum(["low", "normal", "high", "urgent"]).optional().default("normal"),
  projectId: z.string().trim().max(120).optional(),
  metadata: z.record(z.string(), z.any()).optional(),
});

export interface ConcurrencyGuard {
  tryAcquire: () => (() => void) | null;
  getInFlightCount: () => number;
}

export function createConcurrencyGuard(maxConcurrent: number): ConcurrencyGuard {
  const safeMax = Math.max(1, Math.floor(maxConcurrent || 1));
  let inFlight = 0;

  return {
    tryAcquire() {
      if (inFlight >= safeMax) {
        return null;
      }
      inFlight += 1;
      let released = false;
      return () => {
        if (!released) {
          released = true;
          inFlight = Math.max(0, inFlight - 1);
        }
      };
    },
    getInFlightCount() {
      return inFlight;
    },
  };
}
