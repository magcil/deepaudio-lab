import EvaluationForm from '../components/evaluation/EvaluationForm'
import { PageHeader } from '../components/ui/ui'
import type { Navigate } from '../types/navigation'

export default function Evaluation({ onNavigate, onJobStarted }: { onNavigate: Navigate; onJobStarted?: () => void }) {
  return (
    <div className="page">
      <PageHeader
        eyebrow="Pipeline · Step 3"
        icon="evaluation"
        title="Evaluate a model"
        summary="Score a trained model on a held-out split. The classification report appears on the experiment page when it finishes."
      />
      <EvaluationForm onNavigate={onNavigate} onJobStarted={onJobStarted} />
    </div>
  )
}
