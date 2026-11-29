import crypto from 'node:crypto'
import type { User } from '@prisma/client'
import { prisma } from '../../config/prisma'
import { env } from '../../config/env'
import { redis } from '../../config/redis'
import { logger } from '../../config/logger'
import { safeUser, issueTokens } from './service'
import { HttpError } from '../../lib/httpError'

/**
 * GitHub / Microsoft 第三方登录（OAuth 2.0 授权码 + PKCE）。
 *
 * 流程：
 *   GET /api/auth/:provider          生成 state + PKCE，302 到 provider
 *   GET /api/auth/:provider/callback 校验 state（Redis 一次性）、换 token、拉资料、登录/绑定
 *   POST /api/auth/oauth/exchange    用一次性 code 换我们自己的 JWT
 *
 * 安全点：
 *   - state 存在 Redis（10 分钟、用后即删），回调必须匹配，防 login CSRF；
 *   - PKCE S256，授权码被截获也换不到 token；
 *   - 登录结果不把 token 拼在 URL 上，改成 60 秒一次性 code，前端再 POST 换；
 *   - 只接受 provider 已验证的邮箱，避免「先注册同邮箱再被 OAuth 顶掉」。
 */

export type OAuthProviderId = 'github' | 'microsoft'

export const OAUTH_PROVIDERS = ['github', 'microsoft'] as const

export interface OAuthProviderInfo {
  id: OAuthProviderId
  name: string
}

type PublicUser = ReturnType<typeof safeUser>

interface OAuthProfile {
  /** provider 侧唯一 ID */
  id: string
  email: string | null
  /** 邮箱是否由 provider 证明过（GitHub 的 verified、Microsoft 的租户邮箱） */
  emailVerified: boolean
  name: string
  avatar?: string | null
}

interface TokenSet {
  access_token: string
  refresh_token?: string
  expires_in?: number
  token_type?: string
}

interface ProviderRuntime {
  info: OAuthProviderInfo
  authorizeUrl: string
  tokenUrl: string
  scope: string
  clientId: string
  clientSecret: string
  fetchProfile: (accessToken: string) => Promise<OAuthProfile>
}

interface StatePayload {
  provider: OAuthProviderId
  verifier: string
  redirect: string
  /** 有值 = 绑定流程（已登录用户把新平台绑到自己的账号） */
  userId?: string
}

export interface OAuthLoginResult {
  kind: 'login'
  user: PublicUser
  access: string
  refresh: string
  redirect: string
}

export interface OAuthBindResult {
  kind: 'bind'
  userId: string
  provider: OAuthProviderId
  redirect: string
}

export type OAuthCallbackResult = OAuthLoginResult | OAuthBindResult

const STATE_PREFIX = 'oauth:state:'
const CODE_PREFIX = 'oauth:code:'
const STATE_TTL_SECONDS = 10 * 60
const CODE_TTL_SECONDS = 60
const MAX_REDIRECT_LENGTH = 300

// ==================== 配置 ====================

function appBase() {
  return env.APP_URL.replace(/\/+$/, '')
}

function callbackUrl(provider: OAuthProviderId) {
  return `${appBase()}/api/auth/${provider}/callback`
}

function providerConfig(id: OAuthProviderId): ProviderRuntime | null {
  if (id === 'github') {
    if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) return null
    return {
      info: { id, name: 'GitHub' },
      authorizeUrl: 'https://github.com/login/oauth/authorize',
      tokenUrl: 'https://github.com/login/oauth/access_token',
      scope: 'read:user user:email',
      clientId: env.GITHUB_CLIENT_ID,
      clientSecret: env.GITHUB_CLIENT_SECRET,
      fetchProfile: fetchGitHubProfile,
    }
  }

  if (!env.MICROSOFT_CLIENT_ID || !env.MICROSOFT_CLIENT_SECRET) return null
  const tenant = env.MICROSOFT_TENANT
  return {
    info: { id, name: 'Microsoft' },
    authorizeUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
    tokenUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
    scope: 'openid profile email User.Read',
    clientId: env.MICROSOFT_CLIENT_ID,
    clientSecret: env.MICROSOFT_CLIENT_SECRET,
    fetchProfile: fetchMicrosoftProfile,
  }
}

function requireProvider(id: OAuthProviderId): ProviderRuntime {
  const cfg = providerConfig(id)
  if (!cfg) throw new HttpError(404, 'OAUTH_DISABLED')
  return cfg
}

/** 配了 id + secret 的 provider 才会出现在登录页 */
export function enabledProviders(): OAuthProviderInfo[] {
  return OAUTH_PROVIDERS.map(providerConfig)
    .filter((p): p is ProviderRuntime => p !== null)
    .map((p) => p.info)
}

