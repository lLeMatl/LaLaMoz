"""PostgreSQL واقعی برای توسعه/تست در سندباکس (روی VPS لازم نیست).

اجرا:  python dev_db.py          → سرور را بالا می‌آورد/متصل می‌شود و URI را چاپ می‌کند
       python dev_db.py --wait   → بالا می‌آورد و زنده می‌ماند (برای start_process)
داده در ~/.cache/lalamoz/pgdata می‌ماند (بیرون از ریپو؛ عمداً commit نمی‌شود).
"""
import os
from pathlib import Path
import sys
import time

import pgserver

PGDATA = os.environ.get(
    "AOP_PGDATA", str(Path.home() / ".cache" / "lalamoz" / "pgdata")
)


def main():
    data_dir = Path(PGDATA).expanduser()
    # Create only the dedicated database directory.  Never chmod an existing
    # parent supplied through AOP_PGDATA (for example, /etc or a shared folder).
    data_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    data_dir.chmod(0o700)
    db = pgserver.get_server(str(data_dir))
    uri = db.get_uri()
    try:
        db.psql("CREATE DATABASE aop OWNER postgres")
        print("created database aop")
    except Exception as exc:  # noqa: BLE001
        if "already exists" not in str(exc):
            print("note:", exc)
    print("PG_URI=" + uri)
    info = db.get_postmaster_info()
    print("PGHOST=" + str(info.socket_dir or info.hostname or ""))
    print("PGPORT=" + str(info.port or ""))
    print("AOP_DATABASE_URL=postgres://postgres@/aop")
    if "--wait" in sys.argv:
        while True:
            time.sleep(3600)


if __name__ == "__main__":
    main()
