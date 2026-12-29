"""A rejected outgoing Resource ends its watchdog, in the vendored RNS.

In RNS 1.3.4 ``Resource.REJECTED`` had the same value as ``NONE``, and the
watchdog went on for good, waking every 1 ms. This drives the vendored RNS
with a fake Link, without Chaquopy, RNS daemons or a network:

    python3 android/app/src/test/python/test_rns_resource_rejected.py

It also works under pytest.
"""

import os
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "main", "python"))
sys.dont_write_bytecode = True

import RNS  # noqa: E402

Resource = RNS.Resource


class FakeLink:
    def __init__(self):
        self.outgoing_resources = []
        self.concluded = []

    def cancel_outgoing_resource(self, resource):
        if resource in self.outgoing_resources:
            self.outgoing_resources.remove(resource)

    def resource_concluded(self, resource):
        self.concluded.append(resource)


def _advertised_resource():
    """An outgoing Resource in ADVERTISED state, as Resource.advertise()
    leaves it, without packing any data."""
    resource = Resource.__new__(Resource)
    resource.link = FakeLink()
    resource.link.outgoing_resources.append(resource)
    resource.watchdog_lock = False
    resource._Resource__watchdog_job_id = 0
    resource.initiator = True
    resource.callback = None
    resource.status = Resource.ADVERTISED
    resource.adv_sent = time.time()
    # Long: only the REJECTED exit matters here, not the advertisement timeout.
    resource.timeout = 3600
    resource.retries_left = 4
    return resource


def _start_watchdog(resource):
    """Start the Resource's watchdog and return its thread."""
    before = {thread.ident for thread in threading.enumerate()}
    resource.watchdog_job()
    deadline = time.time() + 1.0
    while time.time() < deadline:
        started = [
            thread
            for thread in threading.enumerate()
            if thread.ident not in before
        ]
        if started:
            assert len(started) == 1, started
            return started[0]
        time.sleep(0.01)
    raise AssertionError("watchdog thread did not start")


def check_values():
    """Distinct from every other status, and past the watchdog's loop bound."""
    others = {
        Resource.NONE,
        Resource.QUEUED,
        Resource.ADVERTISED,
        Resource.TRANSFERRING,
        Resource.AWAITING_PROOF,
        Resource.ASSEMBLING,
        Resource.COMPLETE,
        Resource.FAILED,
        Resource.CORRUPT,
    }
    assert Resource.REJECTED not in others
    assert Resource.REJECTED >= Resource.ASSEMBLING


def check_rejected_watchdog_exits():
    resource = _advertised_resource()
    thread = _start_watchdog(resource)
    time.sleep(0.1)
    assert thread.is_alive()
    resource._rejected()
    assert resource.status == Resource.REJECTED
    assert resource not in resource.link.outgoing_resources
    thread.join(1.5)
    assert not thread.is_alive(), "rejected Resource's watchdog still running"


def test_rns_resource_rejected():
    check_values()
    check_rejected_watchdog_exits()


if __name__ == "__main__":
    test_rns_resource_rejected()
    print("ALL OK")
