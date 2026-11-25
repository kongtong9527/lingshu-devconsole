import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../store.js'
import { run as apiRun } from '../api/client.js'

vi.mock('../api/client.js', () => ({
  getPlugins: vi.fn(),
  run: vi.fn(),
}))

const selected = {
  pluginId: 'p',
  action: 'list' as const,
  target: '',
  page: '1',
  category: '',
  url: '',
  fixture: '',
}

function resetStore() {
  useStore.setState({
    selected,
    result: null,
    history: [],
    view: 'json',
    loading: false,
    listItems: [],
    listPagination: undefined,
    loadingMore: false,
    tagsGroups: [],
    tagsPagination: undefined,
    exploreSections: [],
    explorePagination: undefined,
    exploreLoadingMore: false,
    exploreError: null,
    browserMode: 'persistent',
  })
}

describe('DevConsole 预览历史', () => {
  beforeEach(() => {
    resetStore()
    vi.mocked(apiRun).mockReset()
  })

  it('缓存动作结果并可回退到上一个动作而不重新请求', async () => {
    vi.mocked(apiRun)
      .mockResolvedValueOnce({ ok: true, data: { items: [{ id: '1' }] }, durationMs: 1 })
      .mockResolvedValueOnce({ ok: true, data: { title: '详情' }, durationMs: 2 })

    await useStore.getState().run()
    // list 运行后累加器为本次单页
    expect(useStore.getState().listItems).toEqual([{ id: '1' }])

    useStore.setState({ selected: { ...selected, action: 'detail', target: 'https://example.com/1' } })
    await useStore.getState().run()

    expect(useStore.getState().history).toHaveLength(2)
    expect(useStore.getState().result?.data).toEqual({ title: '详情' })

    useStore.getState().goBack()
    expect(useStore.getState().selected.action).toBe('list')
    expect(useStore.getState().result?.data).toEqual({ items: [{ id: '1' }] })
    // goBack 恢复 list 累加器为该次运行的条目
    expect(useStore.getState().listItems).toEqual([{ id: '1' }])
    expect(useStore.getState().history).toHaveLength(1)
    expect(apiRun).toHaveBeenCalledTimes(2)
  })

  it('可手动清除历史缓存但保留当前结果', async () => {
    vi.mocked(apiRun).mockResolvedValue({ ok: true, data: { items: [] }, durationMs: 1 })
    await useStore.getState().run()

    useStore.getState().clearHistory()
    expect(useStore.getState().history).toEqual([])
    expect(useStore.getState().result?.ok).toBe(true)
  })
})

