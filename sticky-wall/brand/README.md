# 品牌 / OAuth 应用图标

同一套图标（源文件 `web/public/favicon.svg`）导出的两个上传尺寸：

| 文件 | 用在哪 | 规格 |
|---|---|---|
| `oauth-logo-512.png` | GitHub OAuth App / GitHub App 的 **Application logo** | PNG，512×512，约 30 KB（GitHub 要求 ≥200×200、小于 1 MB） |
| `oauth-logo-240.png` | Microsoft Entra 应用注册的**徽标** | PNG，240×240，约 3.8 KB（Entra 一般要求 240×240、不超过 5 KB） |

## 上传位置

- **GitHub**：Settings → Developer settings → OAuth Apps → 选中应用 → Application logo
- **Microsoft**：Entra 管理中心 → 应用注册 → 选中应用 → 品牌与属性（Branding & properties）→ 上传徽标

## 注意

- OAuth 后台只接受 PNG / JPG / GIF，**不接受 SVG、ICO**
- 站点 `favicon.ico` / `favicon.svg` 是给浏览器标签页用的，不要上传到 OAuth 后台
- 需要别的尺寸时从 `web/public/favicon.svg` 重新导出即可，保持 1:1 正方形
