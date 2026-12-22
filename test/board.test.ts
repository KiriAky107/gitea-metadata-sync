import test from 'node:test'
import assert from 'node:assert/strict'
import { mirrorBoard } from '../src/board.ts'
import type { Api } from '../src/http.ts'

const project = {
  id:'PVT_test', title:'Test', url:'https://github.com/users/example/projects/1',
  columns:['Todo'],statusIds:['a'],items:[{number:42,status:'Todo'}]
}
const ids = new Map([[42,157]])
const marker = '<!-- gms-project:PVT_test -->'
const board = {title:'Test',id:1,description:marker}
function destination(boards: object[]) {
  return {
    list: async (path: string) => {
      assert.equal(path, '/projects?state=all')
      return boards
    },
    write: async () => assert.fail('Unexpected mutation')
  } as unknown as Api
}
test('leave unmanaged, duplicate and closed projects alone', async () => {
  await assert.rejects(mirrorBoard(destination([{title:'Test'}]),project,ids),/Unmanaged/)
  await assert.rejects(mirrorBoard(destination([board,board]),project,ids),/Duplicate/)
  await assert.rejects(mirrorBoard(destination([{...board,state:'closed'}]),project,ids),/closed/)
})
test('validate issue IDs and status options before creating a board', async () => {
  await assert.rejects(mirrorBoard(destination([]),project,new Map()),/issue changed/)
  await assert.rejects(mirrorBoard(destination([]),{...project,statusIds:[]},ids),/Status options/)
})
