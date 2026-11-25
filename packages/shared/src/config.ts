import { z } from 'zod'

/** 运行配置（环境变量）统一在此解析 */
export const envSchema = z.object({
  /** API 端口：固定值（如 3789）或区间（如 40000-40100，启动时随机取一）；空 = 按入口默认 */
  LB_API_PORT: z.string().default(''),
  LB_API_HOST: z.string().default('127.0.0.1'),
  /**
   * 访问令牌：设置后网页/API/WS 均需携带令牌（桌面发布版自动生成并只交给桌面窗口，
   * 浏览器直接访问该端口会被拒）；未设置 = 不校验（Docker/开发模式）
   */
  LB_API_TOKEN: z.string().optional(),
  LB_DATA_DIR: z.string().default('./data'),
  LB_CHROMIUM_EXECUTABLE: z.string().optional(),
  LB_AI_PROVIDER: z.string().optional(),
  LB_AI_BASE_URL: z.string().optional(),
  LB_AI_API_KEY: z.string().optional(),
  LB_AI_MODEL: z.string().optional()
})

export type AppEnv = z.infer<typeof envSchema>

/**
 * 解析端口配置：固定值（`3789`）或区间（`40000-40100`，随机取一）。
 * 未配置时取 fallback（同样支持固定/区间）；取值非法抛错。
 */
export function resolveApiPort(config: string | undefined, fallback: string): number {
  const raw = (config ?? '').trim() || fallback.trim()
  const range = /^(\d+)\s*-\s*(\d+)$/.exec(raw)
  if (range) {
    const lo = Number(range[1])
    const hi = Number(range[2])
    if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < 1 || hi > 65535 || lo > hi) {
      throw new Error(`端口区间非法: ${raw}`)
    }
    return lo + Math.floor(Math.random() * (hi - lo + 1))
  }
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`端口配置非法: ${raw}`)
  }
  return port
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  return envSchema.parse(source)
}
