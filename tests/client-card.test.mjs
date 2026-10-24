/**
 * The browser card, exercised without a browser.
 *
 * The card is a lazy-CJS factory artifact, so the test supplies a minimal module
 * loader and a React stub that records the element tree. That is enough to assert
 * the facts that matter: it registers into the right slot under the right key,
 * it stages edits instead of writing per keystroke, Save writes both fields
 * through the revision-fenced scope, and a removed route takes its effort with it.
 *
 * The prompt editor is exercised the same way, with the shipped default arriving
 * over the catalog route rather than being restated in the card.
 */

import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SOURCE = join(import.meta.dirname, '..', 'lib', 'client.js')

/** A React stub recording createElement calls as a plain tree. */
function reactStub() {
  const hooks = { state: [], effects: [] }
  let cursor = 0
  const stub = {
    createElement: (type, props, ...children) => ({
      type,
      props: props ?? {},
      children: children.flat(Infinity).filter(one => one !== null && one !== undefined && one !== false),
    }),
    useState(initial) {
      const index = cursor++
      if (hooks.state.length <= index) hooks.state.push(initial)
      return [hooks.state[index], (next) => { hooks.state[index] = next }]
    },
    useEffect(fn) { hooks.effects.push(fn) },
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
    reset() { cursor = 0 },
  }
  return { stub, hooks }
}

/** Load the card factory and return its registration plus a render helper. */
function loadCard(scope) {
  const { stub, hooks } = reactStub()
  const registrations = []
  const injected = []
  const loaded = []
  const requested = []
  globalThis.window = {
    __ModuleLoader__: {
      load: (entry) => { loaded.push(entry) },
    },
  }
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      routes: CATALOG,
      prompt: { value: PROMPT_DEFAULT, default: PROMPT_DEFAULT },
    }),
  })

  const code = readFileSync(SOURCE, 'utf8')
  // eslint-disable-next-line no-new-func -- the artifact is a script, by format.
  new Function(code)()
  assert.equal(loaded.length, 1, 'the artifact registered no module')
  const ns = loaded[0].factory(name => {
    if (name === 'react') return stub
    throw new Error(`unexpected require: ${name}`)
  })

  const ctx = {
    slots: {
      inject: (name, run) => { injected.push(name); run() },
      register: (options, Component) => { registrations.push({ options, Component }); return () => {} },
    },
    configForms: { get: (id) => { requested.push(id); return scope } },
  }
  ns.apply(ctx)
  return {
    ns,
    injected,
    registrations,
    requested,
    render(Component) {
      stub.reset()
      hooks.effects.length = 0
      return { tree: Component(), hooks, stub }
    },
  }
}

const CATALOG = [
  { route: 'inherit/current', inherit: true, modalities: [] },
  { route: 'kiro/claude-opus-5', name: 'Claude Opus 5', modalities: ['text', 'image'], efforts: ['low', 'high'] },
  { route: 'deepseek/deepseek-chat', name: 'DeepSeek Chat', modalities: ['text'] },
]

/** The shipped delegation prompt, as the host route serves it. */
const PROMPT_DEFAULT = 'Delegate bounded work instead of doing it here.'
/** A user-authored replacement, as saved in the profile patch. */
const CUSTOM_PROMPT = 'Leverage long-running subagents to explore, then report with diffs.'

/** The card component, the one registration every render helper needs. */
function cardOf(card) {
  return card.registrations.find(one => one.options.name === 'settings.plugins.tab').Component
}

/**
 * Run the mount effects and let the catalog fetch settle.
 *
 * The React stub records effects instead of running them, and its `useState`
 * writes land in the recorded hook state, so the next render is what observes
 * the fetched payload — exactly like a browser re-render after a fetch resolves.
 */
async function settle(render) {
  for (const effect of [...render.hooks.effects]) effect()
  await new Promise(resolve => setTimeout(resolve, 0))
}

/** The rendered prompt box. */
function promptBox(tree) {
  return flatten(tree).find(one => one.type === 'textarea')
}

