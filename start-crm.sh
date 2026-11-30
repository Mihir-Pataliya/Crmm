#!/bin/bash

echo "🚀 Starting CRM Backend..."
osascript -e 'tell application "Terminal" to do script "cd \"/Users/ankur/Desktop/project-crm-main\" && npm run dev:server"'

sleep 3

echo "🌐 Starting CRM Frontend..."
osascript -e 'tell application "Terminal" to do script "cd \"/Users/ankur/Desktop/project-crm-main\" && npm run dev"'

sleep 5

echo "🔗 Starting ngrok..."
osascript -e 'tell application "Terminal" to do script "ngrok http 3001"'

echo "✅ Done. Backend, Frontend and ngrok are starting..."
