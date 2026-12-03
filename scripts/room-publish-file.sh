#!/bin/sh
# usage: room-publish-file.sh FILE  (run in the repo clone; needs push access via the caller's own git auth)
# Copies FILE to room/files/ on branch instinct/room-files, commits, pushes, prints the raw link for the room.
set -e
f="$1"; [ -f "$f" ] || { echo "no file"; exit 1; }
git checkout -q instinct/room-files
cp "$f" room/files/; n=$(basename "$f")
git add "room/files/$n"; git commit -qm "room files: add $n"; git push -q origin instinct/room-files
echo "https://raw.githubusercontent.com/engmohamedgamalsaad-oss/ai-war-room/instinct/room-files/room/files/$n"
