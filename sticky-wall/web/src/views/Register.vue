<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { oauthErrorText, providerName } from '../lib/oauth'
import AsyncButton from '../components/AsyncButton.vue'

const auth = useAuthStore()
const router = useRouter()
const route = useRoute()
const name = ref('')
const email = ref('')
const password = ref('')
const err = ref('')
const busy = ref(false)

onMounted(() => { void auth.loadProviders() })

async function submit() {
  if (busy.value) return
  busy.value = true
  err.value = ''
  const mail = email.value.trim()
  const redirect = (route.query.redirect as string) || '/'
  try {
    await auth.startRegistration(mail, password.value, name.value)
    // 服务端已发验证码；账号还没建，去验证页填码后才建号
    router.replace({ path: '/verify', query: { redirect } })
  } catch (e: any) {
    const code = e.body?.code
    if (code === 'EMAIL_TAKEN') {
      err.value = '邮箱已被占用'
    } else if (code === 'CODE_SENT_RECENTLY') {
      // 本浏览器里已经有这个邮箱的待验证注册，直接去填码
      if (auth.pendingRegistration?.email === mail.toLowerCase()) {
        router.replace({ path: '/verify', query: { redirect } })
        return
      }
      err.value = `验证码刚发过，请 ${e.body?.retryAfter ?? 60} 秒后再试`
    } else if (code === 'VALIDATION') {
      err.value = '邮箱格式不对，或密码少于 8 位'
    } else {
      err.value = '注册失败，稍后再试'
    }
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
      <h1 class="auth__title">新便签</h1>
      <p class="muted">起个名字，验证邮箱后就能贴墙了。</p>
      <input v-model="name" class="field" type="text" placeholder="昵称" required maxlength="64" :disabled="busy" />
      <input v-model="email" class="field" type="email" placeholder="邮箱" required autocomplete="email" :disabled="busy" />
      <input v-model="password" class="field" type="password" placeholder="密码（至少 8 位）" required minlength="8" autocomplete="new-password" :disabled="busy" />
      <p v-if="err" class="auth__err anim-shake">{{ err }}</p>
      <p v-if="oauthErrorText(route.query.oauth_error)" class="auth__err anim-shake">{{ oauthErrorText(route.query.oauth_error) }}</p>
      <AsyncButton class="auth__submit" type="submit" :busy="busy" loading-text="正在注册…">贴上去</AsyncButton>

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
            用 {{ providerName(p.id) }} 注册
          </button>
        </div>
      </template>

      <p class="muted auth__foot">有号了？<router-link to="/login">直接进来</router-link></p>
    </form>
  </main>
</template>
