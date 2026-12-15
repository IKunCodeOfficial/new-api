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
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toaster, toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { ApiKeysDialogs } from '../api-keys-dialogs'
import { ApiKeysPrimaryButtons } from '../api-keys-primary-buttons'
import { ApiKeysProvider } from '../api-keys-provider'

let client: QueryClient

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { enabled: false, retry: false } },
  })
})

afterEach(() => {
  cleanup()
  toast.dismiss()
  client.clear()
  vi.restoreAllMocks()
})

function renderKeysToolbar() {
  return render(
    <QueryClientProvider client={client}>
      <ApiKeysProvider>
        <ApiKeysPrimaryButtons />
        <ApiKeysDialogs />
      </ApiKeysProvider>
      <Toaster />
    </QueryClientProvider>
  )
}

it('regenerates every key only after the confirmation button is clicked', async () => {
  const user = userEvent.setup()
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: { count: 3 } } })
  renderKeysToolbar()

  await user.click(screen.getByRole('button', { name: 'Regenerate All Keys' }))
  const dialog = await screen.findByRole('alertdialog', {
    name: 'Regenerate all API keys?',
  })
  expect(dialog).toHaveTextContent(
    'The current secrets stop working immediately'
  )
  expect(post).not.toHaveBeenCalled()

  await user.click(screen.getByRole('button', { name: 'Regenerate all' }))

  expect(post).toHaveBeenCalledExactlyOnceWith('/api/token/regenerate')
  expect(
    await screen.findByText('Regenerated 3 API key(s)')
  ).toBeInTheDocument()
  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  )
})

it('keeps the keys when the confirmation is cancelled', async () => {
  const user = userEvent.setup()
  const post = vi.spyOn(api, 'post')
  renderKeysToolbar()

  await user.click(screen.getByRole('button', { name: 'Regenerate All Keys' }))
  await screen.findByRole('alertdialog', { name: 'Regenerate all API keys?' })
  await user.click(screen.getByRole('button', { name: 'Cancel' }))

  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  )
  expect(post).not.toHaveBeenCalled()
})

it('keeps the dialog open and reports a server refusal', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: false, message: 'Failed to regenerate API keys' },
  })
  renderKeysToolbar()

  await user.click(screen.getByRole('button', { name: 'Regenerate All Keys' }))
  await screen.findByRole('alertdialog', { name: 'Regenerate all API keys?' })
  await user.click(screen.getByRole('button', { name: 'Regenerate all' }))

  expect(
    await screen.findByText('Failed to regenerate API keys')
  ).toBeInTheDocument()
  expect(
    screen.getByRole('alertdialog', { name: 'Regenerate all API keys?' })
  ).toBeInTheDocument()
})
