import os
import json
from typing import Any, Dict, List, Literal

from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

try:
    from groq import Groq
except Exception:
    Groq = None

try:
    from langgraph.graph import StateGraph, END
except Exception:
    StateGraph = None
    END = "__end__"


TEXT_MODEL = os.getenv("GROQ_TEXT_MODEL", "llama-3.3-70b-versatile")
VISION_MODEL = os.getenv("GROQ_VISION_MODEL", "llama-3.2-11b-vision-preview")
INTERNAL_SECRET = os.getenv("AI_INTERNAL_SECRET", "")


class CommandRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    role: str = "admin"
    context: Dict[str, Any] = Field(default_factory=dict)


class VisionRequest(BaseModel):
    classroomId: str | None = None
    imageUrls: List[str] = Field(default_factory=list)


class PredictiveRequest(BaseModel):
    classroomId: str | None = None
    history: List[Dict[str, Any]] = Field(default_factory=list)


class BookingIntentRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)


class MaintenanceSummaryRequest(BaseModel):
    openIssues: List[Dict[str, Any]] = Field(default_factory=list)
    overdueCount: int = 0
    workOrders: List[Dict[str, Any]] = Field(default_factory=list)
    categoryCounts: Dict[str, int] = Field(default_factory=dict)


class SafetyReviewRequest(BaseModel):
    issue: Dict[str, Any] = Field(default_factory=dict)


class MonitorRequest(BaseModel):
    today: str | None = None
    overdueIssues: List[Dict[str, Any]] = Field(default_factory=list)
    openWorkOrders: List[Dict[str, Any]] = Field(default_factory=list)
    classrooms: List[Dict[str, Any]] = Field(default_factory=list)


app = FastAPI(title="CampusIQ AI Service", version="1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[],
    allow_methods=["POST"],
    allow_headers=["*"],
)


def verify_internal(secret: str | None):
    if INTERNAL_SECRET and secret != INTERNAL_SECRET:
        raise HTTPException(status_code=401, detail="Unauthorized internal AI request")


def groq_client():
    api_key = os.getenv("GROQ_API_KEY")
    if not api_key:
        raise HTTPException(status_code=503, detail="Groq is not configured")
    if Groq is None:
        raise HTTPException(status_code=503, detail="Groq SDK is not installed")
    return Groq(api_key=api_key)


def verify_model(client: Any, model_id: str) -> bool:
    try:
        models = client.models.list()
        available = {getattr(model, "id", "") for model in getattr(models, "data", [])}
        return model_id in available
    except Exception:
        return True


def chat_json(prompt: str, context: Dict[str, Any]) -> str:
    client = groq_client()
    if not verify_model(client, TEXT_MODEL):
        raise HTTPException(status_code=503, detail=f"Configured Groq text model '{TEXT_MODEL}' is unavailable")
    try:
        completion = client.chat.completions.create(
            model=TEXT_MODEL,
            temperature=0.2,
            max_tokens=700,
            messages=[
                {"role": "system", "content": "Use only the supplied MongoDB context. Never invent data. Answer concisely and identify values as factual or uncertain."},
                {"role": "user", "content": prompt + "\nCONTEXT_JSON:\n" + json.dumps(context, default=str)[:22000]},
            ],
        )
        return completion.choices[0].message.content or ""
    except Exception as error:
        message = str(error)
        if "429" in message or "rate" in message.lower():
            raise HTTPException(status_code=429, detail="Groq quota or rate limit reached. Please try again later.")
        raise HTTPException(status_code=502, detail="Groq text analysis failed")


