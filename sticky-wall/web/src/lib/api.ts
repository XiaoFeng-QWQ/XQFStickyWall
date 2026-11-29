const BASE = '/api'

let accessToken: string | null = localStorage.getItem('access')

export function setAccess(t: string | null) {
  accessToken = t
  if (t) localStorage.setItem('access', t)
  else localStorage.removeItem('access')
}

export function getAccess() { return accessToken }

async function refresh() {
  const refreshToken = localStorage.getItem('refresh')
  if (!refreshToken) throw new Error('no refresh token')
  const r = await fetch(`${BASE}/auth/refresh`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  })
  if (!r.ok) throw new Error('refresh failed')
  const data = await r.json()
  setAccess(data.access)
  localStorage.setItem('refresh', data.refresh)
  return data.access
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const doFetch = (token: string | null) =>
    fetch(BASE + path, {
      method: opts.method ?? 'GET',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    })

  let res = await doFetch(accessToken)
  if (res.status === 401 && localStorage.getItem('refresh')) {
    try {
      const t = await refresh()
      res = await doFetch(t)
    } catch { /* 让下方统一报错 */ }
  }
  if (!res.ok) {
    const err: any = new Error(res.statusText)
    err.status = res.status
    err.body = await res.json().catch(() => null)
    throw err
  }
  if (res.status === 204) return undefined as T
  return res.json()
}
