import { useStore } from '../store.js'
import type { Action, ExploreFeed, ExploreResult, ExploreSection, ImageTransport, ListItem } from '../types.js'
import { proxyUrl } from '../api/proxy.js'
import LazyImage from './LazyImage.js'
import { getImageEncryption } from './imageEncryption.js'
import { toJumpPatch, withEntry, pageSource, stripClickFields } from './jump.js'
import { CoverBadges, ListTags, normalizeListTags } from './ListItemMeta.js'

function coverSrc(item: ListItem): string | undefined {
  if (!item.coverUrl) return undefined
  return proxyUrl(
    item.coverUrl,
    getImageEncryption(item.metadata),
    item.metadata?.imageTransport as ImageTransport | undefined,
  )
}

/**
 * 探索页预览：双形态归一。
 * - `ExploreFeed`（Array）= legacy 一次性全量，无分页概念，不显示「加载更多」；
 * - `ExploreResult`（Object 含 sections）= 分页信封，逐页追加走 store 累加器
 *   （`exploreSections` + `loadMoreExplore`，与 ListPreview/TagsPreview 同构）。
 * 分区「更多」（`viewMore`）是**跳转**（进专题/列表页），与「加载更多」（留在本页追加）
 * 不是一件事：前者恒定一条独立按钮，后者只在 `pagination.hasMore` 时出现。
 */
export default function ExplorePreview({ data }: { data: ExploreFeed | ExploreResult }) {
  const plugins = useStore((s) => s.plugins)
  const pluginId = useStore((s) => s.selected.pluginId)
  const runWith = useStore((s) => s.runWith)
  const plugin = plugins.find((p) => p.id === pluginId)
  const jumpAction: Action = plugin?.capabilities.detail ? 'detail' : 'reading'
  // 来源页摘要：发现页条目也是 ListItem，被点对象原样回传（origin.kind='list-item'）
  const fromPage = pageSource('explore')
  const storedSections = useStore((s) => s.exploreSections)
  const storedPagination = useStore((s) => s.explorePagination)
  const exploreLoadingMore = useStore((s) => s.exploreLoadingMore)
  const exploreError = useStore((s) => s.exploreError)
  const loadMoreExplore = useStore((s) => s.loadMoreExplore)

  // 累加器优先：翻过多页后 `data` 只是最近一页，只有累加器才是完整 feed；
  // 累加器为空（legacy 全量 / 直接渲染本组件）时回退本次 data。
  const ownSections: ExploreSection[] = Array.isArray(data) ? data : data.sections
  const sections = storedSections.length > 0 ? storedSections : ownSections
  const pagination = storedPagination ?? (Array.isArray(data) ? undefined : data.pagination)

  const renderItem = (item: ListItem) => (
    <button
      key={item.id}
      type="button"
      className="pv-list-item pv-list-item--compact"
      onClick={() =>
        runWith(
          withEntry(toJumpPatch(item.target) ?? { action: jumpAction, target: item.url }, {
            origin: { kind: 'list-item', value: stripClickFields(item) },
            from: fromPage,
          }),
        )
      }
      aria-label={`查看 ${item.title}`}
    >
      {item.coverUrl && (
        <div className="pv-list-item__cover-wrap">
          <LazyImage src={coverSrc(item)!} alt="" className="pv-list-item__cover" />
          <CoverBadges badges={item.badges} />
        </div>
      )}
      <div className="pv-list-item__body">
        <div className="pv-list-item__title">{item.title}</div>
        <ListTags tags={normalizeListTags(item.tags)} onTagTarget={(patch) => runWith(withEntry(patch, { from: fromPage }))} />
      </div>
    </button>
  )

  return (
    <div className="dc-preview-wrap">
      {pagination && (
        <div className="pv-card" style={{ marginBottom: 12 }}>
          {pagination.strategy === 'page' ? `第 ${pagination.page} 页` : '游标分页'} /{' '}
          {pagination.hasMore ? '还有更多' : '已到底'}
        </div>
      )}
      {sections.length === 0 && <div className="pv-empty-hint">无发现页内容</div>}
      {sections.map((section: ExploreSection, i) => {
        // 分区「更多」：无被点对象（不是条目），来源页仍是发现页
        const morePatch = toJumpPatch(section.viewMore)
        const moreNav = morePatch ? withEntry(morePatch, { from: fromPage }) : null
        return (
          <section key={`${section.title}:${i}`} className="pv-explore-section">
            <header className="pv-explore-section__head">
              <h3 className="pv-explore-section__title">{section.title}</h3>
              {moreNav && (
                <button
                  type="button"
                  className="dc-btn dc-btn--ghost pv-explore-section__more"
                  onClick={() => runWith(moreNav)}
                >
                  更多
                </button>
              )}
            </header>
            <div className="pv-explore-section__items">
              {section.items.length === 0 ? (
                <span className="pv-empty-hint">暂无内容</span>
              ) : (
                section.items.map(renderItem)
              )}
            </div>
          </section>
        )
      })}
      {/* 错误就地显示在「加载更多」上方：既有分区不动，用户可直接重试同一页 */}
      {exploreError && (
        <div
          className="pv-explore-error"
          style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8, marginTop: 12 }}
        >
          <span style={{ color: '#e5484d' }}>加载更多失败：{exploreError}</span>
          <button type="button" className="dc-btn dc-btn--ghost" onClick={() => loadMoreExplore()}>
            重试
          </button>
        </div>
      )}
      {pagination?.hasMore && (
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 12 }}>
          <button
            type="button"
            className="dc-btn dc-btn--primary"
            onClick={() => loadMoreExplore()}
            disabled={exploreLoadingMore}
          >
            {exploreLoadingMore ? '加载中…' : '加载更多'}
          </button>
        </div>
      )}
    </div>
  )
}
