import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readProject, snapshots } from '../src/project.ts'
import { client } from '../src/http.ts'
import { createServer } from 'node:http'
import { once } from 'node:events'

test('exercise the gh subprocess boundary and render a status-only move', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gms-test-'))
  const original = process.env.PATH
  try {
    process.env.PATH = dir + ':' + original
    const load = (status: string) => {
      const data = { node: { id: 'PVT_1', title: 'Board', public: true, url: 'https://example.org',
        field: { options: [{ name: 'Todo' }, { name: 'Done' }] },
        items: { pageInfo: { hasNextPage: false }, nodes: [{ fieldValueByName: { name: status },
          content: { number: 7, repository: { nameWithOwner: 'example/demo' }, blockedBy: { nodes: [] } } }] }
      } }
      writeFileSync(join(dir, 'gh'), `#!/usr/bin/env node
const assert = require('node:assert/strict')
const args = process.argv.slice(2)
assert.equal(process.env.GH_TOKEN, 'placeholder')
assert.deepEqual(args, ['api','graphql','--input','-'])
const body = JSON.parse(require('node:fs').readFileSync(0, 'utf8'))
if (body.query.includes('repositoryOwner(')) {
  assert.deepEqual(body.variables, { owner:'example', number:1 })
  console.log(JSON.stringify({data:{repositoryOwner:{projectV2:{id:'PVT_1'}}}}))
} else {
  assert.deepEqual(body.variables, {id: 'PVT_1', after: null})
  console.log(JSON.stringify(${JSON.stringify({data})}))
}
`, { mode: 0o755 })
      const project = readProject('example','1','placeholder','example/demo',false)
      return snapshots(project, [{number:7,title:'Hello',state:'open',milestone:{title:'M1'}}],
        [{number:1,title:'M1'}], {7:3}, 'https://example.org/team/demo')
    }
    const before = load('Todo')
    const after = load('Done')
    assert.match(before['projects/BOARD.md'], /Todo \(1\)/)
    assert.match(after['projects/BOARD.md'], /Done \(1\)/)
    assert.match(after['projects/ROADMAP.md'], /M1 \(1\)/)
    assert.match(after['projects/BACKLOG.md'], /demo\/issues\/3/)
    assert.equal(JSON.parse(after['projects/project.json']).items[0].status, 'Done')
  } finally {
    process.env.PATH = original
    rmSync(dir, {force:true,recursive:true})
  }
})

test('follow GitHub Link and Gitea X-Total-Count without sending tokens to the link host', async t => {
  const server = createServer((req,res) => {
    const url = new URL(req.url!, 'http://localhost')
    const page = Number(url.searchParams.get('page'))
    if (url.searchParams.has('per_page')) {
      if (page === 1) res.setHeader('Link', '<https://example.invalid/>; rel="next"')
    } else res.setHeader('X-Total-Count', 2)
    res.end(JSON.stringify([{id:page}]))
  }).listen(0,'127.0.0.1')
  t.after(() => server.close())
  await once(server,'listening')
  const a = server.address()
  assert(a && typeof a !== 'string')
  for (const kind of ['github','gitea'] as const) {
    const api = client('http://127.0.0.1:' + a.port, 'fixture', kind)
    assert.deepEqual(await api.list('/issues?state=all'), [{id:1},{id:2}])
  }
})
