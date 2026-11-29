<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import AsyncButton from '../components/AsyncButton.vue'

const auth = useAuthStore()
const router = useRouter()
const identifier = ref('')
const password = ref('')
const err = ref('')
const busy = ref(false)

async function submit() {
  if (busy.value) return
  busy.value = true
  err.value = ''
  try {
    await auth.login(identifier.value.trim(), password.value)
    router.replace('/')
  } catch (e: any) {
    err.value = e.message === 'NOT_ADMIN' ? '不是管理员账号' : e.body?.code === 'BAD_CREDENTIALS' ? '邮箱或密码不对' : '登录失败'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main class="auth">
    <form class="card auth__card" @submit.prevent="submit">
      <h1 class="page-title">管理台</h1>
      <input v-model="identifier" class="field" type="text" placeholder="管理员邮箱或用户名" required autocomplete="username" :disabled="busy" />
      <input v-model="password" class="field" type="password" placeholder="密码" required autocomplete="current-password" :disabled="busy" />
      <p v-if="err" class="anim-shake" style="color: var(--danger); font-size: 13px; margin: 0;">{{ err }}</p>
      <AsyncButton type="submit" :busy="busy" loading-text="正在进入…">进入</AsyncButton>
    </form>
  </main>
</template>

<style scoped>
.auth { min-height: 100vh; display: grid; place-items: center; padding: 24px; }
.auth__card { width: min(400px, 100%); display: grid; gap: 14px; transform: rotate(-0.6deg); }
</style>
