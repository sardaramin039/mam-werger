import { VideoTranslationEngine } from '../services/videoTranslationEngine';

async function testP218Video() {
  console.log("=== P218: LONG VIDEO PIPELINE TEST ===");
  const result = await VideoTranslationEngine.processLongVideo({
    userId: 'u1',
    title: '20-Hour Masterclass',
    fileType: 'mp4',
    durationSeconds: 72000 // 20 hours
  });

  if (!result.mediaId || result.processedSegments === 0) {
    throw new Error("Long video pipeline execution failed");
  }
  console.log(`✅ P218 Long Video Pipeline Test PASSED (${result.processedSegments} segments)`);
}

testP218Video().catch(e => { console.error(e); process.exit(1); });
