"""Talks to the language model. LLM_PROVIDER in .env picks who runs it:

  openai   (default)  OpenAI's API, needs OPENAI_API_KEY
  ollama              models run by Ollama, normally on this computer

Everything above this file asks for "a JSON reply to this prompt" and need not know which.
"""

import os
import re
from urllib.parse import urlparse

import httpx
from fastapi import HTTPException
from openai import (
    APIConnectionError,
    AsyncOpenAI,
    AuthenticationError,
    OpenAIError,
    RateLimitError,
)

# Used when .env does not choose: the cheapest supported OpenAI models in December 2026.
OPENAI_MODEL = "gpt-6-luna"
OPENAI_TRANSCRIBE_MODEL = "gpt-transcribe"

OLLAMA_URL = "http://localhost:11434"
OLLAMA_MODEL = "qwen3.5:4b"  # small enough for most laptops, and can see pictures
# Ollama cuts off longer prompts without saying so, and its own default can be 4,096.
# This leaves room for a full job post, a full resume and the reply.
OLLAMA_CONTEXT = 16_384
OLLAMA_TIMEOUT = 300  # seconds; a local model can take a while, above all the first time

PROVIDERS = ("openai", "ollama")


def _env(name: str, default: str) -> str:
    return os.getenv(name, "").strip() or default


def provider() -> str:
    return _env("LLM_PROVIDER", "openai").lower()


def has_openai_key() -> bool:
    key = os.getenv("OPENAI_API_KEY", "").strip()
    return bool(key) and key != "sk-..."


def is_on() -> bool:
    """False means practice mode. A misspelt provider counts as on, so the mistake is reported."""
    return provider() != "openai" or has_openai_key()


def ollama_model() -> str:
    return _env("OLLAMA_MODEL", OLLAMA_MODEL)


def ollama_url() -> str:
    return _env("OLLAMA_BASE_URL", OLLAMA_URL).rstrip("/").removesuffix("/v1")


def destination() -> str:
    """Where the user's words go, for the page to say plainly."""
    if provider() != "ollama":
        return "openai"
    if re.search(r"[:-]cloud$", ollama_model()):
        return "ollama-cloud"  # listed by Ollama like any other model, but run on its servers
    host = urlparse(ollama_url()).hostname or ""
    return "this-computer" if host in ("localhost", "127.0.0.1", "::1") else "ollama-server"


def _unknown_provider() -> str:
    return f'LLM_PROVIDER is "{provider()}" in .env. Use openai or ollama, then restart the server.'


async def chat(
    system: str, prompt: str, schema: dict, temperature: float, images: list[str] | None = None
) -> str:
    """Returns the model's reply, which should be JSON. Raises HTTPException if there is none."""
    if provider() == "ollama":
        return await _ollama_chat(system, prompt, schema, temperature, images)
    if provider() == "openai":
        return await _openai_chat(system, prompt, temperature, images)
    raise HTTPException(503, _unknown_provider())


async def status() -> dict:
    """What the page needs to know. Never raises: a problem is described instead."""
    info = {
        "mode": "ai" if is_on() else "practice", "provider": provider(), "destination": destination(),
        "vision": is_on(), "transcribe": provider() == "openai" and has_openai_key(), "problem": "",
    }
    if provider() == "ollama":
        info["vision"] = False
        try:
            reply = await _ollama_post("/api/show", {"model": ollama_model()}, timeout=3)
            info["vision"] = "vision" in reply.get("capabilities", [])
        except HTTPException as exc:
            info["problem"] = exc.detail
    elif provider() not in PROVIDERS:
        info["problem"] = _unknown_provider()
    return info


# --- OpenAI -----------------------------------------------------------------

_client: AsyncOpenAI | None = None


def get_client() -> AsyncOpenAI:
    """Create the client on first use, so the app also starts without a key."""
    global _client
    if _client is None:
        _client = AsyncOpenAI(timeout=60)
    return _client


def _openai_error(exc: OpenAIError) -> HTTPException:
    if isinstance(exc, AuthenticationError):
        detail = "OpenAI rejected the API key. Check OPENAI_API_KEY in your .env file."
    elif isinstance(exc, RateLimitError):
        detail = "OpenAI's rate limit or your account quota was reached. Wait a moment and retry."
    elif isinstance(exc, APIConnectionError):
        detail = "Could not reach OpenAI. Check your connection and retry."
    else:
        detail = f"OpenAI returned an error ({type(exc).__name__}). Please retry."
    return HTTPException(status_code=502, detail=detail)


