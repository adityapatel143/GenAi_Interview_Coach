"""Resume upload tests, using small files built in memory."""

import io
import zipfile

import pytest
from fastapi.testclient import TestClient

from backend.main import app

http = TestClient(app)
LINE = "Built a chess engine in Python and deployed it on AWS"


def make_pdf(text: str) -> bytes:
    stream = f"BT /F1 12 Tf 50 700 Td ({text}) Tj ET".encode()
    objects = [
        b"<</Type/Catalog/Pages 2 0 R>>",
        b"<</Type/Pages/Kids[3 0 R]/Count 1>>",
        b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
        b"<</Length %d>>stream\n%s\nendstream" % (len(stream), stream),
        b"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    ]
    out, offsets = b"%PDF-1.4\n", []
    for n, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj%s\nendobj\n" % (n, body)
    xref = b"".join(b"%010d 00000 n \n" % o for o in offsets)
    return out + b"xref\n0 6\n0000000000 65535 f \n%strailer<</Size 6/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF" % (xref, len(out))


def make_docx(text: str) -> bytes:
    ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    cell = f"<w:p><w:r><w:t>{text}</w:t></w:r></w:p>"
    xml = f'<w:document xmlns:w="{ns}"><w:body><w:tbl><w:tr><w:tc>{cell}</w:tc></w:tr></w:tbl></w:body></w:document>'
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("word/document.xml", xml)
    return buffer.getvalue()


def upload(name: str, data: bytes):
    return http.post("/api/resume", files={"file": (name, data)})


@pytest.mark.parametrize("name,data", [
    ("cv.pdf", make_pdf(LINE)), ("CV.DOCX", make_docx(LINE)), ("cv.txt", LINE.encode()),
])
def test_reads_each_format(name, data):
    assert upload(name, data).json() == {"text": LINE}


def test_removes_contact_details_but_keeps_dates_and_numbers():
    text = upload("cv.txt", (
        "Asha Rao asha.rao+jobs@mail.example.com +91 98765 43210 (415) 555-2019\n"
        "Engineer 2019 - 2021, 2021-2023, 01 2019 - 03 2021. Served 1,200,000 users, cut cost 40%."
    ).encode()).json()["text"]
    assert "@" not in text and "98765" not in text and "555" not in text
    for kept in ("2019 - 2021", "2021-2023", "01 2019 - 03 2021", "1,200,000", "40%"):
        assert kept in text


@pytest.mark.parametrize("name,data,message", [
    ("cv.txt", b"", "empty"),
    ("cv.pdf", b"not a pdf", "could not be read"),
    ("cv.docx", b"not a zip", "could not be read"),
    ("cv.pdf", make_pdf(""), "No text"),
    ("cv.exe", b"MZ" * 40, "PDF, Word"),
    ("cv.txt", b"a" * (5 * 1024 * 1024 + 1), "5 MB"),
])
def test_unusable_files_are_explained(name, data, message):
    r = upload(name, data)
    assert r.status_code == 422 and message in r.json()["detail"]


def test_long_resumes_fit_the_question_request(monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    text = upload("cv.txt", ("skill " * 9000).encode()).json()["text"]
    r = http.post("/api/generate-questions", json={"jd": "dev", "level": "expert", "background": text})
    assert r.status_code != 422
