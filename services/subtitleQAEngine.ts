// Phase 19: Subtitle Quality & Timestamp Validation Engine
import { SpeechSegment } from './longVideo/videoTypes';

export interface SubtitleQAReport {
  passed: boolean;
  issues: Array<{ segmentId: string; type: string; message: string }>;
}

export class SubtitleQAEngine {
  static auditCues(cues: Array<{ id: string; startMs: number; endMs: number; sourceText: string; targetText?: string }>): { passed: boolean; overlappingCues: number; issues: any[] } {
    const report = this.auditSubtitles(cues as any);
    const overlapping = report.issues.filter(i => i.type === 'TIMESTAMP_OVERLAP').length;
    return {
      passed: report.passed,
      overlappingCues: overlapping,
      issues: report.issues
    };
  }

  static auditSubtitles(segments: SpeechSegment[]): SubtitleQAReport {
    const issues: SubtitleQAReport['issues'] = [];

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];

      // 1. Check startMs < endMs
      if (seg.startMs >= seg.endMs) {
        issues.push({
          segmentId: seg.id,
          type: 'INVALID_TIMESTAMP',
          message: `Start time (${seg.startMs}ms) is greater than or equal to end time (${seg.endMs}ms)`
        });
      }

      // 2. Check overlap with next segment
      if (i < segments.length - 1) {
        const nextSeg = segments[i + 1];
        if (seg.endMs > nextSeg.startMs) {
          issues.push({
            segmentId: seg.id,
            type: 'TIMESTAMP_OVERLAP',
            message: `Segment overlaps with next segment starting at ${nextSeg.startMs}ms`
          });
        }
      }

      // 3. Check line length / reading speed
      const durationSec = (seg.endMs - seg.startMs) / 1000;
      const translatedText = seg.targetText || seg.sourceText;
      const textLen = translatedText.length;
      
      // Academic standard CPS is typically ~15-21. We set a max of 25 for fast talking.
      if (durationSec > 0 && (textLen / durationSec) > 25) {
        issues.push({
          segmentId: seg.id,
          type: 'READING_SPEED_EXCEEDED',
          message: `Characters per second (${Math.round(textLen / durationSec)}) exceeds readable limit (25 cps)`
        });
      }

      // 4. Character Per Line (CPL) limit for readability
      const lines = translatedText.split('\n');
      for (const line of lines) {
        if (line.length > 42) {
           issues.push({
             segmentId: seg.id,
             type: 'LINE_LENGTH_EXCEEDED',
             message: `Line length (${line.length} chars) exceeds maximum recommended readability limit (42 CPL)`
           });
        }
      }
    }

    return {
      passed: issues.length === 0,
      issues
    };
  }
}
