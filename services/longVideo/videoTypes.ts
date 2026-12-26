// Phase P111 - P120: Long Video Translation Engine - Types & Interfaces

export interface VideoIngestedMedia {
  id: string;
  userId: string;
  projectId?: string;
  title: string;
  fileType: 'mp4' | 'mkv' | 'mov' | 'webm' | 'mp3' | 'wav' | 'youtube';
  durationSeconds: number;
  sampleRate: number;
  channels: number;
  createdAt: string;
}

export interface SpeechSegment {
  id: string;
  sequenceIndex: number;
  startMs: number;
  endMs: number;
  startTimeFormatted: string; // HH:MM:SS,mmm
  endTimeFormatted: string;
  speakerId: string;
  sourceText: string;
  targetText?: string;
  confidence: number;
  status: 'pending' | 'translated' | 'qa_passed' | 'qa_failed';
}

export interface SpeakerProfile {
  id: string;
  label: string; // e.g. "SPEAKER_01"
  assignedName?: string; // e.g. "Prof. Smith"
  gender?: 'male' | 'female' | 'neutral';
  role?: string; // e.g. "Lecturer", "Interviewer"
  sampleCount: number;
}

export interface VideoTranslationCheckpoint {
  jobId: string;
  mediaId: string;
  userId: string;
  completedSegmentIds: string[];
  translatedSegments: Record<string, string>;
  totalSegments: number;
  completedSegments: number;
  lastUpdated: string;
  status: 'in_progress' | 'completed' | 'paused' | 'failed';
}
