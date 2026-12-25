# 🎙️ AI Interview Coach

Practise interviews out loud. Paste a job description, answer by voice or keyboard, and see what
you covered, what you missed and how you came across. Then try the same question again.

## Quick start

You need [uv](https://docs.astral.sh/uv/) and Python 3.11+.

```bash
uv sync
```

```bash
uv run uvicorn backend.main:app --port 8001
```

Open **http://localhost:8001**. That is the whole app.

### Two modes

| | Practice mode | AI coach |
|---|---|---|
| Needs | Nothing | `OPENAI_API_KEY` in `.env` |
| Questions | 45 built in, matched to the role and level | Written for your job description and background |
| Follow-ups | Prepared: probes for missing points, then one extra | React to what you said |
| Scoring | Rules: key points mentioned, length, linking words, fillers | The model judges the content |

Practice mode cannot tell whether a statement is *true*, only whether key ideas were mentioned.
To switch on the AI coach, copy the example file, add your key and restart:

```bash
cp .env.example .env
```

## How the resume check stays honest

- The score is worked out by the server, not guessed: must-haves count double, partly shown counts half,
  and lines with unfilled `[blanks]` count for nothing. In AI mode the reading of each requirement can vary
  a little between runs.
- Suggested edits must quote text that is really in the resume. Numbers the resume does not contain become
  blanks, every addition has a blank to fill in, and rewrites that claim more are marked for checking.
- **Apply ready edits** skips anything with a blank or a new claim.

## Features

- **Voice answers** with live transcription, a level meter and playback. Recording carries on through pauses.
- **Live delivery stats**: words, pace and filler words as you speak.
- **Two styles**: feedback after each answer, or a realistic run with feedback at the end.
- **Resume upload** (PDF, Word or text): the AI coach asks about your own projects.
- **Resume fit score** out of 100 for the job you paste in, with the requirements you show, the gaps and
  likely questions. Practise the gaps in one click.
- **Resume suggestions**: what to change, add or remove for this job. Edit each one, apply it with a button,
  undo it, then download a Word file and check your new score.
- **A conversational interviewer** who asks up to three follow-ups, and moves on once your answer is solid.
- Optional hints, and a friendly, neutral or tough interviewer (AI coach).
- **Marked-up feedback**: scores for content, depth, structure and clarity, a key-point checklist, your
  transcript with fillers and linking words highlighted, and an example answer.
- **Try again** on any question and watch the score change.
- **Progress page**: score trend, weakest topics, and one click to practise them.
- **Resume** after closing the tab, download a report, light and dark themes, works on phones.

Shortcuts: `R` records or stops, `Ctrl`/`Cmd` + `Enter` submits.

### Browser support and privacy

Live transcription uses the browser's speech recognition (Chrome, Edge, Safari). Chrome sends that audio
to Google. Elsewhere, recordings are transcribed by OpenAI if a key is set; otherwise you can type.
In AI mode your answers, job description and resume text go to OpenAI; emails and most phone
numbers are removed from uploaded files first. Resume files are read in memory and never saved, but the extracted
text is remembered in your browser until you remove it. History is kept only in your
browser's local storage, and the Progress page can delete it.

## Settings (`.env`)

| Variable | Default | Purpose |
|---|---|---|
| `OPENAI_API_KEY` | none | Turns on the AI coach |
| `OPENAI_MODEL` | `gpt-4o-mini` | Model for questions and feedback |
| `OPENAI_TRANSCRIBE_MODEL` | `whisper-1` | Model for transcription |
| `ENABLE_QUESTION_TTS` | `true` | Read questions aloud |

## Project layout

```
backend/
  main.py             routes, and serves the web app
  coach.py            every call to the language model
  practice.py         question picking and scoring without a key
  question_bank.json  practice questions: add your own here
  resume.py           reads PDF, Word and text resumes, writes Word files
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
| `POST` | `/api/resume-docx` | Resume text → Word file |
| `POST` | `/api/follow-up` | Conversation so far → next follow-up, or done |
| `POST` | `/api/evaluate` | Answer → scores, feedback, example answer |
| `POST` | `/api/resume` | Resume file → text |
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

## Parked for later

- **Camera feedback**: optionally record video of an answer to review eye contact and posture yourself.

## Classic Streamlit UI

The original interface still works. With the backend running:

```bash
uv run streamlit run frontend/app.py
```
