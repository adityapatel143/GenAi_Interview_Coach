"""Fit score, suggestion safety checks, practice-mode advice and the Word export."""

import pytest
from fastapi.testclient import TestClient

from backend import resume, review
from backend.main import app
from backend.schemas import Requirement, Suggestion

http = TestClient(app)
CV = (
    "Asha Rao\nSkills: Python, Docker\n\u2022 Worked on a reporting tool that is used by\n"
    "the finance team\n\u2022 Cut load time by 40%\nMarital status: single"
)


@pytest.fixture(autouse=True)
def no_key(monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)


def req(status, importance="must"):
    return Requirement(skill="x", status=status, importance=importance)


@pytest.mark.parametrize("requirements,score", [
    ([], None), ([req("shown")], 100), ([req("missing")], 0),
    ([req("shown"), req("partial"), req("missing")], 50),
    ([req("shown"), req("missing", "nice")], 67),
])
def test_fit_score(requirements, score):
    assert review.fit_score(requirements) == score


def check(**fields):
    return review.check([Suggestion(**fields)], CV)


def test_quotes_are_matched_across_line_breaks_and_returned_exactly():
    [s] = check(action="modify", original="Worked on a reporting tool that is used by the finance team.", replacement="Built it")
    assert s.original in CV and "\n" in s.original and not s.verify


@pytest.mark.parametrize("fields", [
    {"action": "modify", "original": "Led a team of ten", "replacement": "x"},
    {"action": "remove", "original": ""},
    {"action": "modify", "original": "Cut load time by 40%", "replacement": ""},
    {"action": "add", "replacement": "  "},
])
def test_unusable_suggestions_are_dropped(fields):
    assert check(**fields) == []


def test_overlapping_edits_keep_the_first():
    both = [Suggestion(action="remove", original="Cut load time by 40%"), Suggestion(action="modify", original="load time", replacement="y")]
    assert len(review.check(both, CV)) == 1


def test_invented_numbers_become_blanks_but_real_ones_stay():
    [s] = check(action="modify", original="Cut load time by 40%", replacement="Cut S3 load time by 40% for 2,000 users in [3] weeks")
    assert s.replacement == "Cut S3 load time by 40% for [number] users in [3] weeks"


def test_new_skills_need_checking():
    [known] = check(action="modify", original="Cut load time by 40%", replacement="Used Python to cut load time by 40%")
    [new] = check(action="modify", original="Cut load time by 40%", replacement="Used Kubernetes to cut load time by 40%")
    [added] = check(action="add", after="Skills: Python, Docker", replacement="- Mentoring: [who]")
    assert not known.verify and new.verify and added.verify
    assert added.after == "Skills: Python, Docker" and added.replacement == "Mentoring: [who]"


def test_new_claims_need_checking_but_blanks_do_not():
    def verify(text):
        return check(action="modify", original="Cut load time by 40%", replacement=text)[0].verify
    assert verify("Cut load time by 40%, ensuring high availability")
    assert not verify("Brought down load time by 40%, [who it helped, such as improved sales]")


def test_additions_are_never_finished_claims():
    [s] = check(action="add", replacement="Mentored junior developers.")
    assert s.replacement == "Mentored junior developers [where you did this and what came of it]"


def test_listed_skills_are_not_reported_missing():
    found = [Requirement(skill=s, status="missing") for s in ("Docker", "docker", "Kubernetes", "C++")]
    review.correct_missing(found, CV)
    assert [r.status for r in found] == ["partial", "partial", "missing", "missing"]


def test_practice_review_covers_all_three_actions():
    body = {"jd": "Python and Kubernetes", "background": CV}
    found = http.post("/api/resume-review", json=body).json()["suggestions"]
    by_action = {s["action"]: s for s in found}
    assert by_action["remove"]["original"] == "Marital status: single"
    assert by_action["modify"]["replacement"].startswith("[built, led or improved] a reporting tool")
    assert by_action["add"]["replacement"].startswith("Kubernetes") and "Skills" in by_action["add"]["after"]
    assert http.post("/api/match", json=body).json()["score"] == 50


def test_unfilled_blanks_earn_no_credit():
    def score(line):
        return http.post("/api/match", json={"jd": "Python and Kubernetes", "background": f"{CV}\n{line}"}).json()["score"]
    assert score("Kubernetes: [where you used it]") == 50
    assert score("Kubernetes: ran a cluster [GitHub]") == 100


def test_blanks_are_written_the_same_way():
    [s] = check(action="add", replacement="AWS: [Tool you used] in [AWS]")
    assert s.replacement == "AWS: [tool you used] in [AWS]"


def test_review_needs_both_texts():
    assert http.post("/api/resume-review", json={"jd": "x", "background": " "}).status_code == 422


def test_word_export_reads_back():
    r = http.post("/api/resume-docx", json={"text": "Asha <Rao> & Company Limited\n\nSkills\n\u2022 R&D\x07"})
    assert resume.extract("a.docx", r.content) == "Asha <Rao> & Company Limited\nSkills\n\u2022 R&D"
