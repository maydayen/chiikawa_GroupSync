from pydantic_settings import BaseSettings, SettingsConfigDict
class Settings(BaseSettings):
    cors_origins: list[str] = ["http://127.0.0.1:5173"]
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
settings = Settings()
