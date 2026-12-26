/** Human-facing CLI diagnostics and recovery guidance for invalid `.credentials.yaml` documents. */

import {
  credentialsDocumentFailureOf,
  type CredentialsDocumentFailure,
  type CredentialsDocumentIssue,
} from '@deepseek-ai/dsh-credentials-local/document-recovery'

export { credentialsDocumentFailureOf, type CredentialsDocumentFailure, type CredentialsDocumentIssue }

/** Describe a classified credentials document issue without echoing secret values. */
export function formatCredentialsIssue(issue: CredentialsDocumentIssue): string {
  switch (issue.kind) {
    case 'syntax': {
      const location = issue.line !== undefined
        ? issue.column !== undefined ? ` at line ${issue.line}, column ${issue.column}` : ` at line ${issue.line}`
        : ''
      return `invalid YAML syntax${location}`
    }
    case 'version':
      return 'unsupported document version'
    case 'entry': {
      const target = issue.key !== undefined
        ? ` ("${issue.key}")`
        : issue.line !== undefined
          ? issue.column !== undefined ? ` at line ${issue.line}, column ${issue.column}` : ` at line ${issue.line}`
          : ''
      return `invalid entry in ${issue.section}${target}`
    }
    case 'content':
      return 'unrecognized document layout'
  }
}

/** Concise one-line remedy for `omdsh doctor`. */
export function formatCredentialsDoctorRemedy(path: string): string {
  return `Repair "${path}" or move it aside to a backup file to start fresh, then re-run omdsh doctor.`
}

/** Multi-line CLI guidance when startup is blocked by an invalid credentials document. */
export function formatCredentialsFailureGuidance(failure: CredentialsDocumentFailure): string {
  return [
    `omdsh: cannot start because the credentials file is invalid (${formatCredentialsIssue(failure.issue)}).`,
    `File: ${failure.path}`,
    'Stored credentials are left untouched. Fix the file or move it aside to a backup file to start with an empty store, then run `omdsh doctor` to verify.',
  ].join('\n')
}
