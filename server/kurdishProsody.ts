export interface PoemLineAudit {
  lineNumber: number;
  text: string;
  syllables: number;
  expectedSyllables: number;
  meterDelta: number;
  meterOk: boolean;
  lastWords: string[];
  rhymeWord: string;
  rhymeEnding: string;
  isRhymePosition: boolean;
  rhymeOk: boolean;
  refrainOk: boolean;
  issues: string[];
}

export interface PoemProsodyReport {
  totalLines: number;
  meterPattern: "balanced" | "free" | "short";
  medianSyllables: number;
  minSyllables: number;
  maxSyllables: number;
  meterSpread: number;
  detectedScheme: "ghazal" | "couplets" | "abab" | "monorhyme" | "none";
  refrain: string;
  rhymeFamily: string;
  offMeterLines: number[];
  brokenRhymeLines: number[];
  missingRefrainLines: number[];
  issueCount: number;
  prosodyScore: number; // 0-100
  lines: PoemLineAudit[];
  formattedReport: string;
}

const MARKER_LINE_RE = /^<<<(?:SEG|END|CUE)_\d+>>>$/i;
const INLINE_MARKER_RE = /<<<(?:SEG|END|CUE)_\d+>>>/gi;
const KURDISH_VOWELS = new Set(["ا", "ە", "ێ", "ۆ"]);
const EXPLICIT_VOWEL_WITH_LONG = new Set(["ا", "ە", "ێ", "ۆ", "U"]);
const LATIN_VOWEL_CLUSTER_RE = /[aeiouyàáâãäåèéêëìíîïòóôõöùúûü]+/gi;
const CLITIC_END_RE = /[متنش]$/;
const NON_CLITIC_AW_EW_STEMS = new Set([
  "خەون",
  "کەوت",
  "ڕەوت",
  "چەوت",
  "تەون",
  "کەون",
  "پەوت",
  "نەوت",
  "سەخت",
  "بەخت",
  "تەخت",
  "جەخت",
  "نەخت",
  "درەخت",
  "وێست",
  "ڕاست",
  "هەست",
  "دەست",
  "مەست",
  "بەست",
  "شەست",
  "پشت",
  "گەشت",
  "دەشت",
  "هەشت",
  "پەشت",
  "ڕشت",
  "مشت",
  "کشت",
  "گەرم",
  "شەرم",
  "نەرم",
  "تەرم",
  "چەرم",
  "بەزم",
  "نەزم",
  "ڕەزم",
  "حەزم",
  "عەزم",
  "فۆرم",
  "فیلم",
  "نۆرم",
  "حەتم",
  "خەتم",
  "هەزم",
  "حکم",
  "علم",
  "ظلم",
  "زولم",
  "چەند",
  "گەند",
]);
const MONOSYLLABIC_CY_ONSETS = ["گیان", "پیاو", "پیاوان"];
// Function words that are ungrammatical as the final word of a Sorani Kurdish verse line
// (e.g., models sticking "بۆ" at line ends to fake rhyme with "تۆ").
const DANGLING_BAD_ENDINGS = new Set([
  "بۆ",
  "لە",
  "بە",
  "کە",
  "تاوەکو",
  "تا",
  "و",
  "بێ",
  "هیچ",
  "ئەم",
  "ئەو",
  "دە",
  "مە",
]);