/** A rendered button by its label. */
function button(tree, label) {
  return flatten(tree).find(one => one.type === 'button' && one.children.includes(label))
}

/** Collect every node of a rendered tree. */
function flatten(node, out = []) {
  if (node === null || typeof node !== 'object') return out
  out.push(node)
  for (const child of node.children ?? []) flatten(child, out)
  return out
}

/** All rendered text, joined. */
function textOf(node) {
  return flatten(node)
    .flatMap(one => one.children.filter(child => typeof child === 'string'))
    .join(' ')
}

function makeScope(value, writable = true) {
  const writes = []
  const revisions = []
  return {
    writes,
    revisions,
    value,
    writable,
    /** Stand-in for the settings document arriving or changing under the card. */
    set(next) { this.value = next },
    subscribe: () => () => {},
    getSnapshot() { return { value: this.value, writable: this.writable, revision: 7 } },
    // The DSH 0.1.7 ConfigForm contract: one atomic op list, revision-fenced,
    // resolving false (not throwing) when the Host refuses it.
    mutate: async (ops, revision) => {
      revisions.push(revision)
      for (const op of ops) writes.push([op.path[0], op.value])
      return true
    },
  }
}

test('the card registers into settings.plugins.tab under its namespace', () => {
  const { injected, registrations } = loadCard(makeScope({}))
  assert.deepEqual(injected, ['settings.plugins.tab', 'tool.call.toolview'])
  const card = registrations.find(one => one.options.name === 'settings.plugins.tab')
  assert.ok(card !== undefined, 'no settings card registration')
  assert.equal(card.options.id, 'dsh-subagent-model')
  const toolview = registrations.find(one => one.options.name === 'tool.call.toolview')
  assert.ok(toolview !== undefined, 'no subagent toolview registration')
  assert.equal(toolview.options.priority, -1)
})

test('the plugin declares only what cordis loading needs', () => {
  const { ns } = loadCard(makeScope({}))
  assert.deepEqual(Object.keys(ns).sort(), ['apply', 'inject'])
  assert.deepEqual(ns.inject, ['slots', 'configForms'])
})

test('a seeded install reports inheriting, not forcing', () => {
  const card = loadCard(makeScope({ routes: ['inherit/current'], efforts: {} }))
  const { tree } = card.render(card.registrations.find(one => one.options.name === "settings.plugins.tab").Component)
  assert.match(textOf(tree), /Inheriting/)
  assert.doesNotMatch(textOf(tree), /Forcing/)
})

test('removing the inherit route reports forcing', () => {
  const card = loadCard(makeScope({ routes: ['kiro/claude-opus-5'], efforts: {} }))
  const { tree } = card.render(card.registrations.find(one => one.options.name === "settings.plugins.tab").Component)
  assert.match(textOf(tree), /Forcing/)
  assert.match(textOf(tree), /never inherits/)
})

test('an empty allowlist says delegation is disabled', () => {
  const card = loadCard(makeScope({ routes: [], efforts: {} }))
  const { tree } = card.render(card.registrations.find(one => one.options.name === "settings.plugins.tab").Component)
  assert.match(textOf(tree), /delegation is disabled/)
})

test('a read-only settings document disables the controls and says so', () => {
  const card = loadCard(makeScope({ routes: ['inherit/current'], efforts: {} }, false))
  const { tree } = card.render(card.registrations.find(one => one.options.name === "settings.plugins.tab").Component)
  assert.match(textOf(tree), /read-only/)
  const selects = flatten(tree).filter(one => one.type === 'select')
  assert.ok(selects.length > 0, 'rendered no controls')
  assert.ok(selects.every(one => one.props.disabled === true), 'a control stayed enabled')
  assert.equal(promptBox(tree).props.disabled, true, 'the prompt box stayed editable')
  assert.equal(button(tree, 'Reset to default').props.disabled, true, 'Reset stayed enabled')
})

