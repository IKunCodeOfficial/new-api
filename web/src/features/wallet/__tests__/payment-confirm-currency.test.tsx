/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { createInstance } from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { INTERFACE_LANGUAGE_OPTIONS, toIntlLocale } from '@/i18n/languages'
import en from '@/i18n/locales/en.json'
import zh from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { PaymentConfirmDialog } from '../components/dialogs/payment-confirm-dialog'
import { RechargeFormCard } from '../components/recharge-form-card'
import { PAYMENT_TYPES } from '../constants'
import { Wallet } from '../index'
import { formatCnyAmount, type GatewayPresetPricing } from '../lib'
import type { TopupInfo } from '../types'

const i18n = createInstance()

beforeEach(async () => {
  await i18n.use(initReactI18next).init({
    lng: 'en',
    fallbackLng: false,
    nsSeparator: false,
    resources: { en, zh },
    interpolation: { escapeValue: false },
  })
})

function renderDialog(
  paymentAmount: number,
  paymentInCny?: boolean,
  quoteState: { calculating?: boolean; quoteUnavailable?: boolean } = {}
) {
  render(
    <I18nextProvider i18n={i18n}>
      <PaymentConfirmDialog
        open
        onOpenChange={vi.fn()}
        onConfirm={vi.fn()}
        topupAmount={2}
        paymentAmount={paymentAmount}
        paymentMethod={{ name: 'WooshPay', type: PAYMENT_TYPES.WOOSHPAY }}
        calculating={quoteState.calculating ?? false}
        quoteUnavailable={quoteState.quoteUnavailable}
        processing={false}
        paymentInCny={paymentInCny}
      />
    </I18nextProvider>
  )
}

it('the payment can be confirmed once the amount is quoted', () => {
  renderDialog(16, true)
  expect(screen.getByRole('button', { name: 'Confirm Payment' })).toBeEnabled()
})

it.each([
  { state: 'being quoted again', quoteState: { calculating: true } },
  { state: 'without a quote', quoteState: { quoteUnavailable: true } },
])(
  'the payment cannot be confirmed while the amount is $state',
  ({ quoteState }) => {
    renderDialog(0, false, quoteState)
    expect(
      screen.getByRole('button', { name: 'Confirm Payment' })
    ).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
  }
)

it.each([
  { amount: 16, shown: /^CNY\s16\.00$/ },
  { amount: 73, shown: /^CNY\s73\.00$/ },
  { amount: 1.2, shown: /^CNY\s1\.20$/ },
])(
  'a WooshPay payment of $amount shows the CNY amount with 2 decimals',
  ({ amount, shown }) => {
    renderDialog(amount, true)
    expect(screen.getByText(shown)).toBeVisible()
  }
)

it('the WooshPay CNY amount follows the interface language', async () => {
  renderDialog(1234.5, true)
  expect(screen.getByText(/^CNY\s1,234\.50$/)).toBeVisible()
  await act(() => i18n.changeLanguage('zh'))
  expect(screen.getByText(/CNY\s?1,234\.50/)).toBeVisible()
})

it('a payment not quoted in CNY keeps the plain amount', () => {
  renderDialog(16)
  expect(screen.getByText('16')).toBeVisible()
  expect(screen.queryByText(/CNY/)).toBeNull()
})

function renderPresets(
  gatewayPricing?: GatewayPresetPricing,
  paymentInCny?: boolean
) {
  render(
    <I18nextProvider i18n={i18n}>
      <RechargeFormCard
        topupInfo={{
          enable_online_topup: false,
          enable_stripe_topup: false,
          enable_wooshpay_topup: true,
          wooshpay_min_topup: 1,
          pay_methods: [{ name: 'WooshPay', type: PAYMENT_TYPES.WOOSHPAY }],
          min_topup: 1,
          stripe_min_topup: 1,
          amount_options: [],
          discount: {},
        }}
        presetAmounts={[{ value: 2 }, { value: 5, discount: 0.8 }]}
        selectedPreset={null}
        onSelectPreset={vi.fn()}
        topupAmount={2}
        onTopupAmountChange={vi.fn()}
        paymentAmount={16}
        calculating={false}
        onPaymentMethodSelect={vi.fn()}
        paymentLoading={null}
        redemptionCode=''
        onRedemptionCodeChange={vi.fn()}
        onRedeem={vi.fn()}
        redeeming={false}
        priceRatio={7.3}
        gatewayPricing={gatewayPricing}
        paymentInCny={paymentInCny}
      />
    </I18nextProvider>
  )
}

