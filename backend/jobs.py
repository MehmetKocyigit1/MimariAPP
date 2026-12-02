"""Render iş kuyruğu: ekran kartı aynı anda tek render yapar, diğerleri sırada bekler.

Arayüz işi başlatır (iş kimliği alır), sonra saniyede bir durumu sorar: sıradaki yeri, ilerleme (0-1),
geçen süre, bitince sonuç ya da hata. Sunucu yeniden başlarsa bekleyen işler kaybolur (bellekte tutulur).
"""

import secrets
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from fastapi import HTTPException

MAX_KEEP_S = 30 * 60  # biten iş sonucu 30 dk saklanır
MAX_QUEUE = 20

_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="render")
_lock = threading.Lock()
_jobs: dict[str, dict] = {}
_order: list[str] = []  # sıradaki işler (başlamamış)


def _cleanup():
    now = time.time()
    for jid in [j for j, v in _jobs.items() if v["status"] in ("done", "error") and now - v["finished"] > MAX_KEEP_S]:
        del _jobs[jid]


def submit(work) -> str:
    """work(progress) -> sonuç sözlüğü. HTTPException fırlatırsa iş "error" olur ve mesajı saklanır."""
    with _lock:
        _cleanup()
        if len(_order) >= MAX_QUEUE:
            raise HTTPException(429, "Sırada çok fazla render var, biraz sonra tekrar deneyin")
        jid = secrets.token_hex(12)
        _jobs[jid] = {"status": "queued", "progress": 0.0, "created": time.time(), "started": None, "finished": None, "result": None, "error": None, "code": None}
        _order.append(jid)

    def run():
        job = _jobs[jid]
        with _lock:
            _order.remove(jid)
            job.update(status="running", started=time.time())
        try:
            job["result"] = work(lambda p: job.__setitem__("progress", max(0.0, min(1.0, float(p)))))
            job["progress"] = 1.0
            job["status"] = "done"
        except HTTPException as e:
            job.update(status="error", error=e.detail, code=e.status_code)
        except Exception as e:  # beklenmeyen hata: ayrıntısı kayıtta, kullanıcıya kısa mesaj
            import logging

            logging.getLogger("planvizyon").exception("render işi %s başarısız", jid)
            job.update(status="error", error=f"Render başarısız: {type(e).__name__}", code=500)
        finally:
            job["finished"] = time.time()

    _pool.submit(run)
    return jid


def status(jid: str) -> dict:
    with _lock:
        job = _jobs.get(jid)
        if not job:
            raise HTTPException(404, "Render işi bulunamadı (sunucu yeniden başlamış olabilir)")
        out = {
            "status": job["status"],
            "progress": round(job["progress"], 3),
            "position": _order.index(jid) + 1 if jid in _order else 0,
            "elapsed": round(time.time() - (job["started"] or job["created"]), 1),
        }
    if job["status"] == "done":
        out["result"] = job["result"]
    if job["status"] == "error":
        out["error"], out["code"] = job["error"], job["code"]
    return out
