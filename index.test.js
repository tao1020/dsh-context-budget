import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, compactSchedule } from './index.js'

const nl = String.fromCharCode(10)
const fields = ['  id: string;', '  target: {', '    kind: "session";', '  } | {', '    kind: "new";', '  };', '  status: string;']
const task = ['rrule', 'cron', 'every', 'after', 'at', 'daily', 'weekly'].map(kind =>
  ['{', ...fields, `  kind: "${kind}";`, `  ${kind}?: string;`, '}'].join(nl)
).join(' | ')
const error = ['{', '  code: "invalid";', '}'].join(nl)
const list = ['{', '  items: (' + task.replaceAll(nl, nl + '  ') + ')[];', '  total: number;', '}'].join(nl)
function block(action, result) {
  const name = 'schedule_' + action
  return ['Available `run_code` tool `' + name + '`:', '', 'Do not schedule without permission.', '```ts',
    `tools.${name}: (args: { id: string }) => Promise<${result}>`, '```'].join(nl)
}
const create = block('create', task + ' | ' + error)
const edit = block('edit', task + ' | { deleted: true } | ' + error)
const view = block('view', task + ' | ' + error)
const page = block('list', list + ' | ' + error)
const sample = ['Preamble', create, edit, page, view, 'Unrelated text'].join(nl + nl)

// Independently expand both the common fields and the four references.
export function expand(text) {
  const marker = 'type DshScheduleTask = '
  const start = text.indexOf(marker)
  assert.notEqual(start, -1)
  const end = text.indexOf(');' + nl, start) + 3
  const [common, timings] = text.slice(start + marker.length, end - 3).split(' & (')
  const full = timings.slice(1, -1).split(nl + '} | {' + nl)
    .map((part, i) => common.slice(0, -2) + (i === 0 ? '' : nl) + part + (i === 6 ? '' : nl) + '}').join(' | ')
  return (text.slice(0, start) + text.slice(end))
    .replace('items: DshScheduleTask[]', () => 'items: (' + full.replaceAll(nl, nl + '  ') + ')[]')
    .replaceAll('DshScheduleTask', () => full)
}

test('reversible, smaller, idempotent and retains permission text', () => {
  const compact = compactSchedule(sample)
  assert.ok(compact.length < sample.length)
  assert.equal(compactSchedule(compact), compact)
  assert.equal(expand(compact), sample)
})

test('unknown or incomplete SDK remains untouched', () => {
  for (const input of [
    '', 'unrelated', sample.replace(view, ''), sample + nl + nl + create,
    sample.replace('`schedule_list`', '`wrong`'), sample.replace(page, page.replace('status:', 'state:')),
    sample.replaceAll('weekly', 'other'), sample.replaceAll('  kind: "cron";', '  extra: string;'),
    sample.replace(edit, edit.replace('status:', 'state:')), sample + 'DshScheduleTask', sample.replace(view, view.slice(0, -3)),
  ]) assert.equal(compactSchedule(input), input)
})

test('presentation middleware only changes ordinary tools:sdk; never mutates input', async () => {
  let listener
  apply({ on(name, fn) {
    assert.equal(name, 'system-prompt/assemble')
    listener = fn
  } })
  const sdk = Object.freeze({ name: 'tools:sdk', text: sample, interpolate: false })
  const permission = { name: 'tool:schedule', text: sample }
  const complete = { ...sdk, complete: true }
  const downstream = { sections: [sdk, permission], variables: {}, tools: [] }
  const result = await listener({}, {}, async () => downstream)
  assert.deepEqual(result, { ...downstream, sections: [{ ...sdk, text: compactSchedule(sample) }, permission] })
  assert.equal(downstream.sections[0].text, sample)
  const override = { sections: [sdk, complete] }
  assert.equal(await listener({}, {}, async () => override), override)
})

// A synthetic SDK in the Host renderer’s format; no scheduler or external tools run.
const preamble = ['Bindings:', '```ts', 'declare function inspect(...values: unknown[]): void;', '```'].join(nl)
const sdkText = (...blocks) => [preamble, ...blocks].join(nl + nl)
function tool(name, type = 'string', desc = 'Description') {
  const binding = /^[a-z_$][a-z0-9_$]*$/i.test(name) ? `tools.${name}` : `tools[${JSON.stringify(name)}]`
  return ['Available `run_code` tool `' + name + '`:', ...(desc ? ['', desc] : []), '```ts',
    `${binding}: (args: {}) => Promise<${type}>`, '```'].join(nl)
}

// Supply the read-only committed state, not the result of a previous preview.
async function present(text, previous = [], options = {}) {
  let listener
  apply({ on(_event, fn) { listener = fn } })
  const sdk = Object.freeze({ name: 'tools:sdk', text, order: 5000, interpolate: false, ...options.sdk })
  const state = { sections: previous, needsRebuild: options.rebuild ?? false }
  const session = { readonlyView: () => ({ getState: key => key === 'systemSections' ? { value: state, meta: {} } : undefined }) }
  const prompt = { sections: [sdk, ...(options.extra ?? [])] }
  const result = await listener({}, { session }, async () => prompt)
  return result.sections
}