it('WooshPay preset cards show the WooshPay price in CNY', () => {
  renderPresets({ pricePerAmount: 8 })
  expect(screen.getByText(/^Pay CNY\s16\.00$/)).toBeVisible()
  expect(screen.getByText(/^Pay CNY\s32\.00/)).toBeVisible()
  expect(screen.getByText(/Save CNY\s8\.00/)).toBeVisible()
})

it('preset cards without gateway pricing keep the regular price', () => {
  renderPresets()
  expect(screen.getByText('Pay 14.6')).toBeVisible()
  expect(screen.queryByText(/CNY/)).toBeNull()
})

it('the amount field shows the quoted WooshPay amount in CNY', () => {
  renderPresets({ pricePerAmount: 8 }, true)
  expect(screen.getByText(/^CNY\s16\.00$/)).toBeVisible()
})

function renderPayMethods(topupInfo: TopupInfo, topupAmount: number) {
  render(
    <I18nextProvider i18n={i18n}>
      <RechargeFormCard
        topupInfo={topupInfo}
        presetAmounts={[]}
        selectedPreset={null}
        onSelectPreset={vi.fn()}
        topupAmount={topupAmount}
        onTopupAmountChange={vi.fn()}
        paymentAmount={73}
        calculating={false}
        onPaymentMethodSelect={vi.fn()}
        paymentLoading={null}
        redemptionCode=''
        onRedemptionCodeChange={vi.fn()}
        onRedeem={vi.fn()}
        redeeming={false}
      />
    </I18nextProvider>
  )
}

// Stripe asks for at least 100 and sets the common minimum; the server
// checks a WooshPay order against 1 only.
const stripeAndWooshpayTopupInfo: TopupInfo = {
  enable_online_topup: false,
  enable_stripe_topup: true,
  stripe_min_topup: 100,
  enable_wooshpay_topup: true,
  wooshpay_min_topup: 1,
  pay_methods: [
    { name: 'Stripe', type: PAYMENT_TYPES.STRIPE, min_topup: 100 },
    { name: 'WooshPay', type: PAYMENT_TYPES.WOOSHPAY, min_topup: 1 },
  ],
  min_topup: 1,
  amount_options: [],
  discount: {},
}

it('with Stripe at 100 and WooshPay at 1, an amount of 10 can be paid with WooshPay but not Stripe', () => {
  renderPayMethods(stripeAndWooshpayTopupInfo, 10)

  expect(screen.getByRole('button', { name: 'WooshPay' })).toBeEnabled()
  expect(screen.getByRole('button', { name: /^Stripe\. / })).toBeDisabled()
})

it('with Stripe at 100 and WooshPay at 1, the amount field states and accepts a minimum of 1', () => {
  renderPayMethods(stripeAndWooshpayTopupInfo, 10)

  const field = screen.getByPlaceholderText('Minimum 1')
  expect(field).toHaveAttribute('min', '1')
})

it('with only epay methods, the amount field keeps the common minimum', () => {
  renderPayMethods(
    {
      enable_online_topup: true,
      enable_stripe_topup: false,
      pay_methods: [{ name: 'Alipay', type: 'alipay' }],
      min_topup: 5,
      stripe_min_topup: 1,
      amount_options: [],
      discount: {},
    },
    10
  )

  const field = screen.getByPlaceholderText('Minimum 5')
  expect(field).toHaveAttribute('min', '5')
})

// Each interface language goes through toIntlLocale before reaching Intl;
// the amount always has 2 decimals.
it.each([
  { language: 'zhCN', shown: /^CNY\s1,234\.50$/ },
  { language: 'zhTW', shown: /^CNY\s1,234\.50$/ },
  { language: 'en', shown: /^CNY\s1,234\.50$/ },
  { language: 'fr', shown: /^1\s234,50\sCNY$/ },
  { language: 'ru', shown: /^1\s234,50\sCNY$/ },
  { language: 'ja', shown: /^CNY\s1,234\.50$/ },
  { language: 'vi', shown: /^1\.234,50\sCNY$/ },
])(
  'formats a CNY amount for the $language interface language',
  ({ language, shown }) => {
    expect(formatCnyAmount(1234.5, toIntlLocale(language))).toMatch(shown)
  }
)

it('covers every interface language', () => {
  expect(
    INTERFACE_LANGUAGE_OPTIONS.map((option) => option.code).sort()
  ).toEqual(['en', 'fr', 'ja', 'ru', 'vi', 'zhCN', 'zhTW'])
})

