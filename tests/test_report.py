"""The PDF report, read back with pypdf."""

import io

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader

from backend import report
from backend.main import app

http = TestClient(app)
QUESTION = {
    "number": 1, "question": "How do you index <b>large</b> tables & why?", "topic": "SQL", "status": "scored", "score": 7,
    "answer": "First I\u2019d check the plan \u2014 then add an index.", "turns": [{"question": "And after?", "answer": "Measure again"}],
    "facts": "9 words", "feedback": "Solid.", "covered": ["Reads the plan"], "missed": ["Verifies"], "strengths": ["Clear"],
    "improvements": ["Add a number"], "example": "I run EXPLAIN.", "camera": ["Facing the screen 90% of the time"],
}
REPORT = {
    "date": "25 December 2026", "role": "Python developer", "level": "2-4 years", "scoring": "AI", "answered": 1, "total": 2,
    "score": 7, "band": "Good", "takeaway": "Work on depth.", "dimensions": [{"label": "Depth", "value": 5.5}],
    "topics": [{"label": "SQL", "value": 7}], "questions": [QUESTION],
}


def read(**changes):
    r = http.post("/api/report-pdf", json={**REPORT, **changes})
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf"
    pages = PdfReader(io.BytesIO(r.content)).pages
    return len(pages), " ".join(" ".join(p.extract_text() for p in pages).split())


def test_report_has_everything_from_the_page():
    pages, text = read()
    assert pages == 1
    for part in ("25 December 2026", "7.0", "Work on depth", "Depth", "5.5", "7 / 10", "I\u2019d check the plan \u2014 then",
                 "And after?", "Measure again", "Reads the plan", "Verifies", "Add a number", "I run EXPLAIN", "90%", "Page 1"):
        assert part in text, part


def test_text_is_never_read_as_markup():
    assert "<b>large</b> tables & why?" in read()[1]
    assert "<img src='x'/> </para>" in read(takeaway="<img src='x'/> </para>")[1]


@pytest.mark.parametrize("status,label", [("passed", "Passed"), ("not_reached", "Not reached"), ("not_scored", "Not scored")])
def test_unscored_questions(status, label):
    blank = {"number": 1, "question": "Q?", "status": status}
    assert label in read(score=None, dimensions=[], topics=[], questions=[blank])[1]


def test_very_long_answers_run_over_several_pages():
    long = {**QUESTION, "answer": "word " * 3900, "example": "x" * 5000}
    pages, text = read(questions=[long] * 3)
    assert pages > 5 and f"Page {pages}" in text


def test_symbols_and_other_scripts_do_not_break_it():
    assert "4 -> 9 at Rs 500" in read(takeaway="4 \u2192 9 at \u20b9500")[1]
    read(takeaway="\u0928\u092e\u0938\u094d\u0924\u0947 \u4f60\u597d \U0001f680")


def test_without_a_wide_font_unknown_letters_become_question_marks(monkeypatch):
    monkeypatch.setattr(report, "_wide_font", lambda: None)
    assert "Hi ??" in read(takeaway="Hi \u4f60\u597d")[1]


def test_nothing_sticks_out_past_the_margins():
    r = http.post("/api/report-pdf", json={**REPORT, "questions": [QUESTION] * 4})
    edge = report.A4[0] - report.MARGIN - report.PADDING
    right_edges = []

    def visit(text, _cm, tm, font, size):
        if font and text.strip():
            width = report.pdfmetrics.stringWidth(text.strip(), font["/BaseFont"].lstrip("/"), size)
            right_edges.append(tm[4] + width)

    for page in PdfReader(io.BytesIO(r.content)).pages:
        page.extract_text(visitor_text=visit)
    assert right_edges and max(right_edges) <= edge + 1


def test_short_questions_share_a_page():
    passed = {"number": 1, "question": "Q?", "status": "passed", "missed": ["a", "b"]}
    assert read(questions=[passed] * 5)[0] == 1