// ------------------------------------------------------------ prompt editor

test('the prompt box shows the text the model receives right now', async () => {
  const card = loadCard(makeScope({ routes: ['inherit/current'], efforts: {}, prompt: CUSTOM_PROMPT }))
  const first = card.render(cardOf(card))
  await settle(first)
  const { tree } = card.render(cardOf(card))
  assert.equal(promptBox(tree).props.value, CUSTOM_PROMPT)
  assert.match(textOf(tree), /Custom — Reset to default restores the shipped text/)
})

test('an unset prompt shows the shipped default served by the host route', async () => {
  const card = loadCard(makeScope({ routes: ['inherit/current'], efforts: {} }))
  const first = card.render(cardOf(card))
  // Nothing has answered yet, so the card must not claim the prompt is empty.
  assert.equal(promptBox(first.tree).props.value, '')
  assert.match(textOf(first.tree), /Waiting for the settings document/)
  assert.equal(button(first.tree, 'Reset to default').props.disabled, true, 'Reset could fire with no default')

  await settle(first)
  const second = card.render(cardOf(card))
  assert.equal(promptBox(second.tree).props.value, PROMPT_DEFAULT)
  assert.match(textOf(second.tree), /Shipped default/)
  // Already the shipped text, so there is nothing to reset — staging a no-op
  // would otherwise light up Save for no change at all.
  assert.equal(button(second.tree, 'Reset to default').props.disabled, true)
})

test('typing in the prompt box stages the text without writing it', async () => {
  const scope = makeScope({ routes: ['inherit/current'], efforts: {}, prompt: CUSTOM_PROMPT })
  const card = loadCard(scope)
  const first = card.render(cardOf(card))
  await settle(first)

  const second = card.render(cardOf(card))
  promptBox(second.tree).props.onChange({ target: { value: 'Steer with diffs.' } })
  assert.deepEqual(scope.writes, [], 'a keystroke reached the document')

  const third = card.render(cardOf(card))
  assert.equal(promptBox(third.tree).props.value, 'Steer with diffs.')
  assert.match(textOf(third.tree), /Edited — Save to apply/)
})

test('Save writes the prompt only when it changed', async () => {
  const scope = makeScope({ routes: ['inherit/current'], efforts: {}, prompt: CUSTOM_PROMPT })
  const card = loadCard(scope)
  const first = card.render(cardOf(card))
  await settle(first)

  // A route edit alone must not restate the prompt: writing the unchanged text
  // into the profile patch would freeze it against a later plugin upgrade.
  const second = card.render(cardOf(card))
  button(second.tree, 'Remove').props.onClick()
  const third = card.render(cardOf(card))
  await button(third.tree, 'Save').props.onClick()
  assert.deepEqual(scope.writes.map(([field]) => field), ['efforts', 'routes'])

  // An actual edit adds exactly one op, last.
  const afterRouteSave = scope.writes.length
  promptBox(card.render(cardOf(card)).tree).props.onChange({ target: { value: 'Steer with diffs.' } })
  await button(card.render(cardOf(card)).tree, 'Save').props.onClick()
  assert.deepEqual(scope.writes.slice(afterRouteSave).map(([field]) => field), ['efforts', 'routes', 'prompt'])
  assert.equal(scope.writes[afterRouteSave + 2][1], 'Steer with diffs.')
})

test('clearing the prompt box saves an empty prompt, which mutes the section', async () => {
  const scope = makeScope({ routes: ['inherit/current'], efforts: {}, prompt: CUSTOM_PROMPT })
  const card = loadCard(scope)
  const first = card.render(cardOf(card))
  await settle(first)
  promptBox(card.render(cardOf(card)).tree).props.onChange({ target: { value: '' } })
  const staged = card.render(cardOf(card))
  assert.match(textOf(staged.tree), /Empty — no guidance section is injected/)
  await button(staged.tree, 'Save').props.onClick()
  assert.deepEqual(scope.writes.map(([field]) => field), ['efforts', 'routes', 'prompt'])
  assert.equal(scope.writes[2][1], '')
})

