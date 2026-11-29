import { create } from 'zustand'
import { apiFetch, getStoredToken, setStoredToken } from '../api/client'

export interface UserProfileMe {
  id: string
  email: string
  display_name: string
  onboarding_completed: boolean
  interest_domains: string[]
  familiar_domains: string[]
  familiar_background_note: string
  reading_preferences: Record<string, unknown>
}

interface AuthState {
  token: string | null
  user: UserProfileMe | null
  loading: boolean
  setToken: (token: string | null) => void
  fetchMe: () => Promise<void>
  logout: () => void
}

export const useAuthStore = create<AuthState>((set) => ({
  token: getStoredToken(),
  user: null,
  loading: Boolean(getStoredToken()),
  setToken: (token) => {
    setStoredToken(token)
    set({ token })
  },
  fetchMe: async () => {
    const token = getStoredToken()
    if (!token) {
      set({ user: null, loading: false })
      return
    }
    set({ loading: true })
    try {
      const me = await apiFetch<UserProfileMe>('/api/v1/auth/me')
      set({ user: me, loading: false })
    } catch {
      setStoredToken(null)
      set({ token: null, user: null, loading: false })
    }
  },
  logout: () => {
    setStoredToken(null)
    set({ token: null, user: null, loading: false })
  },
}))
