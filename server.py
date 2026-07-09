"""
NutriCanada Community Feedback - FastAPI backend

Everything lives in ONE file: recipes.json. Each entry is a recipe
from the Canada Food Guide dataset (name, ingredients, servings, etc.)
plus two fields the extension reads/writes directly:

  "ratings": list of {"username": str, "rating": int} - one entry per
             user. Submitting again updates that user's existing entry
             instead of adding a new one, so each user counts once
             toward the average.
  "comments": list of comment objects:
      {
        "id": "c_a1b2c3d4",
        "username": "Jane",
        "text": "Great recipe!",
        "likes": 2,
        "replies": [
          {"username": "Louis", "text": "Agreed!"}
        ]
      }

Usernames are just a display name typed once in the browser - there is
no login or password. Ownership (for editing/deleting a comment, or
updating your own rating) is checked by matching that display name,
which is a deliberate simplification: nothing here is meant to be a
real authentication system. No timestamps, no database.

Setup:
  1. pip install -r requirements.txt
  2. python server.py
     (recipes.json must already exist next to this file)
"""
import json
import os
import threading
import uuid
from typing import List, Optional
from urllib.parse import urlsplit, urlunsplit

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

DATA_FILE = os.environ.get(
    "RECIPES_DATA_PATH",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "recipes.json"),
)

# Guards read-modify-write access to recipes.json so two near-simultaneous
# requests can't clobber each other's changes.
_lock = threading.Lock()


def _normalize_url(url: str) -> str:
    """Strips query string/fragment and trailing slash so that
    '.../turkey-chili.html?utm=x' and '.../turkey-chili.html/' both match
    the dataset key '.../turkey-chili.html'."""
    parts = urlsplit(url)
    path = parts.path.rstrip("/")
    return urlunsplit((parts.scheme, parts.netloc, path, "", ""))


def _read_data() -> dict:
    if not os.path.exists(DATA_FILE):
        raise RuntimeError(
            f"{DATA_FILE} not found. This file holds the recipe dataset "
            "plus community feedback - it must exist before starting the server."
        )
    with open(DATA_FILE, "r", encoding="utf-8") as f:
        return json.load(f)


def _write_data(data: dict) -> None:
    with open(DATA_FILE, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)


# Fail fast on startup if the dataset is missing, rather than on first request.
_read_data()


def _get_recipe(data: dict, url: str) -> dict:
    recipe = data.get(_normalize_url(url))
    if recipe is None:
        raise HTTPException(status_code=404, detail="Unknown recipe URL")
    return recipe


def _find_comment(recipe: dict, comment_id: str) -> dict:
    for c in recipe.get("comments", []):
        if c["id"] == comment_id:
            return c
    raise HTTPException(status_code=404, detail="Comment not found")


def _stats_from_ratings(ratings: list) -> dict:
    if not ratings:
        return {"average": 0.0, "count": 0}
    values = [r["rating"] for r in ratings]
    return {"average": round(sum(values) / len(values), 1), "count": len(values)}


# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------

class RatingIn(BaseModel):
    url: str
    username: str = Field(..., min_length=1, max_length=50)
    rating: int = Field(..., ge=1, le=5)


class StatsOut(BaseModel):
    average: float
    count: int


class UserRatingOut(BaseModel):
    rating: Optional[int] = None


class CommentIn(BaseModel):
    url: str
    username: str = Field(..., min_length=1, max_length=50)
    comment: str = Field(..., min_length=1, max_length=500)


class CommentEditIn(BaseModel):
    url: str
    username: str = Field(..., min_length=1, max_length=50)
    comment: str = Field(..., min_length=1, max_length=500)


class LikeIn(BaseModel):
    url: str


class ReplyIn(BaseModel):
    url: str
    username: str = Field(..., min_length=1, max_length=50)
    text: str = Field(..., min_length=1, max_length=500)


class ReplyOut(BaseModel):
    username: str
    text: str


class CommentOut(BaseModel):
    id: str
    username: str
    text: str
    likes: int
    replies: List[ReplyOut]


# ---------------------------------------------------------------------------
# App
# ---------------------------------------------------------------------------

app = FastAPI(title="NutriCanada Community Feedback API")

# The extension's content script runs on canada.ca and calls this API
# directly (no cookies/credentials are sent), so a permissive CORS
# policy is fine here.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def health():
    return {"status": "online"}


# ---- Ratings ----------------------------------------------------------------

@app.get("/api/recipes/stats", response_model=StatsOut)
def get_stats(url: str):
    with _lock:
        data = _read_data()
        recipe = _get_recipe(data, url)
        ratings = recipe.get("ratings", [])
    return _stats_from_ratings(ratings)


