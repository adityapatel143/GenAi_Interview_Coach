"""The interview report as a PDF. Built in memory from what the browser sends; nothing is saved.

The browser works out the scores and averages, so the PDF always matches the page.
"""

import io
from html import escape
from pathlib import Path

from reportlab.lib.colors import HexColor
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFError, TTFont
from reportlab.platypus import (
    CondPageBreak,
    Flowable,
    HRFlowable,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
)

from .schemas import ReportQuestion, ReportRequest, ScoreRow

INK, MUTED, LINE = HexColor("#0c1d42"), HexColor("#55648a"), HexColor("#dde6f7")
BLUE, GOLD, RED = HexColor("#1b4fd8"), HexColor("#9a6c00"), HexColor("#c02626")
MARGIN = 18 * mm
PADDING = 6  # ReportLab insets the text this much inside the margins
WIDTH = A4[0] - 2 * MARGIN - 2 * PADDING

# PDF's built-in fonts cover Western European text. These symbols have plain equivalents.
_PLAIN = str.maketrans({
    "\u2192": "->", "\u2190": "<-", "\u2713": "+", "\u2714": "+", "\u25cb": "o", "\u25cf": "\u2022",
    "\u2212": "-", "\u2265": ">=", "\u2264": "<=", "\u2260": "!=", "\u2248": "~", "\u20b9": "Rs ",
    "\u00a0": " ", "\u202f": " ", "\u2009": " ", "\u2011": "-", "\u200b": "", "\ufeff": "",
})
# For other scripts, use a font the computer already has: macOS, then Windows, then Linux.
_WIDE_FONTS = (
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    "/Library/Fonts/Arial Unicode.ttf",
    "C:/Windows/Fonts/ARIALUNI.TTF",
    "C:/Windows/Fonts/arial.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
)


def _fits_builtin_font(text: str) -> bool:
    try:
        text.encode("cp1252")
    except UnicodeEncodeError:
        return False
    return True


def _wide_font() -> str | None:
    if "Wide" in pdfmetrics.getRegisteredFontNames():
        return "Wide"
    for path in _WIDE_FONTS:
        if Path(path).exists():
            try:
                pdfmetrics.registerFont(TTFont("Wide", path))
            except TTFError:
                continue
            return "Wide"
    return None


def _colour(score: float):
    return BLUE if score >= 6 else GOLD if score >= 4 else RED


def _number(value: float) -> str:
    return f"{value:.0f}" if float(value).is_integer() else f"{value:.1f}"


class _Bar(Flowable):
    """A score out of 10 as a thin bar."""

    def __init__(self, value: float, width: float):
        super().__init__()
        self.value, self.width, self.height = value, width, 7

    def draw(self):
        self.canv.setFillColor(LINE)
        self.canv.rect(0, 0, self.width, 5, stroke=0, fill=1)
        self.canv.setFillColor(BLUE)
        self.canv.rect(0, 0, self.width * max(0, min(10, self.value)) / 10, 5, stroke=0, fill=1)


