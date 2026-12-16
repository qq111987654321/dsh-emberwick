# Emberwick · 余烬

**把旧的工作回合烧成结论。**

一个 DeepSeek Harness (`dsh`) 小插件：每天本地零点立一个“待烧”标记；下一轮对话开始时，把会话里旧的工作回合——用过工具的编程、翻源码、查资料、读文件、打游戏算数值……——压成一条插件快照。快照保留助手当时写下的结论，思考、工具调用和工具回显一起烧掉。**纯聊天回合、用户消息和当前正在进行的回合都不动。**

## 它怎么判断

- 一个回合（turn）里只要有 `assistant/message` 带 `tool-call` 块，就算**工作回合**。
- 工作回合里连续的 `assistant/message` 与 `tool/result` 整段替换成一条 `user/message` 插件快照；快照正文是当时留下的可见结论。
- 没有工具调用的纯聊天回合，思考原样保留。
- 当前回合（正在跑的这一轮）不烧；换窗、重启时已烧掉的旧回合也不会再回来。
- 原事件仍留在 session log 里，不是物理删除；被烧掉的只是会话表面（模型看到的上下文）。

## 触发

和 0.1.4 一样：

- 每天本地零点，插件只立一个 `pending` 标记。
- 下一个非子代理会话发起对话时，在 `agent/pre-step`（turn 已开、模型请求之前）处理一次。
- 零点时 DSH 需是开着的；如果电脑睡眠，醒来后的定时器会补上这个标记。
- 没有每轮巡逻、没有额外模型调用、不联网。

## 安装

插件市场收录后：**插件 → 发现**，搜 **余烬** 或 **Emberwick**。

命令行：

```sh
dsh plugin --profile <profile> add dsh-emberwick
```

或者直接从 GitHub：

```sh
dsh plugin --profile <profile> add github:qq111987654321/dsh-emberwick
```

## 配置

没有可调参数。插件只在零点后的下一轮做一次清扫。

## 版本

- **0.2.0**：从“只烧工具结果”升级为“烧旧工作回合”：思考、工具调用、工具回显压成一条快照，保留可见结论；纯聊天回合不动。
- **0.1.4**：零点立标记，下一轮 `agent/pre-step` 烧旧 `tool/result`；已验证会话格式合法。

## 兼容性

在 DSH `0.2.2-rc.5` 上验证。`engines.dsh` 声明为 `>=0.2.2-rc.5 <0.3.0`。

## 许可

MIT.

---

## English

**Emberwick** turns old work turns into conclusions.

Daily at local midnight it arms a one-shot flag. At the next turn start (`agent/pre-step`, inside the open turn), an old **work turn** — a turn whose assistant messages contain `tool-call` blocks (coding, reading files, research, game math) — is replaced wholesale by one plugin snapshot. The snapshot keeps the assistant's visible conclusion; the reasoning, tool calls, and tool results are burned from the session surface. Pure chat turns, user messages, and the currently open turn are untouched.

Trigger: local midnight arms the flag; the first non-subagent turn after that applies it once. The process must be running at midnight; if the machine sleeps, the timer catches up on wake. No per-turn patrols, no extra model calls, no network.

No configuration. Tested on DSH 0.2.2-rc.5. MIT.
