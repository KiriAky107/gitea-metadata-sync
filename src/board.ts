import type { Api } from './http.ts'
import type { collectProject } from './project.ts'

type Project = ReturnType<typeof collectProject>
export type BoardState = { source: string, project: number, columns: Record<string, number> }

// The API accepts database issue IDs, not the numbers in repository URLs.
export async function mirrorBoard(tea: Api, source: Project, issueIds: Map<number,number>,
                                  previous?: BoardState) {
  const options = source.columns.map((name, i) => ({ name, key: source.statusIds[i] }))
  if (source.items.some(item => item.status === 'Unassigned') && !source.columns.includes('Unassigned'))
    options.push({name:'Unassigned', key:'_unassigned'})
  if (!options.length || options.some(o => !o.key || !o.name) ||
      new Set(options.map(o => o.name)).size !== options.length)
    throw Error('Expected distinct GitHub Status options with stable IDs')
  const wanted = new Map<number,string>()
  for (const item of source.items) {
    const id = issueIds.get(item.number)
    if (!id || !options.some(o => o.name === item.status)) throw Error('Project or issue changed during sync')
    wanted.set(id,item.status)
  }

  const marker = `<!-- gms-project:${source.id} -->`
  const projects = await tea.list('/projects?state=all')
  const matches = projects.filter(p => p.description?.startsWith(marker))
  if (matches.length > 1) throw Error('Duplicate project marker')
  let board = matches[0]
  if (!board) {
    if (projects.some(p => p.title === source.title)) throw Error('Unmanaged project name conflict')
    board = await tea.write('POST','/projects', {
      title: source.title, description: marker + '\n' + source.url, template_type: 'none', card_type: 'text_only'
    })
  }
  const base = '/projects/' + board.id
  if (board.state === 'closed') throw Error('Destination project is closed')
  if (board.title !== source.title) await tea.write('PATCH',base,{title:source.title})
  const prior = previous?.source === source.id && previous.project === board.id ? previous.columns : {}
  const state: BoardState = { source: source.id, project: board.id, columns: {} }
  const columns = await tea.list(base + '/columns')
  const used = new Set<number>()
  const byTitle = new Map<string,number>()
  const reserved = new Set(options.map(o => prior[o.key]).filter(Boolean))
  for (const opt of options) {
    let column = columns.find(c => c.id === prior[opt.key])
    if (!column) column = columns.find(c => c.title === opt.name && !used.has(c.id) && !reserved.has(c.id))
    if (!column) {
      column = await tea.write('POST',base + '/columns',{title:opt.name})
      columns.push(column)
    } else if (column.title !== opt.name) {
      await tea.write('PATCH',base + '/columns/' + column.id,{title:opt.name})
    }
    used.add(column.id)
    byTitle.set(opt.name, column.id)
    state.columns[opt.key] = column.id
  }

  // Retain local columns after the managed columns. Never delete local cards.
  const order = [...used,...columns.filter(c => !used.has(c.id)).map(c => c.id)]
  if (columns.some((c,i) => c.id !== order[i]))
    await tea.write('POST',base + '/columns/move',{column_ids:order})
  if (!columns.find(c => c.id === order[0])?.default)
    await tea.write('POST',base + '/columns/' + order[0] + '/default',{})

  const current = new Map<number,number>()
  for (const column of columns) {
    const cards = await tea.list(base + '/columns/' + column.id + '/issues')
    for (const card of cards) current.set(card.id, column.id)
  }
  for (const [id,status] of wanted) {
    const column = byTitle.get(status)!
    if (!current.has(id)) await tea.write('POST',`${base}/columns/${column}/issues/${id}`,{})
    else if (current.get(id) !== column)
      await tea.write('POST',`${base}/issues/${id}/move`,{column_id:column})
  }
  return state
}
