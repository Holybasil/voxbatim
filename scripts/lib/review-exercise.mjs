export const REVIEW_STATE = 2

export const isReviewState = state => state === REVIEW_STATE

export const isMature = (state, appliedAttempts) => isReviewState(state) && appliedAttempts >= 2
