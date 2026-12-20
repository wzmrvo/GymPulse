import type { ApiErrorEnvelope } from '@gympulse/shared';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

let inMemoryCsrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  inMemoryCsrfToken = token;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();
  const headers = new Headers(options.headers ?? {});

  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryCsrfToken && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    headers.set('X-CSRF-Token', inMemoryCsrfToken);
  }

  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      ...options,
      method,
      headers,
      credentials: 'include',
    });
  } catch {
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      'Cannot reach the GYMPULSE server. Make sure both `pnpm dev:web` and `pnpm dev:api` are running.',
    );
  }

  if (!res.ok) {
    let errBody: ApiErrorEnvelope | null = null;
    try {
      errBody = (await res.json()) as ApiErrorEnvelope;
    } catch {
      errBody = null;
    }
    const fallbackMessage =
      errBody === null && res.status >= 500
        ? `API server is unreachable (HTTP ${res.status}). Start it with \`pnpm dev:api\`.`
        : `Request failed (${res.status})`;
    const detailText =
      errBody?.error?.details && errBody.error.details.length > 0
        ? errBody.error.details
            .map((d) => (d.field ? `${d.field}: ${d.issue}` : d.issue))
            .join(' · ')
        : '';
    const baseMessage = errBody?.error?.message ?? fallbackMessage;
    const message = detailText ? `${baseMessage}: ${detailText}` : baseMessage;
    throw new ApiClientError(
      res.status,
      errBody?.error?.code ?? 'REQUEST_FAILED',
      message,
      errBody?.error?.request_id,
    );
  }

  return (await res.json()) as T;
}
