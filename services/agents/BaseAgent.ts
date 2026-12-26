import { AgentRequest, AgentResponse, AuditEvent } from './types';

export abstract class BaseAgent<TPayload, TResult> {
  public readonly agentId: string;

  constructor(agentId: string) {
    this.agentId = agentId;
  }

  protected abstract process(payload: TPayload, context?: any): Promise<{ data: TResult; confidenceScore: number }>;

  public async execute(request: AgentRequest): Promise<AgentResponse<TResult>> {
    const auditLog: AuditEvent[] = [];
    const log = (event: string, details?: any) => {
      auditLog.push({ timestamp: new Date().toISOString(), event, details });
      console.log(`[${this.agentId}] [${request.requestId}] ${event}`);
    };

    log('Agent execution started');
    try {
      const { data, confidenceScore } = await this.process(request.payload as TPayload, request.context);
      log('Agent execution completed successfully', { confidenceScore });

      return {
        requestId: request.requestId,
        agentId: this.agentId,
        success: true,
        data,
        confidenceScore,
        auditLog
      };
    } catch (error: any) {
      log('Agent execution failed', { error: error.message });
      return {
        requestId: request.requestId,
        agentId: this.agentId,
        success: false,
        error: error.message,
        confidenceScore: 0.0,
        auditLog
      };
    }
  }
}