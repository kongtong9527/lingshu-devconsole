import type { ArticleDetail, ImageTransport, PageSource } from '../types.js'
import type { BlockClickHandlers } from './BlockRenderer.js'
import BlockRenderer from './BlockRenderer.js'
import LazyImage from './LazyImage.js'
import { proxyUrl } from '../api/proxy.js'
import { getImageEncryption } from './imageEncryption.js'

export default function ArticlePreview({
  data,
  onJumpJson,
  onChapterClick,
  onTagClick,
  onDetailClick,
  onLinkClick,
  onViewMoreClick,
  fallbackCoverUrl,
  pluginId,
  from,
}: BlockClickHandlers & {
  data: ArticleDetail
  onJumpJson: () => void
  fallbackCoverUrl?: string
  pluginId?: string | null
  /**
   * 详情页自身作为来源页摘要：图片/章节等块内点击由 BlockRenderer 组入口对象，
   * 懒播放（video/episodes 块）不切预览，来源页信息只能由上层透传下来。
   */
  from?: PageSource
}) {
  const meta = [data.author, data.sourceName].filter(Boolean).join(' · ')
  const imageEncryption = getImageEncryption(data.metadata)
  const imageTransport = data.metadata?.imageTransport as ImageTransport | undefined
  const displayCoverUrl = data.coverUrl || fallbackCoverUrl
  return (
    <div className="dc-preview-wrap">
      <article className="pv-article">
        <h1 className="pv-article__title">{data.title}</h1>
        {meta && <div className="pv-article__meta">{meta}</div>}
        {displayCoverUrl && (
          <LazyImage
            src={proxyUrl(displayCoverUrl, imageEncryption, imageTransport)}
            alt=""
            className="pv-article__cover"
          />
        )}
        {data.blocks.map((b, i) => (
          <BlockRenderer
            key={i}
            block={b}
            onJumpJson={onJumpJson}
            onChapterClick={onChapterClick}
            onTagClick={onTagClick}
            onDetailClick={onDetailClick}
            onLinkClick={onLinkClick}
            onViewMoreClick={onViewMoreClick}
            imageEncryption={imageEncryption}
            imageTransport={imageTransport}
            pluginId={pluginId}
            from={from}
          />
        ))}
      </article>
    </div>
  )
}
