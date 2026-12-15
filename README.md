<p align="center">
  <img src="./assets/icon.svg" width="64" height="64" alt="">
</p>

<h1 align="center">Codex Context</h1>

<p align="center">
  Trace token usage, tool calls, and skill reads right beside your Codex conversation.
</p>

<p align="center">
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a> · <a href="https://github.com/PumpkinsLemon/codex-context/releases/latest">Latest release</a>
</p>

## Quick start

You'll need **Node.js 20+** and a version of the **Codex CLI** that supports plugins. Codex Context reads local logs and needs no extra API key or npm dependencies.

```sh
codex plugin marketplace add PumpkinsLemon/codex-context
codex plugin add codex-context@pumpkinslemon-plugins
```

In the Codex desktop app, open a local chat and send this message.

> Open Codex Context for this chat.

The **Context** panel opens beside the conversation. If you see a session list, choose your chat. If Codex hasn't picked up the plugin yet, restart the app. You can also [run the dashboard in a browser](#browser-and-cli).

![Session overview showing two requests, 2,750 tokens, four tool calls, one failure, and one skill read](./assets/preview-en.png)

*The screenshot shows a simulated session debugging a failed build.*

## Choose your language

Use the globe in the toolbar to switch between **English**, **简体中文**, and **System**. The panel remembers your choice when local storage is available. Messages and tool output stay in their original language.

**System** is the default. It uses the host app's language when available, then falls back to your browser or system language. Chinese locales use Simplified Chinese. All other locales use English.

## Walk through a session

Why does the screenshot show **2,750 tokens** but only **1.5%** context usage? The session total adds up both requests (1,100 + 1,650). Context usage compares the latest input (1,500 tokens) with the recorded window size (100,000 tokens).

| What do you want to know? | Where to look |
| --- | --- |
| Which request used more tokens? | Select **Request #2** in **Token usage**. It used 1,500 input and 150 output tokens. Choose **View calls in this turn** to inspect the tool calls. |
| Why did the build fail? | Click **1 failure**. The failed call opens with exit code `1` and the message `Build failed: missing export`. |
| How much text did the skill return? | Select **debug-build** under **Skill reads**. The saved output of the `SKILL.md` read measures 5 tokens. The 1,650 tokens shown below it belong to the entire next request. |

**Can I see the cost of a skill?** Codex reports usage per request. The logs don't show how many tokens to attribute to a particular skill.

**How quickly did Codex respond?** Select **Response speed** next to the session title or expand it under **Turns**. Compare first-token latency, estimated final answer speed, and total turn duration. Select a row with a chevron to inspect that turn's calls.

Open **All sessions** to filter sessions by project and compare daily usage over 7 days, 30 days, or all time. Within a session, search **Messages** for a message or tool result. Open **Session details** to inspect context compaction, model changes, file activity, and linked agents.

You can also ask Codex directly, for example, *“Which skills did you read in this chat, and how many times?”*

<details>
<summary><strong>How the numbers are calculated</strong></summary>

| Metric | Interpretation |
| --- | --- |
| Usage | A turn can contain several model requests. The chart plots requests in order, with gaps for missing values. Session totals use the latest cumulative record when available. Cached input is part of input, and reasoning tokens are part of output. Cache hit rate is cached input divided by input. |
| Date filters | The 7-day and 30-day summaries group usage by request date. Individual session rows still show the full session. The browser uses its local time zone. |
| Tool calls | Failed executions count. **All records** also includes orchestration such as `exec` and `wait`, plus host records such as `untrusted_input`. This explains why the record count can exceed the tool count. A result marked **Returned** has no explicit success or failure status. |
| Skill reads | A successful or returned read of `SKILL.md` counts once per skill name per call. The same skill can appear in several calls. A read alone cannot confirm that the workflow finished. Indirect reads may go undetected. |
| Text size | The bundled `o200k_base` tokenizer measures saved command output locally. A mixed command can return text from several files. Count its output only once. Truncated or structured output may have only a character count or a read count. |
| Timing and relationships | **Log interval** measures the time between log entries. Tool and agent relationships come from explicit parent IDs. The next request in a turn is linked by time alone. |
| Response speed | Each metric uses completed turns with a valid measurement. First-token latency comes from Codex and may precede visible text. Output speed divides final answer tokens by the recorded message duration. Total turn duration includes tools and waits. The panel shows the median and, for time metrics with at least 10 samples, the nearest-rank 90th percentile. |

