// 打包前置步骤：把前端构建产物拷贝到 apps/desktop/ui/dist，随应用一起打包（D9）。
// 运行时由主进程以 staticDir 指向该目录对外提供界面（发布版）。
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const src = path.resolve(desktopDir, '..', 'ui', 'dist')
const dest = path.join(desktopDir, 'ui', 'dist')

if (!existsSync(path.join(src, 'index.html'))) {
  console.error(`未找到前端构建产物: ${src}（请先运行 pnpm build）`)
  process.exit(1)
}

rmSync(dest, { recursive: true, force: true })
mkdirSync(dest, { recursive: true })
cpSync(src, dest, { recursive: true })
console.log(`已拷贝前端产物: ${src} -> ${dest}`)