def _openai_options(temperature: float) -> dict:
    """Reasoning models only accept a temperature when their reasoning is switched off."""
    model = _env("OPENAI_MODEL", OPENAI_MODEL)
    effort = _env("OPENAI_REASONING_EFFORT", "none")
    if not re.match(r"gpt-[5-9]|o\d", model):
        return {"model": model, "temperature": temperature}
    if effort == "none":
        return {"model": model, "temperature": temperature, "reasoning_effort": "none"}
    return {"model": model, "reasoning_effort": effort}


async def _openai_chat(system: str, prompt: str, temperature: float, images: list[str] | None) -> str:
    content: str | list[dict] = prompt
    if images:  # "low" keeps the cost of each picture down
        content = [{"type": "text", "text": prompt}] + [
            {"type": "image_url", "image_url": {"url": url, "detail": "low"}} for url in images
        ]
    try:
        reply = await get_client().chat.completions.create(
            messages=[{"role": "system", "content": system}, {"role": "user", "content": content}],
            response_format={"type": "json_object"},
            **_openai_options(temperature),
        )
    except OpenAIError as exc:
        raise _openai_error(exc) from exc
    return reply.choices[0].message.content or ""


async def transcribe(filename: str, data: bytes, content_type: str) -> str:
    try:
        result = await get_client().audio.transcriptions.create(
            model=_env("OPENAI_TRANSCRIBE_MODEL", OPENAI_TRANSCRIBE_MODEL),
            file=(filename, data, content_type),
        )
    except OpenAIError as exc:
        raise _openai_error(exc) from exc
    return result.text.strip()


# --- Ollama -----------------------------------------------------------------


async def _ollama_post(path: str, body: dict, timeout: float = OLLAMA_TIMEOUT) -> dict:
    url, model = ollama_url(), ollama_model()
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=3)) as http:
            reply = await http.post(url + path, json=body)
    except (httpx.InvalidURL, httpx.UnsupportedProtocol) as exc:
        raise HTTPException(502, "OLLAMA_BASE_URL in .env is not a valid address.") from exc
    except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
        raise HTTPException(
            502, f"Ollama is not running at {url}. Open the Ollama app, or run: ollama serve"
        ) from exc
    except httpx.TimeoutException as exc:
        raise HTTPException(502, f"{model} took too long to reply. Try a smaller model.") from exc
    except httpx.HTTPError as exc:
        raise HTTPException(502, "The connection to Ollama was lost. Please retry.") from exc
    try:
        result = reply.json()
    except ValueError:
        result = {}
    if reply.status_code == 404:
        raise HTTPException(502, f"{model} is not installed in Ollama. Run: ollama pull {model}")
    if reply.is_error or "error" in result:
        reason = str(result.get("error", reply.status_code))[:200]
        raise HTTPException(502, f"Ollama could not answer: {reason}")
    return result


def _strict(schema: dict) -> dict:
    """The JSON shape a local model must follow: every field required, without defaults, and
    leaving out the fields that this server fills in itself."""
    if isinstance(schema, list):
        return [_strict(x) for x in schema]
    if not isinstance(schema, dict):
        return schema
    out = {k: _strict(v) for k, v in schema.items() if k not in ("default", "description", "title")}
    if isinstance(schema.get("properties"), dict):
        out["properties"] = {
            k: _strict(v) for k, v in schema["properties"].items() if not v.get("set_by_server")
        }
        out["required"] = list(out["properties"])
    return out


async def _ollama_chat(
    system: str, prompt: str, schema: dict, temperature: float, images: list[str] | None
) -> str:
    message: dict = {"role": "user", "content": prompt}
    if images:
        message["images"] = [url.split(",", 1)[1] for url in images]
    try:
        context = int(_env("OLLAMA_CONTEXT", str(OLLAMA_CONTEXT)))
    except ValueError as exc:
        raise HTTPException(503, "OLLAMA_CONTEXT in .env must be a whole number.") from exc
    reply = await _ollama_post("/api/chat", {
        "model": ollama_model(),
        "messages": [{"role": "system", "content": system}, message],
        "format": _strict(schema),
        "stream": False,
        "think": False,  # answers arrive much sooner, and only the JSON is used
        # The limit on the reply stops a small model that repeats itself without end.
        "options": {"temperature": temperature, "num_ctx": context, "num_predict": 4096},
    })
    return reply.get("message", {}).get("content", "")
