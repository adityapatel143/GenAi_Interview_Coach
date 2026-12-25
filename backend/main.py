"""
AI Interview Coach — Backend (FastAPI)
======================================
Serves the web app at ``/`` and the JSON API it uses.

Endpoints
---------
  GET  /api/health               liveness probe
  GET  /api/config               which features are available
  POST /api/generate-questions   JD + level → questions with hints and key points
  POST /api/match                job description + resume → fit score, matches and gaps
  POST /api/resume-review        job description + resume → edits to add, change or remove
  POST /api/resume-docx          resume text → Word file
  POST /api/follow-up            conversation so far → next follow-up, or done
  POST /api/evaluate             question + answer + level → scores & feedback
  POST /api/resume               resume file → plain text
  POST /api/camera-comments      a few stills → comments on framing and posture (needs a key)
  POST /api/report-pdf           interview report → PDF file
  POST /api/transcribe           audio file → transcript (needs an API key)

The AI coach (coach.py) handles these, using OpenAI or Ollama as LLM_PROVIDER says
(llm.py). With OpenAI chosen and no OPENAI_API_KEY, the app runs in practice mode (practice.py): a built-in question bank and rule-based scoring.

Run
---
    uv run uvicorn backend.main:app --reload --port 8001
"""

import hashlib
import mimetypes
import os
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Response, UploadFile
from fastapi.staticfiles import StaticFiles

from . import classic_widget, coach, llm, practice, report, resume, review
from .schemas import (
    CameraComments,
    CameraRequest,
    EvaluateRequest,
    EvaluateResult,
    FollowUpRequest,
    FollowUpResponse,
    GenerateRequest,
    GenerateResponse,
    MatchRequest,
    MatchResult,
    ReportRequest,
    ResumeText,
    ReviewResult,
)

load_dotenv()

# Windows takes file types from its registry, which can call .js plain text. Browsers then
# refuse to run it and the page stays blank.
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/css", ".css")

WEB_DIR = Path(__file__).resolve().parent.parent / "frontend" / "web"
MAX_AUDIO_BYTES = 25 * 1024 * 1024  # OpenAI's upload limit

app = FastAPI(title="AI Interview Coach API", version="2.0.0")


def _tts_enabled() -> bool:
    value = os.getenv("ENABLE_QUESTION_TTS", "true").strip().lower()
    return value in ("true", "1", "yes")


@app.get("/api/health")
async def health() -> dict:
    return {"status": "ok"}


@app.get("/api/config")
async def config() -> dict:
    return {**await llm.status(), "tts": _tts_enabled()}


@app.get("/api/tts-enabled")
async def tts_enabled() -> dict:
    """Used by the classic Streamlit UI."""
    return {"enabled": _tts_enabled()}


@app.post("/api/generate-questions", response_model=GenerateResponse)
async def generate_questions(req: GenerateRequest) -> GenerateResponse:
    if not req.jd.strip():
        raise HTTPException(422, "Please enter a job description.")
    if llm.is_on():
        return await coach.generate(req)
    return GenerateResponse(questions=practice.generate(req))


@app.post("/api/follow-up", response_model=FollowUpResponse)
async def follow_up(req: FollowUpRequest) -> FollowUpResponse:
    if practice.should_stop(req):
        return FollowUpResponse(done=True)
    if llm.is_on():
        return await coach.follow_up(req)
    return practice.follow_up(req)


def _need_both(req: MatchRequest) -> None:
    if not req.jd.strip() or not req.background.strip():
        raise HTTPException(422, "Add both a job description and a resume first.")


@app.post("/api/match", response_model=MatchResult)
async def match_resume(req: MatchRequest) -> MatchResult:
    _need_both(req)
    req = req.model_copy(update={"background": review.finished_lines(req.background)})
    result = await coach.match(req) if llm.is_on() else practice.match(req)
    result.score = review.fit_score(result.requirements)
    return result


