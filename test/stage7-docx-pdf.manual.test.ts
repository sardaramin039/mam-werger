import { DocumentIngestionEngine } from '../services/documentIngestionEngine';
import { TranslationQAEngine } from '../services/translationQAEngine';
import mammoth from 'mammoth';
import JSZip from 'jszip';

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

async function runStage7Tests() {
  console.log('=== STAGE 7: DOCX & PDF INGESTION AND TRANSLATION TEST ===');

  // Sample academic document text as specified in prompt
  const academicSampleText = `Academic Translation Test

Artificial intelligence is changing academic research. The study was conducted in Erbil between 2021 and 2024 and included 1,250 participants. The results showed an accuracy rate of 87.5% [1].

References
[1] Smith, 2024.`;

  // 1. Test DOCX extraction simulation using mammoth & zip
  console.log('\n--- 1. Testing DOCX Structure & Ingestion ---');
  const zip = new JSZip();
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p><w:r><w:t>Academic Translation Test</w:t></w:r></w:p>
        <w:p><w:r><w:t>Artificial intelligence is changing academic research. The study was conducted in Erbil between 2021 and 2024 and included 1,250 participants. The results showed an accuracy rate of 87.5% [1].</w:t></w:r></w:p>
        <w:p><w:r><w:t>References</w:t></w:r></w:p>
        <w:p><w:r><w:t>[1] Smith, 2024.</w:t></w:r></w:p>
      </w:body>
    </w:document>`
  );
  const docxBuffer = await zip.generateAsync({ type: 'nodebuffer' });
  const mammothResult = await mammoth.extractRawText({ buffer: docxBuffer });
  const docxText = mammothResult.value;

  assert(docxText.includes('Academic Translation Test'), 'DOCX missing title');
  assert(docxText.includes('1,250'), 'DOCX missing participant count 1,250');
  assert(docxText.includes('87.5%'), 'DOCX missing accuracy 87.5%');
  assert(docxText.includes('[1] Smith, 2024'), 'DOCX missing citation');
  console.log('✅ DOCX Text & Structure extracted successfully');

  // 2. Ingestion Engine test for DOCX structure profile
  const docxIngestResult = await DocumentIngestionEngine.ingest({
    userId: 'user_test',
    title: 'sample-academic.docx',
    fileType: 'docx',
    rawTextOrBase64: docxText
  });
  assert((docxIngestResult.totalPages ?? 0) >= 1, 'DOCX pages should be >= 1');
  assert(docxIngestResult.docxStructure !== undefined, 'DOCX structure profile should exist');
  assert(docxIngestResult.docxStructure!.paragraphs.length >= 3, 'Paragraph count should be >= 3');
  console.log(`✅ DocumentIngestionEngine ingested DOCX: ${docxIngestResult.docxStructure!.paragraphs.length} paragraphs, ${docxIngestResult.wordCount} words`);

  // 3. Ingestion Engine test for PDF text layer simulation
  console.log('\n--- 2. Testing PDF Ingestion & Text Layer Extraction ---');
  const pdfSampleRaw = `### PAGE_1 ###
Academic Translation Test
Artificial intelligence is changing academic research. The study was conducted in Erbil between 2021 and 2024 and included 1,250 participants. The results showed an accuracy rate of 87.5% [1].

References
[1] Smith, 2024.`;

  const pdfIngestResult = await DocumentIngestionEngine.ingest({
    userId: 'user_test',
    title: 'sample-academic.pdf',
    fileType: 'pdf',
    rawTextOrBase64: pdfSampleRaw
  });
  assert(pdfIngestResult.totalPages === 1, 'PDF should have 1 page');
  assert(pdfIngestResult.pdfStructure !== undefined, 'PDF structure profile should exist');
  assert(pdfIngestResult.pdfStructure!.textLayer.length >= 1, 'PDF text layer should exist');
  console.log('✅ DocumentIngestionEngine ingested PDF structure and text layer');

  // 4. Corrupted file rejection tests
  console.log('\n--- 3. Testing Corrupted / Invalid File Rejection ---');
  let corruptedCaught = false;
  try {
    const invalidBuffer = Buffer.from('This is a fake PDF plain text content not a valid binary file');
    // Try to extract from invalid docx binary
    await mammoth.extractRawText({ buffer: invalidBuffer });
  } catch (err: any) {
    corruptedCaught = true;
    console.log('✅ Corrupted DOCX / Invalid binary correctly rejected:', err.message || err);
  }
  assert(corruptedCaught, 'Corrupted binary file should be rejected with an error');

  // 5. Test Live translation & QA on the ingested academic document text
  console.log('\n--- 4. Testing Live Translation & QA on Academic Document ---');
  const translateResponse = await fetch('http://localhost:3000/api/translate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer valid-test-token-user-a'
    },
    body: JSON.stringify({
      content: academicSampleText,
      inputType: 'text',
      sourceLang: 'English',
      targetLang: 'Kurdish Sorani',
      quality: 'High Fidelity (Pro)',
      style: 'Academic/Formal',
      useThinking: false
    })
  });

  assert(translateResponse.status === 200, `Translation failed with HTTP ${translateResponse.status}`);
  const json: any = await translateResponse.json();
  const translation = json.translation;
  console.log('Translation Result:\n', translation);

  // Run QA Engine on the translation
  const qaReport = TranslationQAEngine.inspectTranslation(academicSampleText, translation);
  console.log('QA Report:', JSON.stringify(qaReport, null, 2));

  assert(translation.length > 50, 'Translation returned empty or too short');
  console.log('\n=== STAGE 7 TESTS PASSED COMPLETELY ===');
}

runStage7Tests().catch((err) => {
  console.error('Stage 7 Test Failed:', err);
  process.exit(1);
});
