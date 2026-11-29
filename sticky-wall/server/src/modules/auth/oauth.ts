import crypto from 'node:crypto'
import { prisma } from '../../config/prisma'
import { env } from '../../config/env'
import { issueTokens } from './service'
import { HttpError } from '../../lib/httpError'

interface OAuthCfg {
  authorizeUrl: string
  tokenUrl: string
  userInfoUrl: string
  clientId: string
  clientSecret: string
  redirectUri: string
  mapProfile: (p: any) => { id: string; email: string; name: string; avatar?: string }
}

function cfgFor(provider: 'github' | 'microsoft'): OAuthCfg {
  const base = env.APP_URL
  if (provider === 'github') {
    return {
      authorizeUrl: 'https://github.com/login/oauth/authorize',
      tokenUrl: 'https://github.com/login/oauth/access_token',
      userInfoUrl: 'https://api.github.com/user',
      clientId: env.GITHUB_CLIENT_ID!,
      clientSecret: env.GITHUB_CLIENT_SECRET!,
      redirectUri: `${base}/auth/github/callback`,
      mapProfile: (p) => ({ id: String(p.id), email: p.email, name: p.name ?? p.login, avatar: p.avatar_url }),
    }
  }
  return {
    authorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    userInfoUrl: 'https://graph.microsoft.com/v1.0/me',
    clientId: env.MICROSOFT_CLIENT_ID!,
    clientSecret: env.MICROSOFT_CLIENT_SECRET!,
    redirectUri: `${base}/auth/microsoft/callback`,
    mapProfile: (p) => ({ id: String(p.id), email: p.mail ?? p.userPrincipalName, name: p.displayName }),
  }
}

export function authorizeUrl(provider: 'github' | 'microsoft') {
  const cfg = cfgFor(provider)
  const state = crypto.randomBytes(16).toString('hex')
  const scope = provider === 'github' ? 'read:user user:email' : 'openid profile email User.Read'
  const params = new URLSearchParams({ client_id: cfg.clientId, redirect_uri: cfg.redirectUri, scope, state })
  return { url: `${cfg.authorizeUrl}?${params}`, state }
}

export async function handleOAuthCallback(provider: 'github' | 'microsoft', code: string) {
  const cfg = cfgFor(provider)
  const tokenRes = await fetch(cfg.tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, code, redirect_uri: cfg.redirectUri, grant_type: 'authorization_code' }),
  })
  const token = await tokenRes.json()
  if (!token.access_token) throw new HttpError(400, 'OAUTH_FAILED')

  const headers: Record<string, string> = { authorization: `Bearer ${token.access_token}` }
  if (provider === 'github') headers['user-agent'] = 'xqf-sticky-wall'
  const profile = await fetch(cfg.userInfoUrl, { headers }).then((r) => r.json())
  const mapped = cfg.mapProfile(profile)
  if (!mapped.email) throw new HttpError(400, 'OAUTH_NO_EMAIL')

  let account = await prisma.oAuthAccount.findUnique({
    where: { provider_providerAccountId: { provider, providerAccountId: mapped.id } },
  })
  let user
  if (account) {
    user = await prisma.user.findUnique({ where: { id: account.userId } })
    if (!user) throw new HttpError(500, 'OAUTH_ORPHAN')
  } else {
    user = await prisma.user.upsert({
      where: { email: mapped.email },
      update: {},
      create: { email: mapped.email, name: mapped.name, avatarUrl: mapped.avatar, emailVerifiedAt: new Date() },
    })
    await prisma.oAuthAccount.create({
      data: {
        provider, providerAccountId: mapped.id, userId: user.id,
        accessToken: token.access_token, refreshToken: token.refresh_token,
        expiresAt: token.expires_in ? new Date(Date.now() + token.expires_in * 1000) : null,
      },
    })
  }
  if (user.status === 'BANNED') throw new HttpError(403, 'ACCOUNT_DISABLED')
  return issueTokens(user)
}
