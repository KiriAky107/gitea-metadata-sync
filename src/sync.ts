import type { Api, Row } from './http.ts'
import { buildGiteaIssueEditPayload, buildGiteaIssueLabelsPayload, buildGiteaMilestoneEditPayload,
  githubMilestoneDueDay, giteaMilestoneEdit, resolveGiteaMilestoneId } from './upstream.ts'

function index(rows: Row[], prefix: string, field = 'body') {
  const found = new Map<number, Row>()
  for (const row of rows) {
    const text = String(row[field] ?? '')
    if (!text.startsWith(prefix)) continue
    const match = /^(\d+) -->/.exec(text.slice(prefix.length))
    if (!match) continue
    const id = Number(match[1])
    if (found.has(id)) throw Error('Ambiguous source marker in Gitea')
    found.set(id, row)
  }
  return found
}

function formatBody(marker: string, row: Row) {
  const author = row.user?.login || 'unknown'
  return [marker, `[GitHub · ${author}](${row.html_url})`, '', row.body || ''].join('\n').trimEnd()
}

function sameText(a: unknown, b: unknown) {
  return String(a ?? '').replaceAll('\r\n', '\n') === String(b ?? '').replaceAll('\r\n', '\n')
}

export async function sync(gh: Api, tea: Api, sourceId: number, comments: boolean) {
  const issueIds = new Map<number,number>()
  const marker = (kind: string) => `<!-- gms:${sourceId}:${kind}:`
  const [milestones, existing, labels, oldLabels, items, targets] = await Promise.all([
    gh.list('/milestones?state=all'), tea.list('/milestones?state=all'),
    gh.list('/labels'), tea.list('/labels'), gh.list('/issues?state=all'),
    tea.list('/issues?state=all&type=issues')
  ])
  const issues = items.filter(i => !i.pull_request)
  const oldIssues = index(targets.filter(i => !i.pull_request), marker('issue'))
  const byId = index(existing, marker('milestone'), 'description')
  const milestoneIds = new Map<string, number>()
  const state = { issues: {} as Record<number, number>, milestones: {} as Record<number, number> }

  // Keep GitHub IDs stable across renames. Never claim a native milestone by title.
  for (const m of milestones) {
    const old = byId.get(m.id)
    const description = `${marker('milestone')}${m.id} -->\n${m.description ?? ''}`.trimEnd()
    const day = githubMilestoneDueDay(m.due_on)
    const date = day ? { due_on: day + 'T12:00:00Z' } : {}
    let id = old?.id
    if (old) {
      const edit: Row = buildGiteaMilestoneEditPayload(old, {
        description, state: m.state, due_on: m.due_on
      }) ?? {}
      if (old.title !== m.title) edit.title = m.title
      // Gitea 1.27 also parses the deadline on unrelated edits.
      if (Object.keys(edit).length) await tea.write('PATCH', '/milestones/' + id, { ...date, ...edit })
    } else {
      if (existing.some(x => x.title === m.title)) throw Error('Unmanaged milestone title conflict')
      id = (await tea.write('POST', '/milestones', {
        title: m.title, description, state: m.state, ...date
      })).id
    }
    milestoneIds.set(m.title, id)
    state.milestones[m.number] = id
  }

  const labelIds = new Map<string, number>()
  for (const l of labels) {
    const prev = oldLabels.find(t => t.name === l.name)
    const data = { name: l.name, description: l.description || '', color: l.color }
    if (!prev) {
      labelIds.set(l.name, (await tea.write('POST', '/labels', data)).id)
    } else {
      if (!sameText(prev.description, data.description) ||
          prev.color.replace(/^#/, '').toLowerCase() !== l.color.toLowerCase()) {
        await tea.write('PATCH', '/labels/' + prev.id, data)
      }
      labelIds.set(l.name, prev.id)
    }
  }
  for (const i of issues.sort((a, b) => a.number - b.number)) {
    const old = oldIssues.get(i.id)
    const body = formatBody(marker('issue') + i.id + ' -->', i)
    const title = Array.from(`[GH-ISSUE #${i.number}] ${i.title}`).slice(0, 255).join('')
    const closed = i.state === 'closed'
    const wanted = resolveGiteaMilestoneId(milestoneIds, i.milestone)
    if (wanted === undefined) throw Error('Source milestone changed during sync. Retry the run.')
    const ids = i.labels.map((l: Row) => {
      const id = labelIds.get(l.name)
      if (!id) throw Error('Source label changed during sync. Retry the run.')
      return id
    }).sort((a: number,b: number) => a-b)
    let number = old?.number
    if (old) {
      issueIds.set(i.number, old.id)
      const milestone = giteaMilestoneEdit(old, milestoneIds, i.milestone)
      if (old.title !== title || !sameText(old.body, body) || old.state !== i.state || milestone !== undefined) {
        await tea.write('PATCH', '/issues/' + number,
          buildGiteaIssueEditPayload({ title, body, closed, milestone }))
      }
      const before = (old.labels ?? []).map((l: Row) => l.id).sort((a: number,b: number) => a-b)
      if (before.join() !== ids.join()) {
        await tea.write('PUT', `/issues/${number}/labels`, buildGiteaIssueLabelsPayload(ids))
      }
    } else {
      const created = await tea.write('POST', '/issues', { title, body, closed, labels: ids, milestone: wanted })
      issueIds.set(i.number, created.id)
      number = created.number
      if (closed && created.state !== 'closed') await tea.write('PATCH', '/issues/' + number, { state: 'closed' })
    }
    state.issues[i.number] = number
    if (!comments) continue
    const entries = await gh.list(`/issues/${i.number}/comments`)
    if (!entries.length) continue
    const path = `/issues/${number}/comments`
    const copies = index(await tea.list(path), marker('comment'))
    for (const c of entries) {
      const copy = copies.get(c.id)
      const body = formatBody(marker('comment') + c.id + ' -->', c)
      if (!copy) await tea.write('POST', path, { body })
      else if (!sameText(copy.body, body)) await tea.write('PATCH', '/issues/comments/' + copy.id, { body })
    }
  }
  return { state, issues, milestones, issueIds }
}
