import { useCallback, useState } from 'react'
import './App.css'
import SideNav from './components/SideNav'
import Homepage from './pages/Homepage'
import Training from './pages/Training'
import Evaluation from './pages/Evaluation'
import ExperimentDetail from './pages/ExperimentDetail'
import ActivityMonitor from './pages/ActivityMonitor'
import Datasets from './pages/Datasets'
import Deployment from './pages/Deployment'
import { useActiveTasks } from './hooks/useActiveTasks'
import type { Page } from './types/navigation'
import keycloak from './auth/keycloak'

function App() {
  const [activePage, setActivePage] = useState<Page>('homepage')
  const [selectedExperimentId, setSelectedExperimentId] = useState<number | null>(null)
  const [monitorPaused, setMonitorPaused] = useState(false)

  const onMonitor = activePage === 'activity-monitor'

  // One poller for the whole app: it feeds the Activity Monitor, the sidebar
  // badge, the live cards on the overview and live loss curves on the
  // experiment page. It polls fastest on the monitor and backs off when idle.
  const activity = useActiveTasks({
    intervalMs: onMonitor ? 2500 : 5000,
    idleIntervalMs: onMonitor ? 5000 : 15000,
    paused: onMonitor && monitorPaused,
  })

  const navigate = useCallback((page: Page) => {
    setActivePage(page)
    window.scrollTo({ top: 0 })
  }, [])

  const openExperiment = useCallback((id: number) => {
    setSelectedExperimentId(id)
    setActivePage('experiment')
    window.scrollTo({ top: 0 })
  }, [])

  const user = {
    username: keycloak.tokenParsed?.preferred_username as string | undefined,
    email: keycloak.tokenParsed?.email as string | undefined,
  }

  return (
    <div className="app-shell">
      <SideNav
        activePage={activePage}
        onNavigate={navigate}
        tasks={activity.tasks}
        user={user}
        onLogout={() => keycloak.logout({ redirectUri: window.location.origin })}
      />
      <main className="app-main">
        {activePage === 'homepage' && (
          <Homepage tasks={activity.tasks} onSelectExperiment={openExperiment} onNavigate={navigate} />
        )}
        {activePage === 'datasets' && <Datasets onNavigate={navigate} />}
        {activePage === 'training' && <Training onNavigate={navigate} onJobStarted={activity.refresh} />}
        {activePage === 'evaluation' && <Evaluation onNavigate={navigate} onJobStarted={activity.refresh} />}
        {activePage === 'deployment' && (
          <Deployment tasks={activity.tasks} onNavigate={navigate} onJobStarted={activity.refresh} />
        )}
        {activePage === 'activity-monitor' && (
          <ActivityMonitor
            activity={activity}
            paused={monitorPaused}
            onTogglePause={() => setMonitorPaused(p => !p)}
            onSelectExperiment={openExperiment}
            onNavigate={navigate}
          />
        )}
        {activePage === 'experiment' && selectedExperimentId !== null && (
          <ExperimentDetail
            key={selectedExperimentId}
            id={selectedExperimentId}
            tasks={activity.tasks}
            onBack={() => navigate('homepage')}
            onNavigate={navigate}
          />
        )}
      </main>
    </div>
  )
}

export default App
