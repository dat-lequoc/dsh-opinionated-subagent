/**
 * Model-facing guidance for actually using the delegation tool.
 *
 * The shipped `@deepseek-ai/dsh-tool-subagent` contributes a prompt section at
 * the `TOOL_SUBAGENT` seat, but a preset that replaces that row with this
 * plugin's tool — the documented way to pin a child's route — loses it, because
 * the text belonged to the row that was replaced. Delegation is also the one
 * capability whose value depends entirely on the model choosing to use it, so
 * the guidance is worth stating on its own.
 *
 * Two constraints shape the wiring:
 *
 * - A prompt section lives in one scope LAYER, and two registrations of one name
 *   in one layer throw. This plugin mounts a tool row per delegation tool
 *   (`subagent`, `subagent_fork`) in the same scope, so the rows must not each
 *   register a section; they announce their tool name, and the host half — which
 *   mounts once per profile — owns the single section.
 * - The section renders empty wherever the tool is not callable in the
 *   assembling scope. That one condition is what keeps a delegated child, which
 *   has no delegation tool by construction, from being told to delegate.
 */

/** Section name for this plugin's delegation guidance. */
export const DELEGATION_SECTION = 'opinionated:delegation'

/** The `TOOL_SUBAGENT` placement, used when the service cannot name it. */
const TOOL_SUBAGENT_ORDER = 2800

/**
 * When delegation pays, how to brief it, and how to treat what comes back.
 *
 * Every clause here is a decision the tool definitions cannot make: they
 * describe how to call the tool, not which work belongs in another context.
 * This is also the DEFAULT of the user-owned `prompt` setting (lib/index.js):
 * Settings -> Plugins -> Subagent model shows it in an editor and can replace it
 * or restore it.
 */
export const DELEGATION_GUIDANCE
  = 'Delegate bounded work instead of doing it here. Three cases pay off:\n'
  + '- Exploration: "where is X, how does Y work" — ask for the conclusion with file:line references, '
  + 'not file contents.\n'
  + '- Implementation: one piece of an agreed plan: decisions already made, the files it may touch, '
  + 'what "done" means.\n'
  + '- Verification: a child that did not write the code, checking it against the requirement; ask what '
  + 'it ran and what it observed.\n'
  + 'Say what to report and what is out of scope. Start independent delegations together and keep working '
  + 'while they run. Treat a child’s finding as a lead, not a fact: confirm what your answer depends on '
  + 'from the artifact itself.'

/**
 * The text the section renders for one configured value.
 *
 * The user owns this text (Settings -> Plugins -> Subagent model): a configured
 * string replaces the shipped guidance, and a configured EMPTY string renders
 * nothing — clearing the box is how the section is switched off without
 * uninstalling anything. `undefined` (no configured value at all) is the
 * shipped default.
 *
 * @param configured - the live `prompt` setting, when it names one.
 * @returns the section text, or `''` for no section copy.
 */
export function guidanceText(configured) {
  const text = typeof configured === 'string' ? configured : DELEGATION_GUIDANCE
  // Whitespace-only is empty: a box holding a stray newline must not decide
  // whether the section exists, and the prompt service drops empty sections.
  return text.trim().length > 0 ? text : ''
}

/**
 * One guidance registration: the delegation tool names in this process, and the
 * single section that speaks for them.
 *
 * A factory rather than module state so tests can hold isolated instances; the
 * plugin uses the shared {@link delegationGuidance}.
 */
export function createDelegationGuidance() {
  const tools = new Set()
  let installed = false

  return {
    /** Record the tool name one mounted row registers. */
    announce(name) {
      if (typeof name === 'string' && name.length > 0) tools.add(name)
    },

    /** The announced tool names, in announcement order. */
    announced: () => [...tools],

    /**
     * Register the guidance section once per process, in this context's scope.
     *
     * @param ctx - the owning context; normally the host half's.
     * @param {{ prompt?: () => unknown }} [options] - `prompt` reads the
     *   user-owned text at ASSEMBLY time, so a Settings save changes the next
     *   prompt with no restart. Omit it to render the shipped guidance.
     * @returns whether this call registered the section.
     */
    install(ctx, options = {}) {
      if (installed) return false
      const prompt = ctx?.get?.('systemPrompt')
      if (prompt === undefined || prompt === null || typeof prompt.section !== 'function') return false
      const configured = typeof options.prompt === 'function' ? options.prompt : undefined
      const order = typeof prompt.getSectionOrder === 'function'
        ? prompt.getSectionOrder('TOOL_SUBAGENT')
        : TOOL_SUBAGENT_ORDER
      prompt.section({
        name: DELEGATION_SECTION,
        order: Number.isFinite(order) ? order : TOOL_SUBAGENT_ORDER,
        text: (context) => {
          const registry = ctx.get?.('tools')
          if (registry === undefined || registry === null || typeof registry.get !== 'function') return ''
          for (const name of tools) {
            // A scope without the tool gets no advice to use it.
            if (registry.get(name, context?.scope) !== undefined) return guidanceText(configured?.())
          }
          return ''
        },
      })
      installed = true
      // The owner's own disposal releases the slot, so a remounted host half
      // installs again instead of silently carrying no text.
      ctx.effect(() => () => { installed = false })
      return true
    },
  }
}

/** The process-wide instance shared by the host half and every tool row. */
export const delegationGuidance = createDelegationGuidance()
