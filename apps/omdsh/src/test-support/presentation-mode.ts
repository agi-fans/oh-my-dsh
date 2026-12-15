import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished } from 'vitest'
import { bootTuiTurn, requestToolNames } from './tui-boot.ts'

/** Create a temporary OMDSH_HOME removed when the current test finishes. */
export function temp(name: string): string {
  const path = mkdtempSync(join(tmpdir(), name))
  onTestFinished(() => rmSync(path, { recursive: true, force: true }))
  return path
}

/** Boot one session on `preset` against the mock LLM and return the wire tool names. */
export async function wireToolNames(preset: string): Promise<string[]> {
  const turn = await bootTuiTurn({ preset, home: temp(`omdsh-presentation-${preset}-`) })
  const clean = turn.output.replace(/\x1b\[[0-9;?]*[A-Za-z]/gu, '')
  expect(turn.status, clean.slice(-2000)).toBe(0)
  expect(turn.bodies, clean.slice(-2000)).not.toHaveLength(0)
  return requestToolNames(turn.bodies[0])
}

export function findToolResult(body: unknown, toolUseId: string): { text: string; isError: boolean } | undefined {
  const messages = (body as { messages?: Array<{ content?: unknown }> } | undefined)?.messages ?? []
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue
    for (const block of message.content) {
      if (typeof block !== 'object' || block === null) continue
      const candidate = block as { type?: string; tool_use_id?: string; content?: unknown; is_error?: boolean }
      if (candidate.type !== 'tool_result' || candidate.tool_use_id !== toolUseId) continue
      const text = typeof candidate.content === 'string'
        ? candidate.content
        : Array.isArray(candidate.content)
          ? candidate.content.map(part => typeof part === 'object' && part !== null && 'text' in part ? String((part as { text?: unknown }).text ?? '') : JSON.stringify(part)).join('\n')
          : JSON.stringify(candidate.content)
      return { text, isError: candidate.is_error === true }
    }
  }
  return undefined
}
