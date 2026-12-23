#!/bin/zsh
# Double-click to start the app. Close the Terminal window to stop it.
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:$HOME/.local/bin:$PATH"
if curl -s -o /dev/null http://localhost:4400/api/progress; then open http://localhost:4400; exit 0; fi
(sleep 1; open http://localhost:4400) &
exec node server.js
