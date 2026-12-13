from datetime import UTC, datetime, timedelta

from sqlalchemy import Enum as SQLAlchemyEnum
from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from exceptions.exceptions import DuplicateEntityError, RepositoryError
from models.experiment_params import ExperimentParams
from models.run import EvaluationStatus, Run, TrainingStatus


def create_run_with_params(db: Session, run: Run, exp_params: ExperimentParams) -> Run:
    """Create a Run together with its associated ExperimentParams in one transaction.

    Establishes a one-to-one relationship between Run and ExperimentParams and
    persists both entities atomically.

    Args:
        db (Session): Active SQLAlchemy session.
        run (Run): Run instance to persist.
        exp_params (ExperimentParams): Experiment parameters linked to the run.

    Raises:
        DuplicateEntityError: If a run with the same name already exists.
        RepositoryError: If any database error occurs during transaction.

    Returns:
        Run: The persisted Run instance with its related ExperimentParams loaded.
    """
    try:
        run.experiment_params = exp_params

        db.add(run)
        db.commit()

        db.refresh(run)
        db.refresh(exp_params)

        return run

    except IntegrityError as e:
        db.rollback()
        raise DuplicateEntityError("Run", run.name) from e

    except SQLAlchemyError as e:
        db.rollback()
        raise RepositoryError("Failed to create run with params") from e


def get_by_id(db: Session, id: int, owner_id: str | None = None) -> Run | None:
    try:
        query = db.query(Run).filter(Run.id == id)
        if owner_id is not None:
            query = query.filter(Run.created_by == owner_id)
        return query.first()
    except SQLAlchemyError as e:
        raise RepositoryError(f"Failed to fetch run by ID '{id}'") from e


def get_all(db: Session, owner_id: str | None = None) -> list[Run]:
    try:
        query = db.query(Run)
        if owner_id is not None:
            query = query.filter(Run.created_by == owner_id)
        return query.all()
    except SQLAlchemyError as e:
        raise RepositoryError("Failed to fetch all runs") from e


def get_query(db: Session, **filters) -> list[Run]:
    """Retrieve runs filtered by dynamic Run fields.

    Args:
        db (Session): Active SQLAlchemy session.
        **filters: Dynamic Run field/value filters.
            - ``None`` (scalar): ignore this filter entirely.
            - ``[None]``: match rows where field IS NULL.
            - ``[None, X]``: match rows where field IS NULL OR field = X.

    Raises:
        RepositoryError: If a filter field is invalid or the query fails.

    Returns:
        list[Run]: List of matching Run instances.
    """
    try:
        conditions = []

        for field, value in filters.items():
            if value is None:
                continue

            column = Run.__mapper__.columns.get(field)
            if column is None:
                raise RepositoryError(f"Invalid query field '{field}' for Run")

            values = value if isinstance(value, list) else [value]

            if isinstance(column.type, SQLAlchemyEnum):
                values = [_coerce_enum(v, column.type.enum_class, field) if v is not None else None for v in values]

            col_attr = getattr(Run, field)
            none_values = [v for v in values if v is None]
            real_values = [v for v in values if v is not None]

            clauses = []
            if none_values:
                clauses.append(col_attr.is_(None))
            if real_values:
                clauses.append(col_attr.in_(real_values) if len(real_values) > 1 else col_attr == real_values[0])

            conditions.append(or_(*clauses))

        return db.query(Run).filter(*conditions).all()

    except RepositoryError:
        raise
    except SQLAlchemyError as e:
        raise RepositoryError("Failed to fetch runs with dynamic filters") from e


def delete(db: Session, id: int, owner_id: str | None = None) -> bool:
    """Delete a run by its primary key.

    Args:
        db (Session): Active SQLAlchemy session.
        id (int): Primary key of the run to delete.

    Raises:
        RepositoryError: SQLAlchemy error while deleting.

    Returns:
        bool: ``True`` if a row was deleted, ``False`` if no run matched.
    """
    try:
        query = db.query(Run).filter(Run.id == id)
        if owner_id is not None:
            query = query.filter(Run.created_by == owner_id)
        run = query.first()
        if run is None:
            return False
        db.delete(run)
        db.commit()
        return True
    except SQLAlchemyError as e:
        db.rollback()
        raise RepositoryError(f"Failed to delete run with ID '{id}'") from e


