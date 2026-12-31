/** Sharing helpers over the Harness owner-scoped terminal registry. */

import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContextFormed } from '@deepseek-ai/dsh-llm/types'

declare module '@deepseek-ai/dsh-llm/types' {
  interface MessageSourceMap { 'omdsh-terminal': { kind: 'omdsh-terminal' } & ContextFormed }
}

export function formatTerminalQuote(text: string): string {
  const maxRun = Math.max(2, ...Array.from(text.matchAll(/`+/gu), match => match[0].length))
  const fence = '`'.repeat(maxRun + 1)
  return `${fence}text\n${text}\n${fence}`
}

export function shareTerminalOutputToConversation(owner: Agent, title: string, rawText: string): boolean {
  const loaded = rawText.replace(/\n$/u, '')
  if (loaded.trim() === '') return false
  const formatted = formatTerminalQuote(loaded)
  // The transcript row comes from this injection, not from a parallel local
  // write: the model can refer to what was injected, so a row that only the
  // live TUI knows about would vanish on resume and leave the model citing
  // content the reader cannot see.
  if (typeof owner.inject !== 'function') throw new Error('This session cannot receive shared output.')
  const message = createUserMessage({
    source: { kind: 'omdsh-terminal', form: 'notice', summary: `Shared output from ${title}.` },
    content: [{ type: 'text', text: `The user shared terminal output from ${title}:\n\n${formatted}` }],
  })
  const offset = owner.session?.snapshotEvents?.().length ?? 0
  try { owner.inject(message) }
  catch (error) {
    // A listener can fail after the inbox committed the message. Retrying then would duplicate it.
    const accepted = owner.session?.snapshotEvents?.().slice(offset).some(event =>
      event.type === 'agent/inbox/spliced' && event.data.inserted.some(item => item.id === message.id))
    if (!accepted) throw error
  }
  return true
}

/** A Shell line is a `!` in the composer, which streams into the transcript as a card. */
