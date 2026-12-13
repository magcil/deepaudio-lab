import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// Never talk to a real Keycloak from tests.
vi.mock('../auth/keycloak', () => ({
  default: {
    token: 'test-token',
    tokenParsed: { preferred_username: 'tester', email: 'tester@example.com' },
    updateToken: vi.fn(async () => true),
    login: vi.fn(),
    logout: vi.fn(),
  },
}))

afterEach(() => {
  cleanup()
})
