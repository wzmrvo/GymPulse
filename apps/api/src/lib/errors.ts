import type { ApiErrorDetail, ApiErrorEnvelope } from '@gympulse/shared';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { ZodError } from 'zod';

export class AppError extends Error {
  constructor(
    public readonly status: ContentfulStatusCode,
    public readonly code: string,
    message: string,
    public readonly details?: ApiErrorDetail[],
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function formatErrorEnvelope(
  requestId: string,
  code: string,
  message: string,
  details?: ApiErrorDetail[],
): ApiErrorEnvelope {
  return {
    error: {
      code,
      message,
      ...(details && details.length > 0 ? { details } : {}),
      request_id: requestId,
    },
  };
}

export function mapUnknownError(err: unknown): {
  status: ContentfulStatusCode;
  code: string;
  message: string;
  details?: ApiErrorDetail[];
} {
  if (err instanceof AppError) {
    return {
      status: err.status,
      code: err.code,
      message: err.message,
      details: err.details,
    };
  }

  if (err instanceof ZodError) {
    return {
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: err.issues.map((i) => ({
        field: i.path.join('.') || undefined,
        issue: i.message,
      })),
    };
  }

  // PostgreSQL error codes — never expose raw SQL messages or constraint names.
  const pgCode = (err as { code?: string } | null)?.code;
  if (pgCode === '23505') {
    return { status: 409, code: 'CONFLICT', message: 'A record with that unique value already exists' };
  }
  if (pgCode === '23503') {
    return { status: 400, code: 'INVALID_REFERENCE', message: 'Referenced resource does not exist in this organization' };
  }
  if (pgCode === '22P02') {
    return { status: 400, code: 'INVALID_FORMAT', message: 'Invalid identifier or field format' };
  }

  return {
    status: 500,
    code: 'INTERNAL_ERROR',
    message: 'An unexpected error occurred',
  };
}
