import type { Selected } from '../store.js'
import type { ClickOrigin, PageKind, PageEntry, PageJumpTarget, PageSource } from '../types.js'

/** 卡片节点 target（与 runtime CardTarget 同形，any 容差未知动作） */
export type CardNodeTarget = { action: string; [k: string]: unknown } | undefined

/**
 * 把结构化 PageJumpTarget 转成 runWith 的 Selected patch；无 target 返回 null（走 URL 回退）。
 * 独立模块以避免 PreviewDispatcher 与各预览组件之间的循环依赖。
 */
export function toJumpPatch(target: PageJumpTarget | undefined): Partial<Selected> | null {
  if (!target) return null
  switch (target.action) {
    case 'list': {
      // 页面通道：带 url 用 url（宿主优先 url），缺省回退 category。
      // filters（落地列表页筛选组）透传给 ListPreview 渲染筛选栏（Q11-a）。
      // channel 有才透传进 `entry.channel`，插件优先按它分派。
      const patch: Partial<Selected> = {
        action: 'list',
        url: target.url ?? '',
        category: target.category ?? '',
        target: '',
        page: '1',
      }
      if (target.filters !== undefined) patch.filters = target.filters
      const channel = (target as { channel?: string }).channel
      if (channel) patch.channel = channel
      return patch
    }
    case 'search':
      return { action: 'search', target: target.query, category: '', page: '1' }
    case 'detail':
      return { action: 'detail', target: target.url }
    case 'play':
      return { action: 'play', target: target.url }
    case 'reading':
      return { action: 'reading', target: target.url }
    case 'categories':
      return { action: 'categories', target: '' }
  }
  return null
}

/**
 * 构造页面入口对象：`url` 为本次跳转目标；`origin`/`from` 只带宿主持有的那部分，
 * 缺省即「无上下文」（深链/外链/通知）——插件必须能只凭 `url` 工作，宿主不得因缺上下文拦导航。
 */
export function pageEntry(url: string, origin?: ClickOrigin, from?: PageSource): PageEntry {
  const entry: PageEntry = { url }
  if (origin) entry.origin = origin
  if (from) entry.from = from
  return entry
}

/**
 * 构造「来源页摘要」：`from` 描述**位置**不是数据，`url`/`title` 只在宿主持有时带上。
 * 缺省即无摘要（深链/外链），插件不得依赖它——但宿主手里有事实时如实给，否则插件只能重新抓。
 */
export function pageSource(kind: PageKind, url?: string, title?: string): PageSource {
  const from: PageSource = { kind }
  if (url) from.url = url
  if (title) from.title = title
  return from
}

/**
 * 剥掉被点对象上的 `target` 与 `card`（宿主侧传输细则）：跳转描述与卡片 DSL 对插件下游
 * 无用，且会随 origin 递归膨胀。`metadata` 原样保留（宿主只搬运不解析）。
 *
 * 泛型约束取 `object` 而非 `{target?; card?}`——后者是「全可选」弱类型，纯文本块之类没有这两个
 * 字段的成员会撞弱类型判定；运行时行为对没有这两个键的对象等价于浅拷贝。
 */
export function stripClickFields<T extends object>(value: T): T {
  const { target: _target, card: _card, ...rest } = value as T & { target?: unknown; card?: unknown }
  return rest as T
}

/**
 * 给导航 patch 挂上页面入口上下文：**七个入口**都吃 `PageEntry`
 * （categories / listings 零参，不在其中）。两类写法刻意不同：
 *
 * - 页面入口（detail/reading/play）：`entry.url` 取补丁自己的 target（即本次跳转目标），
 *   无 target 不挂（空入口比缺入口更坏）；
 * - 列表侧四入口（list/search/explore/tags）：`url/category/channel/page/cursor` 由 store 的
 *   平铺字段交给 runtime 合成 `PageEntry`，这里**只补 `origin`/`from`**——若把 url 也塞进来，
 *   会用点击那一刻的值覆盖 runtime 的统一合成（页面通道/分页口径只有一个来源）。
 *   两者都没有就不挂（空对象只会让「宿主给了上下文」失真）。
 */
export function withEntry(
  patch: Partial<Selected>,
  context: { origin?: ClickOrigin; from?: PageSource },
): Partial<Selected> {
  const action = patch.action
  if (action === 'detail' || action === 'reading' || action === 'play') {
    const url = patch.target ?? ''
    if (!url) return patch
    return { ...patch, entry: pageEntry(url, context.origin, context.from) }
  }
  if (action === 'list' || action === 'search' || action === 'explore' || action === 'tags') {
    if (!context.origin && !context.from) return patch
    const entry: PageEntry = {}
    if (context.origin) entry.origin = context.origin
    if (context.from) entry.from = context.from
    return { ...patch, entry }
  }
  return patch
}

/** 节点 target 是否预览留桩（invoke 通用调用在预览内禁用+warn，不发请求；写侧验证走 runtime/iOS） */
export function isInvokeStub(target: CardNodeTarget): boolean {
  return !!target && (target as { action?: string }).action === 'invoke'
}

/** 节点 target 是否纯展示拦截（noop 拦截冒泡、不导航） */
export function isNoopTarget(target: CardNodeTarget): boolean {
  return !!target && (target as { action?: string }).action === 'noop'
}
