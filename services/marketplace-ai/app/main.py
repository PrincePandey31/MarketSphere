import os
import secrets
import logging
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from .pricing import PricingInput, PricingOutput, calculate
from .feed import FeedInput, process

app = FastAPI(title="MarketSphere Pricing and Feed Engine", version="0.1.0")
logger = logging.getLogger("marketsphere.pricing")


def require_internal_key(x_service_key: str = Header(default="")) -> None:
    expected = os.getenv("MARKETSPHERE_SERVICE_KEY", "")
    if len(expected) < 32:
        raise HTTPException(503, "Service key not configured")
    if not secrets.compare_digest(x_service_key.encode(), expected.encode()):
        raise HTTPException(401, "Unauthorized service request")


@app.exception_handler(RequestValidationError)
async def invalid_input(_request: Request, exc: RequestValidationError):
    return JSONResponse(status_code=422, content={"detail": "Invalid request", "fields": [list(e["loc"]) for e in exc.errors()]})


@app.get("/health")
def health():
    return {"status": "healthy", "service": "marketsphere-pricing"}


@app.get("/ready")
def ready():
    configured = len(os.getenv("MARKETSPHERE_SERVICE_KEY", "")) >= 32
    return JSONResponse(status_code=200 if configured else 503, content={"status": "ready" if configured else "unavailable"})


@app.post("/v1/pricing/quote", response_model=PricingOutput, dependencies=[Depends(require_internal_key)])
def quote(data: PricingInput):
    return calculate(data)


@app.post("/v1/feeds/normalize", dependencies=[Depends(require_internal_key)])
def normalize_feed(data: FeedInput):
    try:
        result = process(data)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    logger.info("feed accepted=%s rejected=%s duplicates=%s", result["accepted"], result["rejected"], result["duplicates"])
    return result

from .discovery import router as discovery_router
app.include_router(discovery_router, dependencies=[Depends(require_internal_key)])
