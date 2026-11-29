<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { api } from '../lib/api'
import { oauthErrorText, providerName } from '../lib/oauth'
import AsyncButton from '../components/AsyncButton.vue'

const auth = useAuthStore()
const router = useRouter()
const route = useRoute()
const identifier = ref('')
const password = ref('')
const err = ref('')
const busy = ref(false)
const forgotMsg = ref('')

const oauthErr = computed(() => oauthErrorText(route.query.oauth_error))

onMounted(() => { void auth.loadProviders() })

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

function oauthLogin(id: string) {
  if (busy.value) return
  const redirect = (route.query.redirect as string) || '/'
  window.location.href = `/api/auth/${id}?redirect=${encodeURIComponent(redirect)}`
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
      <p v-if="oauthErr" class="auth__err anim-shake">{{ oauthErr }}</p>
      <p class="muted auth__foot"><a href="#" @click.prevent="forgot">忘记密码？</a></p>
      <p v-if="forgotMsg" class="muted auth__foot anim-fade">{{ forgotMsg }}</p>
      <AsyncButton class="auth__submit" type="submit" :busy="busy" loading-text="正在进来…">进来</AsyncButton>

      <template v-if="auth.providers.length">
        <div class="auth__divider"><span>或</span></div>
        <div class="oauth-btns">
          <button
            v-for="p in auth.providers"
            :key="p.id"
            type="button"
            class="btn oauth-btn"
            :disabled="busy"
            @click="oauthLogin(p.id)"
          >
            <svg v-if="p.id === 'github'" viewBox="0 0 16 16" aria-hidden="true">
              <path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
            </svg>
            <svg v-else-if="p.id === 'microsoft'" viewBox="0 0 16 16" aria-hidden="true">
              <path fill="#f25022" d="M1 1h6.5v6.5H1z" />
              <path fill="#7fba00" d="M8.5 1H15v6.5H8.5z" />
              <path fill="#00a4ef" d="M1 8.5h6.5V15H1z" />
              <path fill="#ffb900" d="M8.5 8.5H15V15H8.5z" />
            </svg>
            用 {{ providerName(p.id) }} 登录
          </button>
        </div>
      </template>

      <p class="muted auth__foot">还没有号？<router-link to="/register">注册一个</router-link></p>
      <p class="muted auth__foot"><router-link to="/public">先不登录，逛逛公共墙 →</router-link></p>
    </form>
  </main>
</template>
