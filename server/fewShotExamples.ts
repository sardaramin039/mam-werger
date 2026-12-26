import { normalizeRegister } from "../services/translationStyleRules";

export interface GoldExample {
  register: "ACADEMIC" | "FORMAL" | "SIMPLIFIED" | "LEGAL" | "RELIGIOUS" | "POETIC";
  sourceLang: string;
  targetLang: string;
  source: string;
  target: string;
  note: string;
}

/**
 * Curated Central Kurdish (Sorani) gold reference pairs demonstrating register discipline,
 * epistemic modality preservation, zero Arabic-letter leakage, and authentic poetic craft.
 */
export const KURDISH_GOLD_EXAMPLES: GoldExample[] = [
  {
    register: "ACADEMIC",
    sourceLang: "English",
    targetLang: "Kurdish Sorani",
    source:
      "Preliminary findings suggest that sleep deprivation may impair working memory consolidation [1], although causality has not yet been conclusively established (p = 0.08).",
    target:
      "دۆزینەوە سەرەتاییەکان ئەوە پیشان دەدەن کە کەمخەوی لەوانەیە پرۆسەی جێگیرکردنی یادەوەریی کارا لاواز بکات [1]، هەرچەندە هێشتا پەیوەندیی هۆکار و ئەنجام بە یەکلایی نەسەلمێندراوە (p = 0.08).",
    note: "Preserves hedging ('suggest', 'may'), exact citation [1], and p-value verbatim.",
  },
  {
    register: "ACADEMIC",
    sourceLang: "Arabic",
    targetLang: "Kurdish Sorani",
    source:
      "يشير التحليل الإحصائي إلى وجود علاقة ارتباطية دالة عند مستوى 0.05، غير أن ذلك لا يثبت بالضرورة سببية مباشرة.",
    target:
      "شیکردنەوەی ئاماری ئاماژە بە بوونی پەیوەندییەکی هاوپێوەندیی واتادار دەکات لە ئاستی 0.05، بەڵام ئەمە بە ناچاری هۆکارێتیی ڕاستەوخۆ ناسەلمێنێت.",
    note: "Standard Sorani orthography (ک، ی، ێ، ڕ، ڵ، ۆ، ە) with exact statistical distinction.",
  },
  {
    register: "FORMAL",
    sourceLang: "English",
    targetLang: "Kurdish Sorani",
    source:
      "The committee will review all submitted proposals before May 15, 2026, and notify applicants in writing.",
    target:
      "لیژنەکە پێش ڕێکەوتی 15ی ئایاری 2026 سەرجەم پێشنیارە پێشکەشکراوەکان تاوتوێ دەکات و بە نووسراوی داواکاران ئاگادار دەکاتەوە.",
    note: "Dignified official Sorani prose; preserves exact date without slang.",
  },
  {
    register: "SIMPLIFIED",
    sourceLang: "English",
    targetLang: "Kurdish Sorani",
    source:
      "You should back up your important files once a week so you do not lose them if your computer breaks.",
    target:
      "باشترە هەفتەی جارێک کۆپییەک لە فایلە گرنگەکانت هەڵبگریت، بۆ ئەوەی ئەگەر کۆمپیوتەرەکەت تێک چوو نەیانفەوتێنیت.",
    note: "Warm, natural, everyday Sorani without stiff bureaucratic wording.",
  },
  {
    register: "LEGAL",
    sourceLang: "English",
    targetLang: "Kurdish Sorani",
    source:
      "The Contractor shall deliver the final report within 30 calendar days; the Client may grant a written extension upon justified request.",
    target:
      "بەڵێندەر پابەندە ڕاپۆرتی کۆتایی لە ماوەی 30 ڕۆژی ساڵنامەییدا ڕادەست بکات؛ خاوەنکار دەتوانێت لەسەر داواکاریی پاساودار ماوەکە بە نووسراوی درێژ بکاتەوە.",
    note: "Strictly separates mandatory obligation ('shall' → پابەندە) from permission ('may' → دەتوانێت).",
  },
  {
    register: "RELIGIOUS",
    sourceLang: "Arabic",
    targetLang: "Kurdish Sorani",
    source:
      "قال تعالى: ﴿وَمَا أَرْسَلْنَاكَ إِلَّا رَحْمَةً لِّلْعَالَمِينَ﴾، وفسّر العلماء ذلك بأن الرحمة شاملة للخلق جميعًا.",
    target:
      "خودای گەورە دەفەرموێت: ﴿وَمَا أَرْسَلْنَاكَ إِلَّا رَحْمَةً لِّلْعَالَمِينَ﴾، و زانایان ئەمەیان بەوە لێکداوەتەوە کە بەزەییەکە هەموو دروستکراوان دەگرێتەوە.",
    note: "Sacred Qur'anic quotation preserved verbatim inside ﴿...﴾, cleanly distinguished from commentary.",
  },
  {
    register: "POETIC",
    sourceLang: "Persian",
    targetLang: "Kurdish Sorani",
    source: "دل می‌رود ز دستم صاحبدلان خدا را / دردا که راز پنهان خواهد شد آشکارا",
    target: "دڵ لە دەستم دەردەچێ ئەی دڵنەوازان بۆ خودا\nداخی گرانم ڕازی شاراوە دەبێ وا ئاشکرا",
    note: "Preserves emotional tone, natural musical pulse, true rhyme (خودا/ئاشکرا), and zero doublet stuffing.",
  },
];

