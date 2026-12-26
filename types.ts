export interface PageBlock {
  type:
    | "heading"
    | "paragraph"
    | "footnote"
    | "citation"
    | "header"
    | "footer"
    | "table"
    | "figure";

  text: string;
  pageNumber: number;
  bbox: [number, number, number, number];
  confidence: number;
}

export enum Language {
  ENGLISH = 'ئینگلیزی (English)',
  KURDISH = 'کوردی (Kurdish Sorani)',
  ARABIC = 'عەرەبی (Arabic)',
  PERSIAN = 'فارسی (Persian)',
  TURKISH = 'تورکی (Turkish)',
  FRENCH = 'فەرەنسی (French)',
  GERMAN = 'ئەڵمانی (German)',
  SPANISH = 'ئیسپانی (Spanish)',
  CHINESE = 'چینی (Chinese)',
  PORTUGUESE = 'پورتوگالی (Portuguese)',
  JAPANESE = 'ژاپۆنی (Japanese)',
  RUSSIAN = 'ڕووسی (Russian)',
  HINDI = 'هیندی (Hindi)',
  ITALIAN = 'ئیتاڵی (Italian)',
  KOREAN = 'کۆری (Korean)',
  DUTCH = 'هۆڵەندی (Dutch)',
  GREEK = 'یۆنانی (Greek)',
  SWEDISH = 'سویدی (Swedish)',
  VIETNAMESE = 'ڤێتنامی (Vietnamese)',
  THAI = 'تایلەندی (Thai)',
  INDONESIAN = 'ئیندۆنیزی (Indonesian)',
}

export enum SourceLanguage {
  AUTO = 'خۆکار (Auto-Detect)',
  ENGLISH = 'ئینگلیزی (English)',
  KURDISH = 'کوردی (Kurdish)',
  ARABIC = 'عەرەبی (Arabic)',
  PERSIAN = 'فارسی (Persian)',
  TURKISH = 'تورکی (Turkish)',
  FRENCH = 'فەرەنسی (French)',
  GERMAN = 'ئەڵمانی (German)',
  SPANISH = 'ئیسپانی (Spanish)',
  CHINESE = 'چینی (Chinese)',
  PORTUGUESE = 'پورتوگالی (Portuguese)',
  JAPANESE = 'ژاپۆنی (Japanese)',
  RUSSIAN = 'ڕووسی (Russian)',
  HINDI = 'هیندی (Hindi)',
  ITALIAN = 'ئیتاڵی (Italian)',
  KOREAN = 'کۆری (Korean)',
  DUTCH = 'هۆڵەندی (Dutch)',
  GREEK = 'یۆنانی (Greek)',
  SWEDISH = 'سویدی (Swedish)',
  VIETNAMESE = 'ڤێتنامی (Vietnamese)',
  THAI = 'تایلەندی (Thai)',
  INDONESIAN = 'ئیندۆنیزی (Indonesian)',
}

export enum QualityMode {
  STANDARD = 'Standard (Flash)',
  HIGH_FIDELITY = 'High Fidelity (Pro)',
}

export enum TranslationStyle {
  AUTOMATIC = 'Auto-Detect',
  SIMPLIFIED = 'Simple/Easy',
  FORMAL = 'Formal/Standard',
  ACADEMIC = 'Academic/Formal',
  POETIC = 'Poetic/Literary',
  LEGAL = 'Legal/Strict',
  JOURNALISTIC = 'Journalistic/News',
}

export interface HistoryItem {
  id: string;
  sourceContent: string;
  translatedContent: string;
  phoneticTranscription?: string;
  sourceLang: SourceLanguage;
  targetLang: Language;
  inputType: InputType;
  timestamp: number;
}

export const getLanguageDirection = (lang: Language | SourceLanguage): 'rtl' | 'ltr' => {
  const rtlLanguages = [
    Language.ARABIC, SourceLanguage.ARABIC,
    Language.KURDISH, SourceLanguage.KURDISH,
    Language.PERSIAN, SourceLanguage.PERSIAN,
    SourceLanguage.AUTO
  ];
  
  if (rtlLanguages.includes(lang as any)) return 'rtl';
  return 'ltr';
};

