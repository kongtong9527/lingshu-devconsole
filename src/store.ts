import { create } from 'zustand'
import type { PluginInfo, Action, RunResponse, ListItem, PaginationMeta, ResultView, CategoryGroup, TagGroup, TagResult, ExploreSection, ExploreResult, PageEntry, PageJumpTarget } from './types.js'
import { getPlugins, run as apiRun, type BrowserMode } from './api/client.js'
import { loadPluginSettings } from './settings.js'
import { toJumpPatch } from './preview/jump.js'

/**
 * 从 RunResponse.data 中读取列表结果；非列表结果返回 null。
 * `filters`（列表页自声明筛选组）一并读出：它是「只有抓到页面才知道」的
 * 落地页筛选（如工作室页的题材滑块），ListPreview 优先用它、缺省回退跳转携带的
 * `Selected.filters`。
 * `redirect`：本 URL 不是列表页时插件自报的去向，宿主同栈位替换为目标页。
 */
function readListResult(
  data: unknown,
): { items: ListItem[]; pagination?: PaginationMeta; filters?: CategoryGroup[]; redirect?: PageJumpTarget } | null {
  if (!data || typeof data !== 'object') return null
  const obj = data as { items?: unknown; pagination?: unknown; filters?: unknown; redirect?: unknown }
  if (!Array.isArray(obj.items)) return null
  const redirect = obj.redirect && typeof obj.redirect === 'object' ? (obj.redirect as PageJumpTarget) : undefined
  return {
    items: obj.items as ListItem[],
    pagination: obj.pagination as PaginationMeta | undefined,
    filters: Array.isArray(obj.filters) ? (obj.filters as CategoryGroup[]) : undefined,
    redirect,
  }
}

/**
 * 从 RunResponse.data 中读取标签索引结果；归一化两种形态：
 * Array = legacy 全量（TagGroup[]）；Object（含 groups）= 分页信封（TagResult）。
 * 非标签结果返回 null。
 */
function readTagResult(
  data: unknown,
): { groups: TagGroup[]; pagination?: PaginationMeta } | null {
  if (Array.isArray(data)) return { groups: data as TagGroup[] }
  if (!data || typeof data !== 'object') return null
  const obj = data as { groups?: unknown; pagination?: unknown }
  if (!Array.isArray(obj.groups)) return null
  return { groups: obj.groups as TagGroup[], pagination: (obj as TagResult).pagination }
}

/**
 * 从 RunResponse.data 中读取探索页结果；归一化两种形态（与 `readTagResult` 同口径）：
 * Array = legacy 全量（`ExploreFeed`，一次性 feed，无分页概念）；
 * Object（含 sections）= 分页信封（`ExploreResult`）。非探索页结果返回 null。
 */
function readExploreResult(
  data: unknown,
): { sections: ExploreSection[]; pagination?: PaginationMeta } | null {
  if (Array.isArray(data)) return { sections: data as ExploreSection[] }
  if (!data || typeof data !== 'object') return null
  const obj = data as { sections?: unknown; pagination?: unknown }
  if (!Array.isArray(obj.sections)) return null
  return { sections: obj.sections as ExploreSection[], pagination: (obj as ExploreResult).pagination }
}

/**
 * 追加一页探索页分区（纯函数）：与已有分区**同名**时给新分区标题加 `· 第N页` 后缀。
 * 为什么不用 `key={index}` 糊过去：同名分区连续出现时列表里两段标题一模一样，
 * 用户看不出翻页到底发生了没有（插件第 2 页会把「最新上架」原样再回一遍）。
 * 同页内也可能出现同名分区（插件侧数据异常），再退到序号后缀，保证标题恒唯一。
 */
function mergeExploreSections(
  existing: ExploreSection[],
  incoming: ExploreSection[],
  page: number,
): ExploreSection[] {
  const seen = new Set(existing.map((s) => s.title))
  const merged = [...existing]
  incoming.forEach((section) => {
    let title = section.title
    if (seen.has(title)) title = `${title} · 第${page}页`
    let n = 2
    while (seen.has(title)) title = `${section.title} · 第${page}页(${n++})`
    seen.add(title)
    merged.push(title === section.title ? section : { ...section, title })
  })
  return merged
}

/**
 * 把分页元数据收成终态（`hasMore:false`）：末页信号缺失时也必须熄灯，否则宿主会
 * 一直拿同一页号自增去撞站方的空页（community_site_a p422+ 就是这么空转的）。
 */
