/**
 * The delegation guidance: where it sits, when it renders, and what it must say.
 *
 * The rendering rule is the interesting part. A delegated child has no
 * delegation tool by construction, so a guidance section that ignored scope
 * would tell every child to delegate — the one agent that cannot.
 */

import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  createDelegationGuidance,
  DELEGATION_GUIDANCE,
  DELEGATION_SECTION,
  guidanceText,
} from '../lib/delegation.js'

function harness({ order = 2800, callable = () => true, withPrompt = true, withOrder = true } = {}) {
  const registered = []
  const cleanups = []
  const ctx = {
    get(name) {
      if (name === 'tools') {
        return { get: (tool, scope) => (callable(tool, scope) ? { name: tool } : undefined) }
      }
      if (name === 'systemPrompt' && withPrompt) {
        return {
          ...(withOrder ? { getSectionOrder: () => order } : {}),
          section: (entry) => { registered.push(entry) },
        }
      }
      return undefined
    },
    effect(register) {
      const cleanup = register()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return () => {}
    },
  }
  return { ctx, registered, cleanups }
}

test('registers one section at the subagent tool seat', () => {
  const guidance = createDelegationGuidance()
  const { ctx, registered } = harness()
  guidance.announce('subagent')
  assert.equal(guidance.install(ctx), true)
  assert.equal(registered.length, 1)
  assert.equal(registered[0].name, DELEGATION_SECTION)
  assert.equal(registered[0].order, 2800)
})

test('registers once however many tool rows announce', () => {
  // Two rows of this plugin mount in one scope, where a second section of the
  // same name throws; announcing is their only job.
  const guidance = createDelegationGuidance()
  const first = harness()
  const second = harness()
  guidance.announce('subagent')
  guidance.announce('subagent_fork')
  assert.equal(guidance.install(first.ctx), true)
  assert.equal(guidance.install(second.ctx), false)
  assert.equal(first.registered.length, 1)
  assert.equal(second.registered.length, 0)
  assert.deepEqual(guidance.announced(), ['subagent', 'subagent_fork'])
})

test('renders the guidance where either announced tool is callable', () => {
  const guidance = createDelegationGuidance()
  const { ctx, registered } = harness({ callable: (_tool, scope) => scope?.agent === 'parent' })
  guidance.announce('subagent')
  guidance.announce('subagent_fork')
  guidance.install(ctx)
  assert.equal(registered[0].text({ scope: { agent: 'parent' } }), DELEGATION_GUIDANCE)
})

test('renders nothing for a scope that cannot see the tool', () => {
  // A delegated child is exactly this: same plugin, no delegation tool.
  const guidance = createDelegationGuidance()
  const { ctx, registered } = harness({ callable: () => false })
  guidance.announce('subagent')
  guidance.install(ctx)
  assert.equal(registered[0].text({ scope: { agent: 'child' } }), '')
  assert.equal(registered[0].text({}), '')
})

test('renders nothing before any row announces a tool', () => {
  const guidance = createDelegationGuidance()
  const { ctx, registered } = harness()
  guidance.install(ctx)
  assert.equal(registered[0].text({}), '')
})

test('renders the prompt the user configured instead of the shipped text', () => {
  const guidance = createDelegationGuidance()
  const { ctx, registered } = harness()
  guidance.announce('subagent')
  guidance.install(ctx, { prompt: () => 'Delegate the boring parts.' })
  assert.equal(registered[0].text({}), 'Delegate the boring parts.')
})

test('re-reads the prompt at assembly time, so a save needs no restart', () => {
  // The section is registered once per profile; the text must be read per
  // assembly or a Settings edit would only reach a fresh Host process.
  let text = 'First wording.'
  const guidance = createDelegationGuidance()
  const { ctx, registered } = harness()
  guidance.announce('subagent')
  guidance.install(ctx, { prompt: () => text })
  assert.equal(registered[0].text({}), 'First wording.')
  text = 'Second wording.'
  assert.equal(registered[0].text({}), 'Second wording.')
})