def build_orchestrator():
    if StateGraph is None:
        return None

    graph = StateGraph(dict)

    def orchestrator(state: Dict[str, Any]):
        message = str(state.get("message", "")).lower()
        required: List[str] = []
        if any(term in message for term in ("book", "available", "capacity", "room")):
            required.append("smart_booking")
        if any(term in message for term in ("maintenance", "complaint", "issue", "technician", "work order")):
            required.append("maintenance")
            required.append("maintenance_coordinator")
        if any(term in message for term in ("critical", "safety", "hazard", "inspection")):
            required.append("safety")
        if any(term in message for term in ("staff", "technician", "allocation", "assign")):
            required.append("staff_allocation")
        if any(term in message for term in ("risk", "predict", "failure", "historical")):
            required.append("predictive_maintenance")
        if not required:
            required.append("campus_monitor")
        return {**state, "required_agents": required}

    def answer(state: Dict[str, Any]):
        prompt = (
            "Act as the Campus Orchestrator. Invoke only these required agent perspectives: "
            + ", ".join(state["required_agents"])
            + ". Answer the request using only supplied MongoDB context; preserve privacy. "
            "Return a concise result. Request: "
            + state["message"]
        )
        return {**state, "answer": chat_json(prompt, state["context"])}

    graph.add_node("orchestrator", orchestrator)
    graph.add_node("answer", answer)
    graph.set_entry_point("orchestrator")
    graph.add_edge("orchestrator", "answer")
    graph.add_edge("answer", END)
    return graph.compile()


@app.get("/health")
def health():
    return {"success": True, "status": "ok", "textModel": TEXT_MODEL, "visionModel": VISION_MODEL}


@app.post("/command")
def command(request: CommandRequest, x_internal_secret: str | None = Header(default=None)):
    verify_internal(x_internal_secret)
    graph = build_orchestrator()
    if graph is not None:
        state = graph.invoke({
            "message": request.message,
            "context": request.context,
            "role": request.role,
        })
        return {"success": True, "answer": state["answer"], "agents": state["required_agents"]}
    prompt = (
        "Act as the Campus Orchestrator. Route this request conceptually to the smallest needed agent and answer it "
        "using only context. Preserve privacy and do not expose personal data. Request: " + request.message
    )
    return {"success": True, "answer": chat_json(prompt, request.context)}


@app.post("/vision")
def vision(request: VisionRequest, x_internal_secret: str | None = Header(default=None)):
    verify_internal(x_internal_secret)
    if not request.imageUrls:
        raise HTTPException(status_code=400, detail="At least one image URL is required")
    client = groq_client()
    if not VISION_MODEL:
        raise HTTPException(
            status_code=503,
            detail="No Groq vision-capable model is configured or available for this account",
        )
    if not verify_model(client, VISION_MODEL):
        raise HTTPException(status_code=503, detail=f"Configured Groq vision model '{VISION_MODEL}' is unavailable")
    content: List[Dict[str, Any]] = [
        {"type": "text", "text": "Analyze the visible infrastructure damage. Return JSON only with category, priority, description, safety_concern, confidence, requires_human_review. Never claim proof of a safety condition."},
    ]
    for url in request.imageUrls[:5]:
        content.append({"type": "image_url", "image_url": {"url": url}})
    try:
        completion = client.chat.completions.create(
            model=VISION_MODEL,
            temperature=0.1,
            max_tokens=500,
            response_format={"type": "json_object"},
            messages=[{"role": "user", "content": content}],
        )
        raw = completion.choices[0].message.content or "{}"
        try:
            result = json.loads(raw)
        except json.JSONDecodeError:
            result = {"category": "Other", "priority": "Medium", "description": raw[:500], "safety_concern": False, "confidence": 0.0, "requires_human_review": True}
        result["requires_human_review"] = True
        return result
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=502, detail="Groq vision analysis failed")


@app.post("/predictive-maintenance")
def predictive(request: PredictiveRequest, x_internal_secret: str | None = Header(default=None)):
    verify_internal(x_internal_secret)
    if len(request.history) < 3:
        return {
            "success": True,
            "riskCategory": "Insufficient data",
            "estimate": None,
            "patterns": [],
            "recommendation": "Collect at least three historical maintenance records before estimating risk.",
            "guarantee": False,
        }
    categories: Dict[str, int] = {}
    for record in request.history:
        category = str(record.get("action", "Unknown"))
        categories[category] = categories.get(category, 0) + 1
    repeated = max(categories, key=categories.get) if categories else "Unknown"
    return {
        "success": True,
        "riskCategory": "Historical review recommended",
        "estimate": {"historicalRecordCount": len(request.history), "mostRepeatedAction": repeated},
        "patterns": [{"action": key, "count": value} for key, value in sorted(categories.items(), key=lambda item: item[1], reverse=True)[:5]],
        "recommendation": "Schedule an inspection based on the repeated maintenance patterns; this is not a guaranteed failure prediction.",
        "guarantee": False,
    }


