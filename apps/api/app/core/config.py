from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_env: str = "development"
    cors_origins: str = "http://localhost:3000"

    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""
    supabase_jwt_secret: str = ""

    storage_origin: str = "strg"
    strg_access_key_id: str = ""
    strg_secret_access_key: str = ""
    b2_endpoint: str = "https://s3.us-west-004.backblazeb2.com"
    b2_region: str = "us-west-004"
    b2_key_id: str = ""
    b2_application_key: str = ""
    b2_private_bucket: str = "studyplanner-private"
    b2_public_bucket: str = "studyplanner-public"
    b2_local_fallback_dir: str = "../../b2-seed"

    catalog_overlay: bool = False
    question_index_enabled: bool = False
    b2_shared_budget: bool = False
    b2_worker_url: str = ""
    b2_worker_secret: str = ""

    cache_ttl_seconds: int = 300
    free_saved_limit: int = 50
    paid_saved_limit: int = 5000

    ai_base_url: str = "https://text.pollinations.ai/openai"
    ai_api_key: str = ""
    ai_vault_key: str = ""
    ai_model: str = "openai"
    youtube_api_key: str = ""

    # Optional Keenable MCP lookup for AI note fact-checking (no-op when unset)
    keenable_api_key: str = ""
    keenable_url: str = "https://api.keenable.ai/mcp"

    # MMH Sync: only the cron secret and MMH's public auth config live in env.
    # The admin's MMH password is never stored; its session token lives in B2.
    cron_secret: str = ""
    # Optional transcript helper running on a residential IP (Termux server);
    # YouTube serves no captions to datacenter IPs, so Vercel calls this instead.
    transcript_service_url: str = ""
    transcript_service_key: str = ""
    mmh_auth_url: str = "https://auth.mockmatrixhub.in"
    mmh_anon_key: str = ""

    upstash_redis_rest_url: str = ""
    upstash_redis_rest_token: str = ""

    # Telegram Bot + notifications (optional; all calls safely no-op if unset)
    telegram_bot_token: str = ""
    telegram_bot_username: str = ""
    telegram_webhook_secret: str = ""
    telegram_admin_chat_ids: str = ""
    frontend_url: str = "https://study-planner-sepia.vercel.app"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def strg_enabled(self) -> bool:
        return self.storage_origin == "strg" and bool(self.strg_access_key_id and self.strg_secret_access_key)

    @property
    def b2_enabled(self) -> bool:
        return self.strg_enabled or bool(self.b2_key_id and self.b2_application_key and self.b2_endpoint)

    @property
    def fallback_root(self) -> Path:
        base = Path(__file__).resolve().parents[2]
        local_in_api = (base / "b2-seed").resolve()
        if local_in_api.is_dir():
            return local_in_api
        return (base / self.b2_local_fallback_dir).resolve()


@lru_cache
def get_settings() -> Settings:
    return Settings()
