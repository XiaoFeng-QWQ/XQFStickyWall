<script setup lang="ts">
import { onMounted } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { setAccess } from '../lib/api'

const router = useRouter()
const route = useRoute()
const auth = useAuthStore()

onMounted(async () => {
  const access = route.query.access as string
  const refresh = route.query.refresh as string
  if (access) {
    setAccess(access)
    localStorage.setItem('refresh', refresh)
    auth.user = null
    await auth.fetchMe()
    router.replace('/')
  } else {
    router.replace('/login')
  }
})
</script>

<template>
  <main class="auth"><p class="muted">正在登录…</p></main>
</template>
