"""پیکربندی Gunicorn برای VPS: 2 vCPU / 4GB RAM.

بودجهٔ RAM: ۳ worker × ~۱۸MB ≈ ۵۴۰MB؛ نخ‌ها درخواست‌های I/O (پروکسی AI) را
بدون worker اضافه پوشش می‌دهند. PostgreSQL و Nginx هم روی همین سرورند.
"""
bind = "127.0.0.1:8001"
workers = 3
threads = 4
worker_class = "gthread"
timeout = 150            # پاسخ‌های طولانی هوش مصنوعی
graceful_timeout = 30
keepalive = 5
max_requests = 2000      # جلوگیری از نشتی حافظهٔ تدریجی
max_requests_jitter = 200
# Gunicorn's default access format includes the full request line (including
# query strings), referer and user agent.  Nginx keeps a path-only safe access
# log; do not duplicate credentials into journald here.
accesslog = None
errorlog = "-"
loglevel = "info"
limit_request_line = 4094
limit_request_fields = 100
forwarded_allow_ips = "127.0.0.1"
