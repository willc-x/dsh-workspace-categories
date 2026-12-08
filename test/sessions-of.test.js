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
const { sessionRowTriggerProps, workspaceRowTriggerProps } = new Function([
	extractFunction('rowTriggerProps'),
	extractFunction('sessionRowTriggerProps'),
	extractFunction('workspaceRowTriggerProps'),
	'return { sessionRowTriggerProps, workspaceRowTriggerProps }',
].join('\n'))()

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

test('passes the workspaces’ own identifiers, paths and displayed titles to the shared menu', () => {
	const onToggle = () => assert.fail('opening a context menu must not toggle the workspace')
	let opened
	const getTriggerProps = (target, handlers) => ({ ...handlers, onContextMenu: () => { opened = target } })
	for (const workspace of [
		{ workspaceId: 'project-a', path: '/projects/a', title: 'My project' },
		{ workspaceId: 'project-b', path: '/projects/b', title: '' },
	]) {
		const trigger = workspaceRowTriggerProps(workspace, onToggle, getTriggerProps)
		trigger.onContextMenu()
		assert.deepEqual(opened, {
			kind: 'workspace',
			value: { workspaceId: workspace.workspaceId, path: workspace.path, displayTitle: workspace.title || workspace.path },
		})
	}
})

test('does not attach a workspace menu to entries without a workspace ID or path', () => {
	const getTriggerProps = () => assert.fail('entries without a workspace ID or path have no menu target')
	for (const workspace of [{ path: '/projects/a' }, { workspaceId: 'project-a' }]) {
		const trigger = workspaceRowTriggerProps(workspace, () => {}, getTriggerProps)
		assert.equal(trigger.onContextMenu, undefined)
		assert.equal(trigger.tabIndex, 0)
	}
})

test('keyboard toggles the workspace row, not its nested controls or menu shortcut', () => {
	const row = {}
	const workspace = { workspaceId: 'project-a', path: '/projects/a' }
	for (const getTriggerProps of [undefined, (_target, handlers) => handlers]) {
		let toggled = 0
		let prevented = 0
		const trigger = workspaceRowTriggerProps(workspace, () => { toggled++ }, getTriggerProps)
		const event = { target: row, currentTarget: row, preventDefault: () => { prevented++ } }
		trigger.onKeyDown({ ...event, key: 'Enter' })
		trigger.onKeyDown({ ...event, key: ' ' })
		trigger.onKeyDown({ ...event, key: ' ', target: {} })
		trigger.onKeyDown({ ...event, key: 'F10', shiftKey: true })
		assert.equal(toggled, 2)
		assert.equal(prevented, 2)
	}
})

test('allows the host menu shortcut on a workspace header but not on its category picker', () => {
	const row = {}
	let opened = 0
	const trigger = workspaceRowTriggerProps(
		{ workspaceId: 'project-a', path: '/projects/a' },
		() => assert.fail('the menu shortcut must not toggle the workspace'),
		(_target, handlers) => ({ ...handlers, onKeyDown: () => { opened++ } }),
	)
	trigger.onKeyDown({ key: 'F10', shiftKey: true, target: {}, currentTarget: row })
	assert.equal(opened, 0)
	trigger.onKeyDown({ key: 'F10', shiftKey: true, target: row, currentTarget: row })
	assert.equal(opened, 1)
})

const createWorkspaceActionBridgeStore = new Function([
	extractFunction('readWorkspaceActionBridge'),
	extractFunction('createWorkspaceActionBridgeStore'),
	'return createWorkspaceActionBridgeStore',
].join('\n'))()

test('the workspace menu uses the native browser request and mutation callbacks while its slot is shadowed', async () => {
	const mutations = []
	let request = null
	const requestStore = { getSnapshot: () => request, subscribe: () => () => {} }
	let injects = 0
	const nativeEntry = {
		locale: 'workspace',
		children: { 'sidebar.workspaces.directoryFlow': { kind: 'single', scope: 'root' } },
		inject() {
			injects++
			return {
				hooks: { workspaceActionRequest: requestStore },
				renameWorkspace: async (id, title) => mutations.push(['rename', id, title]),
				deleteWorkspace: async (id) => mutations.push(['delete', id]),
				settleWorkspaceAction: () => { request = null },
			}
		},
	}
	const winner = { locale: 'workspace', inject: () => assert.fail('the override is not the native workspace owner') }
	let entries = [winner, nativeEntry]
	let notify
	const store = createWorkspaceActionBridgeStore({
		entries(key) { assert.equal(key, 'sidebar.workspaces'); return entries },
		subscribe(key, listener) {
			assert.equal(key, 'sidebar.workspaces')
			notify = listener
			return () => { notify = undefined }
		},
	})
	const bridge = store.getSnapshot()
	assert.equal(bridge, store.getSnapshot())
	assert.equal(injects, 1)
	assert.equal(bridge.requestStore, requestStore)
	request = { action: 'rename', workspaceId: 'project-a', displayTitle: 'Old title' }
	assert.equal(bridge.requestStore.getSnapshot(), request)
	await bridge.rename(request.workspaceId, 'New title')
	bridge.settle()
	assert.equal(request, null)
	request = { action: 'delete', workspaceId: 'project-b', displayTitle: 'Other project' }
	await bridge.remove(request.workspaceId)
	assert.deepEqual(mutations, [['rename', 'project-a', 'New title'], ['delete', 'project-b']])
	let changes = 0
	const dispose = store.subscribe(() => { changes++ })
	entries = [winner, { ...nativeEntry, inject: () => ({ hooks: {} }) }]
	notify()
	assert.equal(changes, 1)
	assert.equal(store.getSnapshot(), null)
	dispose()
	assert.equal(notify, undefined)
})

test('the tree still loads on hosts without sidebar registration introspection', () => {
	const store = createWorkspaceActionBridgeStore({})
	assert.equal(store.getSnapshot(), null)
	assert.doesNotThrow(store.subscribe(() => {}))
})
