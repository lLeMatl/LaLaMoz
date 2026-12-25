from rest_framework import serializers


class SessionCreateSerializer(serializers.Serializer):
    title = serializers.CharField(required=False, allow_blank=True, max_length=120)


class MessageSerializer(serializers.Serializer):
    text = serializers.CharField(required=True, allow_blank=False, max_length=2000)
    session_id = serializers.IntegerField(required=False, allow_null=True, min_value=1)


class ConfirmSerializer(serializers.Serializer):
    token = serializers.UUIDField(required=True)


class SpeechSerializer(serializers.Serializer):
    message_id = serializers.IntegerField(required=True, min_value=1)
