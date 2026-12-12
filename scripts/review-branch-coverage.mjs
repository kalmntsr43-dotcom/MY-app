// Read-only. Run in a full clone with up-to-date origin tracking refs.
// A patch can be rewritten or reverted. These counts are evidence for review.
import { execFileSync } from 'node:child_process'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 }).trimEnd()
const lines = text => text ? text.split('\n') : []
if (git('rev-parse', '--is-shallow-repository') === 'true') throw Error('Full history required')
const base = git('rev-parse', '--verify', 'refs/remotes/origin/master^{commit}')
const refs = lines(git('for-each-ref', '--format=%(refname:strip=3)%09%(objectname)%09%(symref)', 'refs/remotes/origin'))
  .map(line => line.split('\t')).filter(([, , target]) => !target)
if (refs.length < 2) throw Error('Fetch all origin branches before comparing')
const history = new Set(lines(git('rev-list', base)))
const patches = new Map()
const log = git('log', '--no-merges', '--no-ext-diff', '--no-textconv', '-p', base, ...new Set(refs.map(([, tip]) => tip)))
for (const record of lines(execFileSync('git', ['patch-id', '--stable'], { input: log + '\n', encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trim())) {
  const [patch, sha] = record.split(' ')
  patches.set(sha, patch)
}
const applied = new Set([...history].map(sha => patches.get(sha)).filter(Boolean))
const branches = refs.map(([name, tip]) => {
  const commits = lines(git('rev-list', '--no-merges', base + '..' + tip))
  const matching = commits.filter(sha => applied.has(patches.get(sha)))
  return { name, tip, ancestor: history.has(tip), commits: commits.length,
    matching: matching.length, withoutPatch: commits.filter(sha => !patches.has(sha)).length,
    tipPatchOnMaster: applied.has(patches.get(tip)) }
})
console.log(JSON.stringify({ base, history: history.size, branches }, null, 2))
