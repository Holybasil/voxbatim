import { usePathname } from "next/navigation"
import { create } from "zustand"

import { useMemo } from "react"

import {
  type EpisodeSpot,
  type PageRequest,
  type ReviewAnswer,
  type ReviewCard,
  type ReviewToday,
  pageRequestFor,
} from "@/lib/mentor-page-context"
import { placeOf, scopeOf } from "@/lib/mentor-scope"

interface Captured {
  scope: string
  page: PageRequest | null
}

interface PageContextState {
  episode: EpisodeSpot | null
  view: EpisodeSpot | null
  review: ReviewCard | null
  reviewToday: ReviewToday | null
  captured: Captured | null
  visit: number
  turnPage: () => void
  setEpisode: (spot: EpisodeSpot) => void
  clearEpisode: (slug: string) => void
  setView: (spot: EpisodeSpot) => void
  clearView: (slug: string) => void
  setReviewCard: (card: ReviewCard | null) => void
  setReviewToday: (today: ReviewToday | null) => void
  setReviewAnswer: (attemptId: string, answered: ReviewAnswer) => void
  setReviewGrade: (attemptId: string, grade: string) => void
  setReviewRevealed: (attemptId: string) => void
  capture: (pathname: string) => void
}

const sameSpot = (a: EpisodeSpot | null, b: EpisodeSpot) =>
  a !== null && a.slug === b.slug && a.text === b.text && a.occurrence === b.occurrence && a.count === b.count

const sameToday = (a: ReviewToday | null, b: ReviewToday | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.day === b.day &&
    a.status === b.status &&
    a.onScreen === b.onScreen &&
    a.total === b.total &&
    a.unsaved === b.unsaved &&
    a.failed === b.failed)

export const usePageContext = create<PageContextState>((set, get) => ({
  episode: null,
  view: null,
  review: null,
  reviewToday: null,
  captured: null,
  visit: 0,
  turnPage: () => set(state => ({ visit: state.visit + 1 })),
  setEpisode: spot => set(state => (sameSpot(state.episode, spot) ? state : { episode: spot })),
  clearEpisode: slug => set(state => (state.episode?.slug === slug ? { episode: null } : state)),
  setView: spot => set(state => (sameSpot(state.view, spot) ? state : { view: spot })),
  clearView: slug => set(state => (state.view?.slug === slug ? { view: null } : state)),
  setReviewCard: review => set({ review }),
  setReviewToday: reviewToday => set(state => (sameToday(state.reviewToday, reviewToday) ? state : { reviewToday })),
  setReviewAnswer: (attemptId, answered) =>
    set(state => (state.review?.attemptId === attemptId ? { review: { ...state.review, answered } } : state)),
  setReviewGrade: (attemptId, grade) =>
    set(state =>
      state.review?.attemptId === attemptId && state.review.answered
        ? { review: { ...state.review, answered: { ...state.review.answered, grade } } }
        : state,
    ),
  setReviewRevealed: attemptId =>
    set(state => (state.review?.attemptId === attemptId ? { review: { ...state.review, revealed: true } } : state)),
  capture: pathname => {
    const { episode, view, review, reviewToday } = get()
    set({
      captured: {
        scope: scopeOf(placeOf(pathname, review, reviewToday?.day ?? null)),
        page: pageRequestFor(pathname, { episode, view, review, reviewToday }),
      },
    })
  },
}))

export const capturePage = () => {
  if (typeof window !== "undefined") usePageContext.getState().capture(window.location.pathname)
}

export const useChatPlace = () => {
  const pathname = usePathname()
  const review = usePageContext(state => state.review)
  const reviewDay = usePageContext(state => state.reviewToday?.day ?? null)
  return useMemo(() => {
    const place = placeOf(pathname, review, reviewDay)
    return { pathname, place, scope: scopeOf(place) }
  }, [pathname, review, reviewDay])
}
