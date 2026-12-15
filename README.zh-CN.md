<p align="center">
  <img src="./assets/icon.svg" width="64" height="64" alt="">
</p>

<h1 align="center">Codex Context</h1>

<p align="center">
  在 Codex 会话旁查看 Token 用量、工具调用和技能读取，直接追到出错的那一步。
</p>

<p align="center">
  <a href="./README.md">English</a> · <strong>简体中文</strong> · <a href="https://github.com/PumpkinsLemon/codex-context/releases/latest">最新版本</a>
</p>

## 快速开始

需要 **Node.js 20 或更高版本**，以及支持插件的 **Codex CLI**。插件读取本机 Codex 日志，无需额外的 API 密钥，也不用安装 npm 依赖。

```sh
codex plugin marketplace add PumpkinsLemon/codex-context
codex plugin add codex-context@pumpkinslemon-plugins
```

在 Codex 桌面客户端打开一个本地会话，发送下面这句话。

> 打开当前会话的 Codex Context 面板。

**Context** 会在对话旁打开。如果看到会话列表，选中当前对话即可。首次安装后若插件还没加载，请重启客户端。也可以[直接在浏览器里试用](#浏览器和命令行)。

![示例会话包含两次请求，共用 2,750 Token，调用四次工具，其中一次失败，并读取了一次技能](./assets/preview.png)

*截图来自模拟的构建故障排查会话。*

## 切换界面语言

点击工具栏的地球图标，选择 **简体中文**、**English** 或 **跟随系统**。如果宿主允许本地存储，面板会记住你的选择。会话消息和工具输出始终保留原文。

默认 **跟随系统**，优先使用宿主应用提供的语言，获取不到时再使用浏览器或系统语言。中文环境显示简体中文，其他语言环境显示英文。

## 读懂一次会话

这次会话一共用了 **2,750 Token**，为什么上下文只占 **1.5%**？前者是两次请求的累计用量（1,100 + 1,650），后者只看最近一次请求的输入。这次输入为 1,500 Token，日志记录的上下文窗口为 100,000 Token。

| 想查什么 | 操作与结果 |
| --- | --- |
| 哪次请求用量更高？ | 在「Token 用量」图上选中 **#2**，可以看到输入 1,500、输出 150。点 **查看本轮调用**，继续排查这一轮做了什么。 |
| 构建为什么失败？ | 点红色的 **1 次失败**。面板会自动展开失败记录，显示退出码 `1` 和错误信息 `Build failed: missing export`。 |
| 读取技能带来了多少文本？ | 在「技能读取」里点 **debug-build**。读取 `SKILL.md` 返回的文本共 5 Token。紧随其后的请求用了 1,650 Token，包含那次请求的全部输入和输出。 |

**能看到单个技能花了多少钱吗？** 日志按模型请求记录用量，无法把其中一部分准确归给某个技能。面板会单独列出读取返回的文本量。

**这轮为什么等了很久？** 点击会话标题旁的 **响应速度**，也可以在 **对话轮次** 下展开同名入口，分别比较首个 Token 延迟、最终回复的输出速度和整轮耗时。点击带箭头的轮次可查看对应的工具调用。

打开 **全部会话**，可以按项目查看近 7 天、近 30 天或全部时间的用量。进入单个会话后，可以在 **消息记录** 中搜索对话和工具输出，在 **会话资料** 中查看上下文压缩、模型切换、文件活动和智能体关系。

也可以直接问 Codex「这次对话读了哪些技能？每个技能读了几次？」

<details>
<summary><strong>统计口径与限制</strong></summary>

| 指标 | 统计方式 |
| --- | --- |
| Token 用量 | 一轮对话可能包含多次模型请求。图表横轴是请求序号，缺失的数据会显示为断点。会话总量优先采用日志中的最新累计值。缓存输入已包含在输入中，推理 Token 已包含在输出中。缓存命中率等于缓存输入除以总输入。 |
| 时间范围 | 近 7 天和近 30 天的汇总按请求日期计算。会话列表中每一行仍显示该会话的完整用量。浏览器按本地时区统计。 |
| 工具调用 | 失败的执行也计一次。「全部记录」还包括 `exec`、`wait` 等编排记录和 `untrusted_input` 等宿主记录，因此条数可能更多。「已返回」表示工具有输出，日志未明确标记成功或失败。 |
| 技能读取 | 同一次调用里，同名技能只计一次。多次调用可以重复计数。仅统计成功或有返回结果的 `SKILL.md` 读取。间接读取可能漏记，读取文件也无法证明整个技能流程已完成。 |
| 文本量 | 插件使用内置的 `o200k_base` 在本机对日志保存的命令输出分词。混合命令可能同时返回多个文件的内容，整段输出只能计一次。遇到截断或结构化输出时，界面可能只显示字符数或读取次数。 |
| 耗时与关联 | 「记录间隔」表示两条日志之间的时间差。工具和智能体的上下级关系以日志明确记录的父级 ID 为准。「同轮下一次请求」只表示时间顺序。 |
| 响应速度 | 每项只统计有对应数据的已完成轮次。首个 Token 延迟由 Codex 直接记录，可能早于文字显示。输出速度用最终回复的文本 Token 数除以该条消息耗时估算。整轮耗时包含工具执行和等待。各项显示中位数，两项耗时指标在样本达到 10 轮时另显示第 90 百分位数（按最近秩计算）。 |

</details>

## 数据与隐私

插件在本地只读解析日志，不采集使用数据，也不主动向外部服务发送请求。**通过 MCP 查询时，结果会返回给发起查询的宿主**，其中可能包含消息、文件路径、命令参数和输出。分享调用记录或截图前，请先检查这些内容。

<details>
<summary><strong>日志位置与读取上限</strong></summary>

默认日志目录为 `~/.codex`。可以用 `CODEX_HOME` 更改，也可以用 `CONTEXT_CODEX_HOME` 单独为插件指定目录。插件读取 `sessions/` 和 `archived_sessions/` 下的 `rollout-*.jsonl`，从 `session_index.jsonl` 获取会话标题。解析时会跳过不完整的行，不解码加密的推理内容。

每次扫描最多处理最近修改的 2,000 份日志。每个会话最多保留 20,000 条文本记录，每段最多返回 80,000 个 UTF-16 码元。可用 `CONTEXT_TIME_ZONE` 指定默认统计时区。

</details>

## 浏览器和命令行

想先体验面板，可以直接在终端运行以下命令，无需安装插件。

```sh
git clone https://github.com/PumpkinsLemon/codex-context.git
cd codex-context
node cli.mjs serve
```

打开终端打印的完整 `127.0.0.1` 地址。地址包含临时访问令牌，请勿分享。按 **Ctrl+C** 停止服务。

在项目目录中，还可以指定日志目录和端口、输出 JSON 会话摘要，或按 ID 查看某个会话的详情。

```sh
node cli.mjs serve --home /path/to/.codex --port 4321
node cli.mjs summary
node cli.mjs summary --session YOUR_SESSION_ID
```

## 更多用法

<details>
<summary><strong>更新已安装的插件</strong></summary>

```sh
codex plugin marketplace upgrade pumpkinslemon-plugins
codex plugin add codex-context@pumpkinslemon-plugins
```

更新后重新打开 Context 标签页。

</details>

<details>
<summary><strong>接入其他 MCP 客户端</strong></summary>

使用本地 stdio 服务，将示例中的路径替换为实际的绝对路径。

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

| 工具 | 用途 |
| --- | --- |
| `context_panel` | 打开当前会话，或用 `session_id` 指定会话。 |
| `context_dashboard` | 打开全部会话的用量概览。 |
| `context_overview` | 按时间、项目、搜索词或归档状态筛选会话。 |
| `context_session` | 查看用量、轮次、事件、文件和调用摘要。 |
| `context_trace` | 按工具、状态或轮次筛选。传入 `call_id` 可查看参数和输出。 |
| `context_messages` | 按文本或消息类型搜索记录。 |
| `context_fleet` | 查看日志中明确记录的智能体父子关系。 |

交互面板需要宿主支持 MCP Apps。更多细节见[工具定义](./server/tools.mjs)和 [Context 技能说明](./skills/context/SKILL.md)。

</details>

<details>
<summary><strong>测试、打包与安装本地开发版</strong></summary>

```sh
npm run check
npm test
npm run package
```

生成的 ZIP 包位于 `dist/`，包含插件和中英文说明。如需安装本地开发版，先生成独立的本地插件市场，再将它添加到 Codex。

```sh
npm run marketplace
codex plugin marketplace add ./dist/marketplace
codex plugin add codex-context@codex-context-local
```

更新源码后，先运行 `npm run marketplace`，再运行 `codex plugin add codex-context@codex-context-local`。

</details>

## 许可与致谢

本项目独立开发，采用 [MIT 许可](./LICENSE)。功能参考 [dsh-context](https://github.com/bowenliang123/dsh-context)，界面设计参考 [apple-design-skill](https://github.com/dickwu/apple-design-skill)。

图标来自 [Lucide](./assets/LUCIDE-LICENSE)，离线分词使用 [tiktoken 词表](./assets/TIKTOKEN-LICENSE)。面板通过 [MCP Apps](https://github.com/modelcontextprotocol/ext-apps) 和 [OpenAI MCP Extensions](https://github.com/openai/mcp-extensions) 接入宿主。
