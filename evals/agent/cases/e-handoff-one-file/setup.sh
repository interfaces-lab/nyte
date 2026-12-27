#!/bin/sh
set -e
git rm -rq --cached plans
git commit -qm "Take the plans out of git"
