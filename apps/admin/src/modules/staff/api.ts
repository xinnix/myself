const TOKEN_KEY = 'staffToken';
const BASE = '/api/retail/staff';

export function getStaffToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStaffToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function staffRequest<T = unknown>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown } = {},
): Promise<T> {
  const token = getStaffToken();
  const res = await fetch(`${BASE}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const errBody = (data ?? {}) as {
      message?: unknown;
      error?: { message?: unknown } | string;
    };
    const raw =
      errBody.message ??
      (typeof errBody.error === 'string' ? errBody.error : errBody.error?.message);
    const msg = Array.isArray(raw)
      ? raw.join('；')
      : typeof raw === 'string'
        ? raw
        : `请求失败（${res.status}）`;
    if (res.status === 401) setStaffToken(null);
    throw new Error(msg);
  }
  // Nest TransformInterceptor 将所有 REST 响应包成 { success, statusCode, message, data }
  const body = (data ?? {}) as { data?: unknown };
  return (body.data !== undefined ? body.data : data) as T;
}
