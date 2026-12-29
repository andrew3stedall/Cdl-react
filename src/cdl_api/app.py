"""FastAPI application foundation."""

from sqlite3 import SQLITE_BUSY, SQLITE_LOCKED

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError

from cdl_api.contracts.common import ApiErrorResponse, ErrorCode
from cdl_api.repositories.factory import build_repositories
from cdl_api.routers.ai_connections import router as ai_connections_router
from cdl_api.routers.ai_execution import router as ai_execution_router
from cdl_api.routers.auth import router as auth_router
from cdl_api.routers.dashboard import router as dashboard_router
from cdl_api.routers.fdr import router as fdr_router
from cdl_api.routers.fpl_data import router as fpl_data_router
from cdl_api.routers.free_agency_draws import router as free_agency_draws_router
from cdl_api.routers.league import router as league_router
from cdl_api.routers.live_draft import router as live_draft_router
from cdl_api.routers.loans import router as loans_router
from cdl_api.routers.mcp import router as mcp_router
from cdl_api.routers.modernisation import router as modernisation_router
from cdl_api.routers.modernisation_competition_experience import router as competition_router
from cdl_api.routers.modernisation_history import router as history_router
from cdl_api.routers.modernisation_squad_movement import router as movement_router
from cdl_api.routers.modernisation_weekly import router as modernisation_weekly_router
from cdl_api.routers.oauth import router as oauth_router
from cdl_api.routers.preferences import router as preferences_router
from cdl_api.routers.private_scouting import router as private_scouting_router
from cdl_api.routers.rules import router as rules_router
from cdl_api.routers.squad import router as squad_router
from cdl_api.routers.team_selection import router as team_selection_router
from cdl_api.routers.workspace import router as workspace_router
from cdl_api.services.auth import AuthenticationService
from cdl_api.settings import DEFAULT_DEVELOPMENT_LOGIN_SECRET, get_settings
from cdl_api.staging_access import build_staging_access_middleware
from cdl_api.static_frontend import mount_static_frontend


async def _sqlite_operational_error(_request: Request, exc: OperationalError) -> JSONResponse:
    primary_error_code = getattr(exc.orig, "sqlite_errorcode", 0) & 0xFF
    if primary_error_code not in {SQLITE_BUSY, SQLITE_LOCKED}:
        raise exc
    error = ApiErrorResponse(
        code=ErrorCode.SERVER_ERROR,
        message="The local database is busy. Retry the request.",
    )
    return JSONResponse(status_code=503, content=error.model_dump())


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title=settings.app_name)
    if settings.repository_mode == "sqlite":
        app.add_exception_handler(OperationalError, _sqlite_operational_error)
    if settings.is_protected_environment:
        settings.validate_protected_environment()
        if settings.environment == "staging":
            if settings.development_login_secret == DEFAULT_DEVELOPMENT_LOGIN_SECRET:
                raise RuntimeError("Staging requires a non-default login secret.")
            if bool(settings.google_client_id) != bool(settings.google_allowed_email_set):
                raise RuntimeError(
                    "Staging Google sign-in requires both a client ID and an email allowlist."
                )
        repositories = build_repositories(settings)
        auth_service = AuthenticationService(
            repositories.users,
            repositories.sessions,
            settings.development_login_secret,
            settings.session_ttl_days,
            settings.commissioner_email_set,
            repositories.league_memberships,
        )
        app.middleware("http")(
            build_staging_access_middleware(
                settings,
                auth_service,
                repositories.league_memberships,
            )
        )
    app.include_router(auth_router, prefix=settings.api_prefix)
    app.include_router(ai_connections_router, prefix=settings.api_prefix)
    app.include_router(ai_execution_router, prefix=settings.api_prefix)
    app.include_router(oauth_router, prefix="")
    app.include_router(mcp_router, prefix="")
    app.include_router(dashboard_router, prefix=settings.api_prefix)
    app.include_router(fdr_router, prefix=settings.api_prefix)
    app.include_router(fpl_data_router, prefix=settings.api_prefix)
    app.include_router(preferences_router, prefix=settings.api_prefix)
    app.include_router(rules_router, prefix=settings.api_prefix)
    app.include_router(league_router, prefix=settings.api_prefix)
    app.include_router(modernisation_router, prefix=settings.api_prefix)
    app.include_router(modernisation_weekly_router, prefix=settings.api_prefix)
    app.include_router(movement_router, prefix=settings.api_prefix)
    app.include_router(competition_router, prefix=settings.api_prefix)
    app.include_router(history_router, prefix=settings.api_prefix)
    app.include_router(squad_router, prefix=settings.api_prefix)
    app.include_router(free_agency_draws_router, prefix=settings.api_prefix)
    app.include_router(private_scouting_router, prefix=settings.api_prefix)
    app.include_router(loans_router, prefix=settings.api_prefix)
    app.include_router(live_draft_router, prefix=settings.api_prefix)
    app.include_router(team_selection_router, prefix=settings.api_prefix)
    app.include_router(workspace_router, prefix=settings.api_prefix)

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get(f"{settings.api_prefix}/contracts/theme-presets")
    def theme_presets() -> list[dict[str, object]]:
        return [
            {
                "name": "teal-light",
                "label": "Teal · Light",
                "description": "A bright, restrained workspace with teal actions.",
                "is_default": False,
            },
            {
                "name": "teal-dark",
                "label": "Teal · Dark",
                "description": "A deep, low-contrast workspace for evening sessions.",
                "is_default": True,
            },
            {
                "name": "adaptive",
                "label": "Adaptive mode",
                "description": "Follows your device light or dark appearance setting.",
                "is_default": False,
            },
        ]

    mount_static_frontend(
        app,
        dist_dir=settings.frontend_dist_dir,
        api_prefix=settings.api_prefix,
    )
    return app


app = create_app()