describe('DevConsole 列表加载更多（分页器）', () => {
  beforeEach(() => {
    resetStore()
    vi.mocked(apiRun).mockReset()
  })

  it('page 策略：点加载更多追加下一页并推进 page', async () => {
    vi.mocked(apiRun)
      // 首次 list：第 1 页，hasMore
      .mockResolvedValueOnce({
        ok: true,
        data: { items: [{ id: 'a' }], pagination: { strategy: 'page', hasMore: true, page: 1 } },
        durationMs: 1,
      })
      // 加载更多：第 2 页，无更多
      .mockResolvedValueOnce({
        ok: true,
        data: { items: [{ id: 'b' }], pagination: { strategy: 'page', hasMore: false, page: 2 } },
        durationMs: 1,
      })

    await useStore.getState().run()
    expect(useStore.getState().listItems).toEqual([{ id: 'a' }])
    expect(useStore.getState().listPagination?.hasMore).toBe(true)

    await useStore.getState().loadMore()
    // 追加而非替换
    expect(useStore.getState().listItems).toEqual([{ id: 'a' }, { id: 'b' }])
    expect(useStore.getState().listPagination?.hasMore).toBe(false)
    // 第二次请求推进到 page=2，不传 cursor
    const secondCall = vi.mocked(apiRun).mock.calls[1][0]
    expect(secondCall.options?.page).toBe('2')
    expect(secondCall.options?.cursor).toBeUndefined()
  })

  it('cursor 策略：点加载更多回传 nextCursor', async () => {
    vi.mocked(apiRun)
      .mockResolvedValueOnce({
        ok: true,
        data: { items: [{ id: 'a' }], pagination: { strategy: 'cursor', hasMore: true, nextCursor: 'tok-x' } },
        durationMs: 1,
      })
      .mockResolvedValueOnce({
        ok: true,
        data: { items: [{ id: 'b' }], pagination: { strategy: 'cursor', hasMore: false, nextCursor: 'tok-y' } },
        durationMs: 1,
      })

    await useStore.getState().run()
    await useStore.getState().loadMore()
    expect(useStore.getState().listItems).toEqual([{ id: 'a' }, { id: 'b' }])
    const secondCall = vi.mocked(apiRun).mock.calls[1][0]
    expect(secondCall.options?.cursor).toBe('tok-x')
  })

  it('hasMore 为 false 时不发起加载更多请求', async () => {
    vi.mocked(apiRun).mockResolvedValueOnce({
      ok: true,
      data: { items: [{ id: 'a' }], pagination: { strategy: 'page', hasMore: false, page: 1 } },
      durationMs: 1,
    })
    await useStore.getState().run()
    await useStore.getState().loadMore()
    expect(apiRun).toHaveBeenCalledTimes(1)
  })

  it('无分页元数据时不发起加载更多请求', async () => {
    vi.mocked(apiRun).mockResolvedValueOnce({
      ok: true,
      data: { items: [{ id: 'a' }] },
      durationMs: 1,
    })
    await useStore.getState().run()
    await useStore.getState().loadMore()
    expect(apiRun).toHaveBeenCalledTimes(1)
  })

  it('非列表动作调用 loadMore 不生效', async () => {
    useStore.setState({ selected: { ...selected, action: 'detail', target: 'http://x' } })
    await useStore.getState().loadMore()
    expect(apiRun).not.toHaveBeenCalled()
  })
})

describe('DevConsole 页面通道 url 透传', () => {
  beforeEach(() => {
    resetStore()
    vi.mocked(apiRun).mockReset()
  })

  it('run() 把 Selected.url 透传给 API options.url', async () => {
    const url = 'http://x/moviesets/chengrendongman'
    vi.mocked(apiRun).mockResolvedValueOnce({
      ok: true,
      data: { items: [{ id: 'a' }] },
      durationMs: 1,
    })

    useStore.setState({ selected: { ...selected, action: 'list', url } })
    await useStore.getState().run()

    const call = vi.mocked(apiRun).mock.calls[0][0]
    expect(call.options?.url).toBe(url)
  })

  it('loadMore() 对页面通道列表同样透传 url 与下一页 page', async () => {
    const url = 'http://x/moviesets/chengrendongman/2'
    vi.mocked(apiRun)
      .mockResolvedValueOnce({
        ok: true,
        data: { items: [{ id: 'a' }], pagination: { strategy: 'page', hasMore: true, page: 1 } },
        durationMs: 1,
      })
      .mockResolvedValueOnce({
        ok: true,
        data: { items: [{ id: 'b' }], pagination: { strategy: 'page', hasMore: false, page: 2 } },
        durationMs: 1,
      })

    useStore.setState({ selected: { ...selected, action: 'list', url } })
    await useStore.getState().run()
    await useStore.getState().loadMore()

    const secondCall = vi.mocked(apiRun).mock.calls[1][0]
    expect(secondCall.options?.url).toBe(url)
    expect(secondCall.options?.page).toBe('2')
  })
})

