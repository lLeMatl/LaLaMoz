#!/usr/bin/env python3
"""تست E2E واقعی روی سرور در حال اجرا (dev یا VPS).

اجرا:  python scripts/e2e_backend.py [--base-url http://127.0.0.1:8000]
نیاز:  httpx (در requirements بک‌اند موجود است)
هیچ دادهٔ ساختگی در پروژه باقی نمی‌گذارد؛ کاربران تست با پیشوند e2e_ ساخته می‌شوند.
"""
import argparse
import sys
import time

import httpx

PASS = 0
FAIL = 0


def check(name, cond, extra=""):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"  ✅ {name}")
    else:
        FAIL += 1
        print(f"  ❌ {name} {extra}")


def csrf(client, base):
    r = client.get(base + "/api/v1/auth/csrf/")
    token = r.json()["csrf"]
    client.headers["X-CSRFToken"] = token
    return token


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-url", default="http://127.0.0.1:8000")
    args = ap.parse_args()
    base = args.base_url.rstrip("/")
    suffix = str(int(time.time()))
    alice_name = f"e2e_alice_{suffix}"
    bob_name = f"e2e_bob_{suffix}"
    password = "E2e-S3cure-pass!"

    print(f"── E2E against {base} ──")
    with httpx.Client(base_url=base, timeout=20, follow_redirects=False) as anon:
        r = anon.get("/api/v1/health/")
        check("health 200 + db", r.status_code == 200 and r.json()["db"] is True, str(r.status_code))
        r = anon.get("/")
        check("frontend index served", r.status_code == 200 and "api-client.js" in r.text)
        r = anon.get("/assets/js/backend-sync.js")
        check("sync asset served", r.status_code == 200)
        r = anon.get("/backend/.env")
        check("backend/.env blocked", r.status_code in (403, 404), str(r.status_code))
        r = anon.get("/docs/backend/api.md")
        check("docs blocked", r.status_code in (403, 404), str(r.status_code))
        r = anon.get("/api/v1/state/")
        check("state requires auth → 401", r.status_code == 401, str(r.status_code))
        # CSRF enforcement
        r = anon.post("/api/v1/auth/register/", json={"username": "x", "password": "y"})
        check("register without CSRF → 403", r.status_code == 403, str(r.status_code))

    alice = httpx.Client(base_url=base, timeout=30)
    bob = httpx.Client(base_url=base, timeout=30)
    try:
        csrf(alice, base)
        r = alice.post("/api/v1/auth/register/", json={
            "username": alice_name, "password": password,
            "email": f"{alice_name}@example.com", "display_name": "آلیس",
        })
        check("register alice → 201", r.status_code == 201, r.text[:200])
        csrf(alice, base)  # چرخش توکن CSRF پس از login (مثل کلاینت مرورگر)
        r = alice.get("/api/v1/auth/me/")
        check("me after register", r.status_code == 200 and r.json()["user"]["username"] == alice_name)

        sample = {
            "v": 1,
            "profile": {"name": "آلیس", "focus": "سلامتی"},
            "quests": [{"id": "qE2E1", "title": "مأموریت E2E", "status": "todo",
                        "difficulty": "easy", "tags": [], "createdAt": 1733300000000}],
            "goals": [{"id": "gE2E1", "title": "هدف E2E", "status": "open", "createdAt": 1733300000000}],
            "health": {"2026-12-04": {"date": "2026-12-04", "water": 5, "sleep": 7,
                                      "meals": [{"id": "m1", "name": "ناهار", "kcal": 600}], "workouts": []}},
            "mind": {"nodes": [{"id": "n1", "label": "ریشه", "x": 10, "y": 20, "kind": "root"}], "edges": []},
            "chat": [{"role": "user", "content": "سلام"}],
            "settings": {"onboarded": True},
        }
        r = alice.put("/api/v1/state/save/", json={"base_revision": 0, "data": sample})
        check("state save → rev 1", r.status_code == 200 and r.json()["revision"] == 1, r.text[:200])
        rev1 = r.json()["revision"]
        r = alice.get("/api/v1/state/")
        got = r.json()
        check("state roundtrip", got["data"]["profile"]["name"] == "آلیس" and got["revision"] == rev1)
        r = alice.get("/api/v1/quests/")
        check("quest projection", r.json()["count"] == 1 and r.json()["results"][0]["id"] == "qE2E1")
        r = alice.get("/api/v1/health/days/")
        check("health projection", r.json()["count"] == 1 and r.json()["results"][0]["water"] == 5)
        r = alice.get("/api/v1/mind/nodes/")
        check("mind projection", r.json()["count"] == 1)

        # CRUD مستقل
        r = alice.post("/api/v1/quests/create/", json={"title": "ساخت via API", "difficulty": "hard"})
        check("quest create → 201", r.status_code == 201, r.text[:200])
        qid = r.json()["quest"]["id"]
        r = alice.patch(f"/api/v1/quests/{qid}/", json={"status": "done"})
        check("quest patch done + doneAt", r.status_code == 200 and bool(r.json()["quest"].get("doneAt")))
        r = alice.delete(f"/api/v1/quests/{qid}/")
        check("quest delete", r.status_code == 200)
        r = alice.get(f"/api/v1/quests/{qid}/")
        check("quest gone → 404", r.status_code == 404)

        # conflict
        r = alice.put("/api/v1/state/save/", json={"base_revision": 0, "data": {"chat": []}})
        check("stale base → 409 + current", r.status_code == 409 and r.json()["data"] is not None)

        # logout / login
        r = alice.post("/api/v1/auth/logout/")
        check("logout", r.status_code == 200)
        r = alice.get("/api/v1/auth/me/")
        check("me after logout → 401", r.status_code == 401)
        r = alice.post("/api/v1/auth/login/", json={"username": alice_name, "password": "wrong"})
        check("bad login → 400", r.status_code == 400)
        csrf(alice, base)
        r = alice.post("/api/v1/auth/login/", json={"username": alice_name, "password": password})
        check("login again → 200", r.status_code == 200, r.text[:200])
        csrf(alice, base)
        r = alice.get("/api/v1/state/")
        check("data persists across logout/login", r.json()["data"]["profile"]["name"] == "آلیس")

        # isolation
        csrf(bob, base)
        r = bob.post("/api/v1/auth/register/", json={"username": bob_name, "password": password})
        check("register bob → 201", r.status_code == 201)
        csrf(bob, base)
        r = bob.get("/api/v1/state/")
        check("bob state empty", r.json()["data"] is None)
        r = bob.get("/api/v1/quests/")
        check("bob sees no alice quests", r.json()["count"] == 0)
        r = bob.get("/api/v1/quests/qE2E1/")
        check("bob cannot read alice quest → 404", r.status_code == 404)
        r = bob.delete("/api/v1/quests/qE2E1/")
        check("bob cannot delete alice quest → 404", r.status_code == 404)

        # password change
        r = alice.post("/api/v1/auth/password/change/",
                       json={"current_password": password, "new_password": "N3w-E2e-pass-9!"})
        check("password change", r.status_code == 200, r.text[:200])
        r = alice.get("/api/v1/auth/me/")
        check("session survives password change", r.status_code == 200)

        # AI proxy (در dev خاموش است → 503 اعلام‌شده)
        r = alice.post("/api/v1/ai/chat/completions", json={"messages": []})
        check("AI proxy responds (503 when disabled / 200 when configured)",
              r.status_code in (200, 502, 503, 504), str(r.status_code))

        print(f"\n── نتیجه: {PASS} موفق، {FAIL} ناموفق ──")
        print(f"کاربران تست: {alice_name} / {bob_name} (برای پاک‌سازی: manage.py shell یا ادمین)")
        return 1 if FAIL else 0
    finally:
        alice.close()
        bob.close()


if __name__ == "__main__":
    sys.exit(main())
