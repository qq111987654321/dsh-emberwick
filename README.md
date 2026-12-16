# Emberwick · 余烬

**把旧工具结果烧成一行。**

```text
[已焚烧] call:1234abcd 输出 1834 字：...
```

一个 DeepSeek Harness (`dsh`) 小插件：每天本地零点立一个“待烧”标记，等你下一轮跟它说话时（turn 刚打开），把那个会话里越攒越厚的旧工具结果（截图、检索、命令回显）烧成一行摘要，只保留最近几条。只烧这一个会话，不动子代理和其他会话。对话消息和助手回复不动；原档仍留在 session log 里。

## 它做什么

- 触发：**每天本地零点**立一个待烧标记；下一轮对话开始前（`agent/pre-step`，此时 turn 已打开）才真正动手，只扫这个会话表面上的 `tool/result` 事件。
- 为什么不在零点当场烧：DSH 的 v4 会话格式要求 `tool/result` 的 surface 替换必须落在一个开着的 turn 里，否则 session log 下次加载会被判 corrupt（`tool/result is outside an open turn`）。零点是开关，不是烧的时间点。
- 最后 `keepTurns` 条工具结果原样保留（默认 **3**）。
- 更早的每条替换成一行：
  `[已焚烧] call:<8 位 id> 输出 <字数> 字：<summaryChars 个字符>`
- 已经带 `[已焚烧]` 的行会被跳过，不会重复套娃。
- 不碰 user / assistant 消息，也不改系统提示。
- 原事件仍留在 session log 里（通过 `compaction/prune` 记 shadow，再用 `surfaceOp: replace` 换显示行），不是物理删除。
- 没有每轮巡逻、没有额外模型调用、不联网。

被烧掉的细节不会再出现在默认上下文里。要找回原文，去 session log 的 shadowed 事件里找。

## 安装

插件市场收录后：**插件 → 发现**，搜 **余烬** 或 **Emberwick**。

命令行（npm，发布后）：

```sh
dsh plugin --profile <profile> add dsh-emberwick
```

或者直接从 GitHub：

```sh
dsh plugin --profile <profile> add github:qq111987654321/dsh-emberwick
```

## 配置

默认值在 `index.js` 里；可以在 profile 的 `cordis.patch.yml` 里覆盖：

```yaml
- id: emberwick
  name: dsh-emberwick
  config:
    keepTurns: 3      # how many recent tool results stay untouchable
    summaryChars: 80  # how many characters to keep in each burned line
```

## 兼容性

在 DSH `0.2.2-rc.5` 上验证。`engines.dsh` 声明为 `>=0.2.2-rc.5 <0.3.0`。

## 许可

MIT.

---

## English

**Emberwick** burns old tool results in a DeepSeek Harness session into one-line summaries.

At local midnight it arms a "pending burn" flag; the actual burn happens at the next turn start (`agent/pre-step`, once the turn is open), for that one conversation session only (subagent sessions are skipped). It keeps the most recent `keepTurns` tool results and replaces every earlier `tool/result` on the session surface with one line: `[已焚烧] call:<id8> 输出 <chars> 字：<summary>`. Lines that already start with `[已焚烧]` are skipped. User and assistant messages are left untouched, and the original events remain in the session log (shadowed, not deleted). The v4 session format requires surface replacements to happen inside an open turn, which is why the midnight timer only arms the flag instead of writing immediately. No per-turn patrols, no extra model calls, no network.

Install: `dsh plugin --profile <profile> add dsh-emberwick` (once published on npm) or from the marketplace after listing. Configure `keepTurns` (default 3) and `summaryChars` (default 80) in the profile's `cordis.patch.yml`. Tested on DSH 0.2.2-rc.5. MIT.
