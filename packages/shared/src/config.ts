import { z } from 'zod'

/** 运行配置（环境变量）统一在此解析 */
export const envSchema = z.object({
  LB_API_PORT: z.coerce.number().int().positive().default(3789),
  LB_API_HOST: z.string().default('127.0.0.1'),
  LB_DATA_DIR: z.string().default('./data'),
  LB_CHROMIUM_EXECUTABLE: z.string().optional(),
  LB_AI_PROVIDER: z.string().optional(),
  LB_AI_BASE_URL: z.string().optional(),
  LB_AI_API_KEY: z.string().optional(),
  LB_AI_MODEL: z.string().optional()
})

export type AppEnv = z.infer<typeof envSchema>

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  return envSchema.parse(source)
}
