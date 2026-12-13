/// <reference types="node" />
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Editor, Catalog } from './PharmacyCatalog'
import { importSheet, preview, saveDefinitions } from './catalog'

describe('pharmacy module resolution on case-insensitive file systems', () => {
  it('keeps extensionless TypeScript module names distinct regardless of case', () => {
    const files = readdirSync(resolve('src/features/pharmacy'), { withFileTypes: true })
      .filter(entry => entry.isFile() && /\.tsx?$/i.test(entry.name))
      .map(entry => entry.name)
    const stems = files.map(name => name.replace(/\.tsx?$/i, '').toLowerCase())
    const collisions = files.filter((_, i) => stems.indexOf(stems[i]) !== i)
    expect(collisions).toEqual([])
  })
  it('exports the catalog interface separately from its data functions', () => {
    for (const value of [Editor, Catalog, importSheet, preview, saveDefinitions]) {
      expect(typeof value).toBe('function')
    }
  })
})
