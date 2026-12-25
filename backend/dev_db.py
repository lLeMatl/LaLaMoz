"""PostgreSQL واقعی برای توسعه/تست در سندباکس (روی VPS لازم نیست).

اجرا:  python dev_db.py          → سرور را بالا می‌آورد/متصل می‌شود و URI را چاپ می‌کند
       python dev_db.py --wait   → بالا می‌آورد و زنده می‌ماند (برای start_process)
داده در /tmp/aop-pgdata می‌ماند (بیرون از ریپو؛ عمداً commit نمی‌شود).
"""
import sys
import time

import pgserver

PGDATA = "/tmp/aop-pgdata"


def main():
    db = pgserver.get_server(PGDATA)
    uri = db.get_uri()
    try:
        db.psql("CREATE DATABASE aop OWNER postgres")
        print("created database aop")
    except Exception as exc:  # noqa: BLE001
        if "already exists" not in str(exc):
            print("note:", exc)
    print("PG_URI=" + uri)
    socket_dir = uri.split("host=")[-1]
    print("PGHOST=" + socket_dir)
    print("AOP_DATABASE_URL=postgres://postgres@/aop")
    if "--wait" in sys.argv:
        while True:
            time.sleep(3600)


if __name__ == "__main__":
    main()