test('Reset to default stages the shipped text, and Save applies it', async () => {
  const scope = makeScope({ routes: ['inherit/current'], efforts: {}, prompt: CUSTOM_PROMPT })
  const card = loadCard(scope)
  const first = card.render(cardOf(card))
  await settle(first)

  const withCustom = card.render(cardOf(card))
  assert.equal(button(withCustom.tree, 'Reset to default').props.disabled, false, 'Reset was inert')
  button(withCustom.tree, 'Reset to default').props.onClick()
  const staged = card.render(cardOf(card))
  assert.equal(promptBox(staged.tree).props.value, PROMPT_DEFAULT)
  assert.match(textOf(staged.tree), /Reset staged — Save to apply/)
  assert.deepEqual(scope.writes, [], 'Reset wrote before Save')
  await button(staged.tree, 'Save').props.onClick()
  assert.deepEqual(scope.writes.map(([field]) => field), ['efforts', 'routes', 'prompt'])
  assert.equal(scope.writes[2][1], PROMPT_DEFAULT)
})

test('the prompt box keeps the saved text when the catalog route fails', async () => {
  const card = loadCard(makeScope({ routes: ['inherit/current'], efforts: {}, prompt: CUSTOM_PROMPT }))
  globalThis.fetch = async () => { throw new Error('offline') }
  const first = card.render(cardOf(card))
  await settle(first)
  const second = card.render(cardOf(card))
  assert.equal(promptBox(second.tree).props.value, CUSTOM_PROMPT, 'lost the saved prompt')
  assert.equal(button(second.tree, 'Reset to default').props.disabled, true, 'Reset without a default')
})

test('a Host that serves no prompt default leaves the editor inert and writes no prompt', async () => {
  // A bundle updated before its Host restarted: the route answers routes only.
  // A route edit must still save, and must not emit an op that Host rejects.
  const scope = makeScope({ routes: ['inherit/current'], efforts: {}, prompt: CUSTOM_PROMPT })
  const card = loadCard(scope)
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ routes: CATALOG }) })
  const first = card.render(cardOf(card))
  await settle(first)

  const second = card.render(cardOf(card))
  assert.equal(promptBox(second.tree).props.value, CUSTOM_PROMPT)
  assert.equal(button(second.tree, 'Reset to default').props.disabled, true, 'Reset without a default')
  assert.match(textOf(second.tree), /shipped default has not loaded/)

  button(second.tree, 'Remove').props.onClick()
  const third = card.render(cardOf(card))
  await button(third.tree, 'Save').props.onClick()
  assert.deepEqual(scope.writes.map(([field]) => field), ['efforts', 'routes'])
})

test('a Host with no prompt field at all says so instead of waiting forever', async () => {
  // The bundle updated before the Host restarted, and nothing is saved yet: the
  // card must name the real cause rather than claim the document is loading.
  const card = loadCard(makeScope({ routes: ['inherit/current'], efforts: {} }))
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ routes: CATALOG }) })
  const first = card.render(cardOf(card))
  await settle(first)
  const second = card.render(cardOf(card))
  const text = textOf(second.tree)
  assert.match(text, /does not report a delegation prompt/)
  assert.match(text, /Restart DSH after updating this plugin/)
  assert.doesNotMatch(text, /Waiting for the settings document/)
})

