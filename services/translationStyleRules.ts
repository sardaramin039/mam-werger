export interface PoetryOptions {
  preserveMeterAndRhyme?: boolean;
  preserveWordplayAndMusic?: boolean;
  includePoeticAnalysis?: boolean;
}

export const DEFAULT_POETRY_OPTIONS: PoetryOptions = {
  preserveMeterAndRhyme: true,
  preserveWordplayAndMusic: true,
  includePoeticAnalysis: false,
};

export interface StyleDirectiveOptions {
  style?: string;
  targetLang?: string;
  domain?: string;
  poetryOptions?: PoetryOptions;
}

export const ACADEMIC_DOMAINS: Array<{ id: string; label: string; english: string }> = [
  { id: 'general', label: 'ئەکادیمی گشتی', english: 'General Academic' },
  { id: 'medicine', label: 'پزیشکی و زیندەزانی', english: 'Medicine & Biology' },
  { id: 'law', label: 'یاسا و زانستە سیاسییەکان', english: 'Law & Political Science' },
  { id: 'physics_math', label: 'فیزیا، کیمیا و ماتماتیک', english: 'Physics, Chemistry & Mathematics' },
  { id: 'engineering_cs', label: 'ئەندازیاری و کۆمپیوتەر', english: 'Engineering & Computer Science' },
  { id: 'history_soc', label: 'مێژوو و کۆمەڵناسی', english: 'History & Sociology' },
  { id: 'philosophy', label: 'فەلسەفە و لۆژیک', english: 'Philosophy & Logic' },
  { id: 'linguistics_lit', label: 'زمانەوانی و ئەدەب', english: 'Linguistics & Literature' },
  { id: 'theology', label: 'ئایین، فقه و ئیلاهییات', english: 'Islamic Studies, Fiqh & Theology' },
  { id: 'economics', label: 'ئابووری و بەڕێوەبردن', english: 'Economics & Management' },
  { id: 'psychology', label: 'دەروونناسی و پەروەردە', english: 'Psychology & Education' },
];

export const REGISTER_SHORT_META = {
  SIMPLIFIED: {
    value: 'Simple/Easy',
    label: 'سادە و ڕۆژانە',
    shortDesc: 'زمانی قسەکردن و تێگەیشتنی خێرا بۆ هەموو خوێنەرێک، بێ زاراوەی قورس.',
  },
  FORMAL: {
    value: 'Formal/Standard',
    label: 'فەرمی و ستاندارد',
    shortDesc: 'زمانی ستانداردی نووسین، ڕێک و بێلایەن بۆ بەڵگەنامە و نووسینی فەرمی.',
  },
  ACADEMIC: {
    value: 'Academic/Formal',
    label: 'زانستی و ئەکادیمی',
    shortDesc: 'زاراوەی وردی بوارە زانستییەکە، پاراستنی بەڵگە، سەرچاوە و ئاستی دڵنیایی.',
  },
  POETIC: {
    value: 'Poetic/Literary',
    label: 'هۆنراوە و شیعری',
    shortDesc: 'کێش، سەروا، ڕەدیف، وشکاری، مۆسیقای شیعری، ڕەوانبێژی و هونەرە شیعرییەکان.',
  },
} as const;

export type NormalizedRegister = 'SIMPLIFIED' | 'FORMAL' | 'ACADEMIC' | 'POETIC' | 'LEGAL' | 'JOURNALISTIC' | 'AUTO';

export const normalizeRegister = (style?: string): NormalizedRegister => {
  const s = (style || '').trim().toLowerCase();
  if (!s || s === 'auto-detect' || s === 'auto') return 'AUTO';
  if (s.includes('simple') || s.includes('easy') || s.includes('سادە') || s.includes('ڕۆژانە') || s.includes('everyday')) {
    return 'SIMPLIFIED';
  }
  if (s.includes('poet') || s.includes('liter') || s.includes('هۆنراوە') || s.includes('شیعر')) {
    return 'POETIC';
  }
  if (s.includes('academic') || s.includes('scient') || s.includes('زانستی') || s.includes('ئەکادیمی')) {
    return 'ACADEMIC';
  }
  if (s.includes('formal') || s.includes('standard') || s.includes('فەرمی') || s.includes('ستاندارد')) {
    return 'FORMAL';
  }
  if (s.includes('legal') || s.includes('یاسا')) {
    return 'LEGAL';
  }
  if (s.includes('journal') || s.includes('news') || s.includes('ڕۆژنامە')) {
    return 'JOURNALISTIC';
  }
  return 'AUTO';
};

