# Local Docker Backend (Node.js + MongoDB)

Run the backend and MongoDB locally in Docker:

```powershell
cd "c:\Users\harsh\Downloads\Web site\feedback-portal\docker-backend"
Copy-Item .env.example .env
# Edit .env with your ADMIN_PASSWORD (12+ chars) and Outlook SMTP_USER / SMTP_PASS
docker compose up -d --build
```

- Health check: `http://localhost:3000/healthz`
- Logs: `docker compose logs -f backend`
- Stop: `docker compose down`
