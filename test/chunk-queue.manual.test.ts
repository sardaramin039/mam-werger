import { SemanticChunker } from '../services/semanticChunker';
import { TranslationQueue } from '../services/translationQueue';
import { TranslationJob } from '../services/jobManager';

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

const nodes = Array.from({ length: 120 }, (_, index) => ({
  id: `node_${index + 1}`,
  type: 'paragraph' as const,
  level: 2,
  sequenceIndex: index + 1,
  sourceText: `Academic paragraph ${index + 1}. This paragraph contains citation [${(index % 3) + 1}] and number ${index + 1}.`
}));

const chunks = SemanticChunker.chunkDocumentNodes('doc_manual_001', nodes, 1200);

console.log('Nodes:', nodes.length);
console.log('Chunks:', chunks.length);

assert(chunks.length > 1, 'دەقەکە بە زیاتر لە یەک chunk دابەش نەکراوە');
assert(chunks.every((chunk) => chunk.sourceText.trim().length > 0), 'chunk ـێکی بەتاڵ دروست کراوە');

const queue = new TranslationQueue();

const makeJob = (id: string, priority: TranslationJob['priority']): TranslationJob => ({
  id,
  userId: 'user_manual_001',
  documentId: 'doc_manual_001',
  type: 'TRANSLATION',
  status: 'queued',
  priority,
  progress: 0,
  attempts: 0,
  maxAttempts: 3,
  createdAt: new Date().toISOString(),
  metadata: { totalSegments: chunks.length }
});

const normalJob = makeJob('job_normal', 'normal');
const urgentJob = makeJob('job_urgent', 'urgent');
const secondNormalJob = makeJob('job_normal_2', 'normal');

queue.enqueue(normalJob);
queue.enqueue(urgentJob);
queue.enqueue(secondNormalJob);
queue.enqueue(normalJob); // نابێت duplicate زیاد بکات

assert(queue.size() === 3, 'duplicate job لە queue ـدا زیاد کراوە');

const first = queue.dequeueNext();
assert(first?.jobId === 'job_urgent', 'urgent job پێشتر لە normal job وەرنەگیراوە');
assert(queue.isClaimed('job_urgent'), 'job ـەکە بە دروستی claim نەکراوە');

const second = queue.dequeueNext();
assert(second?.jobId === 'job_normal', 'normal job ـی کۆنتر پێشتر وەرنەگیراوە');

queue.acknowledge('job_urgent');
queue.acknowledge('job_normal');

assert(queue.size() === 1, 'دوای dequeue ژمارەی queue هەڵەیە');

console.log('Chunking test: PASS');
console.log('Queue priority test: PASS');
console.log('Duplicate protection test: PASS');
