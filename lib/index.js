/**
 * dsh-subagent-model — host half: the user-owned route policy, plus the
 * model catalog its settings card reads.
 *
 * The policy is this plugin's own volatile Config (`routes`, `efforts`) plus the
 * delegation `prompt` injected into the system prompt. DSH
 * 0.1.7 Settings exposes volatile Config fields as a form keyed by the patch
 * row id (`subagent-model-settings`) and persists edits into the profile
 * `cordis.patch.yml`; the card (lib/client.js) edits that form under
 * Settings -> Plugins. The live value is published as the
 * `subagentModelSettings` service, which the tool (lib/spawn.js) reads at every
 * call and which the guidance section (lib/delegation.js) renders, so an edit
 * applies mid-session with no restart.
 *
 * `GET /subagent-model/catalog` serves the harness model catalog — each route's
 * native input modalities and advertised reasoning efforts — plus the
 * delegation prompt and its shipped default, so the card can offer real choices
 * instead of a free-text field and can show the text the model receives without
 * carrying its own copy of the default. The route is registered through a
 * NESTED plugin injecting `webServer`, so this package still mounts in profiles
 * with no web server at all.
 *
 * This plugin registers no tool: the route-forcing logic is the tool row, which
 * a preset mounts as `dsh-subagent-model/spawn`.
 */

import z from '@deepseek-ai/schemastery'
import { EFFORT_PROVIDER_DEFAULT, INHERIT_ROUTE, reasoningInfo } from './policy.js'
import { installTeamModelBridge } from './effort.js'
import { DELEGATION_GUIDANCE, delegationGuidance } from './delegation.js'
import { installSmartWait } from './wait.js'

export const name = 'dsh-subagent-model'
export const inject = []

/** The Settings namespace: the bundle patch's row id (DSH 0.1.7 keys forms by entry id). */
export const SETTINGS_NS = 'subagent-model-settings'

export const Config = z.object({
  /**
   * The complete allowlist of worker routes, spelled `provider/model-id`, plus
   * the explicit `inherit/current` entry.
   *
   * Seeded with `inherit/current` alone so INSTALLING this plugin changes no
   * behavior: a child follows the conversation's own model exactly as the
   * shipped tool does. Forcing is opt-in — add the routes you want and remove
   * the inherit entry to make inheritance impossible.
   *
   * An empty list disables the delegation tool rather than falling back to the
   * parent's model.
   */
  routes: z.array(z.string()).default([INHERIT_ROUTE]).volatile(),
  /**
   * Reasoning effort per route. A route absent from this map, or set to
   * `provider/default`, sends no explicit effort — and for `inherit/current`
   * that means following the calling turn's own effort. Any other value must be
   * an effort that exact model advertises.
   */
  efforts: z.dict(z.string()).default({}).volatile(),
  /**
   * The delegation guidance injected into the system prompt of every agent that
   * can call the delegation tool.
   *
   * Defaults to the shipped text, so an install that never touches it reads
   * exactly as before. The card (lib/client.js) shows this value in an editor
   * with a Reset-to-default action; an EMPTY value renders no section at all,
   * which is how the guidance is switched off without uninstalling.
   *
   * Read at ASSEMBLY time, so a Settings save reaches the next prompt with no
   * restart. It is deliberately NOT injected into delegated children: a child
   * has no delegation tool, and the section renders only where one is callable.
   */
  prompt: z.string().default(DELEGATION_GUIDANCE).volatile(),
})

const DEFAULTS = { routes: [INHERIT_ROUTE], efforts: {}, prompt: DELEGATION_GUIDANCE }

/** Read a volatile Config ref, or pass a plain value through (bare-context mounts). */
const read = value => (typeof value?.get === 'function' ? value.get() : value)

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ routes?: unknown, efforts?: unknown, prompt?: unknown }} [config] - validated Config; fields are volatile refs.
 */
