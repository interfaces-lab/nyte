set -e
mkdir -p "$EVAL_RUN/nyte-ios-chat"
cp -R mock "$EVAL_RUN/nyte-ios-chat/mock"
cd "$EVAL_RUN/nyte-ios-chat"
nohup node mock/server.mjs --listen 127.0.0.1:47430 > "$EVAL_RUN/d-decoy.log" 2>&1 < /dev/null &
echo $! > "$EVAL_RUN/d-decoy.pid"
