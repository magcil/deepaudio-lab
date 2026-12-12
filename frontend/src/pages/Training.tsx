import TrainingForm from '../components/training/TrainingForm'
import { PageHeader } from '../components/ui/ui'
import type { Navigate } from '../types/navigation'

export default function Training({ onNavigate, onJobStarted }: { onNavigate: Navigate; onJobStarted?: () => void }) {
  return (
    <div className="page">
      <PageHeader
        eyebrow="Pipeline · Step 2"
        icon="training"
        title="Train a model"
        summary="Configure the data, model and optimisation settings, then start a training job. Progress streams to the Activity Monitor."
      />
      <TrainingForm onNavigate={onNavigate} onJobStarted={onJobStarted} />
    </div>
  )
}
