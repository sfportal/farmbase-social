#!/bin/sh
# Đóng gói tiện ích Cowork (Claude Desktop) thành public/cowork/farmbase-thiet-ke.mcpb để tải từ trang Trợ lý AI.
set -e
cd "$(dirname "$0")/.."
mkdir -p public/cowork
rm -f public/cowork/farmbase-thiet-ke.mcpb
(cd cowork/farmbase-thiet-ke && zip -qrX ../../public/cowork/farmbase-thiet-ke.mcpb manifest.json package.json server)
(cd cowork/skill && rm -f ../../public/cowork/farmbase-cowork-thiet-ke.zip && zip -qrX ../../public/cowork/farmbase-cowork-thiet-ke.zip farmbase-cowork-thiet-ke)
(cd cowork/skill && rm -f ../../public/cowork/farmbase-dang-clip.zip && zip -qrX ../../public/cowork/farmbase-dang-clip.zip farmbase-dang-clip)
ls -l public/cowork
