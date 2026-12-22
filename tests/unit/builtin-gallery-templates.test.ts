import { describe, expect, it } from 'vitest'
import {
  BUILTIN_GALLERY_COUNT,
  filterBuiltinGalleryTemplates,
  getBuiltinGalleryTemplate,
  listBuiltinGalleryTemplates,
} from '../../functions/api/lib/builtin-gallery-templates'

describe('builtin gallery templates (#1081)', () => {
  it('exposes the same count as the dashboard seed catalogue (10)', () => {
    expect(BUILTIN_GALLERY_COUNT).toBe(10)
    expect(listBuiltinGalleryTemplates()).toHaveLength(10)
  })

  it('returns localized title/purpose for pipeline langs', () => {
    const tmpl = getBuiltinGalleryTemplate('tmpl-retro')
    expect(tmpl).not.toBeNull()
    expect(tmpl!.title.en).toContain('Retrospective')
    expect(tmpl!.title.nl).toBeTruthy()
    expect(tmpl!.isPublic).toBe(true)
    expect(tmpl!.isDiscarded).toBe(false)
  })

  it('filters by industry and paginates', () => {
    const page = filterBuiltinGalleryTemplates({ industry: 'education-training', limit: 2, offset: 0 })
    expect(page.total).toBeGreaterThan(0)
    expect(page.templates.length).toBeLessThanOrEqual(2)
    expect(page.templates.every((t) => t.industry === 'education-training')).toBe(true)
  })

  it('returns null for unknown ids', () => {
    expect(getBuiltinGalleryTemplate('tmpl-does-not-exist')).toBeNull()
  })
})