export const getRegisterLabelKu = (style?: string): string => {
  const reg = normalizeRegister(style);
  switch (reg) {
    case 'SIMPLIFIED':
      return REGISTER_SHORT_META.SIMPLIFIED.label;
    case 'FORMAL':
      return REGISTER_SHORT_META.FORMAL.label;
    case 'ACADEMIC':
      return REGISTER_SHORT_META.ACADEMIC.label;
    case 'POETIC':
      return REGISTER_SHORT_META.POETIC.label;
    case 'LEGAL':
      return 'یاسایی و ورد';
    case 'JOURNALISTIC':
      return 'ڕۆژنامەوانی';
    default:
      return 'خۆکار';
  }
};

/**
 * Shared single-source-of-truth prompt directive generator used by both client promptEngine
 * and server /api/translate & /api/media/translate routes.
 */
export const buildStyleDirective = (options: StyleDirectiveOptions): string => {
  const { style, targetLang = '', domain = '', poetryOptions } = options;
  const reg = normalizeRegister(style);
  const isKurdish = /kurd|کوردی|sorani|سۆرانی/i.test(targetLang);

  if (reg === 'SIMPLIFIED') {
    return [
      '### REGISTER: SIMPLE & EVERYDAY CONVERSATIONAL LANGUAGE (وەرگێڕانی سادە و زمانی ڕۆژانە) ###',
      '- Write in natural, clear, warm, everyday spoken-style language that any general reader understands instantly.',
      '- Use short, direct sentences, active voice, and familiar daily vocabulary.',
      '- Break down convoluted phrasing into easy, readable sentences WITHOUT omitting any fact, number, name, date, or meaning.',
      isKurdish
        ? '- For Kurdish Sorani: use clear, living everyday Sorani (ک، ی، ێ، ڕ، ڵ، ۆ، ە). Replace stiff, archaic, Arabicized, or bureaucratic words with natural daily Kurdish equivalents.'
        : '- Avoid stiff bureaucracy, archaic constructions, and unnecessary jargon.',
      '- STRICTLY FORBIDDEN: heavy academic jargon, rigid chancery/officialese syntax, archaic literary words, or poetic meter/rhyme.',
      '- Keep 100% factual fidelity — simplify the REGISTER and wording only, never summarize or drop content.',
    ].join('\n');
  }

  if (reg === 'FORMAL') {
    return [
      '### REGISTER: FORMAL & STANDARD WRITTEN LANGUAGE (وەرگێڕانی فەرمی و زمانی ستاندارد) ###',
      '- Write in polished, authoritative, neutral standard written language suitable for official documents, formal reports, press releases, institutional correspondence, and standard published prose.',
      '- Maintain dignified tone, balanced syntax, precise punctuation, and standardized spelling throughout.',
      isKurdish
        ? '- For Kurdish Sorani: enforce strict Standard Written Sorani (کوردیی ستاندارد / پێوەر) using standard Kurdish orthography (ک، ی، ێ، ڕ، ڵ، ۆ، ە). Zero colloquial slang, zero casual spoken contractions, zero inconsistent spelling.'
        : '- Avoid slang, contractions, conversational fillers, and overly ornate poetic metaphors.',
      '- Preserve official titles, institutional names, dates, numbers, formatting, and document hierarchy accurately.',
      '- STRICTLY FORBIDDEN: everyday slang, informal tone, dialectal spoken shortcuts, poetic verse/rhyme, or needlessly esoteric academic jargon.',
    ].join('\n');
  }

  if (reg === 'ACADEMIC') {
    const cleanDomain = (domain || '').trim();
    const matchedDomain = ACADEMIC_DOMAINS.find(
      (d) => d.id === cleanDomain || d.english.toLowerCase() === cleanDomain.toLowerCase() || d.label === cleanDomain
    );
    const domainText = matchedDomain
      ? `${matchedDomain.english} (${matchedDomain.label})`
      : cleanDomain || 'General Academic & Scientific Research';

    return [
      '### REGISTER: SCIENTIFIC & DOMAIN-SPECIFIC ACADEMIC TRANSLATION (وەرگێڕانی زانستی و ئەکادیمی تایبەت بە بوارەکە) ###',
      `- TARGET SPECIALIZED DISCIPLINE / DOMAIN: ${domainText}.`,
      '- Apply exact, peer-reviewed, canonical terminology belonging specifically to this discipline. Keep consistent term equivalents throughout the entire text.',
      '- Where a technical term has a widely recognized Latin/English scientific form in academic literature, you may include it cleanly in parentheses on first occurrence if it improves precision — never alter formulas, symbols, or units.',
      '- EPISTEMIC MODALITY PRESERVATION (MANDATORY): Strictly preserve the author\'s exact degree of certainty or hedging. NEVER convert "may / might / suggests / indicates / appears" into "proves / is / guarantees", and never weaken definitive claims.',
      '- IMMUTABLE SCHOLARLY DATA: Preserve all numbers, statistics (e.g., p < 0.05, n = 120, percentages, CI), units, dates, equations/LaTeX ($...$), inline citations ([1], (Author, Year, p. X)), footnotes, DOIs, ISBNs, and URLs VERBATIM.',
      '- BIBLIOGRAPHY ISOLATION: If a section consists solely of bibliographic references ("References" / "Bibliography"), preserve author names, publication titles, journals, DOIs, and locations unchanged.',
      isKurdish
        ? '- For Kurdish Sorani: use rigorous, standardized academic Sorani (ک، ی، ێ، ڕ، ڵ، ۆ، ە) with formal scholarly syntax; avoid colloquialisms and vague everyday paraphrases.'
        : '- Maintain rigorous scholarly syntax, neutral objectivity, and conceptual precision.',
      '- STRICTLY FORBIDDEN: casual phrasing, oversimplification of technical distinctions, rhetorical embellishment, invented citations, or silently altering the author\'s scientific claim.',
    ].join('\n');
  }

  if (reg === 'POETIC') {
    const keepMeterRhyme = poetryOptions?.preserveMeterAndRhyme !== false;
    const keepWordplayMusic = poetryOptions?.preserveWordplayAndMusic !== false;
    const includeAnalysis = poetryOptions?.includePoeticAnalysis === true;

    const lines = [
      '### REGISTER: LIVING POETIC TRANSCREATION (وەرگێڕانی شیعری — واتای ڕەسەن، کێش، سەروا، ڕەدیف، کوردیی پاراو و زمانی شیعری) ###',
      '- ROLE: You are a master Kurdish poet and literary transcreator. Translate the poem so it unites the FULL truth of the original, rich poetic language, AND authentic musical form (کێش، سەروا، ڕەدیف) — NEVER like a stiff grammar exercise, and NEVER abandoning meter, rhyme, or refrain!',
      '- MANDATORY CO-EQUAL PILLARS: 1) Exact Meaning & Soul (واتای ڕەسەن و ناوەڕۆک) + 2) Pure, Eloquent Kurdish & Provided Dictionaries (کوردیی پاراو و فەرهەنگەکان) + 3) Living Poetic Voice (زمانی شیعری، نەک ڕێزمان) + 4) Strict Meter, Unified Rhyme & Exact Refrain (کێش، سەروا و ڕەدیف).',
      '- 1. PROTECT THE ORIGINAL MEANING (هێشتنەوەی واتای ڕەسەن): Compare every single line against the source. Preserve its imagery, emotional weight, thought, irony, and subtle shifts. NEVER omit, add, or distort the author\'s meaning.',
      isKurdish
        ? '- 2. PURE, ELOQUENT KURDISH & DICTIONARIES (کوردیی پاراو و فەرهەنگەکان): Actively apply the natural Kurdish terms supplied in the provided dictionaries (built-in lexicon + imported Archive.org dictionaries) wherever they fit the poetic context. Replace dry, unnecessary Arabic/Persian/foreign loanwords with vivid, graceful Sorani Kurdish equivalents with flawless orthography (ک، ی، ێ، ڕ، ڵ، ۆ، ە).'
        : '- 2. AUTHENTIC POETIC DICTION: Use natural, resonant, idiomatic literary vocabulary from the provided glossaries/dictionaries rather than dry literal loanwords.',
      '- 3. POETIC VOICE — NOT DRY GRAMMAR (زمانی شیعری نەک ڕێزمان): Use flexible poetic phrasing, breath, warmth, imagery, and emotional pulse — like a poem originally written in the target language. Strictly avoid mechanical word order, stiff passive/textbook syntax, or prosaic explanations.',
      keepMeterRhyme
        ? isKurdish
          ? '- 4. STRICT METER, RHYME & REFRAIN (کێش، سەروا و ڕەدیف — هەرگیز فەرامۆش مەکە): When the source is metrical/rhymed, STRICTLY preserve balanced meter/syllable count (کێش) across every couplet and hemistich, a unified end-rhyme family (سەروا), and the exact recurring refrain (ڕەدیف) throughout ALL verses! Choose fitting, eloquent Kurdish words so meter, rhyme, refrain, AND true meaning all succeed together without awkward distortion.'
          : '- 4. STRICT METER, RHYME & REFRAIN: Preserve balanced meter/syllable rhythm, unified end-rhyme, and exact recurring refrain across ALL stanzas/couplets while keeping the original meaning intact.'
        : '- 4. LYRICAL CADENCE: Focus on graceful musical rhythm and emotional pacing suited to modern/free verse.',
      '- 5. ZERO DOUBLET-STUFFING & ZERO LITERAL IDIOMS: Never glue awkward synonym pairs together ("X و Y + verb") to pad lines, and never translate idioms, slang, or puns word-for-word.',
      keepWordplayMusic
        ? '- 6. IMAGERY, SOUND & RHETORIC (وێنەی شیعری، مۆسیقا و ڕەوانبێژی): Honor and recreate metaphor (خوازە), simile (تەشبیه), symbolism (هێما), antithesis (تیباق), alliteration (هاودەنگی), assonance, and subtle wordplay (جیناس/تەوریە) so the verse resonates deeply.'
        : '- 6. IMAGERY & TONE: Keep the poem\'s vivid imagery, emotional core, and natural musicality.',
      '- 7. CLEAN VERSE ARCHITECTURE: Preserve stanza, couplet (بەیت), and hemistich (میسرەع) line breaks cleanly. Never collapse verses into prose paragraphs.',
      includeAnalysis
        ? '- 8. BRIEF POETIC ANALYSIS: After the complete poem, append a concise section titled "**شیکردنەوەی هونەریی وەرگێڕانەکە**" noting how meaning, meter (کێش), rhyme (سەروا), refrain (ڕەدیف), eloquent Kurdish diction, and poetic imagery were preserved.'
        : '- 8. PURE POEM OUTPUT: Output ONLY the finished, polished poem — NO prose explanations, NO notes, NO draft markers.',
    ];

    return lines.filter(Boolean).join('\n');
  }

  if (reg === 'LEGAL') {
    return [
      '### REGISTER: LEGAL & STATUTORY PRECISION ###',
      '- Maintain strict legal terminology, unambiguous obligations (shall/may/must), and formal statutory syntax.',
      '- Never paraphrase defined terms, clauses, dates, article numbers, or party identifiers.',
    ].join('\n');
  }

  if (reg === 'JOURNALISTIC') {
    return [
      '### REGISTER: JOURNALISTIC & NEWS STANDARD ###',
      '- Write clearly, objectively, and crisply in standard press style preserving who/what/when/where/why, quotes, attributions, and exact figures.',
    ].join('\n');
  }

  return '';
};
