<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import {
  clearDraft,
  isValidPhone,
  isValidTrxId,
  lineDetails,
  loadDraft,
  normalisePhone,
  normaliseTrxId,
  saveDraft,
  toProperties,
  type BkashDetails,
  type PendingAction,
} from '../bkash'
import { addToCart, changeLine, getCart } from '../cart'

const props = defineProps<{
  number: string
  numberType: string
  feeInside: string
  feeSub: string
  feeOutside: string
  heading: string
  instructions: string
  checkoutUrl: string
  strings: Record<
    | 'close' | 'feeInside' | 'feeSub' | 'feeOutside' | 'copy' | 'copied' | 'phone' | 'phoneHint' | 'phoneError' | 'ownNumberError'
    | 'trxId' | 'trxIdHint' | 'trxIdError' | 'confirm' | 'saving' | 'error',
    string
  >
}>()

type Field = 'phone' | 'trxId'
type Proceed = (details: BkashDetails) => void | Promise<void>

const dialog = ref<HTMLDialogElement | null>(null)
const phoneInput = ref<HTMLInputElement | null>(null)
const trxInput = ref<HTMLInputElement | null>(null)
const values = reactive({ phone: '', trxId: '' })
const touched = reactive({ phone: false, trxId: false })
const busy = ref(false)
const failure = ref('')
const copied = ref(false)
let proceed: Proceed | null = null
let action: PendingAction | null = null
let checking = false
let passing = false
let leaving = false // on the way to checkout: stay busy until the page changes

const merchantNumber = normalisePhone(props.number)

function errorFor(field: Field): string {
  if (field === 'trxId') return isValidTrxId(normaliseTrxId(values.trxId)) ? '' : props.strings.trxIdError
  const phone = normalisePhone(values.phone)
  if (!isValidPhone(phone)) return props.strings.phoneError
  return phone === merchantNumber ? props.strings.ownNumberError : ''
}

function tidy(field: Field) {
  if (!values[field]) return
  values[field] = field === 'phone' ? normalisePhone(values.phone) : normaliseTrxId(values.trxId)
  touched[field] = true
}

/** Details are taken once per cart, and only ever read from the cart, so a paid order's ID is not reused. */
async function gate(trigger: Element | null, pending: PendingAction, next: Proceed) {
  if (checking || leaving) return
  checking = true
  trigger?.setAttribute('aria-busy', 'true')
  try {
    const cart = await getCart().catch(() => null)
    const known = cart?.items.map(lineDetails).find(Boolean)
    if (known) {
      try {
        await next(known)
        return
      } catch {
        failure.value = props.strings.error
      }
    } else {
      failure.value = ''
    }
    open(pending, next)
  } finally {
    checking = false
    if (!leaving) trigger?.removeAttribute('aria-busy')
  }
}

function open(pending: PendingAction, next: Proceed) {
  action = pending
  proceed = next
  touched.phone = touched.trxId = false
  dialog.value?.showModal()
  document.documentElement.style.overflow = 'hidden'
  remember()
}

function remember() {
  saveDraft({ ...values, action, path: location.pathname })
}

/** Phones often reload the page while the shopper is in the bKash app: carry on where they were. */
function restore() {
  const draft = loadDraft()
  if (!draft) return
  values.phone = draft.phone
  values.trxId = draft.trxId
  if (draft.action && draft.path === location.pathname) open(draft.action, resume(draft.action))
}

function resume(pending: PendingAction): Proceed {
  if (pending.kind === 'checkout') return goToCheckout
  if (pending.kind === 'buy') return (details) => buyNow(pending.id, pending.quantity, details)
  return async (details) => {
    await addToCart(pending.id, pending.quantity, toProperties(details))
    const drawer = document.querySelector('cart-drawer') as (HTMLElement & { renderContents?: () => void }) | null
    if (drawer?.renderContents) return drawer.renderContents()
    leaving = true
    location.assign('/cart')
  }
}

function itemIn(form: HTMLFormElement) {
  const data = new FormData(form)
  return { id: Number(data.get('id')), quantity: Number(data.get('quantity')) || 1 }
}

async function confirm() {
  touched.phone = touched.trxId = true
  if (errorFor('phone')) return phoneInput.value?.focus()
  if (errorFor('trxId')) return trxInput.value?.focus()
  if (busy.value || !proceed) return
  busy.value = true
  failure.value = ''
  try {
    await proceed({ phone: normalisePhone(values.phone), trxId: normaliseTrxId(values.trxId) })
    clearDraft()
    values.trxId = ''
    if (!leaving) dialog.value?.close()
  } catch {
    failure.value = props.strings.error
    await nextTick()
  } finally {
    if (!leaving) busy.value = false
  }
}

