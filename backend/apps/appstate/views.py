"""API وضعیت + CRUD رابطه‌ای. همهٔ کوئری‌ها به user=request.user محدودند."""
from django.utils.dateparse import parse_date
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.generics import ListAPIView
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from apps.accounts.views import _FixedScopeThrottle
from rest_framework.views import APIView

from . import services
from .models import AppState, Goal, HealthDay, MindEdge, MindNode, Quest
from .serializers import (
    GoalPatchSerializer,
    GoalWriteSerializer,
    QuestPatchSerializer,
    QuestWriteSerializer,
    StatePutSerializer,
)


def _state_payload(state):
    if state is None:
        return {"revision": 0, "updated_at": None, "data": None}
    return {
        "revision": state.revision,
        "updated_at": state.updated_at.isoformat(),
        "data": state.data,
    }


class StateWriteThrottle(_FixedScopeThrottle):
    scope = "state_write"


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def state_get(request):
    state = AppState.objects.filter(user=request.user).first()
    return Response(_state_payload(state))


@api_view(["PUT"])
@permission_classes([IsAuthenticated])
@throttle_classes([StateWriteThrottle])
def state_put(request):
    ser = StatePutSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    try:
        state = services.save_state(
            request.user,
            ser.validated_data["data"],
            ser.validated_data.get("base_revision"),
        )
    except services.RevisionConflict as conflict:
        payload = _state_payload(conflict.state)
        payload.update({"detail": "نسخهٔ داده تغییر کرده است؛ ابتدا همگام‌سازی کن.", "code": "revision_conflict"})
        return Response(payload, status=status.HTTP_409_CONFLICT)
    return Response({"revision": state.revision, "updated_at": state.updated_at.isoformat()})


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def state_revision(request):
    state = AppState.objects.filter(user=request.user).only("revision", "updated_at").first()
    return Response({
        "revision": state.revision if state else 0,
        "updated_at": state.updated_at.isoformat() if state else None,
    })


class _PayloadPagination(PageNumberPagination):
    page_size = 50
    page_size_query_param = "page_size"
    max_page_size = 200

    def get_paginated_response(self, data):
        return Response({
            "count": self.page.paginator.count,
            "next": self.get_next_link(),
            "previous": self.get_previous_link(),
            "results": data,
        })


class _ProjectionListView(ListAPIView):
    """فقط خواندن از projection؛ نوشتن از سرویس مشترک انجام می‌شود."""
    permission_classes = [IsAuthenticated]
    pagination_class = _PayloadPagination
    model = None

    def get_queryset(self):
        return self.model.objects.filter(user=self.request.user)

    def list(self, request, *args, **kwargs):
        qs = self.get_queryset()
        page = self.paginate_queryset(qs)
        rows = page if page is not None else qs
        data = [row.payload for row in rows]
        if page is not None:
            return self.get_paginated_response(data)
        return Response(data)


class QuestListView(_ProjectionListView):
    model = Quest

    def get_queryset(self):
        qs = super().get_queryset().order_by("-created_at_ms", "-id")
        status_filter = self.request.query_params.get("status")
        if status_filter:
            qs = qs.filter(status=status_filter)
        goal = self.request.query_params.get("goalId")
        if goal:
            qs = qs.filter(goal_id=goal)
        return qs


class GoalListView(_ProjectionListView):
    model = Goal

    def get_queryset(self):
        return super().get_queryset().order_by("-created_at_ms", "-id")


class HealthDayListView(_ProjectionListView):
    model = HealthDay

    def get_queryset(self):
        qs = super().get_queryset().order_by("-date")
        d_from = parse_date(self.request.query_params.get("from", ""))
        d_to = parse_date(self.request.query_params.get("to", ""))
        if d_from:
            qs = qs.filter(date__gte=d_from)
        if d_to:
            qs = qs.filter(date__lte=d_to)
        return qs


class MindNodeListView(_ProjectionListView):
    model = MindNode

    def get_queryset(self):
        return super().get_queryset().order_by("id")


class MindEdgeListView(_ProjectionListView):
    model = MindEdge

    def get_queryset(self):
        return super().get_queryset().order_by("id")


class QuestCollectionView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        ser = QuestWriteSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        quest, revision = services.create_quest(request.user, ser.validated_data)
        return Response({"quest": quest, "revision": revision}, status=status.HTTP_201_CREATED)


class QuestDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, client_id):
        row = Quest.objects.filter(user=request.user, client_id=client_id).first()
        if row is None:
            return Response({"detail": "ماموریت پیدا نشد.", "code": "not_found"}, status=404)
        return Response({"quest": row.payload})

    def patch(self, request, client_id):
        ser = QuestPatchSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        try:
            quest, revision = services.update_quest(request.user, client_id, ser.validated_data)
        except services.ClientNotFound:
            return Response({"detail": "ماموریت پیدا نشد.", "code": "not_found"}, status=404)
        return Response({"quest": quest, "revision": revision})

    def delete(self, request, client_id):
        try:
            revision = services.delete_quest(request.user, client_id)
        except services.ClientNotFound:
            return Response({"detail": "ماموریت پیدا نشد.", "code": "not_found"}, status=404)
        return Response({"revision": revision})


class GoalCollectionView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        ser = GoalWriteSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        goal, revision = services.create_goal(request.user, ser.validated_data)
        return Response({"goal": goal, "revision": revision}, status=status.HTTP_201_CREATED)


class GoalDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, client_id):
        row = Goal.objects.filter(user=request.user, client_id=client_id).first()
        if row is None:
            return Response({"detail": "هدف پیدا نشد.", "code": "not_found"}, status=404)
        return Response({"goal": row.payload})

    def patch(self, request, client_id):
        ser = GoalPatchSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        try:
            goal, revision = services.update_goal(request.user, client_id, ser.validated_data)
        except services.ClientNotFound:
            return Response({"detail": "هدف پیدا نشد.", "code": "not_found"}, status=404)
        return Response({"goal": goal, "revision": revision})

    def delete(self, request, client_id):
        try:
            revision = services.delete_goal(request.user, client_id)
        except services.ClientNotFound:
            return Response({"detail": "هدف پیدا نشد.", "code": "not_found"}, status=404)
        return Response({"revision": revision})
