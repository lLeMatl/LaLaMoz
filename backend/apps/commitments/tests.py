"""تست واقعی سیستم تعهد روزانه — نگاشت مستقیم به ۱۸ سناریوی مأموریت.

شماره‌گذاری مطابق بخش ۳۸ مأموریت است. هر تست یک ادعای مشخص را با فراخوانی واقعی
API/سرویس می‌سنجد، نه با mock کردن منطق.
"""
from __future__ import annotations

import datetime as dt
import json

from django.test import TestCase
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.appstate.models import AppState

from . import services
from .models import Commitment, DailyInvoice, Dispute, Payment


def iso_today() -> str:
    return timezone.localdate().isoformat()


def iso_future(days: int = 3) -> str:
    return (timezone.localdate() + dt.timedelta(days=days)).isoformat()


def iso_past(days: int = 1) -> str:
    return (timezone.localdate() - dt.timedelta(days=days)).isoformat()


class CommitmentBase(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="آرمان", password="Secret-pass-9")
        self.other = User.objects.create_user(username="کاربر-دوم", password="Secret-pass-9")
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    # helpers -------------------------------------------------------------
    def set_quests(self, quests, user=None):
        target = user or self.user
        state, _ = AppState.objects.get_or_create(user=target)
        state.data = {**(state.data or {}), "quests": quests}
        state.revision = (state.revision or 0) + 1
        state.save()

    def quest(self, qid, status="todo", due=None, title="فعالیت"):
        payload = {"id": qid, "title": title, "status": status}
        if due:
            payload["due"] = due
        return payload

    def accept(self, consent=None):
        rule = services.active_rule()
        fingerprint = consent or services.consent_fingerprint(rule)
        return self.client.post(reverse("commit-accept"),
                                {"consent_sha256": fingerprint, "client_request_id": "req-1"},
                                format="json")

    def accept_and_include(self, quests):
        self.set_quests(quests)
        response = self.accept()
        assert response.status_code == 201, response.content
        for quest in quests:
            self.client.post(reverse("commit-include-task"),
                             {"quest_client_id": quest["id"]}, format="json")
        return Commitment.objects.get(user=self.user, status="active")

    def issue(self):
        return self.client.post(reverse("commit-issue-invoice"), {}, format="json")


class IntroAndConsentTests(CommitmentBase):
    def test_intro_text_and_prices_match_mission(self):
        response = self.client.get(reverse("commit-intro"))
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["per_task_amount"], 10_000)
        self.assertEqual(body["daily_cap"], 50_000)
        self.assertIn("به قولی که به خودت دادی پایبند بمون", body["title"])
        self.assertIn("جریمه رو قبول می‌کنم", json.dumps(body["options"], ensure_ascii=False))

    def test_accept_requires_exact_consent_fingerprint(self):
        response = self.accept(consent="0" * 64)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["code"], "consent_mismatch")
        self.assertFalse(Commitment.objects.filter(user=self.user).exists())

    def test_second_active_commitment_is_rejected(self):
        self.assertEqual(self.accept().status_code, 201)
        second = self.accept()
        self.assertEqual(second.status_code, 409)
        self.assertEqual(second.json()["code"], "already_active")

    def test_accept_does_not_create_any_debt(self):
        self.assertEqual(self.accept().status_code, 201)
        self.assertEqual(DailyInvoice.objects.count(), 0)
        self.assertEqual(Payment.objects.count(), 0)


class PenaltyMathTests(CommitmentBase):
    def test_daily_cap_curve(self):
        rule = services.active_rule()
        self.assertEqual([services.calculate_amount(n, rule) for n in range(0, 8)],
                         [0, 10_000, 20_000, 30_000, 40_000, 50_000, 50_000, 50_000])

    def test_five_missed_tasks_hit_cap(self):
        quests = [self.quest(f"q{i}", due=iso_past()) for i in range(1, 7)]
        commitment = self.accept_and_include(quests)
        invoice = services.issue_daily_invoice(commitment, quests, request=None)
        self.assertEqual(invoice.missed_count, 6)
        self.assertEqual(invoice.amount, 50_000)
        self.assertEqual(invoice.items.count(), 6)

    def test_completed_cancelled_and_future_tasks_are_exempt(self):
        quests = [
            self.quest("done", status="done", due=iso_past()),
            self.quest("cancelled", status="canceled", due=iso_past()),
            self.quest("future", due=iso_future()),
            self.quest("missed", due=iso_past()),
        ]
        commitment = self.accept_and_include(quests)
        invoice = services.issue_daily_invoice(commitment, quests)
        self.assertEqual(invoice.missed_count, 1)
        self.assertEqual(invoice.amount, 10_000)
        self.assertEqual([item.quest_client_id for item in invoice.items.all()], ["missed"])

    def test_task_without_due_is_not_penalised(self):
        quests = [self.quest("no-due")]
        commitment = self.accept_and_include(quests)
        invoice = services.issue_daily_invoice(commitment, quests)
        self.assertEqual(invoice.amount, 0)