test('a route edit staged before the document loads never mutes the prompt', async () => {
  // Regression: seeding the prompt draft from a not-yet-loaded value turned a
  // route edit into a silent `prompt: ""` write, wiping the saved guidance for
  // a user who only touched the allowlist — and blanking the box on the way.
  const scope = makeScope({})
  const card = loadCard(scope)
  const first = card.render(cardOf(card))
  // Nothing has answered yet; the fallback list still renders a route.
  button(first.tree, 'Remove').props.onClick()
  await settle(first)

  // The settings document and the catalog arrive afterwards.
  scope.set({ routes: ['inherit/current'], efforts: {}, prompt: CUSTOM_PROMPT })
  const second = card.render(cardOf(card))
  assert.equal(promptBox(second.tree).props.value, CUSTOM_PROMPT, 'a route edit blanked the saved prompt')
  assert.match(textOf(second.tree), /Custom — Reset to default restores the shipped text/)

  await button(second.tree, 'Save').props.onClick()
  assert.deepEqual(scope.writes.map(([field]) => field), ['efforts', 'routes'], 'a route edit wrote the prompt')
})

test('Discard drops a staged prompt edit without writing anything', async () => {
  const scope = makeScope({ routes: ['inherit/current'], efforts: {}, prompt: CUSTOM_PROMPT })
  const card = loadCard(scope)
  const first = card.render(cardOf(card))
  await settle(first)

  promptBox(card.render(cardOf(card)).tree).props.onChange({ target: { value: 'Half-typed replac' } })
  const staged = card.render(cardOf(card))
  assert.match(textOf(staged.tree), /Edited — Save to apply/)
  button(staged.tree, 'Discard').props.onClick()

  const discarded = card.render(cardOf(card))
  assert.equal(promptBox(discarded.tree).props.value, CUSTOM_PROMPT)
  assert.match(textOf(discarded.tree), /Custom — Reset to default restores the shipped text/)
  assert.deepEqual(scope.writes, [], 'Discard wrote something')
})

test('nothing is written until Save, and Save writes both fields', async () => {
  const scope = makeScope({ routes: ['kiro/claude-opus-5'], efforts: { 'kiro/claude-opus-5': 'high' } })
  const card = loadCard(scope)
  const first = card.render(card.registrations.find(one => one.options.name === "settings.plugins.tab").Component)
  // Rendering and reading alone must not touch the document.
  assert.deepEqual(scope.writes, [])

  // Stage a removal through the rendered Remove button.
  const remove = flatten(first.tree).find(one => one.type === 'button' && one.children.includes('Remove'))
  remove.props.onClick()

  // Re-render with the staged draft, then Save.
  const second = card.render(card.registrations.find(one => one.options.name === "settings.plugins.tab").Component)
  const save = flatten(second.tree).find(one => one.type === 'button' && one.children.includes('Save'))
  await save.props.onClick()

  // efforts is written BEFORE routes, so a route is never allowed for one commit
  // without the effort the tool will read for it.
  assert.deepEqual(scope.writes.map(([field]) => field), ['efforts', 'routes'])
  assert.deepEqual(scope.writes[1][1], [], 'the route was not removed')
  assert.deepEqual(scope.writes[0][1], {}, 'a removed route kept its effort')
})

test('a provider-default effort is not persisted as a value', async () => {
  const scope = makeScope({ routes: ['kiro/claude-opus-5'], efforts: {} })
  const card = loadCard(scope)
  const first = card.render(card.registrations.find(one => one.options.name === "settings.plugins.tab").Component)
  // Stage an explicit provider-default choice on the effort select.
  const select = flatten(first.tree).find(one => one.type === 'select' && one.props.value === 'provider/default')
  select.props.onChange({ target: { value: 'provider/default' } })
  const second = card.render(card.registrations.find(one => one.options.name === "settings.plugins.tab").Component)
  const save = flatten(second.tree).find(one => one.type === 'button' && one.children.includes('Save'))
  await save.props.onClick()
  assert.deepEqual(scope.writes[0][1], {}, 'provider/default was stored as a value')
})

test('a configured effort the catalog no longer advertises stays visible', () => {
  const card = loadCard(makeScope({
    routes: ['deepseek/deepseek-chat'],
    efforts: { 'deepseek/deepseek-chat': 'ultra' },
  }))
  const { tree } = card.render(card.registrations.find(one => one.options.name === "settings.plugins.tab").Component)
  assert.match(textOf(tree), /ultra \(not advertised\)/)
})

