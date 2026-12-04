"""The FDRE-X Arena's run queue (engine/sizing/arena.py) and its routes: runs are queued, solved in
order on the worker threads, report progress, keep their result without the hourly dispatch and the
log, can be cancelled while queued, survive as files, and one real FDRE-X sizing goes through it."""
from __future__ import annotations

import threading
import time

import pytest
from fastapi.testclient import TestClient

from engine.sizing import arena as A
from engine.sizing import rtc_lp as RLP


@pytest.fixture(autouse=True)
def _isolated(tmp_path, monkeypatch):
    monkeypatch.setenv("ARENA_JOBS_DIR", str(tmp_path))
    monkeypatch.setenv("ARENA_WORKERS", "1")
    saved = A._solve
    yield
    A.configure(solve=saved)


def _wait(run_id, states=("done", "failed", "cancelled"), timeout=60.0):
    end = time.time() + timeout
    while time.time() < end:
        run = A.get(run_id)
        if run and run["status"] in states:
            return run
        time.sleep(0.02)
    raise AssertionError(f"run {run_id} still {A.get(run_id)['status']}")


def test_runs_are_solved_in_order_with_progress_and_a_slim_result():
    order = []
    gate = threading.Event()

    def fake(payload, on_log, on_progress):
        order.append(payload["n"])
        on_log({"stage": "highs", "msg": f"Dinkelbach iteration 1 for run {payload['n']}"})
        on_log({"stage": "highs-log", "msg": "HiGHS's own output line"})
        on_progress({"iteration": 1, "tariff": 7.0 - payload["n"]})
        if payload["n"] == 0:
            gate.wait(5)
        return {"tariff": 7.0 - payload["n"], "sizes": {"solarMw": 10}, "hourly": {"x": [1]}, "log": ["a"], "dispatch": {"y": 1}}

    A.configure(solve=fake)
    ids = [A.submit({"n": n}, f"run {n}") for n in range(3)]
    st = A.status(ids)
    assert st[ids[0]]["status"] in ("queued", "running") and st[ids[2]]["status"] == "queued"
    gate.set()
    runs = [_wait(i) for i in ids]
    assert order == [0, 1, 2]
    assert [r["status"] for r in runs] == ["done"] * 3
    assert runs[1]["result"] == {"tariff": 6.0, "sizes": {"solarMw": 10}}, "hourly, log and dispatch are dropped"
    assert runs[2]["progress"]["tariff"] == 5.0 and runs[2]["label"] == "run 2"
    assert "result" not in A.status(ids)[ids[0]]
    assert A.status(ids)[ids[1]]["keylog"] == ["Dinkelbach iteration 1 for run 1"], "the sizing's key lines, not HiGHS's output"


def test_a_queued_run_can_be_cancelled_and_a_failure_is_reported():
    gate = threading.Event()

    def fake(payload, on_log, on_progress):
        if payload.get("bad"):
            raise RLP.LpInputError("ctx.demand must have 8760 hours")
        gate.wait(5)
        return {"tariff": 6.0}

    A.configure(solve=fake)
    first = A.submit({"n": 0})
    second = A.submit({"n": 1})
    bad = A.submit({"bad": True})
    assert A.cancel([second]) == 1
    gate.set()
    assert _wait(first)["status"] == "done"
    assert _wait(second)["status"] == "cancelled"
    failed = _wait(bad)
    assert failed["status"] == "failed" and "8760" in failed["error"]


def test_unknown_lost_and_bad_requests(tmp_path):
    assert A.get("not-an-id") is None
    missing = "0" * 32
    assert A.status([missing])[missing]["status"] == "missing"
    # a run another process left queued (the engine restarted) is reported as lost
    (tmp_path / f"{'a' * 32}.json").write_text('{"id": "%s", "status": "queued", "progress": {}}' % ("a" * 32))
    assert A.get("a" * 32)["status"] == "lost"
    with pytest.raises(ValueError):
        A.submit(["not", "a", "payload"])


def test_routes():
    from engine.app import app

    A.configure(solve=lambda payload, on_log, on_progress: {"tariff": 6.5, "sizes": {"windMw": 90}})
    client = TestClient(app)
    res = client.post("/api/rtc/arena/runs", json={"payload": {"ctx": {}}, "label": "Site A · Base"})
    assert res.status_code == 200
    run_id = res.json()["id"]
    _wait(run_id)
    st = client.post("/api/rtc/arena/status", json={"ids": [run_id]}).json()
    assert st["runs"][run_id]["status"] == "done"
    got = client.get(f"/api/rtc/arena/runs/{run_id}").json()
    assert got["result"]["sizes"]["windMw"] == 90 and got["label"] == "Site A · Base"
    assert client.get(f"/api/rtc/arena/runs/{'b' * 32}").status_code == 404
    assert client.post("/api/rtc/arena/cancel", json={"ids": [run_id]}).json() == {"cancelled": 0}


@pytest.mark.skipif(RLP.highspy is None, reason="highspy not installed")
def test_a_real_fdrex_sizing_through_the_queue():
    from tests.engine.test_fdrex_lp import _payload

    A.configure(solve=RLP.solve)
    payload = _payload(buy_share=0.05)
    direct = RLP.solve(payload)
    run = _wait(A.submit(payload, "real"), timeout=600)
    assert run["status"] == "done", run.get("error")
    assert run["result"]["tariff"] == pytest.approx(direct["tariff"], rel=1e-6)
    assert run["result"]["sizes"] == pytest.approx(direct["sizes"], rel=1e-6)
    assert "hourly" not in run["result"]
    assert any("Dinkelbach" in line for line in run["keylog"]) and any(line.startswith("Optimal") for line in run["keylog"])
