import Redis from 'ioredis'
import { env } from './env'

export const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 })

redis.on('error', (e) => console.error('[redis]', e.message))
