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

const SDK = 'tools:sdk'
const PREFIX = SDK + ':budget:'
const HEADING = 'Available `run_code` tool `'
const SEPARATOR = NL + NL + HEADING

// Accept only complete, individually attributable bindings from the PTC renderer.
function parseSdk(text) {
  if (typeof text !== 'string') return
  const [header, ...blocks] = text.split(SEPARATOR)
  if (!header.endsWith(CLOSE) || !header.includes('declare function inspect(') || header.includes(HEADING)) return
  const tools = new Map()
  for (const block of blocks) {
    const end = block.indexOf('`:' + NL)
    const name = block.slice(0, end)
    if (end < 1 || !/^[a-zA-Z0-9_.$-]+$/.test(name) || tools.has(name)) return
    const binding = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(name) ? `tools.${name}` : `tools[${JSON.stringify(name)}]`
    const parts = block.split(OPEN)
    if (parts.length !== 2 || !block.endsWith('>' + CLOSE) || block.includes(CLOSE + NL)) return
    const signature = parts[1]
    const declaration = binding + ': (args: '
    const shared = name === 'schedule_create' && signature.startsWith(`type ${ALIAS} = `)
    const matches = shared ? signature.includes(NL + declaration) : signature.startsWith(declaration)
    if (!matches || !signature.includes(RESULT)) return
    tools.set(name, HEADING + block)
  }
  return { header, tools }
}

function compact(sdk) {
  return { ...sdk, text: compactSchedule(sdk.text) }
}

// Keep the same order for every key. An insertion must not shift later tools.
function toolSections(original, state) {
  const prior = new Set()
  let root
  for (const section of state.needsRebuild ? [] : state.sections) {
    if (section.name === SDK) root = section
    if (section.name.startsWith(PREFIX)) prior.add(section.name.slice(PREFIX.length))
  }
  // A pre-plugin session already has a full SDK. Keep its formatting and
  // use sparse overrides until a rebuild can replace the original for free.
  const legacy = root?.text.includes(SEPARATOR) && parseSdk(root.text)
  const sdk = legacy && !root.text.includes(ALIAS) ? original : compact(original)
  const entry = (name, text, retire = false) => ({
    name: PREFIX + name, order: sdk.order, interpolate: false, text,
    ...(retire ? { retire: true } : { replacement: `Updated run_code tool: ${name}.` }),
  })
  const current = !sdk.retire && parseSdk(sdk.text)
  if (!current) {
    // A full fallback must supersede any separately committed bindings.
    return [sdk, ...Array.from(prior, name => entry(name, `The separate definition of ${name} no longer applies.`, true))]
  }

  const sections = [{ ...sdk, text: legacy ? root.text : current.header }]
  if (legacy) {
    // Bash availability can change the usage example in the preamble.
    if (prior.delete('!header') || legacy.header !== current.header) {
      sections.push({ ...entry('!header', 'Updated SDK preamble:' + NL + current.header), replacement: '' })
    }
  }
  for (const [name, text] of current.tools) {
    const changedBefore = prior.delete(name)
    const previous = legacy && legacy.tools.get(name)
    if (!changedBefore && previous === text) continue
    const section = entry(name, text)
    // First overrides of a legacy binding have no standalone predecessor.
    if (previous && previous !== text) {
      section.text = section.replacement + NL + text
      section.replacement = ''
    }
    sections.push(section)
  }

  // Omission keeps an old binding active. Retire it, or explicitly negate
  // a legacy binding until compaction removes the original full SDK.
  if (legacy) {
    for (const name of legacy.tools.keys()) if (!current.tools.has(name)) prior.add(name)
  }
  for (const name of prior) {
    sections.push(entry(name, `The run_code tool ${name} is no longer available.`, !legacy || !legacy.tools.has(name)))
  }
  return sections
}

export function apply(ctx) {
  ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
    const prompt = await next()
    if (prompt.sections.some(s => s.complete || s.name.startsWith(PREFIX))) return prompt
    const index = prompt.sections.findIndex(s => s.name === SDK)
    if (index < 0) return prompt
    const sdk = prompt.sections[index]
    const committed = context.session?.readonlyView?.().getState?.('systemSections')
    const state = committed?.value
    const split = !committed?.meta?.error && Array.isArray(state?.sections) && sdk.interpolate === false
    const sections = prompt.sections.slice()
    sections.splice(index, 1, ...(split ? toolSections(sdk, state) : [compact(sdk)]))
    return { ...prompt, sections }
  })
}
