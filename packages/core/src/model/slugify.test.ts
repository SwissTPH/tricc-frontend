import { describe, expect, it } from 'vitest'
import { slugify } from './labels.js'

describe('slugify', () => {
  it('lower-cases and joins words with one dash', () => {
    expect(slugify('  Danger signs  ')).toBe('danger-signs')
    expect(slugify('Cough / difficult   breathing')).toBe('cough-difficult-breathing')
  })

  it('keeps no dash at either end', () => {
    expect(slugify('--Fever!--')).toBe('fever')
  })

  it('turns accented letters into dashes, as the five copies did', () => {
    expect(slugify('Fièvre')).toBe('fi-vre')
  })

  it('gives the fallback when nothing is left', () => {
    expect(slugify('***')).toBe('')
    expect(slugify('***', 'project')).toBe('project')
    expect(slugify('', 'page')).toBe('page')
  })
})
