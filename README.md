# Codex Context

在 Codex 会话旁查看 Token 用量、工具调用和技能读取。从某次请求或某轮对话跳转到调用记录，排查失败原因。

独立开发的开源插件，采用 MIT 许可。需要 Node.js 20 或更新版本，无需额外的 API Key 或运行依赖。

## 从 GitHub 安装

在安装了 Codex CLI 的电脑上运行以下两条命令。

```sh
codex plugin marketplace add PumpkinsLemon/codex-context
codex plugin add codex-context@pumpkinslemon-plugins
```

在 Codex 桌面客户端打开本地聊天，发送 **打开 Context**。首次安装后如果没有加载插件，请重新打开桌面客户端。也可以在项目目录运行 `node cli.mjs serve` 单独使用浏览器面板。

插件从本机只读解析日志。通过 MCP 查询时，结果会返回宿主，可能包含命令参数、路径和消息。请先阅读[数据范围与隐私](#数据范围与隐私)。

![使用合成测试会话展示 Token 趋势、工具失败及技能读取](assets/preview.png)

更新已从 GitHub 安装的版本时，先刷新插件市场再安装。

```sh
codex plugin marketplace upgrade pumpkinslemon-plugins
codex plugin add codex-context@pumpkinslemon-plugins
```

## 在 Codex 会话右侧打开

在本地聊天的内容标签页中选择 **Context**，也可以让 Codex「打开当前会话的 Context 面板」。插件通过 [Thread Entrypoint](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#thread-entrypoint) 打开。每条会话保留自己的面板，面板通过宿主读取日志，无需启动浏览器服务。打开「全部会话」后可用「当前会话」回到原来的聊天。宿主没有提供会话标识时，请从列表选择。

窄面板先展示关键指标、技能读取和常用工具。切换到底部「调用」可以看原始记录。宽屏在侧边栏显示相同入口和轮次快捷方式。

## 在浏览器中试用

在项目目录运行以下命令即可预览，无需安装插件。

```sh
node cli.mjs serve
```

打开终端输出的完整 `http://127.0.0.1:端口/?token=...` 地址。服务只监听本机回环地址，每次启动生成新的访问令牌。请勿分享该地址。按 Ctrl+C 停止。

指定日志目录和端口，或直接输出 JSON 摘要时，可分别使用以下命令。

```sh
node cli.mjs serve --home /absolute/path/to/.codex --port 4321
node cli.mjs summary
node cli.mjs summary --session YOUR_SESSION_ID
```

## 从会话概览查到一次调用

在「全部会话」查看每日用量，按近 7 天、近 30 天或全部时间筛选。可切换项目、包含归档会话，或搜索标题、模型和会话 ID。选中会话后，桌面端用侧边栏切换视图，窄屏用底部导航。

| 视图 | 可以查看和操作 |
| --- | --- |
| 会话概览 | 切换总量、输入、输出、缓存输入。选中请求可看明细并跳到本轮调用。点击工具、技能、失败记录或对话轮次可直接筛选 |
| 工具调用 | 按分类、状态、轮次和名称筛选。展开单条记录查看参数、结果，以及日志中存在的耗时、退出码和父调用 |
| 消息记录 | 按类型和文本搜索，查看保留的指令、用户消息、助手回复、工具输入输出和压缩摘要 |
| 会话资料 | 查看最近请求输入、上下文压缩、模型切换、文件活动、Agent 关系、文本组成和 Token 明细 |

工具栏的「会话信息」显示会话 ID、工作目录、模型、开始时间和最近更新时间。在「Token 用量」图中，用方向键移动，按 Enter 或空格选中请求，按 Esc 取消。图中断点表示缺少该指标的记录。

## 怎样读这些数字

- **工具调用** 按工具执行记录计数，包括命令、MCP、网页搜索、文件修改及其他工具。失败也计一次。「全部记录」和每轮的记录数还包括 `exec`、`wait` 等编排以及 `untrusted_input` 宿主记录。一次编排可能对应多条执行记录。只使用日志中的调用和执行事件，不从脚本推测内部执行次数。
- **技能读取** 按有读取证据的 `skills/<名称>/SKILL.md` 统计，支持插件目录和 `skills/.system/`。同一调用中重复读取同一技能只计一次，跨调用分别计次。「技能种类」按名称去重。读取技能已包含在工具调用中。失败、取消、未返回的读取不计入。复杂脚本、间接加载和不完整日志可能漏记，读取也不能证明整个技能流程已完成。
- **技能文本量** 对日志中留存的读取命令输出按 `o200k_base` 离线分词。单独读取显示该命令的文本大小。同一技能既有单读又有混合命令时，只汇总单读并标明覆盖次数。全部为混合命令时只展示整条命令的输出量，一个命令含多个技能时不可跨技能相加。结构化结果、面板截断的输出或超长连续片段可能只显示字符数或次数。该指标无法推算技能运行费用或占用的实际模型配额。
- **同轮下一次请求** 仅按时间定位到本轮读取结束后首条有时间的用量记录。缺少完成时间时使用读取结果的记录时间。一次请求可能跟随多次读取，其用量涵盖整段输入与输出。插件不把这笔用量算给技能。
- **Token 总量** 优先使用日志中的最新累计值，缺少累计值时汇总已记录的请求。新版 `token_usage_record` 按 `response_id` 去重，旧版 `token_count` 按累计快照去重，兼容两种格式并存。缓存输入已计入输入，推理用量已计入输出。缓存命中率按缓存输入除以输入计算。
- **时间范围** 近 7 天或 30 天的用量按请求发生日期汇总。工具和技能按执行开始时间统计，缺少开始时间时依次使用完成时间、记录时间。技能种类在筛选范围内按名称去重。「全部」汇总匹配会话的累计值，也计入缺少时间的调用。列表中的用量和调用数始终按单条会话的完整日志统计。「Token 用量」图的横轴是请求序号，点间距不表示耗时。一轮对话可以包含多次请求，已中断的轮次也可能产生用量。
- **上下文占用** 取最近一次请求的输入量除以已记录的窗口容量。缺少容量时只显示最近输入。记录文本组成以 Unicode 字符计数，不能据此还原模型当前的完整上下文或计算 Token。
- **时间和关联** 参数与结果按调用 ID 配对。优先展示执行耗时，仅有首尾时间戳时标为「记录间隔」。日志行时间只用于排序和定位。工具父子关系与 Agent 关系分别取自 `parent_call_id` 和 `parent_thread_id`。文件活动来自 `FileChange.changes` 和 `parsed_cmd` 中的路径。

缺失的用量字段不补零，不估算费用。工具有返回内容却没有明确成功或失败标记时，状态显示「已返回」。

## 从源码构建本地开发版

仅在你决定安装或更新插件时执行本节。预览、测试和打包都不会安装插件或修改 Codex 配置。

先生成本地 marketplace。此命令只写入项目的 `dist/`。

```sh
npm run marketplace
```

首次安装时，在终端添加 marketplace 和插件。

```sh
codex plugin marketplace add ./dist/marketplace
codex plugin add codex-context@codex-context-local
```

重新加载桌面客户端，在新的本地聊天中启用 Codex Context。支持 MCP Apps 与 OpenAI Extensions 的宿主可提供全局「上下文洞察」和会话内「Context」入口。也可用 `context` 技能，或直接说「查看这次会话读取了哪些技能」。

同一目录更新源码后，重新运行 `npm run marketplace` 和 `codex plugin add codex-context@codex-context-local`。已打开的面板如仍显示旧界面，可重新打开 Context 标签页。请勿直接编辑插件缓存。详见 [OpenAI 插件文档](https://developers.openai.com/plugins/build/plugins)。

## MCP 工具

| 工具 | 用途 |
| --- | --- |
| `context_dashboard` | 打开跨会话总览 |
| `context_panel` | 定位当前会话，或传入明确的 `session_id` |
| `context_overview` | 按时间、项目、搜索词和归档状态查询，可指定时区和分页 |
| `context_session` | 获取请求、轮次、事件、文件和调用摘要。调用可含 `category`、`skills`、`preview` 和 `recordedAt` |
| `context_messages` | 按 `kind`、`search` 和分页浏览文本 |
| `context_trace` | 按 `status`、`tool`、`turn_id` 和分页查询。传入 `call_id` 展开详情 |
| `context_fleet` | 查询有明确记录的 Agent 关系 |

会话定位依次使用显式 `session_id`、本次宿主请求的 `_meta`（如 `openai/threadId` 或 `x-codex-turn-metadata`）、运行时 `CODEX_THREAD_ID` 或 `CODEX_SESSION_ID`。无法定位时显示会话列表。

若单独运行 stdio 服务，执行 `node server/index.mjs`。其他支持本地 stdio 的 MCP 客户端也可使用下面的配置，将路径换成实际绝对路径。

```json
{
  "mcpServers": {
    "codex-context": {
      "command": "node",
      "args": ["/absolute/path/to/codex-context/server/index.mjs"]
    }
  }
}
```

标准输出仅包含协议消息，诊断写入标准错误。MCP Apps 使用自包含资源 `ui://codex-context/dashboard.html`，由宿主转发工具请求。

## 数据范围与隐私

默认读取 `${CODEX_HOME:-~/.codex}` 下的 `sessions/`、`archived_sessions/` 与 `session_index.jsonl`。可用 `CONTEXT_CODEX_HOME` 覆盖日志根目录，用 `CONTEXT_TIME_ZONE` 指定聚合时区。浏览器查询采用浏览器时区。

插件不主动访问外部服务，不读取认证文件、配置数据库和项目源码，不解码加密的思考内容。日志本身可能包含命令、路径和敏感输出，使用 MCP 时所查询的内容会返回调用方。分享前请检查。

单次扫描最多处理最近 2,000 个日志文件，缓存最近 64 个解析结果。跳过不完整行，刷新时重新读取已变更的文件。文本浏览最多保留 20,000 条，单段文本最多返回 80,000 个 UTF-16 码元，字符统计仍基于截断前原文。

## 开发与打包

```sh
npm run check
npm test
npm run package
```

生成 `dist/codex-context-0.2.0.zip`，包含插件清单、MCP 配置、服务、界面、图标与许可、技能、测试和脚本，不含真实会话数据。

## 界面设计与检查

首屏从六张卡片和多个同级标签收拢为一组关键指标。会话 ID、路径放入「会话信息」，具体记录按需展开。请求折线按轮次标记分界，选中某条记录可以追到同轮工具。分组、阈值和展示顺序为本项目的设计选择。

```text
宽屏    会话侧栏 │ 标题与模型 → 关键指标 → 分轮次的用量图
                │ 工具和技能并排 → 对话轮次
窄面板  标题与模型 → 关键指标 → 技能读取 → 工具调用
        用量图 → 对话轮次             底部四个入口
```

- 导航与信息层次参考 [layout.md › Visual hierarchy](https://github.com/dickwu/apple-design-skill/blob/main/references/hig/layout.md#visual-hierarchy) 和 [sidebars.md › Best practices](https://github.com/dickwu/apple-design-skill/blob/main/references/hig/sidebars.md#best-practices)。
- 图表与指标切换参考 [charting-data.md › Designing effective charts](https://github.com/dickwu/apple-design-skill/blob/main/references/hig/charting-data.md#designing-effective-charts) 和 [segmented-controls.md › Best practices](https://github.com/dickwu/apple-design-skill/blob/main/references/hig/segmented-controls.md#best-practices)。
- 系统字体和深浅外观参考 [typography.md › Using system fonts](https://github.com/dickwu/apple-design-skill/blob/main/references/hig/typography.md#using-system-fonts) 和 [dark-mode.md › Best practices](https://github.com/dickwu/apple-design-skill/blob/main/references/hig/dark-mode.md#best-practices)。正文基准在桌面为 14 px，窄屏为 17 px，标题为 24 至 32 px。控制项在窄屏至少 44 px 高。支持键盘操作、减少动态效果与减少透明度。

对照 [accessibility.md › Vision](https://github.com/dickwu/apple-design-skill/blob/main/references/hig/accessibility.md#vision)，项目在六种实色背景上检查五种文字色。主背景浅色为 `#FFFFFF`，深色为 `#151517`。用 `CONTEXT_CONTRAST_REPORT=1 node --test tests/ui.test.mjs` 显示全部配色比值。

| 文字用途 | 浅色及主背景对比度 | 深色及主背景对比度 |
| --- | --- | --- |
| 正文 | `#1C1C1E` 17.01∶1 | `#F5F5F7` 16.75∶1 |
| 辅助说明 | `#5B606B` 6.31∶1 | `#C0C0CA` 10.10∶1 |
| 操作 | `#005EC4` 6.18∶1 | `#80BDFF` 9.24∶1 |
| 失败 | `#BA2820` 6.15∶1 | `#FF9289` 8.45∶1 |
| 成功 | `#14733F` 5.91∶1 | `#78DF9E` 11.16∶1 |

## 许可与参考

项目采用 MIT 许可。功能参考 [dsh-context](https://github.com/bowenliang123/dsh-context)，视觉设计参考 [apple-design-skill](https://github.com/dickwu/apple-design-skill)。界面图标来自 [Lucide](https://lucide.dev/)，许可见 [assets/LUCIDE-LICENSE](assets/LUCIDE-LICENSE)。

离线文本计数采用 [OpenAI tiktoken 的 o200k_base 词表与分词规则](https://github.com/openai/tiktoken/blob/main/tiktoken_ext/openai_public.py)，许可见 [assets/TIKTOKEN-LICENSE](assets/TIKTOKEN-LICENSE)。

宿主集成参考 [OpenAI MCP Extensions](https://github.com/openai/mcp-extensions) 和 [MCP Apps 规范](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/draft/apps.mdx)。