@app.post("/api/resume-review", response_model=ReviewResult)
async def review_resume(req: MatchRequest) -> ReviewResult:
    _need_both(req)
    result = await coach.suggest_edits(req) if llm.is_on() else review.practice_review(req)
    return ReviewResult(suggestions=review.check(result.suggestions, req.background))


@app.post("/api/report-pdf")
def report_pdf(req: ReportRequest) -> Response:
    return Response(report.to_pdf(req), media_type="application/pdf")


@app.post("/api/resume-docx")
def resume_docx(req: ResumeText) -> Response:
    return Response(
        resume.to_docx(req.text),
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )


@app.post("/api/evaluate", response_model=EvaluateResult)
async def evaluate_answer(req: EvaluateRequest) -> EvaluateResult:
    # Skipped and empty answers never reach the model. The classic UI sends markers
    # such as "(skipped — no answer given)", so match on the prefix.
    answer = req.answer.strip()
    if not answer or answer.startswith(("(skipped", "(no answer")):
        return EvaluateResult(
            score=0,
            feedback="No answer was provided for this question.",
            improvements=["Provide a spoken or written answer to receive feedback."],
            missed_points=req.key_points,
        )
    if llm.is_on():
        return await coach.evaluate(req)
    return practice.evaluate(req)


# A plain function, so FastAPI runs the parsing in a worker thread.
@app.post("/api/resume")
def read_resume(file: UploadFile) -> dict:
    try:
        text = resume.extract(file.filename or "", file.file.read(resume.MAX_BYTES + 1))
    except resume.ResumeError as exc:
        raise HTTPException(422, str(exc)) from exc
    return {"text": text}


@app.post("/api/camera-comments", response_model=CameraComments)
async def camera_comments(req: CameraRequest) -> CameraComments:
    if not llm.is_on():
        raise HTTPException(503, "AI comments need the AI to be switched on.")
    return await coach.camera_comments(req)


@app.post("/api/transcribe")
async def transcribe(audio: UploadFile) -> dict:
    if llm.provider() != "openai" or not llm.has_openai_key():
        raise HTTPException(503, "Transcription needs OpenAI. You can type your answer instead.")
    data = await audio.read(MAX_AUDIO_BYTES + 1)
    if not data:
        raise HTTPException(422, "The recording is empty.")
    if len(data) > MAX_AUDIO_BYTES:
        raise HTTPException(413, "The recording is larger than 25 MB.")
    text = await llm.transcribe(
        audio.filename or "answer.webm", data, audio.content_type or "audio/webm"
    )
    return {"text": text}


app.include_router(classic_widget.router)

class FreshFiles(StaticFiles):
    """Has browsers check for a newer file each time, so an update never mixes old and new."""

    def file_response(self, *args, **kwargs) -> Response:
        response = super().file_response(*args, **kwargs)
        response.headers["Cache-Control"] = "no-cache"
        return response


def _version() -> str:
    """Changes whenever any page file does."""
    stamps = sorted(
        f"{p.relative_to(WEB_DIR)}:{p.stat().st_mtime_ns}" for p in WEB_DIR.rglob("*") if p.is_file()
    )
    return hashlib.sha256("\n".join(stamps).encode()).hexdigest()[:12]


@app.get("/", include_in_schema=False)
@app.get("/index.html", include_in_schema=False)
def index() -> Response:
    """The page, pointing at files under a versioned address.

    The scripts import each other by relative path, so they all share the version and a
    browser can never combine files from two versions.
    """
    base = f"/assets/{_version()}/"
    page = (WEB_DIR / "index.html").read_text(encoding="utf-8")
    page = page.replace('href="styles.css"', f'href="{base}styles.css"')
    page = page.replace('src="js/app.js"', f'src="{base}js/app.js"')
    return Response(page, media_type="text/html", headers={"Cache-Control": "no-cache"})


app.mount("/assets/{version}", FreshFiles(directory=WEB_DIR), name="assets")

# Mounted last so it does not shadow /api. html=True serves index.html at "/".
app.mount("/", FreshFiles(directory=WEB_DIR, html=True), name="web")