class IdempotencyTests(CommitmentBase):
    def test_invoice_is_issued_once_per_day(self):
        quests = [self.quest("q1", due=iso_past())]
        self.accept_and_include(quests)
        first = self.issue()
        second = self.issue()
        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 200)
        self.assertEqual(DailyInvoice.objects.filter(user=self.user).count(), 1)
        self.assertEqual(first.json()["id"], second.json()["id"])

    def test_double_decision_is_conflict(self):
        quests = [self.quest("q1", due=iso_past())]
        self.accept_and_include(quests)
        invoice_id = self.issue().json()["id"]
        first = self.client.post(reverse("commit-decide-invoice", args=[invoice_id]),
                                 {"decision": "accepted"}, format="json")
        second = self.client.post(reverse("commit-decide-invoice", args=[invoice_id]),
                                  {"decision": "rejected"}, format="json")
        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 409)
        invoice = DailyInvoice.objects.get(pk=invoice_id)
        self.assertEqual(invoice.decision, "accepted")

    def test_payment_intent_is_idempotent(self):
        quests = [self.quest("q1", due=iso_past())]
        self.accept_and_include(quests)
        invoice_id = self.issue().json()["id"]
        self.client.post(reverse("commit-decide-invoice", args=[invoice_id]),
                         {"decision": "accepted"}, format="json")
        payload = {"invoice_id": invoice_id, "idempotency_key": "key-123"}
        first = self.client.post(reverse("commit-payment-intent"), payload, format="json")
        second = self.client.post(reverse("commit-payment-intent"), payload, format="json")
        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 200)
        self.assertEqual(Payment.objects.count(), 1)
        self.assertTrue(second.json()["reused"])
        self.assertEqual(first.json()["amount_rial"], first.json()["amount"] * 10)


class RefusalTests(CommitmentBase):
    def test_decline_creates_no_debt_and_keeps_platform_open(self):
        response = self.client.post(reverse("commit-decline"), {}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["debt_created"])
        self.assertEqual(DailyInvoice.objects.count(), 0)
        self.assertEqual(Payment.objects.count(), 0)
        # پلتفرم باز است: API وضعیت اپ همچنان ۲۰۰ می‌دهد
        self.assertEqual(self.client.get(reverse("state-get")).status_code, 200)

    def test_rejecting_invoice_keeps_amount_out_of_payable(self):
        quests = [self.quest("q1", due=iso_past())]
        self.accept_and_include(quests)
        invoice_id = self.issue().json()["id"]
        self.client.post(reverse("commit-decide-invoice", args=[invoice_id]),
                         {"decision": "rejected"}, format="json")
        invoice = DailyInvoice.objects.get(pk=invoice_id)
        self.assertEqual(services.payable_amount(invoice), 0)
        blocked = self.client.post(reverse("commit-payment-intent"),
                                   {"invoice_id": invoice_id, "idempotency_key": "k"}, format="json")
        self.assertEqual(blocked.status_code, 409)

    def test_pending_invoice_is_not_debt_until_accepted(self):
        quests = [self.quest("q1", due=iso_past())]
        self.accept_and_include(quests)
        invoice_id = self.issue().json()["id"]
        invoice = DailyInvoice.objects.get(pk=invoice_id)
        self.assertEqual(invoice.decision, "pending")
        self.assertEqual(services.payable_amount(invoice), 0)


