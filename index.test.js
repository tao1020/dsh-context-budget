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
  const downstream = { sections: [sdk, permission, complete], variables: {}, tools: [] }
  const result = await listener({}, {}, async () => downstream)
  assert.deepEqual(result, { ...downstream, sections: [{ ...sdk, text: compactSchedule(sample) }, permission, complete] })
  assert.equal(downstream.sections[0].text, sample)
})
