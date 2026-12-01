export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string, public fields?: Record<string, string>) { super(message); }
}

async function req<T = any>(method: string, path: string, body?: unknown, form?: FormData): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api' + path, {
      method, credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
  } catch {
    throw new ApiError('No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo.', 0, 'OFFLINE');
  }
  if (res.status === 204) return undefined as T;
  const ct = res.headers.get('content-type') ?? '';
  const data = ct.includes('json') ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('eduia:unauth'));
    throw new ApiError(data?.error ?? `Error ${res.status}`, res.status, data?.code, data?.fields);
  }
  return data as T;
}
export const api = {
  get: <T = any>(p: string) => req<T>('GET', p),
  post: <T = any>(p: string, b: unknown = {}) => req<T>('POST', p, b),
  put: <T = any>(p: string, b: unknown) => req<T>('PUT', p, b),
  patch: <T = any>(p: string, b: unknown) => req<T>('PATCH', p, b),
  del: <T = any>(p: string) => req<T>('DELETE', p),
  upload: <T = any>(p: string, f: FormData) => req<T>('POST', p, undefined, f),
};
