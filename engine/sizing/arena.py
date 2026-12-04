"""The FDRE-X Arena's run queue: many HiGHS sizings (rtc_lp.solve) queued on the engine at once.

The Arena (web/src/fdrex/arena/) asks for 12 to 60 sizings: one per site and scenario, and, when its
agents may change the financing, one more for each tariff band a rider needs new financing for. A
browser cannot hold 60 streamed requests open for an hour, and the user may leave the page, so the
runs are queued here and polled:

  submit(payload, label)  -> run id; the payload is what /api/rtc/lp takes
  status(ids)             -> each run's state, live progress (Dinkelbach iteration, tariff) and its
                             key solver lines (the sizing's "highs" notes: iterations, timings,
                             the optimum; not HiGHS's own output), for the Arena's callouts
  get(id)                 -> the run with its result once done (the sizing without the hourly
                             dispatch and the solver log, which the Arena does not show)
  cancel(ids)             -> queued runs are dropped; a run already solving finishes unseen

Runs share the engine's HiGHS slots with the interactive sizing (the semaphore given to
configure()); ARENA_WORKERS (default 2) runs at a time, each waiting a moment between runs so an
interactive sizing gets a slot. Runs and results are kept as JSON files for 24 hours
(ARENA_JOBS_DIR); a run still queued when the engine restarted is reported as "lost" and the Arena
submits it again.
"""

from __future__ import annotations

import json
import os
import queue
import re
import tempfile
import threading
import time
import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from engine.sizing import rtc_lp as RLP

MAX_AGE_SECONDS = 24 * 3600
MAX_QUEUED = 200
_RUN_ID = re.compile(r"^[0-9a-f]{32}$")
_DROP = ("log", "hourly", "dispatch")  # heavy parts of a sizing the Arena does not use
KEYLOG_LINES = 40  # the key solver lines kept per run

_lock = threading.Lock()
_queue: queue.Queue[str] = queue.Queue()
_live: dict[str, dict] = {}  # runs of this process: id -> run (with "_payload" until it starts)
_workers: list[threading.Thread] = []
_slots: threading.Semaphore | None = None
_solve: Callable[..., dict] = RLP.solve


def configure(slots: threading.Semaphore | None = None, solve: Callable[..., dict] | None = None) -> None:
    """The HiGHS slots shared with the interactive sizing; `solve` replaced in tests."""
    global _slots, _solve
    if slots is not None:
        _slots = slots
    if solve is not None:
        _solve = solve


def jobs_dir() -> Path:
    path = Path(os.environ.get("ARENA_JOBS_DIR") or os.path.join(tempfile.gettempdir(), "tenderos_arena"))
    path.mkdir(parents=True, exist_ok=True)
    return path


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _public(run: dict) -> dict:
    return {k: v for k, v in run.items() if not k.startswith("_")}


def _write(run: dict) -> None:
    run["updated_at"] = _now()
    handle, tmp = tempfile.mkstemp(prefix=".run-", suffix=".tmp", dir=jobs_dir())
    with os.fdopen(handle, "w", encoding="utf-8") as out:
        json.dump(_public(run), out, default=float)
    os.replace(tmp, jobs_dir() / f"{run['id']}.json")


def _cleanup() -> None:
    cutoff = time.time() - MAX_AGE_SECONDS
    for path in jobs_dir().glob("*.json"):
        try:
            if path.stat().st_mtime < cutoff:
                path.unlink()
        except OSError:
            continue


