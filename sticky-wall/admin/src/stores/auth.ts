import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { api, setAccess } from '../lib/api'

export const useAuthStore = defineStore('admin-auth', () => {
  const user = ref<any>(null)
  const loaded = ref(false)

  const isAdmin = computed(() => user.value?.role === 'ADMIN')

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

  async function login(email: string, password: string) {
    const out = await api('/auth/login', { method: 'POST', body: { email, password } })
    if (out.user.role !== 'ADMIN') throw new Error('NOT_ADMIN')
    setAccess(out.access)
    localStorage.setItem('refresh', out.refresh)
    user.value = out.user
  }

  function logout() {
    setAccess(null)
    localStorage.removeItem('refresh')
    user.value = null
  }

  return { user, loaded, isAdmin, fetchMe, login, logout }
})
