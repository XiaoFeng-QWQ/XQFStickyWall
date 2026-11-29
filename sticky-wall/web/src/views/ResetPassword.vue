<script setup lang="ts">
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../lib/api'
import AsyncButton from '../components/AsyncButton.vue'

const route = useRoute()
const router = useRouter()
const password = ref('')
const password2 = ref('')
const busy = ref(false)
const err = ref('')
const done = ref(false)

async function submit() {
  if (busy.value) return
  err.value = ''
  if (password.value.length < 8) { err.value = '新密码至少 8 位'; return }
  if (password.value !== password2.value) { err.value = '两次输入不一样'; return }
  busy.value = true
  try {
    await api('/auth/reset-password', { method: 'POST', body: { token: route.query.token, password: password.value } })
    done.value = true
  } catch (e: any) {
    err.value = e.body?.code === 'INVALID_TOKEN' ? '链接无效或已经用过了' : '没改成功，稍后再试'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main class="auth">
    <div class="card auth__card">
      <template v-if="!done">
        <h1 class="auth__title">设置新密码</h1>
        <p class="muted">链接 24 小时内有效，用完就作废。</p>
        <input v-model="password" class="field" type="password" placeholder="新密码（至少 8 位）" autocomplete="new-password" :disabled="busy" />
        <input v-model="password2" class="field" type="password" placeholder="再输一次" autocomplete="new-password" :disabled="busy" />
        <p v-if="err" class="auth__err anim-shake">{{ err }}</p>
        <AsyncButton class="auth__submit" :busy="busy" loading-text="正在提交…" @click="submit">改好了</AsyncButton>
      </template>
      <template v-else>
        <h1 class="auth__title">改好了</h1>
        <p class="muted anim-fade">其它设备上的登录已经失效，用新密码重新登录。</p>
        <button class="btn auth__submit" @click="router.push('/login')">去登录</button>
      </template>
    </div>
  </main>
</template>