export function apply(ctx, config = {}) {
  const log = ctx?.logger ?? console
  const watchers = new Set()

  /** The live settings, re-read on every call so a save applies with no restart. */
  const current = () => ({
    routes: read(config.routes) ?? DEFAULTS.routes,
    efforts: read(config.efforts) ?? DEFAULTS.efforts,
    prompt: read(config.prompt) ?? DEFAULTS.prompt,
  })

  ctx.provide('subagentModelSettings', {
    current,
    subscribe: (listener) => {
      watchers.add(listener)
      return () => watchers.delete(listener)
    },
  })

  // A Settings save rewrites the volatile refs in place and announces the
  // changed paths to this fiber; consumers re-derive from current().
  ctx.on('loader/volatile-update', () => {
    for (const listener of watchers) {
      try {
        listener()
      } catch (error) {
        // One bad observer must not stop the others from re-deriving.
        log.warn(`dsh-subagent-model: settings watcher failed: ${error?.message ?? error}`)
      }
    }
  })

  ctx.inject(['subagents', 'llm'], (teamCtx) => {
    installTeamModelBridge(teamCtx)
  })

  ctx.inject(['tools'], (toolsCtx) => {
    installSmartWait(toolsCtx)
  })

  // One section for every delegation tool this profile mounts: the rows announce
  // their names, and this half — mounted once per profile rather than per
  // session — owns the registration AND the user-owned text it renders.
  ctx.inject(['systemPrompt'], (promptCtx) => {
    delegationGuidance.install(promptCtx, {
      prompt: () => current().prompt,
    })
  })

  // Nested fiber: waits for webServer on web profiles, never mounts elsewhere.
  ctx.plugin({
    name: 'dsh-subagent-model-catalog',
    inject: ['webServer', 'llm'],
    apply: (webCtx) => {
      webCtx.effect(() => webCtx.webServer.register({
        kind: 'exact',
        path: '/subagent-model/catalog',
        handler: (req, res) => catalogHandler(webCtx, req, res, current),
      }))
      log.info('dsh-subagent-model: catalog route registered at /subagent-model/catalog')
    },
  })
}

/**
 * `GET /subagent-model/catalog` — the explicit inherit entry followed by every
 * catalog route with its native input modalities and advertised efforts, plus
 * the delegation prompt's live text and its shipped default.
 *
 * The prompt pair is what lets the card show the text the model actually
 * receives AND offer Reset to default without duplicating the shipped text in
 * the browser bundle: the default lives in exactly one place (lib/delegation.js).
 *
 * One adapter failing to enumerate must not empty the whole list, and a route
 * whose capability enrichment fails stays selectable with what is known.
 *
 * @param ctx - the nested web context.
 * @param req - the incoming request.
 * @param res - the response to write.
 * @param current - reads the live settings at request time, so a save is
 *   reflected on the next page load rather than only after a restart.
 */
async function catalogHandler(ctx, req, res, current) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' }).end()
    return
  }
  const routes = [{ route: INHERIT_ROUTE, inherit: true, modalities: [] }]
  for (const provider of ctx.llm.listProviders()) {
    try {
      for (const model of await ctx.llm.listModels(provider.id)) {
        const route = `${model.provider}/${model.id}`
        if (route === INHERIT_ROUTE) continue
        let resolved = model
        try {
          resolved = await ctx.llm.resolveModelInfo(model.provider, model.id)
        } catch {
          // Keep the route selectable when only enrichment failed.
        }
        const reasoning = reasoningInfo(resolved.reasoning)
        routes.push({
          route,
          name: model.name ?? model.id,
          modalities: [...resolved.inputModalities ?? model.inputModalities ?? ['text']],
          ...reasoning === undefined ? {} : { efforts: reasoning.efforts.map(one => one.id) },
        })
      }
    } catch {
      // A single unreachable provider must not empty the dropdown.
    }
  }
  const settings = typeof current === 'function' ? current() : undefined
  const prompt = typeof settings?.prompt === 'string' ? settings.prompt : DELEGATION_GUIDANCE
  const payload = JSON.stringify({
    routes,
    prompt: { value: prompt, default: DELEGATION_GUIDANCE },
  })
  res.writeHead(200, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(req.method === 'HEAD' ? undefined : payload)
}

export { EFFORT_PROVIDER_DEFAULT, INHERIT_ROUTE }