def _work() -> None:
    while True:
        run_id = _queue.get()
        with _lock:
            run = _live.get(run_id)
            if run is None or run["status"] != "queued":
                continue
            payload = run.pop("_payload")
            run["status"] = "running"
            run["started_at"] = _now()
            _write(run)
        last = [0.0]

        def on_log(line: dict) -> None:
            # the sizing's own notes (stage "highs"); HiGHS's raw output ("highs-log") is left out
            if isinstance(line, dict) and line.get("stage") == "highs":
                with _lock:
                    keylog = run.setdefault("keylog", [])
                    keylog.append(str(line.get("msg") or "")[:240])
                    del keylog[:-KEYLOG_LINES]

        def on_progress(p: dict) -> None:
            with _lock:
                run["progress"] = {k: p.get(k) for k in ("iteration", "tariff", "stage") if p.get(k) is not None}
                if time.time() - last[0] > 2:  # the file at most every 2 s; status() reads memory
                    last[0] = time.time()
                    _write(run)

        try:
            if _slots is not None:
                _slots.acquire()
            try:
                result = _solve(payload, on_log=on_log, on_progress=on_progress)
            finally:
                if _slots is not None:
                    _slots.release()
            for key in _DROP:
                result.pop(key, None)
            with _lock:
                if run["status"] == "running":
                    run["status"] = "done"
                    run["result"] = result
                run["finished_at"] = _now()
                _write(run)
        except Exception as exc:  # noqa: BLE001 - reported to the poller, as /api/rtc/lp does
            with _lock:
                run["status"] = "failed"
                run["error"] = (str(exc) if isinstance(exc, RLP.LpInputError) else f"HiGHS run failed: {exc}")[:1000]
                run["finished_at"] = _now()
                _write(run)
        time.sleep(0.3)  # an interactive sizing waiting for a slot gets it


def _ensure_workers() -> None:
    n = max(1, int(os.environ.get("ARENA_WORKERS") or 2))
    while len([w for w in _workers if w.is_alive()]) < n:
        w = threading.Thread(target=_work, name=f"arena-{len(_workers)}", daemon=True)
        w.start()
        _workers.append(w)


def submit(payload: Any, label: str = "") -> str:
    """Queue one sizing; returns its id."""
    if not isinstance(payload, dict):
        raise ValueError("payload must be the sizing request (a JSON object)")
    with _lock:
        waiting = sum(1 for r in _live.values() if r["status"] == "queued")
        if waiting >= MAX_QUEUED:
            raise ValueError(f"{waiting} runs are already queued on this engine; wait for them or cancel some")
    _cleanup()
    run_id = uuid.uuid4().hex
    run = {"id": run_id, "label": str(label)[:200], "status": "queued", "progress": {}, "keylog": [], "error": None, "result": None,
           "created_at": _now(), "_payload": payload}
    with _lock:
        _live[run_id] = run
        _write(run)
    _ensure_workers()
    _queue.put(run_id)
    return run_id


def _read(run_id: str) -> dict | None:
    path = jobs_dir() / f"{run_id}.json"
    for _ in range(3):
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return None
        except (json.JSONDecodeError, OSError):
            time.sleep(0.05)
    return None


def get(run_id: str) -> dict | None:
    """The run (with its result when done); None when unknown. A run another process queued and did
    not finish (the engine restarted) is "lost"."""
    if not isinstance(run_id, str) or not _RUN_ID.match(run_id):
        return None
    with _lock:
        if run_id in _live:
            return json.loads(json.dumps(_public(_live[run_id]), default=float))
    run = _read(run_id)
    if run is not None and run.get("status") in ("queued", "running"):
        run["status"] = "lost"
        run["error"] = "The engine restarted before this run finished."
    return run


def status(ids: list[str]) -> dict[str, dict]:
    """Each run's state without its result: { id: {status, progress, keylog, error} } (unknown: "missing")."""
    out: dict[str, dict] = {}
    for run_id in ids[:300]:
        run = get(run_id) if isinstance(run_id, str) else None
        if run is None:
            out[str(run_id)] = {"status": "missing", "progress": {}, "error": "No such run (runs are kept for 24 hours)."}
        else:
            out[run_id] = {"status": run["status"], "progress": run.get("progress") or {}, "keylog": run.get("keylog") or [], "error": run.get("error"),
                           "started_at": run.get("started_at"), "finished_at": run.get("finished_at")}
    return out


def cancel(ids: list[str]) -> int:
    """Drop queued runs (a running one finishes but is marked cancelled). Returns how many changed."""
    n = 0
    with _lock:
        for run_id in ids:
            run = _live.get(run_id) if isinstance(run_id, str) else None
            if run and run["status"] in ("queued", "running"):
                run["status"] = "cancelled"
                run.pop("_payload", None)
                run["finished_at"] = _now()
                _write(run)
                n += 1
    return n


def queued() -> int:
    """Runs of this process waiting or solving."""
    with _lock:
        return sum(1 for r in _live.values() if r["status"] in ("queued", "running"))
