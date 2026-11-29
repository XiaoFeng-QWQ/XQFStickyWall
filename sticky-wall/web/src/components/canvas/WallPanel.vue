<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../../lib/api'
import { useCanvasStore } from '../../stores/canvas'
import { useAuthStore } from '../../stores/auth'
import ConfirmDialog from '../ConfirmDialog.vue'
import AsyncButton from '../AsyncButton.vue'

const emit = defineEmits(['close'])
const store = useCanvasStore()
const auth = useAuthStore()
const router = useRouter()

const members = ref<any[]>([])
const email = ref('')
const role = ref('VIEWER')
/** 还没被接受的邀请（墙主可见，可撤回） */
const invites = ref<any[]>([])
const inviteMsg = ref('')
const err = ref('')
const busy = ref(false)
const confirmKind = ref<null | 'leave' | 'dissolve' | 'private'>(null)
const visBusy = ref(false)
const visMsg = ref('')
const visErr = ref('')
/** 正在处理的成员/邀请 id：改角色、移除、撤回都别连点 */
const actingMember = ref('')

const isOwner = computed(() => store.role === 'OWNER')
const isGuest = computed(() => !auth.isLoggedIn)
const isMember = computed(() => !!auth.user && members.value.some((m) => m.userId === auth.user.id))
const showMe = computed(() => !!auth.user && !isMember.value)
const canLeave = computed(() => !isGuest.value && isMember.value && !isOwner.value)
const isPublic = computed(() => store.wall?.visibility !== 'PRIVATE')
/** 公开时登录用户的默认权限 */
const publicRole = computed<'VIEWER' | 'EDITOR'>(() => (store.wall?.publicRole === 'EDITOR' ? 'EDITOR' : 'VIEWER'))
const memberCount = computed(() => members.value.length)
const onlineCount = computed(() => store.presence.length)
const noteCount = computed(() => store.notes.length)

const isMe = (m: any) => !!auth.user && m.userId === auth.user.id

async function load() {
  try {
    members.value = await api<any[]>(`/canvases/${store.canvasId}/members`)
    // 把成员名字记进 store，便签按 authorId 换名字时就能用上
    store.rememberNames(members.value.map((m: any) => ({ id: m.userId, name: m.name })))
  } catch { /* 游客或私有墙读不到成员时保持空列表 */ }
  if (isOwner.value) {
    try { invites.value = await api<any[]>(`/canvases/${store.canvasId}/invites`) } catch { invites.value = [] }
  }
}

/** 发邀请：写一条 pending 邀请，对方登录后在大厅里看到并自己决定接不接受 */
async function sendInvite() {
  if (busy.value || !email.value.trim()) return
  busy.value = true
  err.value = ''
  inviteMsg.value = ''
  try {
    await api(`/canvases/${store.canvasId}/invites`, {
      method: 'POST',
      body: { email: email.value.trim(), role: role.value },
    })
    inviteMsg.value = `已邀请 ${email.value.trim()}，对方登录后在大厅能看到`
    email.value = ''
    await load()
  } catch (e: any) {
    const code = e.body?.code
    err.value = code === 'EMAIL_REQUIRED' ? '先填个邮箱' : '没发出去，稍后再试'
  } finally {
    busy.value = false
  }
}

/** 撤回一条还没被接受的邀请 */
async function cancelInvite(i: any) {
  if (actingMember.value) return
  actingMember.value = i.id
  try {
    await api(`/canvases/${store.canvasId}/invites/${i.id}`, { method: 'DELETE' })
    inviteMsg.value = ''
    await load()
  } catch {
    err.value = '撤回失败，再试一次'
  } finally {
    actingMember.value = ''
  }
}

