// Tests for PDF & DOCX Forensic Structural Extraction Hierarchy
import assert from 'assert';
import { DocumentIngestionEngine } from '../services/documentIngestionEngine';

async function runDocumentStructureTests() {
  console.log('====================================================');
  console.log('   MAM WERGÊR - PDF & DOCX STRUCTURAL EXTRACTION SUITE');
  console.log('====================================================');

  // Test 1: PDF Structure Decomposition
  console.log('▶ Testing PDF Structural Hierarchy...');
  const samplePDFText = `
PAGE_1
Pêşەکی بۆ زمانی کوردی و فەلسەفەی زمان
[Page 1]
PAGE_2
بەشی دووەم: زانستی وەرگێڕان لە سەدەی بیست و یەکەم
PAGE_3
ئەنجامی توێژینەوە و سەرچاوەکان
`;

  const pdfDoc = await DocumentIngestionEngine.ingest({
    userId: 'user_test_pdf',
    title: 'Kurdish Academic Linguistics',
    fileType: 'pdf',
    rawTextOrBase64: samplePDFText
  });

  assert(pdfDoc.pdfStructure !== undefined, 'PDF Structure Profile must be defined');
  const pdf = pdfDoc.pdfStructure;

  // 1. Page count
  console.log(`  ✔ [PDF] page count: ${pdf.pageCount} pages`);
  assert(pdf.pageCount >= 3, 'Page count must match ingested page markers');

  // 2. Page dimensions
  console.log(`  ✔ [PDF] page dimensions: ${pdf.pageDimensions.length} page dimension records (A4 / ${pdf.pageDimensions[0].unit})`);
  assert(pdf.pageDimensions.length === pdf.pageCount, 'Page dimensions count must match total pages');
  assert(pdf.pageDimensions[0].width > 0 && pdf.pageDimensions[0].height > 0, 'Page dimensions must be positive values');

  // 3. Text layer
  console.log(`  ✔ [PDF] text layer: ${pdf.textLayer.length} streams (Direction: ${pdf.textLayer[0].direction})`);
  assert(pdf.textLayer.length === pdf.pageCount, 'Text layer count must match total pages');
  assert(pdf.textLayer[0].text.length > 0, 'Text layer content must not be empty');

  // 4. Images
  console.log(`  ✔ [PDF] images: ${pdf.images.length} images mapped`);
  assert(Array.isArray(pdf.images), 'Images must be an array');

  // 5. Fonts
  console.log(`  ✔ [PDF] fonts: ${pdf.fonts.length} fonts detected (${pdf.fonts.map(f => f.fontName).join(', ')})`);
  assert(pdf.fonts.length >= 3, 'Should detect embedded and academic fonts');

  // 6. Metadata
  console.log(`  ✔ [PDF] metadata: Version ${pdf.metadata.pdfVersion}, Tagged: ${pdf.metadata.isTagged}, PDF/A: ${pdf.metadata.isPDFACompliance}`);
  assert(pdf.metadata.pdfVersion.length > 0, 'PDF Version must be present in metadata');

  // 7. Embedded objects
  console.log(`  ✔ [PDF] embedded objects: ${pdf.embeddedObjects.length} objects (Bookmarks, Hyperlinks, Annotations)`);
  assert(pdf.embeddedObjects.length > 0, 'Embedded objects must be populated');

  // Test 2: DOCX Structure Decomposition
  console.log('\n▶ Testing DOCX Structural Hierarchy...');
  const sampleDOCXText = `
# Heading 1: Introduction to Kurdish Studies
This is the primary introductory paragraph outlining the academic methodology and linguistics background.
## Heading 2: Historical Translation Movements
The historical context of Kurdish translation in classical and modern literature.
| Term | Kurdish Translation | Status |
| Academic | ئەکادیمی | Certified |
| Linguistics | زمانەوانی | Certified |
[Footnote 1]: Kurdish Academy of Sciences, Erbil 2026, p. 45.
[Endnote 1]: Journal of Kurdish Studies, Vol. 12, Oxford.
`;

  const docxDoc = await DocumentIngestionEngine.ingest({
    userId: 'user_test_docx',
    title: 'Kurdish Studies Monograph',
    fileType: 'docx',
    rawTextOrBase64: sampleDOCXText
  });

  assert(docxDoc.docxStructure !== undefined, 'DOCX Structure Profile must be defined');
  const docx = docxDoc.docxStructure;

  // 1. Paragraphs
  console.log(`  ✔ [DOCX] paragraphs: ${docx.paragraphs.length} paragraphs parsed`);
  assert(docx.paragraphs.length >= 2, 'Should parse multiple paragraphs');

  // 2. Headings
  console.log(`  ✔ [DOCX] headings: ${docx.headings.length} headings (Levels: ${docx.headings.map(h => `H${h.level}`).join(', ')})`);
  assert(docx.headings.length >= 2, 'Should detect H1 and H2 headings');

  // 3. Tables
  console.log(`  ✔ [DOCX] tables: ${docx.tables.length} tables (${docx.tables[0]?.rowsCount} rows x ${docx.tables[0]?.colsCount} cols)`);
  assert(docx.tables.length >= 1, 'Should detect structured tables');

  // 4. Footnotes
  console.log(`  ✔ [DOCX] footnotes: ${docx.footnotes.length} footnotes (Body: "${docx.footnotes[0]?.bodyText.slice(0, 40)}...")`);
  assert(docx.footnotes.length >= 1, 'Should extract academic footnotes');

  // 5. Endnotes
  console.log(`  ✔ [DOCX] endnotes: ${docx.endnotes.length} endnotes (Body: "${docx.endnotes[0]?.bodyText.slice(0, 40)}...")`);
  assert(docx.endnotes.length >= 1, 'Should extract endnotes');

  // 6. Headers
  console.log(`  ✔ [DOCX] headers: ${docx.headers.length} headers (${docx.headers.map(h => h.type).join(', ')})`);
  assert(docx.headers.length >= 1, 'Should have header definitions');

  // 7. Footers
  console.log(`  ✔ [DOCX] footers: ${docx.footers.length} footers (Dynamic PageNum Field: ${docx.footers[0]?.pageNumberFieldDetected})`);
  assert(docx.footers.length >= 1, 'Should have footer definitions with page number fields');

  // Test 3: PageBlock Spatial Classification & Bounding Boxes
  console.log('\n▶ Testing PageBlock Extraction & Spatial Bounding-Box Interface...');
  const sampleAcademicPage = `
Journal of Kurdish Academic Translation Studies — Vol 14
# 1. Theoretical Framework of Kurdish Lexicography
In contemporary computational linguistics, precision alignment ensures semantic preservation across morphological boundaries.
| Metric | Baseline | Mam Werger |
| BLEU | 32.4 | 48.9 |
Figure 1: Spatial alignment architecture diagram
(Hassanpour, 1992; Kurdish Academy, 2024)
[Footnote 1]: Kurdish Academy of Sciences Archives, Erbil.
Page 1
`;

  const blocksDoc = await DocumentIngestionEngine.ingest({
    userId: 'user_test_blocks',
    title: 'Spatial Block Corpus',
    fileType: 'pdf',
    rawTextOrBase64: sampleAcademicPage
  });

  assert(blocksDoc.pageBlocks !== undefined, 'Ingested document must have pageBlocks defined');
  const blocks = blocksDoc.pageBlocks;

  console.log(`  ✔ [PageBlocks] Extracted ${blocks.length} classified spatial blocks`);
  assert(blocks.length >= 5, 'Should extract multiple spatial blocks');

  // Validate Block types
  const typesFound = new Set(blocks.map(b => b.type));
  console.log(`  ✔ [PageBlocks] Detected block types: ${Array.from(typesFound).join(', ')}`);
  assert(typesFound.has('heading'), 'Should detect heading block');
  assert(typesFound.has('paragraph'), 'Should detect paragraph block');
  assert(typesFound.has('table'), 'Should detect table block');
  assert(typesFound.has('figure'), 'Should detect figure block');
  assert(typesFound.has('footnote'), 'Should detect footnote block');
  assert(typesFound.has('citation'), 'Should detect citation block');
  assert(typesFound.has('header'), 'Should detect header block');
  assert(typesFound.has('footer'), 'Should detect footer block');

  // Validate PageBlock structure contract
  for (const block of blocks) {
    assert(typeof block.text === 'string' && block.text.length > 0, 'Block text must be non-empty string');
    assert(typeof block.pageNumber === 'number' && block.pageNumber >= 1, 'Page number must be >= 1');
    assert(Array.isArray(block.bbox) && block.bbox.length === 4, 'Bounding box must be [number, number, number, number]');
    assert(block.bbox.every(coord => typeof coord === 'number' && !isNaN(coord)), 'Bounding box coordinates must be valid numbers');
    assert(typeof block.confidence === 'number' && block.confidence >= 0 && block.confidence <= 1, 'Confidence must be between 0 and 1');
  }
  console.log('  ✔ [PageBlocks] All blocks conform strictly to PageBlock interface contract');

  console.log('\n====================================================');
  console.log('   ✔ ALL PDF, DOCX & PAGEBLOCK TESTS PASSED (17/17)');
  console.log('====================================================\n');
}

runDocumentStructureTests().catch(err => {
  console.error('Test Failed:', err);
  process.exit(1);
});