describe('DevConsole 一次性浏览器通道（武装到非挑战为止）', () => {
  beforeEach(() => {
    resetStore()
    useStore.setState({ browserMode: 'persistent' })
    vi.mocked(apiRun).mockReset()
  })

  it('缺省 persistent：run() 不传 browserMode 字段（零回归）', async () => {
    vi.mocked(apiRun).mockResolvedValueOnce({ ok: true, data: { items: [] }, durationMs: 1 })
    await useStore.getState().run()
    const call = vi.mocked(apiRun).mock.calls[0][0]
    expect(call.options?.browserMode).toBeUndefined()
    expect(useStore.getState().browserMode).toBe('persistent')
  })

  it('ephemeral：抓到内容后自动回 persistent', async () => {
    vi.mocked(apiRun).mockResolvedValue({ ok: true, data: { items: [] }, durationMs: 1 })
    useStore.getState().setBrowserMode('ephemeral')
    await useStore.getState().run()
    const first = vi.mocked(apiRun).mock.calls[0][0]
    expect(first.options?.browserMode).toBe('ephemeral')
    expect(useStore.getState().browserMode).toBe('persistent')
    await useStore.getState().run()
    const second = vi.mocked(apiRun).mock.calls[1][0]
    expect(second.options?.browserMode).toBeUndefined()
  })

  it('ephemeral：结果仍是 CHALLENGE 时保持武装（验证窗留着，直接重试）', async () => {
    vi.mocked(apiRun)
      .mockResolvedValueOnce({ ok: false, error: '拦截', code: 'CHALLENGE', url: 'https://x.example/', durationMs: 1 })
      .mockResolvedValueOnce({ ok: true, data: { items: [] }, durationMs: 1 })
    useStore.getState().setBrowserMode('ephemeral')
    await useStore.getState().run()
    // 仍是挑战：武装保留
    expect(useStore.getState().browserMode).toBe('ephemeral')
    await useStore.getState().run()
    const second = vi.mocked(apiRun).mock.calls[1][0]
    expect(second.options?.browserMode).toBe('ephemeral')
    // 抓到内容：解除武装
    expect(useStore.getState().browserMode).toBe('persistent')
  })
})

describe('DevConsole 插件设置透传', () => {
  beforeEach(() => {
    resetStore()
    vi.mocked(apiRun).mockReset()
    localStorage.clear()
  })

  it('run() 把 localStorage 中的插件设置注入 options.settings', async () => {
    localStorage.setItem('devconsole-settings:p', JSON.stringify({ apiLine: '2', hd: true }))
    vi.mocked(apiRun).mockResolvedValueOnce({ ok: true, data: { items: [] }, durationMs: 1 })

    await useStore.getState().run()

    const call = vi.mocked(apiRun).mock.calls[0][0]
    expect(call.options?.settings).toEqual({ apiLine: '2', hd: true })
  })

  it('无设置值时不传 settings 字段', async () => {
    vi.mocked(apiRun).mockResolvedValueOnce({ ok: true, data: { items: [] }, durationMs: 1 })

    await useStore.getState().run()

    const call = vi.mocked(apiRun).mock.calls[0][0]
    expect(call.options?.settings).toBeUndefined()
  })

  it('loadMore 同样透传当前插件设置', async () => {
    localStorage.setItem('devconsole-settings:p', JSON.stringify({ apiLine: '3' }))
    vi.mocked(apiRun)
      .mockResolvedValueOnce({
        ok: true,
        data: { items: [{ id: 'a' }], pagination: { strategy: 'page', hasMore: true, page: 1 } },
        durationMs: 1,
      })
      .mockResolvedValueOnce({
        ok: true,
        data: { items: [{ id: 'b' }], pagination: { strategy: 'page', hasMore: false, page: 2 } },
        durationMs: 1,
      })

    await useStore.getState().run()
    await useStore.getState().loadMore()

    const secondCall = vi.mocked(apiRun).mock.calls[1][0]
    expect(secondCall.options?.settings).toEqual({ apiLine: '3' })
  })
})

