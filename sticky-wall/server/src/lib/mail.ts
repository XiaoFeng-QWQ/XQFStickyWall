import nodemailer, { type Transporter } from 'nodemailer'
import { env } from '../config/env'
import { logger } from '../config/logger'

const configured = Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS)

let transporter: Transporter | null = null
if (configured) {
  transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: String(env.SMTP_SECURE) !== 'false',
    auth: { user: env.SMTP_USER!, pass: env.SMTP_PASS! },
  })
  transporter.verify()
    .then(() => logger.info(`[mail] SMTP 就绪 ${env.SMTP_HOST}:${env.SMTP_PORT}`))
    .catch((e) => logger.error('[mail] SMTP 连接失败：', e.message))
}

export const mailEnabled = configured

export async function sendMail(opts: { to: string; subject: string; text: string; html?: string }) {
  if (!transporter) {
    logger.warn(`[mail] 未配置 SMTP，跳过「${opts.subject}」→ ${opts.to}`)
    return false
  }
  try {
    await transporter.sendMail({
      from: `"${env.MAIL_FROM_NAME}" <${env.MAIL_FROM}>`,
      to: opts.to,
      subject: opts.subject,
      text: opts.text,
      html: opts.html,
    })
    logger.info(`[mail] 已发送「${opts.subject}」→ ${opts.to}`)
    return true
  } catch (e: any) {
    logger.error(`[mail] 发送失败「${opts.subject}」→ ${opts.to}:`, e?.message ?? e)
    return false
  }
}

/** 统一的草稿风邮件外壳：米白底、深灰字、粗边框，和站内一致 */
export function mailShell(title: string, bodyHtml: string) {
  return `<div style="background:#f8f6f0;padding:28px;font-family:'PingFang SC','Microsoft YaHei',sans-serif;color:#4a4a4a">
  <div style="max-width:520px;margin:0 auto;background:#fffdf7;border:2px solid #3f3a33;border-radius:18px;padding:24px 22px">
    <h1 style="margin:0 0 12px;font-size:22px;color:#4a4a4a">${title}</h1>
    ${bodyHtml}
  </div>
  <p style="max-width:520px;margin:14px auto 0;font-size:12px;color:#6c6862">这封邮件由 ${env.MAIL_FROM_NAME} 自动发出，不用回复。</p>
</div>`
}
