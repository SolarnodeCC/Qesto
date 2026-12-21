/**
 * Requirement: issue #1067 — returning clients must pick up a new service
 * worker without serving a stale HTML shell, while a first visit must not
 * reload when the worker claims an uncontrolled page.
 */
import { describe, expect, it } from 'vitest'
import { shouldReloadAfterControllerChange } from '../../src/lib/sw-update-reload'

describe('shouldReloadAfterControllerChange', () => {
  it('does not reload on the first claim of an uncontrolled page', () => {
    expect(shouldReloadAfterControllerChange(false, false)).toBe(false)
  })

  it('reloads once when a new worker replaces an existing controller', () => {
    expect(shouldReloadAfterControllerChange(true, false)).toBe(true)
  })

  it('does not reload again after the update reload has already started', () => {
    expect(shouldReloadAfterControllerChange(true, true)).toBe(false)
  })
})
