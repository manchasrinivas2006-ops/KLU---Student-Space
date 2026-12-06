from typing import Literal, Protocol, runtime_checkable

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, HttpUrl, SecretStr


API_VERSION = 3


class ErpError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


class Option(BaseModel):
    value: str
    label: str


class LoginChallenge(BaseModel):
    id: str = Field(min_length=1, max_length=512)
    image_url: HttpUrl | None = None
    expires_at: AwareDatetime
    academic_years: list[Option]
    semesters_by_year: dict[str, list[Option]]


class LoginFeedback(BaseModel):
    challenge_id: str
    code: Literal['invalid_credentials', 'invalid_verification', 'invalid_mfa', 'challenge_expired',
                  'mfa_required', 'login_rejected', 'unavailable']


class SessionStatus(BaseModel):
    state: Literal['idle', 'awaiting_login', 'authenticated', 'expired', 'closed']
    message: str
    login_url: HttpUrl | None = None
    challenge: LoginChallenge | None = None
    feedback: LoginFeedback | None = None
    requires_mfa: bool = False


class LoginStatus(SessionStatus):
    mode: Literal['unconfigured', 'direct', 'relay']
    submit_url: HttpUrl | None = None
    api_version: int = API_VERSION


class LoginCredentials(BaseModel):
    model_config = ConfigDict(extra='forbid', hide_input_in_errors=True)
    challenge_id: str = Field(min_length=1, max_length=512)
    student_id: str = Field(min_length=1, max_length=250, repr=False)
    password: SecretStr = Field(min_length=1, max_length=1024, repr=False)
    verification_code: SecretStr = Field(min_length=1, max_length=250, repr=False)
    mfa_code: SecretStr | None = Field(default=None, max_length=250, repr=False)


class Period(BaseModel):
    model_config = ConfigDict(extra='forbid')
    academic_year: str = Field(min_length=1, max_length=250)


class Search(Period):
    semester: str = Field(min_length=1, max_length=250)
    refresh: bool = False


class Filters(BaseModel):
    academic_years: list[Option]
    semesters: list[Option]
    academic_year: str
    semester: str


class Mark(BaseModel):
    course_code: str | None = None
    course_name: str | None = None
    assessment_name: str | None = None
    maximum_marks: str | None = None
    obtained_marks: str | None = None
    weighted_marks: str | None = None
    weightage: str | None = None
    status: str | None = None
    question_marks: dict[str, str | None] = Field(default_factory=dict)


class LogoutResult(BaseModel):
    erp_logout_verified: bool
    message: str


class ErpAdapter(Protocol):
    """Implement with the official ERP UI or a university-approved integration."""

    async def connect(self) -> SessionStatus: ...
    async def status(self) -> SessionStatus: ...
    async def filters(self, year: str | None = None) -> Filters: ...
    async def fetch(self, selection: Search) -> list[Mark]: ...
    async def logout(self) -> LogoutResult: ...
    async def close(self) -> None: ...


@runtime_checkable
class ApprovedErpAdapter(ErpAdapter, Protocol):
    """A new instance owns one provider transaction and the resulting student session."""

    async def refresh_challenge(self) -> SessionStatus: ...


@runtime_checkable
class RelayedErpAdapter(ApprovedErpAdapter, Protocol):
    async def captcha(self, challenge_id: str) -> tuple[bytes, str]: ...
    async def submit_credentials(self, credentials: LoginCredentials) -> SessionStatus: ...
