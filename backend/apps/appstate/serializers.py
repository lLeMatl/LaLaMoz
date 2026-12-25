from rest_framework import serializers


class StatePutSerializer(serializers.Serializer):
    base_revision = serializers.IntegerField(required=False, allow_null=True, min_value=0)
    data = serializers.DictField()


class QuestWriteSerializer(serializers.Serializer):
    id = serializers.CharField(required=False, max_length=64)
    title = serializers.CharField(max_length=500)
    note = serializers.CharField(required=False, allow_blank=True, max_length=20000)
    difficulty = serializers.ChoiceField(
        required=False, choices=["easy", "medium", "hard", "legendary"]
    )
    due = serializers.CharField(required=False, allow_blank=True, max_length=64)
    goalId = serializers.CharField(required=False, allow_blank=True, max_length=64)
    dungeonId = serializers.CharField(required=False, allow_blank=True, max_length=64)
    stageId = serializers.CharField(required=False, allow_blank=True, max_length=64)
    tags = serializers.ListField(child=serializers.CharField(max_length=64), required=False, max_length=50)

    def validate_title(self, value):
        if not value.strip():
            raise serializers.ValidationError("عنوان مأموریت نمی‌تواند خالی باشد.")
        return value


class QuestPatchSerializer(serializers.Serializer):
    title = serializers.CharField(required=False, max_length=500)
    note = serializers.CharField(required=False, allow_blank=True, max_length=20000)
    difficulty = serializers.ChoiceField(required=False, choices=["easy", "medium", "hard", "legendary"])
    status = serializers.ChoiceField(required=False, choices=["todo", "done", "failed"])
    due = serializers.CharField(required=False, allow_blank=True, max_length=64)
    goalId = serializers.CharField(required=False, allow_blank=True, max_length=64)
    tags = serializers.ListField(child=serializers.CharField(max_length=64), required=False, max_length=50)


class GoalWriteSerializer(serializers.Serializer):
    id = serializers.CharField(required=False, max_length=64)
    title = serializers.CharField(max_length=500)
    why = serializers.CharField(required=False, allow_blank=True, max_length=20000)
    horizon = serializers.ChoiceField(required=False, choices=["short", "mid", "long"])
    priority = serializers.IntegerField(required=False, min_value=1, max_value=5)

    def validate_title(self, value):
        if not value.strip():
            raise serializers.ValidationError("عنوان هدف نمی‌تواند خالی باشد.")
        return value


class GoalPatchSerializer(serializers.Serializer):
    title = serializers.CharField(required=False, max_length=500)
    why = serializers.CharField(required=False, allow_blank=True, max_length=20000)
    horizon = serializers.ChoiceField(required=False, choices=["short", "mid", "long"])
    priority = serializers.IntegerField(required=False, min_value=1, max_value=5)
    status = serializers.CharField(required=False, max_length=32)
