// Phase 69: Cost & Usage Engine

export interface UsageMetric {
  userId: string;
  projectId?: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUSD: number;
  timestamp: string;
}

const MAX_COST_METRICS = 10_000;

class CostTrackerService {
  private metrics: UsageMetric[] = [];
  private dailyUserLimitsUSD: Map<string, number> = new Map();

  setUserDailyLimit(userId: string, limitUSD: number) {
    this.dailyUserLimitsUSD.set(userId, limitUSD);
  }

  recordUsage(metric: Omit<UsageMetric, 'timestamp'>): UsageMetric {
    const fullMetric: UsageMetric = {
      ...metric,
      timestamp: new Date().toISOString()
    };

    // Check daily limit
    const userTodayCost = this.getUserDailyCost(metric.userId);
    const limit = this.dailyUserLimitsUSD.get(metric.userId) || 10.0; // $10/day default limit

    if (userTodayCost + metric.estimatedCostUSD > limit) {
      throw new Error(`Daily API usage quota exceeded ($${limit.toFixed(2)} limit reached). Please try again tomorrow.`);
    }

    this.metrics.push(fullMetric);
    if (this.metrics.length > MAX_COST_METRICS) {
      this.metrics.splice(0, this.metrics.length - MAX_COST_METRICS);
    }
    return fullMetric;
  }

  getUserDailyCost(userId: string): number {
    const today = new Date().toISOString().split('T')[0];
    return this.metrics
      .filter(m => m.userId === userId && m.timestamp.startsWith(today))
      .reduce((sum, m) => sum + m.estimatedCostUSD, 0);
  }

  getUserTotalUsage(userId: string): { totalTokens: number; totalCostUSD: number; requestCount: number } {
    const userMetrics = this.metrics.filter(m => m.userId === userId);
    return {
      totalTokens: userMetrics.reduce((sum, m) => sum + m.inputTokens + m.outputTokens, 0),
      totalCostUSD: userMetrics.reduce((sum, m) => sum + m.estimatedCostUSD, 0),
      requestCount: userMetrics.length
    };
  }
}

export const costTracker = new CostTrackerService();
