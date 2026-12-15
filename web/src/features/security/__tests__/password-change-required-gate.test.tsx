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
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore, type AuthUser } from '@/stores/auth-store'

import { PasswordChangeRequiredGate } from '../components/password-change-required-gate'

const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigate,
}))

const restrictedUser: AuthUser = {
  id: 7,
  username: 'leaked-user',
  role: 1,
  has_password: true,
  password_change_required: true,
}
let client: QueryClient

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  useAuthStore.getState().auth.setUser(restrictedUser)
})

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  navigate.mockReset()
  useAuthStore.getState().auth.reset('idle')
})

function renderGate() {
  return render(
    <QueryClientProvider client={client}>
      <PasswordChangeRequiredGate />
    </QueryClientProvider>
  )
}

it('explains the incident and offers only a password change or sign-out', () => {
  renderGate()

  expect(
    screen.getByText('Change your password to continue')
  ).toBeInTheDocument()
  expect(
    screen.getByText(/API keys created before 2026-12-16 01:00:00/)
  ).toBeInTheDocument()
  expect(
    screen.getAllByRole('button').map((button) => button.textContent)
  ).toEqual(['Sign out', 'Change Password'])
})

it('unlocks the console with the refreshed user after the password is changed', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/verify/methods') {
      return {
        data: {
          success: true,
          data: {
            scope: 'account.password.change',
            methods: [{ method: 'password', available: true }],
            oauth_providers: [],
            password_encryption_enabled: false,
          },
        },
      }
    }
    return {
      data: {
        success: true,
        data: { ...restrictedUser, password_change_required: false },
      },
    }
  })
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        scope: 'account.password.change',
        method: 'password',
        proof_token: 'password-proof',
        expires_at: Math.floor(Date.now() / 1000) + 60,
      },
    },
  })
  const put = vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: true, data: { has_password: true } },
  })
  renderGate()

  await user.click(screen.getByRole('button', { name: 'Change Password' }))
  await user.type(
    await screen.findByLabelText('Current Password'),
    'old-password-1'
  )
  await user.type(screen.getByLabelText('New Password'), 'new-password-1')
  await user.type(
    screen.getByLabelText('Confirm New Password'),
    'new-password-1'
  )
  const dialog = screen.getByRole('dialog', { name: 'Change Password' })
  await user.click(
    within(dialog).getByRole('button', { name: 'Change Password' })
  )

  await waitFor(() =>
    expect(useAuthStore.getState().auth.user?.password_change_required).toBe(
      false
    )
  )
  expect(put).toHaveBeenCalledWith(
    '/api/user/self',
    expect.objectContaining({
      original_password: 'old-password-1',
      password: 'new-password-1',
    }),
    expect.anything()
  )
})

it('sends an account with a reachable mailbox to the emailed reset instead of the in-session change', async () => {
  const user = userEvent.setup()
  useAuthStore.getState().auth.setUser({
    ...restrictedUser,
    email: 'leaked@example.com',
    password_change_method: 'email',
  })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  renderGate()

  expect(screen.getByText(/leaked@example.com/)).toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Change Password' })
  ).not.toBeInTheDocument()

  await user.click(
    screen.getByRole('button', { name: 'Reset password by email' })
  )

  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/user/auth/logout',
      undefined,
      expect.anything()
    )
  )
  expect(navigate).toHaveBeenCalledWith({
    to: '/forgot-password',
    replace: true,
  })
})
