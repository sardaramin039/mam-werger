import { SubtitleQAEngine } from '../services/subtitleQAEngine';

async function testP219Subtitle() {
  console.log("=== P219: SUBTITLE QUALITY ENGINE TEST ===");
  const validCues = [{
    id: 's1',
    startMs: 0,
    endMs: 5000,
    sourceText: 'Welcome to class.',
    targetText: 'بەخێربێن بۆ پۆل.'
  }];

  const report = SubtitleQAEngine.auditCues(validCues);
  if (!report.passed || report.overlappingCues > 0) {
    throw new Error("Subtitle Quality Engine audit failed");
  }
  console.log("✅ P219 Subtitle Quality Engine Test PASSED");
}

testP219Subtitle().catch(e => { console.error(e); process.exit(1); });
