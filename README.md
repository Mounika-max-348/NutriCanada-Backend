# NutriCanada Community Feedback

Rate and comment on Canada Food Guide recipes, right on the recipe
page. Everything - recipe content, ratings, comments, likes, replies -
lives in one file: `recipes.json`. No database, no accounts, no
passwords, no timestamps.

## IMPORTANT: set your backend URL before using this on more than one computer

Open `storage.js` and replace this line:

```js
const API = "https://YOUR-RENDER-APP-NAME.onrender.com/api";
```

with your actual deployed Render URL (check your Render dashboard).
**Every install of the extension, on every computer, must point at
the SAME url.** If it's still pointing at `localhost:8000` (or each
install has a different URL), each computer will silently talk to a
different backend and look like the data "reset" - it hasn't, it's
just isolated per machine. One shared URL = one shared dataset.

Also double check your Render service has a **persistent disk**
attached (not just the free ephemeral filesystem) if you want ratings
and comments to survive a redeploy - otherwise a new deploy resets
`recipes.json` back to whatever's in your git repo.

## Run the backend locally (for development)

```
pip install -r requirements.txt
python3 server.py
```

## Load the extension

1. `chrome://extensions` -> enable "Developer mode" -> "Load unpacked"
2. Select this folder
3. Visit any Canada Food Guide recipe page that's in `recipes.json`

## What's in this version

**One rating per user.** Ratings now carry a username (the same
display name used for comments). Submitting a rating again updates
your existing one instead of adding a second - the average always
reflects one vote per person. If you've already rated, the button
becomes "Change" and shows "You rated this ★★★★☆".

**Edit / delete your own comments.** Edit and Delete buttons only
appear on comments where `comment.username` matches your locally
cached display name. Editing swaps in an inline textarea; deleting
asks for confirmation first. The backend independently checks
ownership too (not just the UI) - a request to edit/delete someone
else's comment is rejected with a 403, even if someone tampered with
the extension's JS.

**YouTube-style comments UI:**
- A colored avatar circle (initial of the name) next to every comment/reply
- An inline "Add a comment..." box at the top that expands into
  Cancel/Comment buttons on focus, instead of a popup modal
- Comment count shown live ("12 Comments")
- Only the first 5 comments show by default; "Show N more comments"
  reveals the rest
- Replies are collapsed by default behind a "View N replies" toggle,
  and indented under their parent comment when expanded
- Like button (heart icon, fills in green once liked - one like per
  comment per browser tab session)
- A small "You" badge on your own comments

## Data shape

```json
{
  "https://www.canada.ca/.../apple-berry-crisp.html": {
    "recipe_id": 1,
    "recipe_name": "Apple berry crisp",
    "servings": "8",
    "prep_time": "15 min",
    "cook_time": "50 min",
    "ingredients": ["4 apples, cored and chopped", "..."],
    "ratings": [
      { "username": "Mounika", "rating": 4 },
      { "username": "Louis", "rating": 5 }
    ],
    "comments": [
      {
        "id": "c_a1b2c3d4",
        "username": "Mounika",
        "text": "So good!",
        "likes": 1,
        "replies": [
          { "username": "Louis", "text": "Agreed!" }
        ]
      }
    ]
  }
}
```

Note the schema change from earlier versions: `ratings` used to be a
plain list of numbers (`[4, 5, 3]`); it's now a list of
`{username, rating}` objects so a resubmission can be matched to the
right person and update in place.
