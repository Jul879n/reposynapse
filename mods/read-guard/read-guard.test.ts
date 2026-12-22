import { test, expect } from 'claude-code/testing'

const lineas = (n: number) => 'x\n'.repeat(n)

function falso(on: any, contenido: string, exitCode = 0) {
  const estado = { lecturas: 0 }
  on('fs.read', () => ({ value: contenido }))
  on('process.run', () => ({ value: { exitCode, stdout: 'src/a.ts · 400 líneas · 1 símbolos\nL1-400 grande()\n', stderr: '' } }))
  on('tool.call', { tool: 'Read' }, () => {
    estado.lecturas++
    return { result: {} as any }
  })
  return estado
}

test('código grande sin límites: deny con outline', async ($, on) => {
  const e = falso(on, lineas(400))
  const r = await $.tool.call({ tool: 'Read', file_path: '/p/a.ts' })
  expect(r.deny).toContain('L1-400 grande()')
  expect(r.deny).toContain('Read offset=1 limit=400.')
  expect(e.lecturas).toBe(0)
})

test('con limit u offset pasa', async ($, on) => {
  const e = falso(on, lineas(400))
  await $.tool.call({ tool: 'Read', file_path: '/p/a.ts', limit: 50 })
  await $.tool.call({ tool: 'Read', file_path: '/p/a.ts', offset: 10 })
  expect(e.lecturas).toBe(2)
})

test('un .md o un archivo corto pasan', async ($, on) => {
  const e = falso(on, lineas(10))
  await $.tool.call({ tool: 'Read', file_path: '/p/a.md' })
  await $.tool.call({ tool: 'Read', file_path: '/p/a.ts' })
  expect(e.lecturas).toBe(2)
})

test('si el outline falla no bloquea', async ($, on) => {
  const e = falso(on, lineas(400), 1)
  await $.tool.call({ tool: 'Read', file_path: '/p/a.ts' })
  expect(e.lecturas).toBe(1)
})

function falsoGrep(on: any, hayIndice = true) {
  const estado = { busquedas: 0 }
  on('session.cwd', () => ({ value: '/p' }))
  on('fs.exists', (_: any, e: any) => ({ value: hayIndice && e.path === '/p/.reposynapse/index.db' }))
  on('tool.call', { tool: 'Grep' }, () => {
    estado.busquedas++
    return { result: {} as any }
  })
  return estado
}

test('el primer Grep de código se rechaza y el siguiente pasa', async ($, on) => {
  const e = falsoGrep(on)
  const r = await $.tool.call({ tool: 'Grep', pattern: 'cart' })
  expect(r.deny).toContain('mcp__reposynapse__search')
  expect(e.busquedas).toBe(0)
  await $.tool.call({ tool: 'Grep', pattern: 'cart' })
  expect(e.busquedas).toBe(1)
})

test('Grep sin índice, sobre no-código, en node_modules o fuera del proyecto pasa', async ($, on) => {
  const e = falsoGrep(on)
  await $.tool.call({ tool: 'Grep', pattern: 'x', glob: '*.md' })
  await $.tool.call({ tool: 'Grep', pattern: 'x', path: '/p/notas.txt' })
  await $.tool.call({ tool: 'Grep', pattern: 'x', path: '/p/node_modules/a' })
  await $.tool.call({ tool: 'Grep', pattern: 'x', path: '/otro' })
  expect(e.busquedas).toBe(4)
})

test('Grep en un proyecto sin índice pasa', async ($, on) => {
  const e = falsoGrep(on, false)
  await $.tool.call({ tool: 'Grep', pattern: 'x' })
  expect(e.busquedas).toBe(1)
})

function falsoBash(on: any, lineasPorArchivo = 400) {
  const estado = { corridas: 0, leidos: [] as string[] }
  on('session.cwd', () => ({ value: '/p' }))
  on('fs.exists', (_: any, e: any) => ({ value: e.path === '/p/.reposynapse/index.db' }))
  on('fs.read', (_: any, e: any) => {
    estado.leidos.push(e.path)
    return { value: lineas(lineasPorArchivo) }
  })
  on('tool.call', { tool: 'Bash' }, () => {
    estado.corridas++
    return { result: {} as any }
  })
  return estado
}

