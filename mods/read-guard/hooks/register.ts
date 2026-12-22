import type { Register } from 'claude-code'

const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|py|php|go|rs|swift|java|cs)$/i
const MAX_LINES = 300

const SEARCHER = /^(?:rtk\s+)?(?:command\s+)?(grep|egrep|rg)\s/
const CAT = /^(?:rtk\s+)?(?:command\s+)?cat\s+(.*)$/
const USES_INDEX = /(^|[;&|]\s*)reposynapse\s+(search|query|symbol|outline|path|explain|context)\b/

const SEARCH_FIRST =
  'Este proyecto tiene índice y reposynapse va primero: usa mcp__reposynapse__search ' +
  '(palabras clave, nombres de símbolos o la ruta de un archivo; ya trae el código). Sin MCP: reposynapse search "<keywords> | <other keywords>" | ' +
  'symbol "<nombre>". Si aun así necesitas buscar texto literal u otro lenguaje, repite la llamada.'

const absolute = (base: string, file: string) => (file.startsWith('/') ? file : `${base}/${file.replace(/^\.\//, '')}`)

// A path in the home folder (`~/x`, `$HOME/x`) is taken as outside the project.
const IN_HOME = /^["']?(~|\$HOME|\$\{HOME\})/

// The path points at something the index does not cover: dependencies, non-code files or outside the project.
const notIndexed = (file: string, cwd: string) =>
  file.includes('node_modules') ||
  IN_HOME.test(file) ||
  (/\.\w+$/.test(file) && !CODE.test(file)) ||
  (file.startsWith('/') && file !== cwd && !file.startsWith(`${cwd}/`))

export const register: Register = on => {
  // On each prompt the first grep search of each agent is rejected unless that agent already used reposynapse.
  const ready = new Set<string>()
  on('prompt.submit', ($, e, next) => {
    ready.clear()
    return next(e)
  })
  on('tool.call', ($, e, next) => {
    if (String(e.tool).startsWith('mcp__reposynapse__')) ready.add(e.agentId ?? '')
    return next(e)
  })

  on('tool.call', { tool: 'Grep' }, async ($, e, next) => {
    const agent = e.agentId ?? ''
    if (ready.has(agent)) return next(e)
    const filter = e.glob ?? ''
    if (/\.\w+$/.test(filter) && !CODE.test(filter.replace(/[{}]/g, ''))) return next(e)
    const cwd = await $.session.cwd()
    if (notIndexed(e.path ?? '', cwd) || !(await $.fs.exists(`${cwd}/.reposynapse/index.db`))) return next(e)
    ready.add(agent)
    return { deny: SEARCH_FIRST }
  }).catch(($, e, next) => next(e))

  // Same through Bash: `cat` of large code would skip the Read guard and `grep`/`rg` the Grep guard.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const agent = e.agentId ?? ''
    if (USES_INDEX.test(e.command)) {
      ready.add(agent)
      return next(e)
    }
    if (e.command.includes('<<')) return next(e) // a heredoc writes, it does not read
    const cwd = await $.session.cwd()
    let dir = cwd
    for (const part of e.command.split(/&&|\|\||;|\n/).map(p => p.trim())) {
      const cd = /^cd\s+["']?([^"'\s]+)["']?$/.exec(part)
      if (cd) {
        dir = absolute(dir, cd[1]!)
        continue
      }
      const cat = CAT.exec(part)
      if (cat && !/[>|]/.test(part)) {
        const files = cat[1]!.split(/\s+/).map(a => a.replace(/^["']|["']$/g, '')).filter(a => CODE.test(a))
        let total = 0
        for (const a of files) total += (await $.fs.read(absolute(dir, a))).split('\n').length - 1
        if (total > MAX_LINES) {
          return {
            deny:
              `Son ${total} líneas de código: no las vuelques con cat. Mira la estructura con reposynapse outline <archivo> ` +
              'y trae solo lo necesario con reposynapse symbol "<nombre>" (o mcp__reposynapse__search), o un rango con sed -n.',
          }
        }
      }
      // Only the first command of a pipe searches files; `x | grep y` filters output.
      const first = part.split('|')[0]!.trim()
      const match = SEARCHER.exec(first)
      if (!match || ready.has(agent)) continue
      const args = first.slice(match[0].length).split(/\s+/).filter(a => a && !a.startsWith('-'))
      const paths = args.slice(1) // the first argument is the pattern
      if (match[1] !== 'rg' && !/\s-\w*[rR]/.test(first) && !paths.some(r => CODE.test(r))) continue
      if (dir !== cwd && !dir.startsWith(`${cwd}/`)) continue
      if (paths.some(r => notIndexed(r, cwd)) || !(await $.fs.exists(`${cwd}/.reposynapse/index.db`))) continue
      ready.add(agent)
      return { deny: SEARCH_FIRST }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    if (e.offset !== undefined || e.limit !== undefined || !CODE.test(e.file_path)) return next(e)
    const text = await $.fs.read(e.file_path)
    const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
    if (lines <= MAX_LINES) return next(e)
    const r = await $.process.run(['reposynapse', 'outline', e.file_path], { timeoutMs: 5000 })
    // Without an outline there is nothing to offer instead: let it through.
    if (r.exitCode !== 0) return next(e)
    return {
      deny:
        `Archivo de ${lines} líneas: se entrega su outline en vez del contenido. Lee solo lo necesario con Read offset/limit ` +
        `(rangos abajo) o mcp__reposynapse__search con el nombre. Si de verdad necesitas todo: Read offset=1 limit=${lines}.\n${r.stdout}`,
    }
  }).catch(($, e, next) => next(e))
}
