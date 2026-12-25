"""Request and response models shared by the AI coach and practice mode."""

from typing import Annotated, Literal

from pydantic import BaseModel, Field, field_validator

Level = Literal["fresher", "beginner", "intermediate", "expert"]
InterviewType = Literal["mixed", "technical", "behavioural", "system_design"]


class GenerateRequest(BaseModel):
    jd: str = Field(min_length=1, max_length=20_000)
    level: Level
    num_questions: int = Field(default=5, ge=1, le=10)
    interview_type: InterviewType = "mixed"
    background: str = Field(default="", max_length=20_000)
    focus_topics: list[str] = Field(default_factory=list, max_length=10)
    avoid: list[str] = Field(default_factory=list, max_length=60)


class Question(BaseModel):
    id: int
    question: str
    time_limit: int = 90  # seconds
    topic: str = "General"
    kind: str = "technical"
    hints: list[str] = Field(default_factory=list)
    key_points: list[str] = Field(default_factory=list)


class GenerateResponse(BaseModel):
    questions: list[Question]


class Turn(BaseModel):
    """One follow-up question and the reply to it."""

    question: str = Field(max_length=4_000)
    answer: str = Field(max_length=20_000)


class FollowUpRequest(BaseModel):
    question: str = Field(max_length=4_000)
    answer: str = Field(max_length=20_000)
    turns: list[Turn] = Field(default_factory=list, max_length=5)
    max_turns: int = Field(default=3, ge=1, le=5)
    key_points: list[str] = Field(default_factory=list, max_length=12)
    level: str = "intermediate"
    style: Literal["friendly", "neutral", "tough"] = "neutral"


class FollowUpResponse(BaseModel):
    """``done`` means the interviewer has heard enough and moves on."""

    follow_up: str = ""
    done: bool = Field(default=False, json_schema_extra={"set_by_server": True})


class MatchRequest(BaseModel):
    jd: str = Field(min_length=1, max_length=20_000)
    background: str = Field(min_length=1, max_length=20_000)


class Requirement(BaseModel):
    skill: str
    status: Literal["shown", "partial", "missing"]
    importance: Literal["must", "nice"] = "must"
    note: str = ""


class MatchResult(BaseModel):
    summary: str
    requirements: list[Requirement] = Field(default_factory=list)
    likely_questions: list[str] = Field(default_factory=list)
    # Both set by the server, never by the model:
    focus: list[str] = Field(default_factory=list, json_schema_extra={"set_by_server": True})  # topics to practise
    score: int | None = Field(default=None, json_schema_extra={"set_by_server": True})  # 0-100, see review.fit_score


class Suggestion(BaseModel):
    """One edit to the resume. ``original`` and ``after`` quote its exact text."""

    action: Literal["add", "modify", "remove"]
    original: str = ""  # modify, remove: the text to change
    after: str = ""  # add: insert below the line holding this text, else at the end
    replacement: str = ""  # may hold [blanks] only the candidate can fill in
    reason: str = ""
    # The candidate must confirm it is true.
    verify: bool = Field(default=False, json_schema_extra={"set_by_server": True})


class ReviewResult(BaseModel):
    suggestions: list[Suggestion] = Field(default_factory=list)


class ResumeText(BaseModel):
    text: str = Field(min_length=1, max_length=40_000)


class CameraRequest(BaseModel):
    """Stills the user chose to send. Never a video."""

    frames: list[Annotated[str, Field(max_length=300_000, pattern=r"^data:image/jpeg;base64,[A-Za-z0-9+/=]+$")]] = Field(
        min_length=1, max_length=6
    )
    question: str = Field(default="", max_length=4_000)
    notes: list[Annotated[str, Field(max_length=300)]] = Field(default_factory=list, max_length=10)


class CameraComment(BaseModel):
    topic: str
    note: str


class CameraComments(BaseModel):
    comments: list[CameraComment]


class Delivery(BaseModel):
    """Measured in the browser while the candidate speaks."""

    fillers: int = Field(default=0, ge=0)
    wpm: int | None = Field(default=None, ge=0)


class EvaluateRequest(BaseModel):
    question: str = Field(max_length=4_000)
    answer: str = Field(max_length=20_000)
    level: str
    jd_context: str = ""
    key_points: list[str] = Field(default_factory=list, max_length=12)
    turns: list[Turn] = Field(default_factory=list, max_length=5)
    delivery: Delivery | None = None


def _clamp(value: float) -> int:
    return max(0, min(10, round(float(value))))


class Dimensions(BaseModel):
    """Four sub-scores, each 0-10."""

    accuracy: int = 0
    depth: int = 0
    structure: int = 0
    clarity: int = 0

    _clamp_all = field_validator("*", mode="before")(_clamp)


class EvaluateResult(BaseModel):
    score: int  # 0-10
    feedback: str
    strengths: list[str] = Field(default_factory=list)
    improvements: list[str] = Field(default_factory=list)
    dimensions: Dimensions = Field(default_factory=Dimensions)
    covered_points: list[str] = Field(default_factory=list)
    missed_points: list[str] = Field(default_factory=list)
    model_answer: str = ""

    _clamp_score = field_validator("score", mode="before")(_clamp)


# --- PDF report -------------------------------------------------------------

Line = Annotated[str, Field(max_length=2_000)]
Text = Annotated[str, Field(max_length=20_000)]


class ScoreRow(BaseModel):
    label: Line
    value: float = Field(ge=0, le=10)


class ReportQuestion(BaseModel):
    number: int
    question: Annotated[str, Field(max_length=4_000)]
    topic: Line = ""
    status: Literal["scored", "passed", "not_reached", "not_scored"]
    score: float = Field(default=0, ge=0, le=10)
    answer: Text = ""
    turns: list[Turn] = Field(default_factory=list, max_length=5)
    facts: Line = ""
    feedback: Text = ""
    covered: list[Line] = Field(default_factory=list, max_length=20)
    missed: list[Line] = Field(default_factory=list, max_length=20)
    strengths: list[Line] = Field(default_factory=list, max_length=20)
    improvements: list[Line] = Field(default_factory=list, max_length=20)
    example: Text = ""
    camera: list[Line] = Field(default_factory=list, max_length=60)


class ReportRequest(BaseModel):
    date: Line
    role: Line = ""
    level: Line
    scoring: Line
    answered: int
    total: int
    score: float | None = Field(default=None, ge=0, le=10)
    band: Line = ""
    takeaway: Line = ""
    dimensions: list[ScoreRow] = Field(default_factory=list, max_length=10)
    topics: list[ScoreRow] = Field(default_factory=list, max_length=20)
    questions: list[ReportQuestion] = Field(max_length=20)