function stopExplorePagination(pg: PaginationMeta, page: number): PaginationMeta {
  if (pg.strategy === 'cursor') return { ...pg, hasMore: false }
  return { ...pg, hasMore: false, page }
}

export interface Selected {
  pluginId: string | null
  action: Action
  target: string
  page: string
  /** 筛选组合串：list/search/tags 都落到 `entry.category`——list/search 是
   *  目录页筛选，tags 是**标签索引页自己的**筛选（如 kvs_site_a `type=album`），
   *  同口径同编码（旧 `PluginContext`/`TagContext` 的字段名已随 删除）。 */
  category: string
  /** 页面通道：list/search 用任意列表页面 URL，explore 为探索页标识，透传进 `entry.url` */
  url: string
  /** 列表通道标识：`Listing.channel` / `PageJumpTarget.list.channel` 原样透传进
   *  `entry.channel`，插件优先按它分派（缺省回退 URL 正则）。 */
  channel?: string
  /** 落地列表页专属筛选组（型）：由 PageJumpTarget.list.filters 携带，
   *  宿主在 ListPreview 渲染筛选栏；用户组合后并入 category 再请求，不传服务端。 */
  filters?: CategoryGroup[]
  /**
   * 页面入口上下文：被点对象 + 来源页摘要，由点击导航写入，run() 时透传进
   * 插件入口（**七个入口共用**；列表侧四入口只补 `origin`/`from`，`url/category/page` 由上面
   * 的平铺字段交给 runtime 合成）。**内存态**（不入 URL、不持久化）：它描述的是「这一次点击」，
   * 手动改 action/target 后即失效——非导航补丁一律清空（见 mergeSelected）。
   */
  entry?: PageEntry
  fixture: string
}

/**
 * 合并选中态：`entry` 只属于产生它的那一次导航——补丁没显式带 entry 时就清掉。
 * 否则上一次点击的 origin 会被后续手动输入 URL 的 run 复用（陈旧上下文比没有上下文更坏）。
 */
function mergeSelected(prev: Selected, patch: Partial<Selected>): Selected {
  return { ...prev, ...patch, entry: 'entry' in patch ? patch.entry : undefined }
}

export interface HistoryEntry {
  selected: Selected
  result: RunResponse
  view: ResultView
}

type Theme = 'dark' | 'light'

interface State {
  plugins: PluginInfo[]
  selected: Selected
  result: RunResponse | null
  history: HistoryEntry[]
  view: ResultView
  loading: boolean
  /** 列表累加条目（list/search 专用）：加载更多时追加，新运行时重置为单页 */
  listItems: ListItem[]
  /** 列表页自声明筛选组：来自最近一次 list 结果的 `filters`，
   *  非空时优先于 `Selected.filters`（跳转携带的静态筛选）渲染筛选栏。 */
  listFilters?: CategoryGroup[]
  /** 最近一页的分页元数据；缺失或 hasMore:false 时不显示「加载更多」 */
  listPagination?: PaginationMeta
  loadingMore: boolean
  /** 标签累加分组（tags 专用）：分页云加载更多时追加，新运行时重置为首页 */
  tagsGroups: TagGroup[]
  /** 标签最近一页的分页元数据；缺失或 hasMore:false 时不显示「加载更多」 */
  tagsPagination?: PaginationMeta
  tagsLoadingMore: boolean
  /** 探索页累加分区（explore 专用）：首载写本页、加载更多逐页追加；新运行时重置 */
  exploreSections: ExploreSection[]
  /** 探索页最近一页的分页元数据；缺失或 hasMore:false 时不显示「加载更多」 */
  explorePagination?: PaginationMeta
  exploreLoadingMore: boolean
  /** 探索页加载更多失败信息：就地显示在「加载更多」上方，既有分区不动 */
  exploreError: string | null
  theme: Theme
  /**
   * 下一次 run 的浏览器通道形态（联动语义）：
   * 挑战块点「一次性窗口打开」即置 'ephemeral'，run() 消费；抓到非挑战内容后自动
   * 回 'persistent'，结果仍是 CHALLENGE 则保持武装（验证窗留着，直接重试）。
   * loadMore/loadMoreTags 不消费（恒走 persistent）。
   */
  browserMode: BrowserMode
  setBrowserMode: (m: BrowserMode) => void
  loadPlugins: () => Promise<void>
  setPlugin: (id: string) => void
  setAction: (a: Action) => void
  patch: (p: Partial<Selected>) => void
  setView: (v: ResultView) => void
  goBack: () => void
  clearHistory: () => void
  run: () => Promise<void>
  runWith: (patch: Partial<Selected>) => Promise<void>
  loadMore: () => Promise<void>
  loadMoreTags: () => Promise<void>
  loadMoreExplore: () => Promise<void>
  toggleTheme: () => void
}