</details>

## Privacy

Codex Context reads log files locally and leaves them unchanged. It has no analytics service and makes no outbound requests of its own. **MCP queries return data to the calling host**, which may include messages, file paths, command arguments, and output. Review those details before sharing a trace or screenshot.

<details>
<summary><strong>Log locations and limits</strong></summary>

The default root is `~/.codex`. Set `CODEX_HOME` to change it or `CONTEXT_CODEX_HOME` to override it for this plugin. The reader looks for `rollout-*.jsonl` under `sessions/` and `archived_sessions/`, plus titles in `session_index.jsonl`. It skips incomplete lines and does not decode encrypted reasoning.

Each scan covers up to 2,000 recently modified logs. The transcript retains up to 20,000 entries per session and returns up to 80,000 UTF-16 code units per text segment. Set `CONTEXT_TIME_ZONE` to change the default aggregation time zone.

</details>

## Browser and CLI

To try the dashboard without installing the plugin, run the following commands in a terminal.

```sh
git clone https://github.com/PumpkinsLemon/codex-context.git
cd codex-context
node cli.mjs serve
```

Open the full `127.0.0.1` URL printed in the terminal. Keep it private because it contains a temporary access token. Press **Ctrl+C** to stop the server.

From the project directory, you can also choose a log directory and port, list sessions as JSON, or inspect one session by ID.

```sh
node cli.mjs serve --home /path/to/.codex --port 4321
node cli.mjs summary
node cli.mjs summary --session YOUR_SESSION_ID
```

## Reference

<details>
<summary><strong>Update an existing installation</strong></summary>

```sh
codex plugin marketplace upgrade pumpkinslemon-plugins
codex plugin add codex-context@pumpkinslemon-plugins
```

Reopen the Context tab after updating.

</details>

<details>
<summary><strong>Connect another MCP client</strong></summary>

Use a local stdio server and replace the path with the absolute path to your checkout.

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

| Tool | Purpose |
| --- | --- |
| `context_panel` | Open the current session or a specific `session_id`. |
| `context_dashboard` | Open the cross-session dashboard. |
| `context_overview` | Filter sessions by date range, project, search term, or archive status. |
| `context_session` | Inspect usage, turns, events, files, and call summaries. |
| `context_trace` | Filter by tool, status, or turn. Supply a `call_id` to see arguments and output. |
| `context_messages` | Search the transcript by text or message type. |
| `context_fleet` | Follow recorded parent and child agent links. |

The interactive panel requires a host with MCP Apps support. See the [tool definitions](./server/tools.mjs) and [Context skill](./skills/context/SKILL.md) for details.

</details>

<details>
<summary><strong>Test, package, and install a development build</strong></summary>

```sh
npm run check
npm test
npm run package
```

The ZIP in `dist/` includes the plugin and both guides. To install a local build, generate a separate marketplace and add it to Codex.

```sh
npm run marketplace
codex plugin marketplace add ./dist/marketplace
codex plugin add codex-context@codex-context-local
```

After editing the source, rerun `npm run marketplace` followed by `codex plugin add codex-context@codex-context-local`.

</details>

## License and credits

Independent project released under the [MIT License](./LICENSE). Inspired by [dsh-context](https://github.com/bowenliang123/dsh-context) and [apple-design-skill](https://github.com/dickwu/apple-design-skill).

Built with [Lucide icons](./assets/LUCIDE-LICENSE) and the [tiktoken vocabulary](./assets/TIKTOKEN-LICENSE). The panel uses [MCP Apps](https://github.com/modelcontextprotocol/ext-apps) and [OpenAI MCP Extensions](https://github.com/openai/mcp-extensions).
