// Phase 87: Subtitle Engine V2 (SRT & VTT)

export interface SubtitleItem {
  id: number;
  startTime: string; // HH:MM:SS,mmm or HH:MM:SS.mmm
  endTime: string;
  startMs: number;
  endMs: number;
  text: string;
  speaker?: string;
}

export interface SubtitleValidationIssue {
  itemId: number;
  type: 'OVERLAP' | 'MALFORMED_TIMESTAMP' | 'TOO_LONG' | 'TOO_FAST' | 'HIGH_CPS';
  message: string;
}

export interface SubtitleValidationResult {
  valid: boolean;
  errors: SubtitleValidationIssue[];
}

export interface CueMetrics {
  durationSec: number;
  cps: number;
  maxCpl: number;
  issues: SubtitleValidationIssue[];
}

export class SubtitleEngine {
  static parseTimestampMs(timeStr: string): number {
    const cleaned = timeStr.trim().replace(',', '.');
    const parts = cleaned.split(':');
    if (parts.length < 2 || parts.length > 3) return 0;

    let hours = 0;
    let minutes = 0;
    let secStr = '0';

    if (parts.length === 3) {
      hours = parseInt(parts[0], 10) || 0;
      minutes = parseInt(parts[1], 10) || 0;
      secStr = parts[2];
    } else {
      minutes = parseInt(parts[0], 10) || 0;
      secStr = parts[1];
    }

    const secondsParts = secStr.split('.');
    const seconds = parseInt(secondsParts[0], 10) || 0;
    const msRaw = (secondsParts[1] || '0').padEnd(3, '0').slice(0, 3);
    const ms = parseInt(msRaw, 10) || 0;

    return (hours * 3600 + minutes * 60 + seconds) * 1000 + ms;
  }

  static formatMsToSRT(ms: number): string {
    const safe = Math.max(0, Math.round(ms));
    const hours = Math.floor(safe / 3600000);
    const minutes = Math.floor((safe % 3600000) / 60000);
    const seconds = Math.floor((safe % 60000) / 1000);
    const millis = safe % 1000;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
  }

