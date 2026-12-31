const NL = String.fromCharCode(10)
const OPEN = NL + '```ts' + NL
const CLOSE = NL + '```'
const RESULT = ' => Promise<'
const ALIAS = 'DshScheduleTask'
const actions = ['create', 'edit', 'list', 'view']
const kinds = ['rrule', 'cron', 'every', 'after', 'at', 'daily', 'weekly']

// Only factor identical top-level fields. Nested unions have a different indentation.
function sharedType(task) {
  const variants = task.split(NL + '} | {' + NL)
  if (variants.length !== kinds.length || !task.startsWith('{' + NL) || !task.endsWith(NL + '}')) return
  const start = task.indexOf(NL + '  kind: "rrule";')
  if (start < 0) return
  const common = task.slice(2, start)
  if (!common.startsWith('  id: string;') || !common.includes('  target: ') || common.includes(NL + '  kind:')) return
  const cases = []
  for (const [i, body] of task.slice(2, -2).split(NL + '} | {' + NL).entries()) {
    if (!body.startsWith(common + NL + `  kind: "${kinds[i]}";`)) return
    cases.push('{' + body.slice(common.length) + NL + '}')
  }
  return `type ${ALIAS} = {${NL}${common}${NL}} & (${cases.join(' | ')});${NL}`
}

// Refuse partial matches: never leave a reference without the exact matching declaration.
export function compactSchedule(text) {
  if (typeof text !== 'string' || !text.includes('tools.schedule_create:') || text.includes(ALIAS)) return text
  const blocks = text.split(OPEN)
  const positions = new Map()
  for (let i = 1; i < blocks.length; i++) {
    const action = actions.find(a => blocks[i].startsWith(`tools.schedule_${a}: (args: `))
    if (!action) continue
    const header = 'Available `run_code` tool `schedule_' + action + '`:'
    const previous = blocks[i - 1].split(NL + NL + 'Available ').at(-1)
    if (!('Available ' + previous).startsWith(header + NL) || positions.has(action)) return text
    positions.set(action, i)
  }
  if (positions.size !== actions.length) return text
  const result = blocks[positions.get('create')].split(CLOSE)[0].split(RESULT)[1]
  const task = result?.split(' | {' + NL + '  code: ')[0]
  const alias = task && sharedType(task)
  if (!alias) return text
  for (const [action, i] of positions) {
    const list = action === 'list'
    const indent = list ? task.replaceAll(NL, NL + '  ') : task
    const match = list ? `items: (${indent})[]` : RESULT + task + ' | '
    const signature = blocks[i].split(CLOSE)[0]
    if (!blocks[i].includes(CLOSE) || !signature.endsWith('>') || signature.split(match).length !== 2) return text
    blocks[i] = blocks[i].replace(match, () => list ? `items: ${ALIAS}[]` : RESULT + ALIAS + ' | ')
  }
  blocks[positions.get('create')] = alias + blocks[positions.get('create')]
  return blocks.join(OPEN)
}

export function apply(ctx) {
  ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
    const prompt = await next()
    const sections = prompt.sections.map(section => {
      if (section.name !== 'tools:sdk' || section.complete) return section
      const text = compactSchedule(section.text)
      return text === section.text ? section : { ...section, text }
    })
    return { ...prompt, sections }
  })
}
