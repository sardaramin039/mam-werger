// Phase 17 & 18: Long-Video Translation Pipeline with Time-Stamped Resume
import { VideoIngestedMedia, SpeechSegment, VideoTranslationCheckpoint } from './longVideo/videoTypes';
import { SpeechToTextService, SpeakerMemoryService } from './longVideo/speechToTextService';
import { VideoTranslationPipeline } from './longVideo/videoTranslationPipeline';
import { SubtitleQAEngine } from './subtitleQAEngine';

export class VideoTranslationEngine {
  static async processLongVideo(params: {
    userId: string;
    title: string;
    fileType: 'mp4' | 'mkv' | 'webm' | 'youtube' | 'mp3' | 'wav';
    durationSeconds: number;
    resumeMs?: number;
  }) {
    const media: VideoIngestedMedia = {
      id: `vid_${Date.now()}`,
      userId: params.userId,
      title: params.title,
      fileType: params.fileType,
      durationSeconds: params.durationSeconds,
      sampleRate: 44100,
      channels: 2,
      createdAt: new Date().toISOString()
    };

    // 1. STT & Speaker Diarization
    const { segments, speakers } = await SpeechToTextService.transcribeAndSegment(media);

    // Filter segments if resuming from timestamp (Section 18 requirement: Resume from exact timestamp)
    const activeSegments = params.resumeMs
      ? segments.filter((s) => s.startMs >= params.resumeMs!)
      : segments;

    // 2. Translate segments with timestamp preservation & line length checks
    const jobId = `job_vid_${Date.now()}`;
    const result = await VideoTranslationPipeline.translateVideoSegments({
      jobId,
      media,
      segments: activeSegments,
      targetLanguage: 'ku'
    });

    // 3. Subtitle QA Audit
    const qaReport = SubtitleQAEngine.auditSubtitles(result.segments);

    return {
      mediaId: media.id,
      jobId,
      processedSegments: activeSegments.length,
      speakersIdentified: speakers.length,
      srtContent: result.srtContent,
      qaReport
    };
  }
}