export function isOAuthProviderId(value: string): value is OAuthProviderId {
  return (OAUTH_PROVIDERS as readonly string[]).includes(value)
}

// ==================== 请求 / 状态 ====================

/** 只允许跳回站内路径，防开放重定向 */
export function safeRedirect(value: unknown, fallback = '/'): string {
  if (typeof value !== 'string') return fallback
  const target = value.trim()
  if (!target || target.length > MAX_REDIRECT_LENGTH) return fallback
  if (!target.startsWith('/') || target.startsWith('//') || target.startsWith('/\\')) return fallback
  return target
}

function createPkce() {
  const verifier = crypto.randomBytes(32).toString('base64url')
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
  return { verifier, challenge }
}

export interface StartOAuthOptions {
  redirect?: string
  /** 传了就是绑定流程，不是登录 */
  userId?: string
}

/**
 * 生成授权地址，并把 state / PKCE verifier 记到 Redis。
 * 返回的 state 由路由层再写一份 HttpOnly Cookie，回调时两边比对——
 * 这样别人把自己的回调链接发给受害者也没用（受害者浏览器里没有对应的 state）。
 */
export async function startOAuthUrl(
  provider: OAuthProviderId,
  opts: StartOAuthOptions = {},
): Promise<{ url: string; state: string }> {
  const cfg = requireProvider(provider)
  const state = crypto.randomBytes(24).toString('hex')
  const { verifier, challenge } = createPkce()

  const payload: StatePayload = {
    provider,
    verifier,
    redirect: safeRedirect(opts.redirect),
    ...(opts.userId ? { userId: opts.userId } : {}),
  }
  await redis.setex(`${STATE_PREFIX}${state}`, STATE_TTL_SECONDS, JSON.stringify(payload))

  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: callbackUrl(provider),
    response_type: 'code',
    scope: cfg.scope,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  })
  return { url: `${cfg.authorizeUrl}?${params.toString()}`, state }
}

export const OAUTH_STATE_COOKIE = 'xqf_oauth_state'

async function consumeState(state: string, provider: OAuthProviderId): Promise<StatePayload> {
  if (!state || state.length > 128) throw new HttpError(400, 'OAUTH_STATE')
  const raw = await redis.getdel(`${STATE_PREFIX}${state}`)
  if (!raw) throw new HttpError(400, 'OAUTH_STATE')

  let data: StatePayload
  try {
    data = JSON.parse(raw) as StatePayload
  } catch {
    throw new HttpError(400, 'OAUTH_STATE')
  }
  if (data.provider !== provider || typeof data.verifier !== 'string' || !data.verifier) {
    throw new HttpError(400, 'OAUTH_STATE')
  }
  return { ...data, redirect: safeRedirect(data.redirect) }
}

/** 回调出错时用来决定跳回登录页还是设置页（只读，不消费 state） */
export async function peekOAuthFlow(state: string): Promise<'login' | 'bind'> {
  if (!state || state.length > 128) return 'login'
  try {
    const raw = await redis.get(`${STATE_PREFIX}${state}`)
    if (!raw) return 'login'
    const data = JSON.parse(raw) as Partial<StatePayload>
    return data.userId ? 'bind' : 'login'
  } catch {
    return 'login'
  }
}

// ==================== Provider 请求 ====================

const fetchJson = async (url: string, init: RequestInit) => {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) })
  const body = await res.text()
  let data: any = null
  try {
    data = body ? JSON.parse(body) : null
  } catch {
    // GitHub token 端点在不带 Accept: application/json 时返回 form 编码，这里兜底解析
    data = Object.fromEntries(new URLSearchParams(body))
  }
  return { res, data }
}

async function exchangeCode(cfg: ProviderRuntime, code: string, verifier: string): Promise<TokenSet> {
  const body = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    code,
    redirect_uri: callbackUrl(cfg.info.id),
    grant_type: 'authorization_code',
    code_verifier: verifier,
  })
  const { res, data } = await fetchJson(cfg.tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body,
  })
  if (!res.ok || !data?.access_token) {
    logger.error(`[oauth] ${cfg.info.id} token exchange failed`, { status: res.status, body: data })
    throw new HttpError(400, 'OAUTH_FAILED')
  }
  return data as TokenSet
}

