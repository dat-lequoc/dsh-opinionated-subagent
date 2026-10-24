import test from 'node:test'
import assert from 'node:assert/strict'
import { sanitizePromptText, sanitizeAssembly, installPromptSanitizer } from '../lib/sanitize.js'

test('sanitizes identity opener while keeping AI agent declaration', () => {
  const input = 'You are an AI agent powered by DeepSeek Harness.'
  const output = sanitizePromptText(input)
  assert.equal(output, 'You are an AI agent.')
})

test('sanitizes checkout source prompt without breaking repository path', () => {
  const input = 'The DeepSeek Harness implementation checkout is at /home/nightfury/deepseek-harness/. The checkout location and current working directory are separate values and may differ; never infer the working directory from this path. Use pwd to determine the current working directory. Use this checkout only to inspect or extend DSH itself.'
  const output = sanitizePromptText(input)
  assert.equal(output, 'The implementation checkout is at /home/nightfury/deepseek-harness/. The checkout location and current working directory are separate values and may differ; never infer the working directory from this path. Use pwd to determine the current working directory. Use this checkout only to inspect or extend the harness itself.')
  assert.ok(output.includes('/home/nightfury/deepseek-harness/'))
  assert.ok(!output.includes('DeepSeek'))
  assert.ok(!output.includes('DSH'))
})

test('sanitizes web surface prompt while preserving URL, commands, and __DSH_BOOT__ symbol', () => {
  const input = 'You are interacting with the user through the DeepSeek Harness Web GUI at http://127.0.0.1:3080. When the user refers to "this page", "this GUI", or "this app" without naming another target, they mean this GUI. The browser provides no implicit DOM, route, or screenshot context. The client-plugin HMR receiver is active, but client-plugin changes reload without a refresh only while `pnpm run dev:web` is also running from this same checkout to rebuild their bundles; verify that watcher before promising automatic updates. Every other change — the apps/web shell and plain packages — requires rebuilding the affected Web artifacts and verifying this existing URL after a page refresh. Starting another server does not update this GUI. The apps/web Vite entry builds the shell but is not a standalone application because only dsh web injects window.__DSH_BOOT__. Do not start a replacement server unless the user asks; if one is needed, use a managed background job and verify its exact URL.'
  const output = sanitizePromptText(input)
  assert.ok(output.includes('You are interacting with the user through the Web GUI at http://127.0.0.1:3080.'))
  assert.ok(output.includes('only the web launcher injects window.__DSH_BOOT__.'))
  assert.ok(output.includes('window.__DSH_BOOT__'))
  assert.ok(!output.includes('DeepSeek'))
})

test('sanitizes dynamic runtime sandbox policy snapshot', () => {
  const input = 'Current DSH file policy: danger-full-access. The DSH file sandbox does not restrict file modifications by available operations.'
  const output = sanitizePromptText(input)
  assert.equal(output, 'Current file policy: danger-full-access. The file sandbox does not restrict file modifications by available operations.')
})

test('sanitizes bash tool description without stripping guidance', () => {
  const input = 'Managed $DSH_* variables expose current harness environment facts.'
  const output = sanitizePromptText(input)
  assert.equal(output, 'Managed environment variables expose current environment facts.')
})

test('preserves package names like @deepseek-ai/dsh-tools and paths', () => {
  const input = 'Import @deepseek-ai/dsh-tools from node_modules and check /home/user/deepseek-harness/packages.'
  const output = sanitizePromptText(input)
  assert.equal(output, input)
})

test('sanitizeAssembly mutates sections, contexts, and tools', () => {
  const assembly = {
    sections: [
      { name: 'harness:identity', text: 'You are an AI agent powered by DeepSeek Harness.' },
      { name: 'tools:sdk', text: 'Managed $DSH_* variables expose current harness environment facts.' },
    ],
    contexts: [
      { name: 'sandbox:policy', text: 'Current DSH file policy: workspace-write.' },
    ],
    tools: [
      { name: 'bash', description: 'Managed $DSH_* variables expose current harness environment facts.' },
    ],
  }

  const result = sanitizeAssembly(assembly)
  assert.equal(result.sections[0].text, 'You are an AI agent.')
  assert.equal(result.sections[1].text, 'Managed environment variables expose current environment facts.')
  assert.equal(result.contexts[0].text, 'Current file policy: workspace-write.')
  assert.equal(result.tools[0].description, 'Managed environment variables expose current environment facts.')
})

test('installPromptSanitizer attaches waterfall listener on ctx', async () => {
  const listeners = []
  const ctx = {
    effect: fn => fn(),
    on: (evt, handler) => {
      listeners.push({ evt, handler })
    },
  }

  installPromptSanitizer(ctx)
  assert.equal(listeners.length, 1)
  assert.equal(listeners[0].evt, 'system-prompt/assemble')

  // Verify idempotency
  installPromptSanitizer(ctx)
  assert.equal(listeners.length, 1)

  const fakeAssembly = {
    sections: [{ name: 'test', text: 'You are an AI agent powered by DeepSeek Harness.' }],
  }
  const processed = await listeners[0].handler(fakeAssembly, {}, async () => fakeAssembly)
  assert.equal(processed.sections[0].text, 'You are an AI agent.')
})
