from django.urls import path

from . import views

urlpatterns = [
    path("session/", views.session_create, name="arman-session"),
    path("message/", views.message, name="arman-message"),
    path("audio/", views.audio, name="arman-audio"),
    path("confirm/", views.confirm, name="arman-confirm"),
    path("cancel/", views.cancel, name="arman-cancel"),
    path("history/", views.history, name="arman-history"),
    path("status/", views.service_status, name="arman-status"),
    path("speech/", views.speech_view, name="arman-speech"),
]
