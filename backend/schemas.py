"""Request and response models shared by the AI coach and practice mode."""

from typing import Literal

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
    done: bool = False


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
    focus: list[str] = Field(default_factory=list)  # topics to practise
    score: int | None = None  # 0-100, see review.fit_score


class Suggestion(BaseModel):
    """One edit to the resume. ``original`` and ``after`` quote its exact text."""

    action: Literal["add", "modify", "remove"]
    original: str = ""  # modify, remove: the text to change
    after: str = ""  # add: insert below the line holding this text, else at the end
    replacement: str = ""  # may hold [blanks] only the candidate can fill in
    reason: str = ""
    verify: bool = False  # the candidate must confirm it is true


class ReviewResult(BaseModel):
    suggestions: list[Suggestion] = Field(default_factory=list)


class ResumeText(BaseModel):
    text: str = Field(min_length=1, max_length=40_000)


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
