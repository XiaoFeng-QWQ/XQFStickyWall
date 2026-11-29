import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { api, setAccess } from '../lib/api'
import { setSocketToken } from '../lib/socket'
import type { OAuthProviderInfo } from '../lib/oauth'

type PendingRegistration = { ticket: string; email: string; nextResendAt: number }

const PENDING_KEY = 'xqf.pendingRegistration'

function loadPending(): PendingRegistration | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null')
    if (typeof p?.ticket === 'string' && typeof p?.email === 'string') {
      return { ticket: p.ticket, email: p.email, nextResendAt: Number(p.nextResendAt) || 0 }
    }
  } catch { /* sessionStorage 里的内容坏了就当没有 */ }
  return null
}

function storePending(p: PendingRegistration | null) {
  try {
    if (p) sessionStorage.setItem(PENDING_KEY, JSON.stringify(p))
    else sessionStorage.removeItem(PENDING_KEY)
  } catch { /* 隐私模式下写不了就只放内存 */ }
}

function pendingError(code: string) {
  return Object.assign(new Error(code), { body: { code } })
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref<any>(null)
  const loaded = ref(false)
  const providers = ref<OAuthProviderInfo[]>([])
  let providersLoaded = false

  /** 正在验证码里的注册：ticket 只存浏览器 sessionStorage */
  const pendingRegistration = ref<PendingRegistration | null>(loadPending())

  const isLoggedIn = computed(() => !!user.value)

  function savePending(p: PendingRegistration | null) {
    pendingRegistration.value = p
    storePending(p)
  }

  function clearPending() {
    savePending(null)
  }

  function applySession(out: any) {
    setAccess(out.access)
    localStorage.setItem('refresh', out.refresh)
    user.value = out.user
    loaded.value = true
    setSocketToken(out.access)
  }

  /** 配置了 client id/secret 的第三方登录方式；没配置就返回空数组（按钮不显示） */
  async function loadProviders() {
    if (providersLoaded) return providers.value
    try {
      const out = await api<{ providers: OAuthProviderInfo[] }>('/auth/providers')
      providers.value = out.providers ?? []
      providersLoaded = true
    } catch {
      // 老版本服务端没有这个接口时静默失败，不影响账号密码登录
    }
    return providers.value
  }

  /** OAuth 回调页带回来的一次性 code → 换登录态 */
  async function exchangeOAuth(code: string) {
    const out = await api('/auth/oauth/exchange', { method: 'POST', body: { code } })
    applySession(out)
    return out
  }

  async function fetchMe() {
    if (!localStorage.getItem('access')) { loaded.value = true; return }
    try {
      user.value = await api('/auth/me')
    } catch {
      setAccess(null)
      user.value = null
    } finally {
      loaded.value = true
    }
  }

  async function login(identifier: string, password: string) {
    const out = await api('/auth/login', { method: 'POST', body: { identifier, password } })
    applySession(out)
    return out
  }

  /** 注册第一步：服务端只发验证码，返回的 ticket 用来走完注册 */
  async function startRegistration(email: string, password: string, name: string) {
    const out = await api<{ ok: boolean; ticket: string; email: string; retryAfter: number }>('/auth/register', {
      method: 'POST',
      body: { email, password, name },
    })
    savePending({
      ticket: out.ticket,
      email: out.email,
      nextResendAt: Date.now() + (Number(out.retryAfter) || 60) * 1000,
    })
    return out
  }

  /** 注册第二步：验证码通过后服务端才建号，这里顺手拿到登录态 */
  async function verifyRegistration(code: string) {
    const pending = pendingRegistration.value
    if (!pending) throw pendingError('CODE_EXPIRED')
    const out = await api('/auth/register/verify', { method: 'POST', body: { ticket: pending.ticket, code } })
    applySession(out)
    clearPending()
    return out
  }

  async function resendRegistrationCode() {
    const pending = pendingRegistration.value
    if (!pending) throw pendingError('CODE_EXPIRED')
    try {
      const out = await api<{ ok: boolean; retryAfter: number }>('/auth/register/resend', {
        method: 'POST',
        body: { ticket: pending.ticket },
      })
      savePending({ ...pending, nextResendAt: Date.now() + (Number(out.retryAfter) || 60) * 1000 })
      return out
    } catch (e: any) {
      // 服务端冷却时间比本地计时更准，按它对齐按钮倒计时
      if (e.status === 429 && e.body?.retryAfter) {
        savePending({ ...pending, nextResendAt: Date.now() + Number(e.body.retryAfter) * 1000 })
      }
      throw e
    }
  }

  function logout() {
    const refreshToken = localStorage.getItem('refresh')
    setAccess(null)
    localStorage.removeItem('refresh')
    user.value = null
    setSocketToken(null)
    if (refreshToken) api('/auth/logout', { method: 'POST', body: { refreshToken } }).catch(() => {})
  }

  return {
    user, loaded, providers, isLoggedIn, pendingRegistration,
    fetchMe, loadProviders, exchangeOAuth, login, logout,
    startRegistration, verifyRegistration, resendRegistrationCode, clearPending,
  }
})
