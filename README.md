# CampusIQ — AI-Powered Smart Campus Management Platform

**Institution:** Madras Institute of Technology (MIT), Anna University

## Supported Departments
1. Information Technology (`IT`)
2. Computer Technology (`CT`)
3. Electronics and Communication Engineering (`ECE`)
4. Production Technology (`Prod Tech`)
5. Aeronautical Engineering (`Aero Tech`)
6. Rubber and Plastics Technology (`RPT`)

## Tech Stack
- **Frontend:** React.js, Vite, Tailwind CSS, Recharts, React Router, Axios, Lucide React, Framer Motion, Zustand, Socket.IO Client, html5-qrcode
- **Backend:** Node.js, Express.js, MongoDB, Mongoose, Socket.IO, JWT, bcrypt, Multer, express-validator, Helmet, qrcode, Cloudinary

## Windows PowerShell Setup Commands

### 1. Backend Setup
```powershell
cd c:\newfolder\Hackathon\backend
Copy-Item .env.example .env
npm install
npm run seed
npm run dev
```

### 2. Frontend Setup
```powershell
cd c:\newfolder\Hackathon\frontend
npm install
npm run dev
```

### 3. Run Backend Tests
```powershell
cd c:\newfolder\Hackathon\backend
npm test
```

## Part 2 Setup

### Frontend environment
Create `frontend/.env` if custom endpoints are needed:

```env
VITE_API_URL=http://localhost:5000/api
VITE_SOCKET_URL=http://localhost:5000
```

### Express environment
`backend/.env` includes:

```env
AI_SERVICE_URL=http://127.0.0.1:8000
AI_INTERNAL_SECRET=replace_with_internal_ai_secret
```
Use the same `AI_INTERNAL_SECRET` in `ai-service/.env`.

### Groq setup
1. Create a Groq API key.
2. Copy `ai-service/.env.example` to `ai-service/.env`.
3. Set `GROQ_API_KEY`.
4. Set `GROQ_TEXT_MODEL` and `GROQ_VISION_MODEL`.
5. Verify each model against the configured Groq account. The service rejects unavailable model IDs and vision requests do not send images to a text-only model.

For this configured Groq account, `openai/gpt-oss-20b` is verified and used for text responses.
No vision-capable model is currently available to this account, so vision requests return a clear configuration error instead of sending images to a text-only model.

### Python AI setup
```powershell
cd c:\Users\aishw\Downloads\Hack-main\Hack-main\ai-service
py -m venv .venv
.\.venv\Scripts\Activate.ps1
py -m pip install --upgrade pip
py -m pip install -r requirements.txt
Copy-Item .env.example .env
uvicorn app:app --host 127.0.0.1 --port 8000 --reload
```

### Windows startup commands
```powershell
# Terminal 1: MongoDB
mongod

# Terminal 2: Express
cd c:\Users\aishw\Downloads\Hack-main\Hack-main\backend
npm install
npm run seed
npm run dev

# Terminal 3: FastAPI
cd c:\Users\aishw\Downloads\Hack-main\Hack-main\ai-service
.\.venv\Scripts\Activate.ps1
uvicorn app:app --host 127.0.0.1 --port 8000 --reload

# Terminal 4: React
cd c:\Users\aishw\Downloads\Hack-main\Hack-main\frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

### Implemented Part 2 surfaces
- `/digital-twin`: interactive Three.js building, floor selection, classroom availability, 2D fallback and live Socket.IO updates.
- `/admin/command-center`: role-protected Groq/LangGraph command center.
- `/report-issue`: Cloudinary-backed photo workflow with vision suggestions and human confirmation.
- Maintenance restriction and authorized safety-clearance APIs.

### Main API additions
- `POST /api/ai/command` — admin command center grounded in Express/MongoDB context.
- `POST /api/ai/vision` — authenticated image upload and vision analysis.
- `POST /api/ai/predictive-maintenance` — predictive maintenance estimate with insufficient-data safeguards.
- `POST /api/ai/monitor` — admin campus monitoring endpoint.
- `PATCH /api/maintenance/:id/restrict` — admin room restriction.
- `PATCH /api/maintenance/:id/clear-safety` — admin human safety clearance requiring an inspection note.

### Agent workflows
- `POST /api/ai/booking-intent` extracts a booking request and returns real backend availability options; no booking is created until the user confirms.
- `PATCH /api/bookings/:id/approve` and `PATCH /api/bookings/:id/reject` provide administrator approval for faculty/student requests.
- `GET /api/ai/maintenance-summary` summarizes open, overdue, repeated-category, and work-order state.
- `POST /api/ai/safety-review` provides deterministic and LLM-assisted hazard triage; room restriction and clearance remain administrator-controlled.
- `POST /api/ai/staff-recommendations` ranks maintenance staff by specialization, location, availability, and workload.
- `POST /api/ai/staff-approval` creates an approved work-order assignment and audit record.
- Campus monitoring runs at startup and every 15 minutes, plus emits a 24-hour daily operations summary to authenticated administrators.

### Department and building digital twin
- Admins create buildings and floors under **Buildings & Floors**, then register rooms under **Classrooms**. Room creation only offers floors belonging to the selected building.
- The digital twin department filter includes buildings linked directly to the department or containing its classrooms.
- Floors and room tiles are loaded from MongoDB, and newly created floors/classrooms refresh connected twin sessions through Socket.IO.
- Selecting a classroom displays its selected-time booking status and room metadata. Booking details are redacted except for administrators and the booking owner; maintenance details are limited to administrators and assigned maintenance staff.
- Availability details API: `GET /api/classrooms/:id/availability?date=YYYY-MM-DD&startTime=HH:mm&endTime=HH:mm`.

### Testing
```powershell
cd c:\Users\aishw\Downloads\Hack-main\Hack-main\backend
npm test

cd c:\Users\aishw\Downloads\Hack-main\Hack-main\frontend
npm run build

cd c:\Users\aishw\Downloads\Hack-main\Hack-main\ai-service
py -m py_compile app.py
```
