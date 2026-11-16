import type {
  PlatformHookScript,
  PlatformLoginScript,
  PlatformReplyScript,
  PlatformScriptPack
} from '../platforms/types'

export interface InstanceScriptSet {
  login: PlatformLoginScript
  hook: PlatformHookScript
  reply: PlatformReplyScript
}

/**
 * 实例脚本运行环境：把平台脚本包（login / hook / reply）装配到监控实例。
 * 「实例注入脚本」即实例所属平台的脚本包；本类只负责装配、查询与解绑，
 * 不包含任何直播间网页处理逻辑。
 */
export class InstanceScriptRuntime {
  private bindings = new Map<string, InstanceScriptSet>()

  bind(instanceId: string, pack: PlatformScriptPack): InstanceScriptSet {
    const set: InstanceScriptSet = { login: pack.login, hook: pack.hook, reply: pack.reply }
    this.bindings.set(instanceId, set)
    return set
  }

  get(instanceId: string): InstanceScriptSet | undefined {
    return this.bindings.get(instanceId)
  }

  unbind(instanceId: string): void {
    this.bindings.delete(instanceId)
  }

  unbindAll(): void {
    this.bindings.clear()
  }
}