def get_by_name(db: Session, name: str) -> Run | None:
    """Retrieve a Run by its unique name.

    Args:
        db (Session): Active SQLAlchemy session.
        name (str): Unique name of the run.

    Raises:
        RepositoryError: If a database query error occurs.

    Returns:
        Run | None: Matching Run instance or None if not found.
    """
    try:
        return db.query(Run).filter(Run.name == name).first()
    except SQLAlchemyError as e:
        raise RepositoryError(f"Failed to fetch run by name '{name}'") from e


def get_by_type(db: Session, type: str) -> list[Run]:
    """Fetch all runs matching the given task type.

    Args:
        db (Session): SQLAlchemy database session.
        type (str): Task type to filter by.

    Raises:
        SQLAlchemyError: If the database query fails.

    Returns:
        list[Run]: List of Run objects matching the given type.
    """
    try:
        hasEvaluation = type == "evaluation"
        return db.query(Run).filter(Run.has_evaluation == hasEvaluation).all()
    except SQLAlchemyError as e:
        raise RepositoryError(f"Failed to fetch runs with task type '{type}'") from e


def update_run(db: Session, run: Run) -> Run:
    """Commits any pending changes to the given Run instance and returns the refreshed object.

    Args:
        db (Session): The SQLAlchemy database session.
        run (Run): The Run instance with pending changes to be committed.

    Raises:
        RepositoryError: If the commit or refresh operation fails due to a database error.

    Returns:
        Run: The updated and refreshed Run instance.
    """
    try:
        db.commit()
        db.refresh(run)
        return run

    except SQLAlchemyError as e:
        db.rollback()
        raise RepositoryError("Failed to update run") from e


def update_task_id(db: Session, run_id: int, task_id: str) -> None:
    """Attach a Celery task ID to an existing run.

    Args:
        db (Session): Active SQLAlchemy session.
        run_id (int): Primary key of the run to update.
        task_id (str): Celery task UUID returned by ``delay()``.

    Raises:
        RepositoryError: SQLAlchemy error while updating.
    """
    try:
        run = db.query(Run).filter(Run.id == run_id).first()
        if run is not None:
            run.task_id = task_id
            db.commit()
    except SQLAlchemyError as e:
        db.rollback()
        raise RepositoryError(f"Failed to update task_id for run '{run_id}'") from e


def update_training_status(db: Session, run_id: int, training_status: str) -> None:
    """Update the training_status to an existing run.

    Args:
        db (Session): Active SQLAlchemy session.
        run_id (int): Primary key of the run to update.
        training_status (str): db trainining status.

    Raises:
        RepositoryError: SQLAlchemy error while updating.
    """
    try:
        run = db.query(Run).filter(Run.id == run_id).first()
        if run is not None:
            run.training_status = training_status
            db.commit()
    except SQLAlchemyError as e:
        db.rollback()
        raise RepositoryError(f"Failed to update training_status for run '{run_id}'") from e


def update_evaluation_status(db: Session, run_id: int, evaluation_status: str) -> None:
    """Update the training_status to an existing run.

    Args:
        db (Session): Active SQLAlchemy session.
        run_id (int): Primary key of the run to update.
        evaluation_status (str): db evaluation status.

    Raises:
        RepositoryError: SQLAlchemy error while updating.
    """
    try:
        run = db.query(Run).filter(Run.id == run_id).first()
        if run is not None:
            run.evaluation_status = evaluation_status
            db.commit()
    except SQLAlchemyError as e:
        db.rollback()
        raise RepositoryError(f"Failed to update evaluation_status for run '{run_id}'") from e


def get_by_task_id(db: Session, task_id: str) -> Run | None:
    try:
        return db.query(Run).filter(Run.task_id == task_id).first()
    except SQLAlchemyError as e:
        raise RepositoryError(f"Failed to fetch run by task_id '{task_id}'") from e


def get_with_task_ids(db: Session, within_hours: int = 24, owner_id: str | None = None) -> list[Run]:
    """Retrieve runs that have an associated Celery task, up to a time window.

    Args:
        db (Session): Active SQLAlchemy session.
        within_hours (int): How far back to look. Defaults to 24 hours, matching
            Celery's default result_expires so Redis entries are guaranteed present.

    Raises:
        RepositoryError: SQLAlchemy error while querying.

    Returns:
        list[Run]: Matching runs ordered by most recent first.
    """
    try:
        cutoff = datetime.now(UTC) - timedelta(hours=within_hours)
        query = db.query(Run).filter(Run.task_id.isnot(None), Run.created_at >= cutoff)
        if owner_id is not None:
            query = query.filter(Run.created_by == owner_id)
        return query.order_by(Run.created_at.desc()).all()
    except SQLAlchemyError as e:
        raise RepositoryError("Failed to fetch runs with task IDs") from e