export const swapLanguagePair = (
  sourceLang: SourceLanguage,
  targetLang: Language
): { sourceLang: SourceLanguage; targetLang: Language } | null => {
  if (sourceLang === SourceLanguage.AUTO) return null;

  const sourceValues = Object.values(SourceLanguage);
  const targetValues = Object.values(Language);

  const nextSource =
    targetLang === Language.KURDISH
      ? SourceLanguage.KURDISH
      : sourceValues.includes(targetLang as unknown as SourceLanguage)
      ? (targetLang as unknown as SourceLanguage)
      : sourceLang;

  const nextTarget =
    sourceLang === SourceLanguage.KURDISH
      ? Language.KURDISH
      : targetValues.includes(sourceLang as unknown as Language)
      ? (sourceLang as unknown as Language)
      : targetLang;

  return { sourceLang: nextSource, targetLang: nextTarget };
};

export enum KurdishDialect {
  SORANI = 'Sorani',
  KURMANJI = 'Kurmanji',
  BADINI = 'Badini',
  HEWLERI = 'Hewleri',
  MUKRYANI = 'Mukryani',
}

export interface TranslationSegment {
  id: string;
  sourceText: string;
  targetText?: string;
  sequenceIndex: number;
  qualityScore?: number;
  approved?: boolean;
}

export interface TranslationDocument {
  id: string;
  title: string;
  mimeType: string;
  segments: TranslationSegment[];
  metadata: TranslationMetadata;
}

export interface TranslationMetadata {
  sourceLang: SourceLanguage;
  targetLang: Language;
  dialect?: KurdishDialect;
  domain: string;
  qualityMode: QualityMode;
  style: TranslationStyle;
  timestamp: number;
  modelUsed?: string;
  estimatedTokens?: number;
}

export interface TranslationIssue {
  type: 'omission' | 'addition' | 'number_mismatch' | 'name_mismatch' | 'citation_altered' | 'terminology' | 'grammar' | 'formatting';
  severity: 'low' | 'medium' | 'high';
  message: string;
  segmentId?: string;
  suggestion?: string;
}

export interface TranslationQualityReport {
  overallScore: number; // 0 to 100
  accuracyScore: number;
  completenessScore: number;
  terminologyScore: number;
  grammarScore: number;
  formattingScore: number;
  issues: TranslationIssue[];
}

export interface TerminologyEntry {
  id: string;
  sourceTerm: string;
  targetTerm: string;
  languagePair: string;
  domain: string;
  definition?: string;
  notes?: string;
  status: 'draft' | 'approved' | 'rejected';
  approvedByUser?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface TranslationMemoryEntry {
  id: string;
  sourceSegment: string;
  targetSegment: string;
  sourceLanguage: SourceLanguage;
  targetLanguage: Language;
  domain: string;
  context?: string;
  quality: number;
  approved: boolean;
  createdAt: number;
}

export enum TranslationMode {
  UNIFIED = 'unified',
  IMAGE = 'image',
  MEDIA = 'media',
  PROJECTS = 'projects',
  LIBRARY = 'library',
}

export type InputType = 'text' | 'file' | 'link' | 'document' | 'live' | 'audio' | 'video';

export interface MediaSegment {
  index: number;
  start: string;
  end: string;
  speaker?: string;
  sourceText: string;
  translatedText: string;
}

export interface MediaTranslationResponse {
  detectedLanguage: string;
  durationEstimate?: string;
  mediaType: 'audio' | 'video';
  mode: 'translate' | 'transcribe';
  fullSourceTranscript: string;
  fullTranslation: string;
  segments: MediaSegment[];
  srt: string;
  vtt: string;
}

export interface TranslationRequest {
  content: string | File;
  inputType: InputType;
  sourceLang: SourceLanguage;
  targetLang: Language;
  instructions?: string;
  useThinking?: boolean;
  useMaps?: boolean;
}

export interface LibraryItem {
  id: string;
  source_content: string; // Text or File Name/URL
  translated_content: string;
  source_lang: string;
  target_lang: string;
  input_type: string;
  created_at: string;
  file_url?: string; // New field for the file link
  status?: 'Draft' | 'In Review' | 'Approved' | 'Archived';
  tags?: string[];
  is_favorite?: boolean;
  project_id?: string;
}
