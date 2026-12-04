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
const sessionsOf = new Function('matches', 'timeOf', `${extractFunction('sessionsOf')}; return sessionsOf`)(matches, timeOf)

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
	)

	assert.deepEqual(rows.map((row) => row.id), ['fork', 'main'])
})
