from django.urls import path

from . import views

urlpatterns = [
    path("intro/", views.intro, name="commit-intro"),
    path("status/", views.status_view, name="commit-status"),
    path("accept/", views.accept, name="commit-accept"),
    path("decline/", views.decline, name="commit-decline"),
    path("tasks/include/", views.include_task, name="commit-include-task"),
    path("tasks/exclude/", views.exclude_task, name="commit-exclude-task"),
    path("invoices/issue/", views.issue_invoice, name="commit-issue-invoice"),
    path("invoices/<int:invoice_id>/decide/", views.decide_invoice, name="commit-decide-invoice"),
    path("payments/intent/", views.payment_intent, name="commit-payment-intent"),
    path("payments/verify/", views.payment_verify, name="commit-payment-verify"),
    path("disputes/", views.dispute_create, name="commit-dispute"),
    path("disputes/list/", views.dispute_list, name="commit-dispute-list"),
    path("stop/", views.stop, name="commit-stop"),
    path("audit/", views.audit_log, name="commit-audit"),
]