const normalizeScript = (raw: string): string =>
  raw
    .replace(INLINE_MARKER_RE, " ")
    .replace(/[\u064B-\u065F\u0670\u0640\u200C\u200D]/g, "") // strip Arabic diacritics, tatweel & ZWNJ/ZWJ
    .replace(/ك/g, "ک")
    .replace(/[يى]/g, "ی")
    .replace(/ة/g, "ە")
    .replace(/[أإآ]/g, "ا")
    .replace(/[ؤ]/g, "ۆ")
    .replace(/[ئ]/g, "")
    .replace(/[^\p{L}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

const getDisplayWords = (line: string): string[] =>
  line
    .replace(INLINE_MARKER_RE, " ")
    .replace(/[\u0640]/g, "")
    .replace(/[^\p{L}\s\u200C]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

const getWords = (line: string): string[] =>
  normalizeScript(line).split(/\s+/).filter(Boolean);

export function extractPoemLines(rawText: string): string[] {
  if (!rawText) return [];
  return rawText
    .split(/\r?\n/)
    .map((l) => l.replace(INLINE_MARKER_RE, "").trim())
    .filter((l) => l.length > 0 && !MARKER_LINE_RE.test(l))
    .filter((l) => !/^\*{0,2}شیکردنەوەی/.test(l))
    .map((l) => l.replace(/^[-*•\d.)]+\s+/, "").trim())
    .filter((l) => normalizeScript(l).length > 0);
}

/**
 * Estimates Sorani Kurdish (and Arabic/Persian/Latin) syllable count for a single word.
 * Accounts for long `وو`, semivowels `و`/`ی`, explicit Sorani vowels (`ا، ە، ێ، ۆ`),
 * and implicit short vowels (bizroke) in consonant clusters.
 */
export function countWordSyllables(rawWord: string): number {
  const word = normalizeScript(rawWord);
  if (!word) return 0;

  // Latin words fallback
  if (/^[a-zA-Z]+$/.test(word)) {
    const cleaned = word.toLowerCase().replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "");
    const groups = cleaned.match(LATIN_VOWEL_CLUSTER_RE);
    return Math.max(1, groups ? groups.length : 1);
  }

  // Replace long Kurdish vowel "وو" with a single vowel marker token "U"
  const folded = word.replace(/وو/g, "U");
  const chars = Array.from(folded);

  const isVowel = (ch: string, idx: number): boolean => {
    if (EXPLICIT_VOWEL_WITH_LONG.has(ch)) return true;
    const prev = idx > 0 ? chars[idx - 1] : "";
    const next = idx + 1 < chars.length ? chars[idx + 1] : "";
    const prevIsExplicit = EXPLICIT_VOWEL_WITH_LONG.has(prev);
    const nextIsExplicit = EXPLICIT_VOWEL_WITH_LONG.has(next);

    if (ch === "و") {
      // Initial "و" before a vowel (وە، وان) or adjacent to explicit vowel is consonantal /w/.
      if (idx === 0 && nextIsExplicit) return false;
      if (prevIsExplicit || nextIsExplicit) return false;
      return true;
    }
    if (ch === "ی") {
      // Initial "ی" before vowel (یار، یەک) or adjacent to explicit vowel (بەیان، پایز) is consonantal /y/.
      if (idx === 0 && nextIsExplicit) return false;
      if (prevIsExplicit && nextIsExplicit) return false;
      if (nextIsExplicit && idx > 0) return false;
      if (prev === "ا" || prev === "ە" || prev === "ۆ" || prev === "ێ" || prev === "U") return false;
      return true;
    }
    return false;
  };

  let vowelCount = 0;
  let clusterLen = 0;
  let extra = 0;
  let seenFirstVowel = false;

  for (let i = 0; i < chars.length; i++) {
    if (isVowel(chars[i], i)) {
      if (!seenFirstVowel) {
        // Initial CC cluster in Sorani Kurdish (e.g., بکە، بڵێ، برین، کڕێوە، شکا، سپی، تکایە، سلێمانی)
        // takes an epenthetic short vowel (bizroke) UNLESS labialized C+و+V (خوێن، دوێنێ، جوان، چوار)
        // or the rare monosyllabic C+ی+ا onsets (گیان، پیاو).
        if (clusterLen === 2) {
          const isLabializedCwV = chars[1] === "و" && EXPLICIT_VOWEL_WITH_LONG.has(chars[2]);
          const isMonosyllabicCy =
            chars[1] === "ی" &&
            MONOSYLLABIC_CY_ONSETS.some((stem) => word.startsWith(stem));
          if (!isLabializedCwV && !isMonosyllabicCy) {
            extra += 1;
          }
        } else if (clusterLen >= 3) {
          extra += Math.floor((clusterLen - 1) / 2);
        }
        seenFirstVowel = true;
      } else if (clusterLen >= 3) {
        extra += Math.floor((clusterLen - 1) / 2);
      }
      vowelCount += 1;
      clusterLen = 0;
    } else {
      clusterLen += 1;
    }
  }
  // Trailing consonant cluster (e.g., "فرمێسکم" -> "سکم" = 3 consonants => +1 bizroke)
  if (clusterLen >= 3) {
    extra += Math.floor((clusterLen - 1) / 2);
  } else if (
    clusterLen === 2 &&
    chars.length >= 4 &&
    !NON_CLITIC_AW_EW_STEMS.has(word)
  ) {
    const last = chars[chars.length - 1];
    const prev = chars[chars.length - 2];
    const beforePrev = chars[chars.length - 3];
    const isDiphthongClitic =
      prev === "و" &&
      EXPLICIT_VOWEL_WITH_LONG.has(beforePrev) &&
      CLITIC_END_RE.test(last);
    // Sorani verb/possessive clitic -ِم / -ِت after vowel+consonant (دەناڵێنم=4, دەزانم=3, دەبینم=3, شارم=2, یارت=2)
    // Skip genuine native/loan coda clusters ending in -ست/-شت/-خت/-فت (دەست، پشت، بەخت، هەشت).
    const isCodaClusterT =
      last === "ت" && (prev === "س" || prev === "ش" || prev === "خ" || prev === "ف");
    const isPossessiveOrVerbM =
      last === "م" && (EXPLICIT_VOWEL_WITH_LONG.has(beforePrev) || beforePrev === "ی" || beforePrev === "و");
    const isPossessiveT =
      last === "ت" && !isCodaClusterT && (EXPLICIT_VOWEL_WITH_LONG.has(beforePrev) || beforePrev === "ی" || beforePrev === "و");
    // Comparative/pronoun suffix -تِر (چیتر=2, باشتر=2, زۆرتر=2, دوورتر=2, یەکتر=2)
    const isComparativeTer =
      last === "ر" && prev === "ت" && (EXPLICIT_VOWEL_WITH_LONG.has(beforePrev) || beforePrev === "ی" || beforePrev === "و" || beforePrev === "ک");
    if (isDiphthongClitic || isPossessiveOrVerbM || isPossessiveT || isComparativeTer) {
      extra += 1;
    }
  }

  // Zero-explicit-vowel words (e.g., "دڵ" = 1, "مشک" = 1, "پشت" = 1, "دڵم"/"دڵت"/"کچم" = 2, "بگرم" = 2)
  if (vowelCount === 0) {
    if (chars.length <= 2) return 1;
    if (chars.length === 3) {
      if (NON_CLITIC_AW_EW_STEMS.has(word)) return 1;
      return CLITIC_END_RE.test(word) ? 2 : 1;
    }
    return Math.max(2, Math.ceil(chars.length / 2));
  }

  return Math.max(1, vowelCount + extra);
}

const endsWithVowel = (rawWord: string): boolean => {
  const w = normalizeScript(rawWord);
  if (!w) return false;
  if (w.endsWith("وو")) return true;
  const last = w[w.length - 1];
  return KURDISH_VOWELS.has(last) || last === "ی";
};

export function countLineSyllables(line: string): number {
  const words = getWords(line);
  if (words.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < words.length; i++) {
    // Enclitic conjunction "و" fuses onto a preceding vowel-ending word in Sorani verse ("پەرێشانە و" = 4, not 5)
    if (words[i] === "و" && i > 0 && endsWithVowel(words[i - 1])) {
      continue;
    }
    total += countWordSyllables(words[i]);
  }
  return total;
}

/**
 * Returns a compact word-by-word Sorani syllable breakdown so LLMs can see exact measured counts
 * instead of hallucinating Kurdish syllable counts during Pass 2/3 polishing.
 */
export function formatLineSyllableBreakdown(line: string): string {
  const displayWords = getDisplayWords(line);
  const normWords = displayWords.map((w) => normalizeScript(w));
  const parts: string[] = [];
  for (let i = 0; i < displayWords.length; i++) {
    if (normWords[i] === "و" && i > 0 && endsWithVowel(normWords[i - 1])) {
      parts.push(`${displayWords[i]}(0)`);
      continue;
    }
    const syl = countWordSyllables(normWords[i]);
    parts.push(`${displayWords[i]}(${syl})`);
  }
  return parts.join(" ");
}

const extractRhymeSuffix = (word: string): string => {
  const clean = normalizeScript(word);
  if (!clean) return "";
  const folded = clean.replace(/وو/g, "U");
  const chars = Array.from(folded);
  if (chars.length <= 2) return clean;
  const vowelChars = new Set(["ا", "ە", "ێ", "ۆ", "و", "ی", "U"]);
  let lastVowelIdx = -1;
  let prevVowelIdx = -1;
  for (let i = chars.length - 1; i >= 0; i--) {
    if (vowelChars.has(chars[i])) {
      if (lastVowelIdx === -1) {
        lastVowelIdx = i;
      } else {
        prevVowelIdx = i;
        break;
      }
    }
  }
  // When a word ends in a final vowel suffix (-ی or -ە, e.g., خەمخۆری vs ڕۆژگاری or نیشانە vs شێوانە),
  // include the preceding stressed vowel so -ۆری and -اری (or -ارە and -ێرە) are NOT falsely matched!
  if (
    lastVowelIdx === chars.length - 1 &&
    (chars[lastVowelIdx] === "ی" || chars[lastVowelIdx] === "ە") &&
    prevVowelIdx !== -1 &&
    lastVowelIdx - prevVowelIdx <= 3
  ) {
    return chars.slice(prevVowelIdx).join("").replace(/U/g, "وو");
  }
  if (lastVowelIdx !== -1) {
    const tail = chars.slice(lastVowelIdx).join("").replace(/U/g, "وو");
    if (Array.from(tail).length >= 2) return tail;
  }
  return chars.slice(-2).join("").replace(/U/g, "وو");
};

const longestCommonSuffix = (a: string, b: string): string => {
  const ca = Array.from(a);
  const cb = Array.from(b);
  let i = ca.length - 1;
  let j = cb.length - 1;
  const out: string[] = [];
  while (i >= 0 && j >= 0 && ca[i] === cb[j]) {
    out.unshift(ca[i]);
    i--;
    j--;
  }
  return out.join("");
};

const scoreRhymeMatch = (suffixA: string, suffixB: string): boolean => {
  if (!suffixA || !suffixB) return false;
  if (suffixA === suffixB) return true;
  const a = Array.from(suffixA);
  const b = Array.from(suffixB);
  const lastA = a[a.length - 1];
  const lastB = b[b.length - 1];
  if (lastA !== lastB) return false;
  // For suffix-bearing rhymes ending in -ی or -ە with length >= 3 (e.g., ۆری vs اری, انە vs ینە, ارە vs ێرە),
  // require matching the full 3-char vowel+consonant+suffix tail so distinct vowels don't falsely rhyme.
  if ((lastA === "ی" || lastA === "ە") && Math.max(a.length, b.length) >= 3) {
    const req = Math.min(3, Math.max(a.length, b.length));
    if (a.length < req || b.length < req) return false;
    return a.slice(-req).join("") === b.slice(-req).join("");
  }
  const minTail = Math.min(2, a.length, b.length);
  if (minTail >= 2) {
    return a.slice(-minTail).join("") === b.slice(-minTail).join("");
  }
  return true;
};

const endsWithRefrain = (words: string[], refrainWords: string[]): boolean => {
  if (refrainWords.length === 0) return true;
  if (words.length < refrainWords.length) return false;
  const tail = words.slice(words.length - refrainWords.length);
  return tail.every((w, i) => w === refrainWords[i]);
};

const stripRefrain = (words: string[], refrainWords: string[]): string[] =>
  refrainWords.length > 0 && endsWithRefrain(words, refrainWords)
    ? words.slice(0, words.length - refrainWords.length)
    : words;

const median = (nums: number[]): number => {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

const getRhymePositionIndices = (
  totalLines: number,
  scheme: "ghazal" | "couplets" | "abab" | "monorhyme" | "none"
): number[] => {
  const indices: number[] = [];
  if (scheme === "ghazal") {
    for (let i = 0; i < totalLines; i++) {
      if (i === 0 || i % 2 === 1) indices.push(i);
    }
    return indices;
  }
  for (let i = 0; i < totalLines; i++) indices.push(i);
  return indices;
};

const hasSupportingRhymeBeforeRefrain = (
  lineWords: string[][],
  indices: number[],
  refrainWords: string[]
): boolean => {
  const matchingIdx = indices.filter((idx) => {
    const ws = lineWords[idx];
    return ws.length > refrainWords.length && endsWithRefrain(ws, refrainWords);
  });
  if (matchingIdx.length < 2) return false;
  const rhymeWords = matchingIdx.map((idx) => {
    const stripped = stripRefrain(lineWords[idx], refrainWords);
    return stripped[stripped.length - 1] || "";
  });
  for (let i = 0; i < rhymeWords.length; i++) {
    for (let j = i + 1; j < rhymeWords.length; j++) {
      if (!rhymeWords[i] || !rhymeWords[j] || rhymeWords[i] === rhymeWords[j]) continue;
      const sa = extractRhymeSuffix(rhymeWords[i]);
      const sb = extractRhymeSuffix(rhymeWords[j]);
      if (scoreRhymeMatch(sa, sb)) return true;
    }
  }
  return false;
};

const detectRefrain = (
  lineWords: string[][],
  activeIndices: number[],
  expectedRefrain?: string
): string[] => {
  const cleanExpected = expectedRefrain ? getWords(expectedRefrain) : [];
  if (cleanExpected.length > 0 && cleanExpected.length <= 4) {
    return cleanExpected;
  }
  if (activeIndices.length < 2) return [];

  for (let len = 3; len >= 1; len--) {
    const counts = new Map<string, number>();
    for (const idx of activeIndices) {
      const ws = lineWords[idx];
      if (ws.length <= len) continue; // refrain must leave at least 1 rhyme word before it
      const key = ws.slice(ws.length - len).join(" ");
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    let bestKey = "";
    let bestCount = 0;
    for (const [k, c] of counts.entries()) {
      if (c > bestCount) {
        bestKey = k;
        bestCount = c;
      }
    }
    const minCount = activeIndices.length >= 4 ? Math.ceil(activeIndices.length * 0.6) : 2;
    if (bestCount >= minCount) {
      const candidate = bestKey.split(" ");
      // Accept as refrain if either the words before it rhyme OR the exact same ending repeats across >= 75% of active lines
      // (so "بە بێ تۆ / بە بێ تۆ / بە بێ تۆ" is accurately detected as a refrain rather than faked as a rhyme!).
      if (
        hasSupportingRhymeBeforeRefrain(lineWords, activeIndices, candidate) ||
        bestCount >= Math.max(3, Math.ceil(activeIndices.length * 0.75))
      ) {
        return candidate;
      }
    }
  }
  return [];
};

const detectDominantRhyme = (
  lineWords: string[][],
  refrainWords: string[],
  activeIndices: number[],
  expectedRhyme?: string
): string => {
  const cleanedExpected = expectedRhyme
    ? normalizeScript(expectedRhyme).replace(/^[-\s]+/, "")
    : "";
  if (cleanedExpected) {
    return extractRhymeSuffix(cleanedExpected);
  }

  const rhymeWords: string[] = [];
  const suffixCounts = new Map<string, number>();

  for (const idx of activeIndices) {
    const stripped = stripRefrain(lineWords[idx], refrainWords);
    const rw = stripped[stripped.length - 1] || "";
    if (!rw) continue;
    rhymeWords.push(rw);
    const suf = extractRhymeSuffix(rw);
    if (suf) suffixCounts.set(suf, (suffixCounts.get(suf) || 0) + 1);
  }

  // Group DISTINCT words that match via tail >= 2 chars — repeating the exact same word ("تۆ / تۆ / تۆ") is NOT a rhyme!
  let bestMembers: string[] = [];
  let bestDistinctCount = 0;
  for (let i = 0; i < rhymeWords.length; i++) {
    const sA = extractRhymeSuffix(rhymeWords[i]);
    if (!sA) continue;
    const members = rhymeWords.filter((w) => scoreRhymeMatch(sA, extractRhymeSuffix(w)));
    const distinctCount = new Set(members).size;
    if (
      distinctCount > bestDistinctCount ||
      (distinctCount === bestDistinctCount && members.length > bestMembers.length)
    ) {
      bestMembers = members;
      bestDistinctCount = distinctCount;
    }
  }

  if (bestDistinctCount < 2) return "";

  // Compute longest common suffix (up to 4 chars) across distinct rhyming words for cleaner Kurdish display (e.g. "ێنێ" instead of "نێ")
  const distinct = Array.from(new Set(bestMembers));
  if (distinct.length >= 2) {
    let common = distinct[0];
    for (let i = 1; i < distinct.length; i++) {
      common = longestCommonSuffix(common, distinct[i]);
    }
    const commonChars = Array.from(common);
    if (commonChars.length >= 2) {
      return commonChars.slice(-Math.min(4, commonChars.length)).join("");
    }
  }

  let best = "";
  let bestCount = 0;
  for (const [k, c] of suffixCounts.entries()) {
    if (c > bestCount) {
      best = k;
      bestCount = c;
    }
  }
  return bestCount >= 2 ? best : "";
};

const countMatchingInGroup = (suffixes: string[], idxs: number[]): number => {
  let best = 0;
  for (let i = 0; i < idxs.length; i++) {
    const sA = suffixes[idxs[i]];
    if (!sA) continue;
    let matches = 0;
    for (let j = 0; j < idxs.length; j++) {
      if (scoreRhymeMatch(sA, suffixes[idxs[j]])) matches++;
    }
    if (matches > best) best = matches;
  }
  return best;
};

const detectScheme = (
  lineWords: string[][],
  formHint?: string
): "ghazal" | "couplets" | "abab" | "monorhyme" | "none" => {
  const total = lineWords.length;
  if (total < 2) return "none";
  const hint = (formHint || "").toLowerCase();
  if (/ghazal|غەزەل|qasida|قەسیدە/.test(hint) && total >= 4) {
    return "ghazal";
  }
  if (/masnavi|مەسنەوی|couplet/.test(hint) && total >= 4) {
    return "couplets";
  }
  if (/abab|alternate|بەدوای یەک/.test(hint) && total >= 4) {
    return "abab";
  }
  if (/free|ئازاد|سپی/.test(hint)) {
    return "none";
  }

  const ghazalIdx = getRhymePositionIndices(total, "ghazal");
  const allIdx = Array.from({ length: total }, (_, i) => i);
  const potentialRefrain =
    detectRefrain(lineWords, total >= 4 ? ghazalIdx : allIdx) || [];

  const rhymeEndWords = lineWords.map((ws) => {
    const stripped = stripRefrain(ws, potentialRefrain);
    return stripped[stripped.length - 1] || "";
  });
  const suffixes = rhymeEndWords.map(extractRhymeSuffix);

  const allMatches = countMatchingInGroup(suffixes, allIdx);
  const allMatchRatio = allMatches / total;

  if (total >= 4) {
    // Check ABAB alternating quatrain (line 0~2, line 1~3, etc.) BEFORE ghazal
    let ababMatches = 0;
    let ababChecks = 0;
    for (let i = 0; i + 2 < total; i += 4) {
      ababChecks++;
      if (
        rhymeEndWords[i] &&
        rhymeEndWords[i + 2] &&
        rhymeEndWords[i] !== rhymeEndWords[i + 2] &&
        scoreRhymeMatch(suffixes[i], suffixes[i + 2])
      ) {
        ababMatches++;
      }
      if (i + 3 < total) {
        ababChecks++;
        if (
          rhymeEndWords[i + 1] &&
          rhymeEndWords[i + 3] &&
          rhymeEndWords[i + 1] !== rhymeEndWords[i + 3] &&
          scoreRhymeMatch(suffixes[i + 1], suffixes[i + 3])
        ) {
          ababMatches++;
        }
      }
    }
    if (ababChecks >= 2 && ababMatches / ababChecks >= 0.75 && allMatchRatio < 0.85) {
      return "abab";
    }

    const ghazalMatches = countMatchingInGroup(suffixes, ghazalIdx);
    const ghazalRatio = ghazalMatches / ghazalIdx.length;
    const unrhymedIdx = allIdx.filter((i) => !ghazalIdx.includes(i));
    const unrhymedMatches = unrhymedIdx.filter((idx) => {
      const s = suffixes[idx];
      return s && ghazalMatches > 0 && ghazalIdx.some((g) => scoreRhymeMatch(s, suffixes[g]));
    }).length;

    if (ghazalRatio >= 0.65 && unrhymedMatches < unrhymedIdx.length) {
      return "ghazal";
    }

    let coupletPairs = 0;
    const totalPairs = Math.floor(total / 2);
    for (let i = 0; i + 1 < total; i += 2) {
      if (scoreRhymeMatch(suffixes[i], suffixes[i + 1])) coupletPairs += 1;
    }
    if (totalPairs >= 2 && coupletPairs / totalPairs >= 0.7 && allMatchRatio < 0.85) {
      return "couplets";
    }
  }

  if (allMatchRatio >= 0.85) return "monorhyme";
  return total >= 4 ? "ghazal" : "monorhyme";
};

export interface SourceProsodyHint {
  detectedScheme: "ghazal" | "couplets" | "abab" | "monorhyme" | "none";
  sourceLineCount: number;
  sourceRefrain: string;
}

export function detectSourceProsodyHint(sourceText: string): SourceProsodyHint {
  const lines = extractPoemLines(sourceText);
  if (lines.length < 2) {
    return { detectedScheme: "none", sourceLineCount: lines.length, sourceRefrain: "" };
  }
  const lineWords = lines.map(getWords);
  const scheme = detectScheme(lineWords);
  const activeIndices = getRhymePositionIndices(lines.length, scheme);
  const refrainWords = detectRefrain(lineWords, activeIndices);
  return {
    detectedScheme: scheme,
    sourceLineCount: lines.length,
    sourceRefrain: refrainWords.join(" "),
  };
}

export interface AuditPoemParams {
  sourceText: string;
  targetText: string;
  expectedRefrain?: string;
  expectedRhyme?: string;
  formHint?: string;
}

export function auditPoemProsody(params: AuditPoemParams): PoemProsodyReport {
  const targetLines = extractPoemLines(params.targetText);
  const totalLines = targetLines.length;
  if (totalLines < 2) {
    const singleSyl = totalLines === 1 ? countLineSyllables(targetLines[0]) : 0;
    return {
      totalLines,
      meterPattern: "short",
      medianSyllables: singleSyl,
      minSyllables: singleSyl,
      maxSyllables: singleSyl,
      meterSpread: 0,
      detectedScheme: "none",
      refrain: params.expectedRefrain?.trim() || "",
      rhymeFamily: params.expectedRhyme?.trim() || "",
      offMeterLines: [],
      brokenRhymeLines: [],
      missingRefrainLines: [],
      issueCount: 0,
      prosodyScore: 100,
      lines: targetLines.map((text, idx) => {
        const s = countLineSyllables(text);
        const ws = getWords(text);
        const dws = getDisplayWords(text);
        const rw = ws[ws.length - 1] || "";
        return {
          lineNumber: idx + 1,
          text,
          syllables: s,
          expectedSyllables: s,
          meterDelta: 0,
          meterOk: true,
          lastWords: dws.slice(-3),
          rhymeWord: dws[dws.length - 1] || rw,
          rhymeEnding: extractRhymeSuffix(rw),
          isRhymePosition: false,
          rhymeOk: true,
          refrainOk: true,
          issues: [],
        };
      }),
      formattedReport: "",
    };
  }

  const lineWords = targetLines.map(getWords);
  const displayWords = targetLines.map(getDisplayWords);
  const syllablesList = targetLines.map(countLineSyllables);
  const targetMed = median(syllablesList);
  const minSyllables = Math.min(...syllablesList);
  const maxSyllables = Math.max(...syllablesList);
  const meterSpread = maxSyllables - minSyllables;
  const scheme = detectScheme(lineWords, params.formHint);
  const activeIndices = getRhymePositionIndices(totalLines, scheme);
  const activeSet = new Set(activeIndices);
  const refrainWords =
    scheme === "none" ? [] : detectRefrain(lineWords, activeIndices, params.expectedRefrain);
  const refrain = refrainWords.join(" ");
  const rhymeFamily =
    scheme === "none"
      ? ""
      : detectDominantRhyme(lineWords, refrainWords, activeIndices, params.expectedRhyme);

  const offMeterLines: number[] = [];
  const brokenRhymeLines: number[] = [];
  const missingRefrainLines: number[] = [];
  const lines: PoemLineAudit[] = [];

  for (let i = 0; i < totalLines; i++) {
    const ws = lineWords[i];
    const dws = displayWords[i];
    const syl = syllablesList[i];
    const delta = syl - targetMed;
    const meterOk = scheme === "none" ? true : Math.abs(delta) <= 1; // ±1 tolerance for Kurdish bizroke variations
    const isRhymePos = scheme === "none" ? false : scheme === "couplets" ? true : activeSet.has(i);
    const hasRefrain =
      refrainWords.length === 0 || !isRhymePos || endsWithRefrain(ws, refrainWords);

    const strippedNorm = stripRefrain(ws, refrainWords);
    const strippedDisp =
      refrainWords.length > 0 && endsWithRefrain(ws, refrainWords)
        ? dws.slice(0, Math.max(1, dws.length - refrainWords.length))
        : dws;
    const rwNorm = strippedNorm[strippedNorm.length - 1] || ws[ws.length - 1] || "";
    const rwDisp = strippedDisp[strippedDisp.length - 1] || dws[dws.length - 1] || rwNorm;
    const ending = extractRhymeSuffix(rwNorm);

    let rhymeOk = true;
    if (scheme === "couplets") {
      const pairIdx = i % 2 === 0 ? i + 1 : i - 1;
      if (pairIdx >= 0 && pairIdx < totalLines) {
        const pStripped = stripRefrain(lineWords[pairIdx], refrainWords);
        const pWord = pStripped[pStripped.length - 1] || "";
        rhymeOk = pWord !== rwNorm && scoreRhymeMatch(ending, extractRhymeSuffix(pWord));
      }
    } else if (scheme === "abab") {
      const groupBase = Math.floor(i / 4) * 4;
      const offset = i % 4;
      const partnerIdx = offset < 2 ? groupBase + offset + 2 : groupBase + offset - 2;
      if (partnerIdx >= 0 && partnerIdx < totalLines) {
        const pStripped = stripRefrain(lineWords[partnerIdx], refrainWords);
        const pWord = pStripped[pStripped.length - 1] || "";
        rhymeOk = pWord !== rwNorm && scoreRhymeMatch(ending, extractRhymeSuffix(pWord));
      }
    } else if (isRhymePos) {
      if (rhymeFamily) {
        rhymeOk = scoreRhymeMatch(ending, rhymeFamily);
      } else if (i !== activeIndices[0]) {
        // Completely missing unified rhyme across rhyming lines MUST be flagged!
        rhymeOk = false;
      }
    }

    const issues: string[] = [];
    if (!meterOk) {
      offMeterLines.push(i + 1);
      issues.push(
        `METER(${syl} vs target ~${targetMed}, ${delta > 0 ? `+${delta} too long` : `${delta} too short`})`
      );
    }
    if (!hasRefrain) {
      missingRefrainLines.push(i + 1);
      issues.push(`MISSING_REFRAIN(expected "${refrain}")`);
    }
    const lastLineWord = ws[ws.length - 1] || "";
    if (DANGLING_BAD_ENDINGS.has(lastLineWord)) {
      brokenRhymeLines.push(i + 1);
      issues.push(
        `DANGLING_BAD_ENDING("${dws[dws.length - 1] || lastLineWord}" — ungrammatical line-ending filler! Rewrite cleanly)`
      );
    }
    if (!rhymeOk && !DANGLING_BAD_ENDINGS.has(lastLineWord)) {
      brokenRhymeLines.push(i + 1);
      issues.push(
        scheme === "couplets"
          ? `RHYME_PAIR_MISMATCH(ending "-${ending}")`
          : rhymeFamily
          ? `BROKEN_RHYME(ending "-${ending}", expected "-${rhymeFamily}")`
          : `NO_UNIFIED_RHYME(ending "-${ending}")`
      );
    }

    lines.push({
      lineNumber: i + 1,
      text: targetLines[i],
      syllables: syl,
      expectedSyllables: targetMed,
      meterDelta: delta,
      meterOk,
      lastWords: dws.slice(-3),
      rhymeWord: rwDisp,
      rhymeEnding: ending,
      isRhymePosition: isRhymePos,
      rhymeOk,
      refrainOk: hasRefrain,
      issues,
    });
  }

  const issueCount =
    offMeterLines.length + brokenRhymeLines.length + missingRefrainLines.length;
  const maxPenalty =
    offMeterLines.length * 10 +
    brokenRhymeLines.length * 18 +
    missingRefrainLines.length * 22;
  const prosodyScore = Math.max(0, Math.min(100, 100 - maxPenalty));

  const headerLines = [
    `PROSODY AUDIT (MEASURED IN CODE — DO NOT IGNORE):`,
    `- Target meter (کێش): ~${targetMed} syllables per line/hemistich (min=${minSyllables}, max=${maxSyllables}, spread=${meterSpread}${meterSpread > 2 ? " — TOO UNEVEN! Tighten every line to match target" : ""})`,
    `- Detected form/scheme: ${scheme}`,
    rhymeFamily
      ? `- Unified rhyme family (سەروا): "-${rhymeFamily}"`
      : `- Unified rhyme family (سەروا): (NONE DETECTED — choose real natural Kurdish rhyming words!)`,
    refrain
      ? `- Exact refrain (ڕەدیف): "${refrain}"`
      : `- Exact refrain (ڕەدیف): (none — do NOT invent fake trailing words like "دا" or "ها")`,
    `- Prosody score: ${prosodyScore}/100 | Issues: ${issueCount} (meter=${offMeterLines.length}, rhyme=${brokenRhymeLines.length}, refrain=${missingRefrainLines.length})`,
    ``,
    `LINE-BY-LINE MEASUREMENTS (WITH EXACT WORD SYLLABLE COUNTS):`,
    ...lines.map((l) => {
      const role = l.isRhymePosition ? "RHYME_POS" : "FREE_POS";
      const status = l.issues.length === 0 ? "OK" : `FIX: ${l.issues.join(", ")}`;
      const breakdown = formatLineSyllableBreakdown(l.text);
      return `L${l.lineNumber} [${role} | ${l.syllables} syl | end="${l.rhymeWord}" (-${l.rhymeEnding})] -> ${status}\n  Words: ${breakdown}`;
    }),
  ];

  return {
    totalLines,
    meterPattern: scheme === "none" ? "free" : "balanced",
    medianSyllables: targetMed,
    minSyllables,
    maxSyllables,
    meterSpread,
    detectedScheme: scheme,
    refrain,
    rhymeFamily,
    offMeterLines,
    brokenRhymeLines,
    missingRefrainLines,
    issueCount,
    prosodyScore,
    lines,
    formattedReport: headerLines.join("\n"),
  };
}
