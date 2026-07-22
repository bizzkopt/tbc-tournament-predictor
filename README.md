# TBC Tournament Predictor

A browser-based tournament predictor for Tower Battles Community brackets. It uses historical tournament records, player ratings, recent results, head-to-head history, and Roblox identities to simulate 1v1, 2v2, and 3v3 competitions.

## Run locally

Requires Node.js 22 or newer.

```powershell
npm install
npm start
```

Open `http://127.0.0.1:4173`.

## Deploy on Render

The included `render.yaml` defines a Node web service. Connect this repository in Render and deploy it as a Blueprint, or create a Web Service with:

- Build command: `npm install`
- Start command: `npm start`
- Health check path: `/health`

The app must be hosted as a Node web service rather than a GitHub Pages static site because Challonge bracket loading and Roblox avatar requests use backend API routes.
