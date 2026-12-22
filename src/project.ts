import { execFileSync } from 'node:child_process'
import type { Row } from './http.ts'

const lookup = `query($owner: String!, $number: Int!) {
  repositoryOwner(login: $owner) {
    ... on User { projectV2(number: $number) { id } }
    ... on Organization { projectV2(number: $number) { id } }
  }
}`

export const query = `query($id: ID!, $after: String) {
  node(id: $id) { ... on ProjectV2 {
    id title url public
    field(name: "Status") { ... on ProjectV2SingleSelectField { options { id name } } }
    items(first: 50, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id type isArchived
        fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
        content { ... on Issue {
          number repository { nameWithOwner }
          blockedBy(first: 100) { nodes { number repository { nameWithOwner } } }
        } }
      }
    }
  } }
}`

export function readProject(owner: string, number: string, token: string, repo: string, privateRepo: boolean) {
  if (!/^[a-zA-Z0-9-]+$/.test(owner) || !/^[1-9]\d*$/.test(number) || !token)
    throw Error('Project owner, number and read token required')
  function gh(args: string[], input?: string) {
    const { PATH, HOME, SSL_CERT_FILE } = process.env
    return execFileSync('gh', args, { input, maxBuffer: 16 * 1024 * 1024, timeout: 60000,
      encoding: 'utf8', stdio: ['pipe','pipe','pipe'],
      env: { PATH, HOME, SSL_CERT_FILE, GH_TOKEN: token, GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1' }
    }).trim()
  }
  function graphql(query: string, variables: Row) {
    const data = gh(['api','graphql','--input','-'], JSON.stringify({ query, variables }))
    const result = JSON.parse(data)
    if (result.errors?.length) throw Error('Project query failed')
    return result.data
  }
  const id = graphql(lookup, { owner, number: Number(number) }).repositoryOwner?.projectV2?.id
  if (!id) throw Error('Project not found. Check owner, number and token access.')
  return collectProject(repo, privateRepo, after => graphql(query, { id, after }).node)
}

export function collectProject(repo: string, privateRepo: boolean, page: (after: string | null) => Row) {
  const sameRepo = (i: Row) => i?.repository?.nameWithOwner?.toLowerCase() === repo.toLowerCase()
  const items: Row[] = []
  const visited = new Set<string>()
  let after: string | null = null
  while (true) {
    const p = page(after)
    if (!p?.field?.options || (!privateRepo && p.public !== true))
      throw Error('Missing Status field or private project on a public repository')
    for (const item of p.items.nodes) {
      if (item?.type === 'REDACTED' && !item.isArchived)
        throw Error('GitHub redacted active project items. Check private issue access before replacing snapshots.')
      if (!item || item.isArchived || !sameRepo(item.content)) continue
      items.push({ number: item.content.number, status: item.fieldValueByName?.name ?? 'Unassigned',
        blockedBy: item.content.blockedBy.nodes.filter(sameRepo).map((x: Row) => x.number) })
    }
    if (!p.items.pageInfo.hasNextPage) return { id: p.id, title: p.title, url: p.url,
      statusIds: p.field.options.map((o: Row) => o.id) as string[],
      columns: p.field.options.map((o: Row) => o.name) as string[], items }
    after = p.items.pageInfo.endCursor
    if (!after || visited.has(after)) throw Error('Incomplete project pagination')
    visited.add(after)
  }
}

export function snapshots(project: ReturnType<typeof collectProject>, issues: Row[], milestones: Row[],
                          mapped: Record<number,number>, destination: string) {
  const link = (n: number) => mapped[n] ? `[#${n}](${destination}/issues/${mapped[n]})` : `#${n}`
  const md = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/([\\|\[\]*_`<>])/g, '\\$1')
  const byNumber = new Map(issues.map(i => [i.number, i]))
  const rows = project.items.map(item => {
    const i = byNumber.get(item.number)
    if (!i) throw Error('Project and Issues disagree. Retry the run.')
    return { ...item, title: i.title, milestone: i.milestone?.title ?? null, state: i.state }
  })
  function table(list: Row[]) {
    return ['| GitHub # ↗ Gitea | Title | Status | Milestone | Blocked by |',
      '| --- | --- | --- | --- | --- |', ...list.map(r =>
        `| ${link(r.number)} | ${md(r.title)} | ${md(r.status)} | ${md(r.milestone ?? '—')} | ${r.blockedBy.map(link).join(', ')} |`
      )].join('\n')
  }
  function grouped(title: string, groups: (string | null)[], key: string) {
    return ['# ' + title, ...groups.map(g => {
      const selected = rows.filter(r => r[key] === g)
      return `## ${md(g ?? 'No milestone')} (${selected.length})\n\n` + (selected.length ? table(selected) : '—')
    })].join('\n\n') + '\n'
  }
  const {statusIds, ...header} = project
  return {
    'projects/project.json': JSON.stringify({ ...header, items: rows }, null, 2) + '\n',
    'projects/BOARD.md': grouped('Board', [...new Set([...project.columns, ...rows.map(r => r.status)])], 'status'),
    'projects/ROADMAP.md': grouped('Roadmap', [...new Set([...milestones.sort((a,b) => a.number-b.number)
      .map(m => m.title), ...rows.map(r => r.milestone)])], 'milestone'),
    'projects/BACKLOG.md': '# Backlog\n\n' + table(rows) + '\n'
  }
}
