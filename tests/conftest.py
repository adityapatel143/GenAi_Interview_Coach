import pytest


@pytest.fixture(autouse=True)
def plain_settings(monkeypatch):
    """Tests choose their own settings, whatever is in the .env on this computer."""
    for name in (
        "LLM_PROVIDER", "OPENAI_API_KEY", "OPENAI_MODEL", "OPENAI_REASONING_EFFORT", "OPENAI_TRANSCRIBE_MODEL",
        "OLLAMA_MODEL", "OLLAMA_BASE_URL", "OLLAMA_CONTEXT",
    ):
        monkeypatch.delenv(name, raising=False)