/** Back button: browsers can restore the page exactly as it was left, still busy. */
function onPageShow(event: PageTransitionEvent) {
  if (!event.persisted) return
  leaving = busy.value = false
  dialog.value?.close()
  document.querySelectorAll('[aria-busy="true"]').forEach((el) => el.removeAttribute('aria-busy'))
}

function onClose() {
  document.documentElement.style.overflow = ''
  proceed = action = null
  // Closed before paying is confirmed: keep what was typed, but do not reopen by itself.
  if (values.phone || values.trxId) remember()
  else clearDraft()
}

async function copyNumber() {
  try {
    await navigator.clipboard.writeText(props.number)
    copied.value = true
    setTimeout(() => (copied.value = false), 2000)
  } catch {
    // Clipboard blocked: the number is still on screen and selectable.
  }
}

function setHidden(form: HTMLFormElement, name: string, value: string) {
  let input = form.querySelector<HTMLInputElement>(`input[type="hidden"][name="${name}"]`)
  if (!input) {
    input = document.createElement('input')
    input.type = 'hidden'
    input.name = name
    form.append(input)
  }
  input.value = value
}

function fillForm(form: HTMLFormElement, details: BkashDetails) {
  for (const [key, value] of Object.entries(toProperties(details))) setHidden(form, `properties[${key}]`, value)
}

function onSubmit(event: SubmitEvent) {
  const form = event.target as HTMLFormElement
  if (passing || !/\/cart\/add(\.js)?$/.test(new URL(form.action, location.href).pathname)) return
  event.preventDefault()
  event.stopImmediatePropagation()
  if (form.querySelector('[type="submit"][aria-disabled="true"]')) return
  const button = event.submitter ?? form.querySelector('[type="submit"]')
  const item = itemIn(form)
  if (form.matches('[data-aj-buynow]')) {
    return void gate(button, { kind: 'buy', ...item }, (details) => buyNow(item.id, item.quantity, details))
  }
  void gate(button, { kind: 'add', ...item }, (details) => {
    fillForm(form, details)
    // Hand the submit back to the theme (product-form.js), or to the browser if nothing handles it.
    const resumed = new Event('submit', { bubbles: true, cancelable: true })
    passing = true
    try {
      if (form.dispatchEvent(resumed)) {
        leaving = true
        HTMLFormElement.prototype.submit.call(form)
      }
    } finally {
      passing = false
    }
  })
}

/** Already in the cart (most pieces are one of a kind)? Then go to checkout without adding a second. */
async function buyNow(id: number, quantity: number, details: BkashDetails) {
  const { items } = await getCart()
  if (!items.some((line) => line.id === id)) {
    await addToCart(id, quantity, toProperties(details))
  }
  await goToCheckout(details)
}

async function goToCheckout(details: BkashDetails) {
  // Lines added before the popup existed, or by a form it does not cover.
  const { items } = await getCart()
  for (const line of items) {
    if (!lineDetails(line)) {
      await changeLine(line.key, line.quantity, { ...line.properties, ...toProperties(details) })
    }
  }
  leaving = true
  location.assign(props.checkoutUrl)
}

function onClick(event: MouseEvent) {
  if (!(event.target instanceof Element)) return
  const buy = event.target.closest<HTMLButtonElement>('[data-bkash-buy]')
  const checkout = event.target.closest('cart-drawer .checkout, a[href$="/checkout"], [name="checkout"]')
  if (!buy && !checkout) return
  event.preventDefault()
  event.stopImmediatePropagation()
  if (checkout) return void gate(checkout, { kind: 'checkout' }, goToCheckout)

  const form = buy!.form
  if (!form || form.querySelector('[name="add"]:disabled')) return
  const item = itemIn(form)
  void gate(buy, { kind: 'buy', ...item }, (details) => buyNow(item.id, item.quantity, details))
}

watch(values, () => action && remember())

onMounted(() => {
  restore()
  window.addEventListener('submit', onSubmit, true)
  window.addEventListener('click', onClick, true)
  window.addEventListener('pageshow', onPageShow)
})
onUnmounted(() => {
  window.removeEventListener('submit', onSubmit, true)
  window.removeEventListener('click', onClick, true)
  window.removeEventListener('pageshow', onPageShow)
})
</script>

