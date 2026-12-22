import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { scenario } from './scenario.ts'
import { collectProject, snapshots } from '../src/project.ts'
import { client, type Row, type Api } from '../src/http.ts'
import { openState } from '../src/state.ts'
import { createHash } from 'node:crypto'

test('one-way lifecycle on a local HTTP fixture', async t => {
  const data: Record<string,Row[]> = { milestones: [], issues: [], labels: [], comments: [] }
  const server = createServer(async (req,res) => {
    const [, path, id, sub] = req.url!.split('?')[0].split('/')
    const kind = id === 'comments' || sub === 'comments' ? 'comments' : path
    const rows = data[kind]
    let text = ''
    for await (const chunk of req) text += chunk
    const body = JSON.parse(text || '{}')
    if (Array.isArray(body.labels)) body.labels = body.labels.map((i: number) => data.labels[i-1])
    if ('milestone' in body) body.milestone = data.milestones[body.milestone - 1] || null
    if ('closed' in body) body.state = body.closed ? 'closed' : 'open'
    const num = Number(id === 'comments' ? sub : id)
    let result: any = rows[num - 1]
    if (req.method === 'POST') {
      result = { id: rows.length + 1, number: rows.length + 1, ...body }
      rows.push(result)
    } else if (req.method === 'GET' && (!id || sub === 'comments')) {
      result = rows
      res.setHeader('X-Total-Count', rows.length)
    } else if (req.method !== 'GET') Object.assign(result, body)
    res.end(JSON.stringify(result))
  }).listen(0,'127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const a = server.address()
  assert(a && typeof a !== 'string')
  await scenario(client('http://127.0.0.1:' + a.port, 'token fixture', 'gitea'))
})

test('only the source repository is exported and empty Status columns are retained', () => {
  const repository = { nameWithOwner: 'example/demo' }
  const page = (after: string | null) => ({ public: false, field: { options: [{name:'Todo'}, {name:'Done'}] },
    items: { pageInfo: { hasNextPage: !after, endCursor: 'next' }, nodes: after ? [
      { fieldValueByName: { name:'Todo' }, content: { number: 2, repository,
        blockedBy: { nodes: [{ number: 3, repository }] } } }
    ] : [{ content: { repository: { nameWithOwner: 'other/private' } } }, { content: null }] } })
  assert.throws(() => collectProject('example/demo',false,page))
  assert.throws(() => collectProject('example/demo',true, () => ({
    ...page(null), items: {nodes: [{type: 'REDACTED'}]}
  })), /redacted/)
  const project = collectProject('example/demo',true,page)
  assert.equal(project.items.length, 1)
  const files = snapshots(project,[{number:2,title:'A|B'}],[],{2:1,3:5},'https://example.org/demo')
  assert.match(files['projects/BOARD.md'], /Done \(0\)/)
  assert.match(files['projects/BACKLOG.md'], /issues\/5/)
  assert.ok(files['projects/ROADMAP.md'].includes('A\\|B'))
})

test('state uses an orphan branch, skips identical trees and refuses unrelated branches', async () => {
  let ref: any = null
  let tree: Row[] = []
  const gh = {
    get: async (p: string) => p.includes('/ref/') ? ref : p.includes('/commits/') ? {tree:{sha:'base'}} : {tree},
    write: async (_:string,p:string,body:Row) => {
      if (p === '/git/trees') tree = body.tree.map((x:Row) => ({path:x.path,sha:createHash('sha1')
        .update('blob ' + Buffer.byteLength(x.content) + '\0' + x.content).digest('hex')}))
      if (p === '/git/refs') ref = {object:{sha:body.sha}}
      if (p === '/git/commits') assert.deepEqual(body.parents, [])
      return {sha:'saved'}
    }
  } as Api
  const write = () => openState(gh,'mirror-data',1,2)
  const files = {'projects/BOARD.md':'开发'}
  assert.equal(await (await write())(files), true)
  assert.equal(await (await write())(files), false)
  await assert.rejects(() => openState(gh,'mirror-data',1,3))
})

test('publishing requires exact destination opt-in and known visibility', async () => {
  const { checkVisibility } = await import('../src/visibility.ts')
  const url = 'https://example.org/a/project'
  const priv = {private:true}
  const pub = {private:false}
  assert.throws(() => checkVisibility(priv, pub, url))
  assert.throws(() => checkVisibility(priv, pub, url, url + '-other'))
  assert.throws(() => checkVisibility(priv, {} as typeof pub, url, url))
  checkVisibility(priv, pub, url, url)
  checkVisibility(priv, priv, url)
  checkVisibility(pub, pub, url)
})
