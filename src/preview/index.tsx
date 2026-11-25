import { useStore, type Selected } from '../store.js'
import type { ArticleDetail, ReadingPage, CategoryGroup, ExploreFeed, ExploreResult, Listing, PageJumpTarget, PlayUrlResult, TagIndex, TagResult, ClickOrigin, ChapterItem, JumpItem } from '../types.js'
import { toJumpPatch, withEntry, pageEntry, pageSource, stripClickFields } from './jump.js'
export { toJumpPatch } from './jump.js'
import ArticlePreview from './ArticlePreview.js'
import type { LinkBlock, RecommendationsBlock } from './BlockRenderer.js'
import ReadingPagePreview from './ReadingPagePreview.js'
import ListPreview from './ListPreview.js'
import CategoriesPreview from './CategoriesPreview.js'
import ListingsPreview from './ListingsPreview.js'
import ExplorePreview from './ExplorePreview.js'
import TagsPreview from './TagsPreview.js'
import VideoPlayer from './VideoPlayer.js'

/** 提取 URL 的 query string（不含 `?`），用于把标签链接还原为 fetchList 的 category */
function extractQuery(url: string): string {
  const qIdx = url.indexOf('?')
  if (qIdx < 0) return ''
  const tail = url.slice(qIdx + 1)
  const hashIdx = tail.indexOf('#')
  return hashIdx >= 0 ? tail.slice(0, hashIdx) : tail
}

export default function PreviewDispatcher() {
  const action = useStore((s) => s.selected.action)
  const result = useStore((s) => s.result)
  const setView = useStore((s) => s.setView)
  const runWith = useStore((s) => s.runWith)
  const plugins = useStore((s) => s.plugins)
  const pluginId = useStore((s) => s.selected.pluginId)
  const listItems = useStore((s) => s.listItems)
  const selectedTarget = useStore((s) => s.selected.target)
  if (!result?.ok || result.data == null) return null
  const jump = () => setView('json')

  let content
  switch (action) {
    case 'detail': {
      const plugin = plugins.find((p) => p.id === pluginId)
      const detail = result.data as ArticleDetail
      const fromDetail = pageSource('detail', selectedTarget, detail.title)
      /**
       * 详情内点击的统一出口：按被点对象类型组 `origin`、来源页恒为本详情页，
       * 交 store 随 Selected.entry 透传进插件入口方法——七个入口都吃对象，命中
       * list/search（如标签跳列表）时同样带 `origin`/`from`（URL/筛选由 runtime 合成）。
       */
      const navigate = (
        origin: ClickOrigin,
        target: PageJumpTarget | undefined,
        fallback: Partial<Selected>,
      ) => runWith(withEntry(toJumpPatch(target) ?? fallback, { origin, from: fromDetail }))

      // 章节点击：被点对象 = 章节（origin.kind='chapter'）；插件不支持 reading 时渲染为外链
      const onChapterClick = plugin?.capabilities.reading
        ? (chapter: ChapterItem) =>
            navigate(
              { kind: 'chapter', value: stripClickFields(chapter) },
              chapter.target,
              { action: 'reading', target: chapter.url },
            )
        : undefined
      // 推荐行点击（target 优先，否则回退 url）：被点对象 = 该行（origin.kind='row'）
      const onDetailClick = (item: JumpItem) =>
        navigate(
          { kind: 'row', value: stripClickFields(item) },
          item.target,
          { action: 'detail', target: item.url },
        )
      // 标签行点击（tags / tagGroups）：被点对象 = 该行（origin.kind='row'）；
      // 无 target 时按旧约定回退为 url 的 query 作分类跳列表
      const onTagClick = (item: JumpItem) =>
        navigate(
          { kind: 'row', value: stripClickFields(item) },
          item.target,
          { action: 'list', category: extractQuery(item.url), target: '', page: '1' },
        )
      // link 块点击（仅带 target 时）：被点对象 = 该块（origin.kind='block'）
      const onLinkClick = (block: LinkBlock) =>
        navigate(
          { kind: 'block', value: stripClickFields(block) },
          block.target,
          { action: 'detail', target: block.url },
        )
      // 推荐块级「更多」：被点对象 = 该 recommendations 块（origin.kind='block'），
      // 去向由 block.viewMore 决定；动作缺省同 detail 页
      const onViewMoreClick = (block: RecommendationsBlock) =>
        navigate(
          { kind: 'block', value: stripClickFields(block) },
          block.viewMore,
          { action: plugin?.capabilities.detail ? 'detail' : 'reading', target: '' },
        )
      const listItem = listItems.find((item) => item.url === selectedTarget)
      const fallbackCoverUrl = listItem?.coverUrl
      content = (
        <ArticlePreview
          data={detail}
          onJumpJson={jump}
          onChapterClick={onChapterClick}
          onTagClick={onTagClick}
          onDetailClick={onDetailClick}
          onLinkClick={onLinkClick}
          onViewMoreClick={onViewMoreClick}
          fallbackCoverUrl={fallbackCoverUrl}
          pluginId={pluginId}
          from={fromDetail}
        />
      )
      break
    }
    case 'play': {
      // 从 RunBar 直接跑 play 动作时（调试用）：结果即 PlayUrlResult，就地用播放器预览
      const playResult = result.data as PlayUrlResult
      content = playResult && typeof playResult.url === 'string' ? (
        <div className="pv-playresult">
          <VideoPlayer
            src={playResult.url}
            poster={playResult.poster}
            referer={playResult.referer}
          />
          <pre className="pv-playresult__json">{JSON.stringify(playResult, null, 2)}</pre>
        </div>
      ) : (
        <div className="pv-empty-hint">play 动作未返回可播放地址</div>
      )
      break
    }
    case 'reading': {
      const page = result.data as ReadingPage
      // 阅读页前后章：不分页跳新渠道，来源页就是当前阅读页本身。
      // 没有「被点对象」可言（前后章只给了 URL），故只带 from、不带 origin。
      const fromReading = pageSource('reading', selectedTarget, page.title)
      const goReading = (url: string) =>
        runWith({ action: 'reading', target: url, entry: pageEntry(url, undefined, fromReading) })
      content = (
        <ReadingPagePreview
          data={page}
          onPrev={page.prevUrl ? () => goReading(page.prevUrl!) : undefined}
          onNext={page.nextUrl ? () => goReading(page.nextUrl!) : undefined}
        />
      )
      break
    }
    case 'list':
    case 'search':
      content = <ListPreview />
      break
    case 'categories':
      content = <CategoriesPreview data={result.data as CategoryGroup[]} />
      break
    case 'listings':
      content = <ListingsPreview data={result.data as Listing[]} />
      break
    case 'explore':
      // 双形态：legacy 裸数组或分页信封，由 ExplorePreview 自己归一
      content = <ExplorePreview data={result.data as ExploreFeed | ExploreResult} />
      break
    case 'tags':
      content = <TagsPreview data={result.data as TagIndex | TagResult} />
      break
    default:
      content = <div className="pv-empty-hint">该动作的预览渲染器尚未接入（{action}）</div>
  }

  return <div className="dc-preview-viewport">{content}</div>
}
