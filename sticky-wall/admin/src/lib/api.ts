const BASE = '/api'

let accessToken: string | null = localStorage.getItem('access')

export function setAccess(t: string | null) {
  accessToken = t
  if (t) localStorage.setItem('access', t)
  else localStorage.removeItem('access')
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(BASE + path, {
    method: opts.method ?? 'GET',
    headers: {
      'content-type': 'application/json',
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  })
  if (!res.ok) {
    const err: any = new Error(res.statusText)
    err.status = res.status
    err.body = await res.json().catch(() => null)
    throw err
  }
  if (res.status === 204) return undefined as T
  return res.json()
}
