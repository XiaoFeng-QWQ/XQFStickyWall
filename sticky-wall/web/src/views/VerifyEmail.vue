<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api, setAccess } from '../lib/api'
import { useAuthStore } from '../stores/auth'
import { setSocketToken } from '../lib/socket'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const state = ref<'loading' | 'ok' | 'fail'>('loading')

onMounted(async () => {
  try {
    const out = await api<any>('/auth/verify-email', { method: 'POST', body: { token: route.query.token } })
    // 服务端验证完直接带一套登录凭证回来，落地就是已登录状态
    if (out?.access) {
      setAccess(out.access)
      localStorage.setItem('refresh', out.refresh)
      setSocketToken(out.access)
      await auth.fetchMe().catch(() => {})
    }
    state.value = 'ok'
    // 稍等一下让人看清「验证成功」，然后自动进大厅
    setTimeout(() => router.replace('/'), 900)
  } catch {
    state.value = 'fail'
  }
})
</script>

<template>
  <main class="auth">
    <div class="card auth__card">
      <h1 class="auth__title">
        {{ state === 'loading' ? '正在验证…' : state === 'ok' ? '邮箱已验证' : '验证失败' }}
      </h1>
      <p class="muted">
        {{ state === 'ok' ? '已经帮你登录了，马上进大厅…' : state === 'fail' ? '链接无效或已经用过了，去登录页重发一封。' : '稍等一下' }}
      </p>
      <button v-if="state === 'ok'" class="btn auth__submit" @click="router.replace('/')">立刻进大厅</button>
      <button v-else-if="state === 'fail'" class="btn auth__submit" @click="router.replace('/login')">去登录</button>
    </div>
  </main>
</template>
