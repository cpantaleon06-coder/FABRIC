from enum import Enum


class JobStatus(str, Enum):
    QUEUED = "QUEUED"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"
    INTERRUPTED = "INTERRUPTED"  # its program closed; the lease ran out


class InvalidTransition(ValueError):
    def __init__(self, current, target):
        super().__init__(f"this work is {current.value.lower()}, so it cannot become {target.value.lower()}")


S = JobStatus
TRANSITIONS = {
    S.QUEUED: {S.RUNNING, S.CANCELLED},
    S.RUNNING: {S.COMPLETED, S.FAILED, S.CANCELLED, S.INTERRUPTED},
    S.COMPLETED: set(),
    S.FAILED: set(),
    S.CANCELLED: set(),
    S.INTERRUPTED: set(),
}


def assert_transition(current, target):
    if target not in TRANSITIONS[current]:
        raise InvalidTransition(current, target)
