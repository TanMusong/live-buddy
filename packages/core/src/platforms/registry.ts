import type { PlatformScriptPack } from './types'

/** 平台脚本包注册表 */
export class PlatformRegistry {
  private packs = new Map<string, PlatformScriptPack>()

  register(pack: PlatformScriptPack): void {
    if (this.packs.has(pack.id)) {
      throw new Error(`平台脚本包已存在: ${pack.id}`)
    }
    this.packs.set(pack.id, pack)
  }

  get(id: string): PlatformScriptPack {
    const pack = this.packs.get(id)
    if (!pack) {
      throw new Error(`未注册的平台脚本包: ${id}`)
    }
    return pack
  }

  has(id: string): boolean {
    return this.packs.has(id)
  }

  list(): PlatformScriptPack[] {
    return [...this.packs.values()]
  }
}