class SecurityTests(CommitmentBase):
    def test_client_cannot_inject_amount(self):
        quests = [self.quest("q1", due=iso_past())]
        self.accept_and_include(quests)
        response = self.client.post(reverse("commit-issue-invoice"),
                                    {"amount": 1, "missed_count": 0}, format="json")
        self.assertEqual(response.json()["amount"], 10_000)

    def test_other_users_resources_are_invisible(self):
        quests = [self.quest("q1", due=iso_past())]
        self.accept_and_include(quests)
        invoice_id = self.issue().json()["id"]
        stranger = APIClient()
        stranger.force_authenticate(self.other)
        decide = stranger.post(reverse("commit-decide-invoice", args=[invoice_id]),
                               {"decision": "accepted"}, format="json")
        issue = stranger.post(reverse("commit-issue-invoice"), {}, format="json")
        self.assertEqual(decide.status_code, 404)
        self.assertEqual(issue.status_code, 409)  # تعهد فعال برای خودش ندارد
        self.assertEqual(DailyInvoice.objects.filter(user=self.other).count(), 0)

    def test_anonymous_is_rejected(self):
        anon = APIClient()
        self.assertIn(anon.get(reverse("commit-intro")).status_code, (401, 403))

    def test_include_task_requires_quest_owned_by_user(self):
        self.accept()
        response = self.client.post(reverse("commit-include-task"),
                                    {"quest_client_id": "ghost"}, format="json")
        self.assertEqual(response.status_code, 404)


class LifecycleTests(CommitmentBase):
    def test_stop_commitment_keeps_history(self):
        quests = [self.quest("q1", due=iso_past())]
        self.accept_and_include(quests)
        invoice_id = self.issue().json()["id"]
        stopped = self.client.post(reverse("commit-stop"), {}, format="json")
        self.assertEqual(stopped.status_code, 200)
        self.assertEqual(DailyInvoice.objects.filter(pk=invoice_id).count(), 1)
        self.assertFalse(Commitment.objects.filter(user=self.user, status="active").exists())
        # تعهد جدید بعد از توقف مجاز است
        self.assertEqual(self.accept().status_code, 201)

    def test_dispute_reduces_payable_and_is_audited(self):
        quests = [self.quest("q1", due=iso_past()), self.quest("q2", due=iso_past())]
        self.accept_and_include(quests)
        invoice_id = self.issue().json()["id"]
        self.client.post(reverse("commit-decide-invoice", args=[invoice_id]),
                         {"decision": "accepted"}, format="json")
        dispute = self.client.post(reverse("commit-dispute"),
                                   {"invoice_id": invoice_id, "amount": 10_000,
                                    "reason": "اشتباه در وضعیت فعالیت"}, format="json")
        self.assertEqual(dispute.status_code, 201)
        self.assertEqual(dispute.json()["payable"], 10_000)
        audit = self.client.get(reverse("commit-audit")).json()["results"]
        self.assertIn("dispute_opened", [row["action"] for row in audit])
        self.assertIn("invoice_accepted", [row["action"] for row in audit])

    def test_dispute_on_pending_invoice_is_blocked(self):
        quests = [self.quest("q1", due=iso_past())]
        self.accept_and_include(quests)
        invoice_id = self.issue().json()["id"]
        response = self.client.post(reverse("commit-dispute"),
                                    {"invoice_id": invoice_id, "amount": 10_000,
                                     "reason": "بررسی وضعیت"}, format="json")
        self.assertEqual(response.status_code, 409)

    def test_changed_quest_status_after_issue_does_not_rewrite_invoice(self):
        quests = [self.quest("q1", due=iso_past())]
        self.accept_and_include(quests)
        invoice_id = self.issue().json()["id"]
        self.set_quests([self.quest("q1", status="done", due=iso_past())])
        again = self.issue()
        self.assertEqual(again.json()["id"], invoice_id)
        self.assertEqual(again.json()["amount"], 10_000)

    def test_removed_quest_is_excluded_from_new_day_invoice(self):
        quests = [self.quest("q1", due=iso_past())]
        commitment = self.accept_and_include(quests)
        first = self.issue().json()
        self.set_quests([])  # کاربر فعالیت را حذف کرد
        tomorrow = timezone.localdate() + dt.timedelta(days=1)
        invoice = services.issue_daily_invoice(commitment, [], day=tomorrow)
        self.assertEqual(invoice.amount, 0)
        self.assertEqual(DailyInvoice.objects.filter(pk=first["id"]).count(), 1)  # سابقه پاک نشد


