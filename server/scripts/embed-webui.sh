#!/bin/sh
set -eu

script_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
server_dir=$(CDPATH='' cd -- "${script_dir}/.." && pwd)
repo_dir=$(CDPATH='' cd -- "${server_dir}/.." && pwd)

src="${repo_dir}/apps/desktop/out/renderer"
dst="${server_dir}/internal/webui/dist"

mkdir -p "${dst}"

for entry in "${dst}"/* "${dst}"/.[!.]* "${dst}"/..?*; do
  if [ -e "${entry}" ] || [ -L "${entry}" ]; then
    base=$(basename -- "${entry}")
    if [ "${base}" != ".gitkeep" ]; then
      rm -rf -- "${entry}"
    fi
  fi
done

if [ -f "${src}/index.html" ]; then
  cp -R "${src}/." "${dst}/"
fi

if [ ! -f "${dst}/.gitkeep" ]; then
  : > "${dst}/.gitkeep"
fi
