export type Page =
  | 'homepage'
  | 'datasets'
  | 'training'
  | 'evaluation'
  | 'deployment'
  | 'activity-monitor'
  | 'experiment'

export type Navigate = (page: Page) => void
