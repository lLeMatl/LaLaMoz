"""سرویس مشترک نوشتن داده — تنها مسیر تغییر سند و projectionها (در یک تراکنش)."""
from __future__ import annotations

import hashlib
import json
import time
import uuid
from datetime import date

from django.db import transaction
from rest_framework.exceptions import ValidationError

from .models import AppState, Goal, HealthDay, MindEdge, MindNode, Quest

MAX_STATE_CHARS = 2_000_000
MAX_DEPTH = 16
_LIMITS = {
    "quests": 5000, "goals": 2000, "dungeons": 1000, "chat": 3000,
    "achievements": 2000, "inventory": 2000, "suggestions": 1000,
    "reports": 1000, "pending": 1000, "buffs": 500, "levelUps": 1000,
}
QUEST_STATUSES = {"todo", "done", "failed"}
QUEST_DIFFICULTIES = {"easy", "medium", "hard", "legendary"}
GOAL_HORIZONS = {"short", "mid", "long"}


class RevisionConflict(Exception):
    def __init__(self, state: AppState | None):
        self.state = state
        super().__init__("revision conflict")


class ClientNotFound(Exception):
    pass


def canonical(value) -> str:
    return json.dumps(value, sort_keys=True, ensure_ascii=False,
                      separators=(",", ":"), allow_nan=False)


def _hash(value) -> str:
    return hashlib.sha256(canonical(value).encode("utf-8")).hexdigest()


def _depth_ok(value, limit=MAX_DEPTH) -> bool:
    stack = [(value, 0)]
    while stack:
        item, depth = stack.pop()
        if depth > limit:
            return False
        if isinstance(item, dict):
            stack.extend((v, depth + 1) for v in item.values())
        elif isinstance(item, list):
            stack.extend((v, depth + 1) for v in item)
    return True


def validate_state(data):
    if not isinstance(data, dict):
        raise ValidationError({"detail": "ساختار وضعیت باید یک شیء JSON باشد.", "code": "bad_state"})
    try:
        raw = canonical(data)
    except (ValueError, TypeError):
        raise ValidationError({"detail": "وضعیت شامل مقدار غیرمجاز (NaN/Infinity) است.", "code": "bad_state"})
    if len(raw) > MAX_STATE_CHARS:
        raise ValidationError({"detail": "حجم داده از سقف مجاز (۲ مگابایت) بیشتر است.", "code": "state_too_large"})
    if not _depth_ok(data):
        raise ValidationError({"detail": "عمق داده بیش از حد مجاز است.", "code": "bad_state"})
    for key, cap in _LIMITS.items():
        value = data.get(key)
        if value is None:
            continue
        if not isinstance(value, list) or len(value) > cap:
            raise ValidationError({"detail": f"بخش «{key}» معتبر نیست یا بیش از حد بزرگ است.", "code": "bad_state"})
    health = data.get("health")
    if health is not None and (not isinstance(health, dict) or len(health) > 4000):
        raise ValidationError({"detail": "بخش سلامت معتبر نیست.", "code": "bad_state"})
    mind = data.get("mind")
    if mind is not None:
        if not isinstance(mind, dict):
            raise ValidationError({"detail": "بخش نقشهٔ ذهنی معتبر نیست.", "code": "bad_state"})
        for key in ("nodes", "edges"):
            items = mind.get(key, [])
            if not isinstance(items, list) or len(items) > 5000:
                raise ValidationError({"detail": "نقشهٔ ذهنی بیش از حد بزرگ است.", "code": "bad_state"})


def _ms(value):
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return int(value)
    if isinstance(value, str) and value.isdigit():
        return int(value)
    return None


def _text(value, cap):
    return str(value)[:cap] if value is not None else ""


