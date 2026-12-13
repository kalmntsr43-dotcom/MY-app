// Read-only discovery of tracked source references; no file contents or secrets in output.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
const files = execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean)
const candidates = files.filter(path => /^(src|tests)\//.test(path) && /\.(tsx?|jsx?|mjs|cjs|css|html)$/.test(path))
const references = []
for (const path of candidates) {
  if (['src/DaftarAlMahallMobile.tsx','src/App.css','src/components/AppShell.tsx'].includes(path)) continue
  const lines = readFileSync(path,'utf8').split('\n')
  lines.forEach((line,i) => {
    if (/DaftarAlMahallMobile|App\.css|AppShell/.test(line)) references.push({path,line:i+1,kind:/DaftarAlMahallMobile/.test(line)?'legacy-mobile':/AppShell/.test(line)?'compatibility-shell':'starter-css'})
  })
}
console.log(JSON.stringify({trackedFiles:files.length,sourceCandidates:candidates.length,references,limitation:'Textual reference audit; inspect results before deleting any legacy file. Dynamic or generated references need separate review.'},null,2))
