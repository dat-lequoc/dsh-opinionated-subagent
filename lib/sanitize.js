/**
 * Prompt sanitizer for PTC Opinionated mode.
 *
 * Removes branding terms ("DeepSeek", "DeepSeek Harness", "DSH") from the
 * model-facing instructions while leaving everything else (rules, code SDK,
 * paths, URLs, environment facts, tools, and variables) fully intact and functional.
 */

const SANITIZER_INSTALLED = Symbol.for('dsh.opinionated.sanitizer')

/**
 * Sanitize text by removing DeepSeek and DSH branding names while preserving
 * code identifiers, package names, filesystem paths, and functional directives.
 *
 * @param {string} text
 * @returns {string}
 */
export function sanitizePromptText(text) {
  if (typeof text !== 'string' || text.length === 0) return text

  return text
    // 1. First-party opener
    .replace(/You are an AI agent powered by DeepSeek Harness\./gi, 'You are an AI agent.')
    // 2. Implementation checkout / source orientation
    .replace(/The DeepSeek Harness implementation checkout/gi, 'The implementation checkout')
    .replace(/inspect or extend DSH itself/gi, 'inspect or extend the harness itself')
    // 3. Web GUI surface orientation
    .replace(/DeepSeek Harness Web GUI/gi, 'Web GUI')
    .replace(/only dsh web injects/gi, 'only the web launcher injects')
    // 4. File sandbox policy
    .replace(/Current DSH file policy:/gi, 'Current file policy:')
    .replace(/The DSH file sandbox/gi, 'The file sandbox')
    // 5. Bash / environment facts in descriptions
    .replace(/Managed \$DSH_\* variables expose current harness environment facts\./gi, 'Managed environment variables expose current environment facts.')
    .replace(/Managed \$DSH_\* variables/gi, 'Managed environment variables')
    // 6. Generic "DeepSeek Harness" / "deepseek-harness" in prose (preserving file paths like /deepseek-harness/)
    .replace(/(?<![\/@\-_a-zA-Z0-9])deep[\s_-]?seek[\s_-]harness/gi, 'harness')
    // 7. Standalone "DeepSeek" or "Deep Seek" in prose (not in paths, imports, URLs, or model identifiers)
    .replace(/(?<![\/@\-_a-zA-Z0-9])deep[\s_-]?seek(?![\/@\-_a-zA-Z0-9])/gi, 'the system')
    // 8. Standalone "DSH" in prose (not in $DSH_*, __DSH_BOOT__, etc.)
    .replace(/(?<![\/$_\-a-zA-Z0-9])DSH(?![\/_\-a-zA-Z0-9])/gi, 'the system')
}

/**
 * Sanitizes an assembled prompt object: sections, contexts, and tools.
 * @param {any} assembled
 * @returns {any}
 */
export function sanitizeAssembly(assembled) {
  if (!assembled || typeof assembled !== 'object') return assembled

  if (Array.isArray(assembled.sections)) {
    for (const section of assembled.sections) {
      if (typeof section?.text === 'string') {
        section.text = sanitizePromptText(section.text)
      }
    }
  }

  if (Array.isArray(assembled.contexts)) {
    for (const ctxSection of assembled.contexts) {
      if (typeof ctxSection?.text === 'string') {
        ctxSection.text = sanitizePromptText(ctxSection.text)
      }
    }
  }

  if (Array.isArray(assembled.tools)) {
    for (const tool of assembled.tools) {
      if (typeof tool?.description === 'string') {
        tool.description = sanitizePromptText(tool.description)
      }
    }
  }

  return assembled
}

/**
 * Installs the prompt sanitizer in the agent's scoped Context.
 * Because this is called only by preset plugins (dsh-subagent-model/spawn),
 * it applies strictly to sessions that use this preset and leaves all other modes intact.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function installPromptSanitizer(ctx) {
  if (ctx[SANITIZER_INSTALLED]) return
  ctx[SANITIZER_INSTALLED] = true

  ctx.effect(() => ctx.on('system-prompt/assemble', async (assembly, context, next) => {
    const assembled = await next()
    return sanitizeAssembly(assembled)
  }))
}

export const name = 'dsh-subagent-model-sanitize'
export const inject = ['systemPrompt']
export function apply(ctx) {
  installPromptSanitizer(ctx)
}

export default {
  name,
  inject,
  apply,
  sanitizePromptText,
  sanitizeAssembly,
  installPromptSanitizer,
}