<template>
  <dialog
    ref="dialog"
    class="bk"
    aria-labelledby="bkash-title"
    data-lenis-prevent
    @close="onClose"
    @cancel="busy && $event.preventDefault()"
  >
    <form class="bk-panel" novalidate @submit.prevent="confirm">
      <header class="bk-head">
        <!-- Focus starts here so phones do not open the keyboard before the instructions are read. -->
        <h2 id="bkash-title" class="bk-title" tabindex="-1" autofocus>{{ heading }}</h2>
        <button type="button" class="bk-close" :aria-label="strings.close" :disabled="busy" @click="dialog?.close()">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </header>

      <div class="bk-body">
        <p v-if="instructions" class="bk-intro">{{ instructions }}</p>

        <dl class="bk-pay">
          <div v-if="feeInside" class="bk-row">
            <dt>{{ strings.feeInside }}</dt>
            <dd>{{ feeInside }}</dd>
          </div>
          <div v-if="feeSub" class="bk-row">
            <dt>{{ strings.feeSub }}</dt>
            <dd>{{ feeSub }}</dd>
          </div>
          <div v-if="feeOutside" class="bk-row">
            <dt>{{ strings.feeOutside }}</dt>
            <dd>{{ feeOutside }}</dd>
          </div>
          <div class="bk-row">
            <dt>{{ numberType }}</dt>
            <dd class="bk-num">{{ number }}</dd>
          </div>
        </dl>
        <button type="button" class="bk-copy" aria-live="polite" @click="copyNumber">
          {{ copied ? strings.copied : strings.copy }}
        </button>

        <div class="bk-field">
          <label for="bkash-phone">{{ strings.phone }}</label>
          <input
            id="bkash-phone"
            ref="phoneInput"
            v-model="values.phone"
            type="tel"
            inputmode="tel"
            autocomplete="tel-national"
            enterkeyhint="next"
            maxlength="20"
            aria-describedby="bkash-phone-msg"
            :aria-invalid="touched.phone && !!errorFor('phone')"
            @blur="tidy('phone')"
          >
          <p id="bkash-phone-msg" class="bk-msg" :class="{ 'is-bad': touched.phone && errorFor('phone') }" aria-live="polite">
            {{ (touched.phone && errorFor('phone')) || strings.phoneHint }}
          </p>
        </div>

        <div class="bk-field">
          <label for="bkash-trx">{{ strings.trxId }}</label>
          <input
            id="bkash-trx"
            ref="trxInput"
            v-model="values.trxId"
            class="bk-trx"
            type="text"
            autocomplete="off"
            autocapitalize="characters"
            autocorrect="off"
            spellcheck="false"
            enterkeyhint="done"
            maxlength="20"
            aria-describedby="bkash-trx-msg"
            :aria-invalid="touched.trxId && !!errorFor('trxId')"
            @blur="tidy('trxId')"
          >
          <p id="bkash-trx-msg" class="bk-msg" :class="{ 'is-bad': touched.trxId && errorFor('trxId') }" aria-live="polite">
            {{ (touched.trxId && errorFor('trxId')) || strings.trxIdHint }}
          </p>
        </div>
      </div>

      <footer class="bk-foot">
        <p v-if="failure" class="bk-msg is-bad" role="alert">{{ failure }}</p>
        <button type="submit" class="bk-go" :disabled="busy">{{ busy ? strings.saving : strings.confirm }}</button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
/* Same drawer as the size guide (.vz-sg): right side on desktop, bottom sheet on phones.
   px, not rem: the theme's root font size follows the merchant's body scale. */