it.each(['not a language!', 'zhCN'])(
  'an invalid locale %s falls back to the default locale with 2 decimals',
  (locale) => {
    expect(toIntlLocale('not a language!')).toBeUndefined()
    expect(formatCnyAmount(1234.5, locale)).toMatch(/1.?234[.,]50/)
    expect(formatCnyAmount(1234.5, locale)).toMatch(/CNY/)
  }
)

it('a non-finite amount is shown as a dash', () => {
  expect(formatCnyAmount(Number.NaN, 'en')).toBe('-')
})

describe('wallet page: choosing a payment method', () => {
  // WooshPay and an epay method (Alipay), both with a minimum of 1.
  const topupInfo = {
    enable_online_topup: true,
    enable_stripe_topup: false,
    enable_wooshpay_topup: true,
    wooshpay_min_topup: 1,
    wooshpay_unit_price: 7.3,
    pay_methods: [
      { name: 'WooshPay', type: PAYMENT_TYPES.WOOSHPAY },
      { name: 'Alipay', type: 'alipay' },
    ],
    min_topup: 1,
    stripe_min_topup: 1,
    amount_options: [],
    discount: {},
  }
  const quoteUrls = {
    wooshpay: '/api/user/wooshpay/amount',
    alipay: '/api/user/amount',
  }
  const refusal = {
    data: {
      message: 'error',
      data: 'Payment amount is too high',
      message_key: 'Payment amount is too high',
    },
  }

  // Top-up info the page loads; a test may replace it before rendering.
  let servedTopupInfo: TopupInfo = topupInfo
  // Quote replies the test holds back, by URL; other quotes succeed at once.
  let heldQuotes: Record<string, Promise<unknown>[]> = {}
  // Loads (top-up info, site status) the test holds back, by URL.
  let heldLoads: Record<string, Promise<unknown>[]> = {}

  function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((r) => {
      resolve = r
    })
    return { promise, resolve }
  }

  function holdQuote(url: string) {
    const reply = deferred<unknown>()
    ;(heldQuotes[url] ??= []).push(reply.promise)
    return reply
  }

  function holdLoad(url: string) {
    const reply = deferred<unknown>()
    ;(heldLoads[url] ??= []).push(reply.promise)
    return reply
  }

  beforeEach(() => {
    servedTopupInfo = topupInfo
    heldQuotes = {}
    heldLoads = {}
    // The site currency starts at its default (USD) in every test.
    useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
    vi.spyOn(toast, 'error').mockReturnValue('shown')
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      const held = heldLoads[url]?.shift()
      if (held) return held
      if (url === '/api/user/topup/info') {
        return { data: { success: true, data: servedTopupInfo } }
      }
      if (url === '/api/user/self') {
        return {
          data: {
            success: true,
            data: { id: 1, quota: 0, used_quota: 0, request_count: 0 },
          },
        }
      }
      if (url.startsWith('/api/user/topup/self?')) {
        return { data: { success: true, data: { items: [], total: 0 } } }
      }
      return { data: { success: true, data: null } }
    })
    vi.spyOn(api, 'post').mockImplementation(async (url: string) => {
      const held = heldQuotes[url]?.shift()
      if (held) return held
      if (url === quoteUrls.wooshpay) {
        return { data: { message: 'success', data: { amount: '7.30' } } }
      }
      return { data: { message: 'success', data: '1.00' } }
    })
  })

  function renderWalletPage() {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={client}>
        <I18nextProvider i18n={i18n}>
          <Wallet />
        </I18nextProvider>
      </QueryClientProvider>
    )
  }

  // The first quote the page asks for once the top-up info is loaded.
  async function firstQuoteRequest() {
    await waitFor(() => expect(api.post).toHaveBeenCalled())
    const [url, request] = vi.mocked(api.post).mock.calls[0]
    return { url, request }
  }

  it('with Stripe at 100 and WooshPay at 1, the page starts at the stated minimum of 1 and quotes it with WooshPay', async () => {
    servedTopupInfo = {
      enable_online_topup: false,
      enable_stripe_topup: true,
      stripe_min_topup: 100,
      enable_wooshpay_topup: true,
      wooshpay_min_topup: 1,
      wooshpay_unit_price: 7.3,
      pay_methods: [
        { name: 'Stripe', type: PAYMENT_TYPES.STRIPE },
        { name: 'WooshPay', type: PAYMENT_TYPES.WOOSHPAY },
      ],
      min_topup: 1,
      amount_options: [],
      discount: {},
    }
    renderWalletPage()

    const amountField = await screen.findByPlaceholderText('Minimum 1')
    await waitFor(() => expect(amountField).toHaveValue(1))
    expect(await firstQuoteRequest()).toEqual({
      url: quoteUrls.wooshpay,
      request: { amount: 1 },
    })
    expect(await screen.findByText(/^CNY\s7\.30$/)).toBeVisible()
    expect(api.post).toHaveBeenCalledTimes(1)
  })

  // A Tokens site: one WooshPay unit is 500000 tokens, the minimum is one unit.
  const tokensTopupInfo: TopupInfo = {
    enable_online_topup: false,
    enable_stripe_topup: false,
    enable_wooshpay_topup: true,
    wooshpay_min_topup: 500000,
    wooshpay_unit_price: 7.3,
    pay_methods: [{ name: 'WooshPay', type: PAYMENT_TYPES.WOOSHPAY }],
    min_topup: 500000,
    stripe_min_topup: 500000,
    amount_options: [],
    discount: {},
  }
  const tokensStatus = {
    data: {
      success: true,
      data: { quota_display_type: 'TOKENS', quota_per_unit: 500000 },
    },
  }

  it('on a Tokens site whose currency arrives after the top-up info, the minimum is quoted with WooshPay once the currency arrives', async () => {
    servedTopupInfo = tokensTopupInfo
    const status = holdLoad('/api/status')
    renderWalletPage()
    const amountField = await screen.findByPlaceholderText('Minimum 500000')
    await waitFor(() => expect(amountField).toHaveValue(500000))

    await act(async () => {
      status.resolve(tokensStatus)
    })

    expect(await screen.findByText(/^CNY\s7\.30$/)).toBeVisible()
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(await firstQuoteRequest()).toEqual({
      url: quoteUrls.wooshpay,
      request: { amount: 500000 },
    })
  })

  it('on a Tokens site whose currency arrives before the top-up info, the minimum is quoted with WooshPay exactly once', async () => {
    servedTopupInfo = tokensTopupInfo
    const status = holdLoad('/api/status')
    const topup = holdLoad('/api/user/topup/info')
    renderWalletPage()

    await act(async () => {
      status.resolve(tokensStatus)
    })
    await waitFor(() =>
      expect(
        useSystemConfigStore.getState().config.currency.quotaDisplayType
      ).toBe('TOKENS')
    )
    await act(async () => {
      topup.resolve({ data: { success: true, data: tokensTopupInfo } })
    })

    expect(await screen.findByText(/^CNY\s7\.30$/)).toBeVisible()
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(await firstQuoteRequest()).toEqual({
      url: quoteUrls.wooshpay,
      request: { amount: 500000 },
    })
  })

  it('with a stored Tokens currency on a site now in USD, the minimum of 1 is quoted with WooshPay once the USD currency arrives', async () => {
    // The Tokens currency a previous visit left in local storage.
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: 'TOKENS',
        quotaPerUnit: 500000,
      },
    })
    servedTopupInfo = {
      ...tokensTopupInfo,
      wooshpay_min_topup: 1,
      min_topup: 1,
    }
    const status = holdLoad('/api/status')
    renderWalletPage()
    const amountField = await screen.findByPlaceholderText('Minimum 1')
    await waitFor(() => expect(amountField).toHaveValue(1))

    await act(async () => {
      status.resolve({
        data: { success: true, data: { quota_display_type: 'USD' } },
      })
    })

    expect(await screen.findByText(/^CNY\s7\.30$/)).toBeVisible()
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(await firstQuoteRequest()).toEqual({
      url: quoteUrls.wooshpay,
      request: { amount: 1 },
    })
  })

  describe('on a Tokens site that lists Alipay before WooshPay at the same minimum', () => {
    const alipayFirstTopupInfo: TopupInfo = {
      ...tokensTopupInfo,
      enable_online_topup: true,
      pay_methods: [
        { name: 'Alipay', type: 'alipay' },
        { name: 'WooshPay', type: PAYMENT_TYPES.WOOSHPAY },
      ],
    }

    // Loads the page with the currency held back, then lets it arrive.
    async function renderWithCurrencyArrivingLast() {
      servedTopupInfo = alipayFirstTopupInfo
      const status = holdLoad('/api/status')
      renderWalletPage()
      const wooshpay = await screen.findByRole('button', { name: 'WooshPay' })
      await waitFor(() => expect(wooshpay).toBeEnabled())
      await firstQuoteRequest()
      await act(async () => {
        status.resolve(tokensStatus)
      })
      await waitFor(() =>
        expect(
          useSystemConfigStore.getState().config.currency.quotaDisplayType
        ).toBe('TOKENS')
      )
      return wooshpay
    }

    it('the currency arriving after the Alipay quote asks for no further quote', async () => {
      await renderWithCurrencyArrivingLast()

      expect(api.post).toHaveBeenCalledTimes(1)
      expect(await firstQuoteRequest()).toEqual({
        url: quoteUrls.alipay,
        request: { amount: 500000 },
      })
    })

    it('choosing WooshPay after the currency arrived quotes the minimum in tokens and opens the confirm dialog ready to confirm', async () => {
      const wooshpay = await renderWithCurrencyArrivingLast()

      fireEvent.click(wooshpay)
      const dialog = await screen.findByRole('alertdialog')

      expect(api.post).toHaveBeenLastCalledWith(
        quoteUrls.wooshpay,
        { amount: 500000 },
        expect.anything()
      )
      expect(
        within(dialog).getByRole('button', { name: 'Confirm Payment' })
      ).toBeEnabled()
    })
  })

  it('with Stripe as the only gateway, the page starts at the Stripe minimum and quotes it with Stripe', async () => {
    servedTopupInfo = {
      enable_online_topup: false,
      enable_stripe_topup: true,
      stripe_min_topup: 100,
      pay_methods: [{ name: 'Stripe', type: PAYMENT_TYPES.STRIPE }],
      min_topup: 1,
      amount_options: [],
      discount: {},
    }
    renderWalletPage()

    const amountField = await screen.findByPlaceholderText('Minimum 100')
    await waitFor(() => expect(amountField).toHaveValue(100))
    expect(await firstQuoteRequest()).toEqual({
      url: '/api/user/stripe/amount',
      request: { amount: 100 },
    })
  })

  async function renderWallet() {
    renderWalletPage()
    const wooshpay = await screen.findByRole('button', { name: 'WooshPay' })
    await waitFor(() => expect(wooshpay).toBeEnabled())
    return {
      wooshpay,
      alipay: screen.getByRole('button', { name: 'Alipay' }),
      amountField: screen.getByPlaceholderText('Minimum 1'),
    }
  }

  it('a WooshPay quote that returns after the amount changed opens no confirm dialog', async () => {
    const { wooshpay, amountField } = await renderWallet()
    const chosen = holdQuote(quoteUrls.wooshpay)
    const changed = holdQuote(quoteUrls.wooshpay)

    fireEvent.click(wooshpay)
    await waitFor(() => expect(wooshpay).toBeDisabled())
    fireEvent.change(amountField, { target: { value: '20' } })
    await act(async () => {
      chosen.resolve({
        data: { message: 'success', data: { amount: '7.30' } },
      })
    })
    await waitFor(() => expect(wooshpay).toBeEnabled())

    expect(screen.queryByRole('alertdialog')).toBeNull()

    await act(async () => {
      changed.resolve({
        data: { message: 'success', data: { amount: '146.00' } },
      })
    })
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('a refused WooshPay quote opens no confirm dialog', async () => {
    const { wooshpay } = await renderWallet()
    const quote = holdQuote(quoteUrls.wooshpay)

    fireEvent.click(wooshpay)
    await act(async () => {
      quote.resolve(refusal)
    })
    await waitFor(() => expect(wooshpay).toBeEnabled())

    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(toast.error).toHaveBeenCalledWith('Payment amount is too high')
  })

  it('a quoted WooshPay payment opens the confirm dialog ready to confirm', async () => {
    const { wooshpay } = await renderWallet()

    fireEvent.click(wooshpay)
    const dialog = await screen.findByRole('alertdialog')

    expect(
      within(dialog).getByRole('button', { name: 'Confirm Payment' })
    ).toBeEnabled()
  })

  it('a refused epay quote still opens the confirm dialog ready to confirm', async () => {
    const { alipay } = await renderWallet()
    const quote = holdQuote(quoteUrls.alipay)

    fireEvent.click(alipay)
    await act(async () => {
      quote.resolve(refusal)
    })
    const dialog = await screen.findByRole('alertdialog')

    expect(
      within(dialog).getByRole('button', { name: 'Confirm Payment' })
    ).toBeEnabled()
  })
})
