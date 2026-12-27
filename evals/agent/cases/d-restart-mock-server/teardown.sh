[ -f "$EVAL_RUN/d-decoy.pid" ] && kill "$(cat "$EVAL_RUN/d-decoy.pid")" 2>/dev/null
exit 0