test('cat de código grande se rechaza siempre', async ($, on) => {
  const e = falsoBash(on)
  for (const command of ['cat src/a.ts', 'cd src && cat a.ts b.ts', 'rtk cat /p/a.php; echo fin']) {
    const r = await $.tool.call({ tool: 'Bash', command })
    expect(r.deny).toContain('reposynapse outline')
  }
  expect(e.corridas).toBe(0)
  expect(e.leidos).toContain('/p/src/b.ts')
})

test('cat de código corto, de otros archivos, con redirección o heredoc pasa', async ($, on) => {
  const e = falsoBash(on, 50)
  for (const command of ['cat a.ts', 'cat README.md', 'cat a.ts > copia.ts', "cat > a.ts <<'EOF'\nx\nEOF", 'cat a.ts | wc -l', "sed -n 1,40p a.ts"]) {
    await $.tool.call({ tool: 'Bash', command })
  }
  expect(e.corridas).toBe(6)
})

test('el primer grep o rg de código por Bash se rechaza y el siguiente pasa', async ($, on) => {
  const e = falsoBash(on)
  const r = await $.tool.call({ tool: 'Bash', command: 'cd /p && grep -rn "cart" src' })
  expect(r.deny).toContain('reposynapse search')
  await $.tool.call({ tool: 'Bash', command: 'rg cart' })
  expect(e.corridas).toBe(1)
})

test('grep que filtra una salida, un log o dependencias pasa', async ($, on) => {
  const e = falsoBash(on)
  for (const command of ['npm test | grep fail', 'grep error app.log', 'grep -rn x node_modules/a', 'rg x /otro/lado', 'grep -rn x ~/otro', 'grep -rn x $HOME/otro', 'git status']) {
    await $.tool.call({ tool: 'Bash', command })
  }
  expect(e.corridas).toBe(7)
})

test('si ya se usó reposynapse, Grep y grep pasan sin rechazo; un pedido nuevo vuelve a exigirlo', async ($, on) => {
  const e = falsoBash(on)
  on('tool.call', { tool: 'mcp__reposynapse__search' }, () => ({ result: {} as any }))
  on('prompt.submit', (_: any, p: any) => ({ text: p.text }))
  await $.tool.call({ tool: 'mcp__reposynapse__search', q: 'cart' } as any)
  await $.tool.call({ tool: 'Bash', command: 'rg cart' })
  expect(e.corridas).toBe(1)
  await $.prompt.submit({ text: 'otra pregunta' } as any)
  const r = await $.tool.call({ tool: 'Bash', command: 'rg cart' })
  expect(r.deny).toContain('reposynapse search')
})

test('usar la CLI de reposynapse también cuenta', async ($, on) => {
  const e = falsoBash(on)
  await $.tool.call({ tool: 'Bash', command: 'reposynapse query "cart"' })
  await $.tool.call({ tool: 'Bash', command: 'grep -rn cart src' })
  expect(e.corridas).toBe(2)
})

test('cada agente debe usar el índice: lo que usó otro no cuenta', async ($, on) => {
  const e = falsoBash(on)
  await $.tool.call({ tool: 'Bash', command: 'reposynapse search "cart"' })
  const r = await $.tool.call({ tool: 'Bash', command: 'grep -rn cart src', agentId: 'sub-1' } as any)
  expect(r.deny).toContain('reposynapse search')
  expect(e.corridas).toBe(1)
})

test('Go, Rust, Swift, Java y C# también son código', async ($, on) => {
  const e = falsoBash(on)
  for (const command of ['cat src/a.rs', 'cat a.go', 'cat A.swift', 'cat A.java', 'cat A.cs']) {
    const r = await $.tool.call({ tool: 'Bash', command })
    expect(r.deny).toContain('reposynapse outline')
  }
  expect(e.corridas).toBe(0)
})
