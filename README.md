# Emberwick · 余烬

**到 65% 上下文时，把旧会话整段重写成一张摘要卡。**

一个 DeepSeek Harness (`dsh`) 小插件：上下文到约 65% 时，插件先给主模型一条内部提醒；主模型自己把「最近三条原对话」之前的全部旧会话——聊天、思考、工具痕迹、旧的摘要——重写成一张新的《旧账摘要卡》，再通过工具交回插件。插件用这张新卡替换整段旧会话。

这是「记得多一点」的那条路：已有的旧摘要会作为旧会话的一部分被吸收进新摘要。想要真的遗忘，用年轮（yearring）。

## 它怎么工作

- 上下文到 65% 左右时触发；先挂一个提醒，不直接压。
- 插件提醒主模型：把最近三条真实用户对话之前的**全部旧会话**写成一张新的《旧账摘要卡》。卡的长度由主模型自己取舍。
- 主模型通过 `emberwick_commit_summary` 工具交回摘要；插件用这张卡替换旧会话，只留下最近三条原对话。
- 旧摘要卡有的话，要连同它记着的内容一起合进新卡。
- 卡是普通 `user/message` 快照，不注册自定义会话事件；插件卸掉后，已有会话仍能打开。
- 没有零点定时；也不只烧工具回合——聊天、思考、工具痕迹都一起重写。

## 触发与配置

- 默认 `triggerRatio = 0.65`；在 `cordis.patch.yml` 的 `config` 里可以改。
- 只在 `agent/pre-step` 检查；子代理会话跳过。
- 判断用 `ctx.tokenMeter.measure()` 与 `contextWindow`，不凭屏幕上的百分比猜。

## 版本

- **0.3.0**：从「零点烧工作回合」改成「65% 触发、整段旧会话重写」。由主模型自己写摘要，保留最近三条原对话。
- **0.2.0**：零点烧旧工作回合（思考、工具调用、工具回显压成一条快照，保留可见结论）。
- **0.1.4**：零点烧旧 `tool/result`。

## 安装

```sh
dsh plugin --profile <profile> add dsh-emberwick
```

或者直接从 GitHub：

```sh
dsh plugin --profile <profile> add github:qq111987654321/dsh-emberwick
```

## 兼容性

在 DSH `0.2.2-rc.5` 上验证。`engines.dsh` 声明为 `>=0.2.2-rc.5 <0.3.0`。

## 许可

MIT.

---

## English

**Emberwick** rewrites the old session into one summary at 65% context.

When context reaches about 65%, the plugin asks the main model to rewrite **everything before the latest three original user turns** — chat, reasoning, tool traces, and any previous summary — into a new old-history summary. The main model writes it itself and commits it through `emberwick_commit_summary`; the plugin replaces the old session with the new card, keeping only the latest three original turns. Previous summaries are meant to be absorbed into the new one.

This is the "remember more" route. For true forgetting, use yearring. There is no midnight job and no tool-only restriction in 0.3.
