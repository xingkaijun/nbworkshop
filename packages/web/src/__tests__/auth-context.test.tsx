import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { api, ApiError, setPrincipal, type Session } from '../api'
import { AuthGate } from '../auth-context'

const admin: Session = {
  user: { id: 'test', name: 'Tester', role: 'admin' },
  logoutUrl: '/logout', canSeeSalary: true, canEditParticulars: true,
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setPrincipal('')
})

it('covers cached payroll on return and unmounts it when the same account is downgraded', async () => {
  let resolve!: (value: Session) => void
  const pending = new Promise<Session>((done) => { resolve = done })
  vi.spyOn(api, 'session').mockResolvedValueOnce(admin).mockReturnValueOnce(pending)
  render(<AuthGate><div>Cached payroll</div></AuthGate>)
  expect(await screen.findByText('Cached payroll')).toBeVisible()
  fireEvent.focus(window)
  expect(screen.getByText('Cached payroll')).not.toBeVisible()
  await act(async () => resolve({ ...admin, user: { ...admin.user, role: 'member' }, canSeeSalary: false }))
  expect(screen.queryByText('Cached payroll')).not.toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent('access changed')
})

it('keeps payroll hidden offline, retries, and clears it on an account change', async () => {
  vi.spyOn(api, 'session').mockResolvedValueOnce(admin).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(admin).mockRejectedValueOnce(new ApiError(403, 'principal_changed'))
  render(<AuthGate><div>Cached payroll</div></AuthGate>)
  await screen.findByText('Cached payroll')
  fireEvent(document, new Event('visibilitychange'))
  const retry = await screen.findByRole('button', { name: 'Retry access check' })
  expect(screen.getByText('Cached payroll')).not.toBeVisible()
  await act(async () => { fireEvent.click(retry) })
  expect(screen.getByText('Cached payroll')).toBeVisible()
  fireEvent.focus(window)
  expect(await screen.findByRole('alert')).toHaveTextContent('sign-in changed')
  expect(screen.queryByText('Cached payroll')).not.toBeInTheDocument()
})
