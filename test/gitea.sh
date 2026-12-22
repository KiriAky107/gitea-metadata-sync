#!/usr/bin/env bash
set -euo pipefail
docker run --detach --name fixture -p 127.0.0.1:3000:3000 \
  -e GITEA__security__INSTALL_LOCK=true -e GITEA__database__DB_TYPE=sqlite3 \
  -e GITEA__server__OFFLINE_MODE=true docker.gitea.com/gitea:1.27.2@sha256:d20286ca2b2e170fdf628e7231b8a31a3220ade39ff462b55041d43d1fc757dd
api=http://127.0.0.1:3000/api/v1
curl -fsS --retry 30 --retry-delay 2 --retry-all-errors "$api/version"
admin() { docker exec -u git fixture gitea admin user "$@"; }
admin create --username testowner --password "$(openssl rand -hex 24)" \
  --email testowner@example.org --must-change-password=false
token=$(admin generate-access-token --username testowner --token-name sync --scopes all --raw)
echo "::add-mask::$token"
for name in fixture smoke; do
  curl --fail-with-body -sS -o /dev/null -H "Authorization: token $token" \
    -H 'Content-Type: application/json' -d "{\"name\":\"$name\",\"private\":true}" "$api/user/repos"
done
echo "token=$token" >> "$GITHUB_OUTPUT"
