# DevConsole 开发准则

DevConsole 是灵枢的可视化调试台（React + Fastify）。本文件只留宿主侧红线（禁止/必须 + 症状），全文进 `devconsole/docs/`（分层与预算见内部设计记录）。

> 插件侧约定见 `../lingshu-skills/lingshu-plugin-dev/SKILL.md`。DevConsole 无法满足调试需求时，按根 `AGENTS.md` 直接优化 DevConsole，不要改插件绕过宿主缺陷。

## 文档索引
| 主题 | 文档 |
| --- | --- |
| 预览导航 | [`preview-navigation`](docs/preview-navigation.md) |
| 卡片 DSL 预览 | [`card-dsl`](docs/card-dsl.md) |
| HLS 播放与清晰度 | [`video-playback`](docs/video-playback.md) |
| 账号与 `$lib.ui` | [`interaction`](docs/interaction.md) |
| 桌面浏览器通道 | [`browser-channel`](docs/browser-channel.md) |
| 构建与类型检查 | [`build-and-typecheck`](docs/build-and-typecheck.md) |
| 图片渲染与解密 | [`rendering`](docs/rendering.md) |

## 红线速查
### 构建与类型检查（详见 `docs/build-and-typecheck.md`）
- **类型检查不在 `test` 里（勿只看测试全绿）**：`vite`/`vitest` 不做类型检查；跑 `npm run -w devconsole typecheck`（会先构建 runtime）。
- **浏览器侧值 import 禁从 `lingshu-runtime` 包根拿**：包根带 Node-only 模块，`vite build` 报 `fileURLToPath` 导出错误；纯逻辑走 `lingshu-runtime/card-dsl`。
- **插件目录统一走 `pluginsDir()`（勿回退相对路径）**：`?dir=` → `--plugins-dir` → `LINGSHU_PLUGINS_DIR` → `<cwd>/plugins` 取第一个存在的（写死相对路径会在公开仓/测试里找不到插件）。

### 卡片 DSL 与预览导航（详见 `docs/card-dsl.md`、`docs/preview-navigation.md`）
- **有 card 走 `CardPreview`、无卡走老行；未知节点跳过、根非法整卡回退**；判定必须 import `shouldFallbackCard`，禁自写副本；老卡 `tags`/`badges` 只活在无 card 老行，`relative` 时间必须与 iOS 一致（恒「…前」）。
- **图片填充/定比必须与 iOS 同构**：`resizeMode` 缺省/非法一律 `cover`、只有 `'contain'` 判等；图元素满盒 + `object-fit` 居中，`aspect` 非法回 16:9。
- **link 块默认外链**，仅 `target` 存在时内部导航；无 target 回退：`recommendations` → detail、`tags` → query 作 `category`、`chapter` → reading。
- **共享 key 分组**：`FilterGroupEditor` 禁 `key={g.key}`，`categoryFromState` 按 key 去重，节内选项身份 = 节下标 + 叶子 id，联动只走 `applyLinkageClear`。
- **listings 只进 `list` 动作**，explore 不渲染筛选组；**tags 索引**走 `tags` 动作，双形态归一 + 筛选并进 `entry.category`；无服务端排序。
- **探索页分页**：双形态归一，`loadMoreExplore` 仅 page 策略，追加的同名分区标「· 第N页」，分区「更多」是跳转不是加载更多；**分区样式字段不消费**：`ExploreSection.style/groupName/itemTitle` 与推荐块 `style` 只 iOS 用，预览不实现、不回传。
- **列表结果**：`filters` 优先、缺省回退 `Selected.filters`；`redirect` 同栈位重跑一次，自环只跟一跳；七入口只收 `PageEntry`。
- **video 块 `target.play` 优先于 `url`**：无地址显示缺地址提示；**text 块** `title` 独立文本区、`.pv-text` 恒 `pre-wrap`；recommendations 块头仅 `viewMore` 渲染「更多」。

### episodes / play 与账号（详见 `docs/preview-navigation.md`、`docs/interaction.md`）
- 点剧集不经 `runWith`，块内 `apiRun({action:'play', target, options:{entry}})`；`PlayUrlResult.url` 带时效鉴权不落盘；错态就地展示 + 重试；剧集/章节任一项有 `coverUrl` 即走横向缩略图行。
- 登录态按 plugin id 写 `localStorage`；「退出登录」只清展示、不清 server cookie jar；`login`/`setting-action`/`captcha` 不进 RunBar。
- `accountSchema.captcha` 存在时打开即取图、刷新/失败换图，答案随 `login` inputs 回传；**Fastify SSE 必须 `reply.raw.flushHeaders()`**；单用户：所有活跃 SSE 都收 prompt。

### 视频播放与浏览器通道（详见 `docs/video-playback.md`、`docs/browser-channel.md`）
- **媒体直通必须流式转发**：透传 `Range` 与 `206`/`content-range`/`accept-ranges`；只有需重写/变换的响应才整体缓冲；**`#EXT-X-KEY` URI 保留原始 CDN URL**，挑战响应打 `x-lingshu-challenge`、永不缓存挑战 HTML。
- **`Hls.isSupported()` 必须在 `canPlayType` 之前**；`enableWorker:false`；诊断序列 `MANIFEST_PARSED → KEY_LOADED → FRAG_LOADED → canplay`；清晰度菜单 >1 档才显示，`levels` 保留原始下标、勿排序本体；海报代理必须透传 `referer`。
- **浏览器通道**：L3 在线只走 headed sidecar，禁前端中继与常驻无头 sidecar；`$lib.browser.getHtml` 由 server per-run 注入、同上下文同 UA；一次性抓取只给按窗口计数站（`ephemeral` 即焚、cookie 不回填），勿把持久上下文命名 `incognito` 当隔离。
- **`decryptImage` 支持 IV 前置型（`ivPrefixBytes`）**：前 N 字节是 IV、其余才是 AES 密文；ECB 声明即抛错，与 iOS `ImageDecryptor` 同语义。
