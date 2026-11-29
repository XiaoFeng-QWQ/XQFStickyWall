<script setup lang="ts">
import { ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { api } from '../lib/api'
import AsyncButton from '../components/AsyncButton.vue'

const auth = useAuthStore()
const router = useRouter()
const route = useRoute()
const identifier = ref('')
const password = ref('')
const err = ref('')
const busy = ref(false)
const forgotMsg = ref('')

async function forgot() {
  forgotMsg.value = ''
  const mail = identifier.value.trim()
  if (!mail.includes('@')) { forgotMsg.value = '找回密码要填邮箱'; return }
  try {
    await api('/auth/forgot-password', { method: 'POST', body: { email: mail } })
  } catch { /* 不暴露账号是否存在，失败也照样提示 */ }
  forgotMsg.value = '如果这个邮箱注册过，会收到一封重置密码的邮件'
}

async function submit() {
  if (busy.value) return
  busy.value = true
  err.value = ''
  try {
    await auth.login(identifier.value.trim(), password.value)
    router.replace((route.query.redirect as string) || '/')
  } catch (e: any) {
    err.value = e.body?.code === 'BAD_CREDENTIALS' ? '邮箱或密码不对' : e.body?.code === 'ACCOUNT_DISABLED' ? '账号已被封禁' : '登录失败'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main class="auth">
    <form class="card auth__card" @submit.prevent="submit">
      <h1 class="auth__title">XQFStickyWall</h1>
      <p class="muted">在墙上贴一张便签，写点东西。</p>
      <input v-model="identifier" class="field" type="text" placeholder="邮箱或用户名" required autocomplete="username" :disabled="busy" />
      <input v-model="password" class="field" type="password" placeholder="密码" required autocomplete="current-password" :disabled="busy" />
      <p v-if="err" class="auth__err anim-shake">{{ err }}</p>
      <p class="muted auth__foot"><a href="#" @click.prevent="forgot">忘记密码？</a></p>
      <p v-if="forgotMsg" class="muted auth__foot anim-fade">{{ forgotMsg }}</p>
      <AsyncButton class="auth__submit" type="submit" :busy="busy" loading-text="正在进来…">进来</AsyncButton>
      <p class="muted auth__foot">还没有号？<router-link to="/register">注册一个</router-link></p>
      <p class="muted auth__foot"><router-link to="/public">先不登录，逛逛公共墙 →</router-link></p>
    </form>
  </main>
</template>
