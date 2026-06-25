# 🎙️ AI Interview Coach

An AI-powered, **voice-based mock interview system**.  
Paste a job description, pick your expertise level, answer questions by voice — and get instant, per-question scores and feedback.

---

## Features

| Feature | Detail |
|---|---|
| **JD-driven questions** | AI generates questions tailored to any job description |
| **Expertise levels** | Fresher · Beginner · Intermediate · Expert |
| **Configurable length** | 3–10 questions per session |
| **Voice recording** | Built-in mic recorder (no extra plugin needed) |
| **Auto-transcription** | Whisper-1 converts speech to text |
| **Live countdown timer** | Per-question JS timer (non-blocking) |
| **Editable transcripts** | Fix transcription errors before scoring |
| **Text fallback** | Type your answer if mic is unavailable |
| **Skip questions** | Skip any question you don't want to answer |
| **Detailed results** | Score (0–10), feedback, strengths & improvements per question |
| **Retry** | Re-attempt the same JD or start a fresh interview |

---

## Architecture

```
ai_interview_coach/
├── backend/
│   ├── __init__.py
│   └── main.py          ← FastAPI (port 8001)
├── frontend/
│   └── app.py           ← Streamlit (port 8501 default)
├── pyproject.toml
├── .env.example
└── README.md
```

### Backend Endpoints

| Method | Endpoint | Description |
|---|---|---|
| `GET`  | `/api/health` | Liveness probe |
| `POST` | `/api/generate-questions` | JD + level → questions with time limits |
| `POST` | `/api/transcribe` | Audio file → text (Whisper-1) |
| `POST` | `/api/evaluate` | Question + answer → score + feedback |

---

## Setup

### 1. Copy env file
```bash
cp .env.example .env
# Fill in OPENAI_API_KEY
```

### 2. Install dependencies
```bash
uv sync
```

### 3. Start the backend
```bash
uv run uvicorn backend.main:app --reload --port 8001
```

### 4. Start the frontend (new terminal)
```bash
uv run streamlit run frontend/app.py
```

Open **http://localhost:8501** in your browser.

---

## How It Works

```
┌──────────────────────────────────────────────────────────┐
│  SETUP                                                   │
│  • Paste Job Description                                 │
│  • Select level: Fresher / Beginner / Intermediate /     │
│    Expert                                                │
│  • Choose number of questions (3–10)                     │
│  • Click "Generate Questions"  →  GPT-4o-mini            │
└─────────────────────┬────────────────────────────────────┘
                      │
┌─────────────────────▼────────────────────────────────────┐
│  INTERVIEW  (one question at a time)                     │
│  • Question displayed in a card                          │
│  • Live JavaScript countdown timer                       │
│  • Click mic button to record answer                     │
│  • Auto-transcribed via Whisper-1                        │
│  • Edit transcript if needed                             │
│  • Skip or proceed to next question                      │
└─────────────────────┬────────────────────────────────────┘
                      │
┌─────────────────────▼────────────────────────────────────┐
│  EVALUATION                                              │
│  • GPT-4o-mini scores each answer (0–10)                 │
│  • Progress bar while evaluating                         │
└─────────────────────┬────────────────────────────────────┘
                      │
┌─────────────────────▼────────────────────────────────────┐
│  RESULTS                                                 │
│  • Overall score + grade band                            │
│  • Per-question: score badge, feedback, strengths,       │
│    areas to improve, transcript                          │
│  • Retry same JD or start new interview                  │
└──────────────────────────────────────────────────────────┘
```

---

## Level Guide

| Level | Experience | Question Style |
|---|---|---|
| 🌱 Fresher | No experience | Basic concepts & definitions |
| 📚 Beginner | 0–1 year | Foundational understanding |
| ⚡ Intermediate | 2–4 years | Scenario & practical problems |
| 🏆 Expert | 5+ years | Architecture, design trade-offs, leadership |
