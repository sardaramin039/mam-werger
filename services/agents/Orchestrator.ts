import { IntakeAgent } from './IntakeAgent';
import { StructureAgent } from './StructureAgent';
import { TranslationAgent } from './TranslationAgent';
import { QAAgent } from './QAAgent';
import { AgentResponse, AuditEvent } from './types';
import { randomUUID } from 'crypto';

export interface WorkflowRequest {
  jobId: string;
  sourceText: string;
  sourceLang: string;
  targetLang: string;
}

export interface WorkflowResult {
  jobId: string;
  status: 'SUCCESS' | 'FAILED_QA' | 'SYSTEM_ERROR';
  translatedText?: string;
  totalLatencyMs: number;
  auditTrail: AuditEvent[];
  error?: string;
}

export class AgentOrchestrator {
  private intake = new IntakeAgent();
  private structure = new StructureAgent();
  private translation = new TranslationAgent();
  private qa = new QAAgent();

  public async executePipeline(req: WorkflowRequest): Promise<WorkflowResult> {
    const startTime = Date.now();
    const globalAudit: AuditEvent[] = [];
    const log = (event: string, details?: any) => globalAudit.push({ timestamp: new Date().toISOString(), event, details });

    log('Workflow started', { jobId: req.jobId });
    const context = { jobId: req.jobId };

    try {
      // 1. Intake
      const reqIdIntake = randomUUID();
      const intakeRes = await this.intake.execute({
        requestId: reqIdIntake,
        jobId: req.jobId,
        payload: { rawText: req.sourceText },
        context
      });
      if (!intakeRes.success || !intakeRes.data) throw new Error(`Intake failed: ${intakeRes.error}`);
      globalAudit.push(...intakeRes.auditLog);

      // 2. Structure
      const reqIdStructure = randomUUID();
      const structureRes = await this.structure.execute({
        requestId: reqIdStructure,
        jobId: req.jobId,
        payload: { normalizedText: intakeRes.data.normalizedText },
        context
      });
      if (!structureRes.success || !structureRes.data) throw new Error(`Structure failed: ${structureRes.error}`);
      globalAudit.push(...structureRes.auditLog);

      // 3. Translation & QA (Iterative per chunk)
      const translatedChunks: string[] = [];
      let overallStatus: WorkflowResult['status'] = 'SUCCESS';

      for (const chunk of structureRes.data.chunks) {
        log(`Processing chunk ${chunk.id}`);
        
        // Translate
        const reqIdTrans = randomUUID();
        const transRes = await this.translation.execute({
          requestId: reqIdTrans,
          jobId: req.jobId,
          payload: { 
            sourceChunk: chunk.text, 
            sourceLang: req.sourceLang, 
            targetLang: req.targetLang 
          },
          context
        });
        if (!transRes.success || !transRes.data) throw new Error(`Translation failed: ${transRes.error}`);
        globalAudit.push(...transRes.auditLog);

        const translatedChunk = transRes.data.translatedText;

        // QA
        const reqIdQa = randomUUID();
        const qaRes = await this.qa.execute({
          requestId: reqIdQa,
          jobId: req.jobId,
          payload: {
            sourceChunk: chunk.text,
            translatedChunk: translatedChunk
          },
          context
        });
        if (!qaRes.success || !qaRes.data) throw new Error(`QA failed: ${qaRes.error}`);
        globalAudit.push(...qaRes.auditLog);

        if (!qaRes.data.passed) {
          log(`QA Failed for chunk ${chunk.id}`, qaRes.data.issues);
          overallStatus = 'FAILED_QA'; // Fail-Closed protocol
          // We could break here or continue to gather more errors. For strict fail-closed, we break.
          throw new Error(`QA verification failed. Export blocked. Issues: ${qaRes.data.issues.join(', ')}`);
        }

        translatedChunks.push(translatedChunk);
      }

      log('Workflow completed successfully');
      return {
        jobId: req.jobId,
        status: overallStatus,
        translatedText: translatedChunks.join('\n\n'),
        totalLatencyMs: Date.now() - startTime,
        auditTrail: globalAudit
      };

    } catch (e: any) {
      log('Workflow aborted due to error', { error: e.message });
      return {
        jobId: req.jobId,
        status: 'SYSTEM_ERROR',
        error: e.message,
        totalLatencyMs: Date.now() - startTime,
        auditTrail: globalAudit
      };
    }
  }
}