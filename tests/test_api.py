"""API tests. No network: the OpenAI client is replaced by a fake."""

import json
import re
import subprocess
import sys
from types import SimpleNamespace as NS

import httpx
import openai
import pytest
from fastapi.testclient import TestClient

from backend import llm, main, practice
from backend.main import app

http = TestClient(app)
JD = "Python backend developer with FastAPI, PostgreSQL and Docker"


class FakeOpenAI:
    """Returns queued replies; an exception in the queue is raised."""

    def __init__(self, *replies):
        self.replies, self.calls = list(replies), []
        self.chat = NS(completions=NS(create=self._chat))
        self.audio = NS(transcriptions=NS(create=self._audio))

    def _next(self, kwargs):
        self.calls.append(kwargs)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply

    async def _chat(self, **kwargs):
        reply = self._next(kwargs)
        text = reply if isinstance(reply, str) else json.dumps(reply)
        return NS(choices=[NS(message=NS(content=text))])

    async def _audio(self, **kwargs):
        return NS(text=self._next(kwargs))


@pytest.fixture
def ai(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test")

    def install(*replies):
        fake = FakeOpenAI(*replies)
        monkeypatch.setattr(llm, "_client", fake)
        return fake

    return install


def generate(**extra):
    body = {"jd": JD, "level": "intermediate", "num_questions": 5, **extra}
    return http.post("/api/generate-questions", json=body)


def evaluate(**extra):
    body = {"question": practice.BANK[0]["question"], "answer": "x", "level": "fresher", "jd_context": JD, **extra}
    return http.post("/api/evaluate", json=body)


# --- practice mode ---------------------------------------------------------


def test_app_starts_and_serves_the_page_without_a_key():
    assert http.get("/api/config").json()["mode"] == "practice"
    assert "Interview Coach" in http.get("/").text


def test_placeholder_key_counts_as_no_key(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-...")
    assert http.get("/api/config").json()["mode"] == "practice"


@pytest.mark.parametrize("kind", ["mixed", "technical", "behavioural", "system_design"])
@pytest.mark.parametrize("n", [1, 10])
def test_practice_questions_are_unique_and_complete(kind, n):
    questions = generate(interview_type=kind, num_questions=n).json()["questions"]
    assert len({q["question"] for q in questions}) == n
    assert all(q["hints"] and q["key_points"] for q in questions)


def test_practice_questions_follow_the_job_description():
    topics = {q["topic"] for q in generate(interview_type="technical", num_questions=6).json()["questions"]}
    assert topics <= {"Python", "Backend & APIs", "SQL & databases", "Cloud & DevOps"}


def test_behavioural_stays_behavioural_even_when_all_were_seen():
    seen = [q["question"] for q in practice.BANK if q["kind"] == "behavioural"]
    questions = generate(interview_type="behavioural", avoid=seen).json()["questions"]
    assert {q["kind"] for q in questions} == {"behavioural"}


def test_focus_and_avoid():
    seen = generate(focus_topics=["Python"], num_questions=2).json()["questions"]
    more = generate(focus_topics=["Python"], num_questions=2, avoid=[q["question"] for q in seen]).json()["questions"]
    assert {q["topic"] for q in seen + more} == {"Python"}
    assert not {q["question"] for q in seen} & {q["question"] for q in more}


@pytest.mark.parametrize("item", practice.BANK, ids=lambda q: q["id"])
def test_every_example_answer_scores_well_by_our_own_rules(item):
    level = {1: "beginner", 2: "intermediate", 3: "expert"}[item["level"]]
    result = evaluate(question=item["question"], answer=item["model_answer"], level=level).json()
    assert result["missed_points"] == []
    assert result["score"] >= 7


@pytest.mark.parametrize("answer", ["I am not sure, sorry.", "bananas " * 120])
def test_weak_answers_score_low(answer):
    result = evaluate(answer=answer).json()
    assert result["score"] <= 2
    assert result["missed_points"] and result["model_answer"]


def follow_up(item, answer, turns=(), **extra):
    body = {"question": item["question"], "answer": answer, "turns": list(turns), **extra}
    return http.post("/api/follow-up", json=body).json()


@pytest.mark.parametrize("item", practice.BANK, ids=lambda q: q["id"])
def test_strong_answers_get_one_follow_up_then_move_on(item):
    first = follow_up(item, item["model_answer"])
    assert first == {"follow_up": item["follow_up"], "done": False}
    turns = [{"question": item["follow_up"], "answer": "It depends on the case at hand."}]
    assert follow_up(item, item["model_answer"], turns)["done"]


def test_thin_answers_are_probed_without_repeats_up_to_the_limit():
    item, turns = practice.BANK[0], []
    for _ in range(3):
        reply = follow_up(item, "It is a kind of computer program that writes text", turns)
        if reply["done"]:
            break
        turns.append({"question": reply["follow_up"], "answer": "It is hard to say in general terms"})
    assert len({t["question"] for t in turns}) == len(turns) >= 2
    assert follow_up(item, "x", turns, max_turns=1)["done"]


def test_interviewer_moves_on_when_the_candidate_does_not_know():
    assert follow_up(practice.BANK[0], "Sorry, I don\u2019t know.")["done"]


def test_replies_to_probes_earn_key_points_but_the_tangent_does_not():
    item = practice.BANK[0]
    probe = next(h for h in item["hints"] if h.endswith("?"))
    point = "It can hallucinate"
    missed = "Can produce fluent but wrong output"
    base = evaluate(answer="It predicts the next token").json()
    probed = evaluate(answer="It predicts the next token", turns=[{"question": probe, "answer": point}]).json()
    tangent = evaluate(answer="It predicts the next token", turns=[{"question": item["follow_up"], "answer": point}]).json()
    assert missed in base["missed_points"] and missed in tangent["missed_points"]
    assert missed in probed["covered_points"]


# --- resume match ------------------------------------------------------------


def match(jd, background):
    return http.post("/api/match", json={"jd": jd, "background": background})


def test_practice_match_finds_evidence_and_gaps():
    r = match("Python, Kubernetes and JavaScript", "Skills\nBuilt a Python API\nJava developer").json()
    by_skill = {x["skill"]: x for x in r["requirements"]}
    assert set(by_skill) == {"Python", "Kubernetes", "JavaScript"}  # "Java" is not JavaScript
    assert (by_skill["Python"]["status"], by_skill["Python"]["note"]) == ("shown", "Built a Python API")
    assert by_skill["Kubernetes"]["status"] == by_skill["JavaScript"]["status"] == "missing"
    assert r["focus"] == ["Frontend & JavaScript", "Cloud & DevOps"] and r["likely_questions"]


def test_match_with_nothing_recognised_or_missing_input():
    assert match("Pastry chef", "Baker").json()["requirements"] == []
    assert match("Python", "  ").status_code == 422


def test_every_skill_points_to_a_bank_topic():
    assert {topic for _, topic in practice.SKILLS.values()} <= {q["topic"] for q in practice.BANK}


def test_input_limits():
    assert generate(num_questions=11).status_code == 422
    assert generate(jd="   ").status_code == 422
    assert http.post("/api/transcribe", files={"audio": ("a.webm", b"x")}).status_code == 503


# --- AI mode ---------------------------------------------------------------

GOOD = {
    "score": 7, "feedback": "Fine.", "strengths": ["a"], "improvements": ["b"],
    "dimensions": {"accuracy": 8, "depth": 6, "structure": 7, "clarity": 7},
    "covered_points": [], "missed_points": [], "model_answer": "m",
}


@pytest.mark.parametrize("answer", ["", "  ", "(skipped)", "(skipped — no answer given)", "(no answer)"])
def test_skipped_answers_never_reach_the_model(ai, answer):
    fake = ai()
    assert evaluate(answer=answer).json()["score"] == 0
    assert fake.calls == []


def test_ai_match_builds_focus_from_gaps_missing_first(ai):
    ai({"summary": "s", "focus": ["ignored"], "requirements": [
        {"skill": "A", "status": "partial"}, {"skill": "B", "status": "shown"}, {"skill": "C", "status": "missing"}]})
    assert match("jd", "cv").json()["focus"] == ["C", "A"]


def test_ai_conversation_is_passed_on_and_capped(ai):
    turns = [{"question": "Why pgvector?", "answer": "It lives next to our data"}]
    fake = ai({"done": False, "follow_up": "And at scale?"}, {"done": False, "follow_up": " "}, GOOD)
    item = practice.BANK[0]
    assert follow_up(item, "a", turns)["follow_up"] == "And at scale?"
    assert "It lives next to our data" in fake.calls[0]["messages"][1]["content"]
    assert follow_up(item, "a", turns)["done"]  # an empty question means move on
    evaluate(turns=turns)
    assert "It lives next to our data" in fake.calls[2]["messages"][1]["content"]
    assert follow_up(item, "a", turns * 3)["done"] and len(fake.calls) == 3


@pytest.mark.parametrize("covered,done", [([1, 2], False), ([1, 2, 2, 9], False), ([1, 2, 4], True)])
def test_ai_interviewer_moves_on_once_enough_is_covered(ai, covered, done):
    ai({"covered": covered, "done": True, "follow_up": "Why?"})  # the model's own "done" is ignored
    assert follow_up(practice.BANK[0], "a", key_points=["p1", "p2", "p3", "p4"])["done"] is done


def test_ai_interviewer_does_not_press_someone_who_does_not_know(ai):
    fake = ai()
    assert follow_up(practice.BANK[0], "I do not know, sorry.")["done"] and fake.calls == []


def test_ai_questions_are_renumbered_and_capped(ai):
    fake = ai({"questions": [{"id": 9, "question": f"q{i}"} for i in range(4)]})
    questions = generate(num_questions=3, background="Built a chess engine").json()["questions"]
    assert [q["id"] for q in questions] == [1, 2, 3]
    assert "chess engine" in fake.calls[0]["messages"][1]["content"]


def test_malformed_reply_is_retried_once(ai):
    fake = ai("not json", GOOD)
    assert evaluate().json()["score"] == 7
    assert len(fake.calls) == 2


def test_two_malformed_replies_give_a_clear_error(ai):
    ai("nope", {"feedback": "score is missing"})
    r = evaluate()
    assert r.status_code == 502 and "retry" in r.json()["detail"]


def test_out_of_range_scores_are_clamped(ai):
    ai({**GOOD, "score": 14, "dimensions": {**GOOD["dimensions"], "depth": -3}})
    body = evaluate().json()
    assert body["score"] == 10 and body["dimensions"]["depth"] == 0


def test_bad_key_is_explained(ai):
    response = httpx.Response(401, request=httpx.Request("POST", "http://x"))
    ai(openai.AuthenticationError("no", response=response, body=None))
    r = generate()
    assert r.status_code == 502 and "OPENAI_API_KEY" in r.json()["detail"]


@pytest.mark.parametrize("env,sent", [
    ({}, {"model": "gpt-6-luna", "reasoning_effort": "none", "temperature": 0.3}),
    ({"OPENAI_MODEL": "gpt-6-luna", "OPENAI_REASONING_EFFORT": "low"}, {"model": "gpt-6-luna", "reasoning_effort": "low"}),
    ({"OPENAI_MODEL": "other-model"}, {"model": "other-model", "temperature": 0.3}),
])
def test_models_are_chosen_by_env(ai, monkeypatch, env, sent):
    for name in ("OPENAI_MODEL", "OPENAI_REASONING_EFFORT"):
        monkeypatch.delenv(name, raising=False)
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    fake = ai(GOOD)
    evaluate()
    options = {k: v for k, v in fake.calls[0].items() if k in ("model", "temperature", "reasoning_effort")}
    assert options == sent


JPEG = "data:image/jpeg;base64,/9j/4AAQ"


def test_camera_comments_send_only_low_detail_stills(ai):
    fake = ai({"comments": [{"topic": "Lighting", "note": "Good."}]})
    r = http.post("/api/camera-comments", json={"frames": [JPEG, JPEG], "question": "q"})
    assert r.json()["comments"][0]["topic"] == "Lighting"
    pictures = [c for c in fake.calls[0]["messages"][1]["content"] if c["type"] == "image_url"]
    assert [p["image_url"]["detail"] for p in pictures] == ["low", "low"]


@pytest.mark.parametrize("frames", [[], [JPEG] * 7, ["https://example.com/a.jpg"], ["data:video/mp4;base64,AAAA"]])
def test_camera_rejects_anything_else(ai, frames):
    fake = ai()
    assert http.post("/api/camera-comments", json={"frames": frames}).status_code == 422
    assert fake.calls == []


def test_camera_comments_need_a_key():
    assert http.post("/api/camera-comments", json={"frames": [JPEG]}).status_code == 503


def test_scripts_are_served_as_javascript_even_if_windows_says_otherwise():
    code = (
        "import mimetypes; mimetypes.init(); mimetypes.types_map['.js'] = 'text/plain';"
        "from fastapi.testclient import TestClient; from backend.main import app;"
        "print(TestClient(app).get('/js/app.js').headers['content-type'])"
    )
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=30)
    assert out.stdout.startswith("text/javascript"), out.stderr


def test_page_files_share_one_versioned_address():
    page = http.get("/")
    assert page.headers["cache-control"] == "no-cache"
    [script] = re.findall(r'src="(/assets/\w+/js/app\.js)"', page.text)
    [style] = re.findall(r'href="(/assets/\w+/styles\.css)"', page.text)
    assert script.split("/")[2] == style.split("/")[2]
    assert http.get(script).headers["content-type"].startswith("text/javascript")
    assert http.get(script.replace("app.js", "views/setup.js")).status_code == 200


def test_version_changes_when_any_file_does(tmp_path, monkeypatch):
    (tmp_path / "js").mkdir()
    (tmp_path / "js" / "a.js").write_text("1")
    monkeypatch.setattr(main, "WEB_DIR", tmp_path)
    before = main._version()
    assert before == main._version()
    (tmp_path / "js" / "b.js").write_text("2")
    assert main._version() != before


@pytest.mark.parametrize("path", ["/js/app.js", "/styles.css"])
def test_browsers_always_check_for_updated_files(path):
    first = http.get(path)
    assert first.headers["cache-control"] == "no-cache"
    again = http.get(path, headers={"If-None-Match": first.headers["etag"]})
    assert again.status_code == 304  # unchanged files are not sent twice


def test_transcribe(ai):
    ai(" hello there ")
    r = http.post("/api/transcribe", files={"audio": ("a.webm", b"abc", "audio/webm")})
    assert r.json() == {"text": "hello there"}
    assert http.post("/api/transcribe", files={"audio": ("a.webm", b"")}).status_code == 422


# --- classic Streamlit recorder --------------------------------------------


def test_classic_widget_still_works_and_escapes_script_tags():
    evil = "</script><script>alert(1)</script>"
    page = http.get("/api/stt-widget", params={"key": evil, "time_limit": 5, "start_ms": 1, "question": evil})
    assert page.status_code == 200 and "<script>alert(1)" not in page.text
    http.post("/api/browser-transcript", json={"key": "k", "transcript": "hi"})
    assert http.get("/api/browser-transcript/k").json() == {"transcript": "hi"}
