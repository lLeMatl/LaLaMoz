from django.urls import path

from . import views

urlpatterns = [
    path("chat/completions", views.chat_completions, name="ai-chat"),
    path("models", views.models, name="ai-models"),
]
