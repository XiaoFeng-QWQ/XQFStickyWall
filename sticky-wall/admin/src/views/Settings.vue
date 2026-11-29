<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { api } from '../lib/api'

type Kind = 'canvas' | 'text' | 'number' | 'boolean' | 'json'

interface Row {
  key: string
  label: string
  hint: string
  kind: Kind
  known: boolean
}

const DEFS: Record<string, { label: string; hint: string; kind: Kind }> = {
  public_canvas_id: {
    label: '公共画布',
    hint: '访客登录后默认进入的公共墙，值为画布 ID。',
    kind: 'canvas',
  },
}

const settings = ref<Record<string, any>>({})
const canvases = ref<{ id: string; name: string; visibility: string }[]>([])
const initial = reactive<Record<string, string>>({})
const draft = reactive<Record<string, string>>({})
const rowErrors = reactive<Record<string, string>>({})
const loading = ref(true)
const saving = ref(false)
const message = ref('')
const error = ref('')

const rows = computed<Row[]>(() =>
  Object.keys(settings.value).map((key) => {
    const def = DEFS[key]
    return {
      key,
      label: def?.label ?? key,
      hint: def?.hint ?? '自定义配置项，值以 JSON 保存。',
      kind: def?.kind ?? inferKind(settings.value[key]),
      known: !!def,
    }
  }),
)

function inferKind(v: any): Kind {
  if (typeof v === 'boolean') return 'boolean'
  if (typeof v === 'number') return 'number'
  if (typeof v === 'string') return 'text'
  return 'json'
}

function toDraft(kind: Kind, v: any): string {
  if (kind === 'canvas') return v?.canvasId ?? ''
  if (kind === 'boolean') return v ? 'true' : 'false'
  if (kind === 'json') return JSON.stringify(v, null, 2)
  return v === null || v === undefined ? '' : String(v)
}

function fillDraft() {
  for (const key of Object.keys(settings.value)) {
    const row = rows.value.find((r) => r.key === key)!
    const text = toDraft(row.kind, settings.value[key])
    draft[key] = text
    initial[key] = text
    delete rowErrors[key]
  }
}

async function load() {
  loading.value = true
  try {
    const [s, c] = await Promise.all([api<Record<string, any>>('/admin/settings'), api<{ items: any[] }>('/admin/canvases')])
    settings.value = s
    canvases.value = c.items.map((it) => ({ id: it.id, name: it.name, visibility: it.visibility }))
    fillDraft()
    error.value = ''
  } catch {
    error.value = '配置加载失败，刷新页面再试'
  } finally {
    loading.value = false
  }
}

const dirtyKeys = computed(() => rows.value.filter((r) => draft[r.key] !== initial[r.key]).map((r) => r.key))
const isDirty = computed(() => dirtyKeys.value.length > 0)

function buildValue(row: Row): { ok: true; value: unknown } | { ok: false } {
  const raw = draft[row.key] ?? ''
  switch (row.kind) {
    case 'canvas':
      if (!raw) {
        rowErrors[row.key] = '请选择一个画布'
        return { ok: false }
      }
      return { ok: true, value: { canvasId: raw } }
    case 'number': {
      const n = Number(raw)
      if (raw.trim() === '' || Number.isNaN(n)) {
        rowErrors[row.key] = '请填写数字'
        return { ok: false }
      }
      return { ok: true, value: n }
    }
    case 'boolean':
      return { ok: true, value: raw === 'true' }
    case 'json':
      try {
        return { ok: true, value: JSON.parse(raw) }
      } catch {
        rowErrors[row.key] = 'JSON 格式不对，检查一下括号和引号'
        return { ok: false }
      }
    default:
      return { ok: true, value: raw }
  }
}

async function save() {
  if (!isDirty.value || saving.value) return
  saving.value = true
  message.value = ''
  error.value = ''
  try {
    const changed = rows.value.filter((r) => dirtyKeys.value.includes(r.key))
    const payloads: { row: Row; value: unknown }[] = []
    for (const row of changed) {
      delete rowErrors[row.key]
      const out = buildValue(row)
      if (!out.ok) return
      payloads.push({ row, value: out.value })
    }
    for (const p of payloads) {
      await api(`/admin/settings/${encodeURIComponent(p.row.key)}`, { method: 'PUT', body: { value: p.value } })
    }
    const latest = await api<Record<string, any>>('/admin/settings')
    settings.value = latest
    fillDraft()
    message.value = '已保存'
    window.setTimeout(() => { if (message.value === '已保存') message.value = '' }, 2400)
  } catch {
    error.value = '保存失败，稍后再试'
  } finally {
    saving.value = false
  }
}

function reset() {
  for (const row of rows.value) draft[row.key] = initial[row.key]
  for (const key of Object.keys(rowErrors)) delete rowErrors[key]
  message.value = ''
  error.value = ''
}

/* 新增配置项 */
const newKey = ref('')
const newKind = ref<Kind>('text')
const newValue = ref('')
const addError = ref('')

const newPlaceholder = computed(() => {
  if (newKind.value === 'json') return '{"canvasId":"xxx"}'
  if (newKind.value === 'boolean') return 'true 或 false'
  if (newKind.value === 'number') return '数字'
  return '值'
})

