import { describe, expect, it } from 'vitest'
import { preferenceChanges, preferencePaths } from './settings-preferences.ts'
import { resolveStatusBarConfig } from '../chrome/status-config.ts'

describe('Profile preference edits', () => {
  const previous = { theme: 'dark' as const, colors: true, motion: 'full' as const, statusBar: resolveStatusBarConfig() }

  it('writes only the edited appearance field, retaining inheritance elsewhere', () => {
    expect(preferenceChanges(previous, { ...previous, theme: 'light' })).toEqual([{ op: 'set', path: ['theme'], value: 'light' }])
    expect(preferenceChanges(previous, { ...previous, statusBar: structuredClone(previous.statusBar) })).toEqual([])
  })

  it('writes nested colors individually and treats layout order as one array', () => {
    expect(preferenceChanges(previous, { ...previous, statusBar: { ...previous.statusBar, colors: { ...previous.statusBar.colors, context: 'success' as const } } }))
      .toEqual([{ op: 'set', path: ['statusBar', 'colors', 'context'], value: 'success' as const }])
    const groups = [...previous.statusBar.groups].reverse()
    expect(preferenceChanges(previous, { ...previous, statusBar: { ...previous.statusBar, groups } }))
      .toEqual([{ op: 'set', path: ['statusBar', 'groups'], value: groups }])
  })

  it('restores a single field, and removes both forms of a complete layout override', () => {
    expect(preferencePaths('theme')).toEqual([['theme']])
    expect(preferencePaths('statusDensity')).toEqual([['statusBar', 'density']])
    expect(preferencePaths('statusReset')).toEqual([['statusBar'], ['statusPreset']])
    expect(preferencePaths('statusItem:unknown')).toBeUndefined()
    expect(preferencePaths('unknown')).toBeUndefined()
  })
})


it('persists and restores the file change summary preference independently', () => {
  const before = { theme: 'dark' as const, colors: true, showFileChanges: true }
  expect(preferenceChanges(before, { ...before, showFileChanges: false })).toEqual([{ op: 'set', path: ['showFileChanges'], value: false }])
  expect(preferencePaths('showFileChanges')).toEqual([['showFileChanges']])
})

it('persists and restores the folded-replies preference independently', () => {
  const before = { theme: 'dark' as const, colors: true, foldedReplies: 'all' as const }
  expect(preferenceChanges(before, { ...before, foldedReplies: 'final' })).toEqual([{ op: 'set', path: ['foldedReplies'], value: 'final' }])
  expect(preferencePaths('foldedReplies')).toEqual([['foldedReplies']])
})

it('persists and restores the remaining session preferences independently', () => {
  const before = { theme: 'dark' as const, colors: true, transcriptView: 'standard' as const,
    collapseTiming: 'completion' as const, performanceUsage: 'compact' as const }
  expect(preferenceChanges(before, { ...before, transcriptView: 'detailed' }))
    .toEqual([{ op: 'set', path: ['transcriptView'], value: 'detailed' }])
  expect(preferenceChanges(before, { ...before, collapseTiming: 'next-input' }))
    .toEqual([{ op: 'set', path: ['collapseTiming'], value: 'next-input' }])
  expect(preferenceChanges(before, { ...before, performanceUsage: 'detailed' }))
    .toEqual([{ op: 'set', path: ['performanceUsage'], value: 'detailed' }])
  for (const id of ['transcriptView', 'collapseTiming', 'performanceUsage']) expect(preferencePaths(id)).toEqual([[id]])
})