describe('DevConsole 页面入口上下文', () => {
  beforeEach(() => {
    resetStore()
    vi.mocked(apiRun).mockReset()
  })

  it('run() 把 Selected.entry 透传给 API options.entry', async () => {
    vi.mocked(apiRun).mockResolvedValueOnce({ ok: true, data: { title: '详情' }, durationMs: 1 })
    const entry = {
      url: 'http://x/detail/1',
      origin: { kind: 'list-item' as const, value: { id: '1', title: '条目', url: 'http://x/detail/1' } },
      from: { kind: 'list' as const },
    }
    useStore.setState({ selected: { ...selected, action: 'detail', target: 'http://x/detail/1', entry } })

    await useStore.getState().run()

    const call = vi.mocked(apiRun).mock.calls[0][0]
    expect(call.options?.entry).toEqual(entry)
  })

  it('无上下文时不传 entry 字段（深链/手填 URL 的降级路径）', async () => {
    vi.mocked(apiRun).mockResolvedValueOnce({ ok: true, data: { title: '详情' }, durationMs: 1 })
    useStore.setState({ selected: { ...selected, action: 'detail', target: 'http://x/detail/1' } })

    await useStore.getState().run()

    const call = vi.mocked(apiRun).mock.calls[0][0]
    expect(call.options?.entry).toBeUndefined()
  })

  it('patch/setAction 清空 entry：手动改目标后不得复用上一次点击的上下文', () => {
    const entry = { url: 'http://x/detail/1', from: { kind: 'list' as const } }
    useStore.setState({ selected: { ...selected, action: 'detail', target: 'http://x/detail/1', entry } })

    useStore.getState().patch({ target: 'http://x/detail/2' })
    expect(useStore.getState().selected.entry).toBeUndefined()

    useStore.setState({ selected: { ...selected, entry } })
    useStore.getState().setAction('reading')
    expect(useStore.getState().selected.entry).toBeUndefined()
  })

  it('runWith 不带 entry 的导航清空旧上下文，带 entry 的导航整份替换', async () => {
    vi.mocked(apiRun).mockResolvedValue({ ok: true, data: { items: [] }, durationMs: 1 })
    const first = { url: 'http://x/detail/1', from: { kind: 'list' as const } }
    useStore.setState({ selected: { ...selected, action: 'detail', target: 'http://x/detail/1', entry: first } })

    // 切列表：没带 entry → 清空
    await useStore.getState().runWith({ action: 'list', url: 'http://x/list' })
    expect(useStore.getState().selected.entry).toBeUndefined()

    // 再进详情：带 entry → 整份替换（不是与旧值合并）
    const second = { url: 'http://x/detail/2', from: { kind: 'list' as const } }
    await useStore.getState().runWith({ action: 'detail', target: 'http://x/detail/2', entry: second })
    expect(useStore.getState().selected.entry).toEqual(second)
  })
})

describe('DevConsole 七入口统一', () => {
  beforeEach(() => {
    resetStore()
    vi.mocked(apiRun).mockReset()
  })

  it('list 动作同样透传 Selected.entry（URL 型点击的被点对象 + 来源页）', async () => {
    vi.mocked(apiRun).mockResolvedValueOnce({ ok: true, data: { items: [] }, durationMs: 1 })
    const entry = {
      origin: { kind: 'list-item' as const, value: { id: '1', title: '合集', url: 'http://x/collection/1' } },
      from: { kind: 'list' as const },
    }
    useStore.setState({
      selected: { ...selected, action: 'list', url: 'http://x/collection/1', entry },
    })

    await useStore.getState().run()

    const call = vi.mocked(apiRun).mock.calls[0][0]
    expect(call.options?.entry).toEqual(entry)
    expect(call.options?.url).toBe('http://x/collection/1')
  })

  it('tags 动作不带页面通道：Selected.url 是上一个列表页的残留，禁随入口对象下传', async () => {
    vi.mocked(apiRun).mockResolvedValueOnce({ ok: true, data: { groups: [] }, durationMs: 1 })
    useStore.setState({
      // 从列表页切到标签索引：url 仍是列表页地址（RunBar 对 tags 不显示 url 输入框，用户清不掉）
      selected: {
        ...selected,
        action: 'tags',
        url: 'http://x/list/old',
        category: 'type=album',
        entry: { from: { kind: 'tags' as const } },
      },
    })

    await useStore.getState().run()

    const call = vi.mocked(apiRun).mock.calls[0][0]
    expect(call.options?.url).toBeUndefined()
    expect(call.options?.category).toBe('type=album')
    expect(call.options?.entry).toEqual({ from: { kind: 'tags' } })
  })

  it('explore 动作的 url（探索页标识）照旧透传', async () => {
    vi.mocked(apiRun).mockResolvedValueOnce({ ok: true, data: [], durationMs: 1 })
    useStore.setState({ selected: { ...selected, action: 'explore', url: 'home' } })

    await useStore.getState().run()

    const call = vi.mocked(apiRun).mock.calls[0][0]
    expect(call.options?.url).toBe('home')
  })
})

