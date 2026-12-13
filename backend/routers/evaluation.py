# routers/evaluation.py
import asyncio
import json

from celery.result import AsyncResult
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from auth.service import get_current_user, require_regular
from db.session import get_db
from repositories import run_repository
from schemas.evaluation_params import EvaluationOptionsResponse, EvaluationParams
from schemas.user_info import UserInfo
from services import concurrency_service, limit_service, run_service, worker_capabilities
from services.task_events import publish_task_event
from worker.app import celery_app

router = APIRouter(prefix="/evaluate", tags=["Evaluation"])


@router.get("/options", response_model=EvaluationOptionsResponse, status_code=status.HTTP_200_OK)
def get_evaluation_options(_: UserInfo = Depends(get_current_user)):
    """Retrieve available device options for evaluation.

    These describe the training worker, which publishes them to Redis
    (see services/worker_capabilities.py); the API itself has no PyTorch.

    Raises:
        WorkerUnavailableError: If no training worker is online (→ 503).

    Returns:
        dict: GPU indexes and availability flags for CUDA and MPS devices.
    """
    capabilities = worker_capabilities.require()
    return {
        "gpu_indexes": capabilities["gpu_indexes"],
        "cuda_available": capabilities["cuda_available"],
        "mps_available": capabilities["mps_available"],
    }


@router.get("/limits", status_code=status.HTTP_200_OK)
def get_evaluation_limits(_: UserInfo = Depends(get_current_user)):
    """Return the server-enforced ceilings for evaluation hyperparameters."""
    return limit_service.get_current_limits()


@router.post("/", status_code=status.HTTP_202_ACCEPTED)
def evaluate(params: EvaluationParams, db: Session = Depends(get_db), user: UserInfo = Depends(require_regular)):
    """Start an audio classification evaluation job.

    Validates the requested training run, updates its associated
    experiment parameters with the evaluation dataset, and dispatches
    the evaluation pipeline as a Celery task. The request returns
    immediately while evaluation continues asynchronously.

    Args:
        params (EvaluationParams): Evaluation configuration including
            the name of the training run to evaluate and the path to
            the evaluation dataset.
        db (Session): Active SQLAlchemy session provided by FastAPI.

    Returns:
        dict: A response containing the Celery task ID.

    Raises:
        ReferencedEntityNotFoundError: If the specified training run
            does not exist.
        InvalidStateError: If the experiment has already been evaluated.
    """
    # Admission control: reject (429/503) if the user or system is at its job cap.
    concurrency_service.check_can_start_evaluation(db, user.sub)

    run_id, exp_params = run_service.register_evaluation(db, params, owner_id=user.sub)
    # Dispatch by name so the API never imports the torch-based evaluation code.
    task = celery_app.send_task("worker.evaluation.run_evaluation", args=[run_id, exp_params, user.sub])
    run_repository.update_task_id(db, run_id, task.id)
    publish_task_event(user.sub, run_id, "queued")
    return {"task_id": task.id}


@router.get("/progress/{task_id}")
async def get_progress(task_id: str, db: Session = Depends(get_db), user: UserInfo = Depends(get_current_user)):
    """Stream evaluation progress updates via Server-Sent Events.

    Polls the Celery task state every 2 seconds and streams updates
    until the task reaches a terminal state (SUCCESS, FAILURE, REVOKED).

    Args:
        task_id (str): Celery task UUID returned by the evaluate endpoint.

    Returns:
        StreamingResponse: SSE stream of task state and progress metadata.
    """

    if not user.is_admin:
        run = run_repository.get_by_task_id(db, task_id)
        if run is None or run.created_by != user.sub:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied")

    async def event_stream():
        while True:
            result = AsyncResult(task_id, app=celery_app)
            info = result.info
            if isinstance(info, Exception):
                info = {"error": str(info)}
            yield f"data: {json.dumps({'state': result.state, 'info': info})}\n\n"
            if result.state in ("SUCCESS", "FAILURE", "REVOKED"):
                break
            await asyncio.sleep(2)

    return StreamingResponse(event_stream(), media_type="text/event-stream")
