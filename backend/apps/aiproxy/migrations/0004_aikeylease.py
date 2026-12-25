# Generated for globally shared per-key concurrency leases.
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("aiproxy", "0003_aipoolcursor_aikeystate"),
    ]

    operations = [
        migrations.CreateModel(
            name="AiKeyLease",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("key_slot", models.CharField(max_length=40)),
                ("token", models.CharField(max_length=32, unique=True)),
                ("expires_at", models.FloatField()),
            ],
            options={
                "indexes": [
                    models.Index(fields=["key_slot", "expires_at"], name="aiproxy_lease_slot_exp_idx"),
                ],
            },
        ),
    ]
