import { useEffect, useState } from 'react'
import type {
  ArticleDetail,
  ChapterItem,
  ContentBlock,
  CoverBadge,
  CoverBadges,
  ImageEncryption,
  ImageTransport,
  PageSource,
} from '../types.js'
import { run as apiRun } from '../api/client.js'
import { pageEntry } from './jump.js'
import { proxyUrl } from '../api/proxy.js'
import { formatText, colorOf } from './CardPreview.js'
import LazyImage from './LazyImage.js'

type ChapterBlockData = Extract<ContentBlock, { type: 'chapter' }>

/**
 * 章节块（含 2026-11 新增能力）：封面四角角标 + 标题下子标题 + 章节目录「加载下一页」。
 * 与 iOS `DetailView` 同语义：点下一页 → 以 `next.url` 调 `fetchDetail`，
 * 只追加返回详情里的 chapter 块内容（按条目 url 去重），并采用最后一个块的新 `next`。
 */
export default function ChapterBlock({
  block,
  onChapterClick,
  pluginId,
  imageEncryption,
  imageTransport,
  from,
}: {
  block: ChapterBlockData
  onChapterClick?: (chapter: ChapterItem) => void
  pluginId: string | null
  imageEncryption?: ImageEncryption
  imageTransport?: ImageTransport
  from?: PageSource
}) {
  const [moreItems, setMoreItems] = useState<ChapterItem[]>([])
  const [next, setNext] = useState(block.next)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 块本体变了（重新 run detail / 换页）= 上一轮的分页追加态作废。
  useEffect(() => {
    setMoreItems([])
    setNext(block.next)
    setLoading(false)
    setError(null)
  }, [block])

  const items = moreItems.length ? [...block.content, ...moreItems] : block.content
  const hasCover = items.some((c) => !!c.coverUrl)

  async function loadMore() {
    if (!next || loading || !pluginId) return
    setLoading(true)
    setError(null)
    try {
      const res = await apiRun({
        pluginId,
        action: 'detail',
        target: next.url,
        options: { entry: pageEntry(next.url, undefined, from) },
      })
      if (!res.ok || !res.data) throw new Error(res.error || '下一页加载失败')
      const page = res.data as ArticleDetail
      const blocks = page.blocks.filter((b): b is ChapterBlockData => b.type === 'chapter')
      const additions = blocks.flatMap((b) => b.content)
      const nextPage = blocks.length ? blocks[blocks.length - 1].next : undefined

      const seen = new Set(items.map((c) => c.url))
      const fresh = additions.filter((c) => (seen.has(c.url) ? false : (seen.add(c.url), true)))
      setMoreItems((prev) => [...prev, ...fresh])
      // 下一页仍指回本页 = 插件没有推进，收掉按钮防止无限重复请求。
      setNext(nextPage?.url === next.url ? undefined : nextPage)
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    } finally {
      setLoading(false)
    }
  }

  const row = (c: ChapterItem) => {
    const title = c.title || (c as { name?: string }).name || ''
    const subtitle = c.subtitle?.trim()
    const control = onChapterClick ? (
      <button type="button" className="pv-chapter-btn" onClick={() => onChapterClick(c)}>
        {title}
      </button>
    ) : (
      <a className="pv-chapter-link" href={c.url} target="_blank" rel="noreferrer">
        {title}
      </a>
    )
    return (
      <li key={c.url} className={hasCover ? 'pv-chapter-row' : undefined}>
        {hasCover &&
          (c.coverUrl ? (
            <span className="pv-chapter-thumb-wrap">
              <LazyImage
                src={proxyUrl(c.coverUrl, imageEncryption, imageTransport)}
                alt={title}
                className="pv-chapter-thumb"
              />
              <ChapterBadges badges={c.badges} />
            </span>
          ) : (
            <span className="pv-chapter-thumb is-empty" aria-hidden="true" />
          ))}
        <span className="pv-chapter-text">
          {control}
          {subtitle && <span className="pv-chapter-subtitle">{subtitle}</span>}
        </span>
      </li>
    )
  }

  return (
    <>
      <ul className={hasCover ? 'pv-chapter-list has-cover' : 'pv-chapter-list'}>
        {items.map(row)}
      </ul>
      {next && (
        <div className="pv-chapter-more">
          <button type="button" className="pv-chapter-more__btn" disabled={loading} onClick={loadMore}>
            {loading ? '加载中…' : error ? '加载失败 · 重试' : next.label || '加载下一页'}
          </button>
          {error && <span className="pv-chapter-more__error">{error}</span>}
        </div>
      )}
    </>
  )
}

/** 封面四角角标（纯展示）：与 iOS CoverBadgesOverlay 同语义，只压图不可点。 */
function ChapterBadges({ badges }: { badges?: CoverBadges }) {
  if (!badges) return null
  const slots: Array<['topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight', CoverBadge | undefined]> = [
    ['topLeft', badges.topLeft],
    ['topRight', badges.topRight],
    ['bottomLeft', badges.bottomLeft],
    ['bottomRight', badges.bottomRight],
  ]
  const visible = slots
    .map(([pos, badge]) => ({ pos, label: badgeText(badge), color: badgeColor(badge) }))
    .filter((b) => b.label)
  if (!visible.length) return null
  return (
    <>
      {visible.map((b) => (
        <span
          key={b.pos}
          className={`pv-chapter-badge pv-chapter-badge--${b.pos}`}
          style={b.color ? { background: b.color } : undefined}
        >
          {b.label}
        </span>
      ))}
    </>
  )
}

function badgeText(badge?: CoverBadge): string {
  if (!badge) return ''
  if (typeof badge === 'string') return badge.trim()
  const text = badge.text
  if (typeof text === 'string') return text.trim()
  return formatText(text).trim()
}

function badgeColor(badge?: CoverBadge): string | undefined {
  if (!badge || typeof badge === 'string') return undefined
  const color = colorOf(badge.backgroundColor)
  if (!color) return undefined
  const opacity = typeof badge.opacity === 'number' ? Math.max(0, Math.min(1, badge.opacity)) : 1
  return opacity < 1 ? `color-mix(in srgb, ${color} ${Math.round(opacity * 100)}%, transparent)` : color
}
