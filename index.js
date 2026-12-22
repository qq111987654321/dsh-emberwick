/**
 * Emberwick（余烬）0.3 —— 整段旧会话重写。
 *
 * 到 65% 上下文时，给主模型一条内部提醒：
 * 把「最近三条原对话」之前的全部旧会话（聊天、思考、工具痕迹、旧摘要全算）
 * 重写成一张新的《旧账摘要卡》。
 * 主模型自己写好，通过 emberwick_commit_summary 交回来；插件用它替换整段旧会话。
 *
 * 这是留给网友的「记得多一点」路线：旧摘要会作为旧会话的一部分被吸收进新摘要；
 * 想要真正遗忘的滚动，用年轮（yearring）。
 */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const name = 'emberwick'
export const inject = ['tools', 'tokenMeter']

function candidateHostModuleFiles(pkg) {
  const files = []
  const install = process.env.DSH_INSTALL_DIR
  if (install) {
    files.push(join(dirname(install), pkg, 'lib', 'index.js'))
    files.push(join(dirname(dirname(install)), pkg, 'lib', 'index.js'))
  }
  if (process.resourcesPath) {
    files.push(join(process.resourcesPath, 'app.asar', 'node_modules', '@deepseek-ai', pkg, 'lib', 'index.js'))
    files.push(join(process.resourcesPath, 'app', 'node_modules', '@deepseek-ai', pkg, 'lib', 'index.js'))
  }
  return [...new Set(files)]
}

async function loadHostModule(pkg) {
  for (const file of candidateHostModuleFiles(pkg)) {
    if (!existsSync(file)) continue
    try {
      return await import(pathToFileURL(file).href)
    } catch (error) {
      console.error(`[burn] 加载宿主模块失败 ${pkg}`, file, error)
    }
  }
  return null
}

const hostTools = await loadHostModule('dsh-tools')
const defineTool = hostTools?.defineTool

const DEFAULT_TRIGGER_RATIO = 0.65
const MIN_OLD_RATIO = 0.01

function isSubagent(agent) {
  const header = agent?.session?.header
  return header?.origin === 'subagent' || (header?.delegationDepth ?? 0) > 0
}

function messageText(message) {
  if (!message) return ''
  const blocks = Array.isArray(message.content) ? message.content : []
  const parts = []
  for (const block of blocks) {
    if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
      parts.push(block.text.trim())
    } else if (block?.type === 'tool-call' && block.name) {
      parts.push(`[工具 ${block.name}]`)
    }
  }
  return parts.join(' ')
}

function previewOf(session, seq) {
  const ev = session.eventAt(seq)
  if (!ev) return '（未知消息）'
  let message = null
  try {
    message = session.deriveEventMessage(ev)
  } catch {
    message = null
  }
  const text = messageText(message) || ev.type
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 96 ? `${flat.slice(0, 96)}…` : flat
}

/**
 * 选择「最近三条真实用户对话之前」的全部旧会话。
 * 紧挨在用户消息前面的注入（记忆、运行时上下文）算作该回合开头，保留在里面。
 */
function chooseWholeOldRange(session, measurement, contextWindow) {
  const nodes = measurement?.nodes
  if (!Array.isArray(nodes) || nodes.length === 0) return null

  let startIndex = 0
  while (startIndex < nodes.length) {
    const ev = session.eventAt(nodes[startIndex].seq)
    if (ev?.type !== 'system/message') break
    startIndex += 1
  }
  if (startIndex >= nodes.length) return null

  const turns = []
  for (let i = 0; i < nodes.length; i += 1) {
    const ev = session.eventAt(nodes[i].seq)
    if (ev?.type !== 'user/message' || ev.data?.source?.kind !== 'user') continue
    let turnStart = i
    while (turnStart > 0) {
      const prev = session.eventAt(nodes[turnStart - 1].seq)
      if (prev?.type === 'user/message' && prev.data?.source?.kind !== 'user') turnStart -= 1
      else break
    }
    turns.push({ turnStart, userIndex: i })
  }
  if (turns.length === 0) return null

  const keepTurns = Math.min(3, turns.length)
  const keepStart = turns[turns.length - keepTurns].turnStart
  const limitIndex = keepStart - 1
  if (limitIndex < startIndex) return null

  let selectedTokens = 0
  for (let i = startIndex; i <= limitIndex; i += 1) selectedTokens += Math.max(0, Number(nodes[i].tokens) || 0)
  if (selectedTokens < contextWindow * MIN_OLD_RATIO) return null

  const startSeq = nodes[startIndex].seq
  const endSeq = nodes[limitIndex].seq
  return {
    startSeq,
    endSeq,
    selectedTokens,
    selectedCount: limitIndex - startIndex + 1,
    preview: previewOf(session, endSeq),
    keepTurns,
    keepStartIndex: keepStart,
  }
}

function buildReminder({ runId, ratio, range }) {
  const percent = Math.round(ratio * 100)
  return [
    '【余烬·内部提醒，不是用户的新要求】',
    `上下文到了约 ${percent}%。请先做一次整段重写，再回答最后一条用户消息：`,
    '1. 把最近三条原对话之前的**全部旧会话**（聊天、思考、工具痕迹，以及已有的旧《旧账摘要卡》如果有）重写成一张新的《旧账摘要卡》。',
    `   本次重写的旧会话，最后一条是：〈${range.preview}〉`,
    '   这条之后的最近三条原对话不要写进卡里。',
    '2. 长短由你定：能省下上下文，又保住发生过什么、重要的原话和口气、双方感受、未收的线头、翻原文的门牌。',
    '   旧《旧账摘要卡》如果有，要把它记着的事一起合进新卡，别丢旧事。',
    `3. 写好后调用工具 emberwick_commit_summary，参数 run_id="${runId}"，summary="你写的新摘要全文"。`,
    '   工具成功后，再回答最后一条用户消息。',
    '（只处理一次；看到 emberwick_commit_summary 成功后就忽略这条提醒。若收到多条，只认最新一条。）',
  ].join('\n')
}

