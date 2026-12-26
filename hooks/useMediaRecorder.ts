import { useCallback, useEffect, useRef, useState } from 'react';

interface UseMediaRecorderOptions {
  onBeforeStart?: () => void;
  onStart?: () => void;
  onComplete?: (blob: Blob) => void;
}

export function useMediaRecorder(options?: UseMediaRecorderOptions) {
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [micLevels, setMicLevels] = useState<number[]>(() => new Array(16).fill(12));
  const [recordError, setRecordError] = useState<string | null>(null);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const cleanup = useCallback(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cleanup();
    };
  }, [cleanup]);

  const startRecording = useCallback(async () => {
    setRecordError(null);
    optionsRef.current?.onBeforeStart?.();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setRecordError('ئەم وێبگەڕە پشتگیری تۆمارکردنی دەنگ ناکات. تکایە فایلی دەنگی بار بکە.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const mimeCandidate = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';

      const recorder = mimeCandidate
        ? new MediaRecorder(stream, { mimeType: mimeCandidate })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const type = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type });
        setRecordedBlob(blob);
        optionsRef.current?.onComplete?.(blob);
        cleanup();
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecording(true);
      setRecordingSeconds(0);
      setRecordedBlob(null);
      optionsRef.current?.onStart?.();

      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);

      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        source.connect(analyser);
        const dataArr = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          analyser.getByteFrequencyData(dataArr);
          const next = Array.from({ length: 16 }, (_, i) => {
            const val = dataArr[Math.min(i, dataArr.length - 1)] || 0;
            return Math.max(10, Math.round((val / 255) * 100));
          });
          setMicLevels(next);
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      }
    } catch {
      setRecordError('مۆڵەتی مایکرۆفۆن نەدرا. تکایە ڕێگە بدە وێبگەڕەکە مایکرۆفۆن بەکاربهێنێت.');
      cleanup();
    }
  }, [cleanup]);

  const stopRecording = useCallback(() => {
    setIsRecording(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanup();
    }
  }, [cleanup]);

  const clearRecording = useCallback(() => {
    setRecordedBlob(null);
    setRecordingSeconds(0);
    setRecordError(null);
  }, []);

  return {
    isRecording,
    recordingSeconds,
    micLevels,
    recordError,
    recordedBlob,
    startRecording,
    stopRecording,
    clearRecording,
    cleanup,
  };
}
