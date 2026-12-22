import { createHash } from 'node:crypto'
import type { Api, Row } from './http.ts'

// A dedicated orphan branch in the caller repository. Never force-push.
export async function openState(gh: Api, branch: string, source: number, target: number) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(branch)) throw Error('Invalid state branch')
  const head = await gh.get('/git/ref/heads/' + branch, true)
  const parent = head?.object.sha
  const signature = JSON.stringify({ version: 1, source, target }) + '\n'
  const hash = (s: string) => createHash('sha1').update('blob ' + Buffer.byteLength(s) + '\0' + s).digest('hex')
  const previous = new Map<string,string>()
  let base: string | undefined
  if (parent) {
    base = (await gh.get('/git/commits/' + parent)).tree.sha
    const listing = await gh.get('/git/trees/' + base + '?recursive=1')
    if (listing.truncated) throw Error('Incomplete state branch tree')
    for (const file of listing.tree) previous.set(file.path, file.sha)
    if (previous.get('.gms-state') !== hash(signature)) throw Error('Refusing unrelated state branch')
  }
  return async (files: Record<string,string>) => {
    const entries = Object.entries({ ...files, '.gms-state': signature })
    const tree: Row[] = entries.filter(([path, s]) => previous.get(path) !== hash(s))
      .map(([path,content]) => ({ path, mode: '100644', type: 'blob', content }))
    if (!tree.length) return false
    const created = await gh.write('POST', '/git/trees', { base_tree: base, tree })
    const { sha } = await gh.write('POST', '/git/commits', {
      message: 'Refresh metadata mirror', tree: created.sha, parents: parent ? [parent] : []
    })
    if (parent) await gh.write('PATCH', '/git/refs/heads/' + branch, { sha, force: false })
    else await gh.write('POST', '/git/refs', { ref: 'refs/heads/' + branch, sha })
    return true
  }
}
