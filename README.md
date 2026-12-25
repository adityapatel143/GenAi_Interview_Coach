# 🎙️ AI Interview Coach

Practise interviews out loud. Paste a job description, answer by voice or keyboard, and see what
you covered, what you missed and how you came across. Then try the same question again.

## Quick start

You need [uv](https://docs.astral.sh/uv/) and Python 3.11+. The commands are the same on macOS, Windows and Linux.

```bash
uv sync
```

```bash
uv run uvicorn backend.main:app --port 8001
```

Open **http://localhost:8001**. That is the whole app.

### Choose the AI: OpenAI or a model on your computer

Set `LLM_PROVIDER` in `.env`, then restart the server.

| | `openai` (default) | `ollama` |
|---|---|---|
| Runs | On OpenAI's servers | On your computer, with [Ollama](https://ollama.com) |
| Cost | About $0.002 per interview | Free |
| Privacy | Answers and resume text go to OpenAI | Answers and resume text stay on your computer |
| Speed | Fast | Depends on the computer: 2-20 seconds per step on an M5 Mac |
| Quality | Better | Good, but more small mistakes |

For Ollama, install it, download a model once (3.4 GB), and set the provider:

```bash
ollama pull qwen3.5:4b
```

```
LLM_PROVIDER=ollama
OLLAMA_MODEL=qwen3.5:4b
```

- Models whose names end in **cloud** run on Ollama's servers, not on your computer. The app says so when one is chosen.
- AI comments on camera pictures need a model that can see, such as `qwen3.5:4b`.
- Live transcription comes from the browser either way, and Chrome sends that audio to Google. Browsers without it
  need OpenAI to transcribe, so with Ollama you type there.

### Two modes

| | Practice mode | AI coach |
|---|---|---|
| Needs | Nothing | `OPENAI_API_KEY` in `.env`, or Ollama |
| Questions | 45 built in, matched to the role and level | Written for your job description and background |
| Follow-ups | Prepared: probes for missing points, then one extra | React to what you said |
| Scoring | Rules: key points mentioned, length, linking words, fillers | The model judges the content |

Practice mode cannot tell whether a statement is *true*, only whether key ideas were mentioned.
To switch on the AI coach, copy the example file, add your key and restart:

```bash
cp .env.example .env
```

In the Windows Command Prompt, use `copy .env.example .env` instead.

## How the resume check stays honest

- The score is worked out by the server, not guessed: must-haves count double, partly shown counts half,
  and lines with unfilled `[blanks]` count for nothing. In AI mode the reading of each requirement can vary
  a little between runs.
- Suggested edits must quote text that is really in the resume. Numbers the resume does not contain become
  blanks, every addition has a blank to fill in, and rewrites that claim more are marked for checking.
- **Apply ready edits** skips anything with a blank or a new claim.

## Pages

| Page | What it is for |
|---|---|
| **Home** | What the AI does for a student, and one-click starts such as campus placement |
| **Practice** | Three steps: the job, the interview, your interviewer |
| **Resume** | Fit score and suggested edits for the job you paste in |
| **Progress** | Scores over time, weakest topics, past reports |

White, blue and gold by default, with a dark version behind the button at the top right.
Colours and spacing are set at the top of `frontend/web/styles.css`. Icons are from
[Lucide](https://lucide.dev) (ISC License).

## Features

- **Voice answers** with live transcription, a level meter and playback. Recording carries on through pauses.
- **Live delivery stats**: words, pace and filler words as you speak.
- **Timed like a real interview**: when time runs out, recording stops and your answer is sent for you,
  follow-ups included. Feedback comes in one report after the last question.
- **Pass** on any question or follow-up. A passed question scores zero; a passed follow-up costs nothing.
- **Submit and quit** at any point: everything answered so far is scored, including a recording in progress,
  and questions you did not reach are left out of the score.
- **Resume upload** (PDF, Word or text): the AI coach asks about your own projects.
- **Resume fit score** out of 100 for the job you paste in, with the requirements you show, the gaps and
  likely questions. Practise the gaps in one click.
- **Resume suggestions**: what to change, add or remove for this job. Edit each one, apply it with a button,
  undo it, then download a Word file and check your new score.
- **A conversational interviewer** who asks up to three follow-ups, and moves on once your answer is solid.
- Optional hints, and a friendly, neutral or tough interviewer (AI coach).
- **Marked-up feedback**: scores for content, depth, structure and clarity, a key-point checklist, your
  transcript with fillers and linking words highlighted, and an example answer.
- **Camera review** (off by default): watch your answers back, with how much you faced the screen, moments
  you looked away or left the picture, and notes on framing, light and posture. Optional AI comments.
- **Choose your interviewer**: named characters with their own voice, manner and accent, with a preview button,
  or no voice at all.
- **Try again** on any question and watch the score change.
- **Progress page**: score trend, weakest topics, and one click to practise them.
- **Resume** after closing the tab, download the report as a PDF, light and dark themes, works on phones.

Shortcuts: `R` records or stops, `Ctrl`/`Cmd` + `Enter` submits.

### Browser support and privacy

Live transcription uses the browser's speech recognition (Chrome, Edge, Safari). Chrome sends that audio
to Google. Elsewhere, recordings are transcribed by OpenAI if a key is set; otherwise you can type.
Interviewer voices come from your computer, so they are free and differ between macOS and Windows; only the
characters it has a voice for are shown. Voices named Google, and Microsoft's online voices in Edge, send the
question text to Google or Microsoft to be spoken.
In AI mode your answers, job description and resume text go to OpenAI; emails and most phone
numbers are removed from uploaded files first. Resume files are read in memory and never saved, but the extracted
text is remembered in your browser until you remove it. History is kept only in your
browser's local storage, and the Progress page can delete it.

## Camera

The camera records only while you record an answer. Face and shoulder position are measured inside the
browser by [MediaPipe](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker/web_js),
so this costs nothing. It never affects your score, and it does not judge mood or confidence.

- **Camera check:** permission and picture are checked before the first question, so no answer time is lost.
  If the camera is blocked you can fix it and try again, or continue without it.
- **Privacy:** videos stay in the browser's memory and are deleted when you close or reload the page, or start
  another interview. The written notes stay in your history. Nothing is sent unless you press **Get AI comments**,
  which sends up to 6 still pictures to OpenAI (about $0.0002 per answer in December 2026).
- **MediaPipe is pinned to 0.10.21**, because later versions report usage metrics to Google. Its files, about
  20 MB, are downloaded from jsDelivr and Google the first time. Offline, the camera records without measuring.
- **macOS:** allow your browser under System Settings, Privacy & Security, Camera (and Microphone).
- **Windows:** allow it under Settings, Privacy & security, Camera. If the camera is in use, close Zoom or Teams.
- Saved videos are MP4, which opens on both systems. Browsers that cannot record MP4 save WebM.
- Browsers allow the camera only on `localhost` or over HTTPS.

## Settings (`.env`)

| Variable | Default | Purpose |
|---|---|---|
| `LLM_PROVIDER` | `openai` | `openai` or `ollama` |
| `OLLAMA_MODEL` | `qwen3.5:4b` | Any chat model you have pulled |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Where Ollama runs |
| `OLLAMA_CONTEXT` | `16384` | Tokens a local model can read at once. Lower it if memory is short; long resumes may then be cut |
| `OPENAI_API_KEY` | none | Turns on the AI coach with OpenAI |
| `OPENAI_MODEL` | `gpt-6-luna` | Questions, scoring, follow-ups, resume checks and camera comments |
| `OPENAI_REASONING_EFFORT` | `none` | Thinking time. `none` is cheapest; `low` or `medium` cost more |
| `OPENAI_TRANSCRIBE_MODEL` | `gpt-transcribe` | Transcription, only for browsers without speech recognition |
| `ENABLE_QUESTION_TTS` | `true` | Read questions aloud |

## Project layout

```
backend/
  main.py             routes, and serves the web app
  coach.py            the prompts for questions, scoring, resumes and camera
  llm.py              talks to OpenAI or Ollama
  practice.py         question picking and scoring without a key
  question_bank.json  practice questions: add your own here
  resume.py           reads PDF, Word and text resumes, writes Word files
  report.py           the PDF report
  review.py           fit score, and checks on suggested edits
  schemas.py          request and response models
  classic_widget.py   recorder used by the Streamlit UI
frontend/
  web/                the app: plain HTML, CSS and JavaScript, no build step
  app.py              the original Streamlit UI
tests/
```

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health`, `/api/config` | Liveness, available features |
| `POST` | `/api/generate-questions` | Job description + level → questions, hints, key points |
| `POST` | `/api/match` | Job description + resume → fit score, matches, gaps, likely questions |
| `POST` | `/api/resume-review` | Job description + resume → suggested edits |
| `POST` | `/api/report-pdf` | Interview report → PDF |
| `POST` | `/api/resume-docx` | Resume text → Word file |
| `POST` | `/api/follow-up` | Conversation so far → next follow-up, or done |
| `POST` | `/api/evaluate` | Answer → scores, feedback, example answer |
| `POST` | `/api/resume` | Resume file → text |
| `POST` | `/api/camera-comments` | Up to 6 stills → comments on framing and posture (needs a key) |
| `POST` | `/api/transcribe` | Audio → text (needs a key) |

The server has no login, so keep it on your own machine.

## Tests

No key or network needed.

```bash
uv run pytest
```

```bash
node --test tests/*.test.mjs
```

## Classic Streamlit UI

The original interface still works. With the backend running:

```bash
uv run streamlit run frontend/app.py
```