@app.post("/monitor")
def monitor(request: MonitorRequest, x_internal_secret: str | None = Header(default=None)):
    verify_internal(x_internal_secret)
    summary = (
        f"Campus monitoring for {request.today or 'today'}: "
        f"{len(request.overdueIssues)} overdue issue records, "
        f"{len(request.openWorkOrders)} open work orders, and "
        f"{len(request.classrooms)} active classrooms."
    )
    return {
        "success": True,
        "summary": summary,
        "overdueCount": len(request.overdueIssues),
        "openWorkOrderCount": len(request.openWorkOrders),
        "activeClassroomCount": len(request.classrooms),
    }


@app.post("/booking-intent")
def booking_intent(request: BookingIntentRequest, x_internal_secret: str | None = Header(default=None)):
    verify_internal(x_internal_secret)
    import re
    text = request.message.strip()
    lower = text.lower()

    capacity = None
    capacity_match = re.search(r"(\d{1,3})\s*(?:students|people|capacity|seats)", lower)
    if capacity_match:
        capacity = int(capacity_match.group(1))

    date_match = re.search(r"\b(\d{4}-\d{2}-\d{2})\b", text)
    time_matches = re.findall(r"\b([01]?\d|2[0-3]):[0-5]\d\b", text)

    facilities = []
    for facility in ("projector", "computer", "smart board", "air conditioning", "wifi", "audio system"):
        if facility in lower:
            facilities.append(facility)

    start_time = None
    end_time = None
    if len(time_matches) >= 2:
        start_time = time_matches[0].zfill(5)
        end_time = time_matches[1].zfill(5)
    else:
        range_match = re.search(r"\b([01]?\d|2[0-3]):[0-5]\d\s*(?:-|to)\s*([01]?\d|2[0-3]):[0-5]\d\b", text)
        if range_match:
            start_time = range_match.group(1).zfill(5)
            end_time = range_match.group(2).zfill(5)

    return {
        "capacity": capacity,
        "facilities": facilities,
        "departmentId": None,
        "buildingId": None,
        "floorId": None,
        "date": date_match.group(1) if date_match else None,
        "startTime": start_time,
        "endTime": end_time,
        "requiresConfirmation": True,
    }


@app.post("/maintenance-summary")
def maintenance_summary(request: MaintenanceSummaryRequest, x_internal_secret: str | None = Header(default=None)):
    verify_internal(x_internal_secret)
    top_categories = sorted(request.categoryCounts.items(), key=lambda item: item[1], reverse=True)[:5]
    return {
        "success": True,
        "summary": (
            f"{len(request.openIssues)} open maintenance issues, "
            f"{request.overdueCount} overdue by at least 7 days, and "
            f"{len(request.workOrders)} active work orders."
        ),
        "topCategories": [{"category": category, "count": count} for category, count in top_categories],
    }


@app.post("/safety-review")
def safety_review(request: SafetyReviewRequest, x_internal_secret: str | None = Header(default=None)):
    verify_internal(x_internal_secret)
    issue = request.issue
    category = str(issue.get("category", "")).lower()
    priority = str(issue.get("priority", "")).lower()
    hazardous = "electrical" in category or "structural" in category or priority == "critical"
    return {
        "success": True,
        "hazardFlagged": hazardous,
        "restrictRecommended": hazardous,
        "requiresHumanInspection": hazardous,
        "roomClearedByAgent": False,
        "disclaimer": "This is a deterministic triage signal, not proof of an unsafe condition.",
    }

