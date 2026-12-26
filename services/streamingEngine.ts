// Phase 63: Real Streaming Engine (Server-Sent Events)

export interface SSEStreamEvent {
  event: 'start' | 'progress' | 'segment' | 'qa' | 'warning' | 'heartbeat' | 'complete' | 'error';
  data: any;
}

export class StreamingEngine {
  static formatSSEMessage(event: SSEStreamEvent): string {
    return `event: ${event.event}\ndata: ${JSON.stringify(event.data)}\n\n`;
  }

  static sendHeartbeat(): string {
    return this.formatSSEMessage({
      event: 'heartbeat',
      data: { timestamp: new Date().toISOString() }
    });
  }

  static sendSegment(segmentIndex: number, totalSegments: number, text: string, phonetics?: string): string {
    return this.formatSSEMessage({
      event: 'segment',
      data: {
        segmentIndex,
        totalSegments,
        text,
        phonetics,
        progress: Math.round(((segmentIndex + 1) / totalSegments) * 100)
      }
    });
  }

  static sendQAWarning(finding: { severity: string; explanation: string; recommendation?: string }): string {
    return this.formatSSEMessage({
      event: 'warning',
      data: finding
    });
  }

  static sendComplete(finalResult: any): string {
    return this.formatSSEMessage({
      event: 'complete',
      data: finalResult
    });
  }

  static sendError(message: string, code = 'TRANSLATION_STREAM_ERROR'): string {
    return this.formatSSEMessage({
      event: 'error',
      data: { code, message }
    });
  }
}
