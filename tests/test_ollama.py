"""The Ollama provider, against a stand-in for Ollama's API. No Ollama needed."""

import json

import httpx
import pytest
from fastapi.testclient import TestClient

from backend import llm
from backend.main import app
from backend.schemas import EvaluateResult, MatchResult

http = TestClient(app)
ANSWER = {
    "score": 7, "feedback": "Fine.", "strengths": [], "improvements": [], "covered_points": [], "missed_points": [],
    "dimensions": {"accuracy": 7, "depth": 7, "structure": 7, "clarity": 7}, "model_answer": "m",
}
QUESTION = {"question": "Why?", "answer": "Because it is faster", "level": "beginner"}


@pytest.fixture
def ollama(monkeypatch):
    """Install a handler for requests to Ollama; returns the list of (path, body) it received."""
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    real = httpx.AsyncClient

    def install(reply):
        seen = []

        def handle(request):
            body = json.loads(request.content)
            seen.append((str(request.url), body))
            result = reply(request, body) if callable(reply) else reply
            if isinstance(result, Exception):
                raise result
            return result if isinstance(result, httpx.Response) else httpx.Response(200, json=result)

        monkeypatch.setattr(llm.httpx, "AsyncClient", lambda **k: real(transport=httpx.MockTransport(handle), **k))
        return seen

    return install


def says(data):
    return {"message": {"content": data if isinstance(data, str) else json.dumps(data)}}


def config():
    return http.get("/api/config").json()


def test_openai_is_the_default(monkeypatch):
    assert config()["provider"] == "openai" and config()["mode"] == "practice"
    monkeypatch.setenv("LLM_PROVIDER", "")
    monkeypatch.setenv("OPENAI_API_KEY", "test")
    assert (config()["mode"], config()["destination"], config()["transcribe"]) == ("ai", "openai", True)


def test_ollama_needs_no_key_and_never_uses_openai(ollama, monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test")  # present, but must not be used
    monkeypatch.setattr(llm, "get_client", lambda: pytest.fail("OpenAI was used"))
    seen = ollama(says(ANSWER))
    assert http.post("/api/evaluate", json=QUESTION).json()["score"] == 7
    url, body = seen[0]
    assert url == "http://localhost:11434/api/chat" and body["model"] == llm.OLLAMA_MODEL
    assert body["stream"] is False and body["think"] is False and body["options"]["num_ctx"] == 16384
    assert http.post("/api/transcribe", files={"audio": ("a.webm", b"x")}).status_code == 503


def test_settings_from_env(ollama, monkeypatch):
    monkeypatch.setenv("OLLAMA_MODEL", "tiny")
    monkeypatch.setenv("OLLAMA_BASE_URL", "http://10.0.0.5:9999/v1/")
    monkeypatch.setenv("OLLAMA_CONTEXT", "8192")
    seen = ollama(says(ANSWER))
    http.post("/api/evaluate", json=QUESTION)
    assert seen[0][0] == "http://10.0.0.5:9999/api/chat"
    assert (seen[0][1]["model"], seen[0][1]["options"]["num_ctx"]) == ("tiny", 8192)


@pytest.mark.parametrize("model,url,where", [
    ("gemma4:e4b", None, "this-computer"), ("m", "http://127.0.0.1:1", "this-computer"),
    ("m", "http://192.168.1.9:11434", "ollama-server"),
    ("qwen3.5:cloud", None, "ollama-cloud"), ("gemma4:31b-cloud", None, "ollama-cloud"),
])
def test_says_honestly_where_the_words_go(ollama, monkeypatch, model, url, where):
    monkeypatch.setenv("OLLAMA_MODEL", model)
    if url:
        monkeypatch.setenv("OLLAMA_BASE_URL", url)
    ollama({"capabilities": ["completion"]})
    assert config()["destination"] == where


@pytest.mark.parametrize("abilities,vision", [(["completion", "vision"], True), (["completion"], False)])
def test_camera_comments_only_with_a_model_that_sees(ollama, abilities, vision):
    ollama({"capabilities": abilities})
    assert config()["vision"] is vision and config()["problem"] == ""


def test_pictures_are_sent_the_way_ollama_expects(ollama):
    seen = ollama(says({"comments": [{"topic": "Light", "note": "Good."}]}))
    r = http.post("/api/camera-comments", json={"frames": ["data:image/jpeg;base64,/9j/4AAQ"]})
    assert r.status_code == 200 and seen[0][1]["messages"][1]["images"] == ["/9j/4AAQ"]


@pytest.mark.parametrize("reply,words", [
    (httpx.ConnectError("refused"), "ollama serve"),
    (httpx.ReadTimeout("slow"), "smaller model"),
    (httpx.Response(404, json={"error": "model not found"}), f"ollama pull {llm.OLLAMA_MODEL}"),
    (httpx.Response(500, json={"error": "out of memory"}), "out of memory"),
    (httpx.Response(502, text="<html>"), "502"),
])
def test_problems_say_what_to_do(ollama, reply, words):
    ollama(lambda *_: reply)
    r = http.post("/api/evaluate", json=QUESTION)
    assert r.status_code == 502 and words in r.json()["detail"]
    assert words in config()["problem"] and config()["mode"] == "ai"


def test_unreadable_reply_is_retried(ollama):
    replies = iter([says('{"score": 7, "feedb'), says(ANSWER)])
    seen = ollama(lambda *_: next(replies))
    assert http.post("/api/evaluate", json=QUESTION).json()["score"] == 7 and len(seen) == 2


def test_misspelt_provider_is_reported_not_ignored(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "olama")
    assert "olama" in config()["problem"]
    r = http.post("/api/evaluate", json=QUESTION)
    assert r.status_code == 503 and "openai or ollama" in r.json()["detail"]


def test_bad_context_setting_is_explained(ollama, monkeypatch):
    monkeypatch.setenv("OLLAMA_CONTEXT", "lots")
    ollama(says(ANSWER))
    assert "OLLAMA_CONTEXT" in http.post("/api/evaluate", json=QUESTION).json()["detail"]


def test_shape_requires_every_field_except_what_the_server_fills_in():
    answer = llm._strict(EvaluateResult.model_json_schema())
    assert set(answer["required"]) == set(answer["properties"]) >= {"score", "model_answer", "dimensions"}
    match = llm._strict(MatchResult.model_json_schema())
    assert not {"score", "focus"} & set(match["properties"])
    assert "default" not in json.dumps(match)