class _Report:
    def __init__(self, data: ReportRequest):
        self.data = data
        wide = None if _fits_builtin_font(data.model_dump_json().translate(_PLAIN)) else _wide_font()
        self.wide = bool(wide)
        regular, bold = (wide, wide) if wide else ("Helvetica", "Helvetica-Bold")

        def style(name, size, lead, color=INK, font=regular, **extra):
            return ParagraphStyle(name, fontName=font, fontSize=size, leading=lead, textColor=color, **extra)

        self.title = style("title", 23, 28, font=bold, spaceAfter=5)
        self.h2 = style("h2", 15, 20, font=bold, spaceBefore=16, spaceAfter=2, keepWithNext=1)
        self.question = style("question", 12.5, 17, font=bold)
        self.label = style("label", 9.5, 13, font=bold, spaceBefore=8, spaceAfter=2, keepWithNext=1)
        self.body = style("body", 10, 14.5)
        self.muted = style("muted", 9.5, 13.5, MUTED)
        self.item = style("item", 10, 14.5, leftIndent=12, bulletIndent=2)
        self.right = style("right", 10, 14, font=bold, alignment=TA_RIGHT)
        self.big = style("big", 34, 38, font=bold)

    def text(self, value: str) -> str:
        """Plain text made safe for a Paragraph, which would otherwise read it as markup."""
        value = value.translate(_PLAIN)
        if not self.wide:
            value = value.encode("cp1252", "replace").decode("cp1252")
        return escape(value, quote=False).replace("\n", "<br/>")

    def p(self, value: str, style: ParagraphStyle) -> Paragraph:
        return Paragraph(self.text(value), style)

    def points(self, title: str, items: list[str], bullet: str = "\u2022") -> list:
        if not items:
            return []
        rows = [Paragraph(self.text(x), self.item, bulletText=bullet) for x in items]
        return [self.p(title, self.label), *rows]

    def bars(self, title: str, rows: list[ScoreRow], width: float) -> list:
        if not rows:
            return []
        bar, value = width * 0.42, width * 0.13
        table = Table(
            [[self.p(r.label, self.body), _Bar(r.value, bar), self.p(_number(r.value), self.right)] for r in rows],
            colWidths=[width - bar - value, bar, value], hAlign="LEFT",
        )
        table.setStyle([
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 0),
            ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 2),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
        ])
        return [self.p(title, self.label), table]

    def columns(self, left, right, widths: list[float]) -> Table:
        table = Table([[left, right]], colWidths=widths, hAlign="LEFT")
        table.setStyle([
            ("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0),
            ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
        ])
        return table

    def summary(self) -> list:
        d = self.data
        story = [
            self.p("Interview practice report", self.title),
            self.p(f"{d.date}  |  Level: {d.level}  |  {d.answered} of {d.total} questions answered  |  {d.scoring}", self.muted),
        ]
        if d.role:
            story.append(self.p(f"Role: {d.role}", self.muted))
        story += [Spacer(1, 12), HRFlowable(width="100%", color=LINE, thickness=0.8), Spacer(1, 12)]
        if d.score is not None:
            big = ParagraphStyle("score", parent=self.big, textColor=_colour(d.score))
            story.append(self.columns(
                [self.p(f"{d.score:.1f}", big), self.p("out of 10", self.muted)],
                [self.p(d.band, self.question), self.p(d.takeaway, self.body)],
                [WIDTH * 0.2, WIDTH * 0.8],
            ))
            half = WIDTH * 0.46
            story += [Spacer(1, 8), self.columns(
                self.bars("How you answered", d.dimensions, half) or "",
                self.bars("By topic", d.topics, half) or "",
                [WIDTH - half, half],
            )]
        return story

    def answer(self, q: ReportQuestion) -> list:
        if q.status == "scored":
            mark, colour = f"{_number(q.score)} / 10", _colour(q.score)
        else:
            mark = {"passed": "Passed", "not_reached": "Not reached", "not_scored": "Not scored"}[q.status]
            colour = MUTED
        head = self.columns(
            [self.p(q.topic, self.muted), self.p(f"{q.number}. {q.question}", self.question)],
            Paragraph(mark, ParagraphStyle("mark", parent=self.right, textColor=colour, fontSize=11.5)),
            [WIDTH * 0.83, WIDTH * 0.17],
        )
        body: list = []
        if q.answer:
            body += [self.p("Your answer", self.label), self.p(q.answer, self.body)]
        for turn in q.turns:
            body += [self.p(f"Follow-up: {turn.question}", self.label), self.p(turn.answer, self.body)]
        if q.facts:
            body += [Spacer(1, 3), self.p(q.facts, self.muted)]
        if q.feedback:
            body += [self.p("Feedback", self.label), self.p(q.feedback, self.body)]
        body += self.points("Covered", q.covered, "+")
        body += self.points("Missed" if q.answer else "A good answer includes", q.missed, "\u2013")
        body += self.points("What worked", q.strengths)
        body += self.points("Improve next", q.improvements)
        if q.example:
            body += [self.p("Example answer", self.label), self.p(q.example, self.body)]
        body += self.points("On camera", q.camera)
        rule = HRFlowable(width="100%", color=LINE, thickness=0.8, spaceBefore=12, spaceAfter=10)
        # The line and the question move to the next page with the start of the answer.
        rule.keepWithNext = 1
        head.keepWithNext = bool(body)
        return [rule, head, *body]

    def build(self) -> bytes:
        story = [*self.summary(), CondPageBreak(60 * mm), self.p("Question by question", self.h2)]
        for q in self.data.questions:
            story += self.answer(q)

        def footer(canvas, doc):
            canvas.setFont("Helvetica", 8.5)
            canvas.setFillColor(MUTED)
            canvas.drawString(MARGIN + PADDING, 10 * mm, "Interview Coach")
            canvas.drawRightString(A4[0] - MARGIN - PADDING, 10 * mm, f"Page {doc.page}")

        buffer = io.BytesIO()
        SimpleDocTemplate(
            buffer, pagesize=A4, leftMargin=MARGIN, rightMargin=MARGIN, topMargin=16 * mm,
            bottomMargin=20 * mm, title="Interview practice report", author="Interview Coach",
        ).build(story, onFirstPage=footer, onLaterPages=footer)
        return buffer.getvalue()


def to_pdf(data: ReportRequest) -> bytes:
    return _Report(data).build()
