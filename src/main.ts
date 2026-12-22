import { mirrorBoard } from './board.ts'
import { checkVisibility } from './visibility.ts'
import { client } from './http.ts'
import { readProject, snapshots } from './project.ts'
import { openState } from './state.ts'
import { sync } from './sync.ts'

async function run() {
  const env = process.env
  function required(key: string) {
    const value = env[key]?.trim()
    if (!value) throw Error('Missing ' + key)
    return value
  }
  const repo = required('GITHUB_REPOSITORY')
  const target = required('GMS_TARGET')
  if (![repo, target].every(x => /^[\w.-]+\/[\w.-]+$/.test(x) &&
      x.split('/').every(p => !['.', '..'].includes(p)))) throw Error('Invalid repository name')
  const url = required('GMS_URL').replace(/\/+$/, '')
  const gh = client('https://api.github.com/repos/' + repo, 'Bearer ' + required('GMS_GITHUB_TOKEN'), 'github')
  const tea = client(url + '/api/v1/repos/' + target, 'token ' + required('GMS_GITEA_TOKEN'), 'gitea')
  const [source, dest] = await Promise.all([gh.get(''), tea.get('')])
  checkVisibility(source, dest, url + '/' + target, env.GMS_PUBLISH_TO)
  if (!source.id || !dest.id || dest.has_issues === false) throw Error('Check repository IDs and Gitea Issues')
  const branch = env.GMS_BRANCH ?? 'mirror-data'
  if (!branch && env.GMS_PROJECT) throw Error('Project snapshots require a state branch')
  if (branch === source.default_branch) throw Error('State branch cannot be the default branch')
  const save = branch ? await openState(gh, branch, source.id, dest.id) : async () => false
  const project = env.GMS_PROJECT ?
    readProject(env.GMS_OWNER || repo.split('/')[0], env.GMS_PROJECT,
      required('GMS_PROJECT_TOKEN'), repo, source.private) : null
  const mode = env.GMS_PROJECT_MODE || 'snapshot'
  if (!['snapshot','native'].includes(mode) || (mode === 'native' && !project))
    throw Error('Use snapshot or native mode. Native mode requires a project.')
  const { state, issues, milestones, issueIds } = await sync(gh, tea, source.id, env.GMS_COMMENTS !== 'false')
  const files = project ? snapshots(project, issues, milestones, state.issues, url + '/' + target) : {}
  const boardFiles: Record<string,string> = {}
  if (project && mode === 'native') {
    const prior = await gh.get('/contents/state/board.json?ref=' + branch, true)
    const previous = prior && JSON.parse(Buffer.from(prior.content, 'base64').toString('utf8'))
    const board = await mirrorBoard(tea, project, issueIds, previous)
    boardFiles['state/board.json'] = JSON.stringify(board, null, 2) + '\n'
    console.log(`Board #${board.project}: ${Object.keys(board.columns).length} columns, ${project.items.length} cards`)
  }
  const changed = await save({
    ...boardFiles,
    'state/mapping.json': JSON.stringify(state, null, 2) + '\n',
    ...files
  })
  console.log(`Scanned ${issues.length} issues and ${milestones.length} milestones. Gitea writes: ${tea.writes}. State updated: ${changed}.`)
}

run().catch(error => {
  // Avoid forwarding child process stderr, headers or remote response bodies.
  const message = error?.cmd ? 'gh project query failed. Check project access.' : error.message
  console.error('Sync failed:', message)
  process.exitCode = 1
})