test('a blank configured prompt renders nothing at all', () => {
  // Clearing the box in Settings is how the section is switched off.
  for (const blank of ['', '   ', '\n\t ']) {
    const guidance = createDelegationGuidance()
    const { ctx, registered } = harness()
    guidance.announce('subagent')
    guidance.install(ctx, { prompt: () => blank })
    assert.equal(registered[0].text({}), '', `a blank prompt (${JSON.stringify(blank)}) still rendered`)
  }
})

test('an absent prompt setting falls back to the shipped guidance', () => {
  const guidance = createDelegationGuidance()
  const { ctx, registered } = harness()
  guidance.announce('subagent')
  guidance.install(ctx, { prompt: () => undefined })
  assert.equal(registered[0].text({}), DELEGATION_GUIDANCE)
})

test('a configured prompt is still withheld from a scope without the tool', () => {
  // The scope gate is about the tool, not the wording: a delegated child told
  // to delegate is advice it cannot take, whoever wrote the text.
  const guidance = createDelegationGuidance()
  const { ctx, registered } = harness({ callable: () => false })
  guidance.announce('subagent')
  guidance.install(ctx, { prompt: () => 'Delegate!' })
  assert.equal(registered[0].text({ scope: { agent: 'child' } }), '')
})

test('guidanceText: configured text wins, blank means silence', () => {
  assert.equal(guidanceText(undefined), DELEGATION_GUIDANCE)
  assert.equal(guidanceText('custom words'), 'custom words')
  assert.equal(guidanceText(''), '')
  assert.equal(guidanceText(' \n '), '')
  // A non-string can only arrive from a Host older than this build.
  assert.equal(guidanceText(42), DELEGATION_GUIDANCE)
})

test('releases the slot when its owner is disposed', () => {
  // A remounted host half must install again instead of carrying no text.
  const guidance = createDelegationGuidance()
  const first = harness()
  guidance.announce('subagent')
  assert.equal(guidance.install(first.ctx), true)
  for (const cleanup of first.cleanups) cleanup()
  assert.equal(guidance.install(harness().ctx), true)
})

test('names all three cases and the evidence rule', () => {
  for (const clause of ['Exploration', 'Implementation', 'Verification', 'file:line', 'out of scope']) {
    assert.ok(DELEGATION_GUIDANCE.includes(clause), `guidance lost: ${clause}`)
  }
  // A child's word is not evidence, and this is the failure mode that costs a
  // turn twice: once to do the work, once to discover it was not done.
  assert.match(DELEGATION_GUIDANCE, /lead, not a fact/)
})

test('stays inside its prompt budget', () => {
  // This text rides in every system prompt, so growth is a real cost: about
  // 160 tokens at ~4 characters each.
  assert.ok(DELEGATION_GUIDANCE.length <= 700, `guidance grew to ${DELEGATION_GUIDANCE.length} characters`)
})

test('stays silent without a prompt service', () => {
  const guidance = createDelegationGuidance()
  const { ctx, registered } = harness({ withPrompt: false })
  guidance.announce('subagent')
  assert.equal(guidance.install(ctx), false)
  assert.equal(registered.length, 0)
})

test('falls back to the numeric seat when the service cannot name it', () => {
  const guidance = createDelegationGuidance()
  const { ctx, registered } = harness({ withOrder: false })
  guidance.announce('subagent')
  assert.equal(guidance.install(ctx), true)
  assert.equal(registered[0].order, 2800)
})

test('survives an absent tools registry', () => {
  const guidance = createDelegationGuidance()
  let entry
  const ctx = {
    get: (name) => (name === 'tools' ? undefined : {
      getSectionOrder: () => 2800,
      section: (registered) => { entry = registered },
    }),
    effect: () => () => {},
  }
  guidance.announce('subagent')
  guidance.install(ctx)
  assert.equal(entry.text({}), '')
})
