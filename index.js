/**
 * Emberwick (dsh-emberwick) — 事后焚烧旧的工具结果。
 *
 * 触发：agent/created 时一次（平台重启/会话恢复会走到这里）+ 每天本地零点一次。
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
  const agents = new Set();
  let timer = null;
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
      for (const agent of [...agents]) burnAgent(agent);
      scheduleMidnight();
    }, delay);
    if (typeof timer.unref === 'function') timer.unref();
  };

  ctx.on('agent/created', ({ agent }) => {
    if (agent) agents.add(agent);
    burnAgent(agent);
  });

  ctx.on('agent/turn-stopping', ({ agent }) => {
    if (agent) agents.add(agent);
  });

  ctx.on('dispose', () => {
    disposed = true;
    if (timer) clearTimeout(timer);
    agents.clear();
  });

  scheduleMidnight();
}
