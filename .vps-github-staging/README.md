# Staged from the VPS (project CI/CD)

These files are the project's own GitHub configuration, pulled from the server.
`GITHUB_TOKEN` inside Actions is not allowed to create files under
`.github/workflows/`, so they land here first.

A maintainer (or the Arena agent) promotes them with:

```bash
cp -r .vps-github-staging/. .github/ && rm -rf .vps-github-staging
```
