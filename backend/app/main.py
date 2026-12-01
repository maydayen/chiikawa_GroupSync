from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.core.config import settings
from app.routes import health
app = FastAPI(title="GroupSync API", version="0.1.0")
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["GET"], allow_headers=["Authorization", "Content-Type"])
app.include_router(health.router, prefix="/api/v1")
