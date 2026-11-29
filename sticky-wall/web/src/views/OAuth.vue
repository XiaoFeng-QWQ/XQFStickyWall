<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { oauthErrorText } from '../lib/oauth'

const router = useRouter()
const route = useRoute()
const auth = useAuthStore()
const err = ref('')

onMounted(async () => {
  const code = typeof route.query.code === 'string' ? route.query.code : ''
  if (!code) {
    err.value = oauthErrorText(route.query.oauth_error) || '登录凭证不完整，回登录页再试一次'
    return
  }

  try {
    await auth.exchangeOAuth(code)
    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '/'
    // 只允许站内跳转，防止被塞一个外链
    router.replace(redirect.startsWith('/') && !redirect.startsWith('//') ? redirect : '/')
  } catch (e: any) {
    err.value = oauthErrorText(e.body?.code) || '登录没成功，回登录页再试一次'
    router.replace({ path: '/login', query: { oauth_error: e.body?.code || 'OAUTH_FAILED' } })
  }
})
</script>

<template>
  <main class="auth">
    <div class="card auth__card">
      <h1 class="auth__title">正在进来…</h1>
      <p v-if="err" class="auth__err anim-shake">{{ err }}</p>
      <p class="muted">第三方账号验证通过，马上就把你放到墙上。</p>
      <router-link v-if="err" class="btn" to="/login">回登录页</router-link>
    </div>
  </main>
</template>