def rebuild_projections(state: AppState) -> dict:
    """فقط بخش‌های تغییریافته بازسازی می‌شوند (جلوگیری از کوئری اضافه)."""
    data = state.data or {}
    hashes = dict(state.projection_hashes or {})
    mind = data.get("mind") or {}
    sections = {
        "quests": data.get("quests") or [],
        "goals": data.get("goals") or [],
        "health": data.get("health") or {},
        "mind_nodes": mind.get("nodes") or [],
        "mind_edges": mind.get("edges") or [],
    }
    user = state.user
    for name, items in sections.items():
        digest = _hash(items)
        if hashes.get(name) == digest:
            continue
        if name == "quests":
            Quest.objects.filter(user=user).delete()
            rows, seen = [], set()
            for q in items:
                if not isinstance(q, dict) or not q.get("id") or q["id"] in seen:
                    continue
                seen.add(q["id"])
                rows.append(Quest(
                    user=user, client_id=_text(q.get("id"), 64),
                    title=_text(q.get("title"), 500), note=str(q.get("note") or ""),
                    status=_text(q.get("status") or "todo", 32),
                    difficulty=_text(q.get("difficulty") or "medium", 32),
                    due=_text(q.get("due"), 64), goal_id=_text(q.get("goalId"), 64),
                    created_at_ms=_ms(q.get("createdAt")), done_at_ms=_ms(q.get("doneAt")),
                    tags=q.get("tags") if isinstance(q.get("tags"), list) else [],
                    payload=q,
                ))
            Quest.objects.bulk_create(rows, batch_size=500)
        elif name == "goals":
            Goal.objects.filter(user=user).delete()
            rows, seen = [], set()
            for g in items:
                if not isinstance(g, dict) or not g.get("id") or g["id"] in seen:
                    continue
                seen.add(g["id"])
                priority = g.get("priority")
                priority = priority if isinstance(priority, int) and 0 <= priority <= 5 else 3
                rows.append(Goal(
                    user=user, client_id=_text(g.get("id"), 64),
                    title=_text(g.get("title"), 500), why=str(g.get("why") or ""),
                    horizon=_text(g.get("horizon") or "mid", 32), priority=priority,
                    status=_text(g.get("status") or "open", 32),
                    created_at_ms=_ms(g.get("createdAt")), payload=g,
                ))
            Goal.objects.bulk_create(rows, batch_size=500)
        elif name == "health":
            HealthDay.objects.filter(user=user).delete()
            rows = []
            for key, day in items.items():
                if not isinstance(day, dict):
                    continue
                try:
                    d = date.fromisoformat(str(key))
                except ValueError:
                    continue
                meals = day.get("meals") if isinstance(day.get("meals"), list) else []
                workouts = day.get("workouts") if isinstance(day.get("workouts"), list) else []
                water = day.get("water") if isinstance(day.get("water"), (int, float)) else 0
                sleep = day.get("sleep") if isinstance(day.get("sleep"), (int, float)) else 0
                rows.append(HealthDay(
                    user=user, date=d, water=float(water), sleep=float(sleep),
                    meals_count=len(meals), workouts_count=len(workouts), payload=day,
                ))
            HealthDay.objects.bulk_create(rows, batch_size=500)
        elif name == "mind_nodes":
            MindNode.objects.filter(user=user).delete()
            rows, seen = [], set()
            for n in items:
                if not isinstance(n, dict) or not n.get("id") or n["id"] in seen:
                    continue
                seen.add(n["id"])
                x = n.get("x") if isinstance(n.get("x"), (int, float)) else None
                y = n.get("y") if isinstance(n.get("y"), (int, float)) else None
                rows.append(MindNode(
                    user=user, client_id=_text(n.get("id"), 64),
                    label=_text(n.get("label"), 300), kind=_text(n.get("kind"), 32),
                    x=x, y=y, payload=n,
                ))
            MindNode.objects.bulk_create(rows, batch_size=500)
        elif name == "mind_edges":
            MindEdge.objects.filter(user=user).delete()
            rows, seen = [], set()
            for e in items:
                if not isinstance(e, dict) or not e.get("id") or e["id"] in seen:
                    continue
                seen.add(e["id"])
                rows.append(MindEdge(
                    user=user, client_id=_text(e.get("id"), 64),
                    from_id=_text(e.get("from"), 64), to_id=_text(e.get("to"), 64),
                    payload=e,
                ))
            MindEdge.objects.bulk_create(rows, batch_size=500)
        hashes[name] = digest
    return hashes


def _commit(state: AppState, data: dict):
    validate_state(data)
    state.data = data
    state.revision += 1
    state.projection_hashes = rebuild_projections(state)
    state.save()
    return state


@transaction.atomic
def save_state(user, data: dict, base_revision):
    """ذخیره با کنترل هم‌زمانی خوش‌بینانه. در تداخل، RevisionConflict می‌دهد."""
    validate_state(data)
    state = AppState.objects.select_for_update().filter(user=user).first()
    if state is None:
        if base_revision not in (None, 0):
            raise RevisionConflict(None)
        state = AppState(user=user, data=data, revision=0)
        return _commit(state, data)
    if base_revision != state.revision:
        raise RevisionConflict(state)
    return _commit(state, data)


