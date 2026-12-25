from django.contrib import admin

from .models import AppState, Goal, HealthDay, MindEdge, MindNode, Quest


@admin.register(AppState)
class AppStateAdmin(admin.ModelAdmin):
    list_display = ("user", "revision", "updated_at")
    search_fields = ("user__username",)
    readonly_fields = ("user", "data", "revision", "projection_hashes", "created_at", "updated_at")


class _ProjectionAdmin(admin.ModelAdmin):
    """Projectionها مشتق از سند هستند؛ در ادمین فقط خواندنی‌اند."""

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False


@admin.register(Quest)
class QuestAdmin(_ProjectionAdmin):
    list_display = ("title", "user", "status", "difficulty", "due")
    list_filter = ("status", "difficulty")
    search_fields = ("title", "client_id")


@admin.register(Goal)
class GoalAdmin(_ProjectionAdmin):
    list_display = ("title", "user", "status", "horizon", "priority")
    list_filter = ("status", "horizon")
    search_fields = ("title", "client_id")


@admin.register(HealthDay)
class HealthDayAdmin(_ProjectionAdmin):
    list_display = ("date", "user", "water", "sleep", "meals_count", "workouts_count")
    list_filter = ("date",)


@admin.register(MindNode)
class MindNodeAdmin(_ProjectionAdmin):
    list_display = ("label", "user", "kind")
    search_fields = ("label",)


@admin.register(MindEdge)
class MindEdgeAdmin(_ProjectionAdmin):
    list_display = ("client_id", "user", "from_id", "to_id")
