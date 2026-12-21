export interface BackgroundJobRecord {
  id: string;
  name: string;
  organizationId: string | null;
  status: 'completed' | 'failed';
  startedAt: string;
  finishedAt: string;
  summary?: string;
  error?: string;
}

export interface BackgroundJobRunner {
  readonly name: string;
  run<T>(
    name: string,
    organizationId: string | null,
    fn: () => Promise<T>,
  ): Promise<{ jobId: string; result: T }>;
  getRecentJobs(limit?: number): BackgroundJobRecord[];
}

/**
 * Lightweight in-process async job tracker for zero-spend local & pilot operation.
 * Replaceable with Cloudflare Queues / BullMQ / SQS later without changing module logic.
 */
export class InProcessJobRunner implements BackgroundJobRunner {
  readonly name = 'in_process';
  private readonly history: BackgroundJobRecord[] = [];

  async run<T>(
    name: string,
    organizationId: string | null,
    fn: () => Promise<T>,
  ): Promise<{ jobId: string; result: T }> {
    const id = `job_${crypto.randomUUID()}`;
    const startedAt = new Date().toISOString();
    try {
      const result = await fn();
      this.history.unshift({
        id,
        name,
        organizationId,
        status: 'completed',
        startedAt,
        finishedAt: new Date().toISOString(),
      });
      if (this.history.length > 100) this.history.length = 100;
      return { jobId: id, result };
    } catch (err) {
      this.history.unshift({
        id,
        name,
        organizationId,
        status: 'failed',
        startedAt,
        finishedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : String(err),
      });
      if (this.history.length > 100) this.history.length = 100;
      throw err;
    }
  }

  getRecentJobs(limit = 20): BackgroundJobRecord[] {
    return this.history.slice(0, Math.min(limit, 100));
  }
}
