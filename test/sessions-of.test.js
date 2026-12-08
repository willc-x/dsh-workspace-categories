import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const clientPath = fileURLToPath(new URL('../lib/client.js', import.meta.url))
const clientSource = await readFile(clientPath, 'utf8')

// Exercise the exact helpers shipped in the browser bundle without loading DSH's UI runtime.
function extractFunction(name) {
	const start = clientSource.indexOf(`function ${name}(`)
	assert.notEqual(start, -1, `function ${name} must exist in lib/client.js`)

	const openBrace = clientSource.indexOf('{', start)
	assert.notEqual(openBrace, -1, `function ${name} must have a body`)

	let depth = 0
	for (let index = openBrace; index < clientSource.length; index++) {
		if (clientSource[index] === '{') depth++
		if (clientSource[index] === '}') depth--
		if (depth === 0) return clientSource.slice(start, index + 1)
	}

	assert.fail(`function ${name} must have balanced braces`)
}

const timeOf = new Function(`${extractFunction('timeOf')}; return timeOf`)()
const matches = new Function(`${extractFunction('matches')}; return matches`)()
const reconcileOrder = new Function(`${extractFunction('reconcileOrder')}; return reconcileOrder`)()
const sessionsOf = new Function(
	'matches',
	'timeOf',
	'reconcileOrder',
	`${extractFunction('sessionsOf')}; return sessionsOf`,
)(matches, timeOf, reconcileOrder)
const moveAnchor = new Function(`${extractFunction('moveAnchor')}; return moveAnchor`)()
const moveIdBefore = new Function(`${extractFunction('moveIdBefore')}; return moveIdBefore`)()
const sessionRowTriggerProps = new Function(`${extractFunction('sessionRowTriggerProps')}; return sessionRowTriggerProps`)()

test('shows ordinary fork sessions but hides subagent source sessions', () => {
	const rows = sessionsOf(
		{ sessionIds: ['fork', 'main', 'agent'] },
		{},
		{
			byId: {
				fork: { id: 'fork', parentId: 'main', title: 'Ordinary fork', updatedAt: 3 },
				main: { id: 'main', title: 'Main session', updatedAt: 2 },
				agent: { id: 'agent', parentId: 'main', origin: 'subagent', title: 'Subagent', updatedAt: 1 },
			},
		},
		'',
		'default',
		'updated',
		undefined,
	)

	assert.deepEqual(rows.map((row) => row.id), ['fork', 'main'])
})

test('manual order wins over recency and keeps pinned sessions on top', () => {
	const rows = sessionsOf(
		{ sessionIds: ['a', 'b', 'c'] },
		{ pinnedSessionIds: ['b'] },
		{
			byId: {
				a: { id: 'a', title: 'A', updatedAt: 1 },
				b: { id: 'b', title: 'B', updatedAt: 2 },
				c: { id: 'c', title: 'C', updatedAt: 3 },
			},
		},
		'',
		'default',
		'manual',
		['c', 'a'],
	)

	assert.deepEqual(rows.map((row) => row.id), ['b', 'c', 'a'])
})

test('reconcileOrder keeps saved order, drops departed ids and appends newcomers in host order', () => {
	assert.deepEqual(reconcileOrder(['a', 'b', 'c', 'd'], ['c', 'gone', 'a']), ['c', 'a', 'b', 'd'])
	assert.deepEqual(reconcileOrder(['a'], undefined), ['a'])
	assert.deepEqual(reconcileOrder([], ['a', 'b']), [])
})

test('moveAnchor resolves before/after and rejects no-op drops', () => {
	// Dropping above the third row lands before it; below it lands before the next row.
	assert.deepEqual(moveAnchor(['a', 'b', 'c'], 'a', 'c', false), { beforeId: 'c' })
	assert.deepEqual(moveAnchor(['a', 'b', 'c'], 'a', 'b', true), { beforeId: 'c' })
	// After the last row appends to the end.
	assert.deepEqual(moveAnchor(['a', 'b', 'c'], 'a', 'c', true), { beforeId: undefined })
	// Same row or unknown ids are no-ops.
	assert.equal(moveAnchor(['a', 'b'], 'a', 'a', false), null)
	assert.equal(moveAnchor(['a', 'b'], 'x', 'b', false), null)
})

test('moveIdBefore inserts at the anchor and keeps the remaining order', () => {
	assert.deepEqual(moveIdBefore(['a', 'b', 'c'], 'c', 'a'), ['c', 'a', 'b'])
	assert.deepEqual(moveIdBefore(['a', 'b', 'c'], 'a', 'c'), ['b', 'a', 'c'])
	assert.deepEqual(moveIdBefore(['a', 'b', 'c'], 'a', undefined), ['b', 'c', 'a'])
})

test('passes the row session and title to the shared menu even for an archived fork', () => {
	const onOpen = () => assert.fail('opening a context menu must not open the session')
	const onContextMenu = () => {}
	const trigger = sessionRowTriggerProps(
		{ id: 'fork', parentId: 'main', displayTitle: 'Archived fork', archived: true },
		onOpen,
		(target, handlers) => {
			assert.deepEqual(target, { kind: 'session', value: { sessionId: 'fork', displayTitle: 'Archived fork' } })
			return { ...handlers, onContextMenu }
		},
	)
	assert.equal(trigger.onContextMenu, onContextMenu)
	assert.equal(trigger.tabIndex, 0)
	assert.equal(typeof trigger.onKeyDown, 'function')
})

test('leaves a blank session without a custom menu', () => {
	const trigger = sessionRowTriggerProps({ id: 'blank', blank: true }, () => {}, () => assert.fail('blank sessions have no menu target'))
	assert.equal(trigger.onContextMenu, undefined)
	assert.equal(trigger.tabIndex, 0)
})

test('row activation works with or without the shared menu and ignores nested controls', () => {
	const row = {}
	for (const getTriggerProps of [undefined, (_target, handlers) => handlers]) {
		const opened = []
		let prevented = 0
		const trigger = sessionRowTriggerProps({ id: 'main' }, (id) => opened.push(id), getTriggerProps)
		const event = { target: row, currentTarget: row, preventDefault: () => { prevented++ } }
		trigger.onKeyDown({ ...event, key: 'Enter' })
		trigger.onKeyDown({ ...event, key: ' ' })
		trigger.onKeyDown({ ...event, key: 'Enter', target: {} })
		trigger.onKeyDown({ ...event, key: 'Enter', metaKey: true })
		trigger.onKeyDown({ ...event, key: 'F10', shiftKey: true })
		assert.deepEqual(opened, ['main', 'main'])
		assert.equal(prevented, 2)
	}
})