function fmtDate(d?: string | null) {
  if (!d) return ''
  const t = new Date(d)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}`
}

async function removeMember(userId: string) {
  if (actingMember.value) return
  actingMember.value = userId
  try {
    await api(`/canvases/${store.canvasId}/members/${userId}`, { method: 'DELETE' })
    await load()
  } catch {
    err.value = '移除失败，再试一次'
  } finally {
    actingMember.value = ''
  }
}

async function changeRole(m: any, next: string) {
  if (actingMember.value) return
  actingMember.value = m.userId
  try {
    await api(`/canvases/${store.canvasId}/members/${m.userId}/role`, { method: 'PATCH', body: { role: next } })
    await load()
  } catch {
    err.value = '改角色失败，再试一次'
  } finally {
    actingMember.value = ''
  }
}

async function doLeave() {
  confirmKind.value = null
  try { await api(`/canvases/${store.canvasId}/leave`, { method: 'POST' }) } catch { /* 已经不在成员里也直接走 */ }
  closing.value = true
  window.setTimeout(() => { store.leave(); router.push('/') }, 160)
}

async function doDissolve() {
  confirmKind.value = null
  try { await api(`/canvases/${store.canvasId}`, { method: 'DELETE' }) } catch { /* 不阻塞跳转 */ }
  closing.value = true
  window.setTimeout(() => { store.leave(); router.push('/') }, 160)
}

/** 公开/私密切换：改完面板里的「公开墙/私密墙」标签立刻跟着变 */
async function applyVisibility(next: 'PUBLIC' | 'PRIVATE') {
  visBusy.value = true
  visErr.value = ''
  visMsg.value = ''
  try {
    await api(`/canvases/${store.canvasId}`, { method: 'PATCH', body: { visibility: next } })
    if (store.wall) store.wall.visibility = next
    visMsg.value = next === 'PUBLIC' ? '已设为公开，大厅「公共墙」里能看到了' : '已设为私密，外面的人已经进不来了'
  } catch (e: any) {
    visErr.value = e.body?.code === 'BUILTIN_PUBLIC_CANVAS' ? '内置公共墙不能设为私密' : '没改成，稍后再试'
  } finally {
    visBusy.value = false
  }
}

function chooseVisibility(next: 'PUBLIC' | 'PRIVATE') {
  if (next === (isPublic.value ? 'PUBLIC' : 'PRIVATE')) return
  visMsg.value = ''
  visErr.value = ''
  // 改成私密是不可逆的「赶人」动作，先确认；改回公开直接生效
  if (next === 'PRIVATE') { confirmKind.value = 'private'; return }
  applyVisibility('PUBLIC')
}

function confirmPrivate() {
  confirmKind.value = null
  applyVisibility('PRIVATE')
}

/** 公开墙：登录用户默认只读还是可写 */
async function setPublicRole(next: 'VIEWER' | 'EDITOR') {
  if (next === publicRole.value) return
  visBusy.value = true
  visErr.value = ''
  visMsg.value = ''
  try {
    await api(`/canvases/${store.canvasId}`, { method: 'PATCH', body: { publicRole: next } })
    if (store.wall) store.wall.publicRole = next
    visMsg.value = next === 'EDITOR' ? '已开放：登录用户都能贴便签了' : '已收紧：只有成员能写，其他人只能看'
  } catch {
    visErr.value = '没改成，稍后再试'
  } finally {
    visBusy.value = false
  }
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') requestClose()
}

/** 退场动画：父组件是 v-if 挂载，立刻 emit('close') 会被当场卸载，来不及播动画 */
const closing = ref(false)
let closeTimer = 0
function requestClose() {
  if (closing.value) return
  closing.value = true
  closeTimer = window.setTimeout(() => {
    closing.value = false
    emit('close')
  }, 160)
}

onMounted(() => {
  load()
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  clearTimeout(closeTimer)
})
</script>

<template>
  <Teleport to="body">
    <div class="wall-mask" :class="{ 'is-closing': closing }" @click.self="requestClose">
      <aside class="wall card" role="dialog" aria-modal="true" aria-label="这面墙">
    <header class="wall__head">
      <div class="wall__heading">
        <h2 class="wall__title">{{ store.wall?.name ?? '…' }}</h2>
        <p class="wall__meta">
          <span class="chip" :class="isPublic ? 'chip--public' : 'chip--private'">{{ isPublic ? '公开墙' : '私密墙' }}</span>
          <span class="muted">墙主 {{ store.wall?.ownerName ?? '—' }}</span>
        </p>
      </div>
      <button class="btn wall__close" aria-label="关闭" @click="requestClose">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" /></svg>
      </button>
    </header>

    <dl class="stats">
      <div class="stat"><dt>在线</dt><dd>{{ onlineCount }}</dd></div>
      <div class="stat"><dt>成员</dt><dd>{{ memberCount }}</dd></div>
      <div class="stat"><dt>便签</dt><dd>{{ noteCount }}</dd></div>
    </dl>

    <section v-if="showMe" class="me">
      <p class="section__label">当前身份</p>
      <div class="me-card">
        <span class="avatar" aria-hidden="true">{{ auth.user?.name?.[0] ?? '?' }}</span>
        <span class="me-card__main">
          <span class="me-card__name">{{ auth.user?.name }}<span class="me-card__tag">（我）</span></span>
          <span class="me-card__email">{{ auth.user?.email }}</span>
        </span>
        <span class="chip" :class="`chip--${store.role.toLowerCase()}`">{{ store.role }}</span>
      </div>
    </section>

    <section class="section">
      <h3 class="section__label">成员</h3>
      <ul class="members">
        <li v-for="m in members" :key="m.userId" class="member" :class="{ 'member--me': isMe(m) }">
          <span class="avatar" aria-hidden="true">{{ m.name?.[0] ?? '?' }}</span>
          <span class="member__main">
            <span class="member__name">{{ m.name }}<span v-if="isMe(m)" class="member__me">（我）</span></span>
            <span class="member__email">{{ m.email }}</span>
          </span>
          <select
            v-if="isOwner && m.role !== 'OWNER'"
            class="field member__role"
            :value="m.role"
            :aria-label="`修改 ${m.name} 的角色`"
            :disabled="!!actingMember"
            @change="changeRole(m, ($event.target as HTMLSelectElement).value)"
          >
            <option value="EDITOR">editor</option>
            <option value="VIEWER">viewer</option>
          </select>
          <span v-else class="chip" :class="`chip--${m.role.toLowerCase()}`">{{ m.role }}</span>
          <button
            v-if="isOwner && m.role !== 'OWNER'"
            class="member__del"
            :class="{ 'is-busy': actingMember === m.userId }"
            :aria-label="`移除 ${m.name}`"
            :aria-busy="actingMember === m.userId ? 'true' : 'false'"
            :disabled="!!actingMember"
            @click="removeMember(m.userId)"
          >
            <span v-if="actingMember === m.userId" class="spinner spinner--sm" aria-hidden="true" />
            <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M6 7h12M9.5 7V5h5v2M8 7l.8 12h6.4L16 7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
          </button>
        </li>
      </ul>
      <p v-if="!members.length" class="muted empty">还没有被邀请的成员</p>
    </section>

    <section v-if="isOwner" class="section">
      <h3 class="section__label">谁可以看</h3>
      <div class="vis" role="group" aria-label="这面墙的可见性">
        <button
          class="vis__opt"
          :class="{ 'vis__opt--on': isPublic }"
          :aria-pressed="isPublic"
          :disabled="visBusy"
          @click="chooseVisibility('PUBLIC')"
        >公开</button>
        <button
          class="vis__opt"
          :class="{ 'vis__opt--on': !isPublic }"
          :aria-pressed="!isPublic"
          :disabled="visBusy"
          @click="chooseVisibility('PRIVATE')"
        >私密</button>
      </div>
      <template v-if="isPublic">
        <p class="vis__label">谁能写</p>
        <div class="vis vis--write" role="group" aria-label="公开墙谁能写">
          <button
            class="vis__opt"
            :class="{ 'vis__opt--on': publicRole === 'VIEWER' }"
            :aria-pressed="publicRole === 'VIEWER'"
            :disabled="visBusy"
            @click="setPublicRole('VIEWER')"
          >只读</button>
          <button
            class="vis__opt"
            :class="{ 'vis__opt--on': publicRole === 'EDITOR' }"
            :aria-pressed="publicRole === 'EDITOR'"
            :disabled="visBusy"
            @click="setPublicRole('EDITOR')"
          >登录用户可写</button>
        </div>
      </template>
      <p class="muted vis__hint">公开：出现在大厅「公共墙」，没登录的人也能看。私密：只有成员能进，墙地址对非成员打不开，要拉人用下面的邮箱。</p>
      <p v-if="isPublic" class="muted vis__hint">「登录用户可写」= 任何登录用户都能贴便签；选「只读」时只有成员能写。游客始终只读。</p>
      <p v-if="visMsg" class="vis__msg anim-pop">{{ visMsg }}</p>
      <p v-if="visErr" class="err anim-shake">{{ visErr }}</p>
    </section>

    <section v-if="isOwner" class="section">
      <h3 class="section__label">邀请</h3>
      <form class="add" @submit.prevent="sendInvite">
        <input v-model="email" class="field" type="email" placeholder="对方注册邮箱" :disabled="busy" />
        <div class="add__row">
          <select v-model="role" class="field" aria-label="角色" :disabled="busy">
            <option value="EDITOR">editor</option>
            <option value="VIEWER">viewer</option>
          </select>
          <AsyncButton type="submit" :busy="busy" loading-text="发送中…">发邀请</AsyncButton>
        </div>
      </form>
      <p v-if="err" class="err anim-shake">{{ err }}</p>
      <p v-if="inviteMsg" class="vis__msg anim-pop">{{ inviteMsg }}</p>
      <p class="muted vis__hint">填对方注册用的邮箱发邀请；对方登录后在大厅「我收到的邀请」里点接受才算加入，没注册也能先发出去。</p>
      <div v-if="invites.length" class="pending">
        <p class="section__label">等对方接受（{{ invites.length }}）</p>
        <ul class="members">
          <li v-for="i in invites" :key="i.id" class="member">
            <span class="chip" :class="`chip--${i.role.toLowerCase()}`">{{ i.role }}</span>
            <span class="member__main">
              <span class="member__name">{{ i.email }}</span>
              <span class="member__email">{{ fmtDate(i.createdAt) }} 发出 · {{ i.expiresAt ? fmtDate(i.expiresAt) + ' 过期' : '不过期' }}</span>
            </span>
            <button
              class="member__del"
              :class="{ 'is-busy': actingMember === i.id }"
              :aria-label="`撤回邀请 ${i.email}`"
              title="撤回邀请"
              :disabled="!!actingMember"
              @click="cancelInvite(i)"
            >
              <span v-if="actingMember === i.id" class="spinner spinner--sm" aria-hidden="true" />
              <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M6 7h12M9.5 7V5h5v2M8 7l.8 12h6.4L16 7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
            </button>
          </li>
        </ul>
      </div>
    </section>

    <footer v-if="isOwner || canLeave" class="wall__foot">
      <button v-if="isOwner" class="btn btn--danger" @click="confirmKind = 'dissolve'">解散这面墙</button>
      <button v-else-if="canLeave" class="btn" @click="confirmKind = 'leave'">退出这面墙</button>
    </footer>

    <ConfirmDialog
      :open="confirmKind === 'leave'"
      title="退出这面墙？"
      message="退出后需要被重新邀请才能编辑；你贴的便签会保留在墙上。"
      confirm-text="退出"
      cancel-text="再想想"
      @confirm="doLeave"
      @cancel="confirmKind = null"
    />
    <ConfirmDialog
      :open="confirmKind === 'dissolve'"
      title="解散这面墙？"
      message="墙里的所有便签会一起消失，所有人都进不来，且不能撤销。"
      confirm-text="解散"
      cancel-text="取消"
      danger
      @confirm="doDissolve"
      @cancel="confirmKind = null"
    />
    <ConfirmDialog
      :open="confirmKind === 'private'"
      title="改成私密？"
      message="改完后这面墙的地址对非成员打不开，墙外的游客和非成员会被请回大厅；已经是成员的人不受影响。"
      confirm-text="改成私密"
      cancel-text="再想想"
      danger
      @confirm="confirmPrivate"
      @cancel="confirmKind = null"
    />
      </aside>
    </div>
  </Teleport>
</template>

<style scoped>
.wall-mask {
  position: fixed;
  inset: 0;
  z-index: 110;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(63, 58, 51, 0.34);
  backdrop-filter: blur(1.5px);
  animation: wallFade 0.16s ease;
}
.wall {
  position: relative;
  width: min(460px, calc(100vw - 32px));
  max-height: calc(100vh - 48px);
  max-height: calc(100dvh - 48px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0 22px 20px;
  background: #fffdf7;
  display: grid;
  gap: 14px;
  animation: wallPop 0.24s var(--bounce);
  scrollbar-width: thin;
  scrollbar-color: rgba(63, 58, 51, 0.35) transparent;
}
.wall::-webkit-scrollbar { width: 10px; }
.wall::-webkit-scrollbar-thumb { background: rgba(63, 58, 51, 0.28); border-radius: 8px; border: 3px solid #fffdf7; }
.wall::-webkit-scrollbar-track { background: transparent; }
@keyframes wallFade {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes wallPop {
  from { opacity: 0; transform: translateY(10px) scale(0.97); }
  to { opacity: 1; transform: none; }
}

.wall-mask.is-closing { animation: wallFadeOut 0.16s ease forwards; }
.wall-mask.is-closing .wall { animation: wallPopOut 0.16s ease forwards; }
@keyframes wallFadeOut {
  from { opacity: 1; }
  to { opacity: 0; }
}
@keyframes wallPopOut {
  from { opacity: 1; transform: none; }
  to { opacity: 0; transform: translateY(8px) scale(0.97); }
}

.wall__head {
  position: sticky;
  top: 0;
  z-index: 3;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  margin: 0 -22px;
  padding: 20px 22px 10px;
  background: #fffdf7;
}
.wall__heading { display: grid; gap: 2px; min-width: 0; }
.wall__title { font-size: 24px; line-height: 1.2; overflow: hidden; text-overflow: ellipsis; }
.wall__meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; }
.wall__close { padding: 4px; border-radius: 50%; }
.wall__close svg { width: 16px; height: 16px; }

.stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 0; }
.stat {
  display: grid; gap: 1px; justify-items: center; padding: 8px 4px;
  border: 2px dashed rgba(63, 58, 51, 0.35); border-radius: 10px;
}
.stat dt { font-size: 11.5px; color: var(--ink-light); }
.stat dd { margin: 0; font-family: var(--font-hand); font-size: 22px; line-height: 1.1; }

.section { display: grid; gap: 8px; padding-top: 12px; border-top: 2px dashed #d6cfbf; }
.section__label { margin: 0; font-family: var(--font-hand); font-size: 16px; }

.me { display: grid; gap: 6px; padding-top: 12px; border-top: 2px dashed #d6cfbf; }
.me-card {
  display: flex; align-items: center; gap: 8px; padding: 7px 8px;
  background: #fbf0cf; border: 2px dashed rgba(63, 58, 51, 0.35); border-radius: 10px;
}
.me-card .avatar { background: var(--accent-yellow); }
.me-card__main { flex: 1; display: grid; line-height: 1.25; min-width: 0; }
.me-card__name { font-size: 14px; }
.me-card__tag { font-size: 12px; color: var(--ink-light); }
.me-card__email { font-size: 11.5px; color: var(--ink-light); overflow: hidden; text-overflow: ellipsis; }

.members { list-style: none; margin: 0; padding: 0; }
.member { display: flex; align-items: center; gap: 8px; padding: 7px 0; border-bottom: 2px dotted #d6cfbf; }
.member:last-child { border-bottom: 0; }
.member--me { background: #fbf0cf; border-radius: 10px; padding-left: 8px; padding-right: 8px; margin: 0 -8px; border-bottom-color: transparent; }
.member--me .avatar { background: var(--accent-yellow); }
.member__me { font-size: 12px; color: var(--ink-light); }
.avatar {
  width: 28px; height: 28px; flex: none; display: grid; place-items: center;
  background: var(--accent-blue); border: 2px solid var(--line); border-radius: 50%; font-family: var(--font-hand);
}
.member__main { flex: 1; display: grid; line-height: 1.25; min-width: 0; }
.member__name { font-size: 14px; }
.member__email { font-size: 11.5px; color: var(--ink-light); overflow: hidden; text-overflow: ellipsis; }
.member__role { width: auto; padding: 1px 4px; font-size: 12px; }
.member__del { padding: 2px; background: none; border: 0; color: var(--ink-light); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; min-width: 20px; min-height: 20px; transition: color 0.15s ease, opacity 0.15s ease; }
.member__del:hover { color: var(--danger); }
.member__del:disabled { cursor: progress; }
.member__del.is-busy { opacity: 0.7; }
.member__del svg { width: 16px; height: 16px; }

.chip {
  display: inline-flex; align-items: center; padding: 1px 8px; font-size: 11px;
  border: 2px solid var(--line); border-radius: var(--sketch-sm); background: var(--paper-deep);
}
.chip--public { background: var(--accent-green); }
.chip--private { background: var(--paper-deep); }
.chip--owner { background: var(--accent-yellow); }
.chip--editor { background: var(--accent-green); }
.chip--viewer { background: var(--accent-blue); }
.chip--guest { background: var(--paper-deep); }

.vis { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.vis__opt {
  padding: 7px 10px;
  font: inherit;
  color: var(--ink-light);
  background: transparent;
  border: 2px dashed rgba(63, 58, 51, 0.35);
  border-radius: 10px;
  cursor: pointer;
}
.vis__opt--on {
  color: var(--ink);
  background: var(--accent-green);
  border: 2px solid var(--line);
  border-radius: var(--sketch-sm);
  box-shadow: var(--shadow);
}
.vis__opt:disabled { opacity: 0.6; cursor: progress; }
.vis__hint { margin: 0; font-size: 12px; line-height: 1.5; }
.vis__label { margin: 4px 0 0; font-size: 13px; color: var(--ink-light); }
.vis--write .vis__opt { font-size: 13px; }
.vis__msg {
  margin: 0;
  padding: 5px 9px;
  font-size: 12.5px;
  background: var(--accent-green);
  border: 2px solid var(--line);
  border-radius: var(--sketch-sm);
}

.add { display: grid; gap: 8px; }
.pending { display: grid; gap: 6px; margin-top: 6px; }
.pending .section__label { font-size: 13px; color: var(--ink-light); }
.pending .members { border-top: 2px dotted #d6cfbf; }
.add__row { display: grid; grid-template-columns: 1fr auto; gap: 8px; }
.add__row .field { padding: 6px 10px; }

.wall__foot { display: grid; gap: 8px; padding-top: 12px; border-top: 2px dashed #d6cfbf; }
.wall__foot .btn { width: 100%; justify-content: center; }
.err { color: var(--danger); font-size: 12.5px; margin: 0; }
.empty { font-size: 12.5px; }
</style>
