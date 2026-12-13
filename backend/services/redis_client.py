"""Shared Redis connection for app state that lives outside the database
(job heartbeats, worker capabilities). Same Redis as the Celery broker unless
REDIS_URL is set.
"""

import os

import redis

REDIS_URL = os.getenv("REDIS_URL") or os.getenv("CELERY_BROKER_URL", "redis://localhost:6379/0")

redis_client = redis.Redis.from_url(REDIS_URL)