.bk {
  --bk-bg: #0e0e10;
  --bk-ink: #f4f1ea;
  --bk-mute: rgba(244, 241, 234, 0.68);
  --bk-line: rgba(255, 255, 255, 0.12);
  --bk-edge: rgba(255, 255, 255, 0.34);
  --bk-bad: #f0a196;
  --bk-from: 100% 0;
  position: fixed;
  inset: 0 0 0 auto;
  width: min(440px, 100vw);
  max-width: none;
  height: 100dvh;
  max-height: none;
  margin: 0;
  padding: 0;
  overflow: hidden;
  border: 0;
  border-left: 1px solid var(--bk-line);
  background: var(--bk-bg);
  color: var(--bk-ink);
  font-family: var(--font-body-family, inherit);
  font-size: 16px;
  line-height: 1.5;
  letter-spacing: normal;
  translate: var(--bk-from);
  transition: translate 0.2s ease-in, overlay 0.2s allow-discrete, display 0.2s allow-discrete;
}
.bk *,
.bk {
  box-sizing: border-box;
}
.bk[open] {
  translate: 0 0;
  transition: translate 0.32s cubic-bezier(0.22, 1, 0.36, 1), overlay 0.32s allow-discrete, display 0.32s allow-discrete;
}
.bk::backdrop {
  background: rgba(0, 0, 0, 0.6);
  opacity: 0;
  transition: opacity 0.2s ease, overlay 0.2s allow-discrete, display 0.2s allow-discrete;
}
.bk[open]::backdrop {
  opacity: 1;
}
@starting-style {
  .bk[open] {
    translate: var(--bk-from);
  }
  .bk[open]::backdrop {
    opacity: 0;
  }
}
.bk-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  max-height: inherit;
}
.bk-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 18px 24px;
  border-bottom: 1px solid var(--bk-line);
}
.bk-title {
  margin: 0;
  color: var(--bk-ink);
  font-family: var(--font-heading-family, inherit);
  font-size: 26px;
  font-weight: 400;
  line-height: 1.2;
  letter-spacing: 0.01em;
  outline: none;
  box-shadow: none;
}
.bk-close {
  flex: none;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  margin-right: -8px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--bk-ink);
  cursor: pointer;
}
.bk-body {
  flex: 1;
  min-height: 0;
  padding: 24px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
}
.bk-intro {
  margin: 0 0 20px;
  color: var(--bk-mute);
  white-space: pre-line;
  text-wrap: pretty;
}
.bk-pay {
  margin: 0;
  border-top: 1px solid var(--bk-line);
}
.bk-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 0;
  border-bottom: 1px solid var(--bk-line);
}
.bk-row dt {
  color: var(--bk-mute);
}
.bk-row dd {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
  line-height: 1.3;
  font-variant-numeric: lining-nums tabular-nums;
}
.bk-num {
  letter-spacing: 0.02em;
  user-select: all;
}
.bk-copy {
  display: block;
  min-height: 44px;
  margin: 0 0 16px auto;
  padding: 0;
  border: 0;
  background: none;
  color: var(--bk-ink);
  font: inherit;
  text-decoration: underline;
  text-underline-offset: 4px;
  text-decoration-thickness: 1px;
  cursor: pointer;
}
.bk-field + .bk-field {
  margin-top: 20px;
}
.bk-field label {
  display: block;
  margin-bottom: 8px;
  color: var(--bk-ink);
}
.bk-field input {
  display: block;
  width: 100%;
  height: 54px;
  margin: 0;
  padding: 0 16px;
  border: 1px solid var(--bk-edge);
  border-radius: 0;
  background: transparent;
  color: var(--bk-ink);
  font: inherit;
  font-size: 18px; /* below 16px iOS zooms the page on focus */
  font-variant-numeric: lining-nums tabular-nums;
  letter-spacing: 0.02em;
  appearance: none;
  transition: border-color 0.15s ease;
}
.bk-field .bk-trx {
  text-transform: uppercase;
}
.bk-field input:focus {
  border-color: var(--bk-ink);
  outline: 1px solid var(--bk-ink);
  outline-offset: 0;
  box-shadow: none;
}
.bk-field input[aria-invalid='true'] {
  border-color: var(--bk-bad);
  outline-color: var(--bk-bad);
}
.bk-msg {
  margin: 8px 0 0;
  color: var(--bk-mute);
  font-size: 14px;
  line-height: 1.4;
}
.bk-msg.is-bad {
  color: var(--bk-bad);
}
.bk-foot {
  padding: 16px 24px calc(20px + env(safe-area-inset-bottom));
  border-top: 1px solid var(--bk-line);
}
.bk-foot .bk-msg {
  margin: 0 0 12px;
}
/* Matches the product page's "Buy it now". */
.bk-go {
  display: block;
  width: 100%;
  min-height: 58px;
  padding: 0 20px;
  border: 1px solid #f4efe6;
  border-radius: 0;
  background: #f4efe6;
  color: #0b0b0b;
  font: inherit;
  font-size: 18px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease, transform 0.1s ease;
}
.bk-go:active:not(:disabled) {
  transform: scale(0.985);
}
.bk-go:disabled {
  opacity: 0.6;
  cursor: progress;
}
@media (hover: hover) {
  .bk-go:hover:not(:disabled) {
    background: transparent;
    color: #f4efe6;
  }
  .bk-copy:hover {
    color: var(--bk-mute);
  }
}
.bk button:focus-visible {
  outline: 2px solid var(--bk-ink);
  outline-offset: 3px;
  box-shadow: none;
}
@media (max-width: 749px) {
  .bk {
    --bk-from: 0 100%;
    inset: auto 0 0;
    width: 100%;
    height: auto;
    max-height: 92dvh;
    border-left: 0;
    border-top: 1px solid var(--bk-line);
    border-radius: 18px 18px 0 0;
  }
  .bk-head {
    padding: 12px 20px;
  }
  .bk-title {
    font-size: 24px;
  }
  .bk-body {
    padding: 18px 20px;
  }
  .bk-intro {
    margin-bottom: 14px;
  }
  .bk-row {
    padding: 8px 0;
  }
  .bk-copy {
    margin-bottom: 8px;
  }
  .bk-foot {
    padding: 14px 20px calc(16px + env(safe-area-inset-bottom));
  }
}
@media (prefers-reduced-motion: reduce) {
  .bk,
  .bk[open],
  .bk::backdrop {
    transition: none;
  }
}
</style>
