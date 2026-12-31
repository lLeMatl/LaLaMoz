"""Small HTTPS-only urllib helper for GitHub API calls.

The callers validate repository names separately.  This module also rejects
embedded credentials and disables redirects so an API response cannot redirect
an Authorization header to another scheme or host.
"""
from __future__ import annotations

import ssl
import urllib.request
from urllib.parse import parse_qsl, urlparse


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def open_https(request: urllib.request.Request, *, timeout: float):
    """Open *request* only over verified HTTPS, without following redirects."""
    parsed = urlparse(request.full_url)
    if (
        parsed.scheme.lower() != "https"
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.fragment
    ):
        raise ValueError("GitHub API URL must be HTTPS without credentials or fragment")
    allowed_query = {"state", "labels", "per_page", "page", "since", "until", "sort", "direction"}
    if any(key not in allowed_query for key, _value in parse_qsl(parsed.query, keep_blank_values=True)):
        raise ValueError("GitHub API query contains a non-allowlisted field")
    opener = urllib.request.build_opener(
        urllib.request.HTTPSHandler(context=ssl.create_default_context()),
        _NoRedirect(),
    )
    return opener.open(request, timeout=timeout)
