import { VideoTranslationEngine } from '../services/videoTranslationEngine';

async function runVideoTests() {
  console.log("=== RUNNING LONG-FORM VIDEO & SUBTITLE QA TEST SUITE ===");

  const result = await VideoTranslationEngine.processLongVideo({
    userId: 'user-a-123',
    title: '10-Hour Academic Lecture Series',
    fileType: 'mp4',
    durationSeconds: 36000 // 10 hours
  });

  if (!result.mediaId) throw new Error("Media ID missing");
  if (result.processedSegments === 0) throw new Error("No video segments processed");
  if (!result.srtContent.includes('-->')) throw new Error("SRT timestamps malformed");
  if (!result.qaReport.passed) throw new Error("Subtitle QA audit failed");

  console.log(`✅ Long Video Translation & SRT Export Test PASSED (${result.processedSegments} segments processed)`);
}

runVideoTests().catch((e) => {
  console.error("❌ Video Test Failed:", e);
  process.exit(1);
});
