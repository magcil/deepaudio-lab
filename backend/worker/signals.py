"""Celery signal hooks that push task start/finish events to subscribers.

Progress events are published from inside each task (next to `update_state`);
these hooks cover the transitions that happen outside the task body.
Tasks without a `user_id` argument (e.g. the maintenance reaper) are ignored.
"""

import inspect

from celery import states
from celery.signals import task_postrun, task_prerun

from services.task_events import publish_task_event


def _owner_and_run(task, args, kwargs) -> tuple[str | None, int | None]:
    """Pull `user_id` and `run_id` out of a task call by argument name."""
    try:
        bound = inspect.signature(task.run).bind_partial(*(args or ()), **(kwargs or {}))
    except (TypeError, ValueError):
        return None, None
    return bound.arguments.get("user_id"), bound.arguments.get("run_id")


@task_prerun.connect
def _publish_started(sender=None, task_id=None, task=None, args=None, kwargs=None, **_):
    user_id, run_id = _owner_and_run(task, args, kwargs)
    if not user_id:
        return
    # Celery fires task_prerun *before* it records STARTED (task_track_started),
    # so subscribers would still read PENDING. Record STARTED first; Celery's own
    # write right after is identical and harmless.
    task.backend.store_result(task_id, None, states.STARTED, request=task.request)
    publish_task_event(user_id, run_id, "started")


@task_postrun.connect
def _publish_finished(sender=None, task=None, args=None, kwargs=None, **_):
    # Celery stores the final SUCCESS / FAILURE state before task_postrun fires,
    # so subscribers that refetch now see the terminal state.
    user_id, run_id = _owner_and_run(task, args, kwargs)
    publish_task_event(user_id, run_id, "finished")
