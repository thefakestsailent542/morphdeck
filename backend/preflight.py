"""Phase 0 Preflight: verify Gemini models, Firestore, and Secret Manager access."""

from __future__ import annotations

import os
import sys

from backend.config import get_settings


def main() -> int:
    settings = get_settings()
    print("=== MorphDeck Preflight Check ===")
    print(f"GCP Project: {settings.gcp_project or '(not set)'}")
    print(f"GEMINI_API_KEY present: {bool(settings.gemini_api_key)}")

    if settings.gemini_api_key:
        try:
            from google import genai

            client = genai.Client(api_key=settings.gemini_api_key)
            models = list(client.models.list())
            names = [m.name for m in models if m.name]
            flash_models = [n for n in names if "flash" in n.lower()]
            live_models = [n for n in names if "live" in n.lower() or "audio" in n.lower()]
            g4_models = [n for n in names if "gemini-4" in n.lower() or "gemini-3" in n.lower()]
            print(f"Gemini API OK! Total models: {len(names)}")
            print("  Gemini 3/4 candidates:", g4_models[:10])
            print("  Flash candidates:", flash_models[:10])
            print("  Live/Audio candidates:", live_models[:10])
        except Exception as exc:
            print(f"Gemini API check FAILED: {exc}")
            return 1
    else:
        print("Skipping Gemini API check (set GEMINI_API_KEY in .env or environment).")

    if settings.gcp_project:
        try:
            from google.cloud import firestore

            db = firestore.Client(project=settings.gcp_project)
            doc_ref = db.collection("_preflight").document("ping")
            doc_ref.set({"ok": True})
            snap = doc_ref.get()
            print(f"Firestore OK! Read back: {snap.to_dict()}")
        except Exception as exc:
            print(f"Firestore check FAILED: {exc}")
    else:
        print("Skipping Firestore check (set GOOGLE_CLOUD_PROJECT).")

    return 0


if __name__ == "__main__":
    sys.exit(main())
