export type Row = Record<string, any>
export type Api = ReturnType<typeof client>

export function client(base: string, auth: string, kind: 'github' | 'gitea') {
  const origin = new URL(base)
  if (origin.username || origin.password || origin.search || origin.hash ||
      (origin.protocol !== 'https:' && !(origin.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)))) {
    throw Error('Use HTTPS or a loopback test server')
  }
  const prefix = base.replace(/\/+$/, '')
  let writes = 0
  async function request(path: string, method = 'GET', json?: unknown, optional = false) {
    if (path && !path.startsWith('/')) throw Error('Expected API path')
    for (let tries = 0; ; tries++) {
      const res = await fetch(prefix + path, {
        method, redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: { authorization: auth, 'content-type': 'application/json',
          accept: 'application/json', 'user-agent': 'gitea-metadata-sync' },
        body: json === undefined ? undefined : JSON.stringify(json)
      })
      if (optional && res.status === 404) return { data: null, headers: res.headers }
      if (method === 'GET' && tries < 2 && [429, 502, 503, 504].includes(res.status)) {
        const seconds = Number(res.headers.get('retry-after') || 2 ** tries)
        if (seconds <= 15) {
          await new Promise(resolve => setTimeout(resolve, seconds * 1000))
          continue
        }
      }
      if (!res.ok) throw Error(`${kind} ${method} ${path.split('?')[0]} returned HTTP ${res.status}`)
      if (method !== 'GET') writes++
      const body = await res.text()
      return { data: body ? JSON.parse(body) : null, headers: res.headers }
    }
  }
  async function list(path: string): Promise<Row[]> {
    const out: Row[] = []
    const key = kind === 'github' ? 'per_page=100' : 'limit=50'
    const seen = new Set<number>()
    for (let page = 1; ; page++) {
      const { data, headers } = await request(path + (path.includes('?') ? '&' : '?') + key + '&page=' + page)
      if (!Array.isArray(data)) throw Error('Invalid list response')
      for (const item of data) {
        if (!Number.isSafeInteger(item.id) || seen.has(item.id)) throw Error('Invalid or repeated page item')
        seen.add(item.id)
        out.push(item)
      }
      const total = headers.get('x-total-count')
      const more = /rel="next"/.test(headers.get('link') || '')
      if (!more && (total !== null ? out.length >= Number(total)
        : kind === 'github' || data.length === 0)) break
      if (!data.length) throw Error('Incomplete list response')
    }
    return out
  }
  return {
    list, get writes() { return writes },
    get: async (path: string, optional = false) => (await request(path, 'GET', undefined, optional)).data,
    write: async (method: string, path: string, body: unknown) => (await request(path, method, body)).data
  }
}
