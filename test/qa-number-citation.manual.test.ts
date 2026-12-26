import { TranslationQAEngine } from '../services/translationQAEngine';

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

const source = 'The study included 1,250 participants in 2024 and achieved 87.5% accuracy [1].';
const goodTranslation = 'توێژینەوەکە 1,250 بەشداربووی لە ساڵی 2024 لەخۆگرت و بە وردیی 87.5% گەیشت [1].';
const goodReport = TranslationQAEngine.inspectTranslation(source, goodTranslation);

console.log('Good report:', JSON.stringify(goodReport, null, 2));
assert(goodReport.issues.length === 0, 'وەرگێڕانی دروست بە هەڵە ڕەتکراوەتەوە');
assert(goodReport.overallScore === 100, 'نمرەی وەرگێڕانی دروست 100 نییە');

const changedNumber = 'توێژینەوەکە 1,250 بەشداربووی لە ساڵی 2025 لەخۆگرت و بە وردیی 87.5% گەیشت [1].';
const numberReport = TranslationQAEngine.inspectTranslation(source, changedNumber);

console.log('Changed number report:', JSON.stringify(numberReport, null, 2));
assert(numberReport.issues.some((issue) => issue.type === 'number_mismatch'), 'گۆڕینی ساڵ نەدۆزرایەوە');

const removedCitation = 'توێژینەوەکە 1,250 بەشداربووی لە ساڵی 2024 لەخۆگرت و بە وردیی 87.5% گەیشت.';
const citationReport = TranslationQAEngine.inspectTranslation(source, removedCitation);

console.log('Removed citation report:', JSON.stringify(citationReport, null, 2));
assert(citationReport.issues.some((issue) => issue.type === 'citation_altered'), 'لەدەستدانی citation نەدۆزرایەوە');

console.log('QA number/citation test: PASS');
