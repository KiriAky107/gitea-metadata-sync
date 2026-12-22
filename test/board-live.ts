import assert from 'node:assert/strict'
import { client } from '../src/http.ts'
import { mirrorBoard } from '../src/board.ts'

const tea = client('http://127.0.0.1:3000/api/v1/repos/testowner/fixture',
  'token ' + process.env.TEST_GITEA_TOKEN, 'gitea')
const other = client('http://127.0.0.1:3000/api/v1/repos/testowner/smoke',
  'token ' + process.env.TEST_GITEA_TOKEN, 'gitea')
await other.write('POST','/issues',{title:'Advance global issue ID'})
const issue = await tea.write('POST','/issues',{title:'Board test'})
assert.notEqual(issue.id, issue.number)
const ids = new Map([[42,issue.id]])
const project = {
  id:'PVT_test', title:'Test', url:'https://github.com/users/example/projects/1',
  columns:['Backlog','Todo','Done'],statusIds:['a','b','c'],items:[{number:42,status:'Todo'}]
}
const state = await mirrorBoard(tea,project,ids)
const base = '/projects/' + state.project
async function check(expected: string) {
  assert.equal((await tea.list('/projects?state=all')).length,1)
  const columns = await tea.list(base + '/columns')
  assert.deepEqual(columns.map(c => c.title),project.columns)
  assert.equal(columns[0].default,true)
  for (const c of columns) {
    const cards = await tea.list(base + '/columns/' + c.id + '/issues')
    assert.deepEqual(cards.map(i => i.id), c.title === expected ? [issue.id] : [])
  }
  const before = tea.writes
  assert.deepEqual(await mirrorBoard(tea,project,ids,state),state)
  assert.equal(tea.writes,before)
}
await check('Todo')
project.columns = ['Todo','Backlog','Verified']
project.statusIds = ['b','a','c']
project.items[0].status = 'Verified'
assert.deepEqual(await mirrorBoard(tea,project,ids,state),state)
await check('Verified')
console.log('Native board create, rename, reorder, card move and no-op replay passed')
