<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import AsyncButton from '../components/AsyncButton.vue'

const auth = useAuthStore()
const router = useRouter()
const name = ref('')
const email = ref('')
const password = ref('')
const err = ref('')
const busy = ref(false)

async function submit() {
  if (busy.value) return
  busy.value = true
  err.value = ''
  try {
    await auth.register(email.value, password.value, name.value)
    router.replace('/')
  } catch (e: any) {
    err.value = e.body?.code === 'EMAIL_TAKEN' ? '邮箱已被占用' : '注册失败'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main class="auth">
    <form class="card auth__card" @submit.prevent="submit">
      <h1 class="auth__title">新便签</h1>
      <p class="muted">起个名字，就能贴墙了。</p>
      <input v-model="name" class="field" type="text" placeholder="昵称" required maxlength="64" :disabled="busy" />
      <input v-model="email" class="field" type="email" placeholder="邮箱" required autocomplete="email" :disabled="busy" />
      <input v-model="password" class="field" type="password" placeholder="密码（至少 8 位）" required minlength="8" autocomplete="new-password" :disabled="busy" />
      <p v-if="err" class="auth__err anim-shake">{{ err }}</p>
      <AsyncButton class="auth__submit" type="submit" :busy="busy" loading-text="正在注册…">贴上去</AsyncButton>
      <p class="muted auth__foot">有号了？<router-link to="/login">直接进来</router-link></p>
    </form>
  </main>
</template>
