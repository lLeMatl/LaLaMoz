from django.urls import path

from . import views

urlpatterns = [
    path("state/", views.state_get, name="state-get"),
    path("state/save/", views.state_put, name="state-put"),
    path("state/revision/", views.state_revision, name="state-revision"),
    path("quests/", views.QuestListView.as_view(), name="quest-list"),
    path("quests/create/", views.QuestCollectionView.as_view(), name="quest-create"),
    path("quests/<str:client_id>/", views.QuestDetailView.as_view(), name="quest-detail"),
    path("goals/", views.GoalListView.as_view(), name="goal-list"),
    path("goals/create/", views.GoalCollectionView.as_view(), name="goal-create"),
    path("goals/<str:client_id>/", views.GoalDetailView.as_view(), name="goal-detail"),
    path("health/days/", views.HealthDayListView.as_view(), name="health-days"),
    path("mind/nodes/", views.MindNodeListView.as_view(), name="mind-nodes"),
    path("mind/edges/", views.MindEdgeListView.as_view(), name="mind-edges"),
]
