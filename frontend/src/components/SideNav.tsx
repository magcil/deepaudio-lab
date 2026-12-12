import { useState } from 'react'
import './SideNav.css'
import Icon, { type IconName } from './ui/Icon'
import BrandMark from './ui/BrandMark'
import type { Page } from '../types/navigation'
import type { ActiveTask } from '../services/taskService'
import { isActive, isFailed } from '../utils/tasks'
import { initials } from '../utils/format'

interface NavItem {
  page: Page
  label: string
  icon: IconName
  step?: number
}

const WORKSPACE: NavItem[] = [{ page: 'homepage', label: 'Overview', icon: 'overview' }]

// Ordered to match the app's workflow: data → train → evaluate → ship.
const PIPELINE: NavItem[] = [
  { page: 'datasets', label: 'Datasets', icon: 'database', step: 1 },
  { page: 'training', label: 'Training', icon: 'training', step: 2 },
  { page: 'evaluation', label: 'Evaluation', icon: 'evaluation', step: 3 },
  { page: 'deployment', label: 'Deployment', icon: 'package', step: 4 },
]

interface Props {
  activePage: Page
  onNavigate: (page: Page) => void
  tasks: ActiveTask[]
  user: { username?: string; email?: string }
  onLogout: () => void
}

export default function SideNav({ activePage, onNavigate, tasks, user, onLogout }: Props) {
  const [isOpen, setIsOpen] = useState(false)

  const activeCount = tasks.filter(isActive).length
  const failedCount = tasks.filter(isFailed).length
  // The experiment detail page lives under Overview.
  const current: Page = activePage === 'experiment' ? 'homepage' : activePage

  const go = (page: Page) => {
    onNavigate(page)
    setIsOpen(false)
  }

  const renderItem = (item: NavItem) => (
    <button
      key={item.page}
      type="button"
      className={`nav-item${current === item.page ? ' is-active' : ''}`}
      onClick={() => go(item.page)}
      aria-current={current === item.page ? 'page' : undefined}
    >
      <Icon name={item.icon} size={17} />
      <span className="nav-item__label">{item.label}</span>
      {item.step !== undefined && <span className="nav-item__step">{item.step}</span>}
    </button>
  )

  return (
    <>
      <div className="mobile-bar">
        <button
          type="button"
          className="icon-btn"
          onClick={() => setIsOpen(o => !o)}
          aria-label="Toggle navigation"
          aria-expanded={isOpen}
        >
          <Icon name={isOpen ? 'x' : 'menu'} size={20} />
        </button>
        <span className="brand brand--compact">
          <BrandMark size={24} />
          <span className="brand__name">DeepAudio<em>Lab</em></span>
        </span>
        {activeCount > 0 && (
          <button type="button" className="badge badge--info badge--live" onClick={() => go('activity-monitor')}>
            <span className="badge__dot" />
            {activeCount} running
          </button>
        )}
      </div>

      {isOpen && <div className="nav-overlay" onClick={() => setIsOpen(false)} />}

      <nav className={`side-nav${isOpen ? ' nav-open' : ''}`} aria-label="Main navigation">
        <div className="brand">
          <BrandMark size={30} />
          <span className="brand__name">DeepAudio<em>Lab</em></span>
        </div>

        <div className="nav-section">
          <p className="nav-section__title">Workspace</p>
          {WORKSPACE.map(renderItem)}
        </div>

        <div className="nav-section">
          <p className="nav-section__title">Pipeline</p>
          <div className="nav-pipeline">{PIPELINE.map(renderItem)}</div>
        </div>

        <div className="nav-section">
          <p className="nav-section__title">Monitor</p>
          <button
            type="button"
            className={`nav-item${current === 'activity-monitor' ? ' is-active' : ''}`}
            onClick={() => go('activity-monitor')}
            aria-current={current === 'activity-monitor' ? 'page' : undefined}
          >
            <Icon name="activity" size={17} />
            <span className="nav-item__label">Activity Monitor</span>
            {activeCount > 0 ? (
              <span className="nav-count nav-count--live" title={`${activeCount} job(s) queued or running`}>
                {activeCount}
              </span>
            ) : failedCount > 0 ? (
              <span className="nav-count nav-count--err" title={`${failedCount} failed job(s) in the last 24h`}>
                {failedCount}
              </span>
            ) : null}
          </button>
        </div>

        <div className="nav-user">
          <span className="nav-user__avatar">{initials(user.username)}</span>
          <span className="nav-user__meta">
            <span className="nav-user__name">{user.username ?? 'Signed in'}</span>
            {user.email && <span className="nav-user__email">{user.email}</span>}
          </span>
          <button type="button" className="icon-btn" onClick={onLogout} title="Log out" aria-label="Log out">
            <Icon name="logout" size={16} />
          </button>
        </div>
      </nav>
    </>
  )
}
