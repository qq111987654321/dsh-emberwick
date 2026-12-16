/**
 * Emberwick (dsh-emberwick) — 事后焚烧旧的工具结果。
 *
 * 触发：每天本地零点立一个“待烧”标记；下一轮对话开始前
 * （agent/pre-step，此时 turn 已经开着）真正烧一次。
 *
 * 注意：不能在其他时刻写 surface 替换。DSH 的 v4 会话格式要求
 * tool/result 的 replace 必须落在一个开着的 turn 里，否则这份
 * session log 在下次加载时会被判成 corrupt（tool/result is
 * outside an open turn）。零点那一刻通常没有 turn，所以只立标记。
 *
 * 只烧下一轮开口的那个会话，不动子代理会话，也不去动别的会话的旧账。
 * 看过的、用过的工具输出，事后替换成一行结论；
 * 对话消息与 assistant 回复不动。原档仍留在 session log 里（shadowed）。
 */
const DEFAULTS = { keepTurns: 3, summaryChars: 80 };
const MARK = '[已焚烧]';

function textOf(block) {
  return block && block.type === 'text' && typeof block.text === 'string' ? block.text : '';
}

function summarize(message, cfg) {
  const blocks = Array.isArray(message?.content) ? message.content : [];
  const text = blocks.map(textOf).join('\n');
  const flat = text.replace(/\s+/g, ' ').trim();
  const who = message?.source?.callId ? `call:${String(message.source.callId).slice(0, 8)}` : 'tool';
  const head = flat.slice(0, cfg.summaryChars);
  const tail = flat.length > cfg.summaryChars ? '…' : '';
  return `${MARK} ${who} 输出 ${flat.length} 字：${head}${tail}`;
}

function burnSession(session, cfg) {
  if (!session || !session.surface) return 0;
  const nodes = [...session.surface.nodes];
  const items = [];
  for (const seq of nodes) {
    const ev = session.eventAt(seq);
    if (ev && ev.type === 'tool/result') items.push({ seq, ev });
  }
  if (items.length <= cfg.keepTurns) return 0;
  const targets = items.slice(0, items.length - cfg.keepTurns);
  let burned = 0;
  for (const { seq, ev } of targets) {
    try {
      const original = session.deriveEventMessage(ev);
      if (!original) continue;
      const text = (Array.isArray(original.content) ? original.content : []).map(textOf).join('\n').trimStart();
      if (text.startsWith(MARK)) continue;
      const message = { ...original, content: [{ type: 'text', text: summarize(original, cfg) }] };
      session.append('compaction/prune', {
        shadowedRange: { start: seq, end: seq },
        shadowedSeqs: [seq],
        shadowedTokenCount: 0,
      });
      session.append('tool/result', { ...ev.data, message }, {
        surfaceOp: { op: 'replace', startSeq: seq, endSeq: seq },
        sourceEventSeqs: [seq],
      });
      burned += 1;
    } catch (error) {
      console.error('[burn] skip seq', seq, error);
    }
  }
  return burned;
}

export function apply(ctx, config = {}) {
  const cfg = { ...DEFAULTS, ...config };
  let timer = null;
  let pending = false;
  let disposed = false;

  const burnAgent = (agent) => {
    try {
      const n = burnSession(agent?.session, cfg);
      if (n) console.error(`[burn] 焚烧了 ${n} 条旧工具结果`);
    } catch (error) {
      console.error('[burn] failed', error);
    }
  };

  const scheduleMidnight = () => {
    if (disposed) return;
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
    const delay = Math.max(1000, next.getTime() - now.getTime());
    timer = setTimeout(() => {
      timer = null;
      if (disposed) return;
      pending = true;
      scheduleMidnight();
    }, delay);
    if (typeof timer.unref === 'function') timer.unref();
  };

  // agent/pre-step 是 turn 打开之后的第一个钩子；surface 替换只能在这里写。
  ctx.on('agent/pre-step', async (payload, next) => {
    const agent = payload?.agent;
    const header = agent?.session?.header;
    const isSubagent = header?.origin === 'subagent' || (header?.delegationDepth ?? 0) > 0;
    if (pending && !isSubagent) {
      pending = false;
      burnAgent(agent);
    }
    return next();
  });

  ctx.on('dispose', () => {
    disposed = true;
    if (timer) clearTimeout(timer);
    timer = null;
  });

  scheduleMidnight();
}
