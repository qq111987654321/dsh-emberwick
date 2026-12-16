/**
 * Emberwick (dsh-emberwick) — 把旧的工作回合烧成结论。
 *
 * 触发：每天本地零点立一个“待烧”标记；下一轮对话开始前（agent/pre-step，turn 已开）扫一遍。
 * 烧什么：以前有过工具调用的工作回合（编程、读文件、查资料、打游戏算数值……）——
 * 这些回合里的思考、工具调用和工具回显整段压成一条插件快照，保留助手写下的结论；
 * 纯聊天回合、用户的话、当前正在进行的回合都不碰。
 */
import { randomUUID } from 'node:crypto';

function isSubagent(agent) {
  const header = agent?.session?.header;
  return header?.origin === 'subagent' || (header?.delegationDepth ?? 0) > 0;
}

function workTurnSet(items) {
  const turns = new Set();
  for (const { ev } of items) {
    if (ev.type !== 'assistant/message') continue;
    const blocks = ev.data?.message?.content;
    if (!Array.isArray(blocks)) continue;
    if (blocks.some(block => block?.type === 'tool-call')) turns.add(ev.data?.turn);
  }
  return turns;
}

function summarizeRun(run) {
  const texts = [];
  let toolCalls = 0;
  for (const { ev } of run) {
    if (ev.type !== 'assistant/message') continue;
    const blocks = ev.data?.message?.content;
    if (!Array.isArray(blocks)) continue;
    for (const block of blocks) {
      if (block?.type === 'tool-call') toolCalls += 1;
      if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
        texts.push(block.text.trim());
      }
    }
  }
  if (texts.length > 0) {
    return '【工作思考与工具痕迹已烧，保留结论】\n' + texts.join('\n\n');
  }
  return `【工作思考与工具痕迹已烧】此段有 ${toolCalls} 次工具调用，未留下可见结论。`;
}

/**
 * Burn old tool-using work turns into plugin snapshots. Pure chat turns, user messages,
 * and the currently open turn are left untouched.
 */
export function burnWorkTurns(session, currentTurn) {
  if (!session?.surface) return 0;
  const items = [];
  for (const seq of session.surface.nodes) {
    const ev = session.eventAt(seq);
    if (ev) items.push({ seq, ev });
  }
  const workTurns = workTurnSet(items);
  if (workTurns.size === 0) return 0;

  const runs = [];
  let current = [];
  const isWorkEvent = (ev) => {
    if (ev.type === 'tool/result') return ev.data?.turn !== currentTurn;
    if (ev.type === 'assistant/message') {
      const turn = ev.data?.turn;
      return workTurns.has(turn) && turn !== currentTurn;
    }
    return false;
  };
  for (const item of items) {
    if (isWorkEvent(item.ev)) {
      current.push(item);
    } else {
      if (current.length > 0) runs.push(current);
      current = [];
    }
  }
  if (current.length > 0) runs.push(current);
  if (runs.length === 0) return 0;

  let burned = 0;
  for (const run of runs) {
    const removed = run.map(item => item.seq);
    const first = removed[0];
    const last = removed[removed.length - 1];
    const summary = summarizeRun(run);
    try {
      session.append('compaction/prune', {
        shadowedRange: { start: first, end: last },
        shadowedSeqs: removed,
        shadowedTokenCount: 0,
      });
      session.append('user/message', {
        role: 'user',
        id: randomUUID(),
        content: [{ type: 'text', text: summary }],
        source: {
          kind: 'plugin:emberwick',
          form: 'snapshot',
          sections: [{ name: 'work-summary', text: summary }],
        },
      }, {
        surfaceOp: { op: 'replace', startSeq: first, endSeq: last },
        sourceEventSeqs: removed,
      });
      burned += 1;
    } catch (error) {
      console.error('[burn] skip work run', first, error);
    }
  }
  return burned;
}

export function apply(ctx, config = {}) {
  let timer = null;
  let pending = false;
  let disposed = false;

  const burnAgent = (agent, currentTurn) => {
    try {
      const n = burnWorkTurns(agent?.session, currentTurn);
      if (n) console.error(`[burn] 焚烧了 ${n} 段旧工作回合`);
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

  ctx.on('agent/pre-step', async (payload, next) => {
    if (pending && !isSubagent(payload?.agent)) {
      pending = false;
      burnAgent(payload.agent, payload?.turn);
    }
    return next();
  });

  ctx.on('dispose', () => {
    disposed = true;
    if (timer) clearTimeout(timer);
  });

  scheduleMidnight();
}