async function addSetting() {
  addError.value = ''
  const key = newKey.value.trim()
  if (!/^[a-z][a-z0-9_]{1,63}$/.test(key)) {
    addError.value = 'key 只能用小写字母、数字、下划线，且以字母开头'
    return
  }
  if (settings.value[key] !== undefined) {
    addError.value = '这个 key 已经存在，直接在上面改吧'
    return
  }
  const pseudo: Row = { key, label: key, hint: '', kind: newKind.value, known: false }
  draft[key] = newValue.value
  const out = buildValue(pseudo)
  if (!out.ok) {
    addError.value = rowErrors[key]
    delete draft[key]
    delete rowErrors[key]
    return
  }
  try {
    await api(`/admin/settings/${encodeURIComponent(key)}`, { method: 'PUT', body: { value: out.value } })
    newKey.value = ''
    newValue.value = ''
    newKind.value = 'text'
    await load()
    message.value = '已新增配置'
  } catch {
    addError.value = '新增失败，稍后再试'
  } finally {
    delete draft[key]
  }
}

onMounted(load)
</script>

<template>
  <main class="wrap">
    <h1 class="page-title">系统配置</h1>
    <p class="muted intro">改动会即时写库，并记进审计日志。</p>

    <p v-if="loading" class="muted">正在加载…</p>
    <p v-else-if="error && !rows.length" class="err">{{ error }}</p>

    <template v-else>
      <section class="settings">
        <article v-for="row in rows" :key="row.key" class="card setting">
          <div class="setting__meta">
            <h2 class="setting__label">{{ row.label }}</h2>
            <code class="setting__key">{{ row.key }}</code>
            <p class="muted setting__hint">{{ row.hint }}</p>
          </div>

          <div class="setting__control">
            <select v-if="row.kind === 'canvas'" v-model="draft[row.key]" class="field">
              <option value="" disabled>选择一个画布</option>
              <option v-for="c in canvases" :key="c.id" :value="c.id">
                {{ c.name }}（{{ c.visibility === 'PUBLIC' ? '公开' : '私有' }}）
              </option>
            </select>

            <label v-else-if="row.kind === 'boolean'" class="switch">
              <input v-model="draft[row.key]" type="checkbox" true-value="true" false-value="false" />
              <span>{{ draft[row.key] === 'true' ? '已开启' : '已关闭' }}</span>
            </label>

            <input v-else-if="row.kind === 'number'" v-model="draft[row.key]" class="field" type="number" inputmode="numeric" />

            <textarea v-else-if="row.kind === 'json'" v-model="draft[row.key]" class="field code" rows="4" spellcheck="false" />

            <input v-else v-model="draft[row.key]" class="field" type="text" />

            <p v-if="rowErrors[row.key]" class="err">{{ rowErrors[row.key] }}</p>
          </div>
        </article>
      </section>

      <div class="savebar">
        <button class="btn btn--accent" :class="{ 'is-busy': saving }" :disabled="!isDirty || saving" @click="save">
          <span v-if="saving" class="spinner" aria-hidden="true" />
          {{ saving ? '保存中…' : isDirty ? `保存改动（${dirtyKeys.length}）` : '没有改动' }}
        </button>
        <button class="btn" :disabled="!isDirty || saving" @click="reset">撤销</button>
        <span v-if="message" class="ok">{{ message }}</span>
        <span v-else-if="error" class="err">{{ error }}</span>
      </div>

      <section class="card add">
        <h2 class="add__title">新增配置项</h2>
        <p class="muted">只有后端真正读取的 key 才有作用，别乱加。</p>
        <div class="add__grid">
          <input v-model="newKey" class="field" placeholder="key，如 public_canvas_id" />
          <select v-model="newKind" class="field">
            <option value="text">文本</option>
            <option value="number">数字</option>
            <option value="boolean">开关</option>
            <option value="json">JSON</option>
          </select>
          <input v-model="newValue" class="field" :placeholder="newPlaceholder" />
        </div>
        <p v-if="addError" class="err">{{ addError }}</p>
        <button class="btn" @click="addSetting">添加</button>
      </section>
    </template>
  </main>
</template>

<style scoped>
.intro { margin: -8px 0 18px; font-size: 13.5px; }
.settings { display: grid; gap: 14px; }
.setting { display: grid; grid-template-columns: minmax(220px, 1fr) minmax(260px, 1.1fr); gap: 18px 26px; align-items: start; }
.setting__meta { display: grid; gap: 2px; }
.setting__label { font-size: 20px; }
.setting__key { font-family: ui-monospace, 'SF Mono', Menlo, monospace; font-size: 12px; color: var(--ink-light); word-break: break-all; }
.setting__hint { font-size: 13px; }
.setting__control { display: grid; gap: 6px; }
.code { font-family: ui-monospace, 'SF Mono', Menlo, monospace; font-size: 13px; resize: vertical; }
.switch { display: inline-flex; align-items: center; gap: 8px; font-size: 14px; }
.switch input { width: 18px; height: 18px; accent-color: var(--accent-green); }
.savebar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin: 18px 0 26px; }
.ok { color: #4f7a4a; font-size: 13.5px; }
.err { color: var(--danger); font-size: 13px; }
.add { display: grid; gap: 10px; max-width: 720px; }
.add__title { font-size: 20px; }
.add__grid { display: grid; grid-template-columns: 1fr 120px 1fr; gap: 10px; }
.add .btn { justify-self: start; }

@media (max-width: 720px) {
  .setting { grid-template-columns: 1fr; }
  .add__grid { grid-template-columns: 1fr; }
}
</style>