def update_deploy_task_id(db: Session, run_id: int, deploy_task_id: str) -> None:
    """Attach a Celery deployment task ID to an existing run.

    Args:
        db (Session): Active SQLAlchemy session.
        run_id (int): Primary key of the run to update.
        deploy_task_id (str): Celery task UUID returned by run_deployment.delay().

    Raises:
        RepositoryError: SQLAlchemy error while updating.
    """
    try:
        run = db.query(Run).filter(Run.id == run_id).first()
        if run is not None:
            run.deploy_task_id = deploy_task_id
            db.commit()
    except SQLAlchemyError as e:
        db.rollback()
        raise RepositoryError(f"Failed to update deploy_task_id for run '{run_id}'") from e


def get_with_deploy_task_ids(db: Session, owner_id: str | None = None) -> list[Run]:
    """Retrieve all runs whose deployment bundle is not built yet, with no time window.

    Used by the activity monitor to show deployment progress regardless of
    when the run was originally created. Runs that already have a bundle are
    left out: Celery drops task results after 24 hours and then reports the
    task as PENDING, so a finished bundle would show up as queued forever.

    Args:
        db (Session): Active SQLAlchemy session.
        owner_id (str | None): Filter to a specific user; None returns all.

    Raises:
        RepositoryError: SQLAlchemy error while querying.

    Returns:
        list[Run]: Runs with a deploy_task_id but no deploy_artifact_key, newest first.
    """
    try:
        query = db.query(Run).filter(Run.deploy_task_id.isnot(None), Run.deploy_artifact_key.is_(None))
        if owner_id is not None:
            query = query.filter(Run.created_by == owner_id)
        return query.order_by(Run.created_at.desc()).all()
    except SQLAlchemyError as e:
        raise RepositoryError("Failed to fetch runs with deploy task IDs") from e


def update_deploy_fields(db: Session, run_id: int, deploy_name: str, deploy_artifact_key: str) -> None:
    """Persist the deploy bundle name and S3 artifact key on a run.

    Args:
        db (Session): Active SQLAlchemy session.
        run_id (int): Primary key of the run to update.
        deploy_name (str): User-provided name for the bundle.
        deploy_artifact_key (str): S3 key where the zip was uploaded.

    Raises:
        RepositoryError: SQLAlchemy error while updating.
    """
    try:
        run = db.query(Run).filter(Run.id == run_id).first()
        if run is not None:
            run.deploy_name = deploy_name
            run.deploy_artifact_key = deploy_artifact_key
            db.commit()
    except SQLAlchemyError as e:
        db.rollback()
        raise RepositoryError(f"Failed to update deploy fields for run '{run_id}'") from e


def _coerce_enum(value: str, enum_class, field: str):
    """Coerce a string to an enum member by name or value.

    Attempts to match the string against enum member names first (e.g.
    ``'success'`` → ``TrainingStatus['success']``), then against member
    values (e.g. ``'SUCCESS'`` → ``TrainingStatus('SUCCESS')``). Non-string
    values are returned as-is.

    Args:
        value (str): The raw string to coerce.
        enum_class: The enum class to coerce into.
        field (str): The Run field name; used in the error message.

    Raises:
        RepositoryError: If the string does not match any enum member by
            name or value.

    Returns:
        The matching enum member, or ``value`` unchanged if it is not a string.
    """
    if not isinstance(value, str):
        return value
    try:
        return enum_class[value]
    except KeyError:
        try:
            return enum_class(value)
        except ValueError:
            raise RepositoryError(f"Invalid value '{value}' for Run field '{field}'") from None