test('every theme token the card names is one the Theme provider publishes', () => {
  // The card draws its own chrome, so a token TYPO cannot fail loudly: CSS
  // falls through to the literal fallback beside it, and those fallbacks are
  // light-theme colors — a wrong name renders the whole card as near-black text
  // on a dark surface while the shipped cards around it look right. This pins
  // the names against the published `--dsw-alias-*` set.
  const published = new Set([
    '--dsw-alias-bg-base',
    '--dsw-alias-bg-layer-1',
    '--dsw-alias-bg-layer-2',
    '--dsw-alias-bg-overlay',
    '--dsw-alias-border-l1',
    '--dsw-alias-border-l2',
    '--dsw-alias-brand-primary',
    '--dsw-alias-label-primary',
    '--dsw-alias-label-secondary',
    '--dsw-alias-state-error-primary',
    '--dsw-alias-state-success-primary',
    '--dsw-alias-state-warn-primary',
    '--dsw-specific-sidebar-fill',
  ])
  const source = readFileSync(SOURCE, 'utf8')
  const named = [...source.matchAll(/var\((--[a-z0-9-]+)/g)].map(m => m[1])
  assert.ok(named.length > 0, 'the card names no theme tokens at all')
  const invented = [...new Set(named)].filter(one => !published.has(one))
  assert.deepEqual(invented, [], `card names unpublished theme tokens: ${invented.join(', ')}`)
})

test('no control is left on a transparent background', () => {
  // A native <select> paints its own popup surface and a transparent control
  // shows the browser default (white) under a dark theme.
  const source = readFileSync(SOURCE, 'utf8')
  assert.equal(
    /background:\s*'transparent'/.test(source),
    false,
    'a control still sets background: transparent',
  )
})

test('Save is one revision-fenced write against the patch-row form', async () => {
  // Regression: DSH 0.1.7 keys Settings forms by patch row id, so the old
  // `dsh-subagent-model` namespace resolved to no form and every save vanished.
  const scope = makeScope({ routes: ['inherit/current'], efforts: {} })
  const card = loadCard(scope)
  assert.deepEqual(card.requested, ['subagent-model-settings'])
  const first = card.render(card.registrations.find(one => one.options.name === 'settings.plugins.tab').Component)
  flatten(first.tree).find(one => one.type === 'button' && one.children.includes('Remove')).props.onClick()
  const second = card.render(card.registrations.find(one => one.options.name === 'settings.plugins.tab').Component)
  await flatten(second.tree).find(one => one.type === 'button' && one.children.includes('Save')).props.onClick()
  assert.deepEqual(scope.revisions, [7], 'save was not a single write fenced by the read revision')
})

test('a Host-refused save keeps the staged values and says so', async () => {
  const scope = makeScope({ routes: ['kiro/claude-opus-5'], efforts: {} })
  scope.mutate = async () => false
  const card = loadCard(scope)
  const first = card.render(card.registrations.find(one => one.options.name === "settings.plugins.tab").Component)
  flatten(first.tree).find(one => one.type === 'button' && one.children.includes('Remove')).props.onClick()
  const second = card.render(card.registrations.find(one => one.options.name === "settings.plugins.tab").Component)
  await flatten(second.tree).find(one => one.type === 'button' && one.children.includes('Save')).props.onClick()
  const third = card.render(card.registrations.find(one => one.options.name === "settings.plugins.tab").Component)
  assert.match(textOf(third.tree), /Save failed/)
})

test('a failed save keeps the staged values and says so', async () => {
  const scope = makeScope({ routes: ['kiro/claude-opus-5'], efforts: {} })
  scope.mutate = async () => { throw new Error('transport') }
  const card = loadCard(scope)
  const first = card.render(card.registrations.find(one => one.options.name === "settings.plugins.tab").Component)
  flatten(first.tree).find(one => one.type === 'button' && one.children.includes('Remove')).props.onClick()
  const second = card.render(card.registrations.find(one => one.options.name === "settings.plugins.tab").Component)
  await flatten(second.tree).find(one => one.type === 'button' && one.children.includes('Save')).props.onClick()
  const third = card.render(card.registrations.find(one => one.options.name === "settings.plugins.tab").Component)
  assert.match(textOf(third.tree), /Save failed/)
})

// --------------------------------------------------------------- toolview row

/** The row registration, and a render helper for one call block. */
function loadRow() {
  const card = loadCard(makeScope({}))
  const row = card.registrations.find(one => one.options.name === 'tool.call.toolview')
  assert.ok(row !== undefined, 'no toolview registration')
  return {
    row,
    render(block, extra = {}) {
      return card.render(() => row.Component({ toolName: 'subagent', block, ...extra })).tree
    },
  }
}

const RUNNING = { callId: 'c1', name: 'subagent', argsRaw: JSON.stringify({ description: 'Ship the client', model: 'antigravity/gemini-3.7-flash' }) }
const SETTLED = { kind: 'tool-result', callId: 'c1', name: 'subagent', isError: false, argsRaw: RUNNING.argsRaw }
const FAILED = { ...SETTLED, isError: true }

test('the row claims the subagent tool name', () => {
  const { row } = loadRow()
  assert.equal(row.options.name, 'tool.call.toolview')
  assert.equal(row.options.key, 'subagent')
})

test('the row names the route the child runs on', () => {
  const { render } = loadRow()
  const text = textOf(render(RUNNING))
  assert.match(text, /Subagent/)
  assert.match(text, /antigravity\/gemini-3\.7-flash/)
  assert.match(text, /Ship the client/)
})

test('a running call, a success and a failure are visually distinct', () => {
  const { render } = loadRow()
  const dot = tree => flatten(tree).find(one => one.props['aria-hidden'] === true)
  const running = dot(render(RUNNING)).props.style.background
  const ok = dot(render(SETTLED)).props.style.background
  const failed = dot(render(FAILED)).props.style.background
  assert.notEqual(running, ok)
  assert.notEqual(ok, failed)
  assert.equal(flatten(render(FAILED))[0].props['data-state'], 'error')
  assert.equal(flatten(render(RUNNING))[0].props['data-state'], 'running')
})

test('an unreadable argument string claims no model', () => {
  const { render } = loadRow()
  // A truncated streaming argument: the row must not invent a route.
  const text = textOf(render({ callId: 'c1', name: 'subagent', argsRaw: '{"description":"x","mod' }))
  assert.match(text, /Subagent/)
  assert.doesNotMatch(text, /gemini/)
})

test('a call from the shipped frontend renders without a model claim', () => {
  const { render } = loadRow()
  // The shipped tool has no `model` argument at all.
  const text = textOf(render({ callId: 'c1', name: 'subagent', argsRaw: JSON.stringify({ description: 'Do a thing', prompt: 'p' }) }))
  assert.match(text, /Do a thing/)
  assert.doesNotMatch(text, /\//, 'rendered something route-shaped')
})

test('already-parsed arguments are accepted too', () => {
  const { render } = loadRow()
  const text = textOf(render({ callId: 'c1', name: 'subagent', args: { model: 'kiro/claude-opus-5', description: 'd' } }))
  assert.match(text, /kiro\/claude-opus-5/)
})

test('the details affordance appears only when the owner supplies one', () => {
  const { render } = loadRow()
  const withInspect = flatten(render(SETTLED, { inspect: () => {} })).filter(one => one.type === 'button')
  const without = flatten(render(SETTLED)).filter(one => one.type === 'button')
  assert.equal(withInspect.length, 1)
  assert.equal(without.length, 0)
})

test('the details button invokes the owner callback', () => {
  const { render } = loadRow()
  let called = 0
  const button = flatten(render(SETTLED, { inspect: () => { called += 1 } })).find(one => one.type === 'button')
  button.props.onClick()
  assert.equal(called, 1)
})
