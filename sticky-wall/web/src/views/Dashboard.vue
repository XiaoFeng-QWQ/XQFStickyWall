<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../lib/api'
import { useAuthStore } from '../stores/auth'
import AsyncButton from '../components/AsyncButton.vue'

const auth = useAuthStore()
const router = useRouter()
const owned = ref<any[]>([])
const joined = ref<any[]>([])
const publicOnes = ref<any[]>([])
const pending = ref<any[]>([])
const inviteErr = ref('')
const showCreate = ref(false)
const name = ref('')
const description = ref('')
const creating = ref(false)
const createErr = ref('')
/** 正在处理的邀请 id（接受/忽略都要防连点） */
const actingInvite = ref('')

async function load() {
  const data = await api('/canvases')
  owned.value = data.owned
  joined.value = data.joined
  publicOnes.value = data.public
  try { pending.value = await api('/invites/pending') } catch { pending.value = [] }
}

/** 接受邀请才真正成为成员 */
async function acceptInvite(i: any) {
  if (actingInvite.value) return
  actingInvite.value = i.id
  inviteErr.value = ''
  try {
    const out = await api(`/invites/${i.id}/accept`, { method: 'POST' })
    router.push(`/canvas/${out.canvasId}`)
  } catch (e: any) {
    inviteErr.value = e.body?.code === 'OWNER_ALREADY' ? '你已经是这面墙的墙主了' : '接受失败，稍后再试'
  } finally {
    actingInvite.value = ''
  }
}

/** 忽略：只是从列表里去掉，不会通知墙主 */
async function declineInvite(i: any) {
  if (actingInvite.value) return
  actingInvite.value = i.id
  try {
    await api(`/invites/${i.id}/decline`, { method: 'POST' })
    await load()
  } catch {
    inviteErr.value = '操作失败，稍后再试'
  } finally {
    actingInvite.value = ''
  }
}

async function create() {
  if (creating.value || !name.value.trim()) return
  creating.value = true
  createErr.value = ''
  try {
    const c = await api('/canvases', { method: 'POST', body: { name: name.value, description: description.value } })
    name.value = ''
    description.value = ''
    showCreate.value = false
    router.push(`/canvas/${c.id}`)
  } catch {
    createErr.value = '建墙失败，稍后再试'
  } finally {
    creating.value = false
  }
}

onMounted(load)
</script>

<template>
  <main class="dash">
    <header class="dash__head">
      <div>
        <h1 class="dash__title">XQFStickyWall<span class="brand-cn">留言墙</span></h1>
        <p class="muted">{{ auth.user?.name }}，今天想贴点什么？</p>
      </div>
      <div style="display: flex; gap: 10px; align-items: center;">
        <button class="btn" @click="showCreate = !showCreate">建一面新墙</button>
        <router-link class="btn" to="/settings">设置</router-link>
        <button class="btn" @click="auth.logout()">退出</button>
      </div>
    </header>

    <form v-if="showCreate" class="card anim-rise" style="display: grid; gap: 12px; margin-bottom: 20px;" @submit.prevent="create">
      <input v-model="name" class="field" placeholder="墙的名字" required maxlength="128" :disabled="creating" />
      <input v-model="description" class="field" placeholder="一句话介绍（可选）" maxlength="1000" :disabled="creating" />
      <p v-if="createErr" class="err anim-shake">{{ createErr }}</p>
      <AsyncButton class="btn--accent" type="submit" :busy="creating" loading-text="正在建墙…" style="justify-self: start;">创建</AsyncButton>
    </form>

    <template v-if="pending.length">
      <h2 class="dash__section">我收到的邀请</h2>
      <ul class="dash__grid stagger">
        <li v-for="i in pending" :key="i.id">
          <div class="card canvas-card">
            <div class="canvas-card__top">
              <div class="canvas-card__name">{{ i.canvas.name }}</div>
              <span class="vis-chip" :class="i.role === 'EDITOR' ? 'vis-chip--public' : ''">{{ i.role === 'EDITOR' ? '可编辑' : '只读' }}</span>
            </div>
            <div class="canvas-card__desc">{{ i.inviterName }} 邀请你 · {{ i.canvas.visibility === 'PUBLIC' ? '公开墙' : '私密墙' }}</div>
            <div class="invite-actions">
              <AsyncButton
                class="btn--accent"
                :busy="actingInvite === i.id"
                loading-text="接受中…"
                :disabled="!!actingInvite && actingInvite !== i.id"
                @click="acceptInvite(i)"
              >接受</AsyncButton>
              <button class="btn" :disabled="!!actingInvite" @click="declineInvite(i)">忽略</button>
            </div>
          </div>
        </li>
      </ul>
      <p v-if="inviteErr" class="err anim-shake">{{ inviteErr }}</p>
    </template>

    <template v-if="owned.length">
      <h2 class="dash__section">我的墙</h2>
      <ul class="dash__grid stagger">
        <li v-for="c in owned" :key="c.id">
          <router-link class="card canvas-card" :to="`/canvas/${c.id}`">
            <div class="canvas-card__top">
              <div class="canvas-card__name">{{ c.name }}</div>
              <span class="vis-chip" :class="c.visibility === 'PUBLIC' ? 'vis-chip--public' : ''">{{ c.visibility === 'PUBLIC' ? '公开' : '私密' }}</span>
            </div>
            <div v-if="c.description" class="canvas-card__desc">{{ c.description }}</div>
          </router-link>
        </li>
      </ul>
    </template>

    <template v-if="joined.length">
      <h2 class="dash__section">我加入的</h2>
      <ul class="dash__grid stagger">
        <li v-for="c in joined" :key="c.id">
          <router-link class="card canvas-card" :to="`/canvas/${c.id}`">
            <div class="canvas-card__name">{{ c.name }}</div>
          </router-link>
        </li>
      </ul>
    </template>

    <template v-if="publicOnes.length">
      <h2 class="dash__section">公共墙</h2>
      <ul class="dash__grid stagger">
        <li v-for="c in publicOnes" :key="c.id">
          <router-link class="card canvas-card" :to="`/canvas/${c.id}`">
            <div class="canvas-card__name">{{ c.name }}</div>
            <div class="canvas-card__desc">{{ c.description }}</div>
          </router-link>
        </li>
      </ul>
    </template>
  </main>
</template>

<style scoped>
.invite-actions { display: flex; gap: 8px; margin-top: 12px; }
.err { color: var(--danger); font-size: 13px; }
</style>
