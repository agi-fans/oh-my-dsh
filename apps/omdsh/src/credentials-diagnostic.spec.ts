import { describe, expect, it } from 'vitest'
import { invalidCredentialsDocument } from '@deepseek-ai/dsh-credentials-local/document-recovery'
import {
  credentialsDocumentFailureOf,
  formatCredentialsFailureGuidance,
  formatCredentialsIssue,
} from './credentials-diagnostic.ts'

describe('credentials-diagnostic', () => {
  it('formats each classified credentials document issue without leaking values', () => {
    expect(formatCredentialsIssue({ kind: 'syntax', line: 3, column: 5 })).toBe('invalid YAML syntax at line 3, column 5')
    expect(formatCredentialsIssue({ kind: 'version' })).toBe('unsupported document version')
    expect(formatCredentialsIssue({ kind: 'entry', section: 'refs', key: 'DEEPSEEK_API_KEY' }))
      .toBe('invalid entry in refs ("DEEPSEEK_API_KEY")')
    expect(formatCredentialsIssue({ kind: 'entry', section: 'records', line: 4 }))
      .toBe('invalid entry in records at line 4')
    expect(formatCredentialsIssue({ kind: 'content' })).toBe('unrecognized document layout')
  })

  it('extracts CredentialsDocumentFailure from wrapped startup errors and builds recovery guidance', () => {
    const inner = invalidCredentialsDocument('/tmp/home/.credentials.yaml', { kind: 'version' }, 'unsupported version')
    const wrapped = new Error('startup failed', { cause: inner })
    const failure = credentialsDocumentFailureOf(wrapped)
    expect(failure).toEqual({ path: '/tmp/home/.credentials.yaml', issue: { kind: 'version' } })
    const guidance = formatCredentialsFailureGuidance(failure!)
    expect(guidance).toContain('unsupported document version')
    expect(guidance).toContain('File: /tmp/home/.credentials.yaml')
    expect(guidance).toContain('omdsh doctor')
  })
})