async function fetchGitHubProfile(accessToken: string): Promise<OAuthProfile> {
  const headers = {
    authorization: `Bearer ${accessToken}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': 'xqf-sticky-wall',
  }

  const { res, data } = await fetchJson('https://api.github.com/user', { headers })
  if (!res.ok || !data?.id) throw new HttpError(400, 'OAUTH_FAILED')

  // /user 的 email 只有公开邮箱才有；私有邮箱要单独查 /user/emails（scope: user:email）
  let email: string | null = null
  let emailVerified = false
  try {
    const emails = await fetchJson('https://api.github.com/user/emails', { headers })
    if (emails.res.ok && Array.isArray(emails.data)) {
      const list = emails.data as Array<{ email?: string; primary?: boolean; verified?: boolean }>
      const picked = list.find((e) => e.primary && e.verified) ?? list.find((e) => e.verified)
      if (picked?.email) {
        email = picked.email
        emailVerified = true
      }
    }
  } catch (e) {
    logger.warn('[oauth] github /user/emails failed', e)
  }

  return {
    id: String(data.id),
    email: email ?? (typeof data.email === 'string' && data.email ? data.email : null),
    emailVerified: emailVerified || (!email && !!data.email && data.email_verified === true),
    name: String(data.name || data.login || 'GitHub User'),
    avatar: typeof data.avatar_url === 'string' ? data.avatar_url : null,
  }
}

async function fetchMicrosoftProfile(accessToken: string): Promise<OAuthProfile> {
  const { res, data } = await fetchJson('https://graph.microsoft.com/v1.0/me', {
    headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
  })
  if (!res.ok || !data?.id) throw new HttpError(400, 'OAUTH_FAILED')

  // 优先 mail（真实邮箱）；userPrincipalName 里带 #EXT# 的是外部来宾，不能当邮箱用
  const mail = typeof data.mail === 'string' && data.mail ? data.mail : null
  const upn = typeof data.userPrincipalName === 'string' ? data.userPrincipalName : ''
  const fallback = upn && !upn.includes('#EXT#') ? upn : null
  const email = mail || fallback || (typeof data.email === 'string' && data.email ? data.email : null)
  return {
    id: String(data.id),
    email,
    // 邮箱由租户/微软账号体系控制，视为已验证
    emailVerified: !!email,
    name: String(data.displayName || (email ? email.split('@')[0] : '') || 'Microsoft User'),
    avatar: null,
  }
}

// ==================== 落库 ====================

function tokenRecord(token: TokenSet) {
  return {
    accessToken: token.access_token,
    refreshToken: token.refresh_token ?? null,
    expiresAt: token.expires_in ? new Date(Date.now() + token.expires_in * 1000) : null,
  }
}

function isUniqueViolation(e: unknown) {
  return typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2002'
}

function cleanEmail(value: string | null): string | null {
  const email = value?.trim().toLowerCase() ?? ''
  return email && email.length <= 255 ? email : null
}

async function findOrCreateUser(profile: OAuthProfile, email: string): Promise<User> {
  // 调用方已确认 provider 证明过这个邮箱，这里可以放心按邮箱合并
  const found = await prisma.user.findUnique({ where: { email } })
  if (found) {
    if (!found.emailVerifiedAt) {
      return prisma.user.update({ where: { id: found.id }, data: { emailVerifiedAt: new Date() } })
    }
    return found
  }

  const name = (profile.name?.trim() || email.split('@')[0] || 'Wall User').slice(0, 64)
  try {
    return await prisma.user.create({
      data: {
        email,
        name,
        avatarUrl: profile.avatar ? profile.avatar.slice(0, 512) : null,
        emailVerifiedAt: new Date(),
      },
    })
  } catch (e) {
    if (!isUniqueViolation(e)) throw e
    // 并发首次登录：另一条请求已经把同邮箱的号建出来了
    const again = await prisma.user.findUnique({ where: { email } })
    if (!again) throw e
    return again
  }
}

async function loginWithProfile(
  provider: OAuthProviderId,
  profile: OAuthProfile,
  token: TokenSet,
  redirect: string,
  meta?: { ip?: string; userAgent?: string },
): Promise<OAuthLoginResult> {
  const email = cleanEmail(profile.email)
  if (!email) throw new HttpError(400, 'OAUTH_NO_EMAIL')
  if (!profile.emailVerified) throw new HttpError(400, 'OAUTH_EMAIL_UNVERIFIED')

  const where = { provider_providerAccountId: { provider, providerAccountId: profile.id } }
  const existing = await prisma.oAuthAccount.findUnique({ where, include: { user: true } })

  let user: User
  if (existing) {
    user = existing.user
    await prisma.oAuthAccount.update({ where: { id: existing.id }, data: tokenRecord(token) })
  } else {
    user = await findOrCreateUser(profile, email)
    try {
      await prisma.oAuthAccount.create({
        data: { provider, providerAccountId: profile.id, userId: user.id, ...tokenRecord(token) },
      })
    } catch (e) {
      if (!isUniqueViolation(e)) throw e
      // 并发回调：另一个请求已经建好了绑定，直接用它
      const again = await prisma.oAuthAccount.findUnique({ where, include: { user: true } })
      if (!again) throw e
      user = again.user
    }
  }

  if (user.status !== 'ACTIVE') throw new HttpError(403, 'ACCOUNT_DISABLED')

  const issued = await issueTokens(user, meta)
  return { kind: 'login', user: issued.user, access: issued.access, refresh: issued.refresh, redirect }
}

async function bindProfile(
  provider: OAuthProviderId,
  profile: OAuthProfile,
  token: TokenSet,
  userId: string,
  redirect: string,
): Promise<OAuthBindResult> {
  const where = { provider_providerAccountId: { provider, providerAccountId: profile.id } }
  const existing = await prisma.oAuthAccount.findUnique({ where })
  if (existing && existing.userId !== userId) throw new HttpError(409, 'OAUTH_TAKEN')

  const current = await prisma.oAuthAccount.findFirst({ where: { userId, provider } })
  if (current && current.providerAccountId !== profile.id) throw new HttpError(409, 'OAUTH_ALREADY_BOUND')

  if (existing) {
    await prisma.oAuthAccount.update({ where: { id: existing.id }, data: tokenRecord(token) })
  } else {
    await prisma.oAuthAccount.create({
      data: { provider, providerAccountId: profile.id, userId, ...tokenRecord(token) },
    })
  }

  // provider 证明过邮箱 → 顺手把「邮箱已验证」补上（不改账号本身的邮箱，避免唯一约束打架）
  const email = cleanEmail(profile.email)
  if (email && profile.emailVerified) {
    await prisma.user.updateMany({
      where: { id: userId, emailVerifiedAt: null },
      data: { emailVerifiedAt: new Date() },
    })
  }

  return { kind: 'bind', userId, provider, redirect }
}

// ==================== 对外主流程 ====================

export async function handleOAuthCallback(
  provider: OAuthProviderId,
  code: string,
  state: string,
  meta?: { ip?: string; userAgent?: string },
): Promise<OAuthCallbackResult> {
  if (!code) throw new HttpError(400, 'OAUTH_DENIED')

  const cfg = requireProvider(provider)
  const flow = await consumeState(state, provider)

  const token = await exchangeCode(cfg, code, flow.verifier)
  const profile = await cfg.fetchProfile(token.access_token)
  if (!profile.id) throw new HttpError(400, 'OAUTH_FAILED')

  if (flow.userId) {
    return bindProfile(provider, profile, token, flow.userId, flow.redirect)
  }
  return loginWithProfile(provider, profile, token, flow.redirect, meta)
}

/** 登录结果 → 60 秒一次性 code（避免把 JWT 暴露在 URL / 日志里） */
export async function createLoginCode(result: OAuthLoginResult): Promise<string> {
  const code = crypto.randomBytes(24).toString('base64url')
  const payload = { access: result.access, refresh: result.refresh, user: result.user }
  await redis.setex(`${CODE_PREFIX}${code}`, CODE_TTL_SECONDS, JSON.stringify(payload))
  return code
}

export interface OAuthTokensPayload {
  access: string
  refresh: string
  user: PublicUser
}

export async function exchangeLoginCode(code: string): Promise<OAuthTokensPayload> {
  if (!code || code.length > 128) throw new HttpError(400, 'OAUTH_CODE')
  const raw = await redis.getdel(`${CODE_PREFIX}${code}`)
  if (!raw) throw new HttpError(401, 'OAUTH_CODE')

  let data: Partial<OAuthTokensPayload>
  try {
    data = JSON.parse(raw) as Partial<OAuthTokensPayload>
  } catch {
    throw new HttpError(401, 'OAUTH_CODE')
  }
  if (!data.access || !data.refresh || !data.user) throw new HttpError(401, 'OAUTH_CODE')
  return { access: data.access, refresh: data.refresh, user: data.user }
}

// ==================== 绑定管理 ====================

export interface OAuthBindingInfo {
  provider: string
  createdAt: Date
}

export async function listBindings(userId: string): Promise<{ bindings: OAuthBindingInfo[]; hasPassword: boolean }> {
  const [accounts, user] = await Promise.all([
    prisma.oAuthAccount.findMany({
      where: { userId },
      select: { provider: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } }),
  ])
  return { bindings: accounts, hasPassword: !!user?.passwordHash }
}

export async function unlinkAccount(userId: string, provider: OAuthProviderId): Promise<void> {
  const account = await prisma.oAuthAccount.findFirst({ where: { userId, provider } })
  if (!account) throw new HttpError(404, 'OAUTH_NOT_BOUND')

  const [user, count] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } }),
    prisma.oAuthAccount.count({ where: { userId } }),
  ])
  // 没有密码又只剩这一个绑定 → 解绑就再也进不来了
  if (!user?.passwordHash && count <= 1) throw new HttpError(400, 'LAST_LOGIN_METHOD')

  await prisma.oAuthAccount.delete({ where: { id: account.id } })
}