  private static extractSpeaker(rawText: string): { speaker: string; text: string } {
    const vttMatch = rawText.match(/^<v\s+([^>]+)>([\s\S]*)$/i);
    if (vttMatch) {
      const cleaned = vttMatch[2].replace(/<\/v>/gi, '').trim();
      return { speaker: vttMatch[1].trim(), text: cleaned };
    }
    const bracketMatch = rawText.match(/^\[([^\]]{1,40})\]\s+([\s\S]*)$/);
    if (bracketMatch) {
      return { speaker: bracketMatch[1].trim(), text: bracketMatch[2].trim() };
    }
    return { speaker: '', text: rawText.trim() };
  }

  private static parseTimeLine(line: string): { startTime: string; endTime: string } | null {
    const match = line.match(
      /(\d{1,2}:\d{2}(?::\d{2})?[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[,.]\d{1,3})/
    );
    if (!match) return null;
    const startMs = this.parseTimestampMs(match[1]);
    const endMs = this.parseTimestampMs(match[2]);
    return {
      startTime: this.formatMsToSRT(startMs),
      endTime: this.formatMsToSRT(endMs),
    };
  }

  static parseSRT(srtContent: string): SubtitleItem[] {
    const normalized = srtContent.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const blocks = normalized.trim().split(/\n{2,}/);
    const items: SubtitleItem[] = [];

    for (const block of blocks) {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      if (lines.length < 2) continue;

      let timeLineIdx = -1;
      for (let i = 0; i < Math.min(2, lines.length); i++) {
        if (lines[i].includes('-->')) {
          timeLineIdx = i;
          break;
        }
      }
      if (timeLineIdx === -1) continue;

      const parsedTime = this.parseTimeLine(lines[timeLineIdx]);
      if (!parsedTime) continue;

      const rawText = lines.slice(timeLineIdx + 1).join('\n').trim();
      if (!rawText) continue;

      const idCandidate = timeLineIdx === 1 ? parseInt(lines[0], 10) : NaN;
      const id = Number.isFinite(idCandidate) && idCandidate > 0 ? idCandidate : items.length + 1;
      const { speaker, text } = this.extractSpeaker(rawText);

      items.push({
        id,
        startTime: parsedTime.startTime,
        endTime: parsedTime.endTime,
        startMs: this.parseTimestampMs(parsedTime.startTime),
        endMs: this.parseTimestampMs(parsedTime.endTime),
        text,
        speaker: speaker || undefined,
      });
    }

    return items;
  }

  static parseVTT(vttContent: string): SubtitleItem[] {
    const normalized = vttContent.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const blocks = normalized.trim().split(/\n{2,}/);
    const items: SubtitleItem[] = [];

    for (const block of blocks) {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      if (lines.length === 0) continue;

      const first = lines[0];
      if (
        /^WEBVTT\b/i.test(first) ||
        /^NOTE\b/i.test(first) ||
        /^STYLE\b/i.test(first) ||
        /^REGION\b/i.test(first)
      ) {
        continue;
      }

      let timeLineIdx = -1;
      for (let i = 0; i < Math.min(2, lines.length); i++) {
        if (lines[i].includes('-->')) {
          timeLineIdx = i;
          break;
        }
      }
      if (timeLineIdx === -1) continue;

      const parsedTime = this.parseTimeLine(lines[timeLineIdx]);
      if (!parsedTime) continue;

      const rawText = lines.slice(timeLineIdx + 1).join('\n').trim();
      if (!rawText) continue;

      const { speaker, text } = this.extractSpeaker(rawText);
      items.push({
        id: items.length + 1,
        startTime: parsedTime.startTime,
        endTime: parsedTime.endTime,
        startMs: this.parseTimestampMs(parsedTime.startTime),
        endMs: this.parseTimestampMs(parsedTime.endTime),
        text,
        speaker: speaker || undefined,
      });
    }

    return items;
  }

  static parseSubtitleFile(content: string, fileName = ''): { format: 'srt' | 'vtt'; items: SubtitleItem[] } {
    const lowerName = fileName.toLowerCase();
    const trimmed = content.replace(/^\uFEFF/, '').trim();
    const isVtt = lowerName.endsWith('.vtt') || /^WEBVTT\b/i.test(trimmed);
    const items = isVtt ? this.parseVTT(content) : this.parseSRT(content);
    return { format: isVtt ? 'vtt' : 'srt', items };
  }

  static computeCueMetrics(
    item: SubtitleItem,
    nextItem?: SubtitleItem
  ): CueMetrics {
    const issues: SubtitleValidationIssue[] = [];
    const durationSec = Math.max(0, (item.endMs - item.startMs) / 1000);
    const cleanText = item.text.replace(/\s+/g, ' ').trim();
    const cps = durationSec > 0 ? cleanText.length / durationSec : cleanText.length > 0 ? 999 : 0;
    const lines = item.text.split('\n');
    const maxCpl = lines.reduce((m, line) => Math.max(m, line.trim().length), 0);

    if (item.endMs <= item.startMs) {
      issues.push({
        itemId: item.id,
        type: 'MALFORMED_TIMESTAMP',
        message: 'کاتی کۆتایی لە کاتی دەستپێک پێشتر یان یەکسانە.',
      });
    }

    if (nextItem && item.endMs > nextItem.startMs) {
      issues.push({
        itemId: item.id,
        type: 'OVERLAP',
        message: `کات تێکەڵ بووە لەگەڵ بڕگەی #${nextItem.id}.`,
      });
    }

    if (durationSec > 0 && cps > 25) {
      issues.push({
        itemId: item.id,
        type: 'TOO_FAST',
        message: `خێرایی خوێندنەوە زۆر بەرزە (${Math.round(cps)} پیت/چرکە).`,
      });
    } else if (durationSec > 0 && cps > 21) {
      issues.push({
        itemId: item.id,
        type: 'HIGH_CPS',
        message: `خێرایی خوێندنەوە تۆزێک بەرزە (${Math.round(cps)} پیت/چرکە).`,
      });
    }

    if (maxCpl > 42) {
      issues.push({
        itemId: item.id,
        type: 'TOO_LONG',
        message: `درێژی دێڕ لە سنووری ٤٢ پیت زیاترە (${maxCpl} پیت).`,
      });
    }

    return {
      durationSec,
      cps: Math.round(cps * 10) / 10,
      maxCpl,
      issues,
    };
  }

  static validateSubtitles(items: SubtitleItem[]): SubtitleValidationResult {
    const errors: SubtitleValidationIssue[] = [];

    for (let i = 0; i < items.length; i++) {
      const current = items[i];

      // 1. Check end time > start time
      if (current.endMs <= current.startMs) {
        errors.push({
          itemId: current.id,
          type: 'MALFORMED_TIMESTAMP',
          message: `End timestamp (${current.endTime}) is earlier than start timestamp (${current.startTime}).`,
        });
      }

      // 2. Check overlap with next caption
      if (i < items.length - 1) {
        const next = items[i + 1];
        if (current.endMs > next.startMs) {
          errors.push({
            itemId: current.id,
            type: 'OVERLAP',
            message: `Subtitle block ${current.id} overlaps with subtitle block ${next.id}.`,
          });
        }
      }

      // 3. Check line length / reading speed
      const durationSec = (current.endMs - current.startMs) / 1000;
      const charCount = current.text.length;
      if (durationSec > 0 && charCount / durationSec > 25) {
        errors.push({
          itemId: current.id,
          type: 'TOO_FAST',
          message: `Reading speed too high (${Math.round(charCount / durationSec)} chars/sec).`,
        });
      }
    }

    return {
      valid: errors.length === 0,
      errors,
    };
  }
}
