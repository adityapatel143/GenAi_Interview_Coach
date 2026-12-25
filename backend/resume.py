"""Read resumes into plain text, and write text back to Word. Nothing is saved on disk."""

import io
import re
import zipfile
from xml.etree import ElementTree
from xml.sax.saxutils import escape

from pypdf import PdfReader

MAX_BYTES = 5 * 1024 * 1024
MAX_CHARS = 20_000  # matches GenerateRequest.background
_MAX_PAGES = 20
_MAX_XML_BYTES = 10 * 1024 * 1024
_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


class ResumeError(ValueError):
    """The file cannot be used. The message is shown to the user."""


def _pdf(data: bytes) -> str:
    reader = PdfReader(io.BytesIO(data))
    if reader.is_encrypted and not reader.decrypt(""):
        raise ResumeError("This PDF is password-protected. Remove the password and try again.")
    return "\n".join(page.extract_text() or "" for page in reader.pages[:_MAX_PAGES])


def _docx(data: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        if archive.getinfo("word/document.xml").file_size > _MAX_XML_BYTES:
            raise ResumeError("This Word file is too large to read.")
        root = ElementTree.fromstring(archive.read("word/document.xml"))
    lines = []
    for paragraph in root.iter(f"{_W}p"):  # includes paragraphs inside tables
        parts = []
        for node in paragraph.iter():
            if node.tag == f"{_W}t":
                parts.append(node.text or "")
            elif node.tag in (f"{_W}tab", f"{_W}br"):
                parts.append(" ")
        lines.append("".join(parts))
    return "\n".join(lines)


_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_PHONE = re.compile(r"(?<![\w/])\+?\(?\d(?:[ .()\-]{0,3}\d){8,13}(?!\w)")  # 9-14 digits
_YEAR = re.compile(r"(?<!\d)(?:19|20)\d\d(?!\d)")


def _drop_phone(match: re.Match) -> str:
    """Keep runs of digits that are really dates, such as "01 2019 - 03 2021"."""
    text = match.group()
    is_dates = _YEAR.match(text) or len(_YEAR.findall(text)) > 1
    return text if is_dates else ""


def _clean(text: str) -> str:
    """Remove contact details, which interview questions never need, and tidy spacing."""
    text = _PHONE.sub(_drop_phone, _EMAIL.sub("", text.replace("\x00", "")))
    text = re.sub(r"[ \t\u00a0]+", " ", text)
    return re.sub(r"\s*\n\s*", "\n", text).strip()[:MAX_CHARS]


def extract(filename: str, data: bytes) -> str:
    if not data:
        raise ResumeError("This file is empty.")
    if len(data) > MAX_BYTES:
        raise ResumeError("This file is larger than 5 MB.")
    extension = filename.lower().rsplit(".", 1)[-1]
    try:
        if extension == "pdf":
            text = _pdf(data)
        elif extension == "docx":
            text = _docx(data)
        elif extension in ("txt", "md"):
            text = data.decode("utf-8-sig", errors="replace")
        else:
            raise ResumeError("Use a PDF, Word (.docx) or text file.")
    except ResumeError:
        raise
    except Exception as exc:  # parsers raise many types on damaged files
        raise ResumeError("This file could not be read. It may be damaged.") from exc
    text = _clean(text)
    if len(text) < 30:
        raise ResumeError(
            "No text was found. If this is a scan or an image, paste the text instead."
        )
    return text


# ---------------------------------------------------------------------------
# Writing Word files
# ---------------------------------------------------------------------------

_HEADING = re.compile(
    r"^(?:(?:professional |career |executive )?summary|profile|objective|about(?: me)?|"
    r"(?:(?:work|professional|relevant) )?experience|employment(?: history)?|"
    r"(?:(?:personal|academic|key) )?projects|education|(?:(?:technical|key|core) )?skills|"
    r"certifications?|achievements|awards|publications|languages|interests|volunteering):?$",
    re.IGNORECASE,
)
_CONTENT_TYPES = (
    '<?xml version="1.0" encoding="UTF-8"?>'
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-'
    'officedocument.wordprocessingml.document.main+xml"/></Types>'
)
_RELS = (
    '<?xml version="1.0" encoding="UTF-8"?>'
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/'
    'relationships/officeDocument" Target="word/document.xml"/></Relationships>'
)


def to_docx(text: str) -> bytes:
    """A plain, single-column Word file, which applicant tracking systems read well."""
    text = re.sub(r"[^\t\n\x20-\uD7FF\uE000-\uFFFD\U00010000-\U0010FFFF]", "", text)  # invalid in XML
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    body = []
    for i, line in enumerate(lines):
        # Sizes are in half-points, spacing in twentieths of a point.
        size, bold, before = (32, True, 0) if i == 0 else (26, True, 240) if _HEADING.match(line) else (21, False, 40)
        weight = "<w:b/>" if bold else ""
        body.append(
            f'<w:p><w:pPr><w:spacing w:before="{before}" w:after="40"/></w:pPr><w:r><w:rPr>'
            f'<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>{weight}<w:sz w:val="{size}"/></w:rPr>'
            f'<w:t xml:space="preserve">{escape(line)}</w:t></w:r></w:p>'
        )
    document = (
        f'<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="{_W[1:-1]}"><w:body>'
        f'{"".join(body)}<w:sectPr><w:pgMar w:top="1000" w:right="1080" w:bottom="1000" '
        'w:left="1080" w:header="700" w:footer="700" w:gutter="0"/></w:sectPr></w:body></w:document>'
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", _CONTENT_TYPES)
        archive.writestr("_rels/.rels", _RELS)
        archive.writestr("word/document.xml", document)
    return buffer.getvalue()
