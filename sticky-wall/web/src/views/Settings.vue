<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { api } from '../lib/api'
import { useAuthStore } from '../stores/auth'
import { oauthErrorText, providerName } from '../lib/oauth'
import AsyncButton from '../components/AsyncButton.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'

const auth = useAuthStore()
const router = useRouter()
const route = useRoute()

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

const bindings = ref<Record<string, { provider: string; createdAt: string }>>({})
const hasPassword = ref(true)
const bindBusy = ref('')
const bindErr = ref('')
const bindMsg = ref('')
const unbindTarget = ref('')
const unbindBusy = ref(false)

onMounted(async () => {
  if (!auth.user) await auth.fetchMe().catch(() => {})
  name.value = auth.user?.name ?? ''
  bio.value = (auth.user as any)?.bio ?? ''
  void auth.loadProviders()
  await loadBindings()
  if (typeof route.query.oauth_bound === 'string') bindMsg.value = `已绑定 ${providerName(route.query.oauth_bound)}`
  bindErr.value = oauthErrorText(route.query.oauth_error)
})

async function loadBindings() {
  try {
    const out = await api<{ bindings: { provider: string; createdAt: string }[]; hasPassword: boolean }>('/auth/oauth/bindings')
    bindings.value = Object.fromEntries(out.bindings.map((b) => [b.provider, b]))
    hasPassword.value = out.hasPassword
  } catch { /* 绑定信息拿不到不影响其它设置 */ }
}

async function startBind(provider: string) {
  if (bindBusy.value) return
  bindBusy.value = provider
  bindErr.value = ''
  bindMsg.value = ''
  try {
    const out = await api<{ url: string }>('/auth/oauth/bind/start', {
      method: 'POST',
      body: { provider, redirect: '/settings' },
    })
    window.location.href = out.url
  } catch (e: any) {
    bindErr.value = e.body?.code ? oauthErrorText(e.body.code) : '发起绑定失败，稍后再试'
    bindBusy.value = ''
  }
}

async function confirmUnbind() {
  const provider = unbindTarget.value
  if (!provider || unbindBusy.value) return
  unbindBusy.value = true
  bindErr.value = ''
  bindMsg.value = ''
  try {
    await api(`/auth/oauth/bindings/${provider}`, { method: 'DELETE' })
    unbindTarget.value = ''
    await loadBindings()
    bindMsg.value = `已解绑 ${providerName(provider)}`
  } catch (e: any) {
    bindErr.value = e.body?.code ? oauthErrorText(e.body.code) : '解绑失败，稍后再试'
    unbindTarget.value = ''
  } finally {
    unbindBusy.value = false
  }
}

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
      <h2 class="block__title">第三方账号</h2>
      <template v-if="auth.providers.length">
        <p class="hint">绑定后可以用它们一键登录。解绑前先确认还有别的登录方式。</p>
        <div v-for="p in auth.providers" :key="p.id" class="oauth-row">
          <span class="oauth-row__name">{{ providerName(p.id) }}</span>
          <span v-if="bindings[p.id]" class="chip chip--ok">已绑定</span>
          <button
            v-if="!bindings[p.id]"
            class="btn oauth-row__btn"
            type="button"
            :class="{ 'is-busy': bindBusy === p.id }"
            :disabled="!!bindBusy"
            @click="startBind(p.id)"
          >
            <span v-if="bindBusy === p.id" class="spinner spinner--sm" />
            {{ bindBusy === p.id ? '跳转中…' : '绑定' }}
          </button>
          <button v-else class="btn btn--danger oauth-row__btn" type="button" @click="unbindTarget = p.id">解绑</button>
        </div>
        <p v-if="!hasPassword" class="hint">当前账号还没有密码：解绑最后一个第三方账号就进不来了，先设个密码更稳。</p>
      </template>
      <p v-else class="hint">管理员还没配置第三方登录（GITHUB_CLIENT_ID / MICROSOFT_CLIENT_ID）。</p>
      <p v-if="bindErr" class="err anim-shake">{{ bindErr }}</p>
      <p v-if="bindMsg" class="ok anim-pop">{{ bindMsg }}</p>
    </section>

    <section class="card block">
      <h2 class="block__title">账号</h2>
      <button class="btn btn--danger" @click="logout">退出登录</button>
    </section>

    <ConfirmDialog
      :open="!!unbindTarget"
      :title="`解绑 ${providerName(unbindTarget)}`"
      message="解绑后就不能再用它登录了，确定吗？"
      confirm-text="解绑"
      busy-text="解绑中…"
      :danger="true"
      :busy="unbindBusy"
      @confirm="confirmUnbind"
      @cancel="unbindTarget = ''"
    />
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
.oauth-row { display: flex; align-items: center; gap: 10px; padding: 7px 0; border-bottom: 2px dashed var(--line); }
.oauth-row:last-of-type { border-bottom: none; }
.oauth-row__name { flex: 1; font-size: 14.5px; }
.oauth-row__btn { flex: none; padding: 4px 16px; font-size: 13px; }
</style>
