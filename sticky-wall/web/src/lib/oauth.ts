export interface OAuthProviderInfo {
  id: string
  name: string
}

/** 服务端 OAuth 错误码 → 人话 */
const OAUTH_ERRORS: Record<string, string> = {
  OAUTH_DISABLED: '这个登录方式还没开',
  OAUTH_STATE: '登录状态过期了，再点一次吧',
  OAUTH_DENIED: '你取消了授权',
  OAUTH_FAILED: '第三方登录没成功，稍后再试',
  OAUTH_NO_EMAIL: '这个账号没拿到可用的邮箱，先用邮箱登录吧',
  OAUTH_EMAIL_UNVERIFIED: '这个账号的邮箱还没验证过，先用邮箱密码登录再绑定',
  OAUTH_TAKEN: '这个第三方账号已经绑定了别的用户',
  OAUTH_ALREADY_BOUND: '你已经绑过这个平台了，先解绑再换号',
  OAUTH_CODE: '登录凭证过期了，重新点一次登录',
  OAUTH_NOT_BOUND: '还没绑定这个平台',
  ACCOUNT_DISABLED: '账号已被封禁',
  LAST_LOGIN_METHOD: '至少留一种登录方式：先设个密码再解绑',
}

export function oauthErrorText(code: unknown): string {
  if (typeof code !== 'string' || !code) return ''
  return OAUTH_ERRORS[code] ?? '第三方登录没成功，稍后再试'
}

export function providerName(id: string): string {
  if (id === 'github') return 'GitHub'
  if (id === 'microsoft') return 'Microsoft'
  return id
}
