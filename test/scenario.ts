import assert from 'node:assert/strict'
import { sync } from '../src/sync.ts'
import type { Api, Row } from '../src/http.ts'

export async function scenario(tea: Api) {
  const milestone: Row = { number: 1, id: 38, title: 'Plan', description: 'initial', state: 'open', due_on: '2027-01-10T00:00:00Z' }
  const label = { id: 44, name: 'ready', color: 'eebbaa', description: 'Test' }
  const issue: Row = { id: 12, number: 2, user: { login: 'alice' }, title: 'A test', body: 'Original',
    state: 'open', html_url: 'https://github.com/example/demo/issues/2', labels: [label], milestone }
  const comment = { id: 34, user: issue.user, html_url: issue.html_url + '#issuecomment-34', body: 'First' }
  const pages: Record<string,Row[]> = {
    '/milestones?state=all': [milestone], '/labels': [label],
    '/issues?state=all': [{ number: 1, id: 11, pull_request: {} }, issue],
    '/issues/2/comments': [comment]
  }
  const source = { list: async (path: string) => structuredClone(pages[path]) } as Api
  const run = () => sync(source, tea, 123, true)
  const first = await run()
  const number = first.state.issues[2]
  assert.equal(number, 1)
  const path = '/issues/' + number
  const count = tea.writes
  await run()
  assert.equal(tea.writes, count, 'unchanged second run must not write')
  milestone.title = 'New plan'
  milestone.description = 'Revised'
  milestone.state = 'closed'
  issue.state = 'closed'
  issue.labels = []
  issue.milestone = null
  issue.title = 'Revised'
  issue.body = 'Updated'
  comment.body = 'Corrected'
  await run()
  const ms = await tea.list('/milestones?state=all')
  assert.equal(ms.length, 1)
  assert.equal(ms[0].title, 'New plan')
  assert.equal(ms[0].state, 'closed')
  assert.equal(ms[0].due_on.slice(0,10), '2027-01-10')
  const closed = await tea.get(path)
  assert.equal(closed.state, 'closed')
  assert.match(closed.body, /Updated$/)
  assert.equal(closed.milestone ?? null, null)
  assert.equal(closed.labels?.length ?? 0, 0)
  const replies = await tea.list(path + '/comments')
  assert.equal(replies.length, 1)
  assert.match(replies[0].body, /Corrected$/)
  milestone.due_on = null
  milestone.state = 'open'
  issue.state = 'open'
  issue.labels = [label]
  issue.milestone = milestone
  await run()
  const reopened = await tea.get(path)
  assert.equal(reopened.state, 'open')
  assert.equal(reopened.labels[0].name, label.name)
  assert.equal(reopened.milestone.id, ms[0].id)
  assert.equal((await tea.list('/issues?state=all&type=issues')).length, 1)
  const after = tea.writes
  await run()
  assert.equal(tea.writes, after, 'reopened items should converge')
}