describe('DevConsole 探索页分页', () => {
  beforeEach(() => {
    resetStore()
    vi.mocked(apiRun).mockReset()
  })

  it('首载 legacy 数组形态：sections 写入累加器且不带分页', async () => {
    vi.mocked(apiRun).mockResolvedValueOnce({
      ok: true,
      data: [{ title: '最新上架', items: [{ id: 'a' }] }],
      durationMs: 1,
    })
    useStore.setState({ selected: { ...selected, action: 'explore', url: 'anime' } })

    await useStore.getState().run()

    expect(useStore.getState().exploreSections).toEqual([{ title: '最新上架', items: [{ id: 'a' }] }])
    // legacy 全量没有分页概念：上一轮/上一插件的 pagination 必须清掉，否则会冒出「加载更多」
    expect(useStore.getState().explorePagination).toBeUndefined()
  })

  it('首载信封形态：sections 与 pagination 一并写入', async () => {
    vi.mocked(apiRun).mockResolvedValueOnce({
      ok: true,
      data: {
        sections: [
          { title: '最新上架', items: [{ id: 'a' }] },
          { title: '专题A', items: [{ id: 'b' }] },
        ],
        pagination: { strategy: 'page', hasMore: true, page: 1 },
      },
      durationMs: 1,
    })
    useStore.setState({ selected: { ...selected, action: 'explore', url: 'anime' } })

    await useStore.getState().run()

    expect(useStore.getState().exploreSections.map((s) => s.title)).toEqual(['最新上架', '专题A'])
    expect(useStore.getState().explorePagination).toEqual({ strategy: 'page', hasMore: true, page: 1 })
  })

  it('loadMoreExplore：推进页码、追加分区、同名分区补「第N页」后缀', async () => {
    vi.mocked(apiRun)
      .mockResolvedValueOnce({
        ok: true,
        data: {
          sections: [
            { title: '最新上架', items: [{ id: 'a1' }] },
            { title: '专题A', items: [{ id: 'a2' }] },
          ],
          pagination: { strategy: 'page', hasMore: true, page: 1 },
        },
        durationMs: 1,
      })
      // p2 会把「最新上架」原样再回一遍（站方只回扁平流，分区头不重复）
      .mockResolvedValueOnce({
        ok: true,
        data: {
          sections: [{ title: '最新上架', items: [{ id: 'b1' }] }],
          pagination: { strategy: 'page', hasMore: false, page: 2 },
        },
        durationMs: 1,
      })
    const entry = { url: 'anime', from: { kind: 'explore' as const } }
    useStore.setState({ selected: { ...selected, action: 'explore', url: 'anime', entry } })

    await useStore.getState().run()
    await useStore.getState().loadMoreExplore()

    const state = useStore.getState()
    expect(state.exploreSections.map((s) => s.title)).toEqual(['最新上架', '专题A', '最新上架 · 第2页'])
    expect(state.exploreSections[2].items).toEqual([{ id: 'b1' }])
    expect(state.explorePagination?.hasMore).toBe(false)
    expect(state.exploreError).toBeNull()

    // 第二页请求：page 推进到 2，探索页标识与入口上下文（origin/from）原样透传
    const secondCall = vi.mocked(apiRun).mock.calls[1][0]
    expect(secondCall.action).toBe('explore')
    expect(secondCall.options?.page).toBe('2')
    expect(secondCall.options?.url).toBe('anime')
    expect(secondCall.options?.entry).toEqual(entry)
  })

  it('空 sections 回包：不追加分区并把分页收成终态', async () => {
    vi.mocked(apiRun)
      .mockResolvedValueOnce({
        ok: true,
        data: {
          sections: [{ title: '最新上架', items: [{ id: 'a' }] }],
          pagination: { strategy: 'page', hasMore: true, page: 1 },
        },
        durationMs: 1,
      })
      // 站方末页之后的信号 = 空数组（community_site_a p422+ 实测：HTTP 200/code 200，无 total）
      .mockResolvedValueOnce({ ok: true, data: { sections: [] }, durationMs: 1 })
    useStore.setState({ selected: { ...selected, action: 'explore', url: 'anime' } })

    await useStore.getState().run()
    await useStore.getState().loadMoreExplore()

    const state = useStore.getState()
    expect(state.exploreSections).toHaveLength(1)
    expect(state.explorePagination).toEqual({ strategy: 'page', hasMore: false, page: 2 })
    expect(state.exploreError).toBeNull()
  })

  it('加载更多失败：exploreError 有值、既有分区不动且不吞错', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(apiRun)
      .mockResolvedValueOnce({
        ok: true,
        data: {
          sections: [{ title: '最新上架', items: [{ id: 'a' }] }],
          pagination: { strategy: 'page', hasMore: true, page: 1 },
        },
        durationMs: 1,
      })
      .mockResolvedValueOnce({ ok: false, error: '接口 502', durationMs: 1 })
    useStore.setState({ selected: { ...selected, action: 'explore', url: 'anime' } })

    await useStore.getState().run()
    await useStore.getState().loadMoreExplore()

    const state = useStore.getState()
    expect(state.exploreError).toBe('接口 502')
    // 失败不清空已有内容：用户还能继续看已加载的分区
    expect(state.exploreSections.map((s) => s.title)).toEqual(['最新上架'])
    // 分页态保持可重试（hasMore 仍为 true 才会渲染「加载更多/重试」）
    expect(state.explorePagination?.hasMore).toBe(true)
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })
})

