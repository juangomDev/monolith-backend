import type { SsrfGuardPort } from '../../../core/ports/security.ports.js';
import type { WebhookDispatcherPort } from '../domain/form.entity.js';

export class HttpWebhookDispatcher implements WebhookDispatcherPort {
  constructor(private readonly ssrfGuard: SsrfGuardPort) {}

  public async dispatch(
    url: string,
    payload: Record<string, unknown>
  ): Promise<{ dispatched: boolean; statusCode?: number; error?: string }> {
    const safeUrl = await this.ssrfGuard.assertSafeUrl(url);

    try {
      const response = await fetch(safeUrl.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });

      return {
        dispatched: response.ok,
        statusCode: response.status,
      };
    } catch (err) {
      return {
        dispatched: false,
        error: err instanceof Error ? err.message : 'Error enviando webhook externo',
      };
    }
  }
}
