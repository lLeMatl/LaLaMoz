"""اعتبارسنجی ورودی‌ها: کلاینت فقط شناسه/تصمیم می‌فرستد؛ هیچ مبلغی از او پذیرفته نمی‌شود."""
from rest_framework import serializers


class AcceptCommitmentSerializer(serializers.Serializer):
    consent_sha256 = serializers.RegexField(r"^[a-f0-9]{64}$")
    client_request_id = serializers.CharField(max_length=64, required=False, allow_blank=True)


class IncludeTaskSerializer(serializers.Serializer):
    quest_client_id = serializers.CharField(max_length=64)
    title = serializers.CharField(max_length=500, required=False, allow_blank=True)
    due_date = serializers.DateField(required=False, allow_null=True)


class DecisionSerializer(serializers.Serializer):
    decision = serializers.ChoiceField(choices=["accepted", "rejected"])


class PaymentIntentSerializer(serializers.Serializer):
    invoice_id = serializers.IntegerField(min_value=1)
    idempotency_key = serializers.CharField(max_length=80)


class PaymentVerifySerializer(serializers.Serializer):
    payment_id = serializers.IntegerField(min_value=1)


class DisputeSerializer(serializers.Serializer):
    invoice_id = serializers.IntegerField(min_value=1)
    amount = serializers.IntegerField(min_value=0)
    reason = serializers.CharField(max_length=2000, allow_blank=True, required=False)