describe('列表结果重定向', () => {
  beforeEach(() => {
    resetStore()
    vi.mocked(apiRun).mockReset()
  })

  it('list 首载自报 redirect 时同栈位替换并重跑目标动作', async () => {
    vi.mocked(apiRun)
      .mockResolvedValueOnce({
        ok: true,
        data: {
          items: [{ id: 'leaf', title: '单期', url: 'https://x/leaf' }],
          redirect: { action: 'detail', url: 'https://x/leaf' },
        },
        durationMs: 1,
      })
      .mockResolvedValueOnce({ ok: true, data: { title: '单期' }, durationMs: 2 })

    useStore.setState({ selected: { ...selected, url: 'https://x/leaf' } })
    await useStore.getState().run()

    expect(apiRun).toHaveBeenCalledTimes(2)
    expect(vi.mocked(apiRun).mock.calls[1]?.[0]).toMatchObject({
      action: 'detail',
      target: 'https://x/leaf',
    })
    expect(useStore.getState().selected.action).toBe('detail')
  })

  it('redirect 指回当前列表（自环）时不追加请求', async () => {
    vi.mocked(apiRun).mockResolvedValueOnce({
      ok: true,
      data: { items: [], redirect: { action: 'list', url: 'https://x/leaf', category: '' } },
      durationMs: 1,
    })

    useStore.setState({ selected: { ...selected, url: 'https://x/leaf' } })
    await useStore.getState().run()

    expect(apiRun).toHaveBeenCalledTimes(1)
  })
})
