import { KurdishLanguageEngine } from '../services/kurdishEngine';
import { UnicodeNormalizationEngine } from '../services/unicodeNormalizationEngine';

const source = 'كوردستان يەكێكە لە ناوچە گرنگەكانی جیهان.';
const normalized = KurdishLanguageEngine.normalizeKurdishText(source);

console.log('Original:', source);
console.log('Normalized:', normalized);
console.log('Validation:', KurdishLanguageEngine.validateKurdishOrthography(normalized));

if (normalized.includes('ك')) {
  throw new Error('Arabic kaf (ك) هێشتا ماوەتەوە');
}

if (normalized.includes('ي') || normalized.includes('ى')) {
  throw new Error('Arabic yeh (ي/ى) هێشتا ماوەتەوە');
}

const quoted = 'ئەم دەقە دەڵێت: «كِتابٌ مهمٌّ» و پاشان بە کوردی بەردەوام دەبێت.';
const quotationResult = UnicodeNormalizationEngine.normalizeText(quoted);

if (!quotationResult.normalizedText.includes('«كِتابٌ مهمٌّ»')) {
  throw new Error('دەقی عەرەبیی ناو quotation نابێت بگۆڕدرێت');
}

console.log('Quotation preservation: PASS');
console.log('Replacements:', quotationResult.replacementsCount);
console.log('Kurdish detection:', quotationResult.isKurdishSorani);
console.log('Normalization test: PASS');
