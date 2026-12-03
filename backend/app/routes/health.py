from fastapi import APIRouter
router = APIRouter()
@router.get("/health")
def health():
    return {"data": {"status": "ok", "mode": "foundation"}, "error": None}
