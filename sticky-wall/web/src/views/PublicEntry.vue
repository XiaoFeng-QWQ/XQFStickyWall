<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../lib/api'

const router = useRouter()
const err = ref('')

onMounted(async () => {
  try {
    const c = await api<{ id: string }>('/public/canvas')
    await router.replace(`/canvas/${c.id}`)
  } catch {
    err.value = '还没有可逛的公共墙，先去登录吧'
    window.setTimeout(() => router.replace('/login'), 1200)
  }
})
</script>

<template>
  <main class="entry">
    <div class="card entry__card">
      <h1 class="entry__title">XQFStickyWall</h1>
      <p v-if="!err" class="muted">正在找到公共墙…</p>
      <p v-else class="muted">{{ err }}</p>
    </div>
  </main>
</template>

<style scoped>
.entry { min-height: 100vh; display: grid; place-items: center; padding: 24px; }
.entry__card { width: min(360px, 100%); display: grid; gap: 10px; transform: rotate(-0.6deg); }
.entry__title { font-size: 30px; }
</style>
