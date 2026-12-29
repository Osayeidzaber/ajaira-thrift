import { describe, it, expect } from 'vitest'
import { isValidPhone, isValidTrxId, lineDetails, normalisePhone, normaliseTrxId, toProperties } from '../bkash'

describe('bKash number', () => {
  it.each(['01712345678', '+880 1712-345678', '8801712345678', '008801712345678', '০১৭১২৩৪৫৬৭৮'])('accepts %s', (v) => {
    expect(normalisePhone(v)).toBe('01712345678')
    expect(isValidPhone(normalisePhone(v))).toBe(true)
  })
  it.each(['', '0171234567', '017123456789', '01212345678', '1712345678', '01712abc678'])('rejects "%s"', (v) => {
    expect(isValidPhone(normalisePhone(v))).toBe(false)
  })
})

describe('bKash transaction ID', () => {
  it.each(['6H7801QFYM', ' 6h78 01qfym ', 'DLTABCDEFG'])('accepts %s', (v) => {
    expect(isValidTrxId(normaliseTrxId(v))).toBe(true)
  })
  it.each(['', '6H7801QFY', '6H7801QFYMX', '0171234567', 'AAAAAAAAAA', '6H7801-FYM'])('rejects "%s"', (v) => {
    expect(isValidTrxId(normaliseTrxId(v))).toBe(false)
  })
})

it('reads valid details back from a cart line and ignores junk', () => {
  const details = { phone: '01712345678', trxId: '6H7801QFYM' }
  const line = { key: 'a', id: 1, title: '', quantity: 1, final_line_price: 1, url: '' }
  expect(lineDetails({ ...line, properties: toProperties(details) })).toEqual(details)
  expect(lineDetails({ ...line, properties: toProperties({ ...details, trxId: 'x' }) })).toBeNull()
  expect(lineDetails({ ...line, properties: null })).toBeNull()
})
