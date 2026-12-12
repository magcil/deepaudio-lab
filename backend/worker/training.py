import pickle
import sys
from pathlib import Path

import models  # noqa: F401 — registers all SQLAlchemy models in this process
import worker.capabilities  # noqa: F401 — publishes this worker's devices/models to Redis on startup
from schemas.train_params import TrainParams
from services.heartbeat import heartbeat
from services.task_events import throttled_publisher
from services.training_service import TrainingService
from worker.app import celery_app

sys.path.insert(0, str(Path(__file__).parent.parent))


@celery_app.task(bind=True)
def run_training(self, params: dict, class_mapping: dict, run_id: int, user_id: str):
    notify = throttled_publisher(user_id, run_id)

    def progress_callback(
        epoch, total_epochs, train_loss, val_loss, best_val_loss, current_patience, total_patience, elapsed, eta
    ):
        self.update_state(
            state="PROGRESS",
            meta={
                "epoch": epoch,
                "total_epochs": total_epochs,
                "progress": 100
                if (total_patience and current_patience == total_patience)
                else round(epoch / total_epochs * 100, 1),
                "train_loss": train_loss,
                "val_loss": val_loss,
                "best_val_loss": best_val_loss,
                "elapsed_seconds": int(elapsed),
                "eta_seconds": int(eta),
                "current_patience": current_patience,
                "total_patience": total_patience,
            },
        )
        notify()

    service = TrainingService()
    try:
        # Emit a liveness heartbeat for the whole run so concurrency caps can tell
        # a live job from one whose worker died. Cleared automatically on exit.
        with heartbeat(run_id):
            service.perform_training(
                TrainParams(**params),
                class_mapping,
                run_id=run_id,
                user_id=user_id,
                progress_callback=progress_callback,
            )
    except Exception as exc:
        # Some exceptions (e.g. botocore's dynamically-generated NoSuchKey) cannot be
        # pickled, which prevents Celery from storing FAILURE state in Redis and leaves
        # the task stuck in PROGRESS forever. Wrap them in a plain RuntimeError.
        try:
            pickle.dumps(exc)
        except Exception:
            raise RuntimeError(f"{type(exc).__name__}: {exc}") from None
        raise
    return {"status": "done"}
