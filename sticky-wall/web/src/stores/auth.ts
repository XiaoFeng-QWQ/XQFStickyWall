import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { api, setAccess } from '../lib/api'
import { setSocketToken } from '../lib/socket'
import type { OAuthProviderInfo } from '../lib/oauth'

export const useAuthStore = defineStore('auth', () => {
  const user = ref<any>(null)
  const loaded = ref(false)
  const providers = ref<OAuthProviderInfo[]>([])
  let providersLoaded = false

  const isLoggedIn = computed(() => !!user.value)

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
    setAccess(out.access)
    localStorage.setItem('refresh', out.refresh)
    user.value = out.user
    loaded.value = true
    setSocketToken(out.access)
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
    setAccess(out.access)
    localStorage.setItem('refresh', out.refresh)
    user.value = out.user
    setSocketToken(out.access)
    return out
  }

  async function register(email: string, password: string, name: string) {
    const out = await api('/auth/register', { method: 'POST', body: { email, password, name } })
    setAccess(out.access)
    localStorage.setItem('refresh', out.refresh)
    user.value = out.user
    setSocketToken(out.access)
    return out
  }

  function logout() {
    const refreshToken = localStorage.getItem('refresh')
    setAccess(null)
    localStorage.removeItem('refresh')
    user.value = null
    setSocketToken(null)
    if (refreshToken) api('/auth/logout', { method: 'POST', body: { refreshToken } }).catch(() => {})
  }

  return { user, loaded, providers, isLoggedIn, fetchMe, loadProviders, exchangeOAuth, login, register, logout }
})
