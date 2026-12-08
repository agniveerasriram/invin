export class ApiError extends Error {
  status: number;
  field?: string;
  data?: unknown;

  constructor(message: string, status: number, field?: string, data?: unknown) {
    super(message);
    this.status = status;
    this.field = field;
    this.data = data;
  }
}

export async function apiRequest<T>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const errObj = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
    throw new ApiError(
      String(errObj.error || `Request failed with status ${res.status}`),
      res.status,
      typeof errObj.field === 'string' ? errObj.field : undefined,
      data,
    );
  }

  return data as T;
}

export function formatCurrency(val: number | undefined | null): string {
  if (val === undefined || val === null || Number.isNaN(Number(val))) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(Number(val));
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