export const useStore = create<State>((set, get) => ({
  plugins: [],
  selected: {
    pluginId: null,
    action: 'categories',
    target: '',
    page: '1',
    category: '',
    url: '',
    channel: '',
    fixture: '',
  },
  result: null,
  history: [],
  view: 'json',
  loading: false,
  listItems: [],
  loadingMore: false,
  tagsGroups: [],
  tagsLoadingMore: false,
  exploreSections: [],
  exploreLoadingMore: false,
  exploreError: null,
  theme: 'dark',
  browserMode: 'persistent',
  setBrowserMode: (m) => set({ browserMode: m }),

  loadPlugins: async () => {
    const plugins = await getPlugins()
    set({ plugins, selected: { ...get().selected, pluginId: plugins[0]?.id ?? null } })
  },

  setPlugin: (id) =>
    set((s) => ({
      selected: mergeSelected(s.selected, { pluginId: id, action: 'categories', target: '', category: '', url: '', channel: '' }),
      result: null,
      listItems: [],
      listPagination: undefined,
      listFilters: undefined,
      tagsGroups: [],
      tagsPagination: undefined,
      exploreSections: [],
      explorePagination: undefined,
      exploreError: null,
    })),

  setAction: (a) =>
    set((s) => ({ selected: mergeSelected(s.selected, { action: a }), result: null, listItems: [], listPagination: undefined, listFilters: undefined, tagsGroups: [], tagsPagination: undefined, exploreSections: [], explorePagination: undefined, exploreError: null })),

  patch: (p) => set((s) => ({ selected: mergeSelected(s.selected, p) })),

  setView: (v) => set({ view: v }),

  goBack: () =>
    set((s) => {
      if (s.history.length < 2) return s
      const previous = s.history[s.history.length - 2]
      const list = readListResult(previous.result.data)
      const tags = readTagResult(previous.result.data)
      const explore = readExploreResult(previous.result.data)
      return {
        selected: { ...previous.selected },
        result: previous.result,
        view: previous.view,
        history: s.history.slice(0, -1),
        listItems: list ? list.items : [],
        listPagination: list ? list.pagination : undefined,
        listFilters: list ? list.filters : undefined,
        tagsGroups: tags ? tags.groups : [],
        tagsPagination: tags ? tags.pagination : undefined,
        exploreSections: explore ? explore.sections : [],
        explorePagination: explore ? explore.pagination : undefined,
        exploreError: null,
      }
    }),

  clearHistory: () => set({ history: [] }),

  run: async () => {
    const sel = get().selected
    if (!sel.pluginId) return
    // 一次性模式一次消费（不记忆）；只在 ephemeral 时透传字段（persistent 零回退）
    const mode = get().browserMode
    set({ loading: true })
    const options: { page: string; category: string; url?: string; channel?: string; fixture?: string; settings?: Record<string, string | boolean>; browserMode?: BrowserMode; entry?: PageEntry } = {
      page: sel.page,
      category: sel.category,
    }
    if (mode === 'ephemeral') options.browserMode = 'ephemeral'
    // 页面通道只对 list/search/explore 有意义：tags 索引页不吃 url，detail/reading/play 的 url
    // 由 target 覆盖——Selected.url 在切换动作后常是上一个列表页的残留，不许随手带进七入口对象
    if (sel.url && (sel.action === 'list' || sel.action === 'search' || sel.action === 'explore')) options.url = sel.url
    if (sel.channel) options.channel = sel.channel
    if (sel.fixture) options.fixture = sel.fixture
    // 页面入口上下文：只有点击导航时才有；页面入口的 url 由 runtime 用
    // action 的 target 覆盖，列表侧四入口则由上面的平铺字段合成、这里只补 origin/from
    if (sel.entry) options.entry = sel.entry
    // 注入用户偏好（宿主侧 localStorage → $lib.settings，按 run 注入、只读、不持久）
    const settings = loadPluginSettings(sel.pluginId)
    if (Object.keys(settings).length > 0) options.settings = settings
    try {
      const result = await apiRun({
        pluginId: sel.pluginId,
        action: sel.action,
        target: sel.target || undefined,
        options,
      })
      set((s) => {
        const view = result.ok ? 'preview' : s.view
        const isListLike = sel.action === 'list' || sel.action === 'search'
        const list = isListLike && result.ok ? readListResult(result.data) : null
        const isTags = sel.action === 'tags'
        const tags = isTags && result.ok ? readTagResult(result.data) : null
        const isExplore = sel.action === 'explore'
        const explore = isExplore && result.ok ? readExploreResult(result.data) : null
        return {
          result,
          view,
          // list/search 重置累加器为新页；detail/reading 保留列表项供降级封面等回退
          listItems: list ? list.items : s.listItems,
          listPagination: list ? list.pagination : s.listPagination,
          // 筛选组按「最近一次成功结果」为准：本次结果自声明优先，未声明则保留上一份
          listFilters: list ? list.filters ?? s.listFilters : s.listFilters,
          // tags 重置累加器为首页（分页云逐页追加经 loadMoreTags）
          tagsGroups: tags ? tags.groups : s.tagsGroups,
          tagsPagination: tags ? tags.pagination : s.tagsPagination,
          // explore 首载**整份替换**（不是追加）：换探索页/换插件后必须清掉上一份分区，
          // 否则预览会把两个站点的 feed 叠在一起；legacy 数组无分页概念，pagination 一并清空
          exploreSections: explore ? explore.sections : s.exploreSections,
          explorePagination: explore ? explore.pagination : s.explorePagination,
          exploreError: explore ? null : s.exploreError,
          history: [...s.history, { selected: { ...sel }, result, view }],
        }
      })
      // 列表结果自报重定向：本 URL 不是列表页 → 同栈位替换为目标页。
      // 只跟一跳：目标与当前导航相同（插件自环）时不再追加，避免无限重跑。
      const redirect = result.ok && sel.action === 'list' ? readListResult(result.data)?.redirect : undefined
      if (redirect) {
        const patch = toJumpPatch(redirect)
        const same =
          !patch ||
          (patch.action === sel.action &&
            (patch.target ?? '') === (sel.target ?? '') &&
            (patch.url ?? '') === (sel.url ?? '') &&
            (patch.category ?? '') === (sel.category ?? ''))
        if (patch && !same) await get().runWith(patch)
      }
    } catch (e) {
      const result: RunResponse = { ok: false, error: String(e), durationMs: 0 }
      set((s) => ({
        result,
        history: [...s.history, { selected: { ...sel }, result, view: s.view }],
      }))
    } finally {
      // 一次性武装：ephemeral 管到抓到非挑战内容为止——结果仍是 CHALLENGE 时保持武装
      //（验证窗留着，用户过完验证直接重试，不用重新开窗）；其余情况回 persistent（不记忆）
      if (get().browserMode === 'ephemeral' && get().result?.code !== 'CHALLENGE') set({ browserMode: 'persistent' })
      set({ loading: false })
    }
  },

  runWith: async (patch) => {
    set((s) => ({ selected: mergeSelected(s.selected, patch) }))
    await get().run()
  },

  loadMore: async () => {
    const sel = get().selected
    if (sel.action !== 'list' && sel.action !== 'search') return
    const pg = get().listPagination
    if (!pg || !pg.hasMore || get().loadingMore) return

    const options: { page?: string; category?: string; url?: string; channel?: string; cursor?: string; fixture?: string; settings?: Record<string, string | boolean> } = {}
    if (sel.category) options.category = sel.category
    if (sel.url) options.url = sel.url
    if (sel.channel) options.channel = sel.channel
    if (sel.fixture) options.fixture = sel.fixture
    // 注入用户偏好（宿主侧 localStorage → $lib.settings，按 run 注入、只读、不持久）
    const settings = loadPluginSettings(sel.pluginId!)
    if (Object.keys(settings).length > 0) options.settings = settings
    if (pg.strategy === 'page') {
      options.page = String(pg.page + 1)
    } else {
      // cursor 策略：回传 nextCursor
      options.cursor = pg.nextCursor
      if (sel.page) options.page = sel.page
    }

    set({ loadingMore: true })
    try {
      const result = await apiRun({
        pluginId: sel.pluginId!,
        action: sel.action,
        target: sel.target || undefined,
        options,
      })
      set((s) => {
        const list = result.ok ? readListResult(result.data) : null
        if (!list) {
          // 出错或非列表：仅更新 result（错误展示在结果区，累加器不变）
          return { result }
        }
        return {
          result,
          listItems: [...s.listItems, ...list.items],
          listPagination: list.pagination,
        }
      })
    } catch (e) {
      const result: RunResponse = { ok: false, error: String(e), durationMs: 0 }
      set({ result })
    } finally {
      set({ loadingMore: false })
    }
  },

  loadMoreTags: async () => {
    const sel = get().selected
    if (sel.action !== 'tags') return
    const pg = get().tagsPagination
    if (!pg || !pg.hasMore || get().tagsLoadingMore) return

    const options: { page?: string; category?: string; fixture?: string; settings?: Record<string, string | boolean> } = {}
    if (sel.category) options.category = sel.category
    if (sel.fixture) options.fixture = sel.fixture
    // 注入用户偏好（宿主侧 localStorage → $lib.settings，按 run 注入、只读、不持久）
    const settings = loadPluginSettings(sel.pluginId!)
    if (Object.keys(settings).length > 0) options.settings = settings
    if (pg.strategy === 'page') {
      options.page = String(pg.page + 1)
    } else {
      return
    }

    set({ tagsLoadingMore: true })
    try {
      const result = await apiRun({
        pluginId: sel.pluginId!,
        action: 'tags',
        target: undefined,
        options,
      })
      set((s) => {
        const tags = result.ok ? readTagResult(result.data) : null
        if (!tags) {
          // 出错或非标签：仅更新 result（错误展示在结果区，累加器不变）
          return { result }
        }
        return {
          result,
          tagsGroups: [...s.tagsGroups, ...tags.groups],
          tagsPagination: tags.pagination,
        }
      })
    } catch (e) {
      const result: RunResponse = { ok: false, error: String(e), durationMs: 0 }
      set({ result })
    } finally {
      set({ tagsLoadingMore: false })
    }
  },

  loadMoreExplore: async () => {
    const sel = get().selected
    if (sel.action !== 'explore') return
    const pg = get().explorePagination
    if (!pg || !pg.hasMore || get().exploreLoadingMore) return
    // cursor 策略不做（与 loadMoreTags 同口径）：探索页翻页只经 `entry.page` 往返
    if (pg.strategy !== 'page') return

    const options: { page?: string; url?: string; fixture?: string; settings?: Record<string, string | boolean>; entry?: PageEntry } = {}
    // 探索页标识（如 community_site_a `anime`）必须随行：换页号不能把页面通道丢了
    if (sel.url) options.url = sel.url
    if (sel.fixture) options.fixture = sel.fixture
    // 页面入口上下文：被点对象 + 来源页原样透传，插件据此知道「从哪一页翻过来」
    if (sel.entry) options.entry = sel.entry
    // 注入用户偏好（宿主侧 localStorage → $lib.settings，按 run 注入、只读、不持久）
    const settings = loadPluginSettings(sel.pluginId!)
    if (Object.keys(settings).length > 0) options.settings = settings
    const page = pg.page + 1
    options.page = String(page)

    set({ exploreLoadingMore: true })
    try {
      const result = await apiRun({
        pluginId: sel.pluginId!,
        action: 'explore',
        target: undefined,
        options,
      })
      set((s) => {
        const explore = result.ok ? readExploreResult(result.data) : null
        if (!explore) {
          // 失败或非探索页信封：既有分区不动，错误就地显示在「加载更多」上方（不吞错）
          const message = result.error ?? '探索页加载更多失败：插件未返回可识别的分页信封'
          console.error('探索页加载更多失败:', message)
          return { result, exploreError: message }
        }
        // 空 sections 恒表示到底（community_site_a p422+ 即此形态）：不追加空分区，直接熄灯
        if (explore.sections.length === 0) {
          return {
            result,
            exploreError: null,
            explorePagination: stopExplorePagination(explore.pagination ?? pg, page),
          }
        }
        // 缺 pagination 的信封只能按「空 sections 才到底」收尾，故先假定还有；
        // hasMore:false 才是插件声明的唯一停表信号
        const nextPagination: PaginationMeta = explore.pagination ?? { strategy: 'page', hasMore: true, page }
        return {
          result,
          exploreError: null,
          exploreSections: mergeExploreSections(s.exploreSections, explore.sections, page),
          explorePagination: nextPagination,
        }
      })
    } catch (e) {
      const result: RunResponse = { ok: false, error: String(e), durationMs: 0 }
      console.error('探索页加载更多失败:', e)
      set({ result, exploreError: String(e) })
    } finally {
      set({ exploreLoadingMore: false })
    }
  },

  toggleTheme: () =>
    set((s) => {
      const newTheme = s.theme === 'dark' ? 'light' : 'dark'
      document.documentElement.setAttribute('data-theme', newTheme)
      localStorage.setItem('devconsole-theme', newTheme)
      return { theme: newTheme }
    }),
}))