def _pending_and_progress(db: Session, status_col, pending_val, progress_val, owner_id: str | None):
    """Return (pending_count, [progress run ids]) for a status column.

    Pending runs are queued (not yet started) so they always count toward the
    cap. Progress runs have started and must be liveness-checked by the caller
    (a dead worker's run stays 'progress' until its heartbeat expires), so their
    ids are returned for filtering rather than counted directly.
    """
    try:
        pending_q = db.query(Run).filter(status_col == pending_val)
        progress_q = db.query(Run.id).filter(status_col == progress_val)
        if owner_id is not None:
            pending_q = pending_q.filter(Run.created_by == owner_id)
            progress_q = progress_q.filter(Run.created_by == owner_id)
        return pending_q.count(), [row[0] for row in progress_q.all()]
    except SQLAlchemyError as e:
        raise RepositoryError("Failed to count active runs") from e


def active_trainings(db: Session, owner_id: str | None = None) -> tuple[int, list[int]]:
    """(pending_count, progress_run_ids) for training jobs, optionally per user."""
    return _pending_and_progress(db, Run.training_status, TrainingStatus.pending, TrainingStatus.progress, owner_id)


def active_evaluations(db: Session, owner_id: str | None = None) -> tuple[int, list[int]]:
    """(pending_count, progress_run_ids) for evaluation jobs, optionally per user."""
    return _pending_and_progress(
        db, Run.evaluation_status, EvaluationStatus.pending, EvaluationStatus.progress, owner_id
    )


def active_jobs(db: Session, owner_id: str | None = None) -> tuple[int, list[int]]:
    """(pending_count, progress_run_ids) across both job types, optionally per user.

    A run is counted once even if it has moved between training and evaluation;
    progress ids are de-duplicated.
    """
    try:
        pending_q = db.query(Run).filter(
            or_(
                Run.training_status == TrainingStatus.pending,
                Run.evaluation_status == EvaluationStatus.pending,
            )
        )
        progress_q = db.query(Run.id).filter(
            or_(
                Run.training_status == TrainingStatus.progress,
                Run.evaluation_status == EvaluationStatus.progress,
            )
        )
        if owner_id is not None:
            pending_q = pending_q.filter(Run.created_by == owner_id)
            progress_q = progress_q.filter(Run.created_by == owner_id)
        return pending_q.count(), [row[0] for row in progress_q.all()]
    except SQLAlchemyError as e:
        raise RepositoryError("Failed to count active jobs") from e


def progress_run_ids(db: Session) -> list[int]:
    """Return ids of all runs currently in the 'progress' (running) state for
    either training or evaluation. Used by the reaper to find candidates whose
    liveness must be checked against the heartbeat."""
    try:
        rows = (
            db.query(Run.id)
            .filter(
                or_(
                    Run.training_status == TrainingStatus.progress,
                    Run.evaluation_status == EvaluationStatus.progress,
                )
            )
            .all()
        )
        return [row[0] for row in rows]
    except SQLAlchemyError as e:
        raise RepositoryError("Failed to fetch in-progress run ids") from e


def fail_if_progress(db: Session, run_id: int) -> bool:
    """Flip any 'progress' status on a run to 'failure'. Returns True if changed.

    Called by the reaper for runs whose heartbeat has expired (worker died), so
    they no longer display as running. Both training and evaluation statuses are
    checked independently.
    """
    try:
        run = db.query(Run).filter(Run.id == run_id).first()
        if run is None:
            return False
        changed = False
        if run.training_status == TrainingStatus.progress:
            run.training_status = TrainingStatus.failure
            changed = True
        if run.evaluation_status == EvaluationStatus.progress:
            run.evaluation_status = EvaluationStatus.failure
            changed = True
        if changed:
            db.commit()
        return changed
    except SQLAlchemyError as e:
        db.rollback()
        raise RepositoryError(f"Failed to fail stale run '{run_id}'") from e


def active_dataset_ids(db: Session) -> set[int]:
    """Return the set of dataset ids referenced by any active (pending/progress)
    run, via ExperimentParams. Used by the reaper to avoid deleting a dataset
    that a queued or running job still needs."""
    try:
        rows = (
            db.query(ExperimentParams.dataset_id)
            .join(Run, Run.id == ExperimentParams.run_id)
            .filter(
                or_(
                    Run.training_status.in_((TrainingStatus.pending, TrainingStatus.progress)),
                    Run.evaluation_status.in_((EvaluationStatus.pending, EvaluationStatus.progress)),
                )
            )
            .all()
        )
        return {row[0] for row in rows}
    except SQLAlchemyError as e:
        raise RepositoryError("Failed to fetch active dataset ids") from e