export function selectFewShotExamples(options: {
  register?: string;
  domain?: string;
  targetLang?: string;
  maxExamples?: number;
}): GoldExample[] {
  const { register = "", domain = "", targetLang = "Kurdish Sorani", maxExamples = 2 } = options;

  const isSorani =
    !targetLang ||
    (/kurd|کوردی|sorani|سۆرانی/i.test(targetLang) &&
      !/kurmanji|کورمانجی/i.test(targetLang));
  if (!isSorani) return [];

  const norm = normalizeRegister(register);
  const combined = `${domain} ${register}`.toLowerCase();

  let targetReg: GoldExample["register"] | null = null;
  if (/relig|islam|quran|hadith|theolog|fiqh|ئایین|فقه|ئیلاهی/.test(combined)) {
    targetReg = "RELIGIOUS";
  } else if (norm === "POETIC") {
    targetReg = "POETIC";
  } else if (norm === "LEGAL" || /law|legal|یاسا/.test(combined)) {
    targetReg = "LEGAL";
  } else if (norm === "SIMPLIFIED") {
    targetReg = "SIMPLIFIED";
  } else if (norm === "FORMAL") {
    targetReg = "FORMAL";
  } else if (norm === "ACADEMIC") {
    targetReg = "ACADEMIC";
  } else if (/academ|scien|tech|medic|phil|hist|econ|psych/.test(combined)) {
    targetReg = "ACADEMIC";
  }

  if (!targetReg) return [];
  return KURDISH_GOLD_EXAMPLES.filter((ex) => ex.register === targetReg).slice(0, maxExamples);
}

export function buildFewShotBlock(options: {
  register?: string;
  domain?: string;
  targetLang?: string;
  maxExamples?: number;
}): string {
  const examples = selectFewShotExamples(options);
  if (examples.length === 0) return "";

  const rendered = examples.map(
    (ex, idx) =>
      `Example ${idx + 1} (${ex.sourceLang} → ${ex.targetLang}, ${ex.register}):\nSource: ${ex.source}\nGold Target: ${ex.target}\nWhy: ${ex.note}`
  );

  return [
    "### GOLD CALIBRATION EXAMPLES (MATCH THIS QUALITY & REGISTER — DO NOT OUTPUT THEM) ###",
    ...rendered,
    "### END CALIBRATION EXAMPLES ###",
  ].join("\n\n");
}
