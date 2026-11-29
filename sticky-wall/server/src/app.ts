import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { corsOrigins } from './config/env'
import { authRoutes } from './modules/auth/routes'
import { userRoutes } from './modules/users/routes'
import { canvasRoutes } from './modules/canvases/routes'
import { publicRoutes } from './modules/canvases/public'
import { inviteRoutes } from './modules/invites/routes'
import { reportRoutes } from './modules/reports/routes'
import { noteRoutes } from './modules/notes/routes'
import { adminRoutes } from './modules/admin/routes'
import { notFound, errorHandler } from './middleware/error'

export const app = express()
app.set('trust proxy', 1)
app.use(helmet())
app.use(cors({ origin: corsOrigins, credentials: true }))
app.use(express.json({ limit: '2mb' }))

app.get('/api/health', (_req, res) => res.json({ ok: true }))

app.use('/api/auth', authRoutes)
app.use('/api/users', userRoutes)
app.use('/api/public', publicRoutes)
app.use('/api/canvases', canvasRoutes)
app.use('/api/invites', inviteRoutes)
app.use('/api/reports', reportRoutes)
app.use('/api/notes', noteRoutes)
app.use('/api/admin', adminRoutes)

app.use(notFound)
app.use(errorHandler)
