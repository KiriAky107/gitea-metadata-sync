// Only the disposable CI service may be used by this test.
import { client } from '../src/http.ts'
import { scenario } from './scenario.ts'
const tea = client('http://127.0.0.1:3000/api/v1/repos/testowner/fixture',
  'token ' + process.env.TEST_GITEA_TOKEN, 'gitea')
await scenario(tea)
console.log('Gitea create, update, reopen and idempotence checks passed.')
