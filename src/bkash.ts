import type { CartLine } from './types'

export interface BkashDetails {
  phone: string
  trxId: string
}

// These labels appear on the cart line and under the product on the Shopify order.
export const PHONE_KEY = 'bKash number'
export const TRX_KEY = 'bKash transaction ID'

const asciiDigits = (value: string) =>
  value.replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6))

export function normalisePhone(value: string): string {
  return asciiDigits(value)
    .replace(/[\s().-]/g, '')
    .replace(/^(\+|00)?88(?=01)/, '')
}

export function normaliseTrxId(value: string): string {
  return asciiDigits(value).replace(/\s/g, '').toUpperCase()
}

/** Bangladeshi mobile number: 11 digits, operator prefix 013–019. */
export function isValidPhone(phone: string): boolean {
  return /^01[3-9]\d{8}$/.test(phone)
}

/** 10 letters/digits. All-letter IDs can be real; all-digit ones are usually a phone number. */
export function isValidTrxId(trxId: string): boolean {
  return /^(?=.*[A-Z])[A-Z0-9]{10}$/.test(trxId) && !/^(.)\1+$/.test(trxId)
}

export function lineDetails(line: CartLine): BkashDetails | null {
  const phone = line.properties?.[PHONE_KEY] ?? ''
  const trxId = line.properties?.[TRX_KEY] ?? ''
  return isValidPhone(phone) && isValidTrxId(trxId) ? { phone, trxId } : null
}

export function toProperties(details: BkashDetails): Record<string, string> {
  return { [PHONE_KEY]: details.phone, [TRX_KEY]: details.trxId }
}

/** What the shopper was doing when the popup opened, so it can continue after a page reload. */
export type PendingAction =
  | { kind: 'add' | 'buy'; id: number; quantity: number }
  | { kind: 'checkout' }

export interface Draft extends BkashDetails {
  /** Set while the popup is open; null once the shopper closes it. */
  action: PendingAction | null
  path: string
}

const DRAFT_KEY = 'bkash-draft'
const DRAFT_MS = 60 * 60 * 1000

// localStorage, not sessionStorage: in-app browsers can lose the session while the bKash app is open.
export function saveDraft(draft: Draft) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, at: Date.now() }))
  } catch {
    // Storage blocked: the popup still works, it just cannot survive a reload.
  }
}

export function loadDraft(): Draft | null {
  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null')
    if (draft && Date.now() - draft.at < DRAFT_MS) return draft
    localStorage.removeItem(DRAFT_KEY)
  } catch {
    // Blocked or corrupt: start fresh.
  }
  return null
}

export function clearDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY)
  } catch {
    // Nothing was saved.
  }
}
