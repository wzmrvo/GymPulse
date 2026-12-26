import type { ApiErrorEnvelope } from '@gympulse/shared';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
    public readonly details?: Array<{ field?: string; issue: string }>,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

let inMemoryCsrfToken: string | null = null;
let inFlightCsrfRefresh: Promise<string | null> | null = null;

// Keep in-memory CSRF tokens synchronized across open same-origin tabs so
// reloading one tab (which rotates the session's CSRF token) never breaks
// saves in another open tab.
const csrfChannel =
  typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('gympulse_csrf') : null;

if (csrfChannel) {
  csrfChannel.onmessage = (event: MessageEvent<{ type?: string; token?: string | null }>) => {
    if (event.data?.type === 'csrf' && (typeof event.data.token === 'string' || event.data.token === null)) {
      inMemoryCsrfToken = event.data.token;
    }
  };
}

export function setCsrfToken(token: string | null): void {
  inMemoryCsrfToken = token;
  try {
    csrfChannel?.postMessage({ type: 'csrf', token });
  } catch {
    // ignore channel errors
  }
}

async function refreshCsrfTokenOnce(): Promise<string | null> {
  if (!inFlightCsrfRefresh) {
    inFlightCsrfRefresh = (async () => {
      try {
        const res = await fetch('/api/v1/auth/me', {
          method: 'GET',
          credentials: 'include',
        });
        if (!res.ok) return null;
        const body = (await res.json()) as { data?: { csrfToken?: string } };
        const fresh = body?.data?.csrfToken ?? null;
        if (fresh) {
          setCsrfToken(fresh);
        }
        return fresh;
      } catch {
        return null;
      } finally {
        inFlightCsrfRefresh = null;
      }
    })();
  }
  return inFlightCsrfRefresh;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  _csrfRetried = false,
): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();
  const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
  const headers = new Headers(options.headers ?? {});

  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryCsrfToken && isMutating) {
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

    const code = errBody?.error?.code ?? 'REQUEST_FAILED';
    // Auto-heal stale multi-tab CSRF token once via same-origin /auth/me.
    if (
      res.status === 403 &&
      isMutating &&
      !_csrfRetried &&
      path !== '/auth/login' &&
      path !== '/auth/register-gym' &&
      (code === 'CSRF_TOKEN_INVALID' || code === 'CSRF_TOKEN_MISSING')
    ) {
      const fresh = await refreshCsrfTokenOnce();
      if (fresh) {
        return apiRequest<T>(path, options, true);
      }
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
      code,
      message,
      errBody?.error?.request_id,
      errBody?.error?.details,
    );
  }

  return (await res.json()) as T;
}