@app.get("/api/recipes/rating", response_model=UserRatingOut)
def get_user_rating(url: str, username: str):
    """Lets the UI show 'You rated this X stars' instead of a blank
    Rate button when this user has already rated the recipe."""
    with _lock:
        data = _read_data()
        recipe = _get_recipe(data, url)
        for r in recipe.get("ratings", []):
            if r["username"] == username.strip():
                return {"rating": r["rating"]}
    return {"rating": None}


@app.post("/api/ratings", response_model=StatsOut)
def add_rating(payload: RatingIn):
    username = payload.username.strip()
    if not username:
        raise HTTPException(status_code=400, detail="Username cannot be empty")

    with _lock:
        data = _read_data()
        recipe = _get_recipe(data, payload.url)
        ratings = recipe.setdefault("ratings", [])

        existing = next((r for r in ratings if r["username"] == username), None)
        if existing:
            existing["rating"] = payload.rating  # one rating per user - update in place
        else:
            ratings.append({"username": username, "rating": payload.rating})

        _write_data(data)
        stats = _stats_from_ratings(ratings)
    return stats


# ---- Comments -----------------------------------------------------------------

@app.get("/api/recipes/comments", response_model=List[CommentOut])
def get_comments(url: str):
    with _lock:
        data = _read_data()
        recipe = _get_recipe(data, url)
        comments = recipe.get("comments", [])
    return list(reversed(comments))  # newest first


@app.post("/api/comments", response_model=List[CommentOut])
def add_comment(payload: CommentIn):
    stripped = payload.comment.strip()
    username = payload.username.strip()
    if not stripped:
        raise HTTPException(status_code=400, detail="Comment cannot be empty")
    if not username:
        raise HTTPException(status_code=400, detail="Username cannot be empty")

    with _lock:
        data = _read_data()
        recipe = _get_recipe(data, payload.url)
        new_comment = {
            "id": "c_" + uuid.uuid4().hex[:8],
            "username": username,
            "text": stripped,
            "likes": 0,
            "replies": [],
        }
        recipe.setdefault("comments", []).append(new_comment)
        _write_data(data)
        comments = recipe["comments"]
    return list(reversed(comments))


@app.put("/api/comments/{comment_id}", response_model=List[CommentOut])
def edit_comment(comment_id: str, payload: CommentEditIn):
    stripped = payload.comment.strip()
    username = payload.username.strip()
    if not stripped:
        raise HTTPException(status_code=400, detail="Comment cannot be empty")

    with _lock:
        data = _read_data()
        recipe = _get_recipe(data, payload.url)
        comment = _find_comment(recipe, comment_id)
        if comment["username"] != username:
            raise HTTPException(status_code=403, detail="You can only edit your own comment")
        comment["text"] = stripped
        _write_data(data)
        comments = recipe["comments"]
    return list(reversed(comments))


@app.delete("/api/comments/{comment_id}", response_model=List[CommentOut])
def delete_comment(comment_id: str, url: str, username: str):
    username = username.strip()
    with _lock:
        data = _read_data()
        recipe = _get_recipe(data, url)
        comment = _find_comment(recipe, comment_id)
        if comment["username"] != username:
            raise HTTPException(status_code=403, detail="You can only delete your own comment")
        recipe["comments"] = [c for c in recipe["comments"] if c["id"] != comment_id]
        _write_data(data)
        comments = recipe["comments"]
    return list(reversed(comments))


@app.post("/api/comments/{comment_id}/like", response_model=List[CommentOut])
def like_comment(comment_id: str, payload: LikeIn):
    with _lock:
        data = _read_data()
        recipe = _get_recipe(data, payload.url)
        comment = _find_comment(recipe, comment_id)
        comment["likes"] = comment.get("likes", 0) + 1
        _write_data(data)
        comments = recipe["comments"]
    return list(reversed(comments))


@app.post("/api/comments/{comment_id}/reply", response_model=List[CommentOut])
def reply_to_comment(comment_id: str, payload: ReplyIn):
    stripped = payload.text.strip()
    username = payload.username.strip()
    if not stripped:
        raise HTTPException(status_code=400, detail="Reply cannot be empty")
    if not username:
        raise HTTPException(status_code=400, detail="Username cannot be empty")

    with _lock:
        data = _read_data()
        recipe = _get_recipe(data, payload.url)
        comment = _find_comment(recipe, comment_id)
        comment.setdefault("replies", []).append({"username": username, "text": stripped})
        _write_data(data)
        comments = recipe["comments"]
    return list(reversed(comments))


if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("PORT", 8000))
    print(f"Server starting on port {port}")
    uvicorn.run(app, host="0.0.0.0", port=port)
