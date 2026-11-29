<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../lib/api'
import { useAuthStore } from '../stores/auth'
import AsyncButton from '../components/AsyncButton.vue'

const auth = useAuthStore()
const router = useRouter()

const name = ref('')
const bio = ref('')
const profBusy = ref(false)
const profMsg = ref('')
const profErr = ref('')

const oldPw = ref('')
const newPw = ref('')
const newPw2 = ref('')
const pwBusy = ref(false)
const pwMsg = ref('')
const pwErr = ref('')

const verifyBusy = ref(false)
const verifyMsg = ref('')
const verified = computed(() => !!auth.user?.emailVerifiedAt)

onMounted(async () => {
  if (!auth.user) await auth.fetchMe().catch(() => {})
  name.value = auth.user?.name ?? ''
  bio.value = (auth.user as any)?.bio ?? ''
})

async function saveProfile() {
  if (profBusy.value) return
  if (!name.value.trim()) { profErr.value = '名字不能空着'; return }
  profBusy.value = true
  profErr.value = ''
  profMsg.value = ''
  try {
    await api('/users/me', { method: 'PATCH', body: { name: name.value.trim(), bio: bio.value.trim() } })
    await auth.fetchMe()
    profMsg.value = '存好了，墙上的新便签会用这个署名'
  } catch (e: any) {
    profErr.value = e.body?.code === 'VALIDATION' ? '名字 1–64 字，简介最多 512 字' : '没存上，稍后再试'
  } finally {
    profBusy.value = false
  }
}

async function changePassword() {
  if (pwBusy.value) return
  pwErr.value = ''
  pwMsg.value = ''
  if (newPw.value.length < 8) { pwErr.value = '新密码至少 8 位'; return }
  if (newPw.value !== newPw2.value) { pwErr.value = '两次输入的新密码不一样'; return }
  pwBusy.value = true
  try {
    await api('/users/me/password', {
      method: 'POST',
      body: { oldPassword: oldPw.value, newPassword: newPw.value, refreshToken: localStorage.getItem('refresh') },
    })
    oldPw.value = ''
    newPw.value = ''
    newPw2.value = ''
    pwMsg.value = '密码已更新，其它设备需要重新登录'
  } catch (e: any) {
    pwErr.value = e.body?.code === 'BAD_OLD_PASSWORD' ? '旧密码不对' : '没改成，稍后再试'
  } finally {
    pwBusy.value = false
  }
}

async function resendVerify() {
  if (verifyBusy.value) return
  verifyBusy.value = true
  verifyMsg.value = ''
  try {
    await api('/auth/verification/resend', { method: 'POST' })
    verifyMsg.value = '验证邮件已发出，去邮箱点一下就行'
  } catch {
    verifyMsg.value = '没发出去，稍后再试'
  } finally {
    verifyBusy.value = false
  }
}

async function logout() {
  await auth.logout()
  router.push('/login')
}
</script>

<template>
  <main class="settings">
    <header class="settings__head">
      <router-link class="btn" to="/">← 返回大厅</router-link>
      <h1 class="settings__title">设置</h1>
    </header>

    <section class="card block">
      <h2 class="block__title">个人资料</h2>
      <label class="row">
        <span class="row__label">昵称</span>
        <input v-model="name" class="field" maxlength="64" placeholder="别人看到的署名" />
      </label>
      <label class="row">
        <span class="row__label">简介</span>
        <textarea v-model="bio" class="field" rows="2" maxlength="512" placeholder="一句话介绍（可选）" />
      </label>
      <p class="hint">便签上显示的是贴的时候的署名，改昵称不会改历史便签。</p>
      <p v-if="profErr" class="err anim-shake">{{ profErr }}</p>
      <p v-if="profMsg" class="ok anim-pop">{{ profMsg }}</p>
      <AsyncButton class="btn--accent" :busy="profBusy" loading-text="保存中…" @click="saveProfile">保存资料</AsyncButton>
    </section>

    <section class="card block">
      <h2 class="block__title">改密码</h2>
      <label class="row">
        <span class="row__label">旧密码</span>
        <input v-model="oldPw" class="field" type="password" autocomplete="current-password" />
      </label>
      <label class="row">
        <span class="row__label">新密码</span>
        <input v-model="newPw" class="field" type="password" autocomplete="new-password" placeholder="至少 8 位" />
      </label>
      <label class="row">
        <span class="row__label">再输一次</span>
        <input v-model="newPw2" class="field" type="password" autocomplete="new-password" />
      </label>
      <p class="hint">改完其它设备上的登录会被踢下线，这台继续用。</p>
      <p v-if="pwErr" class="err anim-shake">{{ pwErr }}</p>
      <p v-if="pwMsg" class="ok anim-pop">{{ pwMsg }}</p>
      <AsyncButton :busy="pwBusy" loading-text="更新中…" @click="changePassword">更新密码</AsyncButton>
    </section>

    <section class="card block">
      <h2 class="block__title">邮箱</h2>
      <p class="row row--plain">
        <span class="row__label">账号邮箱</span>
        <span>{{ auth.user?.email }}</span>
        <span class="chip" :class="verified ? 'chip--ok' : ''">{{ verified ? '已验证' : '未验证' }}</span>
      </p>
      <p v-if="!verified" class="hint">没验证也能用，验证后才能收找回密码的邮件。</p>
      <p v-if="verifyMsg" class="ok anim-pop">{{ verifyMsg }}</p>
      <AsyncButton v-if="!verified" :busy="verifyBusy" loading-text="发送中…" @click="resendVerify">重发验证邮件</AsyncButton>
    </section>

    <section class="card block">
      <h2 class="block__title">账号</h2>
      <button class="btn btn--danger" @click="logout">退出登录</button>
    </section>
  </main>
</template>

<style scoped>
.settings {
  max-width: 640px;
  margin: 0 auto;
  padding: 28px 18px 60px;
  display: grid;
  gap: 16px;
}
.settings__head { display: flex; align-items: center; gap: 14px; }
.settings__title { font-size: 30px; font-family: var(--font-hand); }
.block { display: grid; gap: 10px; }
.block__title { font-size: 19px; font-family: var(--font-hand); }
.row { display: grid; grid-template-columns: 84px 1fr; align-items: center; gap: 10px; }
.row--plain { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.row__label { font-size: 13.5px; color: var(--ink-light); }
textarea.field { resize: vertical; min-height: 58px; font: inherit; padding: 8px 10px; }
.hint { margin: 0; font-size: 12.5px; color: var(--ink-light); }
.err { margin: 0; font-size: 13px; color: var(--danger); }
.ok { margin: 0; font-size: 13px; padding: 6px 10px; background: var(--accent-green); border: 2px solid var(--line); border-radius: var(--sketch-sm); }
.chip { padding: 1px 9px; font-size: 12px; border: 2px solid var(--line); border-radius: var(--sketch-sm); background: var(--paper-deep); }
.chip--ok { background: var(--accent-green); }
.btn { justify-self: start; }
</style>
