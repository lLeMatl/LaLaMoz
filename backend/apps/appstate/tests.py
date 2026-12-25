"""تست‌های وضعیت، projectionها، CRUD و جداسازی کاربران."""
import copy
from unittest import mock

from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from .models import AppState, Goal, HealthDay, MindEdge, MindNode, Quest
from .services import RevisionConflict, save_state


def _user(username):
    from apps.accounts.models import User
    return User.objects.create_user(username=username, password="S3cure-pass!")


def _sample_state():
    return {
        "v": 1,
        "profile": {"name": "آرمان", "focus": "سلامتی"},
        "quests": [
            {"id": "q1", "title": "مطالعه", "note": "", "difficulty": "easy",
             "status": "todo", "due": "1404/09/20", "goalId": "g1", "tags": ["روزانه"],
             "createdAt": 1733300000000},
            {"id": "q2", "title": "تمرین", "status": "done", "doneAt": 1733300100000,
             "createdAt": 1733300000000},
        ],
        "goals": [{"id": "g1", "title": "تناسب اندام", "why": "سلامتی",
                   "horizon": "long", "priority": 4, "status": "open", "createdAt": 1733300000000}],
        "health": {
            "2026-12-03": {"date": "2026-12-03", "water": 6, "sleep": 7.5,
                           "meals": [{"id": "m1", "name": "صبحانه", "kcal": 400, "protein": 20}],
                           "workouts": [{"id": "w1", "type": "دویدن", "minutes": 30, "kcal": 300}]},
            "2026-12-04": {"date": "2026-12-04", "water": 2, "sleep": 6, "meals": [], "workouts": []},
        },
        "mind": {"nodes": [{"id": "n1", "label": "هدف اصلی", "x": 100, "y": 200, "kind": "root"},
                           {"id": "n2", "label": "ورزش", "x": 300, "y": 220, "kind": "idea"}],
                 "edges": [{"id": "e1", "from": "n1", "to": "n2"}]},
        "chat": [{"role": "user", "content": "سلام"}],
        "settings": {"onboarded": True, "accent": "cyan"},
    }


class StateApiTests(TestCase):
    def setUp(self):
        self.user = _user("owner")
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def test_empty_state(self):
        resp = self.client.get("/api/v1/state/")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json(), {"revision": 0, "updated_at": None, "data": None})

    def test_requires_auth(self):
        anon = APIClient()
        self.assertEqual(anon.get("/api/v1/state/").status_code, 401)
        self.assertEqual(
            anon.put("/api/v1/state/save/", {"base_revision": 0, "data": {}}, format="json").status_code,
            401,
        )

    def test_put_then_get_roundtrip(self):
        data = _sample_state()
        resp = self.client.put(
            "/api/v1/state/save/", {"base_revision": 0, "data": data}, format="json"
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["revision"], 1)
        got = self.client.get("/api/v1/state/").json()
        self.assertEqual(got["revision"], 1)
        self.assertEqual(got["data"]["profile"]["name"], "آرمان")
        self.assertEqual(len(got["data"]["quests"]), 2)
        # revision endpoint
        rev = self.client.get("/api/v1/state/revision/").json()
        self.assertEqual(rev["revision"], 1)

    def test_revision_conflict_returns_current(self):
        data = _sample_state()
        self.client.put("/api/v1/state/save/", {"base_revision": 0, "data": data}, format="json")
        # درخواست با base قدیمی → 409 + دادهٔ جاری
        resp = self.client.put(
            "/api/v1/state/save/", {"base_revision": 0, "data": {"chat": []}}, format="json"
        )
        self.assertEqual(resp.status_code, 409)
        body = resp.json()
        self.assertEqual(body["code"], "revision_conflict")
        self.assertEqual(body["revision"], 1)
        self.assertEqual(body["data"]["profile"]["name"], "آرمان")
        # با base درست → موفق
        ok = self.client.put(
            "/api/v1/state/save/", {"base_revision": 1, "data": data}, format="json"
        )
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(ok.json()["revision"], 2)

    def test_validation_rejects_bad_payloads(self):
        cases = [
            {"base_revision": 0, "data": {"quests": "not-a-list"}},
            {"base_revision": 0, "data": {"health": [1, 2]}},
            {"base_revision": 0, "data": {"mind": {"nodes": "x"}}},
        ]
        for payload in cases:
            resp = self.client.put("/api/v1/state/save/", payload, format="json")
            self.assertEqual(resp.status_code, 400, payload)
        # NaN — خام ارسال می‌شود چون encoder پیش‌فرض تست‌کلاینت اجازه نمی‌دهد
        import json as _json
        resp = self.client.put(
            "/api/v1/state/save/",
            data=_json.dumps({"base_revision": 0, "data": {"economy": {"xp": float("nan")}}}, allow_nan=True),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 400)

    def test_size_limit(self):
        big = {"chat": [{"role": "user", "content": "x" * 1000} for _ in range(2500)]}
        resp = self.client.put("/api/v1/state/save/", {"base_revision": 0, "data": big}, format="json")
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.json()["code"], "state_too_large")

    def test_atomic_rollback_on_projection_failure(self):
        self.client.put("/api/v1/state/save/", {"base_revision": 0, "data": {"chat": []}}, format="json")
        with mock.patch("apps.appstate.services.rebuild_projections", side_effect=RuntimeError("boom")):
            with self.assertRaises(RuntimeError):
                save_state(self.user, {"chat": [1]}, 1)
        state = AppState.objects.get(user=self.user)
        self.assertEqual(state.revision, 1)  # تغییر نکرده
        self.assertEqual(state.data, {"chat": []})


