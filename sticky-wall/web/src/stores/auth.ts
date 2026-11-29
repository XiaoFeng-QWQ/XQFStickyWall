import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { api, setAccess } from '../lib/api'
import { setSocketToken } from '../lib/socket'

export const useAuthStore = defineStore('auth', () => {
  const user = ref<any>(null)
  const loaded = ref(false)

  const isLoggedIn = computed(() => !!user.value)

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

  return { user, loaded, isLoggedIn, fetchMe, login, register, logout }
})
