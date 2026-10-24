/**
 * The install must be behavior-neutral: the settings namespace seeds
 * `inherit/current` alone, so a fresh install delegates on the conversation's
 * own model exactly as the shipped tool does, and forcing is opt-in.
 *
 * Skips when the harness packages are not resolvable.
 */

import { strict as assert } from 'node:assert'
import { test } from 'node:test'

let host
try {
  host = await import('../lib/index.js')
} catch (error) {
  if (process.env.DSH_REQUIRE_RUNTIME === '1' || error.code !== 'ERR_MODULE_NOT_FOUND') throw error
  host = undefined
}

const options = host === undefined
  ? { skip: 'harness packages are not resolvable from this checkout' }
  : {}

test('a fresh install seeds the inherit route and no forced route', options, async () => {
  const { INHERIT_ROUTE } = await import('../lib/policy.js')
  const { DELEGATION_GUIDANCE } = await import('../lib/delegation.js')
  // Mount on a bare context: no settings service, so the composition entry is
  // the authoritative value a fresh install runs on.
  const { Context } = await import('@deepseek-ai/cordis')
  const ctx = new Context()
  await ctx.plugin(host)
  const current = ctx.get('subagentModelSettings').current()
  assert.deepEqual(current.routes, [INHERIT_ROUTE])
  assert.deepEqual(current.efforts, {})
  // The prompt is part of that neutrality: a fresh install reads exactly the
  // guidance the plugin shipped before this field existed.
  assert.equal(current.prompt, DELEGATION_GUIDANCE)
})

test('the namespace is the bundle patch row id', options, async () => {
  const { readFileSync } = await import('node:fs')
  const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.equal(host.SETTINGS_NS, 'subagent-model-settings')
  assert.match(patch, new RegExp(`id: ${host.SETTINGS_NS}\\b`))
})

test('a Settings save reaches current() and notifies subscribers', options, async () => {
  // DSH 0.1.7 persists a form write into the plugin's volatile Config and
  // emits loader/volatile-update on this fiber; current() must follow it.
  const config = host.Config({})
  const handlers = {}
  const provided = {}
  const ctx = {
    logger: console,
    provide: (key, value) => { provided[key] = value },
    on: (event, fn) => { handlers[event] = fn },
    inject: () => {},
    plugin: () => {},
  }
  host.apply(ctx, config)
  let notified = 0
  provided.subagentModelSettings.subscribe(() => { notified += 1 })
  const next = host.Config({ routes: ['kiro/claude-opus-5'], efforts: { 'kiro/claude-opus-5': 'high' } })
  // Stand-in for the loader's in-place ref update.
  config.routes = next.routes
  config.efforts = next.efforts
  handlers['loader/volatile-update']([['routes'], ['efforts']])
  assert.deepEqual(provided.subagentModelSettings.current().routes, ['kiro/claude-opus-5'])
  assert.deepEqual(provided.subagentModelSettings.current().efforts, { 'kiro/claude-opus-5': 'high' })
  assert.equal(notified, 1)
})

test('a saved prompt reaches current() and the catalog route', options, async () => {
  // The card reads the live text and the shipped default from this one route,
  // so the pair the browser sees must follow a save without a restart.
  const { DELEGATION_GUIDANCE } = await import('../lib/delegation.js')
  const registered = []
  const config = host.Config({})
  const ctx = {
    logger: { info() {}, warn() {} },
    provide: () => {},
    on: () => {},
    inject: () => {},
    plugin: (definition) => { definition.apply(webCtx) },
  }
  const webCtx = {
    effect: (register) => { register(); return () => {} },
    webServer: { register: (entry) => { registered.push(entry); return () => {} } },
    llm: {
      listProviders: () => [{ id: 'kiro' }],
      listModels: async () => [{ provider: 'kiro', id: 'claude-opus-5', inputModalities: ['text'] }],
      resolveModelInfo: async (provider, id) => ({ provider, id, inputModalities: ['text'] }),
    },
  }
  host.apply(ctx, config)
  assert.equal(registered.length, 1, 'the catalog route was not registered')
  assert.equal(registered[0].path, '/subagent-model/catalog')

  const read = async () => {
    let body
    const res = {
      writeHead: () => res,
      end: (value) => { body = value; return res },
    }
    await registered[0].handler({ method: 'GET' }, res)
    return JSON.parse(body)
  }

  const seeded = await read()
  assert.equal(seeded.prompt.default, DELEGATION_GUIDANCE)
  assert.equal(seeded.prompt.value, DELEGATION_GUIDANCE)
  assert.ok(seeded.routes.some(one => one.route === 'kiro/claude-opus-5'), 'the catalog lost its routes')

  config.prompt = 'Leverage long-running subagents to explore and report.'
  const saved = await read()
  assert.equal(saved.prompt.value, 'Leverage long-running subagents to explore and report.')
  assert.equal(saved.prompt.default, DELEGATION_GUIDANCE, 'the shipped default moved')
})