@transaction.atomic
def _locked(user) -> AppState:
    state = AppState.objects.select_for_update().filter(user=user).first()
    if state is None:
        state = AppState.objects.create(user=user, data={}, revision=0)
    return state


def _now_ms():
    return int(time.time() * 1000)


def _new_id(prefix):
    return f"{prefix}{uuid.uuid4().hex[:10]}"


# ── CRUD مأموریت — همان سرویس مشترک، بدون منطق تکراری ──

@transaction.atomic
def create_quest(user, fields: dict):
    state = _locked(user)
    data = dict(state.data or {})
    quests = list(data.get("quests") or [])
    qid = fields.get("id") or _new_id("q")
    if any(isinstance(q, dict) and q.get("id") == qid for q in quests):
        raise ValidationError({"detail": "شناسهٔ مأموریت تکراری است.", "code": "duplicate_id"})
    quest = {
        "id": qid,
        "title": fields["title"].strip(),
        "note": fields.get("note", ""),
        "difficulty": fields.get("difficulty") or "medium",
        "status": "todo",
        "due": fields.get("due", ""),
        "goalId": fields.get("goalId", ""),
        "dungeonId": fields.get("dungeonId", ""),
        "stageId": fields.get("stageId", ""),
        "tags": fields.get("tags") or [],
        "createdAt": _now_ms(),
    }
    quests.insert(0, quest)
    data["quests"] = quests
    _commit(state, data)
    return quest, state.revision


@transaction.atomic
def update_quest(user, client_id: str, patch: dict):
    state = _locked(user)
    data = dict(state.data or {})
    quests = list(data.get("quests") or [])
    for q in quests:
        if isinstance(q, dict) and q.get("id") == client_id:
            for key in ("title", "note", "difficulty", "due", "goalId", "tags"):
                if key in patch:
                    q[key] = patch[key]
            if "status" in patch:
                if patch["status"] not in QUEST_STATUSES:
                    raise ValidationError({"detail": "وضعیت مأموریت معتبر نیست.", "code": "bad_status"})
                q["status"] = patch["status"]
                if patch["status"] == "done" and not q.get("doneAt"):
                    q["doneAt"] = _now_ms()
            data["quests"] = quests
            _commit(state, data)
            return q, state.revision
    raise ClientNotFound()


@transaction.atomic
def delete_quest(user, client_id: str):
    state = _locked(user)
    data = dict(state.data or {})
    quests = list(data.get("quests") or [])
    remaining = [q for q in quests if not (isinstance(q, dict) and q.get("id") == client_id)]
    if len(remaining) == len(quests):
        raise ClientNotFound()
    data["quests"] = remaining
    _commit(state, data)
    return state.revision


# ── CRUD هدف ──

@transaction.atomic
def create_goal(user, fields: dict):
    state = _locked(user)
    data = dict(state.data or {})
    goals = list(data.get("goals") or [])
    gid = fields.get("id") or _new_id("g")
    if any(isinstance(g, dict) and g.get("id") == gid for g in goals):
        raise ValidationError({"detail": "شناسهٔ هدف تکراری است.", "code": "duplicate_id"})
    goal = {
        "id": gid,
        "title": fields["title"].strip(),
        "why": fields.get("why", ""),
        "horizon": fields.get("horizon") or "mid",
        "priority": fields.get("priority", 3),
        "status": "open",
        "createdAt": _now_ms(),
    }
    goals.insert(0, goal)
    data["goals"] = goals
    _commit(state, data)
    return goal, state.revision


@transaction.atomic
def update_goal(user, client_id: str, patch: dict):
    state = _locked(user)
    data = dict(state.data or {})
    goals = list(data.get("goals") or [])
    for g in goals:
        if isinstance(g, dict) and g.get("id") == client_id:
            for key in ("title", "why", "horizon", "priority", "status"):
                if key in patch:
                    g[key] = patch[key]
            data["goals"] = goals
            _commit(state, data)
            return g, state.revision
    raise ClientNotFound()


@transaction.atomic
def delete_goal(user, client_id: str):
    state = _locked(user)
    data = dict(state.data or {})
    goals = list(data.get("goals") or [])
    remaining = [g for g in goals if not (isinstance(g, dict) and g.get("id") == client_id)]
    if len(remaining) == len(goals):
        raise ClientNotFound()
    data["goals"] = remaining
    _commit(state, data)
    return state.revision
