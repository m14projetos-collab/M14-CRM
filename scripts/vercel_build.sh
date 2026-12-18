#!/bin/sh
# Monta a pasta publicada na Vercel com os MESMOS arquivos do deploy do GitHub Pages
# (.github/workflows/deploy.yml). Testes, docs e AGENTS.md não vão para o site.
set -e
rm -rf _site
mkdir -p _site
cp -r index.html captura.html agendar.html manifest.webmanifest sw.js css js icons supabase scripts _site/
rm -rf _site/scripts/__pycache__ _site/scripts/vercel_build.sh
echo "Site montado em _site/"