export function apply(ctx, config = {}) {
  if (typeof defineTool !== 'function') {
    console.error('[burn] 找不到宿主 defineTool，不启用')
    return
  }

  const triggerRatio = Number.isFinite(config.triggerRatio) && config.triggerRatio > 0 && config.triggerRatio < 1
    ? config.triggerRatio
    : DEFAULT_TRIGGER_RATIO

  const pendingBySession = new Map()
  const pendingByRun = new Map()

  const forget = (entry) => {
    if (!entry) return
    pendingByRun.delete(entry.runId)
    if (pendingBySession.get(entry.sessionId) === entry) pendingBySession.delete(entry.sessionId)
  }

  const commitSummary = defineTool({
    name: 'emberwick_commit_summary',
    description: '仅在收到【余烬·内部提醒】时调用：把主模型写好的《旧账摘要卡》交回余烬，用来替换整段旧会话。平时不要调用。',
    parameters: {
      run_id: { type: 'string', required: true, description: '余烬内部提醒里的 run_id' },
      summary: { type: 'string', required: true, description: '新的《旧账摘要卡》全文，由主模型自己写' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const runId = String(args?.run_id ?? '')
      const summary = String(args?.summary ?? '').trim()
      const entry = pendingByRun.get(runId)
      if (!entry) throw new Error('余烬：没有这个待处理的 run_id（可能已经重写过，或插件重启过）。请使用最新提醒里的编号。')
      if (!summary) throw new Error('余烬：旧账摘要卡不能为空。')
      const session = entry.session
      const nodes = [...session.surface.nodes]
      const startIndex = nodes.indexOf(entry.startSeq)
      const endIndex = nodes.indexOf(entry.endSeq)
      if (startIndex < 0 || endIndex < 0 || startIndex > endIndex) {
        forget(entry)
        throw new Error('余烬：那段旧会话已经不在了（可能被别的压缩动过）。等下一次提醒。')
      }
      const removed = nodes.slice(startIndex, endIndex + 1)
      if (removed.length === 0) {
        forget(entry)
        throw new Error('余烬：没有可替换的旧消息。')
      }
      const cardBody = `【旧账摘要卡】\n${summary}`
      session.append('compaction/prune', {
        shadowedRange: { start: entry.startSeq, end: entry.endSeq },
        shadowedSeqs: removed,
        shadowedTokenCount: 0,
      })
      session.append('user/message', {
        role: 'user',
        id: randomUUID(),
        content: [{ type: 'text', text: cardBody }],
        source: {
          kind: 'plugin:emberwick',
          form: 'snapshot',
          sections: [{ name: 'full-summary', text: cardBody }],
        },
      }, {
        surfaceOp: { op: 'replace', startSeq: entry.startSeq, endSeq: entry.endSeq },
        sourceEventSeqs: removed,
      })
      forget(entry)
      console.error(`[burn] 整段重写：${removed.length} 条旧消息 → 新旧账摘要卡（${summary.length} 字）`)
      return `余烬：已把 ${removed.length} 条旧消息替换成新的《旧账摘要卡》。请继续回答最后一条用户消息。`
    },
  })

  ctx.tools.register(commitSummary)

  ctx.on('agent/pre-step', async (payload, next) => {
    try {
      const agent = payload?.agent
      if (!agent || isSubagent(agent)) return next()
      const session = agent.session
      if (!session?.surface) return next()

      const entry = pendingBySession.get(session.id)
      if (entry) {
        const nodes = new Set(session.surface.nodes)
        if (!nodes.has(entry.startSeq) || !nodes.has(entry.endSeq)) {
          forget(entry)
          console.error('[burn] 待重写的旧段已经不在了，清掉状态')
        }
        return next()
      }

      const contextPressure = ctx.tokenMeter?.contextPressure?.(session)
      const contextWindow = Number(contextPressure?.contextWindow)
      if (!Number.isFinite(contextWindow) || contextWindow <= 0) return next()

      let measurement
      try {
        measurement = ctx.tokenMeter.measure(session)
      } catch (error) {
        console.error('[burn] measure 失败', error)
        return next()
      }
      const totalTokens = Number(measurement?.totalTokens) || 0
      const ratio = totalTokens / contextWindow
      if (ratio < triggerRatio) return next()

      const range = chooseWholeOldRange(session, measurement, contextWindow)
      if (!range) return next()

      const runId = randomUUID()
      const reminder = buildReminder({ runId, ratio, range })
      session.append('user/message', {
        role: 'user',
        id: randomUUID(),
        content: [{ type: 'text', text: reminder }],
        source: {
          kind: 'plugin:emberwick',
          form: 'notice',
          summary: `余烬内部提醒：上下文约 ${Math.round(ratio * 100)}%，请先重写整段旧会话`,
        },
      }, { surfaceOp: 'append' })

      const newEntry = {
        runId,
        session,
        sessionId: session.id,
        startSeq: range.startSeq,
        endSeq: range.endSeq,
        selectedTokens: range.selectedTokens,
        selectedCount: range.selectedCount,
        preview: range.preview,
      }
      pendingBySession.set(session.id, newEntry)
      pendingByRun.set(runId, newEntry)
      console.error(`[burn] 到 ${Math.round(ratio * 100)}%，等主模型重写：${range.selectedCount} 条旧消息，约 ${range.selectedTokens} tok，边界「${range.preview.slice(0, 36)}」`)
    } catch (error) {
      console.error('[burn] failed', error)
    }
    return next()
  })
}