class ProjectionTests(TestCase):
    def setUp(self):
        self.user = _user("proj")
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.client.put(
            "/api/v1/state/save/", {"base_revision": 0, "data": _sample_state()}, format="json"
        )

    def test_tables_populated(self):
        self.assertEqual(Quest.objects.filter(user=self.user).count(), 2)
        q1 = Quest.objects.get(user=self.user, client_id="q1")
        self.assertEqual(q1.title, "مطالعه")
        self.assertEqual(q1.status, "todo")
        self.assertEqual(q1.goal_id, "g1")
        self.assertEqual(q1.created_at_ms, 1733300000000)
        self.assertEqual(q1.tags, ["روزانه"])
        q2 = Quest.objects.get(user=self.user, client_id="q2")
        self.assertEqual(q2.done_at_ms, 1733300100000)
        self.assertEqual(Goal.objects.filter(user=self.user).count(), 1)
        self.assertEqual(HealthDay.objects.filter(user=self.user).count(), 2)
        day = HealthDay.objects.get(user=self.user, date="2026-12-03")
        self.assertEqual(day.water, 6)
        self.assertEqual(day.meals_count, 1)
        self.assertEqual(day.workouts_count, 1)
        self.assertEqual(MindNode.objects.filter(user=self.user).count(), 2)
        self.assertEqual(MindEdge.objects.filter(user=self.user).count(), 1)
        edge = MindEdge.objects.get(user=self.user, client_id="e1")
        self.assertEqual((edge.from_id, edge.to_id), ("n1", "n2"))

    def test_unchanged_collection_not_rebuilt(self):
        before = list(Quest.objects.filter(user=self.user).values_list("id", flat=True))
        data = _sample_state()
        data["chat"].append({"role": "assistant", "content": "سلام!"})
        self.client.put("/api/v1/state/save/", {"base_revision": 1, "data": data}, format="json")
        after = list(Quest.objects.filter(user=self.user).values_list("id", flat=True))
        self.assertEqual(before, after)  # ردیف‌ها بازسازی نشده‌اند

    def test_list_endpoints_and_filters(self):
        resp = self.client.get("/api/v1/quests/")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["count"], 2)
        done = self.client.get("/api/v1/quests/?status=done").json()
        self.assertEqual(done["count"], 1)
        self.assertEqual(done["results"][0]["id"], "q2")
        by_goal = self.client.get("/api/v1/quests/?goalId=g1").json()
        self.assertEqual(by_goal["count"], 1)
        goals = self.client.get("/api/v1/goals/").json()
        self.assertEqual(goals["count"], 1)
        days = self.client.get("/api/v1/health/days/?from=2026-12-04").json()
        self.assertEqual(days["count"], 1)
        nodes = self.client.get("/api/v1/mind/nodes/").json()
        self.assertEqual(nodes["count"], 2)
        edges = self.client.get("/api/v1/mind/edges/").json()
        self.assertEqual(edges["count"], 1)


