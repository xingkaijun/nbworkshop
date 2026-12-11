import { describe, expect, it } from 'vitest'
import { isValidImoNumber, parseParticularsInput, PARTICULAR_KEYS, PARTICULAR_SECTIONS } from './index'

describe('particulars template', () => {
  it('has unique keys', () => {
    const keys = PARTICULAR_SECTIONS.flatMap((s) => s.items.map((i) => i.key))
    expect(new Set(keys).size).toBe(keys.length)
    expect(PARTICULAR_KEYS.size).toBe(keys.length)
  })
  it('checks IMO numbers with the check digit', () => {
    expect(isValidImoNumber('9074729')).toBe(true)
    expect(isValidImoNumber('IMO 9074729')).toBe(true)
    expect(isValidImoNumber('9074728')).toBe(false)
    expect(isValidImoNumber('907472')).toBe(false)
  })
  it('keeps ship and fleet keys apart', () => {
    expect(() => parseParticularsInput({ values: { dpaName: 'x' } })).toThrow('unknown_particular')
    expect(parseParticularsInput({ values: { dpaName: 'x' } }, 'fleet').values.dpaName).toBe('x')
    expect(() => parseParticularsInput({ values: { shipName: 'x' } }, 'fleet')).toThrow('unknown_particular')
  })
  it('accepts only template keys', () => {
    expect(parseParticularsInput({ values: { shipName: ' A ' } }).values.shipName).toBe('A')
    expect(() => parseParticularsInput({ values: { salary: '1' } })).toThrow('unknown_particular')
  })
})