class MissionExtensionTests(CommitmentBase):
    """پسافزون مأموریت: حذف فعالیت، تأیید سروری پرداخت، لیست اعتراض، وضعیت زنده."""

    def test_exclude_task_keeps_past_invoices_and_drops_future(self):
        quests = [self.quest("q1", due=iso_past()), self.quest("q2", due=iso_past())]
        self.accept_and_include(quests)
        invoice_id = self.issue().json()["id"]
        self.client.post(reverse("commit-decide-invoice", args=[invoice_id]),
                         {"decision": "accepted"}, format="json")
        before_items = DailyInvoice.objects.get(pk=invoice_id).items.count()
        response = self.client.post(reverse("commit-exclude-task"),
                                    {"quest_client_id": "q1"}, format="json")
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["included"])
        # صورتحساب قبی و ردیف‌هایش دست‌نخورده می‌ماند (حذف فعالیت ≠ حذف بدهی)
        invoice = DailyInvoice.objects.get(pk=invoice_id)
        self.assertEqual(invoice.items.count(), before_items)
        self.assertEqual(services.payable_amount(invoice), invoice.amount)
        # روز بعد فقط q2 مشمول محاسبه است
        tomorrow = timezone.localdate() + dt.timedelta(days=1)
        new_invoice = services.issue_daily_invoice(
            Commitment.objects.get(user=self.user, status="active"), quests, day=tomorrow)
        self.assertEqual(new_invoice.missed_count, 1)

    def test_payment_verify_sandbox_is_idempotent_and_scoped(self):
        quests = [self.quest("q1", due=iso_past())]
        self.accept_and_include(quests)
        invoice_id = self.issue().json()["id"]
        self.client.post(reverse("commit-decide-invoice", args=[invoice_id]),
                         {"decision": "accepted"}, format="json")
        intent = self.client.post(reverse("commit-payment-intent"),
                                  {"invoice_id": invoice_id, "idempotency_key": "vk-1"},
                                  format="json").json()
        first = self.client.post(reverse("commit-payment-verify"),
                                 {"payment_id": intent["payment_id"]}, format="json")
        self.assertEqual(first.status_code, 200, first.content)
        self.assertEqual(first.json()["state"], "paid")
        second = self.client.post(reverse("commit-payment-verify"),
                                  {"payment_id": intent["payment_id"]}, format="json")
        self.assertEqual(second.status_code, 200)
        self.assertEqual(second.json()["state"], "paid")
        stranger = APIClient()
        stranger.force_authenticate(self.other)
        foreign = stranger.post(reverse("commit-payment-verify"),
                                {"payment_id": intent["payment_id"]}, format="json")
        self.assertEqual(foreign.status_code, 404)

    def test_payment_verify_without_sandbox_refuses_honestly(self):
        from django.test import override_settings

        quests = [self.quest("q1", due=iso_past())]
        self.accept_and_include(quests)
        invoice_id = self.issue().json()["id"]
        self.client.post(reverse("commit-decide-invoice", args=[invoice_id]),
                         {"decision": "accepted"}, format="json")
        intent = self.client.post(reverse("commit-payment-intent"),
                                  {"invoice_id": invoice_id, "idempotency_key": "vk-2"},
                                  format="json").json()
        with override_settings(COMMITMENT_SANDBOX_PAY=False):
            response = self.client.post(reverse("commit-payment-verify"),
                                        {"payment_id": intent["payment_id"]}, format="json")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["code"], "gateway_not_configured")
        payment = Payment.objects.get(pk=intent["payment_id"])
        self.assertNotEqual(payment.state, "paid")

    def test_dispute_list_is_scoped_to_user(self):
        quests = [self.quest("q1", due=iso_past())]
        self.accept_and_include(quests)
        invoice_id = self.issue().json()["id"]
        self.client.post(reverse("commit-decide-invoice", args=[invoice_id]),
                         {"decision": "accepted"}, format="json")
        self.client.post(reverse("commit-dispute"),
                         {"invoice_id": invoice_id, "amount": 10000, "reason": "انجام شده"},
                         format="json")
        mine = self.client.get(reverse("commit-dispute-list")).json()["results"]
        self.assertEqual(len(mine), 1)
        stranger = APIClient()
        stranger.force_authenticate(self.other)
        theirs = stranger.get(reverse("commit-dispute-list")).json()["results"]
        self.assertEqual(theirs, [])

    def test_status_reports_live_task_statuses_and_payments(self):
        quests = [self.quest("q1", due=iso_past(), status="done"),
                  self.quest("q2", due=iso_past())]
        self.accept_and_include(quests)
        payload = self.client.get(reverse("commit-status")).json()
        statuses = {t["quest_client_id"]: t["status"]
                    for t in payload["commitment"]["tasks"]}
        self.assertEqual(statuses, {"q1": "done", "q2": "todo"})
        self.assertEqual(payload["commitment"]["counts"],
                         {"committed": 2, "done": 1, "remaining": 1})
        self.assertEqual(payload["payments"], [])
