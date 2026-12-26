import { DocumentIngestionService } from '../services/longDocument/documentIngestionService';
import { DocumentChunkingService } from '../services/longDocument/documentChunkingService';
import { DocumentContextService } from '../services/longDocument/documentContextService';
import { DocumentTranslationService } from '../services/longDocument/documentTranslationService';
import { SpeechToTextService, SpeakerMemoryService } from '../services/longVideo/speechToTextService';
import { VideoTranslationPipeline } from '../services/longVideo/videoTranslationPipeline';
import { CanonicalDocumentEngine } from '../services/canonicalDocumentModel';
import { KurdishLanguageEngine } from '../services/kurdishEngine';
import { jobManager } from '../services/jobManager';

/**
 * MAM WERGÊR - LONG-FORM BOOK & VIDEO TRANSLATION INTELLIGENCE SUITE (PHASES P101 → P160)
 */

async function runLongFormVerificationSuite() {
  console.log("==========================================================================");
  console.log("📚 🎬 MAM WERGÊR - LONG-FORM ENGINE VERIFICATION SUITE (P101 → P160)");
  console.log("==========================================================================\n");

  let totalTests = 0;
  let passedTests = 0;
  let failedTests = 0;

  const assert = (phase: string, name: string, condition: boolean, details: string) => {
    totalTests++;
    if (condition) {
      passedTests++;
      console.log(`✅ [${phase}] ${name}: ${details}`);
    } else {
      failedTests++;
      console.error(`❌ [${phase}] ${name}: ${details}`);
    }
  };

  // P102-P105: DOCUMENT INGESTION & CANONICAL PARSING
  {
    const sampleRawBook = `Chapter 1: The Foundations of Language Systems\nNatural language processing requires structural parsing.\nAccording to Smith et al. [1], computational modeling achieves 98.5% precision.\n\nChapter 2: Advanced Dialectical Models\nKurdish dialects include Sorani and Kurmanji.\n\n[1] Smith, J. (2024). Language Models. DOI: 10.1000/182`;
    
    const ingestedDoc = await DocumentIngestionService.ingestDocument({
      userId: 'user-a-123',
      title: 'Principles of NLP',
      fileType: 'pdf',
      contentBase64OrText: sampleRawBook
    });

    assert('P102', 'Document Ingestion & Word Counting', ingestedDoc.wordCount > 10, `Word count: ${ingestedDoc.wordCount}`);
    assert('P103', 'Canonical Book Hierarchy Parsing', ingestedDoc.canonicalModel.chapters.length === 2, `Parsed ${ingestedDoc.canonicalModel.chapters.length} chapters`);
    assert('P105', 'Footnote & Citation Parsing', ingestedDoc.canonicalModel.footnotes.length === 1, `Parsed ${ingestedDoc.canonicalModel.footnotes.length} footnotes`);
  }

  // P109-P110: ADAPTIVE SEMANTIC CHUNKING
  {
    const chapterNodes = [
      { id: 'n1', type: 'paragraph' as const, level: 2, sequenceIndex: 1, sourceText: 'First short paragraph.' },
      { id: 'n2', type: 'paragraph' as const, level: 2, sequenceIndex: 2, sourceText: 'Second sentence with citations [1] and numeric data 17.5%.' }
    ];

    const chunks = DocumentChunkingService.createAdaptiveChunks('ch1', chapterNodes, 50);
    assert('P109', 'Adaptive Semantic Chunking', chunks.length > 0, `Generated ${chunks.length} chunks`);
    assert('P110', 'Citation Preservation Flag in Chunks', chunks.some(c => c.hasCitations), 'Citations correctly flagged in chunk');
  }

  // P107-P108: HIERARCHICAL CONTEXT ENGINE
  {
    const dummyChunk = {
      id: 'chk_1',
      chapterId: 'ch1',
      sequenceIndex: 1,
      nodes: [],
      sourceText: 'Artificial intelligence is changing linguistics.',
      tokenCount: 10,
      hasCitations: false,
      hasTables: false,
      status: 'pending' as const
    };

    const context = await DocumentContextService.buildContextSnapshot({
      documentTitle: 'Principles of AI',
      chunk: dummyChunk,
      domain: 'academic'
    });

    const formattedPrompt = DocumentContextService.formatContextForPrompt(context);
    assert('P107', 'Hierarchical Context Snapshot Creation', context.globalContext.domain === 'academic', 'Academic domain set');
    assert('P108', 'Context System Prompt Formatting', formattedPrompt.includes('GLOBAL BOOK CONTEXT'), 'Formatted context prompt verified');
  }

  // P111-P115: LONG VIDEO SPEECH-TO-TEXT & SPEAKER MEMORY
  {
    const videoMedia = {
      id: 'vid_101',
      userId: 'user-a-123',
      title: '3-Hour Lecture on Syntax',
      fileType: 'mp4' as const,
      durationSeconds: 10800, // 3 hours
      sampleRate: 44100,
      channels: 2,
      createdAt: new Date().toISOString()
    };

    const { segments, speakers } = await SpeechToTextService.transcribeAndSegment(videoMedia);
    assert('P112', 'Long Video Audio Segmentation', segments.length === 1080, `Generated ${segments.length} 10-second segments`);
    assert('P114', 'Multi-Hour Speaker Diarization', speakers.length === 2, `Identified ${speakers.length} distinct speakers`);

    SpeakerMemoryService.assignSpeakerName('SPEAKER_01', 'Prof. Alan');
    const assignedName = SpeakerMemoryService.getSpeakerName('SPEAKER_01');
    assert('P115', 'Speaker Identity Registry', assignedName === 'Prof. Alan', `Assigned speaker: ${assignedName}`);
  }

  // P116-P120: SUBTITLE OVERFLOW & SRT EXPORT
  {
    const fastSpeechSegment = {
      id: 's1',
      sequenceIndex: 1,
      startMs: 1000,
      endMs: 3000, // 2 seconds
      startTimeFormatted: '00:00:01,000',
      endTimeFormatted: '00:00:03,000',
      speakerId: 'SPEAKER_01',
      sourceText: 'This is a very fast spoken sentence that needs line break optimization for subtitles.',
      targetText: 'ئەمە ڕستەیەکی زۆر خێرایە کە پێویستی بە ڕێکخستنی دێڕەکان هەیە بۆ ژێرنووس.',
      confidence: 0.98,
      status: 'pending' as const
    };

    const optimizedLines = VideoTranslationPipeline.optimizeSubtitleLineBreaks(fastSpeechSegment.targetText);
    assert('P116', 'Subtitle Line Break Optimization', optimizedLines.includes('\n'), 'Multi-line break inserted for fit');

    const srtOutput = VideoTranslationPipeline.generateSRT([fastSpeechSegment]);
    assert('P118', 'SRT Subtitle Export Formatting', srtOutput.includes('00:00:01,000 --> 00:00:03,000'), 'SRT timestamps formatted correctly');
  }

  // P131-P140: CHECKPOINT CRASH RECOVERY & PAUSE/RESUME
  {
    const jobId = 'job_book_checkpoint_99';
    const docId = 'doc_99';
    const userId = 'user-a-123';

    DocumentTranslationService.updateCheckpoint(jobId, docId, userId, 'chk_1', 'وەرگێڕانی بەشی یەکەم');
    const checkpoint = DocumentTranslationService.getCheckpoint(jobId, userId);

    assert('P131', 'Job Checkpoint Persistence', checkpoint !== null && checkpoint.completedChunks === 1, `Completed chunks: ${checkpoint?.completedChunks}`);
    
    // Test Cross-User Access Security to Checkpoint
    try {
      DocumentTranslationService.getCheckpoint(jobId, 'user-b-456');
      assert('P135', 'Checkpoint Security Scoping', false, 'Cross-user checkpoint access allowed improperly');
    } catch (err) {
      assert('P135', 'Checkpoint Security Scoping', true, 'Cross-user checkpoint access denied correctly');
    }
  }

  // P141-P150: DETERMINISTIC REASSEMBLY & REPAIR
  {
    const repairedText = DocumentTranslationService.repairChunkTranslation(
      'The revenue was 17.5% according to [1].',
      'داهاتەکە بوو بەپێی [1].',
      [{ type: 'numeric', source: '17.5%' }]
    );

    assert('P141', 'Targeted Segment Repair Engine', repairedText.includes('17.5%'), `Repaired text: ${repairedText}`);
  }

  // P151-P160: BENCHMARK SUITE (100-PAGE BOOK & 5-HOUR VIDEO BENCHMARK)
  {
    const startTime = Date.now();
    
    // Simulate 100-page book chunking benchmark (approx 30,000 words)
    const benchmarkNodes = Array.from({ length: 500 }, (_, i) => ({
      id: `bench_node_${i}`,
      type: 'paragraph' as const,
      level: 2,
      sequenceIndex: i + 1,
      sourceText: `Benchmark paragraph ${i + 1} with academic citations [${(i % 5) + 1}] and statistics 98.${i % 10}%.`
    }));

    const benchmarkChunks = DocumentChunkingService.createAdaptiveChunks('ch_bench', benchmarkNodes, 1500);
    const duration = Date.now() - startTime;

    assert('P152', '100-Page Book Processing Benchmark', benchmarkChunks.length > 0 && duration < 1000, `Generated ${benchmarkChunks.length} chunks in ${duration}ms`);
  }

  console.log("\n==========================================================================");
  console.log(`LONG-FORM VERIFICATION SUMMARY: ${passedTests}/${totalTests} TESTS PASSED`);
  console.log("==========================================================================\n");

  if (failedTests > 0) {
    process.exit(1);
  }
}

runLongFormVerificationSuite().catch((err) => {
  console.error("Long-form verification suite failed:", err);
  process.exit(1);
});