class QuestCrudTests(TestCase):
    def setUp(self):
        self.user = _user("crud")
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def test_create_patch_delete(self):
        resp = self.client.post(
            "/api/v1/quests/create/",
            {"title": "مأموریت تازه", "difficulty": "hard", "due": "فردا", "tags": ["کار"]},
            format="json",
        )
        self.assertEqual(resp.status_code, 201)
        quest = resp.json()["quest"]
        self.assertEqual(quest["status"], "todo")
        self.assertEqual(quest["difficulty"], "hard")
        self.assertTrue(quest["id"])
        self.assertEqual(resp.json()["revision"], 1)
        # در سند هم نشسته
        state = AppState.objects.get(user=self.user)
        self.assertEqual(state.data["quests"][0]["id"], quest["id"])
        self.assertEqual(Quest.objects.filter(user=self.user).count(), 1)
        # patch → done شدن، doneAt می‌گیرد
        patch = self.client.patch(
            f"/api/v1/quests/{quest['id']}/", {"status": "done"}, format="json"
        )
        self.assertEqual(patch.status_code, 200)
        self.assertTrue(patch.json()["quest"]["doneAt"])
        self.assertEqual(patch.json()["revision"], 2)
        # delete
        delete = self.client.delete(f"/api/v1/quests/{quest['id']}/")
        self.assertEqual(delete.status_code, 200)
        self.assertEqual(delete.json()["revision"], 3)
        self.assertEqual(Quest.objects.filter(user=self.user).count(), 0)
        self.assertEqual(AppState.objects.get(user=self.user).data["quests"], [])
        # 404 پس از حذف
        self.assertEqual(self.client.get(f"/api/v1/quests/{quest['id']}/").status_code, 404)

    def test_create_validation(self):
        self.assertEqual(
            self.client.post("/api/v1/quests/create/", {"title": "  "}, format="json").status_code, 400
        )
        self.assertEqual(
            self.client.post("/api/v1/quests/create/", {"title": "x", "difficulty": "impossible"}, format="json").status_code,
            400,
        )

    def test_goal_crud(self):
        resp = self.client.post(
            "/api/v1/goals/create/", {"title": "هدف بزرگ", "horizon": "long", "priority": 5}, format="json"
        )
        self.assertEqual(resp.status_code, 201)
        gid = resp.json()["goal"]["id"]
        self.assertEqual(resp.json()["goal"]["status"], "open")
        patch = self.client.patch(f"/api/v1/goals/{gid}/", {"status": "done"}, format="json")
        self.assertEqual(patch.status_code, 200)
        self.assertEqual(Goal.objects.get(user=self.user, client_id=gid).status, "done")
        self.assertEqual(self.client.delete(f"/api/v1/goals/{gid}/").status_code, 200)
        self.assertEqual(Goal.objects.filter(user=self.user).count(), 0)


class IsolationTests(TestCase):
    def setUp(self):
        self.alice = _user("alice")
        self.bob = _user("bob")
        self.alice_client = APIClient()
        self.alice_client.force_authenticate(self.alice)
        self.bob_client = APIClient()
        self.bob_client.force_authenticate(self.bob)
        resp = self.alice_client.put(
            "/api/v1/state/save/", {"base_revision": 0, "data": _sample_state()}, format="json"
        )
        assert resp.status_code == 200

    def test_state_isolated(self):
        bob_state = self.bob_client.get("/api/v1/state/").json()
        self.assertIsNone(bob_state["data"])
        self.assertEqual(bob_state["revision"], 0)

    def test_projections_isolated(self):
        self.assertEqual(self.bob_client.get("/api/v1/quests/").json()["count"], 0)
        self.assertEqual(self.bob_client.get("/api/v1/goals/").json()["count"], 0)
        self.assertEqual(self.bob_client.get("/api/v1/health/days/").json()["count"], 0)
        self.assertEqual(self.bob_client.get("/api/v1/mind/nodes/").json()["count"], 0)

    def test_cannot_touch_other_users_quest(self):
        self.assertEqual(self.bob_client.get("/api/v1/quests/q1/").status_code, 404)
        self.assertEqual(
            self.bob_client.patch("/api/v1/quests/q1/", {"status": "done"}, format="json").status_code,
            404,
        )
        self.assertEqual(self.bob_client.delete("/api/v1/quests/q1/").status_code, 404)
        # دادهٔ آلیس دست‌نخورده
        self.assertEqual(Quest.objects.get(user=self.alice, client_id="q1").status, "todo")

    def test_bob_writes_do_not_affect_alice(self):
        self.bob_client.put(
            "/api/v1/state/save/", {"base_revision": 0, "data": {"quests": []}}, format="json"
        )
        alice = self.alice_client.get("/api/v1/state/").json()
        self.assertEqual(len(alice["data"]["quests"]), 2)
        self.assertEqual(alice["revision"], 1)
