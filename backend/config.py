"""Configuration & GCP Secret Manager loader with graceful local fallback."""

from __future__ import annotations

import logging
import os
from functools import lru_cache
from typing import Optional

from dotenv import load_dotenv

load_dotenv()
logger = logging.getLogger("morphdeck.config")


def _fetch_secret(secret_name: str, project_id: Optional[str]) -> Optional[str]:
    if not project_id:
        return None
    try:
        from google.cloud import secretmanager

        client = secretmanager.SecretManagerServiceClient()
        name = f"projects/{project_id}/secrets/{secret_name}/versions/latest"
        response = client.access_secret_version(request={"name": name})
        value = response.payload.data.decode("UTF-8").strip()
        if value:
            logger.info("Loaded secret %s from Secret Manager", secret_name)
            return value
    except Exception as exc:
        logger.debug("Secret %s not loaded from Secret Manager: %s", secret_name, exc)
    return None


def get_config_value(env_name: str, default: str = "") -> str:
    val = os.getenv(env_name, "").strip()
    if val:
        return val
    project_id = os.getenv("GOOGLE_CLOUD_PROJECT") or os.getenv("GCP_PROJECT")
    secret_val = _fetch_secret(env_name, project_id)
    if secret_val:
        os.environ[env_name] = secret_val
        return secret_val
    return default


class Settings:
    def __init__(self) -> None:
        self.gcp_project: str = os.getenv("GOOGLE_CLOUD_PROJECT") or os.getenv("GCP_PROJECT") or ""
        self.gemini_api_key: str = get_config_value("GEMINI_API_KEY")
        self.gemini_flash_model: str = os.getenv("GEMINI_FLASH_MODEL", "gemini-4-hydrogen")
        self.gemini_live_model: str = os.getenv(
            "GEMINI_LIVE_MODEL", "gemini-2.5-flash-native-audio-preview-12-2025"
        )
        self.discord_webhook_url: str = get_config_value("DISCORD_WEBHOOK_URL")
        self.telegram_bot_token: str = get_config_value("TELEGRAM_BOT_TOKEN")
        self.telegram_chat_id: str = get_config_value("TELEGRAM_CHAT_ID")
        self.resend_api_key: str = get_config_value("RESEND_API_KEY")
        self.resend_from_email: str = os.getenv("RESEND_FROM_EMAIL", "MorphDeck <onboarding@resend.dev>")
        self.resend_to_email: str = os.getenv("RESEND_TO_EMAIL", "")
        self.public_base_url: str = os.getenv("PUBLIC_BASE_URL", "").rstrip("/")


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