// Match the Host’s comparisons by section name, text, and order.
function changes(before, after) {
  const committed = new Map(before.map(s => [s.name, s]))
  return after.filter(s => {
    const old = committed.get(s.name)
    return s.retire ? old : old?.text !== s.text || old.order !== s.order
  })
}

test('only added or edited tools and explicit retirements change; no order churn', async () => {
  const keep = tool('keep')
  const old = sdkText(tool('drop'), keep, tool('update'))
  const next = sdkText(tool('add-item', 'number', ''), keep, tool('update', 'boolean'))
  const before = await present(old)
  assert.equal(before.map(s => s.text).join(nl + nl), old)
  assert.deepEqual(changes(before, await present(old, before)), [])
  const after = await present(next, before)
  const edits = changes(before, after)
  assert.equal(edits.length, 3)
  assert.ok(edits.every(s => !s.text.includes(keep) && s.order === 5000 && s.interpolate === false))
  assert.match(edits.find(s => s.retire).text, /drop/)
  assert.deepEqual(edits.filter(s => !s.retire).map(s => s.text), [tool('add-item', 'number', ''), tool('update', 'boolean')])
  const live = after.filter(s => !s.retire)
  assert.deepEqual(changes(live, await present(next, live)), [])
  assert.deepEqual(changes(before, await present(next, before)), edits)
  const restored = await present(old, live)
  assert.ok(changes(live, restored).some(s => s.text === tool('drop')))
})

test('a pre-plugin session gets deltas without re-sending its baseline; compaction starts clean', async () => {
  const a = tool('a'), b = tool('b'), c = tool('c')
  const original = sdkText(a, b)
  const legacy = [{ name: 'tools:sdk', order: 5000, text: original }]
  assert.deepEqual(changes(legacy, await present(original, legacy)), [])
  const next = await present(sdkText(a, c), legacy)
  const edits = changes(legacy, next)
  assert.equal(edits.length, 2)
  assert.ok(edits.every(s => !s.text.includes(a)))
  assert.ok(edits.some(s => s.text === c))
  assert.deepEqual(changes(next, await present(sdkText(a, c), next)), [])
  assert.ok(changes(next, await present(original, next)).some(s => s.text === b))
  const rebuilt = await present(sdkText(a, c), next, { rebuild: true })
  assert.equal(rebuilt.map(s => s.text).join(nl + nl), sdkText(a, c))
})

test('do not re-announce schedules just to compact a legacy SDK', async () => {
  const original = sdkText(create, edit, page, view)
  const legacy = [{ name: 'tools:sdk', order: 5000, text: original }]
  assert.deepEqual(changes(legacy, await present(original, legacy)), [])
  const rebuilt = await present(original, legacy, { rebuild: true })
  assert.equal(expand(rebuilt.map(s => s.text).join(nl + nl)), original)
})

test('malformed or ambiguous declarations fall back without losing tool text', async () => {
  const reference = sdkText(tool('a'), tool('b'))
  const before = await present(reference)
  const malformed = [reference.slice(0, -1), reference.replace('tools.a:', 'tools.b:'),
    sdkText(tool('a'), tool('a')), reference.replace('declare function inspect', 'other'), 'unknown']
  for (const input of malformed) {
    const sections = await present(input, before)
    assert.equal(sections[0].text, input)
    assert.equal(sections.length, 3)
    assert.ok(sections.slice(1).every(s => s.retire))
  }
  const removed = await present('SDK disabled', before, { sdk: { retire: true } })
  assert.equal(removed.length, 3)
  assert.ok(removed.every(s => s.retire))
  const collision = before[1]
  const fallback = await present(reference, [], { extra: [collision] })
  assert.equal(fallback.length, 2)
  assert.equal(fallback[0].text, reference)
  assert.equal(fallback[1], collision)
})

test('empty, reordered and independently edited catalogs never leak state', async () => {
  const one = tool('one'), two = tool('two')
  const both = sdkText(one, two)
  const current = await present(both)
  assert.deepEqual(changes(current, await present(sdkText(two, one), current)), [])
  const empty = await present(preamble, current)
  assert.equal(empty.filter(s => s.retire).length, 2)
  const edited = tool('one', 'string', 'Read only.')
  const edits = changes(current, await present(sdkText(edited, two), current))
  assert.deepEqual(edits.map(s => s.text), [edited])
  assert.deepEqual(await present(both), current)
  assert.deepEqual(changes(current, await present(both, current)), [])
})

test('a changed legacy preamble and binding do not invalidate the rest', async () => {
  const keep = tool('keep')
  const original = sdkText(keep, tool('x'))
  const next = sdkText(keep, tool('x', 'number')).replace('Bindings:', 'New preamble:')
  const legacy = [{ name: 'tools:sdk', order: 5000, text: original }]
  const first = await present(next, legacy)
  const edits = changes(legacy, first)
  assert.equal(edits.length, 2)
  assert.ok(edits.every(s => !s.text.includes(keep)))
  assert.deepEqual(changes(first, await present(next, first)), [])
  const undo = changes(first, await present(original, first))
  assert.equal(undo.length, 2)
  assert.ok(undo.some(s => s.text === tool('x')))
})
