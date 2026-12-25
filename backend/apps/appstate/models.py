"""سند وضعیت هر کاربر + جدول‌های رابطه‌ای (Projection) برای کوئری/ادمین/API."""
from django.conf import settings
from django.db import models


class AppState(models.Model):
    """منبع یگانهٔ حقیقت: سند JSON کامل اپ برای هر کاربر، با شمارهٔ revision."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="app_state"
    )
    data = models.JSONField(default=dict, blank=True)
    revision = models.PositiveIntegerField(default=0)
    projection_hashes = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "وضعیت کاربر"
        verbose_name_plural = "وضعیت‌های کاربران"
        constraints = [
            models.CheckConstraint(condition=models.Q(revision__gte=0), name="appstate_revision_nonneg"),
        ]
        indexes = [models.Index(fields=["updated_at"], name="appstate_updated_idx")]

    def __str__(self):
        return f"{self.user_id}@r{self.revision}"


class Quest(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="quests")
    client_id = models.CharField(max_length=64)
    title = models.CharField(max_length=500)
    note = models.TextField(blank=True, default="")
    status = models.CharField(max_length=32, default="todo")
    difficulty = models.CharField(max_length=32, blank=True, default="medium")
    due = models.CharField(max_length=64, blank=True, default="")
    goal_id = models.CharField(max_length=64, blank=True, default="")
    created_at_ms = models.BigIntegerField(null=True, blank=True)
    done_at_ms = models.BigIntegerField(null=True, blank=True)
    tags = models.JSONField(default=list, blank=True)
    payload = models.JSONField(default=dict)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "client_id"], name="quest_user_client_uniq")]
        indexes = [
            models.Index(fields=["user", "status"], name="quest_user_status_idx"),
            models.Index(fields=["user", "goal_id"], name="quest_user_goal_idx"),
        ]

    def __str__(self):
        return self.title[:60]


class Goal(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="goals")
    client_id = models.CharField(max_length=64)
    title = models.CharField(max_length=500)
    why = models.TextField(blank=True, default="")
    horizon = models.CharField(max_length=32, blank=True, default="mid")
    priority = models.PositiveSmallIntegerField(default=3)
    status = models.CharField(max_length=32, default="open")
    created_at_ms = models.BigIntegerField(null=True, blank=True)
    payload = models.JSONField(default=dict)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "client_id"], name="goal_user_client_uniq")]
        indexes = [models.Index(fields=["user", "status"], name="goal_user_status_idx")]

    def __str__(self):
        return self.title[:60]


class HealthDay(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="health_days")
    date = models.DateField()
    water = models.FloatField(default=0)
    sleep = models.FloatField(default=0)
    meals_count = models.PositiveIntegerField(default=0)
    workouts_count = models.PositiveIntegerField(default=0)
    payload = models.JSONField(default=dict)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "date"], name="health_user_date_uniq")]
        indexes = [models.Index(fields=["user", "-date"], name="health_user_date_idx")]

    def __str__(self):
        return f"{self.date}"


class MindNode(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="mind_nodes")
    client_id = models.CharField(max_length=64)
    label = models.CharField(max_length=300, blank=True, default="")
    kind = models.CharField(max_length=32, blank=True, default="")
    x = models.FloatField(null=True, blank=True)
    y = models.FloatField(null=True, blank=True)
    payload = models.JSONField(default=dict)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "client_id"], name="mindnode_user_client_uniq")]

    def __str__(self):
        return self.label[:60]


class MindEdge(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="mind_edges")
    client_id = models.CharField(max_length=64)
    from_id = models.CharField(max_length=64)
    to_id = models.CharField(max_length=64)
    payload = models.JSONField(default=dict)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "client_id"], name="mindedge_user_client_uniq")]
        indexes = [models.Index(fields=["user", "from_id"], name="mindedge_user_from_idx")]
