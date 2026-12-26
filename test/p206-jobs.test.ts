import { TranslationJobManager } from '../services/translationJobManager';

async function testP206Jobs() {
  console.log("=== P206: TRANSLATION JOB ORCHESTRATION 2.0 TEST ===");
  const job = TranslationJobManager.createLongFormJob({
    userId: 'u1',
    documentId: 'doc_206',
    type: 'TRANSLATION',
    totalSegments: 100
  });

  if (job.status !== 'queued') throw new Error("Job creation status invalid");

  TranslationJobManager.updateJobProgress(job.id, 'u1', 50, 100);
  const updated = TranslationJobManager.getJob(job.id, 'u1');
  if (updated?.progress !== 50) throw new Error("Job progress update failed");
  console.log("✅ P206 Translation Job Orchestration Test PASSED");
}

testP206Jobs().catch(e => { console.error(e); process.exit(1); });
