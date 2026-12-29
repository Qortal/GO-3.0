"""Helpers shared by the Python host tests.

Not a test itself (no ``test_`` prefix). The tests import it from their own
directory, which is on sys.path when a test runs as a script or under pytest.
"""

import time


class HalfAPacket:
    """In place of what RNS keeps of a connection: something is left in it."""

    def __init__(self):
        self.left = True

    def reset(self):
        self.left = False

    def __len__(self):
        return int(self.left)


def _as_rns_sets_it_up(hub):
    """What the constructors of RNS give a hub's connection and a stand-in that
    goes without them needs in the I/O loop. What comes in goes to hub.frames."""
    from RNS.Interfaces.BackboneInterface import BackboneInterface
    from RNS.Interfaces.util.HDLC import ReceiveBuffer

    BackboneInterface.DP_IC_HIGH_WM = 900  # by RNS.Reticulum, from its config
    BackboneInterface.DP_IC_MID_WM, BackboneInterface.DP_IC_LOW_WM = 700, 100
    hub.frames = []
    hub.receive_buffer = ReceiveBuffer(mtu=1024, min_frame_len=1, on_frame=hub.frames.append)
    hub.rxb = hub.txb = hub.frxb = 0
    hub.HW_MTU, hub.tx_hwm = 1024, 1 << 20
    hub.parent_interface = None
    hub.dp_ingress_gated, hub.dp_ingress_hold = False, None
    hub.dp_ingress_bytes = hub.dp_ingress_packets = hub.dp_ingress_tcount = 0
    hub.tx_drops = hub.tx_dropped_bytes = 0
    BackboneInterface._dp_ec_reset(hub)


def _wait_for(condition, timeout=3.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if condition():
            return True
        time.sleep(0.01)
    return condition()
