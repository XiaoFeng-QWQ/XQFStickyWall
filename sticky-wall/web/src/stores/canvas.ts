import { defineStore } from 'pinia'
import { ref, reactive, computed } from 'vue'
import { connectSocket } from '../lib/socket'
import { useAuthStore } from './auth'
import { C2S, S2C } from '@xqf/shared'
import type { StickyNoteDTO, StrokeDTO, CanvasMeta } from '@xqf/shared'

export const useCanvasStore = defineStore('canvas', () => {
  const canvasId = ref('')
  const wall = ref<CanvasMeta | null>(null)
  const dissolved = ref(false)
  const accessLost = ref(false)
  /** 被请出墙的原因：设为私密 / 被移出成员，用来给用户一句准确的提示 */
  const accessLostReason = ref<null | 'visibility' | 'membership'>(null)
  const role = ref<'OWNER' | 'EDITOR' | 'VIEWER'>('VIEWER')
  const notes = ref<StickyNoteDTO[]>([])
  const presence = ref<any[]>([])
  /** userId → 昵称：显示一律优先用 id 换名字，便签里的 authorName 只是离线兜底 */
  const names = ref<Record<string, string>>({})
  function rememberNames(list: { id?: string; userId?: string; name?: string }[]) {
    for (const u of list) {
      const id = u?.id ?? u?.userId
      if (id && u.name) names.value[id] = u.name
    }
  }
  const cursors = ref<Record<string, { x: number; y: number; name: string; color: string }>>({})
  const camera = reactive({ x: 0, y: 0, scale: 1 })
  const editable = computed(() => role.value === 'OWNER' || role.value === 'EDITOR')
  const auth = useAuthStore()
  const selectedNoteId = ref<string | null>(null)
  const showCursors = ref(localStorage.getItem('xqf.showCursors') !== '0')
  function toggleCursors() {
    showCursors.value = !showCursors.value
    localStorage.setItem('xqf.showCursors', showCursors.value ? '1' : '0')
  }
  const flashNoteId = ref<string | null>(null)
  const viewport = reactive({ w: 0, h: 0 })
  const setViewport = (w: number, h: number) => { viewport.w = w; viewport.h = h }

  // —— 便签的进/出动画标记 ——
  // 注意：不能把动画挂在组件 mount 上。画布是按可视区裁剪渲染的，平移/缩放时便签会反复
  // mount/unmount，那样一拖画布就满屏便签在弹。所以动画只认「这张便签是新来的 / 正在被删」。

  /** 刚贴上去的便签 id：播一次 180ms 的入场，600ms 后自动摘掉标记 */
  const justCreated = ref<Set<string>>(new Set())
  const createdTimers = new Map<string, number>()

  function markCreated(id: string) {
    const next = new Set(justCreated.value)
    next.add(id)
    justCreated.value = next
    const prev = createdTimers.get(id)
    if (prev) window.clearTimeout(prev)
    createdTimers.set(id, window.setTimeout(() => {
      createdTimers.delete(id)
      if (!justCreated.value.has(id)) return
      const s = new Set(justCreated.value)
      s.delete(id)
      justCreated.value = s
    }, 600))
  }

  /** 正在播「揉掉」动画的便签 id：这 140ms 里它还在 notes 里，播完才真的摘掉 */
  const deletingIds = ref<Set<string>>(new Set())
  const deleteTimers = new Map<string, number>()
  const DELETE_ANIM_MS = 140

  /** 本地删除和远端删除走同一套：先标记 → 播动画 → 再移除，两端节奏一致 */
  function removeWithAnim(id: string) {
    const prev = deleteTimers.get(id)
    if (prev) window.clearTimeout(prev)
    const marking = new Set(deletingIds.value)
    marking.add(id)
    deletingIds.value = marking
    deleteTimers.set(id, window.setTimeout(() => {
      deleteTimers.delete(id)
      notes.value = notes.value.filter((x) => x.id !== id)
      if (selectedNoteId.value === id) selectedNoteId.value = null
      const s = new Set(deletingIds.value)
      s.delete(id)
      deletingIds.value = s
    }, DELETE_ANIM_MS))
  }

  /** 撤销「正在删」的状态（服务端 ack 失败要把它放回正常样子） */
  function cancelRemove(id: string) {
    const t = deleteTimers.get(id)
    if (t) {
      window.clearTimeout(t)
      deleteTimers.delete(id)
    }
    if (!deletingIds.value.has(id)) return
    const s = new Set(deletingIds.value)
    s.delete(id)
    deletingIds.value = s
  }

  /** 换墙 / 重连 / 离开时清掉所有动画定时器和标记，避免旧墙的 id 留在新墙上 */
  function resetNoteTransients() {
    for (const t of createdTimers.values()) window.clearTimeout(t)
    for (const t of deleteTimers.values()) window.clearTimeout(t)
    createdTimers.clear()
    deleteTimers.clear()
    justCreated.value = new Set<string>()
    deletingIds.value = new Set<string>()
  }

  /** 拥有者能动任何人的便签，编辑者只能动自己写的 */
  function canEditNote(note: { authorId?: string }) {
    if (!editable.value) return false
    if (role.value === 'OWNER') return true
    return !!auth.user && note.authorId === auth.user.id
  }

  /** 选中便签：能动的话顺手把它提到最上层（层级不再手动点按钮） */
  function selectNote(id: string | null) {
    selectedNoteId.value = id
    if (!id) return
    const n = notes.value.find((x) => x.id === id)
    if (!n || !canEditNote(n)) return
    const max = notes.value.reduce((m, x) => Math.max(m, x.zIndex), 0)
    if (n.zIndex < max) updateNote(id, { zIndex: max + 1 })
  }

  let camAnim = 0
  function animateCamera(to: { x: number; y: number; scale: number }, ms = 320) {
    const token = ++camAnim
    const from = { x: camera.x, y: camera.y, scale: camera.scale }
    const t0 = performance.now()
    const step = () => {
      if (token !== camAnim) return
      const t = Math.min(1, (performance.now() - t0) / ms)
      const e = 1 - Math.pow(1 - t, 3)
      camera.x = from.x + (to.x - from.x) * e
      camera.y = from.y + (to.y - from.y) * e
      camera.scale = from.scale + (to.scale - from.scale) * e
      if (t < 1) requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }

  /** 把镜头对准某张便签（默认顺带选中并闪一下） */
  function focusNote(id: string, opts: { select?: boolean; flash?: boolean } = {}) {
    const n = notes.value.find((x) => x.id === id)
    if (!n) return
    const scale = Math.min(2, Math.max(0.9, camera.scale))
    const vw = viewport.w || window.innerWidth
    const vh = viewport.h || window.innerHeight
    animateCamera({ x: n.x + n.width / 2 - vw / 2 / scale, y: n.y + n.height / 2 - vh / 2 / scale, scale })
    if (opts.select !== false) selectedNoteId.value = id
    if (opts.flash !== false) {
      flashNoteId.value = id
      window.setTimeout(() => {
        if (flashNoteId.value === id) flashNoteId.value = null
      }, 1500)
    }
  }

  /** 把镜头对准最新的一张便签（zIndex 最大的那张） */
  function focusLatest() {
    if (!notes.value.length) return
    const latest = notes.value.reduce((a, b) => (b.zIndex >= a.zIndex ? b : a))
    focusNote(latest.id)
  }

  const connected = ref(true)
  let bound = false
  let joinedOk = false

  function bindSocket() {
    if (bound) return
    bound = true
    const s = connectSocket()

    s.on('disconnect', () => { connected.value = false })
    s.on(S2C.CanvasDissolved, ({ canvasId: id }: { canvasId: string }) => {
      if (id === canvasId.value) dissolved.value = true
    })
    // 被改角色/被踢出：立刻重新入房拿最新权限，避免旧 socket 还留着旧 role
    s.on(S2C.MembershipChanged, async ({ canvasId: id, reason }: { canvasId: string; reason?: string }) => {
      if (id !== canvasId.value) return
      const ok = await rejoin()
      if (!ok) {
        accessLostReason.value = reason === 'visibility' ? 'visibility' : 'membership'
        accessLost.value = true
      }
    })
    s.on('connect', async () => {
      connected.value = true
      if (joinedOk && canvasId.value) await rejoin()
    })

    s.on(S2C.NoteCreated, (note: StickyNoteDTO) => {
      if (notes.value.find((n) => n.id === note.id)) return
      notes.value.push(note)
      // 别人贴的便签也播同一套入场，多端口径一致
      markCreated(note.id)
    })
    s.on(S2C.NoteUpdated, ({ noteId, patch }: any) => {
      const n = notes.value.find((x) => x.id === noteId)
      if (n) Object.assign(n, patch)
    })
    s.on(S2C.NoteMoved, ({ noteId, x, y, rotation, zIndex }: any) => {
      const n = notes.value.find((x) => x.id === noteId)
      if (n) Object.assign(n, { x, y, rotation, zIndex })
    })
    s.on(S2C.NoteDeleted, ({ noteId }: any) => {
      // 别人删的也要「揉掉」，否则自己删有动画、别人删瞬间消失，看着像没删掉
      if (notes.value.find((x) => x.id === noteId)) removeWithAnim(noteId)
    })
    s.on(S2C.Stroke, ({ noteId, stroke }: { noteId: string; stroke: StrokeDTO }) => {
      const n = notes.value.find((x) => x.id === noteId)
      if (n) n.strokes = [...(n.strokes ?? []), stroke]
    })
    s.on(S2C.StrokeUndo, ({ noteId, strokeId }: any) => {
      const n = notes.value.find((x) => x.id === noteId)
      if (!n?.strokes?.length) return
      n.strokes = strokeId ? n.strokes.filter((s) => s.id !== strokeId) : n.strokes.slice(0, -1)
    })
    s.on(S2C.Joined, (u: any) => {
      if (!presence.value.find((p) => p.id === u.id)) presence.value.push(u)
      rememberNames([u])
    })
    s.on(S2C.Left, ({ userId }: any) => {
      presence.value = presence.value.filter((p) => p.id !== userId)
      delete cursors.value[userId]
    })
    s.on(S2C.CursorMoved, ({ userId, x, y }: any) => {
      const p = presence.value.find((p) => p.id === userId)
      if (p) cursors.value[userId] = { x, y, name: p.name, color: p.color }
    })
  }

  async function join(id: string) {
    bindSocket()
    const s = connectSocket()
    canvasId.value = id
    joinedOk = false
    // 换墙：把上一面墙残留的动画标记和定时器清掉
    resetNoteTransients()
    return await new Promise<{ ok: boolean; role?: any; snapshot?: any[] }>((resolve) => {
      s.emit(C2S.Join, { canvasId: id }, (ack: any) => {
        if (ack?.ok) {
          joinedOk = true
          role.value = ack.role
          presence.value = ack.presence ?? []
          rememberNames(presence.value)
          rememberNames((ack as any).authors ?? [])
          notes.value = (ack.snapshot ?? []) as StickyNoteDTO[]
          if (ack.canvas) wall.value = ack.canvas
        }
        resolve(ack ?? { ok: false })
      })
    })
  }

  function rejoin(): Promise<boolean> {
    const s = connectSocket()
    return new Promise((resolve) => {
      s.emit(C2S.Join, { canvasId: canvasId.value }, (ack: any) => {
        if (ack?.ok) {
          joinedOk = true
          role.value = ack.role
          presence.value = ack.presence ?? []
          rememberNames(presence.value)
          rememberNames((ack as any).authors ?? [])
          // 重连回来是整体换快照，别让几百张便签一起播入场
          resetNoteTransients()
          notes.value = (ack.snapshot ?? []) as StickyNoteDTO[]
          if (ack.canvas) wall.value = ack.canvas
          selectedNoteId.value = null
          resolve(true)
        } else {
          resolve(false)
        }
      })
    })
  }

  function leave() {
    connectSocket().emit(C2S.Leave, { canvasId: canvasId.value })
    canvasId.value = ''
    notes.value = []
    wall.value = null
    dissolved.value = false
    accessLost.value = false
    accessLostReason.value = null
    selectedNoteId.value = null
    resetNoteTransients()
  }

  function createNote(x: number, y: number, color?: string) {
    const s = connectSocket()
    s.emit(C2S.NoteCreate, { canvasId: canvasId.value, note: { x, y, color } }, (ack: any) => {
      if (ack?.ok && ack.note) {
        if (!notes.value.find((n) => n.id === ack.note.id)) {
          notes.value.push(ack.note)
          // 自己贴的也弹一下，和收到广播的其他人同步
          markCreated(ack.note.id)
        }
        // 新建后把镜头挪过去，别让新便签落在视野外
        focusNote(ack.note.id)
      }
    })
  }

  function moveNote(id: string, patch: { x?: number; y?: number; rotation?: number; zIndex?: number }) {
    const n = notes.value.find((x) => x.id === id)
    if (!n) return
    const prev: any = {}
    for (const k of Object.keys(patch)) prev[k] = (n as any)[k]
    Object.assign(n, patch)
    connectSocket().emit(C2S.NoteMove, { canvasId: canvasId.value, noteId: id, ...patch }, (ack: any) => {
      if (ack && ack.ok === false) Object.assign(n, prev)
    })
  }

  function updateNote(id: string, patch: Record<string, any>) {
    const n = notes.value.find((x) => x.id === id)
    if (!n) return
    const prev: any = {}
    for (const k of Object.keys(patch)) prev[k] = (n as any)[k]
    Object.assign(n, patch)
    connectSocket().emit(C2S.NoteUpdate, { canvasId: canvasId.value, noteId: id, patch }, (ack: any) => {
      if (ack && ack.ok === false) Object.assign(n, prev)
    })
  }

  function deleteNote(id: string) {
    const removed = notes.value.find((x) => x.id === id)
    if (!removed) return
    if (selectedNoteId.value === id) selectedNoteId.value = null
    // 先播 140ms「揉掉」，动画结束才真从数组里摘掉；失败就当场恢复原样
    removeWithAnim(id)
    connectSocket().emit(C2S.NoteDelete, { canvasId: canvasId.value, noteId: id }, (ack: any) => {
      if (ack && ack.ok === false) {
        cancelRemove(id)
        if (!notes.value.find((x) => x.id === id)) notes.value = [...notes.value, removed]
      }
    })
  }

  function addStroke(noteId: string, stroke: StrokeDTO) {
    const n = notes.value.find((x) => x.id === noteId)
    if (n) n.strokes = [...(n.strokes ?? []), stroke]
    connectSocket().emit(C2S.Stroke, { canvasId: canvasId.value, noteId, stroke })
  }

  function undoStroke(noteId: string, strokeId?: string) {
    const n = notes.value.find((x) => x.id === noteId)
    if (n?.strokes?.length) {
      n.strokes = strokeId ? n.strokes.filter((s) => s.id !== strokeId) : n.strokes.slice(0, -1)
    }
    connectSocket().emit(C2S.StrokeUndo, { canvasId: canvasId.value, noteId, strokeId })
  }

  let lastCursorAt = 0
  function sendCursor(x: number, y: number) {
    // 40ms 节流，避免 pointermove 每帧都发
    const now = performance.now()
    if (now - lastCursorAt < 40) return
    lastCursorAt = now
    connectSocket().emit(C2S.CursorMove, { canvasId: canvasId.value, x, y })
  }

  return {
    canvasId, wall, dissolved, accessLost, accessLostReason, role, notes, presence, names, rememberNames, cursors, camera, editable, connected,
    selectedNoteId, flashNoteId, justCreated, deletingIds, viewport, setViewport, focusLatest, focusNote, canEditNote,
    showCursors, toggleCursors,
    join, leave, createNote, moveNote, updateNote, deleteNote, addStroke, undoStroke,
    sendCursor, selectNote,
  }
})
