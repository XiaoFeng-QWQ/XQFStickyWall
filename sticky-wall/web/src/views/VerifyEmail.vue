<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import AsyncButton from '../components/AsyncButton.vue'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

const pending = computed(() => auth.pendingRegistration)
const email = computed(() => pending.value?.email ?? '')
const redirect = computed(() => (typeof route.query.redirect === 'string' && route.query.redirect) || '/')

const code = ref('')
const busy = ref(false)
const resending = ref(false)
const err = ref('')
const msg = ref('')
const done = ref(false)
const cooldown = ref(0)
let timer: number | undefined

function tick() {
  const next = pending.value?.nextResendAt ?? 0
  cooldown.value = Math.max(0, Math.ceil((next - Date.now()) / 1000))
}

function onCodeInput(e: Event) {
  const el = e.target as HTMLInputElement
  code.value = el.value.replace(/\D/g, '').slice(0, 6)
  el.value = code.value
}

async function verify() {
  if (!/^\d{6}$/.test(code.value)) { err.value = '请输入 6 位数字验证码'; return }
  if (busy.value) return
  busy.value = true
  err.value = ''
  try {
    await auth.verifyRegistration(code.value)
    done.value = true
    window.setTimeout(() => router.replace(redirect.value), 700)
  } catch (e: any) {
    const c = e.body?.code
    if (c === 'INVALID_CODE') err.value = '验证码不对，再看一眼邮件'
    else if (c === 'CODE_LOCKED') err.value = '输错太多次，这个验证码已作废，点重发换一个'
    else if (c === 'CODE_EXPIRED') {
      auth.clearPending()
      err.value = '注册信息已经过期，请重新注册'
    } else if (c === 'EMAIL_TAKEN') err.value = '这个邮箱刚被注册了，去登录试试'
    else err.value = '验证失败，稍后再试'
  } finally {
    busy.value = false
  }
}

async function resend() {
  if (resending.value || cooldown.value > 0) return
  resending.value = true
  err.value = ''
  msg.value = ''
  try {
    await auth.resendRegistrationCode()
    msg.value = '新验证码已发出，上一封里的作废了'
    tick()
  } catch (e: any) {
    const c = e.body?.code
    if (c === 'CODE_SENT_RECENTLY') {
      err.value = `刚发过，${e.body?.retryAfter ?? 60} 秒后再试`
      tick()
    } else if (c === 'CODE_EXPIRED') {
      auth.clearPending()
      err.value = '注册信息已经过期，请重新注册'
    } else {
      err.value = '发送失败，稍后再试'
    }
  } finally {
    resending.value = false
  }
}

onMounted(() => {
  if (auth.isLoggedIn) { router.replace(redirect.value); return }
  tick()
  timer = window.setInterval(tick, 1000)
})

onBeforeUnmount(() => {
  if (timer) window.clearInterval(timer)
})
</script>

<template>
  <main class="auth">
    <div v-if="done" class="card auth__card" style="text-align: center;">
      <h1 class="auth__title">注册成功</h1>
      <p class="muted anim-fade">账号已经创建好了，正在进入…</p>
    </div>

    <form v-else-if="pending" class="card auth__card" @submit.prevent="verify">
      <h1 class="auth__title">验证邮箱</h1>
      <p class="muted">验证码已发到 <b>{{ email }}</b>。填对之后才会创建账号。</p>
      <input
        :value="code"
        class="field code-input"
        inputmode="numeric"
        maxlength="6"
        autocomplete="one-time-code"
        aria-label="6 位验证码"
        placeholder="6 位数字"
        :disabled="busy"
        @input="onCodeInput"
      />
      <p v-if="err" class="auth__err anim-shake">{{ err }}</p>
      <p v-if="msg" class="ok anim-pop">{{ msg }}</p>
      <AsyncButton class="auth__submit" type="submit" :busy="busy" loading-text="正在创建账号…">完成注册</AsyncButton>
      <AsyncButton :busy="resending" :disabled="cooldown > 0 || busy" @click="resend">
        {{ cooldown > 0 ? `${cooldown}s 后重发` : '重发验证码' }}
      </AsyncButton>
      <p class="muted auth__foot">邮箱填错了？<router-link to="/register">重新注册</router-link></p>
    </form>

    <div v-else class="card auth__card" style="text-align: center;">
      <h1 class="auth__title">没有待验证的注册</h1>
      <p class="muted">注册信息可能过期了，重新走一遍注册就行。</p>
      <router-link class="btn auth__submit" to="/register">去注册</router-link>
    </div>
  </main>
</template>

<style scoped>
.code-input {
  font-family: var(--font-hand);
  font-size: 24px;
  letter-spacing: 7px;
  text-align: center;
}
.ok {
  margin: 0;
  font-size: 13px;
  padding: 6px 10px;
  background: var(--accent-green);
  border: 2px solid var(--line);
  border-radius: var(--sketch-sm);
}
</style>
